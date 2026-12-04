// google-manage: the few changes the CRM makes in a client's Google Ads
// account.
//
// 2026-12-04: "Right now Google is proposals only, so a campaign burning $300
// with zero conversions sits there until someone gets to it." Until now the
// CRM could only read Google Ads (google-daily-sync). This is the write side,
// kept narrow on purpose:
//
//   overview        every campaign that is not removed, on or paused, with
//                   its daily budget and its ad groups
//   set_status      turn a campaign or an ad group on or off
//   set_budget      change a campaign's daily budget
//   add_negative    block a search term on a campaign (a negative keyword)
//   remove_negative take one back off, which is how adding one is undone
//
// Nothing here makes a campaign, an ad group, an ad or a keyword, and
// nothing removes one.
//
// WHO MAY CALL IT: the CRM itself (the Bot door, with the service key) or
// somebody on the team who is signed in (the Team page putting a Bot's
// change back). Nobody else: ../_shared/callerGuard.js. What a Bot may do
// with it, and inside what limits, is the Bot door's business
// (bot-door/googleHands.js); this function does what it is asked.
//
// THE ACCOUNT COMES FROM THE CRM, never from the request. A call names a
// client, and every address below is built under that client's own customer
// id, so a campaign id from somebody else's account is simply not found.
//
// validate_only: true has Google check a change and make nothing, which is
// how this is tried against a live account.
//
// It signs in the way google-daily-sync does (the same secrets, the same
// climb to the newest API version Google still answers); those few helpers
// are copied from there rather than shared, like the rest of the functions.
//
// Too long to deploy by pasting: built into model.js
// (`npm run function-model -- google-manage`) and deployed through deploy.ts.
// Deploy with JWT verification ON.

import { createCallerGuard } from '../_shared/callerGuard.js'
import { allCustomerIds } from '../../../src/lib/googleAdsId.js'

const TOKEN_URL = 'https://oauth2.googleapis.com/token'
// The floor, not the version: see apiVersion() and google-daily-sync.
const DEFAULT_API_VERSION = 'v23'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...CORS } })
}

const digits = (v: unknown) => String(v ?? '').replace(/\D/g, '')
/** Google's int64 fields arrive as strings in REST JSON. */
const num = (v: unknown) => Number(v) || 0

let liveVersion: string | null = null
let cachedToken: { token: string; expiresAt: number } | null = null

async function accessToken(): Promise<string> {
  if (cachedToken && cachedToken.expiresAt > Date.now() + 60_000) return cachedToken.token
  const clientId = Deno.env.get('GOOGLE_ADS_CLIENT_ID')
  const clientSecret = Deno.env.get('GOOGLE_ADS_CLIENT_SECRET')
  const refreshToken = Deno.env.get('GOOGLE_ADS_REFRESH_TOKEN')
  const missing = [!clientId && 'GOOGLE_ADS_CLIENT_ID', !clientSecret && 'GOOGLE_ADS_CLIENT_SECRET', !refreshToken && 'GOOGLE_ADS_REFRESH_TOKEN'].filter(Boolean)
  if (missing.length) throw new Error(`Not set on this project: ${missing.join(', ')}. See docs/google-ads.md.`)
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: clientId!, client_secret: clientSecret!, refresh_token: refreshToken!, grant_type: 'refresh_token' }),
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok || !body.access_token) throw new Error(`Google refused the refresh token (${body.error_description || body.error || res.status}).`)
  cachedToken = { token: body.access_token, expiresAt: Date.now() + num(body.expires_in || 3600) * 1000 }
  return cachedToken.token
}

/** The newest API version Google still answers, found once per instance. */
async function apiVersion(token: string): Promise<string> {
  if (liveVersion) return liveVersion
  const start = Deno.env.get('GOOGLE_ADS_API_VERSION') || DEFAULT_API_VERSION
  let n = Number(start.replace(/\D/g, '')) || 23
  for (let i = 0; i < 8; i++, n++) {
    const v = `v${n}`
    const res = await fetch(`https://googleads.googleapis.com/${v}/customers:listAccessibleCustomers`, { headers: { Authorization: `Bearer ${token}` } })
    if (res.ok) return (liveVersion = v)
    const text = await res.text().catch(() => '')
    if (res.status === 404 || /UNSUPPORTED_VERSION|is deprecated/i.test(text)) continue
    return (liveVersion = v)
  }
  return start
}

// HOW EACH ACCOUNT IS REACHED. Some clients linked their account to our
// manager account; most added our login as a user on their own account
// instead. Google wants to be told which: the manager's id for the first,
// the account's own id for the second, and it refuses the wrong one as "no
// permission". The nightly sync learned this (google-daily-sync, ask()):
// try as the manager, and if that is refused, as the account itself. Found
// again here on the first live read, 2026-12-04: twelve of fourteen clients
// are the second kind. What worked is remembered for the life of the instance.
const reachedAs = new Map<string, string>()
const REFUSED = /permission|refused|not found|USER_PERMISSION_DENIED|CUSTOMER_NOT_FOUND/i

function headersFor(token: string, login: string): Record<string, string> {
  const headers: Record<string, string> = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
  if (login) headers['login-customer-id'] = login
  const dev = Deno.env.get('GOOGLE_ADS_DEVELOPER_TOKEN')
  if (dev) headers['developer-token'] = dev
  return headers
}

/**
 * Runs one request to an account the way that account is reached: as the
 * manager, or else as the account itself. A refusal for want of permission
 * means Google did nothing, so trying the other way cannot do a thing twice.
 */
async function reaching<T>(customerId: string, run: (login: string) => Promise<T>): Promise<T> {
  const known = reachedAs.get(customerId)
  if (known !== undefined) return run(known)
  const manager = digits(Deno.env.get('GOOGLE_ADS_LOGIN_CUSTOMER_ID'))
  try {
    const out = await run(manager)
    reachedAs.set(customerId, manager)
    return out
  } catch (err) {
    if (manager === customerId || !REFUSED.test(err instanceof Error ? err.message : String(err))) throw err
    const out = await run(customerId)
    reachedAs.set(customerId, customerId)
    return out
  }
}

/** What Google said was wrong, read out of its error body. */
function failure(body: any, status: number): string {
  const top = body?.error || body?.[0]?.error
  const parts = (top?.details || [])
    .flatMap((d: any) => d?.errors || [])
    .map((e: any) => {
      const code = e?.errorCode ? Object.entries(e.errorCode).map(([k, v]) => `${k}: ${v}`).join(', ') : ''
      return [e?.message, code].filter(Boolean).join(' ')
    })
    .filter(Boolean)
  return (parts.length ? `${top?.message || 'Google Ads refused'}: ${parts.join(' | ')}` : top?.message) || `Google Ads answered ${status}`
}

async function search(customerId: string, query: string, token: string): Promise<any[]> {
  const version = await apiVersion(token)
  return reaching(customerId, async (login) => {
    const out: any[] = []
    let pageToken: string | undefined
    for (let page = 0; page < 20; page++) {
      const res = await fetch(`https://googleads.googleapis.com/${version}/customers/${customerId}/googleAds:search`, { method: 'POST', headers: headersFor(token, login), body: JSON.stringify({ query, ...(pageToken ? { pageToken } : {}) }) })
      const body = await res.json().catch(() => null)
      if (!res.ok) throw new Error(failure(body, res.status))
      for (const r of body?.results || []) out.push(r)
      pageToken = body?.nextPageToken
      if (!pageToken) break
    }
    return out
  })
}

/** One kind of change, made (or only checked) by Google. */
async function mutate(customerId: string, service: string, operations: unknown[], token: string, validateOnly: boolean): Promise<any> {
  const version = await apiVersion(token)
  return reaching(customerId, async (login) => {
    const res = await fetch(`https://googleads.googleapis.com/${version}/customers/${customerId}/${service}:mutate`, { method: 'POST', headers: headersFor(token, login), body: JSON.stringify({ operations, ...(validateOnly ? { validateOnly: true } : {}) }) })
    const body = await res.json().catch(() => null)
    if (!res.ok) throw new Error(failure(body, res.status))
    return body
  })
}

const KINDS: Record<string, string> = { SEARCH: 'Search', PERFORMANCE_MAX: 'Performance Max', LOCAL_SERVICES: 'Local Services', DISPLAY: 'Display', VIDEO: 'Video', DEMAND_GEN: 'Demand Gen', SHOPPING: 'Shopping' }
const state = (s: unknown) => (s === 'ENABLED' ? 'on' : s === 'PAUSED' ? 'paused' : String(s || 'unknown').toLowerCase())

/** Every campaign in one account that is not removed, with its budget and ad groups. */
async function campaignsOf(customerId: string, token: string) {
  const [campaigns, groups] = await Promise.all([
    search(customerId, "SELECT campaign.id, campaign.name, campaign.status, campaign.advertising_channel_type, campaign.campaign_budget, campaign_budget.amount_micros, campaign_budget.explicitly_shared, campaign_budget.reference_count FROM campaign WHERE campaign.status != 'REMOVED'", token),
    search(customerId, "SELECT ad_group.id, ad_group.name, ad_group.status, campaign.id FROM ad_group WHERE ad_group.status != 'REMOVED' AND campaign.status != 'REMOVED'", token),
  ])
  return campaigns.map((r: any) => ({
    customer_id: customerId,
    id: String(r.campaign?.id || ''),
    name: String(r.campaign?.name || ''),
    kind: KINDS[String(r.campaign?.advertisingChannelType || '')] || String(r.campaign?.advertisingChannelType || ''),
    status: state(r.campaign?.status),
    budget: String(r.campaign?.campaignBudget || ''),
    daily_budget: r.campaignBudget?.amountMicros !== undefined ? Math.round(num(r.campaignBudget.amountMicros) / 10_000) / 100 : null,
    // One budget feeding several campaigns: changing it moves all of them.
    shared_budget: Boolean(r.campaignBudget?.explicitlyShared) || num(r.campaignBudget?.referenceCount) > 1,
    ad_groups: groups.filter((g: any) => String(g.campaign?.id) === String(r.campaign?.id)).map((g: any) => ({ id: String(g.adGroup?.id || ''), name: String(g.adGroup?.name || ''), status: state(g.adGroup?.status) })),
  }))
}

// Who may call this: the CRM itself, or somebody on the team who is signed in.
const callerCheck = createCallerGuard({ env: (name: string) => Deno.env.get(name) || '' })

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return json({}, 200)

  // Who is calling, before anything is read or done: this function changes
  // clients' Google Ads accounts.
  const caller = await callerCheck(req)
  if (!caller.ok) return json({ error: caller.error, reason: caller.reason, ...(caller.auth_status ? { auth_status: caller.auth_status } : {}) }, caller.status)

  const supabaseUrl = Deno.env.get('SUPABASE_URL')!
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!

  let body: Record<string, any>
  try {
    body = await req.json()
  } catch {
    return json({ error: 'Expected a JSON body.' }, 400)
  }
  const action = String(body.action || '')
  const clientId = String(body.client_id || '')
  if (!clientId) return json({ error: 'client_id is required.' }, 400)

  try {
    // The account comes from the CRM, never from the request.
    const res = await fetch(`${supabaseUrl}/rest/v1/clients?select=id,name,google_ads_customer_id,google_ads_extra_customer_ids&id=eq.${encodeURIComponent(clientId)}`, { headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` } })
    const client = (await res.json().catch(() => []))?.[0]
    if (!client) return json({ error: 'That client was not found.' }, 400)
    const accounts: string[] = allCustomerIds(client)
    if (!accounts.length) return json({ error: `${client.name} has no Google Ads account connected.` }, 400)

    const token = await accessToken()

    if (action === 'overview') {
      const campaigns = (await Promise.all(accounts.map((id) => campaignsOf(id, token)))).flat()
      return json({ client: client.name, accounts, campaigns })
    }

    // A change names which of the client's accounts it is in. With one
    // account (nearly every client) there is nothing to name.
    const customerId = digits(body.customer_id) || accounts[0]
    if (!accounts.includes(customerId)) return json({ error: `That Google Ads account is not one of ${client.name}'s.` }, 400)
    const validateOnly = body.validate_only === true
    const done = (extra: Record<string, unknown>) => json({ ok: true, customer_id: customerId, ...(validateOnly ? { validated_only: true } : {}), ...extra })

    if (action === 'set_status') {
      const level = String(body.level || '')
      const objectId = digits(body.object_id)
      const status = String(body.status || '').toUpperCase()
      if (level !== 'campaign' && level !== 'ad_group') return json({ error: 'level must be campaign or ad_group.' }, 400)
      if (!objectId) return json({ error: 'object_id is required.' }, 400)
      if (status !== 'ENABLED' && status !== 'PAUSED') return json({ error: 'status must be ENABLED or PAUSED.' }, 400)
      const [service, path] = level === 'campaign' ? ['campaigns', 'campaigns'] : ['adGroups', 'adGroups']
      await mutate(customerId, service, [{ update: { resourceName: `customers/${customerId}/${path}/${objectId}`, status }, updateMask: 'status' }], token, validateOnly)
      return done({ level, object_id: objectId, status })
    }

    if (action === 'set_budget') {
      const campaignId = digits(body.campaign_id)
      const cents = Math.round(Number(body.daily_budget_cents))
      if (!campaignId) return json({ error: 'campaign_id is required.' }, 400)
      if (!Number.isFinite(cents) || cents < 100) return json({ error: 'daily_budget_cents must be at least 100 (that is $1.00).' }, 400)
      const rows = await search(customerId, `SELECT campaign.id, campaign.campaign_budget, campaign_budget.amount_micros, campaign_budget.explicitly_shared, campaign_budget.reference_count FROM campaign WHERE campaign.id = ${campaignId}`, token)
      const row = rows[0]
      const budget = String(row?.campaign?.campaignBudget || '')
      if (!budget) return json({ error: 'That campaign was not found in this account, or it has no budget of its own.' }, 400)
      if (row?.campaignBudget?.explicitlyShared || num(row?.campaignBudget?.referenceCount) > 1) return json({ error: 'That campaign draws on a budget shared with other campaigns. Change it in Google Ads.' }, 400)
      const was = Math.round(num(row.campaignBudget?.amountMicros) / 10_000)
      await mutate(customerId, 'campaignBudgets', [{ update: { resourceName: budget, amountMicros: String(cents * 10_000) }, updateMask: 'amount_micros' }], token, validateOnly)
      return done({ campaign_id: campaignId, budget, was_cents: was, daily_budget_cents: cents })
    }

    if (action === 'add_negative') {
      const campaignId = digits(body.campaign_id)
      const text = String(body.text || '').replace(/\s+/g, ' ').trim().toLowerCase()
      const match = String(body.match || 'EXACT').toUpperCase()
      if (!campaignId) return json({ error: 'campaign_id is required.' }, 400)
      if (!text) return json({ error: 'text is required: the search term to block.' }, 400)
      // Google's own rules for a keyword: 80 characters, 10 words, and none of these marks.
      if (text.length > 80 || text.split(' ').length > 10 || /[,!@%^()={};~`<>?\\|*]/.test(text)) return json({ error: 'That is not something Google takes as a keyword: 80 characters and 10 words at most, and no punctuation like , ! @ % ( ) = ; < > ? *' }, 400)
      if (!['EXACT', 'PHRASE', 'BROAD'].includes(match)) return json({ error: 'match must be EXACT, PHRASE or BROAD.' }, 400)
      const out = await mutate(customerId, 'campaignCriteria', [{ create: { campaign: `customers/${customerId}/campaigns/${campaignId}`, negative: true, keyword: { text, matchType: match } } }], token, validateOnly)
      return done({ campaign_id: campaignId, text, match, criterion: String(out?.results?.[0]?.resourceName || '') })
    }

    if (action === 'remove_negative') {
      const criterion = String(body.criterion || '')
      // Only a negative of this account's own, by the name Google gave it when it was made.
      if (!new RegExp(`^customers/${customerId}/campaignCriteria/\\d+~\\d+$`).test(criterion)) return json({ error: 'criterion must be the name Google gave the negative when it was added.' }, 400)
      const rows = await search(customerId, `SELECT campaign_criterion.resource_name, campaign_criterion.negative, campaign_criterion.type FROM campaign_criterion WHERE campaign_criterion.resource_name = '${criterion}'`, token)
      if (!rows.length) return json({ error: 'That negative is no longer there.' }, 400)
      if (!rows[0]?.campaignCriterion?.negative || rows[0]?.campaignCriterion?.type !== 'KEYWORD') return json({ error: 'That is not a negative keyword, so it is left alone.' }, 400)
      await mutate(customerId, 'campaignCriteria', [{ remove: criterion }], token, validateOnly)
      return done({ criterion, removed: true })
    }

    return json({ error: `Unknown action "${action}".` }, 400)
  } catch (err) {
    return json({ error: err instanceof Error ? err.message : String(err) }, 502)
  }
})
