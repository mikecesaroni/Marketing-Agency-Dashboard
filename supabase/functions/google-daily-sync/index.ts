// Google Search ads -> the CRM, nightly.
//
// Three queries per client, because they answer three different questions and
// only one of them is safe to show a client:
//
//   campaign          -> the true daily totals. This is what becomes the
//                        weekly_kpis roll-up. Keyword totals would quietly
//                        under-report the moment anyone adds a Performance Max
//                        or display campaign, and the client's report would be
//                        wrong in a direction nobody would notice. Local
//                        Services campaigns are their own weekly line (channel
//                        'LSA Synced'); every other campaign type stays on
//                        'Google Search', so the same spend is not counted twice.
//   keyword_view      -> what we bid on, and what it cost.
//   search_term_view  -> what people actually typed.
//
// The last two NEVER reconcile and that is Google, not a bug here. Google
// withholds the search term on a large share of impressions and clicks, so
// search-term cost is always less than keyword cost for the same day. They are
// stored in separate tables so nothing can sum them together and produce a
// number that cannot be explained.
//
// ACCESS, as of September 2026. Developer tokens were sunset on 2026-09-09 and
// no longer carry the access level: the level now attaches to the Google Cloud
// project that issued the OAuth credentials. The developer-token header is
// currently optional and ignored, and Google has said a future major version
// will reject it, so it is sent ONLY if the secret happens to be set. Nothing
// here depends on it.
//
// Secrets:
//   GOOGLE_ADS_CLIENT_ID          OAuth client from the Cloud project
//   GOOGLE_ADS_CLIENT_SECRET
//   GOOGLE_ADS_REFRESH_TOKEN      offline token for a user who can see the accounts
//   GOOGLE_ADS_LOGIN_CUSTOMER_ID  the manager (MCC) id, digits only
//   GOOGLE_ADS_API_VERSION        optional, defaults below
//   GOOGLE_ADS_DEVELOPER_TOKEN    optional, legacy, ignored by Google now
//
// See docs/google-ads.md for how each of those is obtained.

const TOKEN_URL = 'https://oauth2.googleapis.com/token'

// The floor, not the version: Google ships a major version every few months
// and retires old ones on a schedule, and on 2026-10-21 every client's sync
// failed with "Version v22 is deprecated. Requests to this version will be
// blocked" (UNSUPPORTED_VERSION). So apiVersion() below probes upward from
// here until Google answers, and remembers the one that did. A secret
// (GOOGLE_ADS_API_VERSION) can still pin the starting point.
const DEFAULT_API_VERSION = 'v23'

let liveVersion: string | null = null

/**
 * The newest API version Google still answers, probed once per instance:
 * the floor, then the next, and so on, until listAccessibleCustomers stops
 * saying "unsupported version" or "not found". Any other answer (a refusal,
 * a rate limit) means the version exists, and the caller gets the real
 * error from its own call.
 */
async function apiVersion(token: string): Promise<string> {
  if (liveVersion) return liveVersion
  const start = Deno.env.get('GOOGLE_ADS_API_VERSION') || DEFAULT_API_VERSION
  let n = Number(start.replace(/\D/g, '')) || 23
  for (let i = 0; i < 8; i++, n++) {
    const v = `v${n}`
    const res = await fetch(`https://googleads.googleapis.com/${v}/customers:listAccessibleCustomers`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    if (res.ok) {
      liveVersion = v
      return v
    }
    const text = await res.text().catch(() => '')
    if (res.status === 404 || /UNSUPPORTED_VERSION|is deprecated/i.test(text)) continue
    liveVersion = v
    return v
  }
  return start
}

// How far back each run re-reads. Conversions keep landing against the day of
// the CLICK for a long time after it — a call that comes in on Thursday from
// Monday's click is recorded on Monday — so a one-shot sync of yesterday would
// permanently understate conversions. Re-reading two weeks every night costs
// nothing and makes the numbers settle on their own.
const LOOKBACK_DAYS = 14

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...CORS },
  })
}

function toDateString(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function mondayOf(d: Date): Date {
  const out = new Date(d)
  // getDay() is 0 for Sunday, so Sunday has to go BACK six days rather than
  // forward one. Getting this wrong puts Sunday's spend in next week.
  const shift = (out.getDay() + 6) % 7
  out.setDate(out.getDate() - shift)
  out.setHours(0, 0, 0, 0)
  return out
}

/** Google's int64 fields arrive as STRINGS in REST JSON. Number() or they concatenate. */
function num(v: unknown): number {
  const n = Number(v ?? 0)
  return Number.isFinite(n) ? n : 0
}

/** Micros are millionths. 1_230_000 is $1.23. */
function fromMicros(v: unknown): number {
  return num(v) / 1_000_000
}

/** Digits only. A customer id pasted from the Google UI carries dashes and the API rejects it. */
function bareId(v: unknown): string {
  return String(v ?? '').replace(/\D/g, '')
}

/**
 * A client's OTHER Google Ads accounts (clients.google_ads_extra_customer_ids,
 * 2026-11-25: "add multiple Google customer IDs for a client"): ten digits
 * each, no repeats, and never the main account again. Read exactly like the
 * main account and filed under the same client.
 */
export function extraIdsOf(client: { google_ads_customer_id?: string | null; google_ads_extra_customer_ids?: unknown } | null | undefined): string[] {
  const main = bareId(client?.google_ads_customer_id)
  const list = Array.isArray(client?.google_ads_extra_customer_ids) ? (client!.google_ads_extra_customer_ids as unknown[]) : []
  return [...new Set(list.map((v) => bareId(v)).filter((id) => id.length === 10 && id !== main))]
}

let cachedToken: { token: string; expiresAt: number } | null = null

async function accessToken(): Promise<string> {
  if (cachedToken && cachedToken.expiresAt > Date.now() + 60_000) return cachedToken.token

  const clientId = Deno.env.get('GOOGLE_ADS_CLIENT_ID')
  const clientSecret = Deno.env.get('GOOGLE_ADS_CLIENT_SECRET')
  const refreshToken = Deno.env.get('GOOGLE_ADS_REFRESH_TOKEN')

  const missing = [
    !clientId && 'GOOGLE_ADS_CLIENT_ID',
    !clientSecret && 'GOOGLE_ADS_CLIENT_SECRET',
    !refreshToken && 'GOOGLE_ADS_REFRESH_TOKEN',
  ].filter(Boolean)
  if (missing.length) {
    throw new Error(
      `Not set on this project: ${missing.join(', ')}. Add them under Project Settings > Edge Functions > Secrets. See docs/google-ads.md.`
    )
  }

  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId!,
      client_secret: clientSecret!,
      refresh_token: refreshToken!,
      grant_type: 'refresh_token',
    }),
  })
  const body = await res.json()
  if (!res.ok || !body.access_token) {
    // invalid_grant here is nearly always one of three things and the message
    // says so, because the generic version sends people to re-check secrets
    // that were fine.
    const reason = body.error_description || body.error || res.status
    throw new Error(
      `Google refused the refresh token (${reason}). That usually means the token was revoked, the OAuth consent screen is still in Testing mode (those tokens expire after 7 days), or the secret was truncated when it was pasted.`
    )
  }

  cachedToken = { token: body.access_token, expiresAt: Date.now() + num(body.expires_in || 3600) * 1000 }
  return cachedToken.token
}

/**
 * One GAQL query against one customer, following pageToken to the end.
 *
 * `search` rather than `searchStream`: streaming returns a JSON array of
 * response chunks that has to be assembled anyway, and paged search fails in
 * an obvious way rather than truncating quietly.
 */
async function gaql(customerId: string, query: string, token: string, loginAs?: string): Promise<any[]> {
  const version = await apiVersion(token)
  // The manager account is how one credential reaches every client account.
  // The check passes its own login for accounts the login holds directly.
  const loginCustomerId = loginAs || bareId(Deno.env.get('GOOGLE_ADS_LOGIN_CUSTOMER_ID'))
  const devToken = Deno.env.get('GOOGLE_ADS_DEVELOPER_TOKEN')

  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  }
  if (loginCustomerId) headers['login-customer-id'] = loginCustomerId
  // Optional and ignored since the 2026-09-09 sunset; sent only if present so
  // an older project that still has one keeps working.
  if (devToken) headers['developer-token'] = devToken

  const out: any[] = []
  let pageToken: string | undefined
  // A guard, not a limit anyone should hit: pages are a fixed 10k rows, so
  // this is 500k rows for one client for one window. Reaching it means the
  // query is wrong, and looping forever on a bad nextPageToken is worse than
  // stopping.
  for (let page = 0; page < 50; page++) {
    // No pageSize: the field was removed from the search request in v17 and
    // v22 rejects it with "Request contains an invalid argument".
    const res = await fetch(
      `https://googleads.googleapis.com/${version}/customers/${customerId}/googleAds:search`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({ query, ...(pageToken ? { pageToken } : {}) }),
      }
    )
    const body = await res.json().catch(() => null)
    if (!res.ok) {
      const top = body?.error || body?.[0]?.error
      // "Request contains an invalid argument." is all the top line says; the
      // reason (which field, which query) is in GoogleAdsFailure under
      // details. Read it out, or every rejected query reads the same.
      const failures = (top?.details || [])
        .flatMap((d: any) => d?.errors || [])
        .map((e: any) => {
          const code = e?.errorCode ? Object.entries(e.errorCode).map(([k, v]) => `${k}: ${v}`).join(', ') : ''
          const path = (e?.location?.fieldPathElements || []).map((p: any) => p.fieldName).join('.')
          return [e?.message, code, path ? `at ${path}` : '', e?.trigger?.stringValue ? `(${e.trigger.stringValue})` : ''].filter(Boolean).join(' ')
        })
        .filter(Boolean)
      const detail =
        (failures.length ? `${top?.message || 'Google Ads API error'}: ${failures.join(' | ')}` : top?.message) ||
        `Google Ads API returned ${res.status}`
      if (res.status === 404) {
        throw new Error(
          `${detail} — customer ${customerId} was not found under the manager account, or API version ${version} has been retired. If it is the version, set GOOGLE_ADS_API_VERSION to the current one; no deploy needed.`
        )
      }
      if (res.status === 401 || res.status === 403) {
        throw new Error(
          `${detail} — the credentials reached Google but were refused for customer ${customerId}. Check that the account is linked to manager ${loginCustomerId || '(not set)'} and that the Cloud project is on Explorer access or higher, not Test.`
        )
      }
      throw new Error(detail)
    }
    for (const r of body?.results || []) out.push(r)
    pageToken = body?.nextPageToken
    if (!pageToken) break
  }
  return out
}

// ---------------------------------------------------------------------------
// FINDING EACH CLIENT'S ACCOUNT, so nobody types a customer id by hand.
//
// Once a client's account is linked under the manager, the manager can list
// it with its name. So the nightly run asks the manager what is linked,
// matches each account to a CRM client by name, and saves the id on the
// client row. The client page offers the same list to pick from when a name
// is not close enough to be sure.
// ---------------------------------------------------------------------------

export type LinkedAccount = { id: string; name: string; manager: boolean; status: string; currency: string; via: 'manager' | 'user' }

/** Every account linked under the manager, itself excluded. */
async function linkedAccounts(token: string, manager: string): Promise<LinkedAccount[]> {
  const rows = await gaql(
    manager,
    'SELECT customer_client.id, customer_client.descriptive_name, customer_client.manager, customer_client.status, customer_client.currency_code, customer_client.level FROM customer_client WHERE customer_client.level <= 1',
    token
  )
  return rows
    .map((r: any) => r.customerClient)
    .filter((c: any) => c && String(c.id) !== manager)
    .map((c: any) => ({
      id: String(c.id),
      name: c.descriptiveName || '',
      manager: Boolean(c.manager),
      status: String(c.status || ''),
      currency: c.currencyCode || '',
      via: 'manager' as const,
    }))
}

/**
 * Accounts the login holds DIRECTLY: a client who added our email as a user
 * on their account instead of linking to the manager. Just as good for the
 * sync, which asks such an account as itself rather than through the
 * manager. Named one by one; an account that refuses is left out.
 */
async function directAccounts(token: string, manager: string, skip: Set<string>): Promise<LinkedAccount[]> {
  const version = await apiVersion(token)
  const res = await fetch(`https://googleads.googleapis.com/${version}/customers:listAccessibleCustomers`, {
    headers: { Authorization: `Bearer ${token}` },
  })
  const body = await res.json().catch(() => null)
  if (!res.ok) return []
  const ids = (body?.resourceNames || [])
    .map((r: string) => r.replace('customers/', ''))
    .filter((id: string) => id !== manager && !skip.has(id))
  const out: LinkedAccount[] = []
  await Promise.all(
    ids.map(async (id: string) => {
      try {
        const rows = await gaql(id, 'SELECT customer.id, customer.descriptive_name, customer.manager, customer.status, customer.currency_code FROM customer', token, id)
        const c = rows[0]?.customer
        if (!c) return
        out.push({
          id,
          name: c.descriptiveName || '',
          manager: Boolean(c.manager),
          status: String(c.status || ''),
          currency: c.currencyCode || '',
          via: 'user',
        })
      } catch {
        // Refused as itself too: nothing to be done with it from here.
      }
    })
  )
  return out.sort((a, b) => a.name.localeCompare(b.name))
}

/**
 * A client account query that works whichever way we got access: through
 * the manager first, and if that is refused, as the account itself (the
 * client added our email as a user rather than linking to the manager).
 */
async function gaqlEither(customerId: string, query: string, token: string): Promise<any[]> {
  try {
    return await gaql(customerId, query, token)
  } catch (err) {
    const msg = String(err instanceof Error ? err.message : err)
    if (!/refused|permission|not found under the manager/i.test(msg)) throw err
    return await gaql(customerId, query, token, customerId)
  }
}

/**
 * Link requests the manager has sent that the client has not accepted yet,
 * so the client page can say "asked, waiting on them" rather than nothing.
 */
async function pendingLinks(token: string, manager: string): Promise<string[]> {
  const rows = await gaql(
    manager,
    "SELECT customer_client_link.client_customer, customer_client_link.status FROM customer_client_link WHERE customer_client_link.status = 'PENDING'",
    token
  )
  return rows
    .map((r: any) => bareId(String(r.customerClientLink?.clientCustomer || '').split('/').pop()))
    .filter(Boolean)
}

// Words that say nothing about WHICH business it is. "Belk Heating and
// Cooling" and "Belk Heating & Air" are the same client; the word that
// decides it is Belk.
const FILLER = new Set([
  'the', 'and', 'of', 'inc', 'llc', 'co', 'corp', 'ltd', 'company', 'services', 'service',
  'heating', 'cooling', 'air', 'hvac', 'plumbing', 'electric', 'electrical', 'construction',
  'pressure', 'washing', 'appliances', 'appliance', 'mechanical', 'home', 'group',
])

/** Lowercase, punctuation gone, legal suffixes gone. "Dynamic Flow, Inc." is "dynamic flow". */
export function normalizeName(s: unknown): string {
  return String(s || '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[’'`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\b(inc|llc|co|corp|ltd|corporation|incorporated)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function meaningful(s: string): string[] {
  return normalizeName(s).split(' ').filter((w) => w && !FILLER.has(w))
}

export type Match = { client_id: string; client: string; customer_id: string; account: string; how: 'exact' | 'contains' }
export type Candidate = { customer_id: string; account: string; score: number }

/**
 * Pair linked accounts with CRM clients by name.
 *
 * Saved on its own only when it is sure: the normalized names are equal, or
 * one contains the other, AND the pairing is unique both ways. Everything
 * else comes back as ranked candidates for a person to pick from; a wrong
 * customer id would sync one client's spend onto another's report, which is
 * worse than an empty panel.
 */
export function matchAccounts(
  clients: { id: string; name: string; google_ads_customer_id?: string | null; google_ads_extra_customer_ids?: unknown }[],
  accounts: LinkedAccount[]
): { matches: Match[]; candidates: Record<string, Candidate[]>; unclaimed: LinkedAccount[] } {
  // An account a client already carries, as its main one or as one of its
  // others, is nobody else's to be offered.
  const claimed = new Set(clients.flatMap((c) => [bareId(c.google_ads_customer_id), ...extraIdsOf(c)]).filter(Boolean))
  const open = accounts.filter((a) => !a.manager && !claimed.has(a.id))
  const need = clients.filter((c) => !bareId(c.google_ads_customer_id))

  const sure = new Map<string, { account: LinkedAccount; how: Match['how'] }[]>()
  const candidates: Record<string, Candidate[]> = {}
  for (const c of need) {
    const cn = normalizeName(c.name)
    const cw = meaningful(c.name)
    const ranked: Candidate[] = []
    for (const a of open) {
      const an = normalizeName(a.name)
      if (!cn || !an) continue
      let how: Match['how'] | null = null
      if (cn === an) how = 'exact'
      else if (Math.min(cn.length, an.length) >= 8 && (cn.includes(an) || an.includes(cn))) how = 'contains'
      if (how) (sure.get(c.id) || sure.set(c.id, []).get(c.id)!).push({ account: a, how })
      const aw = new Set(meaningful(a.name))
      const score = cw.length ? cw.filter((w) => aw.has(w)).length / cw.length : 0
      if (how || score > 0) ranked.push({ customer_id: a.id, account: a.name, score: how ? 1 : Number(score.toFixed(2)) })
    }
    ranked.sort((x, y) => y.score - x.score || x.account.localeCompare(y.account))
    if (ranked.length) candidates[c.id] = ranked
  }

  // Unique both ways: one account per client, and no other client sure of it.
  const takers = new Map<string, number>()
  for (const list of sure.values()) for (const s of list) takers.set(s.account.id, (takers.get(s.account.id) || 0) + 1)
  const matches: Match[] = []
  const taken = new Set<string>()
  for (const c of need) {
    const list = sure.get(c.id) || []
    if (list.length !== 1 || takers.get(list[0].account.id) !== 1) continue
    matches.push({ client_id: c.id, client: c.name, customer_id: list[0].account.id, account: list[0].account.name, how: list[0].how })
    taken.add(list[0].account.id)
  }
  return { matches, candidates, unclaimed: open.filter((a) => !taken.has(a.id)) }
}

/**
 * Ask the manager what is linked, match, and (unless dry) save the sure
 * matches on the client rows. Returns everything the client page shows.
 */
async function discover(
  supabaseUrl: string,
  db: Record<string, string>,
  token: string,
  manager: string,
  opts: { dryRun?: boolean } = {}
) {
  const res = await fetch(
    `${supabaseUrl}/rest/v1/clients?select=id,name,google_ads_customer_id,google_ads_extra_customer_ids,lsa_customer_id&archived=eq.false&order=name`,
    { headers: db }
  )
  const clients = await res.json()
  if (!res.ok) throw new Error(`Could not read clients: ${JSON.stringify(clients)}`)

  const linked = await linkedAccounts(token, manager)
  // Plus anything the login holds directly, which is what "add us as a
  // user" produces. Same list, marked by route, so the page can say which.
  const direct = await directAccounts(token, manager, new Set(linked.map((a) => a.id)))
  const all = [...linked, ...direct]
  let pending: string[] = []
  let pendingError = ''
  try {
    pending = await pendingLinks(token, manager)
  } catch (err) {
    pendingError = String(err instanceof Error ? err.message : err)
  }

  const { matches, candidates, unclaimed } = matchAccounts(clients, all)
  const saved: Match[] = []
  const failed: { client: string; error: string }[] = []
  if (!opts.dryRun) {
    for (const m of matches) {
      const up = await fetch(`${supabaseUrl}/rest/v1/clients?id=eq.${encodeURIComponent(m.client_id)}`, {
        method: 'PATCH',
        headers: { ...db, Prefer: 'return=minimal' },
        body: JSON.stringify({ google_ads_customer_id: m.customer_id }),
      })
      if (up.ok) saved.push(m)
      else failed.push({ client: m.client, error: await up.text() })
    }
  }

  // A SECOND ACCOUNT FOR LOCAL SERVICES (2026-11-12). A client whose Search
  // account is attached may keep their Local Services in an account of its
  // own under the same name. Among what is still unclaimed, the sure name
  // matches to clients that already have a Search id are asked for a Local
  // Services campaign; the ones that carry one are saved as the client's
  // lsa_customer_id, and the nightly sync reads them from then on.
  const savedLsa: Match[] = []
  const lsaMatches: Match[] = []
  const withSearch = clients.filter((c: any) => bareId(c.google_ads_customer_id) && !bareId(c.lsa_customer_id))
  const taken = new Set([
    ...saved.map((s) => s.customer_id),
    ...clients.map((c: any) => bareId(c.lsa_customer_id)).filter(Boolean),
    ...clients.flatMap((c: any) => extraIdsOf(c)),
  ])
  const lsaPass = matchAccounts(
    withSearch.map((c: any) => ({ id: c.id, name: c.name, google_ads_customer_id: null })),
    unclaimed.filter((a) => !a.manager && !taken.has(a.id))
  )
  for (const m of lsaPass.matches) {
    // Pay per lead counts as Local Services here: since the move into
    // Google Ads it is a Performance Max campaign, not the LOCAL_SERVICES type.
    let hasLsa = false
    try {
      hasLsa = (await inventory(m.customer_id, token)).campaigns.some((c) => c.ppl)
    } catch {
      hasLsa = false
    }
    if (!hasLsa) continue
    lsaMatches.push(m)
    if (opts.dryRun) continue
    const up = await fetch(`${supabaseUrl}/rest/v1/clients?id=eq.${encodeURIComponent(m.client_id)}`, {
      method: 'PATCH',
      headers: { ...db, Prefer: 'return=minimal' },
      body: JSON.stringify({ lsa_customer_id: m.customer_id }),
    })
    if (up.ok) savedLsa.push(m)
    else failed.push({ client: m.client, error: await up.text() })
  }

  return {
    linked: all,
    pending,
    ...(pendingError ? { pending_error: pendingError } : {}),
    matches,
    saved,
    lsa_matches: lsaMatches,
    saved_lsa: savedLsa,
    ...(failed.length ? { failed } : {}),
    candidates,
    unclaimed,
    // Who still has no id after this pass, so the answer to "why is X not
    // syncing" is in the same response.
    without_id: clients
      .filter((c: any) => !bareId(c.google_ads_customer_id) && !saved.some((s) => s.client_id === c.id))
      .map((c: any) => ({ client_id: c.id, client: c.name })),
  }
}

const KEYWORD_QUERY = (since: string, until: string) => `
  SELECT segments.date, campaign.id, campaign.name, ad_group.id, ad_group.name,
         ad_group_criterion.criterion_id, ad_group_criterion.keyword.text,
         ad_group_criterion.keyword.match_type, ad_group_criterion.status,
         metrics.impressions, metrics.clicks, metrics.cost_micros,
         metrics.conversions, metrics.conversions_value
  FROM keyword_view
  WHERE segments.date BETWEEN '${since}' AND '${until}'
    AND metrics.impressions > 0
`

const SEARCH_TERM_QUERY = (since: string, until: string) => `
  SELECT segments.date, campaign.id, campaign.name, ad_group.id, ad_group.name,
         search_term_view.search_term, search_term_view.status,
         segments.keyword.info.text, segments.keyword.info.match_type,
         metrics.impressions, metrics.clicks, metrics.cost_micros,
         metrics.conversions
  FROM search_term_view
  WHERE segments.date BETWEEN '${since}' AND '${until}'
`

// Campaign grain, every campaign type, for the client-facing roll-up.
const CAMPAIGN_QUERY = (since: string, until: string) => `
  SELECT segments.date, campaign.id, campaign.name, campaign.status,
         campaign.advertising_channel_type,
         metrics.cost_micros, metrics.clicks, metrics.impressions,
         metrics.conversions, metrics.conversions_value
  FROM campaign
  WHERE segments.date BETWEEN '${since}' AND '${until}'
`

// LOCAL SERVICES (2026-11-12). The leads themselves, from the Google Ads
// API's local_services_lead resource: one row per call, message or booking,
// with whether Google charged for it and whether it was credited back. No
// WHERE and no ORDER: the resource takes few filters, an account has a few
// hundred leads a month at most, and the window is applied here. No contact
// details are asked for: the CRM keeps the count, the kind, the charge and
// the status, not the caller's name and number. Only asked of an account
// whose campaign rows show a Local Services campaign (a Search-only account
// refuses the resource).
const LEADS_QUERY = `
  SELECT local_services_lead.id, local_services_lead.lead_type,
         local_services_lead.category_id, local_services_lead.service_id,
         local_services_lead.lead_status, local_services_lead.creation_date_time,
         local_services_lead.lead_charged, local_services_lead.credit_details.credit_state,
         local_services_lead.credit_details.credit_state_last_update_date_time,
         local_services_lead.locale
  FROM local_services_lead
`
/**
 * Which campaign rows are Local Services: the standalone LOCAL_SERVICES type,
 * the pay-per-lead Performance Max shape Google is moving LSA into
 * (Horizon HVAC's "Pay-per-lead-PMax-..." from 2026-11-03), and PAY_PER_LEAD,
 * the CRM's own type for a Performance Max campaign Google marks as Local
 * Services (see inventory below). The same test as public.is_lsa_campaign()
 * in the database and src/lib/lsaReport.js.
 */
export function isLsaCampaign(type: unknown, name: unknown): boolean {
  const t = String(type || '').toUpperCase()
  if (t === 'LOCAL_SERVICES' || t === 'PAY_PER_LEAD') return true
  return t === 'PERFORMANCE_MAX' && /pay.?per.?lead|local services|\blsa\b/i.test(String(name || ''))
}

// The weekly line the sync writes. Hand-logged weeks stay on channel 'LSA'
// (the unique key is client, week, channel), so this name is what keeps a
// typed week from being overwritten. Readers show one LSA line per week and
// prefer this one when both exist.
export const LSA_SYNCED_CHANNEL = 'LSA Synced'
export const SYNCED_KPI_NOTES = 'Synced from Google Ads'

export type WeeklyKpiBucket = { week_of: string; ad_spend: number; leads: number }

/** The Monday a YYYY-MM-DD belongs to, the same Monday the rest of the sync uses. */
export function weekOfDay(date: string): string {
  const [y, m, d] = String(date || '').slice(0, 10).split('-').map(Number)
  if (!y || !m || !d) return ''
  return toDateString(mondayOf(new Date(y, m - 1, d)))
}

/**
 * Weekly rows from one client's campaign days and Local Services leads.
 *
 * Google Search is every campaign that is not Local Services. LSA spend is
 * the Local Services campaigns (LOCAL_SERVICES, PAY_PER_LEAD, and the
 * pay-per-lead Performance Max name). LSA leads are the lead rows when the
 * lead read succeeded (`leads` is an array, possibly empty); when every lead
 * read failed (`leads` is null) the campaigns' conversions stand in, the same
 * fallback as the LSA report. The two channels share no campaign, so adding
 * them back together is the old combined total for spend.
 */
export function rollWeeklyKpis(
  campaigns: { date?: string; cost?: number; conversions?: number; campaign_type?: string | null; campaign_name?: string | null }[],
  leads: { created_date?: string }[] | null,
): { google: WeeklyKpiBucket[]; lsa: WeeklyKpiBucket[] } {
  const search = new Map<string, { spend: number; conv: number }>()
  const lsa = new Map<string, { spend: number; conv: number; leadCount: number }>()
  const bucket = (map: Map<string, { spend: number; conv: number }>, week: string) => {
    const b = map.get(week) || { spend: 0, conv: 0 }
    map.set(week, b)
    return b
  }
  for (const r of campaigns || []) {
    const week = weekOfDay(String(r?.date || ''))
    if (!week) continue
    const lsaCampaign = isLsaCampaign(r.campaign_type, r.campaign_name)
    const b = lsaCampaign
      ? (lsa.get(week) || (lsa.set(week, { spend: 0, conv: 0, leadCount: 0 }), lsa.get(week)!))
      : bucket(search, week)
    b.spend += num(r.cost)
    b.conv += num(r.conversions)
  }
  if (leads) {
    for (const l of leads) {
      const week = weekOfDay(String(l?.created_date || ''))
      if (!week) continue
      const b = lsa.get(week) || { spend: 0, conv: 0, leadCount: 0 }
      b.leadCount += 1
      lsa.set(week, b)
    }
  }
  const money = (n: number) => Number(n.toFixed(2))
  const google = [...search.entries()]
    .map(([week_of, v]) => ({ week_of, ad_spend: money(v.spend), leads: Math.round(v.conv) }))
    .sort((a, b) => a.week_of.localeCompare(b.week_of))
  const lsaRows = [...lsa.entries()]
    .map(([week_of, v]) => ({ week_of, ad_spend: money(v.spend), leads: leads ? v.leadCount : Math.round(v.conv) }))
    .filter((r) => r.ad_spend !== 0 || r.leads !== 0)
    .sort((a, b) => a.week_of.localeCompare(b.week_of))
  return { google, lsa: lsaRows }
}

/**
 * Mondays inside the window that the sync did not write. The first week is
 * skipped when the window starts after Monday: that week is only partly in
 * the read, and zeroing it would wipe days the read never saw. A week typed
 * by hand is not in this list's target; the caller patches only rows whose
 * notes are the sync's.
 */
export function syncedWeeksToZero(since: Date, untilStr: string, written: string[]): string[] {
  const sinceStr = toDateString(since)
  const have = new Set(written)
  const out: string[] = []
  const firstMonday = mondayOf(new Date(since))
  if (toDateString(firstMonday) < sinceStr) firstMonday.setDate(firstMonday.getDate() + 7)
  for (const d = new Date(firstMonday); toDateString(d) <= untilStr; d.setDate(d.getDate() + 7)) {
    const week = toDateString(d)
    if (!have.has(week)) out.push(week)
  }
  return out
}

// PAY PER LEAD, WHEREVER IT IS (2026-11-17: "we need to account for the pay
// per lead being merged over to Google Ads"). Google moved Local Services into
// Google Ads as a Performance Max campaign with pay-per-lead goals, and the
// standalone LSA dashboard goes away. CAMPAIGN_QUERY only returns days with
// metrics, so a pay-per-lead campaign that is paused, or has not spent in the
// window, never showed up and the account read as "no LSA". This reads every
// campaign on an account that is not removed, with no date at all.
//
// campaign.pmax_campaign_settings.local_services_enabled is how Google marks
// a Performance Max campaign that IS Local Services (Google Ads API, "Local
// Services campaigns"). An API version that does not know the field refuses
// the whole query, so the basic one follows and the name decides, as before.
const INVENTORY_FIELDS =
  'campaign.id, campaign.name, campaign.status, campaign.advertising_channel_type, campaign.advertising_channel_sub_type, campaign.bidding_strategy_type'
const INVENTORY_QUERY = (withPpl: boolean) =>
  `SELECT ${INVENTORY_FIELDS}${withPpl ? ', campaign.pmax_campaign_settings.local_services_enabled' : ''} FROM campaign WHERE campaign.status != 'REMOVED'`

export type CampaignInfo = {
  id: string
  name: string
  status: string
  type: string
  sub_type: string
  bidding: string
  // Google's own flag; null when the API version could not be asked.
  local_services: boolean | null
  // Local Services / pay per lead, by the flag, the type or the name.
  ppl: boolean
  // Pay per lead only: whether Google will serve it and what is in the way.
  serving?: PplServing
  serving_error?: string
}

export type PplServing = {
  primary_status: string
  reasons: string[]
  serving_status: string
  budget: number | null
}

// WHY A PAY-PER-LEAD CAMPAIGN IS NOT SPENDING (2026-11-16, "how do I get
// Luccia back to live spending"). ENABLED only says nobody paused it: Luccia,
// MCL and Supreme all read ENABLED with nothing ever spent. primary_status
// says whether Google can serve it (ELIGIBLE, LIMITED, NOT_ELIGIBLE, PENDING,
// MISCONFIGURED ...) and primary_status_reasons say what is in the way. The
// budget is asked for too, and dropped if the API will not join it.
const PPL_STATUS_FIELDS = 'campaign.id, campaign.primary_status, campaign.primary_status_reasons, campaign.serving_status'

export function pplServingRow(r: any): [string, PplServing] {
  const c = r?.campaign || {}
  const micros = r?.campaignBudget?.amountMicros
  return [
    String(c.id ?? ''),
    {
      primary_status: String(c.primaryStatus || ''),
      reasons: Array.isArray(c.primaryStatusReasons) ? c.primaryStatusReasons.map(String) : [],
      serving_status: String(c.servingStatus || ''),
      budget: micros == null ? null : Math.round(Number(micros) / 10000) / 100,
    },
  ]
}

async function pplServing(customerId: string, ids: string[], token: string): Promise<Map<string, PplServing>> {
  const where = `campaign.id IN (${ids.map((id) => id.replace(/\D/g, '')).join(', ')})`
  let rows: any[]
  try {
    rows = await gaqlEither(customerId, `SELECT ${PPL_STATUS_FIELDS}, campaign_budget.amount_micros FROM campaign WHERE ${where}`, token)
  } catch {
    rows = await gaqlEither(customerId, `SELECT ${PPL_STATUS_FIELDS} FROM campaign WHERE ${where}`, token)
  }
  return new Map(rows.map(pplServingRow))
}

/** A campaign from the inventory read, and whether it is pay per lead. */
export function campaignInfo(r: any): CampaignInfo {
  const c = r?.campaign || {}
  const type = String(c.advertisingChannelType || '')
  const flag = c.pmaxCampaignSettings?.localServicesEnabled
  const localServices = typeof flag === 'boolean' ? flag : null
  return {
    id: String(c.id ?? ''),
    name: String(c.name || ''),
    status: String(c.status || ''),
    type,
    sub_type: String(c.advertisingChannelSubType || ''),
    bidding: String(c.biddingStrategyType || ''),
    local_services: localServices,
    ppl: isLsaCampaign(type, c.name) || (type.toUpperCase() === 'PERFORMANCE_MAX' && localServices === true),
  }
}

/** Every campaign on an account that is not removed, pay per lead marked. */
async function inventory(customerId: string, token: string): Promise<{ campaigns: CampaignInfo[]; flagRead: boolean }> {
  let rows: any[]
  let flagRead = true
  try {
    rows = await gaqlEither(customerId, INVENTORY_QUERY(true), token)
  } catch {
    // The field is refused by an older version, or the account refused us:
    // the basic read tells which, and throws the real error if it is access.
    rows = await gaqlEither(customerId, INVENTORY_QUERY(false), token)
    flagRead = false
  }
  const campaigns = rows.map(campaignInfo).filter((c) => c.id)
  const ppl = campaigns.filter((c) => c.ppl)
  if (ppl.length) {
    // Never fails the inventory: a refused status read is noted on each.
    try {
      const serving = await pplServing(customerId, ppl.map((c) => c.id), token)
      for (const c of ppl) if (serving.has(c.id)) c.serving = serving.get(c.id)
    } catch (err) {
      for (const c of ppl) c.serving_error = String(err instanceof Error ? err.message : err).slice(0, 300)
    }
  }
  return { campaigns, flagRead }
}

/** The pay-per-lead campaigns as kept on the client row (clients.lsa_campaigns). */
function pplSummary(list: CampaignInfo[], account: string) {
  return list
    .filter((c) => c.ppl)
    .map((c) => ({
      id: c.id,
      name: c.name,
      status: c.status,
      type: c.type,
      account,
      ...(c.serving ? { primary_status: c.serving.primary_status, reasons: c.serving.reasons, budget: c.serving.budget } : {}),
    }))
}

async function serve(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return json({}, 200)

  const supabaseUrl = Deno.env.get('SUPABASE_URL')!
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  const db = {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
    'Content-Type': 'application/json',
  }

  let body: Record<string, any> = {}
  try {
    body = await req.json()
  } catch {
    // A cron POST with no body is normal.
  }

  // CONNECTION CHECK: {check: true}. Proves the four secrets work before any
  // client has a customer id, which is the state the setup sits in for a
  // while: the token exchange, then the accounts this login can see, then
  // the accounts linked under the manager. Each failure names its step.
  if (body.check) {
    try {
      const manager = bareId(Deno.env.get('GOOGLE_ADS_LOGIN_CUSTOMER_ID'))
      const token = await accessToken()
      const version = await apiVersion(token)
      const acc = await fetch(`https://googleads.googleapis.com/${version}/customers:listAccessibleCustomers`, {
        headers: { Authorization: `Bearer ${token}` },
      })
      const accBody = await acc.json().catch(() => null)
      if (!acc.ok) {
        const detail = accBody?.error?.message || accBody?.[0]?.error?.message || `Google Ads API returned ${acc.status}`
        return json(
          {
            ok: false,
            step: 'list accessible customers',
            error: `${detail}. The login works but the Google Ads API refused it: the Cloud project is probably still on Test access (needs Explorer), or the API is not enabled on the project that issued the OAuth client.`,
            api_version: version,
          },
          502
        )
      }
      const accessible = (accBody?.resourceNames || []).map((r: string) => r.replace('customers/', ''))
      // Name each account the login holds directly, so "1553921574" reads as
      // whose account it is. Each is asked as itself; a failure is reported
      // beside the id rather than failing the check.
      const named = await Promise.all(
        accessible.map(async (id: string) => {
          try {
            const rows = await gaql(id, 'SELECT customer.id, customer.descriptive_name, customer.manager, customer.currency_code FROM customer', token, id)
            const c = rows[0]?.customer || {}
            return { id, name: c.descriptiveName || '', manager: Boolean(c.manager), currency: c.currencyCode || '' }
          } catch (err) {
            return { id, error: String(err instanceof Error ? err.message : err) }
          }
        })
      )
      let linked: LinkedAccount[] = []
      let linkedError = ''
      if (manager) {
        try {
          linked = await linkedAccounts(token, manager)
        } catch (err) {
          linkedError = String(err instanceof Error ? err.message : err)
        }
      }
      return json({
        ok: true,
        token: 'ok',
        api_version: version,
        manager: manager || null,
        manager_visible: manager ? accessible.includes(manager) : null,
        accessible_customers: named,
        linked_accounts: linked,
        ...(linkedError ? { linked_error: linkedError } : {}),
        ...(!manager ? { note: 'GOOGLE_ADS_LOGIN_CUSTOMER_ID is not set; the sync needs it to reach client accounts through the manager.' } : {}),
      })
    } catch (err) {
      return json({ ok: false, step: 'refresh token', error: String(err instanceof Error ? err.message : err) }, 502)
    }
  }

  // DISCOVER: {discover: true, dry_run?: true}. What is linked under the
  // manager, matched to clients by name; saves the sure matches unless dry.
  // The client page's "Find their account" button calls this dry and offers
  // the list; the nightly run calls it for real before syncing.
  if (body.discover) {
    try {
      const manager = bareId(Deno.env.get('GOOGLE_ADS_LOGIN_CUSTOMER_ID'))
      if (!manager) return json({ ok: false, error: 'GOOGLE_ADS_LOGIN_CUSTOMER_ID is not set; discovery reads the accounts linked under the manager.' }, 500)
      const token = await accessToken()
      const found = await discover(supabaseUrl, db, token, manager, { dryRun: Boolean(body.dry_run) })
      return json({ ok: true, manager, ...found })
    } catch (err) {
      return json({ ok: false, error: String(err instanceof Error ? err.message : err) }, 502)
    }
  }

  // INVENTORY: {inventory: true, customer_id? | client_id? | (neither: every
  // account the login can see)}. Read only. Every campaign on the account
  // that is not removed, spending or not, which ones are pay per lead, and
  // how many Local Services leads the account holds. The answer to "they had
  // LSA and it disappeared": it is either here, paused, or in an account we
  // cannot see yet.
  if (body.inventory) {
    try {
      const manager = bareId(Deno.env.get('GOOGLE_ADS_LOGIN_CUSTOMER_ID'))
      const token = await accessToken()
      const clientsRes = await fetch(`${supabaseUrl}/rest/v1/clients?select=id,name,google_ads_customer_id,google_ads_extra_customer_ids,lsa_customer_id,archived`, { headers: db })
      const clientRows = clientsRes.ok ? await clientsRes.json() : []
      const owner = (id: string) =>
        clientRows
          .filter((c: any) => bareId(c.google_ads_customer_id) === id || bareId(c.lsa_customer_id) === id || extraIdsOf(c).includes(id))
          .map((c: any) => `${c.name}${c.archived ? ' (archived)' : ''}`)
      let targets: { id: string; name: string }[] = []
      if (body.customer_id) targets = [{ id: bareId(body.customer_id), name: '' }]
      else if (body.client_id) {
        const c = clientRows.find((x: any) => x.id === String(body.client_id))
        if (!c) return json({ ok: false, error: 'No such client.' }, 404)
        targets = [...new Set([bareId(c.google_ads_customer_id), ...extraIdsOf(c), bareId(c.lsa_customer_id)].filter(Boolean))].map((id) => ({ id, name: c.name }))
        if (!targets.length) return json({ ok: false, error: `${c.name} has no Google Ads account saved.` }, 400)
      } else {
        const linked = manager ? await linkedAccounts(token, manager).catch(() => []) : []
        const direct = await directAccounts(token, manager, new Set(linked.map((a) => a.id)))
        targets = [...linked, ...direct].filter((a) => !a.manager).map((a) => ({ id: a.id, name: a.name }))
      }
      let flagRead = true
      const accounts = await Promise.all(
        targets.map(async (t) => {
          try {
            const inv = await inventory(t.id, token)
            if (!inv.flagRead) flagRead = false
            const ppl = inv.campaigns.filter((c) => c.ppl)
            let leads: number | null = null
            let lastLead = ''
            let leadsError = ''
            if (ppl.length) {
              try {
                const found = await gaqlEither(t.id, LEADS_QUERY, token)
                leads = found.length
                for (const r of found) {
                  const at = String(r.localServicesLead?.creationDateTime || '')
                  if (at > lastLead) lastLead = at
                }
              } catch (err) {
                leadsError = String(err instanceof Error ? err.message : err)
              }
            }
            return {
              id: t.id,
              name: t.name,
              clients: owner(t.id),
              campaigns: inv.campaigns.map((c) => ({ name: c.name, status: c.status, type: c.type, ppl: c.ppl, local_services: c.local_services })),
              pay_per_lead: ppl.map((c) => ({ id: c.id, name: c.name, status: c.status, type: c.type, serving: c.serving || null, ...(c.serving_error ? { serving_error: c.serving_error } : {}) })),
              leads,
              last_lead: lastLead || null,
              ...(leadsError ? { leads_error: leadsError } : {}),
            }
          } catch (err) {
            return { id: t.id, name: t.name, clients: owner(t.id), error: String(err instanceof Error ? err.message : err) }
          }
        })
      )
      return json({ ok: true, local_services_flag_read: flagRead, accounts })
    } catch (err) {
      return json({ ok: false, error: String(err instanceof Error ? err.message : err) }, 502)
    }
  }

  const days = Math.max(1, Math.min(90, num(body.days) || LOOKBACK_DAYS))
  const until = new Date()
  const since = new Date()
  since.setDate(since.getDate() - (days - 1))
  const sinceStr = toDateString(since)
  const untilStr = toDateString(until)

  try {
    // A full run first fills in any client whose account has been linked
    // since last time, so a client accepted yesterday syncs today with
    // nobody typing anything. Never allowed to stop the sync itself.
    let discovered: Record<string, unknown> | null = null
    if (!body.client_id) {
      const manager = bareId(Deno.env.get('GOOGLE_ADS_LOGIN_CUSTOMER_ID'))
      if (manager) {
        try {
          const token = await accessToken()
          const found = await discover(supabaseUrl, db, token, manager)
          discovered = {
            linked: found.linked.length,
            saved: found.saved,
            saved_lsa: found.saved_lsa,
            pending: found.pending,
            without_id: found.without_id.map((c) => c.client),
            ...(found.failed ? { failed: found.failed } : {}),
          }
        } catch (err) {
          discovered = { error: String(err instanceof Error ? err.message : err) }
        }
      }
    }

    const filter = body.client_id ? `&id=eq.${encodeURIComponent(String(body.client_id))}` : ''
    const clientsRes = await fetch(
      `${supabaseUrl}/rest/v1/clients?select=id,name,google_ads_customer_id,google_ads_extra_customer_ids,lsa_customer_id,lsa_active` +
        `&or=(google_ads_customer_id.not.is.null,lsa_customer_id.not.is.null)&archived=eq.false${filter}`,
      { headers: db }
    )
    const clients = await clientsRes.json()
    if (!clientsRes.ok) return json({ error: 'Could not read clients', detail: clients }, 500)
    if (!clients.length) {
      return json({
        ok: true,
        note:
          'No client has a Google Ads or Local Services customer id, so there was nothing to sync. Once a client account is linked under the manager the id is found and saved here by itself; or put the 10-digit customer id on the client.',
        window: { since: sinceStr, until: untilStr },
        ...(discovered ? { discovered } : {}),
        results: [],
      })
    }

    const token = await accessToken()
    const results: Record<string, unknown>[] = []
    // The last seven days of the window, for "Local Services is spending".
    const sevenAgo = new Date()
    sevenAgo.setDate(sevenAgo.getDate() - 6)
    const sevenAgoStr = toDateString(sevenAgo)

    // How the last sync went, on the client row, so a page can tell "no
    // spend" from "Google refused us" without running the sync itself. A
    // failure to write it never fails the sync.
    const patchClient = async (clientId: string, patch: Record<string, unknown>) => {
      try {
        await fetch(`${supabaseUrl}/rest/v1/clients?id=eq.${encodeURIComponent(clientId)}`, {
          method: 'PATCH',
          headers: { ...db, Prefer: 'return=minimal' },
          body: JSON.stringify(patch),
        })
      } catch {
        // The result line still carries it.
      }
    }
    const stamp = (clientId: string, error: string | null) =>
      patchClient(clientId, { google_ads_synced_at: new Date().toISOString(), google_ads_sync_error: error ? error.slice(0, 1000) : null })

    for (const client of clients) {
      const customerId = bareId(client.google_ads_customer_id)
      const lsaAccountId = bareId(client.lsa_customer_id)
      // A client whose only Google account is Local Services has no Search
      // id. They used to be skipped here, so their leads never landed.
      if (!customerId && !lsaAccountId) {
        results.push({ client: client.name, error: 'No Google Ads or Local Services customer id with digits in it.' })
        continue
      }

      // One client's revoked link must not stop the rest of the run.
      try {
        // Everything one account holds for the window. The main account and
        // each of the client's other accounts are read the same way. A
        // Local-Services-only client has no Search account to ask for
        // keywords, so that read is skipped and the LSA block below does
        // the campaign and lead reads.
        const readAccount = (account: string) =>
          Promise.all([
            gaqlEither(account, KEYWORD_QUERY(sinceStr, untilStr), token),
            gaqlEither(account, SEARCH_TERM_QUERY(sinceStr, untilStr), token),
            gaqlEither(account, CAMPAIGN_QUERY(sinceStr, untilStr), token),
            // Every campaign, spending or not, so a paused pay-per-lead one is
            // found. Never allowed to fail the client's sync.
            inventory(account, token).then(
              (v) => ({ ...v, error: '' }),
              (err) => ({ campaigns: [] as CampaignInfo[], flagRead: false, error: String(err instanceof Error ? err.message : err) })
            ),
          ])
        type Source = { account: string; keywords: any[]; terms: any[]; campaigns: any[]; inv: { campaigns: CampaignInfo[]; error: string } }
        const sources: Source[] = []
        const extraStatus: Record<string, Record<string, unknown>> = {}
        if (customerId) {
          const [keywords, terms, campaigns, inv] = await readAccount(customerId)
          sources.push({ account: customerId, keywords, terms, campaigns, inv })
        }
        // THE CLIENT'S OTHER ACCOUNTS (2026-11-25). Read one at a time, each
        // in its own try: an account we cannot reach is written down against
        // that account and the rest of the client still syncs. The main
        // account failing is still the client failing, as before.
        for (const account of extraIdsOf(client)) {
          try {
            const [k, t, c, i] = await readAccount(account)
            sources.push({ account, keywords: k, terms: t, campaigns: c, inv: i })
            extraStatus[account] = {
              ok: true,
              error: null,
              spend: Number(c.reduce((sum: number, r: any) => sum + fromMicros(r.metrics?.costMicros), 0).toFixed(2)),
              campaigns: i.campaigns.length,
              synced_at: new Date().toISOString(),
            }
          } catch (err) {
            extraStatus[account] = { ok: false, error: String(err instanceof Error ? err.message : err).slice(0, 600), synced_at: new Date().toISOString() }
          }
        }
        // The campaigns Google runs as Local Services, by id, so their rows
        // are labelled pay per lead whatever they are called.
        const pplIds = new Set(sources.flatMap((s) => s.inv.campaigns.filter((c) => c.ppl).map((c) => c.id)))

        const keywordRows = sources.flatMap((s) => s.keywords.map((r: any) => ({
          client_id: client.id,
          date: r.segments?.date,
          customer_id: s.account,
          campaign_id: String(r.campaign?.id ?? ''),
          campaign_name: r.campaign?.name ?? null,
          ad_group_id: String(r.adGroup?.id ?? ''),
          ad_group_name: r.adGroup?.name ?? null,
          criterion_id: String(r.adGroupCriterion?.criterionId ?? ''),
          keyword_text: r.adGroupCriterion?.keyword?.text ?? null,
          match_type: r.adGroupCriterion?.keyword?.matchType ?? null,
          status: r.adGroupCriterion?.status ?? null,
          impressions: num(r.metrics?.impressions),
          clicks: num(r.metrics?.clicks),
          cost: fromMicros(r.metrics?.costMicros),
          conversions: num(r.metrics?.conversions),
          conversion_value: num(r.metrics?.conversionsValue),
        })))

        const termRows = sources.flatMap((s) => s.terms.map((r: any) => ({
          client_id: client.id,
          date: r.segments?.date,
          customer_id: s.account,
          campaign_id: String(r.campaign?.id ?? ''),
          campaign_name: r.campaign?.name ?? null,
          ad_group_id: String(r.adGroup?.id ?? ''),
          // Capped because this is half of a btree unique key and Postgres
          // rejects an index entry over ~2700 bytes. A search term that long
          // is a scrape, not a person.
          search_term: String(r.searchTermView?.searchTerm ?? '').slice(0, 500),
          keyword_text: r.segments?.keyword?.info?.text ?? null,
          match_type: r.segments?.keyword?.info?.matchType ?? null,
          status: r.searchTermView?.status ?? null,
          impressions: num(r.metrics?.impressions),
          clicks: num(r.metrics?.clicks),
          cost: fromMicros(r.metrics?.costMicros),
          conversions: num(r.metrics?.conversions),
        })))

        // The unique key is (client, date, ad_group, criterion) and Google can
        // return the same keyword twice in a window when something about it
        // changed mid-flight. Postgres refuses a batch that conflicts with
        // ITSELF -- "ON CONFLICT DO UPDATE cannot affect row a second time" --
        // so the batch is deduplicated before it is sent, summing the metrics
        // rather than letting one row win.
        const dedupe = (rows: any[], key: (r: any) => string) => {
          const byKey = new Map<string, any>()
          for (const row of rows) {
            if (!row.date) continue
            const k = key(row)
            const seen = byKey.get(k)
            if (!seen) {
              byKey.set(k, row)
              continue
            }
            seen.impressions += row.impressions
            seen.clicks += row.clicks
            seen.cost += row.cost
            seen.conversions += row.conversions
            if ('conversion_value' in seen) seen.conversion_value += row.conversion_value
          }
          return [...byKey.values()]
        }

        const keywordsOut = dedupe(keywordRows, (r) => `${r.date}|${r.ad_group_id}|${r.criterion_id}`)
        const termsOut = dedupe(termRows, (r) => `${r.date}|${r.ad_group_id}|${r.search_term}`)

        const write = async (table: string, rows: any[], conflict: string) => {
          if (!rows.length) return
          // Chunked: one client-fortnight of search terms is routinely
          // thousands of rows and a single body large enough to be refused.
          for (let i = 0; i < rows.length; i += 500) {
            const res = await fetch(`${supabaseUrl}/rest/v1/${table}?on_conflict=${conflict}`, {
              method: 'POST',
              headers: { ...db, Prefer: 'resolution=merge-duplicates,return=minimal' },
              body: JSON.stringify(rows.slice(i, i + 500)),
            })
            if (!res.ok) throw new Error(`${table}: ${await res.text()}`)
          }
        }

        await write('google_keyword_daily', keywordsOut, 'client_id,date,ad_group_id,criterion_id')
        await write('google_search_term_daily', termsOut, 'client_id,date,ad_group_id,search_term')

        // Campaign grain, daily, every metric. This is the table the Google
        // Search report reads for its totals: it counts every campaign type,
        // where the keyword table only holds what Search keywords did.
        // A Performance Max campaign Google marks as Local Services is stored
        // as PAY_PER_LEAD, so every report can tell it from an ordinary
        // Performance Max campaign without trusting its name.
        const typeOf = (r: any) => {
          const t = r.campaign?.advertisingChannelType ?? null
          return t === 'PERFORMANCE_MAX' && pplIds.has(String(r.campaign?.id ?? '')) ? 'PAY_PER_LEAD' : t
        }
        const campaignRow = (r: any, account: string) => ({
          client_id: client.id,
          date: r.segments?.date,
          customer_id: account,
          campaign_id: String(r.campaign?.id ?? ''),
          campaign_name: r.campaign?.name ?? null,
          campaign_type: typeOf(r),
          campaign_status: r.campaign?.status ?? null,
          impressions: num(r.metrics?.impressions),
          clicks: num(r.metrics?.clicks),
          cost: fromMicros(r.metrics?.costMicros),
          conversions: num(r.metrics?.conversions),
          conversion_value: num(r.metrics?.conversionsValue),
        })
        const campaignRows = dedupe(
          sources.flatMap((s) => s.campaigns.map((r: any) => campaignRow(r, s.account))),
          (r) => `${r.date}|${r.campaign_id}`
        )
        await write('google_campaign_daily', campaignRows, 'client_id,date,campaign_id')

        // LOCAL SERVICES. The account's own Local Services campaigns are in
        // campaignRows already (every type is read). A client whose Local
        // Services account is separate from their Search account carries
        // its id in lsa_customer_id: that account is read for campaigns too,
        // into the same table under its own customer id. Then the leads,
        // from every account that showed a Local Services campaign.
        let lsaRows = campaignRows.filter((r) => isLsaCampaign(r.campaign_type, r.campaign_name))
        const lsaAccounts = new Set<string>()
        // An account with a pay-per-lead campaign gets its leads read even
        // when nothing spent in the window: the campaign is paused, or new.
        for (const s of sources) {
          if (lsaRows.some((r) => r.customer_id === s.account) || s.inv.campaigns.some((c) => c.ppl)) lsaAccounts.add(s.account)
        }
        let pplList = sources.flatMap((s) => pplSummary(s.inv.campaigns, s.account))
        const inventoryError = sources
          .filter((s) => s.inv.error)
          .map((s) => `campaign list of ${s.account}: ${s.inv.error}`)
          .join(' · ')
        const lsaAccount = bareId(client.lsa_customer_id)
        let lsaError = ''
        // Campaign days from a Local Services account that is not already one
        // of the Search accounts. The weekly roll-up reads these too, Search
        // and Local Services split apart.
        let separateCampaignRows: any[] = []
        if (lsaAccount && !sources.some((s) => s.account === lsaAccount)) {
          try {
            const moreInv = await inventory(lsaAccount, token).catch(() => ({ campaigns: [] as CampaignInfo[], flagRead: false }))
            for (const c of moreInv.campaigns) if (c.ppl) pplIds.add(c.id)
            pplList = [...pplList, ...pplSummary(moreInv.campaigns, lsaAccount)]
            const more = await gaqlEither(lsaAccount, CAMPAIGN_QUERY(sinceStr, untilStr), token)
            const moreRows = dedupe(more.map((r: any) => campaignRow(r, lsaAccount)), (r) => `${r.date}|${r.campaign_id}`)
            separateCampaignRows = moreRows
            await write('google_campaign_daily', moreRows, 'client_id,date,campaign_id')
            const moreLsa = moreRows.filter((r) => isLsaCampaign(r.campaign_type, r.campaign_name))
            lsaRows = [...lsaRows, ...moreLsa]
            if (moreLsa.length || moreInv.campaigns.some((c) => c.ppl)) lsaAccounts.add(lsaAccount)
          } catch (err) {
            lsaError = `Local Services account ${lsaAccount}: ${String(err instanceof Error ? err.message : err)}`
          }
        }
        const leadRows: Record<string, unknown>[] = []
        // True once any account's lead read answered, even with nothing in
        // the window. All of them failing leaves this false so the weekly
        // line falls back to the campaigns' conversions.
        let leadsKnown = false
        for (const acct of lsaAccounts) {
          try {
            const found = await gaqlEither(acct, LEADS_QUERY, token)
            leadsKnown = true
            for (const r of found) {
              const l = r.localServicesLead
              if (!l?.id) continue
              const created = String(l.creationDateTime || '')
              const date = created.slice(0, 10)
              if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < sinceStr) continue
              leadRows.push({
                client_id: client.id,
                customer_id: acct,
                lead_id: String(l.id),
                lead_type: l.leadType ?? null,
                category_id: l.categoryId ?? null,
                service_id: l.serviceId ?? null,
                lead_status: l.leadStatus ?? null,
                lead_charged: Boolean(l.leadCharged),
                credit_state: l.creditDetails?.creditState ?? null,
                credit_updated_at: l.creditDetails?.creditStateLastUpdateDateTime ? String(l.creditDetails.creditStateLastUpdateDateTime) : null,
                created_at_google: created,
                created_date: date,
                locale: l.locale ?? null,
              })
            }
          } catch (err) {
            lsaError = `${lsaError ? `${lsaError} · ` : ''}leads from ${acct}: ${String(err instanceof Error ? err.message : err)}`
          }
        }
        if (leadRows.length) await write('lsa_leads', leadRows, 'client_id,lead_id')

        // ROWS FROM AN ACCOUNT THAT IS NOT THIS CLIENT'S (2026-11-17). Two
        // clients once carried the same account id (Active Air Heating and
        // Cooling's on Active air quality's row too), so the same spend was
        // counted twice on the Performance page and in Active air quality's
        // weekly numbers. The window was just re-read from the client's own
        // accounts, so whatever it holds for this client from any other
        // account goes. Outside the window nothing is touched.
        // An extra account that could not be read this time is still the
        // client's own: its rows from the last good read stay.
        const own = [...new Set([customerId, ...extraIdsOf(client), lsaAccount].filter(Boolean))].join(',')
        for (const table of ['google_campaign_daily', 'google_keyword_daily', 'google_search_term_daily']) {
          await fetch(
            `${supabaseUrl}/rest/v1/${table}?client_id=eq.${encodeURIComponent(client.id)}&date=gte.${sinceStr}&date=lte.${untilStr}&customer_id=not.in.(${own})`,
            { method: 'DELETE', headers: { ...db, Prefer: 'return=minimal' } }
          ).catch(() => {})
        }
        const lsaSpend7 = lsaRows.filter((r) => String(r.date) >= sevenAgoStr).reduce((s, r) => s + r.cost, 0)
        const lsaPatch: Record<string, unknown> = {}
        // Which pay-per-lead campaigns the account holds right now, spending
        // or not, so the reports can say "set up, paused in Google" instead
        // of "not connected". Only written when the list was read.
        if (!inventoryError) lsaPatch.lsa_campaigns = pplList.length ? pplList : null
        if (lsaAccounts.size || lsaError || !customerId) {
          // The switch goes ON by itself when Local Services is spending
          // (the Client tiers board and the brief read it); never off.
          lsaPatch.lsa_synced_at = new Date().toISOString()
          lsaPatch.lsa_sync_error = lsaError ? lsaError.slice(0, 1000) : null
          if (lsaSpend7 > 0 && !client.lsa_active) lsaPatch.lsa_active = true
        }
        if (Object.keys(lsaPatch).length) await patchClient(client.id, lsaPatch)
        // How each of the other accounts read, on the client row, so the
        // client page can say which one Google refused. Null with none.
        const extras = extraIdsOf(client)
        await patchClient(client.id, { google_ads_extra_status: extras.length ? extraStatus : null })
        const extraErrors = extras.filter((id) => extraStatus[id]?.ok === false).map((id) => ({ account: id, error: String(extraStatus[id].error || '') }))

        // THE ROLL-UP. Google Search is every campaign that is not Local
        // Services. Local Services spend and its leads are a second weekly
        // row, channel 'LSA Synced', so a hand-logged 'LSA' week is never
        // overwritten. Leads are the lead records when that read answered.
        // Weeks outside this run's window are left as they are: the next
        // run of this same window rewrites them again, and a wider sync
        // (Sync Google, up to 90 days) backfills further. Both writes are
        // upserts of the sync's own rows.
        const rolled = rollWeeklyKpis(
          [...campaignRows, ...separateCampaignRows],
          leadsKnown ? leadRows.map((l) => ({ created_date: String(l.created_date || '') })) : null,
        )
        const kpiRow = (channel: string, v: WeeklyKpiBucket) => ({
          client_id: client.id,
          week_of: v.week_of,
          channel,
          ad_spend: v.ad_spend,
          // weekly_kpis.leads is an integer; the roll-up already rounded.
          leads: v.leads,
          notes: SYNCED_KPI_NOTES,
        })
        const kpiRows = rolled.google.map((v) => kpiRow('Google Search', v))
        const lsaKpiRows = rolled.lsa.map((v) => kpiRow(LSA_SYNCED_CHANNEL, v))
        const weeklyRows = [...kpiRows, ...lsaKpiRows]

        if (weeklyRows.length) {
          const res = await fetch(
            `${supabaseUrl}/rest/v1/weekly_kpis?on_conflict=client_id,week_of,channel`,
            {
              method: 'POST',
              headers: { ...db, Prefer: 'resolution=merge-duplicates,return=minimal' },
              body: JSON.stringify(weeklyRows),
            }
          )
          if (!res.ok) throw new Error(`weekly_kpis: ${await res.text()}`)
        }
        // A whole week inside the window with nothing synced keeps no number
        // from before (the shared-account case above): a SYNCED row for it
        // goes to zero. A week typed by hand is never touched: the patch
        // matches the sync's notes, and hand-logged LSA is a different channel.
        const zeroSynced = async (channel: string, weeks: string[]) => {
          if (!weeks.length) return
          await fetch(
            `${supabaseUrl}/rest/v1/weekly_kpis?client_id=eq.${encodeURIComponent(client.id)}&channel=eq.${encodeURIComponent(channel)}&notes=eq.${encodeURIComponent('Synced from Google Ads')}&week_of=in.(${weeks.join(',')})`,
            { method: 'PATCH', headers: { ...db, Prefer: 'return=minimal' }, body: JSON.stringify({ ad_spend: 0, leads: 0 }) }
          ).catch(() => {})
        }
        await zeroSynced('Google Search', syncedWeeksToZero(since, untilStr, rolled.google.map((r) => r.week_of)))
        await zeroSynced(LSA_SYNCED_CHANNEL, syncedWeeksToZero(since, untilStr, rolled.lsa.map((r) => r.week_of)))

        results.push({
          client: client.name,
          customer_id: customerId || lsaAccountId,
          ...(extras.length ? { accounts: [customerId, ...extras].filter(Boolean), ...(extraErrors.length ? { extra_errors: extraErrors } : {}) } : {}),
          keywords: keywordsOut.length,
          search_terms: termsOut.length,
          campaign_days: campaignRows.length + separateCampaignRows.length,
          weeks: kpiRows.length,
          spend: Number(kpiRows.reduce((s, r) => s + r.ad_spend, 0).toFixed(2)),
          leads: kpiRows.reduce((s, r) => s + r.leads, 0),
          ...(lsaAccounts.size || lsaAccount || lsaError
            ? {
                lsa: {
                  accounts: [...lsaAccounts],
                  // Every pay-per-lead campaign held, with its status.
                  campaigns: pplList.map((c) => `${c.name} (${c.status})`),
                  campaign_days: lsaRows.length,
                  spend: Number(lsaRows.reduce((s, r) => s + r.cost, 0).toFixed(2)),
                  leads: leadRows.length,
                  charged: leadRows.filter((l) => l.lead_charged).length,
                  weeks: lsaKpiRows.length,
                  ...(lsaSpend7 > 0 && !client.lsa_active ? { marked_live: true } : {}),
                  ...(lsaError ? { error: lsaError } : {}),
                },
              }
            : {}),
          ...(inventoryError ? { inventory_error: inventoryError } : {}),
        })
        // A Local-Services-only client has no Search sync to stamp. The LSA
        // stamp above is the one that says the read happened.
        if (customerId) await stamp(client.id, null)
      } catch (err) {
        const message = String(err instanceof Error ? err.message : err)
        results.push({
          client: client.name,
          customer_id: customerId || lsaAccountId,
          error: message,
        })
        if (customerId) await stamp(client.id, message)
        else await patchClient(client.id, { lsa_synced_at: new Date().toISOString(), lsa_sync_error: message.slice(0, 1000) })
      }
    }

    // Calls ride the same nightly run. A failure here does not undo the
    // Google campaign sync above: the answer still says ok, and `calls`
    // carries the reason. First run takes 30 days; later runs take 14,
    // unless this call asked for a longer window.
    let calls: unknown = null
    try {
      const res = await fetch(`${supabaseUrl}/functions/v1/sync-call-leads`, {
        method: 'POST',
        headers: db,
        body: JSON.stringify({ days, ...(body.client_id ? { client_id: body.client_id } : {}) }),
        signal: AbortSignal.timeout(120_000),
      })
      calls = await res.json().catch(() => ({ error: `call sync returned ${res.status}` }))
    } catch (err) {
      calls = { error: String(err instanceof Error ? err.message : err) }
    }

    return json({ ok: true, window: { since: sinceStr, until: untilStr }, ...(discovered ? { discovered } : {}), results, calls })
  } catch (err) {
    return json({ error: String(err instanceof Error ? err.message : err) }, 500)
  }
}

// Registered only under Deno, so scripts/check-google-ads-match.mjs can
// import matchAccounts above and run it without a Deno runtime.
// deno-lint-ignore no-explicit-any
if (typeof (globalThis as any).Deno?.serve === 'function') {
  Deno.serve(serve)
}
