// The Bot door: a client's Meta instant forms, their intake answers, and
// making a new instant form.
//
// 2026-12-04: bots need to build the lead form that matches what is being
// set up in a client's GoHighLevel. The first one is for a new client,
// modeled on another client's form that converts best.
//
// THREE CALLS, all behind the same key as everything else:
//
//   lead_forms { client_id }     the instant forms on their Facebook Page.
//                                Read only.
//   form_leads { client_id, form_id, since?, until?, limit?, channel?, include_website? }
//                                the people who submitted one form. Read only.
//                                The form has to be on this client's Page or
//                                ad account. Answers are personal and are not
//                                written to the log. Any open key, same as
//                                lead_forms. When the client has a HighLevel
//                                location token, submissions HighLevel holds
//                                are merged in. The token is never returned.
//   intake     { client_id }     what they answered on the onboarding form.
//                                Read only. Their revenue figures and the
//                                team's call notes are held back, and the
//                                account step (legal name, EIN) is a
//                                different table and is not here.
//   make_lead_form               a NEW form on their Page. A full spec, or
//                                copy_from another client's form with edits.
//                                dry_run checks it and makes nothing, and
//                                works with the tick off. A real create
//                                needs the "Make lead forms" tick.
//
// THE DOOR STILL NEVER TALKS TO META. Listing and creating go to lead-forms,
// the function the CRM's own form builder uses, which holds the token and
// the Page token. This file only decides whether the call is allowed and
// builds the form body, so a dry run and a real create send the same thing.
//
// IT ONLY CREATES. There is no field for a form id to change, and nothing
// here archives. Meta cannot delete a form. Putting one back, on the Team
// page, archives the form this call just made (lead-forms archive). A form
// that was already on the Page is never that id.
//
// Plain JavaScript with what it needs handed in, bundled into model.js
// (`npm run bot-model`) and run in Node by scripts/check-bot-door.mjs.

import { limitOf, timeFilters, formIdOf, channelOf, includeWebsiteOf } from '../lead-forms/formLeadQuery.js'
import { handsLimits, handsPowers, mayAct, spendsAChange } from './handsActions.js'
import { isDryRun } from '../_shared/dryRun.js'

/** The address lead-forms posts a new form to. Kept in step with GRAPH there. */
export const GRAPH = 'https://graph.facebook.com/v21.0'

/** How many questions one form may carry. Meta's own ceiling for an instant form. */
export const MAX_QUESTIONS = 15

const STANDARD = new Set(['FULL_NAME', 'FIRST_NAME', 'LAST_NAME', 'EMAIL', 'PHONE', 'STREET_ADDRESS', 'CITY', 'STATE', 'ZIP', 'POST_CODE', 'COUNTRY', 'COMPANY_NAME', 'JOB_TITLE'])
const SPEC_KEYS = ['name', 'questions', 'privacy_policy_url', 'privacy_policy_link_text', 'locale', 'headline', 'intro', 'thank_you', 'follow_up_url', 'higher_intent']

const clip = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n)
const UUID = /^[0-9a-f-]{36}$/i
const FORM_ID = /^\d{5,30}$/
const HTTP = /^https?:\/\/\S+$/i
const LOCALE = /^[A-Z]{2}_[A-Z]{2}$/

/** A key Meta can store, and that a GoHighLevel mapping can use. */
export function slug(text, max = 60) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, max)
}

/** WC_ on the front, the way the CRM names every form it makes. */
export function wcName(name) {
  const clean = String(name ?? '').trim()
  if (!clean) return clean
  return clean.toUpperCase().startsWith('WC_') ? clean : `WC_${clean}`
}

const NOT_TICKED = 'This key may not make lead forms. An admin ticks "Make lead forms" for it on the Team page, under its limits. A dry_run still works. Until then, describe the form in a note.'

function optionOf(o) {
  if (typeof o === 'string') return { value: o.trim() }
  if (o && typeof o === 'object') return { key: o.key, value: String(o.value ?? o.label ?? '').trim() }
  return { value: '' }
}

/**
 * The questions array Meta is sent, from what the Bot asked for.
 * Standard fields go as { type }. A custom question with two or more
 * options goes as multiple choice. Returns { questions } or { error }.
 */
export function buildQuestions(raw) {
  const list = Array.isArray(raw) ? raw : []
  if (!list.length) return { error: 'questions is needed: at least one. Full name, phone, email and ZIP are { "type": "FULL_NAME" } and the same for PHONE, EMAIL and ZIP. Anything else is { "type": "CUSTOM", "label": "...", "options": ["...", "..."] }.' }
  if (list.length > MAX_QUESTIONS) return { error: `A form can ask ${MAX_QUESTIONS} questions at most.` }
  const built = []
  const seenType = new Set()
  const seenKey = new Set()
  for (const q of list) {
    const type = String(q?.type || '').toUpperCase()
    if (STANDARD.has(type)) {
      if (seenType.has(type)) return { error: `${type} is on the form twice. Meta fills each of those in once.` }
      seenType.add(type)
      built.push({ type })
      continue
    }
    if (type !== 'CUSTOM' || !String(q?.label || '').trim()) return { error: 'Each question is a standard type (FULL_NAME, PHONE, EMAIL, ZIP, ...) or CUSTOM with a label.' }
    const label = clip(q.label, 100)
    let key = slug(q.key || label) || 'question'
    let n = 2
    while (seenKey.has(key)) key = `${slug(q.key || label, 50) || 'question'}_${n++}`
    seenKey.add(key)
    const question = { type: 'CUSTOM', label, key }
    const options = (Array.isArray(q.options) ? q.options : []).map(optionOf).filter((o) => o.value)
    if (options.length >= 2) {
      const seen = new Set()
      question.options = options.map((o, i) => {
        let ok = slug(o.key || o.value, 40) || `option_${i + 1}`
        while (seen.has(ok)) ok = `${ok}_${i + 1}`
        seen.add(ok)
        return { key: ok, value: clip(o.value, 80) }
      })
    }
    built.push(question)
  }
  return { questions: built }
}

/** The intro card, or null when nothing was typed. Same shape the CRM sends. */
export function buildContextCard(intro, fallbackTitle) {
  if (!intro || typeof intro !== 'object') return null
  const title = clip(intro.title, 60)
  const content = (Array.isArray(intro.content) ? intro.content : intro.content ? [intro.content] : [])
    .map((s) => clip(s, 80))
    .filter(Boolean)
    .slice(0, 5)
  if (!title && content.length === 0) return null
  return {
    title: title || clip(fallbackTitle, 60) || 'Hello',
    style: content.length > 1 ? 'LIST_STYLE' : 'PARAGRAPH_STYLE',
    content: content.length ? content : [title],
    button_text: clip(intro.button_text, 30) || 'Continue',
  }
}

/**
 * The thank-you page. A website button only when there is a website,
 * because Meta rejects the page when the button has no text, and a button
 * that only leads to the privacy policy is the wrong end to a quote.
 */
export function buildThankYou(thankYou, site) {
  if (!thankYou || typeof thankYou !== 'object') return null
  const title = clip(thankYou.title, 60)
  const body = clip(thankYou.body, 300)
  if (!title && !body) return null
  const website = String(thankYou.website_url || '').trim()
  const page = { title: title || 'Thanks, we got it', body: body || 'We will be in touch shortly.' }
  if (website && HTTP.test(website)) {
    page.button_type = 'VIEW_WEBSITE'
    page.button_text = clip(thankYou.button_text, 60) || 'Visit our website'
    page.website_url = website
  } else if (site && HTTP.test(site) && thankYou.button_text) {
    page.button_type = 'VIEW_WEBSITE'
    page.button_text = clip(thankYou.button_text, 60)
    page.website_url = site
  } else {
    page.button_type = 'NONE'
  }
  return page
}

/**
 * The exact fields a create posts, access token aside. Strings, because
 * that is what the form body carries. { error } when it is not a form yet.
 */
export function buildPayload({ spec, client }) {
  const s = spec || {}
  const built = buildQuestions(s.questions)
  if (built.error) return { error: built.error }
  const privacyUrl = String(s.privacy_policy_url || client?.privacy_policy_url || '').trim()
  if (!HTTP.test(privacyUrl)) {
    return { error: `Meta requires a privacy policy URL on every instant form. Put privacy_policy_url on the form, or add one to ${client?.name || 'the client'}'s Meta card.` }
  }
  const linkText = clip(s.privacy_policy_link_text, 70) || 'Privacy Policy'
  const site = String(s.follow_up_url || s.thank_you?.website_url || client?.website_url || '').trim()
  const follow = HTTP.test(site) ? site : privacyUrl
  const locale = String(s.locale || 'EN_US').trim().toUpperCase()
  if (!LOCALE.test(locale)) return { error: 'locale looks like EN_US. Leave it off to use EN_US.' }
  const name = wcName(clip(s.name, 180) || `${client?.name || 'Lead'} lead form`)
  if (!name) return { error: 'name is needed.' }
  const pageId = String(client?.meta_page_id || '').trim()
  if (!pageId) return { error: `${client?.name || 'This client'} has no Facebook Page ID set. Instant forms live on the Page, so there is nowhere to put one yet.` }

  const body = {
    name,
    questions: JSON.stringify(built.questions),
    privacy_policy: JSON.stringify({ url: privacyUrl, link_text: linkText }),
    follow_up_action_url: follow,
    locale,
    is_optimized_for_quality: s.higher_intent === false ? 'false' : 'true',
    block_display_for_non_targeted_viewer: 'false',
  }
  const headline = clip(s.headline, 60)
  if (headline) body.question_page_custom_headline = headline
  const card = buildContextCard(s.intro, headline || client?.name)
  if (card) body.context_card = JSON.stringify(card)
  const thanks = buildThankYou(s.thank_you, HTTP.test(site) ? site : '')
  if (thanks) body.thank_you_page = JSON.stringify(thanks)

  const would_send = {
    method: 'POST',
    path: `${GRAPH}/${pageId}/leadgen_forms`,
    body,
    note: 'The access token is added by the CRM when this is sent. It is not in this body.',
  }
  return { would_send, questions: built.questions }
}

/** One form, as lead_forms hands it to a Bot. */
export function formForBot(form) {
  const f = form || {}
  const questions = (Array.isArray(f.questions) ? f.questions : []).map((q) => {
    const options = (Array.isArray(q?.options) ? q.options : [])
      .map((o) => (typeof o === 'string' ? { value: o } : { key: o?.key ? String(o.key) : null, value: String(o?.value ?? '') }))
      .filter((o) => o.value)
    return {
      type: String(q?.type || '').toUpperCase(),
      key: q?.key ? String(q.key) : null,
      label: q?.label ? String(q.label) : null,
      options,
    }
  })
  const card = f.context_card && typeof f.context_card === 'object' ? f.context_card : null
  return {
    id: String(f.id || ''),
    name: String(f.name || ''),
    status: String(f.status || ''),
    locale: f.locale ? String(f.locale) : null,
    created_time: f.created_time || null,
    leads: Number(f.leads_count) || 0,
    questions,
    privacy_policy: { url: String(f.privacy_policy_url || '') },
    headline: String(f.question_page_custom_headline || ''),
    intro: card
      ? {
          title: String(card.title || ''),
          style: String(card.style || ''),
          content: Array.isArray(card.content) ? card.content.map((s) => String(s)) : card.content ? [String(card.content)] : [],
          button_text: String(card.button_text || ''),
        }
      : null,
    thank_you: f.thank_you_page && typeof f.thank_you_page === 'object' ? f.thank_you_page : null,
    follow_up_url: String(f.follow_up_action_url || ''),
    higher_intent: f.is_optimized_for_quality === true || f.is_optimized_for_quality === 'true',
  }
}

/** A form read off Meta, as the spec a new form is built from. */
export function specFromForm(form) {
  const f = formForBot(form)
  const questions = (Array.isArray(form?.questions) ? form.questions : []).map((q) => {
    const type = String(q?.type || '').toUpperCase()
    if (type !== 'CUSTOM') return { type }
    const options = (Array.isArray(q.options) ? q.options : []).map(optionOf).filter((o) => o.value)
    return { type: 'CUSTOM', key: q.key, label: q.label, ...(options.length ? { options } : {}) }
  })
  return {
    name: f.name,
    questions,
    privacy_policy_url: f.privacy_policy.url,
    privacy_policy_link_text: 'Privacy Policy',
    locale: f.locale || 'EN_US',
    headline: f.headline,
    intro: f.intro ? { title: f.intro.title, content: f.intro.content, button_text: f.intro.button_text } : null,
    thank_you: f.thank_you,
    follow_up_url: f.follow_up_url,
    higher_intent: f.higher_intent,
  }
}

/** edits over a copied spec. A key that is present replaces that part, including clearing it. */
export function applyEdits(spec, edits) {
  const next = { ...spec }
  if (!edits || typeof edits !== 'object' || Array.isArray(edits)) return next
  for (const key of SPEC_KEYS) if (Object.prototype.hasOwnProperty.call(edits, key)) next[key] = edits[key]
  return next
}

// What a Bot is not handed. The row's own ids, and four things on the row
// that are not for building a form and are nobody else's business: what the
// business takes in a month, where that stood when they started, and the
// team's own notes from the sales call. A Bot runs on somebody else's
// servers, so what it is handed leaves the CRM. These stay.
const SKIP_ANSWER = new Set(['id', 'client_id', 'current_monthly_revenue', 'revenue_at_start', 'revenue_at_start_on', 'call_notes'])

/** The intake row as a Bot is handed it: the blanks and the held-back fields left out. */
export function answersOf(row) {
  const answers = {}
  for (const [key, value] of Object.entries(row || {})) {
    if (SKIP_ANSWER.has(key)) continue
    if (value === null || value === undefined || value === '') continue
    answers[key] = value
  }
  return answers
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

async function changesUsed(supabase, bot, now) {
  const dayAgo = new Date(now.getTime() - 86400000).toISOString()
  const { data, error } = await supabase.from('bot_actions').select('kind, status').eq('bot', bot).gte('created_at', dayAgo)
  if (error) throw new Error(error.message)
  return (data || []).filter(spendsAChange).length
}

/**
 * lead_forms and make_lead_form. intake lives in intakeActions.js.
 * ask(fn, body) calls one of the CRM's functions. post(text) tells the channel.
 */
export async function leadFormActions({ supabase, action, body, bot, key, client, ask, post, now = new Date() }) {
  const who = { id: client.id, name: client.name, paused: Boolean(client.paused_at) }

  if (action === 'lead_forms') {
    if (!client.meta_page_id) return { status: 400, body: { error: `${client.name} has no Facebook Page ID set. Instant forms live on the Page, so there is nowhere to read one yet.` } }
    const read = await ask('lead-forms', { action: 'list', client_id: client.id })
    if (!read.ok) return { status: /no Facebook Page|was not found/i.test(read.error) ? 400 : 502, body: { error: clip(read.error, 400) } }
    const forms = (read.data?.forms || []).map(formForBot)
    return {
      status: 200,
      body: {
        client: { ...who, page_id: String(client.meta_page_id) },
        forms,
        page_access: read.data?.page_access ?? null,
        lead_terms_accepted: read.data?.lead_terms_accepted ?? null,
        note: 'Read only. Nothing was changed. Archived forms are listed too, with status ARCHIVED.',
      },
    }
  }

  if (action === 'form_leads') {
    const id = formIdOf(body.form_id)
    if (id.error) return { status: 400, body: { error: id.error } }
    const capped = limitOf(body.limit)
    if (capped.error) return { status: 400, body: { error: capped.error } }
    const range = timeFilters(body.since, body.until)
    if (range.error) return { status: 400, body: { error: range.error } }
    const channelPick = channelOf(body.channel)
    if (channelPick.error) return { status: 400, body: { error: channelPick.error } }
    const websitePick = includeWebsiteOf(body.include_website, channelPick.channel)
    if (websitePick.error) return { status: 400, body: { error: websitePick.error } }
    if (!client.meta_page_id && !client.meta_ad_account_id) {
      return { status: 400, body: { error: `${client.name} has no Facebook Page and no Meta ad account, so there is no form to read.` } }
    }
    const read = await ask('lead-forms', {
      action: 'leads',
      client_id: client.id,
      form_id: id.id,
      limit: capped.n,
      ...(body.since != null && body.since !== '' ? { since: body.since } : {}),
      ...(body.until != null && body.until !== '' ? { until: body.until } : {}),
      ...(channelPick.channel ? { channel: channelPick.channel } : {}),
      ...(body.include_website != null && body.include_website !== '' ? { include_website: websitePick.include } : {}),
    })
    if (!read.ok) {
      const message = clip(read.error, 800)
      const status = /not on .+ Page or ad account|form_id is needed|limit is a whole number|since is after until|since is not a date|until is not a date|no Facebook Page and no Meta ad account/.test(message) ? 400 : /leads_retrieval|Lead Access|Grant the token/.test(message) ? 403 : 502
      const access = read.data?.lead_access
      return { status, body: { error: message, ...(access ? { lead_access: access } : {}) } }
    }
    const data = read.data || {}
    return {
      status: 200,
      body: {
        client: { ...who, page_id: client.meta_page_id ? String(client.meta_page_id) : null },
        form_id: String(data.form_id || id.id),
        leads: Array.isArray(data.leads) ? data.leads : [],
        count: Number(data.count) || 0,
        more: Boolean(data.more),
        limit: capped.n,
        ...(body.since != null && body.since !== '' ? { since: String(body.since) } : {}),
        ...(body.until != null && body.until !== '' ? { until: String(body.until) } : {}),
        lead_access: data.lead_access ?? { leads_retrieval: { checked: false, note: 'Lead access was not in the answer.' }, lead_access_manager: { checked: false, note: 'Lead access was not in the answer.' } },
        ...(data.counts ? { counts: data.counts } : {}),
        ...(data.ghl_merge ? { ghl_merge: data.ghl_merge } : {}),
        note: 'Read only. Nothing was stored, and this does not count toward the day’s limit. The answers are personal and are not written to the log.',
      },
    }
  }

  // make_lead_form
  const why = String(body.why ?? '').trim()
  if (!why) return { status: 400, body: { error: 'why is needed: the reason for this form, up to 500 characters.' } }
  if (why.length > 500) return { status: 400, body: { error: 'why has to be 500 characters or less.' } }
  if (client.paused_at) return { status: 400, body: { error: `${client.name} is paused, so no new form is made. A paused client is left alone.` } }
  if (!client.meta_page_id) return { status: 400, body: { error: `${client.name} has no Facebook Page ID set. Instant forms live on the Page, so there is nowhere to put one yet.` } }

  const copying = body.copy_from != null
  const stray = SPEC_KEYS.filter((k) => Object.prototype.hasOwnProperty.call(body, k))
  if (copying && stray.length) return { status: 400, body: { error: `Send a full spec, or copy_from with edits, not both. These belong inside edits: ${stray.join(', ')}.` } }
  if (!copying && body.edits != null) return { status: 400, body: { error: 'edits goes with copy_from. For a new form, put the fields at the top.' } }

  let spec
  let copied = null
  if (copying) {
    const from = body.copy_from || {}
    const sourceId = String(from.client_id || '')
    const formId = String(from.form_id || '').trim()
    if (!UUID.test(sourceId)) return { status: 400, body: { error: 'copy_from.client_id is needed: the client whose Page the form is on now.' } }
    if (!FORM_ID.test(formId)) return { status: 400, body: { error: 'copy_from.form_id is needed: a form id from lead_forms.' } }
    const { data: source, error } = await supabase.from('clients').select('id, name, archived').eq('id', sourceId).maybeSingle()
    if (error) throw new Error(error.message)
    if (!source || source.archived) return { status: 400, body: { error: 'copy_from.client_id is not an active client.' } }
    const read = await ask('lead-forms', { action: 'list', client_id: sourceId })
    if (!read.ok) return { status: 502, body: { error: `The CRM could not read ${source.name}'s forms: ${clip(read.error, 300)}` } }
    const found = (read.data?.forms || []).find((f) => String(f.id) === formId)
    if (!found) return { status: 400, body: { error: `form_id ${formId} is not a form on ${source.name}'s Page. Use an id from lead_forms. Nothing was changed.` } }
    spec = applyEdits(specFromForm(found), body.edits)
    copied = { client_id: sourceId, client_name: source.name, form_id: formId, form_name: String(found.name || '') }
  } else {
    spec = {}
    for (const k of SPEC_KEYS) if (Object.prototype.hasOwnProperty.call(body, k)) spec[k] = body[k]
  }

  const built = buildPayload({ spec, client })
  if (built.error) return { status: 400, body: { error: built.error } }

  const powers = handsPowers(key)
  const limits = handsLimits(key)
  const dryRun = isDryRun(body.dry_run)
  let used = null
  if (mayAct(key)) used = await changesUsed(supabase, bot, now)
  const left = used === null ? null : Math.max(0, limits.max_per_day - used)

  if (dryRun) {
    return {
      status: 200,
      body: {
        dry_run: true,
        would_send: built.would_send,
        questions: built.questions,
        ...(copied ? { copied_from: copied } : {}),
        you_may: { make_lead_forms: powers.lead_forms },
        changes_left_today: left,
        note: powers.lead_forms ? 'Checked, and nothing was created. Send the same body with dry_run left off to create it.' : 'Checked, and nothing was created. An admin has to tick "Make lead forms" before a real create is allowed.',
      },
    }
  }

  if (!powers.lead_forms) return { status: 403, body: { error: NOT_TICKED, you_may: { make_lead_forms: false } } }
  if (used >= limits.max_per_day) {
    return { status: 400, body: { error: `You have made ${plural(limits.max_per_day, 'change')} in the last day, which is your limit. Nothing was created.`, changes_left_today: 0 } }
  }

  const sent = await ask('lead-forms', { action: 'create_prepared', client_id: client.id, prepared: built.would_send.body })
  const got = sent.ok ? sent.data : null
  const formId = got?.form_id ? String(got.form_id) : null
  const name = String((got && got.name) || built.would_send.body.name)
  const summary = `Created the instant form "${name}" on ${client.name}'s Facebook Page`
  const record = {
    client_id: client.id,
    bot,
    kind: 'lead_form',
    level: 'form',
    platform: 'meta',
    object_id: formId,
    object_name: clip(name, 200),
    before: copied ? { copied_from: copied.form_id, copied_from_name: clip(copied.form_name, 200), copied_from_client: copied.client_id } : {},
    after: { form_id: formId, name, page_id: String(client.meta_page_id), created: true },
    summary,
    why: clip(why, 500),
    status: sent.ok ? 'done' : 'failed',
    result: sent.ok ? null : clip(sent.error, 500),
  }
  const { error } = await supabase.from('bot_actions').insert(record)
  if (error) throw new Error(error.message)

  if (!sent.ok) return { status: 502, body: { error: `Meta said no: ${clip(sent.error, 300)}`, changes_left_today: left } }

  try {
    await post(`:robot_face: *${bot}* made a new instant form for *${String(client.name).replace(/[<>&]/g, '')}* on its own.`)
  } catch {
    // it is made and written down either way
  }
  return {
    status: 200,
    body: {
      done: true,
      form: { id: formId, name, page_id: String(client.meta_page_id) },
      ...(copied ? { copied_from: copied } : {}),
      changes_left_today: Math.max(0, limits.max_per_day - used - 1),
      note: 'It is a new form on the Page, and it is written down in the CRM. Putting it back archives this form. Meta does not delete a form, and no form that was already there was changed.',
    },
  }
}
