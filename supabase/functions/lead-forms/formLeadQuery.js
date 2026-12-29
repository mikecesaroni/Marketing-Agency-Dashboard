// Pure pieces of a form's lead read: limits, the time filter Meta wants,
// which form belongs to a client, and a lead with answers as name -> values.
// No network and no token. The Bot door imports this so it can refuse a bad
// call before it asks lead-forms. The Graph call itself stays in formLeads.js,
// beside the token, the way every other Meta read does.

export const LEAD_FIELDS = 'id,created_time,field_data,ad_id,ad_name,adset_id,adset_name,campaign_id,form_id,is_organic,platform'
export const DEFAULT_LIMIT = 100
export const MAX_LIMIT = 500

const DAY = /^\d{4}-\d{2}-\d{2}$/
const FORM_ID = /^\d{5,30}$/

export function limitOf(raw) {
  if (raw == null || raw === '') return { n: DEFAULT_LIMIT }
  const n = Number(raw)
  if (!Number.isInteger(n) || n < 1 || n > MAX_LIMIT) {
    return { error: `limit is a whole number from 1 to ${MAX_LIMIT}. Leave it off for ${DEFAULT_LIMIT}.` }
  }
  return { n }
}

/** A date or a time, as milliseconds. A bare date is the start of that UTC day. */
function instantOf(raw, name) {
  const s = String(raw ?? '').trim()
  if (!s) return null
  if (DAY.test(s)) {
    const ms = Date.parse(`${s}T00:00:00Z`)
    if (Number.isNaN(ms)) return { error: `${name} is not a date. Use 2026-12-01.` }
    return { ms, day: true }
  }
  const ms = Date.parse(s)
  if (Number.isNaN(ms)) return { error: `${name} is not a date. Use 2026-12-01, or a time like 2026-12-01T00:00:00Z.` }
  return { ms, day: false }
}

/**
 * Meta's leads edge filters on time_created (unix seconds), not created_time.
 * since is inclusive. until as a date covers that whole day. until as a time
 * is inclusive of that second.
 */
export function timeFilters(since, until) {
  const start = instantOf(since, 'since')
  if (start?.error) return start
  const end = instantOf(until, 'until')
  if (end?.error) return end
  if (start && end) {
    const endMs = end.day ? end.ms + 86400000 - 1 : end.ms
    if (start.ms > endMs) return { error: 'since is after until. Use dates like 2026-12-01, or leave them off.' }
  }
  const filtering = []
  if (start) filtering.push({ field: 'time_created', operator: 'GREATER_THAN_OR_EQUAL', value: Math.floor(start.ms / 1000) })
  if (end) {
    if (end.day) filtering.push({ field: 'time_created', operator: 'LESS_THAN', value: Math.floor((end.ms + 86400000) / 1000) })
    else filtering.push({ field: 'time_created', operator: 'LESS_THAN_OR_EQUAL', value: Math.floor(end.ms / 1000) })
  }
  return { filtering: filtering.length ? filtering : null }
}

export function formIdOf(raw) {
  const id = String(raw ?? '').trim()
  if (!FORM_ID.test(id)) return { error: 'form_id is needed: a form id from lead_forms.' }
  return { id }
}

export function channelOf(raw) {
  if (raw == null || raw === '') return { channel: null }
  const channel = String(raw).trim()
  if (channel === 'meta_form' || channel === 'website') return { channel }
  return { error: 'channel is meta_form or website. Leave it off to include both.' }
}

export function includeWebsiteOf(raw, channel) {
  if (channel === 'website') return { include: true, websiteOnly: true }
  if (channel === 'meta_form') return { include: false, websiteOnly: false }
  if (raw == null || raw === '') return { include: true, websiteOnly: false }
  if (raw === true || raw === 'true') return { include: true, websiteOnly: false }
  if (raw === false || raw === 'false') return { include: false, websiteOnly: false }
  return { error: 'include_website is true or false. Leave it off to include website leads.' }
}

/** Meta's field_data list into { name: [values] }. Values stay lists, as Meta sends them. */
export function fieldDataOf(raw) {
  const out = {}
  const fields = Array.isArray(raw?.field_data) ? raw.field_data : []
  for (const field of fields) {
    const name = String(field?.name ?? '').trim()
    if (!name) continue
    const values = Array.isArray(field.values) ? field.values : field.values == null ? [] : [field.values]
    out[name] = values.map((value) => String(value ?? ''))
  }
  return out
}

const textOrNull = (value) => {
  if (value == null || value === '') return null
  return String(value)
}

/** One lead, as the door hands it back. No extra personal fields beyond the answers. */
export function leadForBot(raw) {
  const row = raw || {}
  const organic = row.is_organic
  return {
    id: String(row.id || ''),
    created_time: textOrNull(row.created_time),
    field_data: fieldDataOf(row),
    ad_id: textOrNull(row.ad_id),
    ad_name: textOrNull(row.ad_name),
    adset_id: textOrNull(row.adset_id),
    adset_name: textOrNull(row.adset_name),
    campaign_id: textOrNull(row.campaign_id),
    is_organic: organic == null || organic === '' ? null : organic === true || organic === 'true',
  }
}

/**
 * ok: the form is on this client's Page, or on an ad in their ad account.
 * refuse: we could see where it lives, and it is not theirs.
 * blocked: Meta would not let us check, so the leads are not read.
 */
export function judgeOwnership({ pageId, formPageId, inAccount, formRead, accountChecked, accountTruncated }) {
  const page = String(pageId || '')
  const formPage = String(formPageId || '')
  if ((page && formPage && formPage === page) || inAccount) return { ok: true }
  // The account list finished, and this form is not on it.
  if (accountChecked && !accountTruncated && !inAccount && (formRead || !page)) return { refuse: true }
  // The form was read, it is not this Page, and there is no ad account to check.
  if (formRead && page && formPage !== page && !accountChecked) return { refuse: true }
  if (!formRead && accountChecked && !accountTruncated && !inAccount) return { refuse: true }
  return { blocked: true }
}

export function cleanMeta(message) {
  return String(message || '')
    .replace(/access_token=[^&\s]+/gi, 'access_token=(hidden)')
    .replace(/input_token=[^&\s]+/gi, 'input_token=(hidden)')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 400)
}

export const LEADS_HINT = "Grant the token leads_retrieval, and in Business Settings > Integrations > Leads Access (Lead Access Manager) give it access to this Page's leads."

export function accessDenied(err) {
  const msg = String(err?.message || err || '')
  return [10, 190, 200, 294].includes(Number(err?.code)) || /permission|leads_retrieval|not authorized|lead access/i.test(msg)
}

/** Meta's own words, plus what to grant when the refusal is access. */
export function refusalText(err) {
  const msg = cleanMeta(err?.message || 'Meta refused the read.') || 'Meta refused the read.'
  if (!accessDenied(err) || msg.includes(LEADS_HINT)) return msg
  return `${msg} ${LEADS_HINT}`
}
