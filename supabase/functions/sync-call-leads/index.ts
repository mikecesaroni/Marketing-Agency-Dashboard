// Nightly call leads: HighLevel LC Phone and Google Ads call_view.
// Meta taps and call-ad calls are already on ad_daily. This reads them.
//
// The morning Google sync calls this with the service key when it finishes.
// A signed-in team member or the scheduled-job key can call it too.
//
// Secrets, none of them in the repo:
//   GHL_AGENCY_TOKEN            optional. Tried first. HighLevel's published
//                               conversations API wants a sub-account token,
//                               so a location that refuses this is
//                               not_connected until a sub-account token is
//                               saved with ghl_location_token_set.
//   GOOGLE_ADS_*                the same secrets google-daily-sync uses.
// Meta columns are written by sync-meta-kpis. This function only reads them.
//
// calls_source on each client:
//   connected       the read worked (zero calls is still connected)
//   no_phone        LC Phone is off, or on with no number. Not an error.
//   no_location     no HighLevel location id on the build job, the link, or a token row
//   no_account      no Google Ads customer id, or no Meta ad account
//   not_connected   the token for that source is not set, or HighLevel
//                   refused the agency token and no location token is saved
//   error           the read failed
//
// A source that is not connected is not marked backfilled, so the first
// successful read still takes 30 days.

import { createCallerGuard } from '../_shared/callerGuard.js'
import { googleLoginHeaders, permissionRecord, pickGhlLocation, qualifyGhlCall, qualifyGoogleCall, toE164 } from './rules.js'

const GHL = 'https://services.leadconnectorhq.com'
const GHL_VERSION = '2021-07-28'
const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const DEFAULT_API_VERSION = 'v23'

const callerCheck = createCallerGuard({ env: (name: string) => Deno.env.get(name) || '', cron: true })

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

function safeError(value: unknown): string {
  return String(value ?? '')
    .replace(/Bearer\s+[A-Za-z0-9._\-]+/gi, 'Bearer [redacted]')
    .replace(/\beyJ[A-Za-z0-9._\-]+\b/g, '[redacted]')
    .replace(/\bpit-[A-Za-z0-9_\-]+\b/g, '[redacted]')
    .slice(0, 300)
}

function bareId(v: unknown): string {
  return String(v ?? '').replace(/\D/g, '')
}

function extraIdsOf(client: { google_ads_customer_id?: string | null; google_ads_extra_customer_ids?: unknown }): string[] {
  const main = bareId(client?.google_ads_customer_id)
  const list = Array.isArray(client?.google_ads_extra_customer_ids) ? client.google_ads_extra_customer_ids : []
  return [...new Set(list.map((v) => bareId(v)).filter((id) => id.length === 10 && id !== main))]
}

function dayStamp(daysAgo: number): string {
  const d = new Date()
  d.setUTCDate(d.getUTCDate() - daysAgo)
  return d.toISOString().slice(0, 10)
}

type Db = { url: string; headers: Record<string, string> }

async function rest(db: Db, path: string, opts: { method?: string; body?: unknown; prefer?: string } = {}) {
  const res = await fetch(`${db.url}/rest/v1/${path}`, {
    method: opts.method || 'GET',
    headers: { ...db.headers, Prefer: opts.prefer || 'return=representation' },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  })
  const text = await res.text()
  if (!res.ok) throw new Error(safeError(text || `database returned ${res.status}`))
  return text ? JSON.parse(text) : null
}

async function stamp(db: Db, clientId: string, source: string, callsSource: string, opts: { backfill?: boolean; error?: string } = {}) {
  const row: Record<string, unknown> = {
    client_id: clientId,
    source,
    calls_source: callsSource,
    last_synced_at: new Date().toISOString(),
    last_error: opts.error ? safeError(opts.error) : null,
  }
  if (opts.backfill) row.backfilled_at = new Date().toISOString()
  await rest(db, 'call_sync_state?on_conflict=client_id,source', {
    method: 'POST',
    prefer: 'resolution=merge-duplicates,return=minimal',
    body: row,
  })
}

// ---------------------------------------------------------------- Google
let googleToken = ''
let googleTokenAt = 0
let googleVersion = ''

async function googleAccessToken(): Promise<string> {
  if (googleToken && googleTokenAt > Date.now() + 60_000) return googleToken
  const clientId = Deno.env.get('GOOGLE_ADS_CLIENT_ID')
  const clientSecret = Deno.env.get('GOOGLE_ADS_CLIENT_SECRET')
  const refreshToken = Deno.env.get('GOOGLE_ADS_REFRESH_TOKEN')
  if (!clientId || !clientSecret || !refreshToken) {
    throw new Error('missing_google_secrets')
  }
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken, grant_type: 'refresh_token' }),
  })
  const body = await res.json().catch(() => null)
  if (!res.ok || !body?.access_token) throw new Error(safeError(body?.error_description || body?.error || `Google token ${res.status}`))
  googleToken = body.access_token
  googleTokenAt = Date.now() + Number(body.expires_in || 3600) * 1000
  return googleToken
}

async function googleApiVersion(token: string): Promise<string> {
  if (googleVersion) return googleVersion
  const start = Deno.env.get('GOOGLE_ADS_API_VERSION') || DEFAULT_API_VERSION
  let n = Number(start.replace(/\D/g, '')) || 23
  for (let i = 0; i < 8; i++, n++) {
    const res = await fetch(`https://googleads.googleapis.com/v${n}/customers:listAccessibleCustomers`, { headers: { Authorization: `Bearer ${token}` } })
    if (res.ok) {
      googleVersion = `v${n}`
      return googleVersion
    }
    const text = await res.text()
    if (!/UNSUPPORTED_VERSION|not supported|not found/i.test(text) && res.status !== 404) {
      googleVersion = `v${n}`
      return googleVersion
    }
  }
  throw new Error('Google Ads API version could not be found')
}

class GoogleAdsError extends Error {
  customerId: string
  loginCustomerId: string
  permission: boolean
  tried: string[]
  constructor(message: string, customerId: string, loginCustomerId: string, permission: boolean) {
    super(message)
    this.name = 'GoogleAdsError'
    this.customerId = customerId
    this.loginCustomerId = loginCustomerId
    this.permission = permission
    this.tried = []
  }
}

async function gaql(customerId: string, query: string, token: string, loginAs?: string): Promise<any[]> {
  const version = await googleApiVersion(token)
  const headers: Record<string, string> = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
  // Digits only, same as the campaign sync. loginAs '' means no header
  // (?? so an empty string is not replaced by the manager env).
  const login = (loginAs ?? bareId(Deno.env.get('GOOGLE_ADS_LOGIN_CUSTOMER_ID'))) || ''
  if (login) headers['login-customer-id'] = login
  const dev = Deno.env.get('GOOGLE_ADS_DEVELOPER_TOKEN')
  if (dev) headers['developer-token'] = dev
  const out: any[] = []
  let pageToken = ''
  for (let page = 0; page < 20; page++) {
    const res = await fetch(`https://googleads.googleapis.com/${version}/customers/${customerId}/googleAds:search`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ query, ...(pageToken ? { pageToken } : {}) }),
    })
    const body = await res.json().catch(() => null)
    if (!res.ok) {
      const message = body?.error?.message || `Google Ads returned ${res.status}`
      const detail = JSON.stringify(body?.error?.details || '')
      // Same cases the campaign sync retries: a refusal, or the account is
      // not under the manager. The next header is the customer id itself.
      const permission = res.status === 403 || res.status === 404 || /permission|USER_PERMISSION_DENIED|not found/i.test(`${message} ${detail}`)
      throw new GoogleAdsError(safeError(message), customerId, login, permission)
    }
    for (const row of body?.results || []) out.push(row)
    pageToken = body?.nextPageToken || ''
    if (!pageToken) break
  }
  return out
}

/**
 * The campaign sync asks through the manager, and if Google refuses, asks
 * again as the customer itself. Accounts that added our email as a user
 * work that way. The call report used to stop after the manager header.
 */
async function gaqlEither(customerId: string, query: string, token: string): Promise<{ rows: any[]; loginCustomerId: string; refusedLoginCustomerId: string }> {
  const manager = bareId(Deno.env.get('GOOGLE_ADS_LOGIN_CUSTOMER_ID'))
  const headers = googleLoginHeaders(customerId, manager)
  let refused = ''
  for (let i = 0; i < headers.length; i++) {
    const login = headers[i]
    try {
      const rows = await gaql(customerId, query, token, login)
      return { rows, loginCustomerId: login, refusedLoginCustomerId: refused }
    } catch (err) {
      const permission = err instanceof GoogleAdsError && err.permission
      if (!permission || i === headers.length - 1) {
        if (err instanceof GoogleAdsError) err.tried = headers.slice(0, i + 1)
        throw err
      }
      refused = login || '(not set)'
    }
  }
  throw new Error('Google Ads returned no rows')
}

function googleWhen(raw: string): string {
  const day = String(raw || '').slice(0, 10)
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? `${day}T16:00:00.000Z` : new Date().toISOString()
}

async function pullGoogle(db: Db, client: any, since: string, until: string, backfill: boolean) {
  const ids = [bareId(client.google_ads_customer_id), ...extraIdsOf(client)].filter((id) => id.length === 10)
  if (!ids.length) {
    await stamp(db, client.id, 'google_ads', 'no_account')
    return { calls_source: 'no_account', pulled: 0, counted: 0 }
  }
  let token = ''
  try {
    token = await googleAccessToken()
  } catch (err) {
    const missing = String(err instanceof Error ? err.message : err) === 'missing_google_secrets'
    await stamp(db, client.id, 'google_ads', missing ? 'not_connected' : 'error', { error: missing ? '' : String(err) })
    return { calls_source: missing ? 'not_connected' : 'error', error: missing ? 'Google Ads secrets are not set' : safeError(err) }
  }
  const rows: Record<string, unknown>[] = []
  const check: Record<string, number> = {}
  const accounts: { customer_id: string; login_customer_id: string; refused_login_customer_id?: string }[] = []
  try {
    for (const customerId of ids) {
      const got = await gaqlEither(
        customerId,
        `SELECT call_view.resource_name, call_view.call_duration_seconds, call_view.call_status, call_view.caller_area_code, call_view.start_call_date_time, call_view.type FROM call_view WHERE call_view.start_call_date_time >= '${since}' AND call_view.start_call_date_time <= '${until} 23:59:59'`,
        token
      )
      accounts.push({
        customer_id: customerId,
        login_customer_id: got.loginCustomerId || '(not set)',
        ...(got.refusedLoginCustomerId ? { refused_login_customer_id: got.refusedLoginCustomerId } : {}),
      })
      const calls = got.rows
      for (const hit of calls) {
        const view = hit.callView || hit.call_view || {}
        const qualified = qualifyGoogleCall({
          duration_sec: view.callDurationSeconds ?? view.call_duration_seconds,
          status: String(view.callStatus || view.call_status || '').toLowerCase(),
          caller_area_code: view.callerAreaCode || view.caller_area_code || '',
        })
        const external = String(view.resourceName || view.resource_name || `google:${customerId}:${view.startCallDateTime || view.start_call_date_time}:${qualified.duration_sec}:${qualified.caller_area_code || ''}`)
        rows.push({
          client_id: client.id,
          source: 'google_ads',
          occurred_at: googleWhen(view.startCallDateTime || view.start_call_date_time || ''),
          caller_phone_e164: null,
          caller_area_code: qualified.caller_area_code,
          duration_sec: qualified.duration_sec,
          status: qualified.status,
          direction: 'inbound',
          external_id: external,
          tally: 1,
          counts_as_lead: qualified.counts_as_lead,
          skip_reason: qualified.skip_reason || null,
          label: qualified.label,
          synced_at: new Date().toISOString(),
        })
      }
      // A cross-check only. CLICK_TO_CALL is a click, not a call, and none
      // of these rows are stored: call_view is the record, and adding the
      // conversion totals would count the same call twice.
      try {
        const conv = (await gaqlEither(
          customerId,
          `SELECT conversion_action.type, metrics.conversions FROM campaign WHERE segments.date BETWEEN '${since}' AND '${until}' AND conversion_action.type IN ('AD_CALL', 'WEBSITE_CALL', 'CLICK_TO_CALL')`,
          token
        )).rows
        for (const hit of conv) {
          const type = String(hit.conversionAction?.type || hit.conversion_action?.type || 'OTHER')
          check[type] = (check[type] || 0) + Number(hit.metrics?.conversions || 0)
        }
      } catch {
        // The call rows already landed. A conversion-action query the
        // account will not serve does not fail the pull.
      }
    }
  } catch (err) {
    if (err instanceof GoogleAdsError && err.permission) {
      const rec = permissionRecord({ customerId: err.customerId, loginCustomerIds: err.tried.length ? err.tried : [err.loginCustomerId] })
      await stamp(db, client.id, 'google_ads', 'error', { error: rec.error })
      return { calls_source: 'error', error: safeError(rec.error), customer_id: rec.customer_id, login_customer_id: rec.login_customer_id }
    }
    const note = String(err instanceof Error ? err.message : err)
    await stamp(db, client.id, 'google_ads', 'error', { error: note })
    return { calls_source: 'error', error: safeError(note) }
  }
  if (rows.length) {
    await rest(db, 'call_leads?on_conflict=source,external_id', { method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal', body: rows })
  }
  await stamp(db, client.id, 'google_ads', 'connected', { backfill })
  return {
    calls_source: 'connected',
    pulled: rows.length,
    counted: rows.filter((r) => r.counts_as_lead).length,
    accounts,
    ...(Object.keys(check).length ? { conversion_check: check, conversion_check_note: 'Logged only. click_to_call is a click, not a 60 second call, and these totals are not added to call leads.' } : {}),
  }
}

// ---------------------------------------------------------------- HighLevel
async function ghlFetch(token: string, path: string) {
  const res = await fetch(`${GHL}${path}`, {
    headers: { Authorization: `Bearer ${token}`, Version: GHL_VERSION, Accept: 'application/json' },
  })
  const text = await res.text()
  let body: any = null
  try {
    body = text ? JSON.parse(text) : null
  } catch {
    body = { message: text.slice(0, 180) }
  }
  return { status: res.status, body }
}

function numberList(body: any): any[] {
  if (Array.isArray(body)) return body
  for (const key of ['numbers', 'phoneNumbers', 'data', 'phone_numbers']) {
    if (Array.isArray(body?.[key])) return body[key]
  }
  return []
}

function phoneSystemOff(status: number, body: any): boolean {
  if (status === 404) return true
  const msg = JSON.stringify(body || '').toLowerCase()
  return status >= 400 && status < 500 && status !== 401 && status !== 403 && /phone system|not enabled|lc phone|no phone number|phonenumber/.test(msg)
}

async function phoneNumbers(token: string, locationId: string) {
  const first = await ghlFetch(token, `/phone-system/numbers/location/${encodeURIComponent(locationId)}`)
  if (first.status === 200) return { ok: true as const, numbers: numberList(first.body), status: 200 }
  if (phoneSystemOff(first.status, first.body)) return { ok: true as const, numbers: [], status: first.status }
  const second = await ghlFetch(token, `/phone-system/numbers?locationId=${encodeURIComponent(locationId)}`)
  if (second.status === 200) return { ok: true as const, numbers: numberList(second.body), status: 200 }
  if (phoneSystemOff(second.status, second.body)) return { ok: true as const, numbers: [], status: second.status }
  const status = second.status || first.status
  const message = second.body?.message || second.body?.error || first.body?.message || `HighLevel returned ${status}`
  return { ok: false as const, numbers: [], status, error: safeError(message) }
}

function messageList(body: any): any[] {
  const bag = body?.messages
  if (Array.isArray(bag)) return bag
  if (Array.isArray(bag?.messages)) return bag.messages
  if (Array.isArray(body?.data)) return body.data
  return []
}

function callFromMessage(msg: any) {
  const type = String(msg?.messageType || msg?.type || '')
  if (type !== 'TYPE_CALL' && type !== '1') return null
  const meta = msg?.meta || {}
  const duration = Number(meta.callDuration ?? meta.call?.duration ?? meta.duration)
  const when = msg?.dateAdded || msg?.date_added || ''
  return {
    external_id: String(msg?.id || ''),
    occurred_at: when,
    direction: msg?.direction || '',
    contact_id: String(msg?.contactId || msg?.contact_id || ''),
    phone: '',
    duration_sec: Number.isFinite(duration) ? Math.round(duration) : null,
    status: String(meta.callStatus || meta.call?.status || '').toLowerCase(),
  }
}

async function pullGhl(db: Db, client: any, locationId: string, locationToken: string, since: string, backfill: boolean) {
  if (!locationId) {
    await stamp(db, client.id, 'ghl', 'no_location')
    return { calls_source: 'no_location', pulled: 0, counted: 0 }
  }
  const agency = Deno.env.get('GHL_AGENCY_TOKEN') || ''
  if (!agency && !locationToken) {
    await stamp(db, client.id, 'ghl', 'not_connected', { error: 'A sub-account private integration token must be saved for this client.' })
    return { calls_source: 'not_connected', pulled: 0, counted: 0 }
  }
  let token = ''
  let numbers: any = null
  if (agency) {
    numbers = await phoneNumbers(agency, locationId)
    if (numbers.ok) token = agency
    else if ((numbers.status === 401 || numbers.status === 403) && locationToken) numbers = null
    else if (numbers.status === 401 || numbers.status === 403) {
      await stamp(db, client.id, 'ghl', 'not_connected', { error: 'The agency token was refused. Save a sub-account private integration token with ghl_location_token_set.' })
      return { calls_source: 'not_connected', pulled: 0, counted: 0 }
    } else if (!locationToken) {
      await stamp(db, client.id, 'ghl', 'error', { error: numbers.error })
      return { calls_source: 'error', error: numbers.error }
    }
  }
  if (!token && locationToken) {
    numbers = await phoneNumbers(locationToken, locationId)
    if (numbers.ok) token = locationToken
    else if (numbers.status === 401 || numbers.status === 403) {
      await stamp(db, client.id, 'ghl', 'error', { error: 'HighLevel refused the saved location token.' })
      return { calls_source: 'error', error: 'HighLevel refused the saved location token.' }
    } else {
      await stamp(db, client.id, 'ghl', 'error', { error: numbers.error })
      return { calls_source: 'error', error: numbers.error }
    }
  }
  if (!numbers?.numbers?.length) {
    await stamp(db, client.id, 'ghl', 'no_phone')
    return { calls_source: 'no_phone', pulled: 0, counted: 0 }
  }

  try {
    const sinceMs = Date.parse(`${since}T00:00:00Z`)
    const conversations: any[] = []
    let startAfter = ''
    for (let page = 0; page < 20; page++) {
      const q = new URLSearchParams({ locationId, limit: '100', sortBy: 'last_message_date', sort: 'desc' })
      if (startAfter) q.set('startAfterDate', startAfter)
      const res = await ghlFetch(token, `/conversations/search?${q}`)
      if (res.status !== 200) throw new Error(res.body?.message || `conversations search ${res.status}`)
      const rows = res.body?.conversations || []
      if (!rows.length) break
      let passed = false
      for (const row of rows) {
        const raw = Number(row.lastMessageDate || 0)
        const ms = raw > 1e12 ? raw : raw > 1e9 ? raw * 1000 : Date.parse(row.lastMessageDate || '')
        if (ms && ms < sinceMs) {
          passed = true
          continue
        }
        conversations.push(row)
      }
      const next = String(rows[rows.length - 1]?.lastMessageDate || '')
      if (!next || next === startAfter || passed || rows.length < 100) break
      startAfter = next
    }

    const calls: any[] = []
    for (const convo of conversations.slice(0, 400)) {
      let lastId = ''
      for (let page = 0; page < 5; page++) {
        const q = new URLSearchParams({ type: 'TYPE_CALL', limit: '100' })
        if (lastId) q.set('lastMessageId', lastId)
        const res = await ghlFetch(token, `/conversations/${encodeURIComponent(convo.id)}/messages?${q}`)
        if (res.status === 404) break
        if (res.status !== 200) throw new Error(res.body?.message || `messages ${res.status}`)
        const rows = messageList(res.body)
        for (const msg of rows) {
          const call = callFromMessage(msg)
          if (!call?.external_id) continue
          if (String(call.occurred_at).slice(0, 10) < since) continue
          calls.push(call)
        }
        const bag = res.body?.messages
        const next = !Array.isArray(bag) ? bag?.lastMessageId || bag?.nextPage : ''
        if (!next || rows.length < 100) break
        lastId = String(next)
      }
    }

    const contacts = new Map<string, any>()
    for (const call of calls) {
      if (!call.contact_id || contacts.has(call.contact_id)) continue
      const res = await ghlFetch(token, `/contacts/${encodeURIComponent(call.contact_id)}`)
      contacts.set(call.contact_id, res.status === 200 ? res.body?.contact || res.body : null)
    }
    const prior = (await rest(db, `call_leads?select=external_id,caller_phone_e164&client_id=eq.${client.id}&source=eq.ghl&counts_as_lead=eq.true`)) || []
    const owned = new Map<string, string>()
    for (const row of prior) {
      if (row.caller_phone_e164 && !owned.has(row.caller_phone_e164)) owned.set(row.caller_phone_e164, row.external_id)
    }
    calls.sort((a, b) => String(a.occurred_at).localeCompare(String(b.occurred_at)))
    const batch = new Map<string, string>()
    const stored: Record<string, unknown>[] = []
    for (const call of calls) {
      const contact = call.contact_id ? contacts.get(call.contact_id) : null
      const phone = toE164(contact?.phone || contact?.phoneNumber || '')
      const seen = new Set<string>()
      for (const [p, ext] of owned) if (ext !== call.external_id) seen.add(p)
      for (const [p, ext] of batch) if (ext !== call.external_id) seen.add(p)
      const qualified = qualifyGhlCall({ ...call, phone, contact: call.contact_id ? contact : null }, { seenPhones: seen })
      if (qualified.counts_as_lead && phone) batch.set(phone, call.external_id)
      stored.push({
        client_id: client.id,
        source: 'ghl',
        occurred_at: call.occurred_at,
        caller_phone_e164: qualified.caller_phone_e164,
        duration_sec: qualified.duration_sec,
        status: qualified.status || 'unknown',
        direction: qualified.direction || null,
        external_id: call.external_id,
        tally: 1,
        counts_as_lead: qualified.counts_as_lead,
        skip_reason: qualified.skip_reason || null,
        label: qualified.counts_as_lead ? 'HighLevel call' : null,
        synced_at: new Date().toISOString(),
      })
    }
    if (stored.length) {
      await rest(db, 'call_leads?on_conflict=source,external_id', { method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal', body: stored })
    }
    await stamp(db, client.id, 'ghl', 'connected', { backfill })
    return { calls_source: 'connected', numbers: numbers.numbers.length, pulled: stored.length, counted: stored.filter((r) => r.counts_as_lead).length }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    await stamp(db, client.id, 'ghl', 'error', { error: message })
    return { calls_source: 'error', error: safeError(message) }
  }
}

// ---------------------------------------------------------------- Meta
// contacts and call_ad_calls are written by sync-meta-kpis. Reading them
// here keeps this sync from overwriting that backfill with a second formula.
// Zero in both columns is still connected.
async function pullMeta(db: Db, client: any, since: string, until: string, backfill: boolean) {
  if (!client.meta_ad_account_id) {
    await stamp(db, client.id, 'meta', 'no_account')
    return { calls_source: 'no_account', taps: 0, call_ads: 0 }
  }
  try {
    const id = encodeURIComponent(client.id)
    const rows = await rest(db, `ad_daily?select=contacts,call_ad_calls&client_id=eq.${id}&date=gte.${since}&date=lte.${until}`)
    const taps = (rows || []).reduce((n: number, r: any) => n + (Number(r.contacts) || 0), 0)
    const callAds = (rows || []).reduce((n: number, r: any) => n + (Number(r.call_ad_calls) || 0), 0)
    await stamp(db, client.id, 'meta', 'connected', { backfill })
    return { calls_source: 'connected', taps, call_ads: callAds }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    await stamp(db, client.id, 'meta', 'error', { error: message })
    return { calls_source: 'error', error: safeError(message) }
  }
}

async function serve(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return json({ ok: true })
  const who = await callerCheck(req)
  if (!who.ok) return json({ error: who.error }, who.status)

  const supabaseUrl = Deno.env.get('SUPABASE_URL') || ''
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || ''
  if (!supabaseUrl || !serviceKey) return json({ error: 'Supabase secrets are not set' }, 500)
  const db: Db = { url: supabaseUrl, headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, 'Content-Type': 'application/json' } }

  let body: Record<string, any> = {}
  try {
    body = await req.json()
  } catch {
    // A call with no body is the nightly run.
  }

  try {
    await rest(db, 'call_leads?select=id&limit=1')
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    if (/call_leads|schema cache|does not exist/i.test(message)) {
      return json({ error: 'Run supabase/call-leads.sql in the SQL editor first.' }, 500)
    }
    return json({ error: safeError(message) }, 500)
  }

  const clientFilter = body.client_id ? `&id=eq.${encodeURIComponent(String(body.client_id))}` : ''
  const [clients, jobs, tokens, state] = await Promise.all([
    rest(db, `clients?select=id,name,google_ads_customer_id,google_ads_extra_customer_ids,meta_ad_account_id&archived=eq.false${clientFilter}&order=name`),
    rest(db, 'ghl_build_jobs?select=client_id,location_id'),
    rest(db, 'ghl_location_tokens?select=client_id,location_id,token'),
    rest(db, 'call_sync_state?select=client_id,source,backfilled_at'),
  ])
  let links: any[] = []
  try {
    links = (await rest(db, 'ghl_location_links?select=client_id,location_id')) || []
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    if (!/ghl_location_links|schema cache|does not exist/i.test(message)) throw err
  }
  const jobBy = new Map((jobs || []).map((j: any) => [j.client_id, j.location_id || '']))
  const linkBy = new Map((links || []).map((row: any) => [row.client_id, row.location_id || '']))
  const tokenBy = new Map((tokens || []).filter((t: any) => t.client_id).map((t: any) => [t.client_id, t]))
  const tokenByLocation = new Map((tokens || []).filter((t: any) => t.location_id).map((t: any) => [t.location_id, t]))
  const backfilled = (id: string, source: string) => (state || []).some((s: any) => s.client_id === id && s.source === source && s.backfilled_at)
  const asked = Math.max(0, Math.min(90, Number(body.days) || 0))

  const results = []
  for (const client of clients || []) {
    const one: Record<string, unknown> = { client: client.name }
    try {
      const ghlDays = Math.max(asked, backfilled(client.id, 'ghl') ? 14 : 30)
      const googleDays = Math.max(asked, backfilled(client.id, 'google_ads') ? 14 : 30)
      const metaDays = Math.max(asked, backfilled(client.id, 'meta') ? 14 : 30)
      const picked = pickGhlLocation({
        buildJob: jobBy.get(client.id) || '',
        link: linkBy.get(client.id) || '',
        token: tokenBy.get(client.id)?.location_id || '',
      })
      const location = tokenBy.get(client.id) || tokenByLocation.get(picked.location_id) || null
      one.ghl = await pullGhl(db, client, picked.location_id, location?.token || '', dayStamp(ghlDays - 1), !backfilled(client.id, 'ghl'))
      one.google = await pullGoogle(db, client, dayStamp(googleDays - 1), dayStamp(0), !backfilled(client.id, 'google_ads'))
      one.meta = await pullMeta(db, client, dayStamp(metaDays - 1), dayStamp(0), !backfilled(client.id, 'meta'))
    } catch (err) {
      one.error = safeError(err)
    }
    results.push(one)
  }
  return json({ ok: true, results })
}

if (typeof (globalThis as any).Deno?.serve === 'function') {
  Deno.serve(serve)
}
