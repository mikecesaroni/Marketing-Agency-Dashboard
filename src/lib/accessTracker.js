// Access tracker: one row per platform per client.
//
// Pure on purpose. scripts/check-access-tracker.mjs imports this file, so it
// must not touch the DOM, React or supabaseClient. The panel draws it and
// writes what these functions return. The launch gate in callSheet.js asks
// requiredAccessPlatforms for the same list the database uses.
//
// Which platforms block "ready for ads" (they have to be accepted or verified):
//
//   No channel data at all (no package, not The Foundation, no Meta account,
//   Meta ads off, no Google Ads id, nothing on Local Services, Google Business
//   Profile not marked done): Meta, Google Business Profile, GoHighLevel and
//   Website/DNS.
//
//   When the CRM does record channels, GoHighLevel and Website/DNS stay
//   required (every package includes the GoHighLevel build, and ads need the
//   site). The rest follow the same signals as the Clients list and the
//   launch pipeline (src/lib/channelStatus.js, src/lib/nextSteps.js):
//
//   Meta, unless this is a Maintenance client whose one channel is Google
//   (tier 1, no Meta ad account, Meta ads off, and a Google Ads id or Local
//   Services live).
//   Google Ads on the Whole Chain and up, on that Google-only Maintenance
//   client, when a Google Ads id is saved on any plan except Maintenance-on-Meta
//   (a stray id there changes nothing), or when there is no package yet and
//   Local Services is already indicated.
//   Google LSA on the Whole Chain and up, on The Foundation (that plan includes
//   an LSA setup kit), when there is no package yet and an LSA clue is on the
//   client or the intake, or when a Google-only Maintenance client already has
//   Local Services live.
//   Google Business Profile on the Whole Chain and up, on The Foundation, or
//   when gbp_optimized is already on. It is also in the no-data default.
//   LC Phone only when the call sheet phone plan (question 113) is a HighLevel
//   number. "Keep as-is" and a blank plan do not block.
//
// A missing row is not accepted. Overdue is computed from the step's timestamp
// and the clock, never stored.

import { tierOf } from './clientTiers.js'

export const ACCESS_OVERDUE_MS = 48 * 60 * 60 * 1000

export const ACCESS_STATUSES = [
  { key: 'not_started', label: 'Not started' },
  { key: 'requested', label: 'Requested' },
  { key: 'invite_sent', label: 'Invite sent' },
  { key: 'accepted', label: 'Accepted' },
  { key: 'verified', label: 'Verified' },
]

export const ACCESS_PLATFORMS = [
  { key: 'meta', label: 'Meta', covers: 'Business portfolio, ad account, and Page', gate: 'Meta access accepted' },
  { key: 'google_ads', label: 'Google Ads', covers: 'Customer account', gate: 'Google Ads access accepted' },
  { key: 'google_lsa', label: 'Google LSA', covers: 'Local Services Ads', gate: 'Google LSA access accepted' },
  { key: 'gbp', label: 'Google Business Profile', covers: 'Manager access', gate: 'Google Business Profile access accepted' },
  { key: 'website_dns', label: 'Website / DNS', covers: 'Domain and hosting', gate: 'website and DNS access accepted' },
  { key: 'gohighlevel', label: 'GoHighLevel', covers: 'Sub-account', gate: 'GoHighLevel access accepted' },
  { key: 'lc_phone', label: 'LC Phone', covers: 'HighLevel phone', gate: 'LC Phone access accepted' },
]

export const ACCESS_GATE_MESSAGES = ACCESS_PLATFORMS.map((platform) => platform.gate)

const PLATFORM_BY_KEY = Object.fromEntries(ACCESS_PLATFORMS.map((platform) => [platform.key, platform]))

const ACCEPTED = new Set(['accepted', 'verified'])

const LC_PLANS = new Set(['Port the advertised number into HighLevel', 'New tracking number that forwards'])

const OPEN = new Set(['requested', 'invite_sent'])

/** Same rule as call_sheet_rejects_secret / containsSecret in callSheet.js. */
export function rejectsSecret(value) {
  if (value == null) return false
  return /\b(password|passcode|passwd|pin|2fa)\b\s*[:=]|\b(password|passcode|pin)\b\s+is\s+\S/i.test(String(value))
}

function text(value) {
  return String(value ?? '').trim()
}

function digits(value) {
  return String(value || '').replace(/\D/g, '')
}

/** Question 113, the phone plan, as a string. */
export function phonePlan(answers) {
  const entry = answers?.['113'] ?? answers?.[113]
  if (!entry || typeof entry !== 'object') return ''
  const value = entry.value
  if (typeof value === 'string') return value.trim()
  if (value && typeof value === 'object' && !Array.isArray(value)) return text(value.phone_plan)
  return ''
}

/**
 * The package and channel signals requiredAccessPlatforms is built from.
 * `hasChannelData` is false when the CRM has no package and no channel clue:
 * that is the "unknown" case. The onboarding roadmap includes every step then.
 */
export function channelSignals(client = {}, intake = {}) {
  const tier = tierOf(client).tier
  const foundation = client?.foundation === true
  const metaAccount = text(client?.meta_ad_account_id) !== ''
  const metaLive = client?.meta_ads_active === true
  const googleId = digits(client?.google_ads_customer_id)
  const lsaLive = client?.lsa_active === true
  const lsaId = text(client?.lsa_customer_id) !== ''
  const lsaBudget = Number(client?.lsa_budget_per_day) > 0
  const gbpOn = client?.gbp_optimized === true
  const intakeLsa = text(intake?.lsa_status) !== ''
  const intakeLsaBudget = Number(intake?.lsa_ad_budget_per_day) > 0
  const lsaClues = lsaLive || lsaId || lsaBudget || intakeLsa || intakeLsaBudget
  const googleOnly = tier === 1 && !metaAccount && !metaLive && (googleId !== '' || lsaLive)
  const hasChannelData = foundation || tier > 0 || metaAccount || metaLive || googleId !== '' || lsaClues || gbpOn
  const lsaApplies = tier >= 2 || foundation || (tier === 0 && lsaClues) || (googleOnly && lsaLive)
  const googleApplies = tier >= 2 || googleOnly || (tier !== 1 && googleId !== '') || (tier === 0 && !foundation && lsaApplies)
  return { tier, foundation, gbpOn, googleOnly, hasChannelData, lsaApplies, googleApplies }
}

/**
 * Platform keys this client must have at accepted or verified.
 * `answers` is client_call_sheet.answers. `intake` is the onboarding form.
 */
export function requiredAccessPlatforms(client = {}, { answers = {}, intake = {} } = {}) {
  const { tier, foundation, gbpOn, googleOnly, hasChannelData, lsaApplies, googleApplies } = channelSignals(client, intake)

  const keys = new Set(['gohighlevel', 'website_dns'])
  if (!hasChannelData) {
    keys.add('meta')
    keys.add('gbp')
  } else {
    if (!googleOnly) keys.add('meta')
    if (googleApplies) keys.add('google_ads')
    if (lsaApplies) keys.add('google_lsa')
    if (tier >= 2 || foundation || gbpOn) keys.add('gbp')
  }
  if (LC_PLANS.has(phonePlan(answers))) keys.add('lc_phone')
  return ACCESS_PLATFORMS.map((platform) => platform.key).filter((key) => keys.has(key))
}

/** Gate phrases for required platforms that are not accepted or verified. */
export function accessGateMissing(client, answers, intake, rows) {
  const byPlatform = new Map((rows || []).map((row) => [row.platform, row]))
  const missing = []
  for (const key of requiredAccessPlatforms(client, { answers, intake })) {
    const row = byPlatform.get(key)
    if (!row || !ACCEPTED.has(row.status)) missing.push(PLATFORM_BY_KEY[key].gate)
  }
  return missing
}

export function blankAccessRow(platform) {
  return {
    platform,
    status: 'not_started',
    requested_at: null,
    invite_sent_at: null,
    accepted_at: null,
    verified_at: null,
    owner_name: '',
    account_ref: '',
    note: '',
    updated_at: null,
  }
}

/** All seven platforms, with any saved row laid over the blank one. */
export function accessBoard(rows) {
  const byPlatform = new Map((rows || []).map((row) => [row.platform, row]))
  return ACCESS_PLATFORMS.map((platform) => ({ ...blankAccessRow(platform.key), ...(byPlatform.get(platform.key) || {}) }))
}

/**
 * The row to write. Throws when a note, account id or owner looks like a
 * pasted password, PIN or code. Timestamps are left to the database trigger.
 */
export function accessWriteRow(clientId, row) {
  const owner = text(row?.owner_name)
  const account = text(row?.account_ref)
  const note = text(row?.note)
  if (rejectsSecret(owner) || rejectsSecret(account) || rejectsSecret(note)) {
    const error = new Error('Leave the password, PIN or code out. Write where the credential lives, such as "credential is in the password manager".')
    error.code = 'secret'
    throw error
  }
  const status = ACCESS_STATUSES.some((item) => item.key === row?.status) ? row.status : 'not_started'
  return {
    client_id: clientId,
    platform: row.platform,
    status,
    owner_name: owner || null,
    account_ref: account || null,
    note: note || null,
    updated_at: new Date().toISOString(),
  }
}

function stepStamp(row) {
  if (!row || !OPEN.has(row.status)) return null
  return row.status === 'requested' ? row.requested_at || row.updated_at : row.invite_sent_at || row.updated_at
}

/** True when requested or invite sent has not moved for more than 48 hours. */
export function accessOverdue(row, now = Date.now()) {
  const stamp = stepStamp(row)
  if (!stamp) return false
  const then = new Date(stamp).getTime()
  if (Number.isNaN(then)) return false
  return now - then > ACCESS_OVERDUE_MS
}

/** How long the open step has been sitting, in whole hours. Null when it is not open. */
export function accessWaitHours(row, now = Date.now()) {
  const stamp = stepStamp(row)
  if (!stamp) return null
  const then = new Date(stamp).getTime()
  if (Number.isNaN(then)) return null
  return Math.floor((now - then) / 3600000)
}

/**
 * Overdue rows across clients, oldest first. Archived clients are left out.
 * `clients` is a list of { id, name, archived } or the embedded clients object
 * already on the row as `clients`.
 */
export function overdueAccessItems(rows, clients = [], now = Date.now()) {
  const byId = new Map((clients || []).map((client) => [client.id, client]))
  const items = []
  for (const row of rows || []) {
    if (!accessOverdue(row, now)) continue
    const embedded = row.clients && typeof row.clients === 'object' ? row.clients : null
    const client = byId.get(row.client_id) || embedded
    if (client?.archived) continue
    const platform = PLATFORM_BY_KEY[row.platform]
    if (!platform) continue
    const hours = accessWaitHours(row, now)
    items.push({
      key: `${row.client_id}:${row.platform}`,
      clientId: row.client_id,
      clientName: client?.name || 'A client',
      platform: row.platform,
      label: platform.label,
      status: row.status,
      owner: text(row.owner_name),
      hours,
      since: new Date(stepStamp(row)).getTime(),
    })
  }
  items.sort((a, b) => a.since - b.since || a.clientName.localeCompare(b.clientName))
  return items
}

export function platformByKey(key) {
  return PLATFORM_BY_KEY[key] || null
}
