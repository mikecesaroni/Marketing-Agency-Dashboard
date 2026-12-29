// Read the people who submitted one instant form. Read only.
//
// The Bot door asks lead-forms for this. The door never holds the token, so
// the Graph calls live here, next to the Page token the form list already uses.
// A form is read only when it is on this client's Page or among the forms on
// their ad account. Otherwise nothing is fetched from /leads.
//
// Lead answers are personal. This file does not write them, and it does not
// log them. A refusal is Meta's message, plus a hint when the token lacks
// leads_retrieval or Lead Access.
//
// After Meta answers, HighLevel form submissions are merged in when the
// caller hands a location token. That merge lives in ghlFormLeads.js. A
// HighLevel miss never fails this read, and the token is never returned.

import { LEAD_FIELDS, accessDenied, channelOf, cleanMeta, formIdOf, includeWebsiteOf, judgeOwnership, leadForBot, limitOf, refusalText, timeFilters } from './formLeadQuery.js'
import { mergeGhlIntoFormLeads } from './ghlFormLeads.js'

const GRAPH = 'https://graph.facebook.com/v21.0'
const PAGE_SIZE = 100
const MAX_PAGES = 8

async function graphGet(path, params, token, fetchImpl) {
  const url = new URL(`${GRAPH}/${path}`)
  for (const [key, value] of Object.entries(params || {})) {
    if (value == null || value === '') continue
    url.searchParams.set(key, value)
  }
  url.searchParams.set('access_token', token)
  const res = await fetchImpl(url)
  const body = await res.json().catch(() => null)
  if (!res.ok) {
    const meta = body?.error || {}
    const err = new Error(meta.error_user_msg || meta.message || `Meta returned ${res.status}`)
    err.code = Number(meta.code)
    err.subcode = Number(meta.error_subcode)
    throw err
  }
  return body
}

async function firstOk(path, params, tokens, fetchImpl) {
  let last = null
  const tried = new Set()
  for (const token of tokens) {
    if (!token || tried.has(token)) continue
    tried.add(token)
    try {
      return { ok: true, body: await graphGet(path, params, token, fetchImpl) }
    } catch (err) {
      last = err
    }
  }
  return { ok: false, error: last }
}

/** Follow cursors ourselves. paging.next carries the token, so it is never fetched. */
async function listLeads({ formId, token, filtering, limit, fetchImpl }) {
  const leads = []
  let after = ''
  let more = false
  for (let page = 0; page < MAX_PAGES; page++) {
    const want = Math.min(PAGE_SIZE, limit - leads.length)
    const params = { fields: LEAD_FIELDS, limit: String(want) }
    if (filtering) params.filtering = JSON.stringify(filtering)
    if (after) params.after = after
    const body = await graphGet(`${formId}/leads`, params, token, fetchImpl)
    const rows = Array.isArray(body?.data) ? body.data : []
    for (const row of rows) {
      if (leads.length >= limit) break
      leads.push(leadForBot(row))
    }
    after = body?.paging?.cursors?.after || ''
    const next = Boolean(body?.paging?.next) && Boolean(after)
    if (leads.length >= limit) {
      more = next
      break
    }
    if (!next) {
      more = false
      break
    }
    if (page === MAX_PAGES - 1) more = true
  }
  return { leads, count: leads.length, more }
}

async function formOnAccount({ accountId, formId, token, fetchImpl }) {
  const act = String(accountId || '').replace(/\D/g, '')
  if (!act) return { checked: false, found: false, truncated: false }
  let after = ''
  for (let page = 0; page < 5; page++) {
    const params = { fields: 'id', limit: '100' }
    if (after) params.after = after
    const body = await graphGet(`act_${act}/leadgen_forms`, params, token, fetchImpl)
    const rows = Array.isArray(body?.data) ? body.data : []
    if (rows.some((form) => String(form?.id) === String(formId))) return { checked: true, found: true, truncated: false }
    after = body?.paging?.cursors?.after || ''
    if (!body?.paging?.next || !after) return { checked: true, found: false, truncated: false }
  }
  return { checked: true, found: false, truncated: true }
}

function usersOf(body) {
  return (Array.isArray(body?.data) ? body.data : []).map((row) => ({
    id: String(row?.id || ''),
    name: row?.name ? String(row.name) : null,
  }))
}

/**
 * Best effort. A miss here does not fail the lead read.
 * leads_retrieval: GET /me/permissions, then debug_token if that is not readable.
 * Lead Access Manager: GET /{page_id}/leadgen_whitelisted_users, then the Page's
 * assigned users if that edge is not readable.
 */
async function readLeadAccess({ pageId, userToken, pageToken, fetchImpl }) {
  let leadsRetrieval
  const perms = await firstOk('me/permissions', {}, [userToken], fetchImpl)
  if (perms.ok) {
    const row = (perms.body?.data || []).find((item) => item?.permission === 'leads_retrieval')
    leadsRetrieval = { checked: true, granted: row?.status === 'granted', status: row?.status ? String(row.status) : 'not_listed' }
  } else {
    const debug = await firstOk('debug_token', { input_token: userToken }, [userToken], fetchImpl)
    if (debug.ok) {
      const data = debug.body?.data || {}
      const scopes = Array.isArray(data.scopes) ? data.scopes.map(String) : []
      const granular = Array.isArray(data.granular_scopes) ? data.granular_scopes.map((item) => String(item?.scope || '')) : []
      const granted = scopes.includes('leads_retrieval') || granular.includes('leads_retrieval')
      leadsRetrieval = { checked: true, granted, status: granted ? 'granted' : 'not_listed', via: 'debug_token' }
    } else {
      leadsRetrieval = { checked: false, note: cleanMeta(perms.error?.message || 'Could not read /me/permissions.') || 'Could not read /me/permissions.' }
    }
  }

  let manager
  if (!pageId) {
    manager = { checked: false, note: 'This client has no Facebook Page id on file, so Lead Access Manager was not read.' }
  } else {
    const listed = await firstOk(`${pageId}/leadgen_whitelisted_users`, { fields: 'id,name', limit: '100' }, [pageToken, userToken], fetchImpl)
    if (listed.ok) {
      manager = { checked: true, users: usersOf(listed.body) }
    } else {
      const assigned = await firstOk(`${pageId}/assigned_users`, { fields: 'id,name', limit: '50' }, [pageToken, userToken], fetchImpl)
      if (assigned.ok) {
        manager = {
          checked: true,
          via: 'assigned_users',
          note: 'Lead Access Manager (leadgen_whitelisted_users) was not readable. This is who is assigned to the Page, which is the closest list Meta returned.',
          users: usersOf(assigned.body),
        }
      } else {
        manager = { checked: false, note: cleanMeta(listed.error?.message || 'Lead Access Manager was not readable.') || 'Lead Access Manager was not readable.' }
      }
    }
  }
  return { leads_retrieval: leadsRetrieval, lead_access_manager: manager }
}

/**
 * The leads on one form, or a refusal. status and body are what lead-forms returns.
 * fetchImpl is for the check. The token is never put in the body.
 */
export async function readFormLeads({ client, formId, since, until, limit, channel, includeWebsite, userToken, pageToken, ghlAccess, fetchImpl = fetch }) {
  const id = formIdOf(formId)
  if (id.error) return { status: 400, body: { error: id.error } }
  const capped = limitOf(limit)
  if (capped.error) return { status: 400, body: { error: capped.error } }
  const range = timeFilters(since, until)
  if (range.error) return { status: 400, body: { error: range.error } }
  const channelPick = channelOf(channel)
  if (channelPick.error) return { status: 400, body: { error: channelPick.error } }
  const websitePick = includeWebsiteOf(includeWebsite, channelPick.channel)
  if (websitePick.error) return { status: 400, body: { error: websitePick.error } }

  const pageId = String(client?.meta_page_id || '').trim()
  const accountId = String(client?.meta_ad_account_id || '').replace(/\D/g, '')
  const name = client?.name || 'This client'
  if (!pageId && !accountId) {
    return { status: 400, body: { error: `${name} has no Facebook Page and no Meta ad account, so there is no form to read.` } }
  }
  if (!userToken) return { status: 500, body: { error: 'META_ACCESS_TOKEN is not set on this project.' } }

  const token = pageToken || userToken
  let formPageId = ''
  let formRead = false
  let formError = null
  try {
    const form = await graphGet(id.id, { fields: 'id,page' }, token, fetchImpl)
    formRead = Boolean(form?.id)
    formPageId = String(form?.page?.id || '')
  } catch (err) {
    if (token !== userToken) {
      try {
        const form = await graphGet(id.id, { fields: 'id,page' }, userToken, fetchImpl)
        formRead = Boolean(form?.id)
        formPageId = String(form?.page?.id || '')
      } catch (again) {
        formError = again
      }
    } else {
      formError = err
    }
  }

  const onPage = Boolean(pageId && formPageId && formPageId === pageId)
  let account = { checked: false, found: false, truncated: false }
  let accountError = null
  if (!onPage && accountId) {
    try {
      account = await formOnAccount({ accountId, formId: id.id, token: userToken, fetchImpl })
    } catch (err) {
      accountError = err
    }
  }

  const owned = judgeOwnership({
    pageId,
    formPageId,
    inAccount: account.found,
    formRead,
    accountChecked: Boolean(accountId) && account.checked && !accountError,
    accountTruncated: account.truncated,
  })
  if (!owned.ok) {
    if (owned.refuse) {
      return { status: 400, body: { error: `That form is not on ${name}'s Page or ad account. Nothing was read.` } }
    }
    const err = formError || accountError
    if (err) return { status: accessStatus(err), body: { error: refusalText(err) } }
    return { status: 502, body: { error: `Could not confirm that form is on ${name}'s Page or ad account, so its leads were not read.` } }
  }

  const leadToken = pageToken || userToken
  let leadAccess
  try {
    leadAccess = await readLeadAccess({ pageId, userToken, pageToken: leadToken, fetchImpl })
  } catch (err) {
    const note = cleanMeta(err?.message || 'Lead access could not be read.') || 'Lead access could not be read.'
    leadAccess = { leads_retrieval: { checked: false, note }, lead_access_manager: { checked: false, note } }
  }

  try {
    const page = await readLeads({ formId: id.id, leadToken, userToken, filtering: range.filtering, limit: capped.n, fetchImpl })
    const merged = await mergeGhlIntoFormLeads({
      body: {
        form_id: id.id,
        leads: page.leads,
        count: page.count,
        more: page.more,
        lead_access: leadAccess,
        note: 'Read only. These are the people who submitted this form. Nothing was stored.',
      },
      formId: id.id,
      since,
      until,
      limit: capped.n,
      channel: channelPick.channel,
      includeWebsite,
      access: ghlAccess,
      fetchImpl,
    })
    if (merged.error) return { status: 400, body: { error: merged.error } }
    return { status: 200, body: merged }
  } catch (err) {
    return { status: accessStatus(err), body: { error: refusalText(err), lead_access: leadAccess } }
  }
}

/** Page token first. If Meta refuses that one for access, try the system user token once. */
async function readLeads({ formId, leadToken, userToken, filtering, limit, fetchImpl }) {
  try {
    return await listLeads({ formId, token: leadToken, filtering, limit, fetchImpl })
  } catch (err) {
    if (!userToken || userToken === leadToken || !accessDenied(err)) throw err
    return await listLeads({ formId, token: userToken, filtering, limit, fetchImpl })
  }
}

const accessStatus = (err) => (accessDenied(err) ? 403 : 502)
