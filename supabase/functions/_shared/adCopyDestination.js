// Rebuild a copied ad creative for a lead form or a website, and judge
// whether a target ad set can take that destination.
//
// Meta does not edit a creative. The copy path already rebuilds one with
// replayCreative (thumbnail pairs stripped). This file changes the button,
// the form id and the link. Media and copy stay.

import { keptOf, keepTextOptions, replayCreative, shownDescriptions } from './adDescription.js'
import { leadFormFromCreative } from './adLeadForm.js'

const textOf = (value) => String(value ?? '').trim()

// Buttons publish already accepts. BOOK_TRAVEL is Meta's enum for the
// travel-era "Book Now" button; it is never a fallback.
export const WEBSITE_CTAS = new Set([
  'BOOK_TRAVEL',
  'BOOK_NOW',
  'CALL_NOW',
  'CONTACT_US',
  'DOWNLOAD',
  'GET_OFFER',
  'GET_QUOTE',
  'LEARN_MORE',
  'MESSAGE_PAGE',
  'NO_BUTTON',
  'SHOP_NOW',
  'SIGN_UP',
  'SUBSCRIBE',
])

// Buttons Meta accepts on a lead-form creative. BOOK_NOW is the current
// name; BOOK_TRAVEL stays only when that was the source button.
export const LEAD_FORM_CTAS = new Set([
  'APPLY_NOW',
  'BOOK_NOW',
  'BOOK_TRAVEL',
  'CONTACT_US',
  'DOWNLOAD',
  'GET_OFFER',
  'GET_QUOTE',
  'LEARN_MORE',
  'SIGN_UP',
  'SUBSCRIBE',
])

const WEBSITE_GOALS = new Set([
  'OFFSITE_CONVERSIONS',
  'LINK_CLICKS',
  'LANDING_PAGE_VIEWS',
  'LANDING_PAGE_VIEW',
  'VALUE',
  'CONVERSATIONS',
])

export function leadCtaType(current) {
  const type = textOf(current).toUpperCase()
  if (LEAD_FORM_CTAS.has(type)) return type
  return 'GET_QUOTE'
}

export function websiteCtaType(asked, current) {
  const named = textOf(asked).toUpperCase()
  if (named) return named
  const type = textOf(current).toUpperCase()
  if (WEBSITE_CTAS.has(type)) return type
  return 'LEARN_MORE'
}

export function judgeCtaType(destination, asked) {
  const type = textOf(asked).toUpperCase()
  if (!type) return { error: 'cta_type is needed.' }
  const lead = destination === 'instant_form'
  const allowed = lead ? LEAD_FORM_CTAS : WEBSITE_CTAS
  if (!allowed.has(type)) {
    return {
      error: lead
        ? `${type} is not a button a lead ad can use. Nothing was changed.`
        : `${type} is not a button a website ad can use. Nothing was changed.`,
    }
  }
  return { type }
}

function linkUrlsFor(feed, url) {
  const existing = Array.isArray(feed.link_urls) ? feed.link_urls : []
  if (existing.length > 1) {
    return existing.map((row, i) => {
      const next = row && typeof row === 'object' ? { ...row } : {}
      if (i === 0) next.website_url = url
      return next
    })
  }
  return [{ website_url: url }]
}

/** Write one CTA type onto every button the creative carries. */
export function applyCtaType(payload, type, destination, parsed = {}) {
  const formId = textOf(parsed.lead_form_id)
  const link = textOf(parsed.link)
  const value = destination === 'instant_form'
    ? { lead_gen_form_id: formId, ...(link ? { link } : {}) }
    : { link }
  if (payload.asset_feed_spec && typeof payload.asset_feed_spec === 'object') {
    payload.asset_feed_spec.call_to_action_types = [type]
  }
  eachCta(payload, (cta) => setCta(cta && typeof cta === 'object' ? cta : {}, type, destination === 'instant_form'
    ? { ...(cta?.value && typeof cta.value === 'object' ? cta.value : {}), ...value }
    : { link: textOf(cta?.value?.link) || link }))
  if (payload.asset_feed_spec?.call_to_actions) {
    payload.asset_feed_spec.call_to_actions = payload.asset_feed_spec.call_to_actions.map((row) => ({
      ...(row && typeof row === 'object' ? row : {}),
      type,
      value: destination === 'instant_form'
        ? { lead_gen_form_id: formId || textOf(row?.value?.lead_gen_form_id) }
        : { link: textOf(row?.value?.link) || link },
    }))
  }
}

/** Keep the source button when the destination allows it. Never invent BOOK_TRAVEL. */
export function settleCopiedCta(payload, destination, asked) {
  const parsed = leadFormFromCreative(payload)
  const dest = destination === 'instant_form' ? 'instant_form' : 'website'
  let type
  if (textOf(asked)) {
    const judged = judgeCtaType(dest, asked)
    if (judged.error) return judged
    type = judged.type
  } else if (dest === 'instant_form') {
    type = leadCtaType(parsed.cta_type)
  } else {
    type = websiteCtaType('', parsed.cta_type)
  }
  applyCtaType(payload, type, dest, parsed)
  return { type }
}

function facebookLink(url) {
  try {
    const host = new URL(url).hostname.toLowerCase()
    return host === 'facebook.com' || host.endsWith('.facebook.com') || host === 'fb.me' || host.endsWith('.fb.me')
  } catch {
    return false
  }
}

/** External https link Meta still wants on a lead creative. Publish uses the landing page. */
export function leadPlaceholderLink(creative, fallback) {
  const current = textOf(leadFormFromCreative(creative).link)
  if (current && /^https:\/\//i.test(current) && !facebookLink(current)) return current
  const extra = textOf(fallback)
  if (extra && /^https:\/\//i.test(extra) && !facebookLink(extra)) return extra
  if (current && /^https:\/\//i.test(current)) return current
  return extra || current || ''
}

function setCta(cta, type, value) {
  if (!cta || typeof cta !== 'object') return { type, value }
  cta.type = type
  cta.value = value
  return cta
}

function eachCta(payload, visit) {
  const story = payload.object_story_spec
  if (story?.link_data) {
    story.link_data.call_to_action = visit(story.link_data.call_to_action)
  }
  if (story?.video_data) {
    story.video_data.call_to_action = visit(story.video_data.call_to_action)
  }
  if (story?.template_data) {
    story.template_data.call_to_action = visit(story.template_data.call_to_action)
  }
  for (const child of story?.link_data?.child_attachments || []) {
    child.call_to_action = visit(child.call_to_action)
  }
  for (const child of story?.template_data?.child_attachments || []) {
    child.call_to_action = visit(child.call_to_action)
  }
  const feed = payload.asset_feed_spec
  if (feed && typeof feed === 'object') {
    const rows = Array.isArray(feed.call_to_actions) ? feed.call_to_actions : []
    if (rows.length) feed.call_to_actions = rows.map((row) => visit(row))
    else feed.call_to_actions = [visit(null)]
  }
  if (payload.call_to_action) payload.call_to_action = visit(payload.call_to_action)
}

function summaryOf(payload, destination) {
  const kept = keptOf(payload)
  const parsed = leadFormFromCreative(payload)
  return {
    destination,
    cta_type: parsed.cta_type,
    link: parsed.link,
    lead_form_id: parsed.lead_form_id,
    images: kept.images,
    videos: kept.videos,
    primary_texts: kept.primary_texts,
    headlines: kept.headlines,
    descriptions: shownDescriptions(payload),
  }
}

/**
 * Website (or other non-form) creative rebuilt as a lead ad.
 * Media and copy stay. The website destination is dropped; an external
 * https link stays on the creative when Meta requires one.
 */
export function planCreativeToLeadForm(creative, leadFormId, placeholderLink, ctaType) {
  const formId = textOf(leadFormId)
  if (!/^\d{5,30}$/.test(formId)) return { error: 'lead_form_id has to be the form’s id from lead_forms.' }
  const payload = replayCreative(creative)
  keepTextOptions(creative, payload)
  const parsed = leadFormFromCreative(creative)
  const asked = textOf(ctaType)
  if (asked) {
    const judged = judgeCtaType('instant_form', asked)
    if (judged.error) return judged
  }
  const type = asked ? asked.toUpperCase() : leadCtaType(parsed.cta_type)
  const link = leadPlaceholderLink(creative, placeholderLink)
  if (payload.object_story_spec?.link_data) {
    if (link) payload.object_story_spec.link_data.link = link
  }
  if (payload.asset_feed_spec && typeof payload.asset_feed_spec === 'object') {
    if (link) payload.asset_feed_spec.link_urls = linkUrlsFor(payload.asset_feed_spec, link)
    payload.asset_feed_spec.call_to_action_types = [type]
  }
  eachCta(payload, (cta) => setCta(cta && typeof cta === 'object' ? cta : {}, type, { lead_gen_form_id: formId }))
  keepTextOptions(creative, payload)
  return {
    creative: payload,
    kept: keptOf(payload),
    lead_form_id_before: parsed.lead_form_id,
    lead_form_id_after: formId,
    destination: 'instant_form',
    summary: summaryOf(payload, 'instant_form'),
    page_id: textOf(payload.object_story_spec?.page_id) || textOf(creative?.object_story_spec?.page_id) || null,
  }
}

/**
 * Lead-form creative rebuilt as a website ad.
 * Media and copy stay. lead_gen_form_id is removed. The https link is set
 * on the creative and on the button.
 */
export function planCreativeToWebsite(creative, link, ctaType) {
  const url = textOf(link)
  if (!/^https:\/\//i.test(url)) return { error: 'link has to be an https address, like https://example.com/your-page.' }
  const payload = replayCreative(creative)
  keepTextOptions(creative, payload)
  const parsed = leadFormFromCreative(creative)
  const asked = textOf(ctaType)
  if (asked) {
    const judged = judgeCtaType('website', asked)
    if (judged.error) return judged
  }
  const type = websiteCtaType(ctaType, parsed.cta_type)
  if (payload.object_story_spec?.link_data) payload.object_story_spec.link_data.link = url
  if (payload.object_story_spec?.video_data && !payload.object_story_spec.link_data) {
    // Video ads carry the link on the button. Nothing else to set.
  }
  if (payload.asset_feed_spec && typeof payload.asset_feed_spec === 'object') {
    payload.asset_feed_spec.link_urls = linkUrlsFor(payload.asset_feed_spec, url)
    payload.asset_feed_spec.call_to_action_types = [type]
    payload.asset_feed_spec.call_to_actions = [{ type, value: { link: url } }]
  }
  eachCta(payload, (cta) => setCta(cta && typeof cta === 'object' ? cta : {}, type, { link: url }))
  if (payload.asset_feed_spec?.call_to_actions) {
    payload.asset_feed_spec.call_to_actions = [{ type, value: { link: url } }]
  }
  keepTextOptions(creative, payload)
  return {
    creative: payload,
    kept: keptOf(payload),
    lead_form_id_before: parsed.lead_form_id,
    lead_form_id_after: null,
    destination: 'website',
    summary: summaryOf(payload, 'website'),
    page_id: textOf(payload.object_story_spec?.page_id) || textOf(creative?.object_story_spec?.page_id) || null,
  }
}

export function creativeDestination(creative) {
  return leadFormFromCreative(creative).destination
}

export function creativeSummary(creative) {
  const payload = creative?.object_story_spec || creative?.asset_feed_spec ? creative : replayCreative(creative || {})
  const parsed = leadFormFromCreative(payload)
  return summaryOf(payload, parsed.destination)
}

function adSetStatus(adset) {
  return textOf(adset?.effective_status || adset?.status).toUpperCase()
}

/**
 * Whether this ad set can take a lead-form ad or a website ad.
 * error is a plain refusal. The ad set argument is not modified.
 */
export function judgeAdSetForDestination(adset, destination, clientName) {
  if (!adset?.id) return { error: `That ad set is not in ${clientName}'s ad account. Nothing was created.` }
  const status = adSetStatus(adset)
  const configured = textOf(adset.status).toUpperCase()
  if (status === 'ARCHIVED' || status === 'DELETED' || configured === 'ARCHIVED' || configured === 'DELETED') {
    return { error: 'That ad set is archived or deleted. Nothing was created.' }
  }
  const goal = textOf(adset.optimization_goal).toUpperCase()
  const dest = textOf(adset.destination_type).toUpperCase()
  const leadSet = goal === 'LEAD_GENERATION' || dest === 'ON_AD'
  const websiteSet = dest === 'WEBSITE' || WEBSITE_GOALS.has(goal) || (!leadSet && (dest === 'UNDEFINED' || dest === ''))
  if (destination === 'instant_form') {
    if (!leadSet) {
      return { error: 'A lead form ad needs an ad set that opens the form on the ad (lead generation, destination ON_AD). That ad set does not. Nothing was created.' }
    }
    return { ok: true, kind: 'lead' }
  }
  if (destination === 'website') {
    if (leadSet || !websiteSet) {
      return { error: 'A website ad needs an ad set that sends people to a website (destination WEBSITE, or optimisation such as OFFSITE_CONVERSIONS or LINK_CLICKS). That ad set does not. Nothing was created.' }
    }
    return { ok: true, kind: 'website' }
  }
  return { ok: true, kind: leadSet ? 'lead' : 'website' }
}

export function targetAdSetSummary(adset) {
  if (!adset?.id) return null
  return {
    id: String(adset.id),
    name: textOf(adset.name) || null,
    status: textOf(adset.status) || null,
    effective_status: textOf(adset.effective_status) || null,
    optimization_goal: textOf(adset.optimization_goal) || null,
    destination_type: textOf(adset.destination_type) || null,
    pixel_id: textOf(adset.promoted_object?.pixel_id) || null,
  }
}
