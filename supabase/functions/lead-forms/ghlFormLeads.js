// HighLevel form submissions, merged into the Meta form_leads read.
//
// Meta's /{form_id}/leads list sometimes leaves a lead out, and lead details
// expire after 90 days. HighLevel keeps the same Facebook submissions, plus
// website forms. This file reads those submissions for a client that already
// has a HighLevel location token, maps them onto the Meta lead shape, and
// never stores them.
//
// The location token is read with the service role, used only as a Bearer
// header, and never returned or logged. The agency token is tried first,
// the same way the nightly call sync does, and the location token is the
// fallback when HighLevel refuses the agency token.

import { pickGhlLocation } from '../sync-call-leads/rules.js'
import { channelOf, includeWebsiteOf } from './formLeadQuery.js'

export { channelOf, includeWebsiteOf }

export const GHL = 'https://services.leadconnectorhq.com'
export const GHL_VERSION = '2021-07-28'
export const GHL_PAGE_SIZE = 100
export const GHL_MAX_PAGES = 8
export const GHL_CONTACT_CAP = 40
const LOOKBACK_DAYS = 90

const SKIP_OTHER = new Set([
  'eventdata',
  'fieldsorisequance',
  'facebookleadid',
  'facebook_lead_id',
  'facebookformid',
  'facebook_form_id',
  'fbleadid',
  'fb_lead_id',
])

const text = (value) => {
  if (value == null || value === '') return ''
  return String(value).trim()
}

const textOrNull = (value) => {
  const s = text(value)
  return s || null
}

/** Hide tokens if an error message ever carries one. */
export function cleanGhl(message) {
  return String(message || '')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [redacted]')
    .replace(/\beyJ[A-Za-z0-9._-]+\b/g, '[redacted]')
    .replace(/\bpit-[A-Za-z0-9_-]+\b/g, '[redacted]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300)
}

function dayOf(raw, fallback) {
  const s = text(raw)
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10)
  return fallback
}

function daysAgo(n) {
  const d = new Date()
  d.setUTCDate(d.getUTCDate() - n)
  return d.toISOString().slice(0, 10)
}

/** The date window HighLevel is asked for. Same range the Meta read uses. */
export function ghlDateRange(since, until) {
  const today = new Date().toISOString().slice(0, 10)
  return {
    startAt: dayOf(since, daysAgo(LOOKBACK_DAYS)),
    endAt: dayOf(until, today),
  }
}

function pickField(row, names) {
  if (!row || typeof row !== 'object') return ''
  for (const name of names) {
    const value = row[name]
    if (value != null && String(value).trim()) return String(value).trim()
  }
  return ''
}

function othersOf(row) {
  return row?.others && typeof row.others === 'object' && !Array.isArray(row.others) ? row.others : {}
}

/** Facebook ids on the submission, its others bag, or a contact we already read. */
export function facebookIdsOf(row, contact) {
  const others = othersOf(row)
  const leadId = pickField(row, ['facebookLeadId', 'facebook_lead_id', 'fbLeadId'])
    || pickField(others, ['facebookLeadId', 'facebook_lead_id', 'fbLeadId'])
    || pickField(contact, ['facebookLeadId', 'facebook_lead_id'])
  const formId = pickField(row, ['facebookFormId', 'facebook_form_id', 'fbFormId'])
    || pickField(others, ['facebookFormId', 'facebook_form_id', 'fbFormId'])
    || pickField(contact, ['facebookFormId', 'facebook_form_id'])
  return { leadId, formId }
}

function valuesOf(value) {
  if (Array.isArray(value)) return value.map((item) => String(item ?? '')).filter((item, i, all) => item || all.length === 1)
  if (value == null || value === '') return []
  if (typeof value === 'object') return []
  return [String(value)]
}

/** Answers as Meta's field_data: question name to a list of values. No extra personal fields. */
export function answersOf(row) {
  const out = {}
  const name = text(row?.name)
  const email = text(row?.email)
  const phone = text(row?.phone || othersOf(row).phone || othersOf(row).phone_number)
  if (name) out.full_name = [name]
  if (email) out.email = [email]
  if (phone) out.phone_number = [phone]
  const others = othersOf(row)
  for (const [key, value] of Object.entries(others)) {
    const slug = String(key || '').trim()
    if (!slug || SKIP_OTHER.has(slug.toLowerCase())) continue
    if (slug.startsWith('__')) continue
    const values = valuesOf(value)
    if (!values.length) continue
    if (!out[slug]) out[slug] = values
  }
  return out
}

function adIdsOf(row) {
  const others = othersOf(row)
  const event = others.eventData && typeof others.eventData === 'object' ? others.eventData : {}
  return {
    ad_id: textOrNull(pickField(row, ['adId', 'ad_id']) || pickField(others, ['adId', 'ad_id']) || pickField(event, ['adId', 'ad_id'])),
    ad_name: textOrNull(pickField(row, ['adName', 'ad_name']) || pickField(others, ['adName', 'ad_name'])),
    adset_id: textOrNull(pickField(row, ['adsetId', 'adset_id', 'adSetId']) || pickField(others, ['adsetId', 'adset_id', 'adSetId'])),
    adset_name: textOrNull(pickField(row, ['adsetName', 'adset_name', 'adSetName']) || pickField(others, ['adsetName', 'adset_name'])),
    campaign_id: textOrNull(pickField(row, ['campaignId', 'campaign_id']) || pickField(others, ['campaignId', 'campaign_id']) || pickField(event, ['campaignId', 'campaign_id'])),
  }
}

/** One HighLevel submission, as a form_leads row. */
export function submissionForBot(row, { contact, formId, formName, facebook } = {}) {
  const ids = facebook || facebookIdsOf(row, contact)
  const submissionId = text(row?.id)
  const website = !ids.leadId && !ids.formId
  const ads = adIdsOf(row)
  return {
    id: website ? submissionId : (ids.leadId || submissionId),
    form_id: website ? text(row?.formId) || null : (ids.formId || formId || null),
    ...(website && (formName || row?.formName) ? { form_name: text(formName || row.formName) } : {}),
    created_time: textOrNull(row?.createdAt || row?.created_time),
    field_data: answersOf(row),
    ad_id: ads.ad_id,
    ad_name: ads.ad_name,
    adset_id: ads.adset_id,
    adset_name: ads.adset_name,
    campaign_id: ads.campaign_id,
    is_organic: null,
    source: 'ghl',
    channel: website ? 'website' : 'meta_form',
    ghl_submission_id: submissionId || null,
  }
}

export function tagMetaLead(lead, formId) {
  return {
    ...lead,
    form_id: formId || lead.form_id || null,
    source: 'meta',
    channel: 'meta_form',
  }
}

function inRange(created, since, until) {
  if (!since && !until) return true
  const ms = Date.parse(created || '')
  if (Number.isNaN(ms)) return true
  if (since) {
    const start = /^\d{4}-\d{2}-\d{2}$/.test(String(since)) ? Date.parse(`${since}T00:00:00Z`) : Date.parse(since)
    if (!Number.isNaN(start) && ms < start) return false
  }
  if (until) {
    const day = /^\d{4}-\d{2}-\d{2}$/.test(String(until))
    const end = day ? Date.parse(`${until}T00:00:00Z`) + 86400000 - 1 : Date.parse(until)
    if (!Number.isNaN(end) && ms > end) return false
  }
  return true
}

/**
 * Merge Meta rows with HighLevel submissions.
 * Dedupe by Meta lead id first, then by HighLevel submission id.
 * A Facebook submission Meta already returned keeps Meta's row and sets also_in_ghl.
 */
export function mergeFormLeads({ metaLeads, submissions, contacts = {}, formId, formNames = {}, since, until, includeWebsite = true, websiteOnly = false }) {
  const tagged = (metaLeads || []).map((lead) => tagMetaLead(lead, formId))
  const byMetaId = new Map()
  for (const lead of tagged) {
    if (lead.id) byMetaId.set(String(lead.id), lead)
  }
  const seenSubmission = new Set()
  const extra = []

  for (const row of submissions || []) {
    const submissionId = text(row?.id)
    if (submissionId && seenSubmission.has(submissionId)) continue
    if (submissionId) seenSubmission.add(submissionId)
    if (!inRange(row?.createdAt || row?.created_time, since, until)) continue

    const contact = row?.contactId ? contacts[row.contactId] : null
    const ids = facebookIdsOf(row, contact)
    const facebook = Boolean(ids.leadId || ids.formId)
    if (facebook) {
      if (ids.formId && formId && ids.formId !== String(formId)) continue
      if (ids.leadId && byMetaId.has(ids.leadId)) {
        byMetaId.get(ids.leadId).also_in_ghl = true
        continue
      }
      extra.push(submissionForBot(row, { contact, formId, facebook: ids }))
      continue
    }
    extra.push(submissionForBot(row, { contact, formName: formNames[row?.formId] || row?.formName, facebook: ids }))
  }

  let leads = websiteOnly ? extra.filter((lead) => lead.channel === 'website') : [...tagged, ...extra]
  if (!includeWebsite) leads = leads.filter((lead) => lead.channel !== 'website')

  const counts = {
    meta_form_meta: leads.filter((lead) => lead.source === 'meta').length,
    meta_form_ghl_only: leads.filter((lead) => lead.source === 'ghl' && lead.channel === 'meta_form').length,
    website: leads.filter((lead) => lead.channel === 'website').length,
  }
  return { leads, counts }
}

export function capLeads(leads, limit) {
  const list = Array.isArray(leads) ? leads : []
  const n = Number(limit) || list.length
  return { leads: list.slice(0, n), more: list.length > n }
}

async function ghlGet(path, token, fetchImpl) {
  const res = await fetchImpl(`${GHL}${path}`, {
    headers: { Authorization: `Bearer ${token}`, Version: GHL_VERSION, Accept: 'application/json' },
  })
  const body = await res.json().catch(() => null)
  return { status: res.status, body, retryAfter: res.headers?.get?.('retry-after') || res.headers?.get?.('Retry-After') || '' }
}

async function ghlGetRetry(path, token, fetchImpl) {
  let last = await ghlGet(path, token, fetchImpl)
  if (last.status !== 429) return last
  const wait = Math.min(2000, Math.max(200, Number(last.retryAfter) * 1000 || 400))
  await new Promise((resolve) => setTimeout(resolve, wait))
  last = await ghlGet(path, token, fetchImpl)
  return last
}

/** Page HighLevel form submissions. Caps pages so the read stays fast. */
export async function fetchGhlSubmissions({ token, locationId, since, until, fetchImpl = fetch }) {
  const range = ghlDateRange(since, until)
  const submissions = []
  for (let page = 1; page <= GHL_MAX_PAGES; page++) {
    const q = new URLSearchParams({
      locationId,
      limit: String(GHL_PAGE_SIZE),
      page: String(page),
      startAt: range.startAt,
      endAt: range.endAt,
    })
    const got = await ghlGetRetry(`/forms/submissions?${q}`, token, fetchImpl)
    if (got.status !== 200) {
      const message = cleanGhl(got.body?.message || got.body?.error || `HighLevel returned ${got.status}`)
      const err = new Error(message || `HighLevel returned ${got.status}`)
      err.status = got.status
      throw err
    }
    const rows = Array.isArray(got.body?.submissions) ? got.body.submissions : []
    submissions.push(...rows)
    const next = got.body?.meta?.nextPage
    if (!rows.length || rows.length < GHL_PAGE_SIZE || next == null) break
  }
  return submissions
}

async function fetchContacts({ token, submissions, fetchImpl }) {
  const contacts = {}
  const ids = []
  const seen = new Set()
  for (const row of submissions || []) {
    const idsOnRow = facebookIdsOf(row)
    if (idsOnRow.leadId || idsOnRow.formId) continue
    const id = text(row?.contactId)
    if (!id || seen.has(id)) continue
    seen.add(id)
    ids.push(id)
    if (ids.length >= GHL_CONTACT_CAP) break
  }
  for (const id of ids) {
    try {
      const got = await ghlGetRetry(`/contacts/${encodeURIComponent(id)}`, token, fetchImpl)
      if (got.status === 200) contacts[id] = got.body?.contact || got.body || null
    } catch {
      // A missed contact stays a website lead unless the submission already named Facebook ids.
    }
  }
  return contacts
}

async function fetchFormNames({ token, locationId, fetchImpl }) {
  const names = {}
  try {
    const q = new URLSearchParams({ locationId, limit: '50' })
    const got = await ghlGetRetry(`/forms/?${q}`, token, fetchImpl)
    const rows = Array.isArray(got.body?.forms) ? got.body.forms : Array.isArray(got.body) ? got.body : []
    for (const form of rows) {
      if (form?.id && form?.name) names[String(form.id)] = String(form.name)
    }
  } catch {
    // Form names are optional. A website lead still comes back with its form id.
  }
  return names
}

/**
 * Which HighLevel token to use. Agency token first, then the saved location
 * token, matching the nightly call sync. The token itself is not returned
 * to callers of the read.
 */
export function tokensForGhl({ agencyToken, locationToken }) {
  const agency = text(agencyToken)
  const location = text(locationToken)
  const tokens = []
  if (agency) tokens.push(agency)
  if (location && location !== agency) tokens.push(location)
  return tokens
}

export async function fetchGhlForMerge({ tokens, locationId, since, until, fetchImpl = fetch }) {
  let last = null
  for (const token of tokens) {
    try {
      const submissions = await fetchGhlSubmissions({ token, locationId, since, until, fetchImpl })
      const contacts = await fetchContacts({ token, submissions, fetchImpl })
      const formNames = await fetchFormNames({ token, locationId, fetchImpl })
      return { submissions, contacts, formNames }
    } catch (err) {
      last = err
      if (err?.status !== 401 && err?.status !== 403) throw err
    }
  }
  throw last || new Error('HighLevel refused the token.')
}

async function restGet(supabaseUrl, headers, path, fetchImpl) {
  const res = await fetchImpl(`${supabaseUrl}/rest/v1/${path}`, { headers })
  const body = await res.json().catch(() => null)
  if (!res.ok) {
    const message = typeof body?.message === 'string' ? body.message : `database returned ${res.status}`
    const err = new Error(message)
    err.status = res.status
    throw err
  }
  return body
}

/**
 * Location and token for one client, the same order the call sync uses.
 * The token is for the HighLevel call only. Callers must not put it in a
 * response or a log line.
 */
export async function loadGhlAccess({ supabaseUrl, serviceHeaders, clientId, agencyToken = '', fetchImpl = fetch }) {
  const id = encodeURIComponent(clientId)
  let jobs = []
  let links = []
  let tokens = []
  try {
    jobs = (await restGet(supabaseUrl, serviceHeaders, `ghl_build_jobs?select=client_id,location_id&client_id=eq.${id}`, fetchImpl)) || []
  } catch (err) {
    if (!/ghl_build_jobs|schema cache|does not exist/i.test(err.message)) throw err
  }
  try {
    links = (await restGet(supabaseUrl, serviceHeaders, `ghl_location_links?select=client_id,location_id&client_id=eq.${id}`, fetchImpl)) || []
  } catch (err) {
    if (!/ghl_location_links|schema cache|does not exist/i.test(err.message)) throw err
  }
  try {
    tokens = (await restGet(supabaseUrl, serviceHeaders, `ghl_location_tokens?select=client_id,location_id,token&client_id=eq.${id}`, fetchImpl)) || []
  } catch (err) {
    if (!/ghl_location_tokens|schema cache|does not exist/i.test(err.message)) {
      return { enabled: false, reason: 'no_location_token' }
    }
  }

  const tokenRow = tokens.find((row) => row?.client_id === clientId) || tokens[0] || null
  const picked = pickGhlLocation({
    buildJob: jobs[0]?.location_id || '',
    link: links[0]?.location_id || '',
    token: tokenRow?.location_id || '',
  })
  let locationToken = tokenRow?.token || ''
  if (!locationToken && picked.location_id) {
    try {
      const byLocation = (await restGet(
        supabaseUrl,
        serviceHeaders,
        `ghl_location_tokens?select=client_id,location_id,token&location_id=eq.${encodeURIComponent(picked.location_id)}`,
        fetchImpl,
      )) || []
      locationToken = byLocation[0]?.token || ''
    } catch {
      locationToken = ''
    }
  }

  const ghlTokens = tokensForGhl({ agencyToken, locationToken })
  if (!picked.location_id || !ghlTokens.length) {
    return { enabled: false, reason: 'no_location_token' }
  }
  return { enabled: true, locationId: picked.location_id, tokens: ghlTokens }
}

/**
 * After a successful Meta read: merge HighLevel when a token is saved.
 * A HighLevel miss never fails the Meta read.
 */
export async function mergeGhlIntoFormLeads({
  body,
  formId,
  since,
  until,
  limit,
  channel,
  includeWebsite,
  access,
  fetchImpl = fetch,
}) {
  const tagged = (body.leads || []).map((lead) => tagMetaLead(lead, formId))
  const website = includeWebsiteOf(includeWebsite, channel)
  if (website.error) return { error: website.error }

  const countsOf = (leads) => ({
    meta_form_meta: leads.filter((lead) => lead.source === 'meta').length,
    meta_form_ghl_only: leads.filter((lead) => lead.source === 'ghl' && lead.channel === 'meta_form').length,
    website: leads.filter((lead) => lead.channel === 'website').length,
  })

  if (!access?.enabled) {
    const leads = website.websiteOnly ? [] : tagged
    const capped = capLeads(leads, limit)
    return {
      ...body,
      leads: capped.leads,
      count: capped.leads.length,
      more: Boolean(body.more) || capped.more,
      counts: countsOf(capped.leads),
      ghl_merge: { enabled: false, reason: access?.reason || 'no_location_token' },
    }
  }

  try {
    const pulled = await fetchGhlForMerge({
      tokens: access.tokens,
      locationId: access.locationId,
      since,
      until,
      fetchImpl,
    })
    const merged = mergeFormLeads({
      metaLeads: body.leads,
      submissions: pulled.submissions,
      contacts: pulled.contacts,
      formId,
      formNames: pulled.formNames,
      since,
      until,
      includeWebsite: website.include,
      websiteOnly: website.websiteOnly,
    })
    const capped = capLeads(merged.leads, limit)
    return {
      ...body,
      leads: capped.leads,
      count: capped.leads.length,
      more: Boolean(body.more) || capped.more,
      counts: merged.counts,
      ghl_merge: { enabled: true },
    }
  } catch (err) {
    const leads = website.websiteOnly ? [] : tagged
    const capped = capLeads(leads, limit)
    return {
      ...body,
      leads: capped.leads,
      count: capped.leads.length,
      more: Boolean(body.more) || capped.more,
      counts: countsOf(capped.leads),
      ghl_merge: { enabled: true, error: cleanGhl(err?.message || 'HighLevel form submissions could not be read.') || 'HighLevel form submissions could not be read.' },
    }
  }
}
