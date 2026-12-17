// Custom audiences: the rule Meta is sent, and the list a caller can check
// against Meta's 1,000-person minimum.
//
// Graph API v21 infers WEBSITE, ENGAGEMENT or IG_BUSINESS from
// rule.inclusions.rules[].event_sources[].type. The create post is
// { name, prefill: true, rule }. subtype is not sent. Sending subtype
// ENGAGEMENT with a rule makes v21 run the legacy checker, which answers
// (#2654) "Invalid Event Name" even for a short name like page_engaged.
//
// The rule that works on a live v21 account is inclusions only:
// event_sources, retention_seconds, and a filter. No aggregation and no
// object_id. Lead-form sources also carry owner_id, the Page that owns the
// form. People who opened a form and did not submit are one inclusion,
// event lead_generation_dropoff, not an opened inclusion plus a submitted
// exclusion.
//
// subtype on AUDIENCE_TYPES is only the label Meta will infer. It is kept
// on the Bot door answer so a caller can see which kind was built. It is
// not part of the payload.
//
// Plain JavaScript. meta-manage and the Bot door both import it. Nothing
// here talks to Meta.

export const AUDIENCE_LIST_CAP = 1000
export const AUDIENCE_ID = /^\d{5,30}$/

export const AUDIENCE_TYPES = {
  website: { subtype: 'WEBSITE', minDays: 1, maxDays: 180 },
  fb_page_engagers: { subtype: 'ENGAGEMENT', minDays: 1, maxDays: 365 },
  ig_engagers: { subtype: 'IG_BUSINESS', minDays: 1, maxDays: 365 },
  lead_form_openers_no_submit: { subtype: 'ENGAGEMENT', minDays: 1, maxDays: 90 },
  lead_form_submitters: { subtype: 'ENGAGEMENT', minDays: 1, maxDays: 90 },
}

const DAY = 86400

function finiteNumber(value) {
  if (value == null || value === '') return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

/**
 * true when the lower bound is at least 1,000.
 * false when the upper bound is under 1,000.
 * null when Meta has not finished filling the audience, so neither bound decides it.
 */
export function meets1000Minimum(lower, upper) {
  const lo = finiteNumber(lower)
  const hi = finiteNumber(upper)
  if (lo != null && lo >= 1000) return true
  if (hi != null && hi < 1000) return false
  return null
}

function statusOf(value) {
  if (value == null || value === '') return null
  if (typeof value === 'string') {
    const description = value.trim().slice(0, 200)
    return description ? { code: null, description } : null
  }
  if (typeof value !== 'object' || Array.isArray(value)) return null
  const code = finiteNumber(value.code)
  const description = value.description == null ? null : String(value.description).trim().slice(0, 200) || null
  if (code == null && !description) return null
  return { code, description }
}

/** One row from act_<id>/customaudiences, with the 1,000-person flag. */
export function shapeCustomAudience(row) {
  if (!row || typeof row !== 'object') return null
  const id = String(row.id || '').trim()
  if (!id) return null
  const lower = finiteNumber(row.approximate_count_lower_bound)
  const upper = finiteNumber(row.approximate_count_upper_bound)
  const days = finiteNumber(row.retention_days)
  let rule = row.rule ?? null
  if (typeof rule === 'string') {
    try { rule = JSON.parse(rule) } catch { rule = row.rule }
  }
  return {
    id,
    name: row.name == null ? '' : String(row.name),
    subtype: row.subtype == null || row.subtype === '' ? null : String(row.subtype),
    approximate_count_lower_bound: lower,
    approximate_count_upper_bound: upper,
    delivery_status: statusOf(row.delivery_status),
    operation_status: statusOf(row.operation_status),
    retention_days: days == null ? null : Math.round(days),
    time_created: row.time_created == null || row.time_created === '' ? null : String(row.time_created),
    rule: rule ?? null,
    meets_1000_minimum: meets1000Minimum(lower, upper),
  }
}

export function audienceName(raw) {
  const name = String(raw ?? '').trim()
  if (!name) return { error: 'name is needed.' }
  if (name.length > 200) return { error: 'name has to be 200 characters or less.' }
  return { name }
}

/** retention_days, or 30 when it was left off. The range depends on the type. */
export function retentionDays(raw, min, max) {
  if (raw == null || raw === '') return { days: 30 }
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' && String(raw).trim() !== '' ? Number(String(raw).trim()) : NaN
  if (!Number.isInteger(n) || n < min || n > max) {
    return { error: `retention_days has to be a whole number from ${min} to ${max}.` }
  }
  return { days: n }
}

export function urlContainsOf(raw) {
  if (raw == null || String(raw).trim() === '') return { value: '' }
  const value = String(raw).trim()
  if (value.length > 200) return { error: 'url_contains has to be 200 characters or less.' }
  return { value }
}

/** lead_form_id, or lead_form_ids, as non-empty strings. Duplicates are dropped. */
export function leadFormIds(body) {
  const raw = []
  if (body?.lead_form_id != null && String(body.lead_form_id).trim() !== '') raw.push(body.lead_form_id)
  if (body?.lead_form_ids != null) {
    if (!Array.isArray(body.lead_form_ids)) return { error: 'lead_form_ids has to be a list of form ids.' }
    raw.push(...body.lead_form_ids)
  }
  if (!raw.length) return { error: 'lead_form_id or lead_form_ids is needed: the instant form to use.' }
  const ids = []
  const seen = new Set()
  for (const item of raw) {
    if (item == null || typeof item === 'object') return { error: 'Each lead form id has to be a non-empty string.' }
    const id = String(item).trim()
    if (!id) return { error: 'Each lead form id has to be a non-empty string.' }
    if (id.length > 64) return { error: 'A lead form id is too long.' }
    if (seen.has(id)) continue
    seen.add(id)
    ids.push(id)
  }
  if (!ids.length) return { error: 'lead_form_id or lead_form_ids is needed: the instant form to use.' }
  return { ids }
}

function source(id, type) {
  return { type, id: String(id) }
}

function leadSource(id, ownerId) {
  return { type: 'lead', id: String(id), owner_id: String(ownerId) }
}

function eventFilter(event) {
  return { operator: 'and', filters: [{ field: 'event', operator: 'eq', value: event }] }
}

function oneRule(sources, seconds, filter) {
  return {
    event_sources: sources,
    retention_seconds: seconds,
    filter,
  }
}

function group(rules) {
  return { operator: 'or', rules }
}

/**
 * The rule object posted as customaudiences `rule`.
 * sourceId is the pixel, Page or Instagram Business id.
 * sourceIds is the lead form id list. ownerId is the Page that owns those
 * forms, sent as owner_id on every lead event source.
 */
export function buildAudienceRule({ audienceType, sourceId, sourceIds, retentionDays: days, urlContains, ownerId }) {
  const seconds = days * DAY
  if (audienceType === 'website') {
    const filter = urlContains
      ? { operator: 'and', filters: [{ field: 'url', operator: 'i_contains', value: urlContains }] }
      : eventFilter('PageView')
    return {
      inclusions: group([oneRule([source(sourceId, 'pixel')], seconds, filter)]),
    }
  }
  if (audienceType === 'fb_page_engagers') {
    return {
      inclusions: group([oneRule([source(sourceId, 'page')], seconds, eventFilter('page_engaged'))]),
    }
  }
  if (audienceType === 'ig_engagers') {
    return {
      inclusions: group([oneRule([source(sourceId, 'ig_business')], seconds, eventFilter('ig_business_profile_all'))]),
    }
  }
  const forms = (sourceIds || []).map((id) => leadSource(id, ownerId))
  if (audienceType === 'lead_form_submitters') {
    return {
      inclusions: group([oneRule(forms, seconds, eventFilter('lead_generation_submitted'))]),
    }
  }
  return {
    inclusions: group([oneRule(forms, seconds, eventFilter('lead_generation_dropoff'))]),
  }
}

/**
 * The body meta-manage posts to act_<id>/customaudiences.
 * subtype is omitted. Graph v21 infers it from the rule, and sending it
 * makes the legacy event-name check fail with (#2654).
 */
export function audiencePayload({ name, rule }) {
  return {
    name,
    prefill: true,
    rule,
  }
}

/**
 * custom_audiences or excluded_custom_audiences from a caller.
 * Omitted (and null) means leave the ad set's list alone.
 * [] means clear it. Entries are "12345" or { id: "12345" }.
 */
export function normalizeAudienceList(raw, field) {
  if (raw === undefined || raw === null) return { omitted: true }
  if (!Array.isArray(raw)) {
    return { error: `${field} has to be a list of audience ids, like ["12345"] or [{ "id": "12345" }].` }
  }
  if (raw.length > 50) return { error: `${field} takes 50 audiences at most.` }
  const list = []
  const seen = new Set()
  for (const item of raw) {
    let id = ''
    if (typeof item === 'string' || typeof item === 'number') id = String(item).trim()
    else if (item && typeof item === 'object' && !Array.isArray(item) && item.id != null && typeof item.id !== 'object') id = String(item.id).trim()
    else return { error: `${field} entries are audience ids, like "12345" or { id: "12345" }.` }
    if (!AUDIENCE_ID.test(id)) {
      return { error: `${field} has "${String(id).slice(0, 40)}" which is not a custom audience id.` }
    }
    if (seen.has(id)) return { error: `${field} lists ${id} twice.` }
    seen.add(id)
    list.push({ id })
  }
  return { list }
}

/** The id that is in both lists, or ''. */
export function audienceOverlap(include, exclude) {
  const inc = new Set((Array.isArray(include) ? include : []).map((item) => String(item?.id || item || '')))
  for (const item of Array.isArray(exclude) ? exclude : []) {
    const id = String(item?.id || item || '')
    if (id && inc.has(id)) return id
  }
  return ''
}

/** [{ id, name }] for a targeting read. name is null when Meta left it off. */
export function namedAudiences(list) {
  if (!Array.isArray(list)) return []
  const out = []
  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    const id = String(item.id || '').trim()
    if (!id) continue
    const name = item.name == null || item.name === '' ? null : String(item.name)
    out.push({ id, name })
  }
  return out
}
