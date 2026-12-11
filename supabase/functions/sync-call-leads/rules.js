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
//   Meta: ad_daily.contacts (a landing-page Contact tap) and
//     ad_daily.call_ad_calls (a Meta call ad). sync-meta-kpis writes both.
//     Meta does not send a phone number or a per-call duration. A tap is
//     not a confirmed call. Zero is a real zero, not a missing sync.
//
// A landing-page tap that becomes a 60-second Google call is counted twice.
// Meta and Google do not share a phone number, so there is nothing honest to
// match them on. The dashboard says so instead of pretending they were one lead.

export const CALL_SECONDS = 60

// A contact HighLevel creates because of the call itself lands a few seconds
// before the call record. Anything older than this was already a contact.
export const CONTACT_GRACE_MS = 5 * 60 * 1000

export const META_CALL_NOTE =
  'Meta numbers are landing-page taps and call-ad clicks, not confirmed phone calls. Meta does not send a phone number or a duration, so a tap cannot be matched to a Google or HighLevel call. A person who taps the landing page and then talks for a minute can be counted in both.'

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

/** The line under the lead count: Forms X · Calls Y (Google A · HighLevel B · Meta C). */
export function leadSplit({ formLeads = 0, google = 0, highlevel = 0, meta = 0 } = {}) {
  const forms = num(formLeads)
  const g = num(google)
  const h = num(highlevel)
  const m = num(meta)
  const calls = g + h + m
  return {
    formLeads: forms,
    google: g,
    highlevel: h,
    meta: m,
    callLeads: calls,
    total: forms + calls,
    text: `Forms ${trimNum(forms)} · Calls ${trimNum(calls)} (Google ${trimNum(g)} · HighLevel ${trimNum(h)} · Meta ${trimNum(m)})`,
  }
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
  out.meta = out.metaTaps + out.metaCallAds
  out.leads = out.google + out.highlevel + out.meta
  return out
}
