// Which phone calls count as leads.
//
// Pure. The nightly sync (supabase/functions/sync-call-leads), the client
// dashboard, the morning brief and the Bot door all use this so a call is
// counted once and described the same way.
//
// Three sources, and they are not the same kind of number:
//   Google Ads call_view: a real call, with a duration and a status, and no
//     phone number (an area code at most, and only after 15 seconds).
//   HighLevel LC Phone: a real inbound call, with a duration, a status and
//     the caller's number. Almost all of them are someone who already filled
//     in a form calling back, so a number that already belonged to a contact
//     does not count again.
//   Meta call ads: ad_daily.call_ad_calls. Counted as leads, beside a
//     qualified Google or HighLevel call. Meta does not send a phone number
//     or a duration, so these cannot be deduped against the other two.
//   Meta call taps: ad_daily.contacts, a landing-page Contact event. Not a
//     lead. Shown beside the totals and labeled. Zero is a real zero.
//
// A tap that becomes a 60-second Google call is one lead (the call) plus a
// labeled tap. A Meta call-ad call and a Google call from the same person
// can both count: Meta and Google do not share a phone number.

export const CALL_SECONDS = 60

// A contact HighLevel creates because of the call itself lands a few seconds
// before the call record. Anything older than this was already a contact.
export const CONTACT_GRACE_MS = 5 * 60 * 1000

export const META_CALL_NOTE =
  'Call taps are a tap on a phone button. They are not leads. Meta call-ad calls are counted as leads. Meta does not send a phone number, so a call-ad call cannot be matched to a Google or HighLevel call and can be counted in both.'

const FORM_SOURCE = /form|lead[\s_-]?ad|instant[\s_-]?form|facebook|instagram|\bmeta\b|fb[\s_-]?lead|google[\s_-]?ads|landing/i

const ANSWERED = new Set(['answered', 'completed', 'received'])

/** Digits only, for comparing two numbers that were typed differently. */
export function phoneDigits(value) {
  return String(value ?? '').replace(/\D/g, '')
}

/**
 * A US number as E.164, or '' when it is not one we can trust.
 * 10 digits become +1. 11 digits starting with 1 become +1. A number that
 * already starts with + and has 8 to 15 digits is kept. Anything else is
 * left blank rather than guessed.
 */
export function toE164(value) {
  const raw = String(value ?? '').trim()
  if (!raw) return ''
  if (raw.startsWith('+')) {
    const digits = phoneDigits(raw)
    return digits.length >= 8 && digits.length <= 15 ? `+${digits}` : ''
  }
  const digits = phoneDigits(raw)
  if (digits.length === 10) return `+1${digits}`
  if (digits.length === 11 && digits.startsWith('1')) return `+${digits}`
  return ''
}

/** 'YYYY-MM-DD' in Eastern time, which is the day the dashboard files a call under. */
export function nyDate(iso) {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)
}

function sourceText(contact) {
  if (!contact) return ''
  const attr = contact.attributionSource || contact.attribution || {}
  return [contact.source, contact.type, attr.sessionSource, attr.medium, attr.mediumId, attr.campaign, attr.utmSource, attr.referrer].filter(Boolean).join(' ')
}

/** True when this contact was a form or lead-form lead, or existed before the call. */
export function contactBlocksCall(contact, occurredAt) {
  if (!contact) return { block: true, reason: 'contact_unknown' }
  if (FORM_SOURCE.test(sourceText(contact))) return { block: true, reason: 'form_contact' }
  const added = new Date(contact.dateAdded || contact.date_added || contact.createdAt || '')
  const call = new Date(occurredAt || '')
  // No date means we cannot tell a new caller from someone calling back.
  if (Number.isNaN(added.getTime()) || Number.isNaN(call.getTime())) return { block: true, reason: 'contact_unknown' }
  if (added.getTime() < call.getTime() - CONTACT_GRACE_MS) return { block: true, reason: 'existing_contact' }
  return { block: false, reason: '' }
}

function answered(status) {
  return ANSWERED.has(String(status || '').toLowerCase())
}

/**
 * One HighLevel call. `formPhones` is a set of E.164 numbers already on a
 * form lead. `seenPhones` is filled with numbers that have already counted,
 * so a second call from the same number does not count again.
 * Returns the row fields the table stores.
 */
export function qualifyGhlCall(call, { formPhones = new Set(), seenPhones = new Set() } = {}) {
  const phone = toE164(call?.phone || call?.caller_phone_e164)
  const duration = call?.duration_sec == null || call.duration_sec === '' ? null : Number(call.duration_sec)
  const knownDuration = Number.isFinite(duration)
  const base = {
    source: 'ghl',
    caller_phone_e164: phone || null,
    duration_sec: knownDuration ? Math.round(duration) : null,
    status: String(call?.status || 'unknown').toLowerCase(),
    direction: String(call?.direction || '').toLowerCase(),
    label: '',
    counts_as_lead: false,
    skip_reason: '',
  }
  if (base.direction && base.direction !== 'inbound') return { ...base, skip_reason: 'not_inbound' }
  if (!answered(base.status)) return { ...base, skip_reason: 'not_answered' }
  if (!knownDuration) return { ...base, skip_reason: 'duration_unknown' }
  if (duration < CALL_SECONDS) return { ...base, skip_reason: 'under_60s' }
  const blocked = contactBlocksCall(call?.contact, call?.occurred_at)
  if (blocked.block) return { ...base, skip_reason: blocked.reason }
  if (!phone) return { ...base, skip_reason: 'unusable_phone' }
  if (formPhones.has(phone)) return { ...base, skip_reason: 'matches_form' }
  if (seenPhones.has(phone)) return { ...base, skip_reason: 'duplicate_phone' }
  seenPhones.add(phone)
  return { ...base, counts_as_lead: true }
}

/**
 * One Google Ads call. The API never sends the caller's number, only an
 * area code, so these cannot be matched to a form or to each other.
 * Counted only when the call was received and lasted 60 seconds or more.
 */
export function qualifyGoogleCall(call) {
  const duration = call?.duration_sec == null || call.duration_sec === '' ? null : Number(call.duration_sec)
  const knownDuration = Number.isFinite(duration)
  const area = String(call?.caller_area_code || '').replace(/\D/g, '').slice(0, 8)
  const status = String(call?.status || 'unknown').toLowerCase()
  const label = area ? `Google call, no caller number (area code ${area})` : 'Google call, no caller number'
  const base = {
    source: 'google_ads',
    caller_phone_e164: null,
    caller_area_code: area || null,
    duration_sec: knownDuration ? Math.round(duration) : null,
    status,
    direction: 'inbound',
    label,
    counts_as_lead: false,
    skip_reason: '',
  }
  if (status !== 'received') return { ...base, skip_reason: 'not_answered' }
  if (!knownDuration || duration < CALL_SECONDS) return { ...base, skip_reason: 'under_60s' }
  return { ...base, counts_as_lead: true }
}

const num = (v) => Number(v) || 0

/**
 * The line under the lead count.
 * Forms N (Meta A · Google B · Other C) · Calls M (Google D · HighLevel E · Meta F).
 *
 * `forms` is the form total split by where those leads were counted:
 * Meta ad days, Google conversions and Local Services, or anything else.
 * A source left out of `forms` is not guessed. The gap between the named
 * sources and `formLeads` is Other, so the parts add up to the total.
 * With no `forms` at all, the whole form total is Other.
 *
 * A source that is 0 in a breakdown is left out of that breakdown. One
 * source is still written in brackets when it is the whole total
 * ("Forms 10 (Meta 10)"). An empty breakdown has no brackets.
 *
 * `meta` is Meta call-ad calls, which count. `taps` are Contact events.
 * They are labeled and are not in the total.
 */
export function leadSplit({ formLeads = 0, forms, google = 0, highlevel = 0, meta = 0, taps = 0 } = {}) {
  const g = num(google)
  const h = num(highlevel)
  const m = num(meta)
  const tapCount = num(taps)
  const calls = g + h + m
  const given = forms != null && typeof forms === 'object'
  const formMeta = given ? num(forms.meta) : 0
  const formGoogle = given ? num(forms.google) : 0
  const formHighlevel = given ? num(forms.highlevel) : 0
  let formOther = given ? num(forms.other) : 0
  const named = formMeta + formGoogle + formHighlevel + formOther
  const formTotal = given ? Math.max(num(formLeads), named) : num(formLeads)
  if (!given) formOther = formTotal
  else if (formTotal > named) formOther += formTotal - named
  const formBits = sourceBits(
    [
      ['Meta', formMeta],
      ['Google', formGoogle],
      ['HighLevel', formHighlevel],
      ['Other', formOther],
    ],
    formTotal,
  )
  const callBits = sourceBits(
    [
      ['Google', g],
      ['HighLevel', h],
      ['Meta', m],
    ],
    calls,
  )
  const tapBit = tapCount > 0 ? ` · Call taps ${trimNum(tapCount)} (not leads)` : ''
  return {
    formLeads: formTotal,
    formMeta,
    formGoogle,
    formHighlevel,
    formOther,
    google: g,
    highlevel: h,
    meta: m,
    taps: tapCount,
    callLeads: calls,
    total: formTotal + calls,
    text: `Forms ${trimNum(formTotal)}${formBits} · Calls ${trimNum(calls)}${callBits}${tapBit}`,
  }
}

/** "(Meta 4 · Google 2)", or "" when every source is 0. Parts use tenths and sum to the total. */
function sourceBits(pairs, totalRaw) {
  const totalT = Math.round(num(totalRaw) * 10)
  const items = pairs.map(([label, value]) => ({ label, t: Math.round(num(value) * 10) }))
  let drift = totalT - items.reduce((sum, item) => sum + item.t, 0)
  if (drift !== 0) {
    const order = [...items].sort((a, b) => (a.label === 'Other' ? -1 : b.label === 'Other' ? 1 : b.t - a.t))
    for (const item of order) {
      if (drift === 0) break
      const next = item.t + drift
      if (next < 0) {
        drift = next
        item.t = 0
      } else {
        item.t = next
        drift = 0
      }
    }
  }
  const shown = items.filter((item) => item.t > 0)
  if (!shown.length) return ''
  return ` (${shown.map((item) => `${item.label} ${fromTenths(item.t)}`).join(' · ')})`
}

function fromTenths(t) {
  const x = t / 10
  return Number.isInteger(x) ? String(x) : x.toFixed(1)
}

function trimNum(n) {
  const x = Math.round(num(n) * 10) / 10
  return Number.isInteger(x) ? String(x) : x.toFixed(1)
}

/**
 * Calls and Meta taps inside a date window, from rows the brief and the
 * door already fetched. `calls` are call_leads rows that count. `metaDays`
 * are ad days with contacts and call_ad_calls. A null or 0 is zero.
 * Dates are YYYY-MM-DD.
 */
export function callWindow({ calls = [], metaDays = [], from, to } = {}) {
  const out = { google: 0, highlevel: 0, metaTaps: 0, metaCallAds: 0 }
  for (const row of calls || []) {
    const day = nyDate(row.occurred_at || row.date)
    if (!day || (from && day < from) || (to && day > to)) continue
    if (row.counts_as_lead === false) continue
    const n = num(row.tally) || 1
    if (row.source === 'google_ads') out.google += n
    else if (row.source === 'ghl') out.highlevel += n
  }
  for (const row of metaDays || []) {
    const day = String(row.date || '').slice(0, 10)
    if (!day || (from && day < from) || (to && day > to)) continue
    out.metaTaps += num(row.contacts)
    out.metaCallAds += num(row.call_ad_calls)
  }
  // Call taps are not leads. Call-ad calls are.
  out.meta = out.metaCallAds
  out.leads = out.google + out.highlevel + out.metaCallAds
  return out
}

/**
 * login-customer-id headers to try, in the same order as the campaign sync
 * (google-daily-sync gaqlEither). Digits only: a dashed id is refused.
 * The manager first, then the customer id itself when it is a different
 * account (a client who added our email as a user, rather than linking to
 * the manager). An empty string means send no login-customer-id header.
 */
export function googleLoginHeaders(customerId, managerId) {
  const customer = phoneDigits(customerId)
  const manager = phoneDigits(managerId)
  const headers = [manager]
  if (customer && customer !== manager) headers.push(customer)
  return headers
}

/**
 * What to store when Google says the caller does not have permission.
 * The customer id and every login-customer-id header that was sent.
 * No token, no developer token.
 */
/**
 * Which HighLevel location the nightly call sync uses. The build job wins,
 * then a Bot-door link, then the location saved with a token. Empty means
 * no_location. No token is returned.
 */
export function pickGhlLocation({ buildJob = '', link = '', token = '' } = {}) {
  const job = String(buildJob || '').trim()
  const linked = String(link || '').trim()
  const tok = String(token || '').trim()
  if (job) return { location_id: job, from: 'build_job' }
  if (linked) return { location_id: linked, from: 'link' }
  if (tok) return { location_id: tok, from: 'token' }
  return { location_id: '', from: null }
}

export function permissionRecord({ customerId, loginCustomerIds } = {}) {
  const customer = phoneDigits(customerId)
  const logins = (Array.isArray(loginCustomerIds) ? loginCustomerIds : [loginCustomerIds]).map((id) => phoneDigits(id) || '(not set)')
  const login = logins.join(', ') || '(not set)'
  return {
    customer_id: customer,
    login_customer_id: login,
    error: `The caller does not have permission. customer_id=${customer || '(not set)'} login-customer-id=${login}`,
  }
}
