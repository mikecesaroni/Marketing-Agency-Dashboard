// Change only the lead form on a Meta ad creative, and leave the rest.
//
// Meta does not let you edit a creative after it is created. The caller
// reads the creative, builds the body this returns, posts it as a new
// creative, and points the existing ad at that creative (or creates a new
// ad from it). Images, video, texts, headlines and the CTA type stay.
//
// The copy itself is replayCreative from adDescription.js, the same copy
// update_ad_description uses.

import { keptOf, keepTextOptions, replayCreative } from './adDescription.js'
import { leadFormFromCreative } from './adLeadForm.js'
import { creativeDestination, creativeSummary, planCreativeToLeadForm, planCreativeToWebsite, settleCopiedCta } from './adCopyDestination.js'
import { applyCallNowPhone, callNowFromCreative } from './callNowPhone.js'

function finishWebsiteCallNow(plan, options, httpsLink) {
  if (!plan || plan.error || !plan.creative) return plan
  const type = String(plan.summary?.cta_type || leadFormFromCreative(plan.creative).cta_type || '').toUpperCase()
  if (plan.destination === 'instant_form' || type !== 'CALL_NOW') return plan
  if (options.call_tel) applyCallNowPhone(plan.creative, options.call_tel)
  const summary = plan.summary || creativeSummary(plan.creative)
  if (httpsLink && /^https:\/\//i.test(httpsLink)) summary.link = httpsLink
  return { ...plan, summary, call_to_action: callNowFromCreative(plan.creative) }
}

const FORM_ID = /^\d{5,30}$/

const textOf = (value) => String(value ?? '').trim()

function isCarousel(story, feed) {
  if (Array.isArray(story?.link_data?.child_attachments) && story.link_data.child_attachments.length) return true
  if (Array.isArray(feed?.carousels) && feed.carousels.length) return true
  const formats = Array.isArray(feed?.ad_formats) ? feed.ad_formats : []
  return formats.some((format) => String(format).toUpperCase().includes('CAROUSEL'))
}

export function copyProblem(creative, what) {
  if (!creative || typeof creative !== 'object') return 'This ad has no creative to copy. Nothing was changed.'
  if (creative.source_instagram_media_id) {
    return `This ad uses an Instagram post. Its ${what} cannot be changed from here. Nothing was changed.`
  }
  if (creative.product_set_id) {
    return `This ad is a catalog ad. Its ${what} cannot be changed from here. Nothing was changed.`
  }
  const story = creative.object_story_spec
  const feed = creative.asset_feed_spec
  if (isCarousel(story, feed)) {
    return `This ad is a carousel. ${what} is changed on a single image or video ad. Nothing was changed.`
  }
  if (!story && !feed) {
    if (creative.object_story_id) {
      return `This ad uses an existing post. Its ${what} cannot be changed without replacing that post. Nothing was changed.`
    }
    return 'This ad has no creative spec to copy. Nothing was changed.'
  }
  return ''
}

function setCtaForm(cta, formId) {
  if (!cta || typeof cta !== 'object') return false
  if (!cta.value || typeof cta.value !== 'object') cta.value = {}
  cta.value.lead_gen_form_id = formId
  return true
}

/** Every lead_gen_form_id on the replayed creative, replaced with formId. */
function applyLeadForm(payload, formId) {
  let changed = 0
  const story = payload.object_story_spec
  if (story?.link_data?.call_to_action && textOf(story.link_data.call_to_action.value?.lead_gen_form_id)) {
    if (setCtaForm(story.link_data.call_to_action, formId)) changed += 1
  }
  if (story?.video_data?.call_to_action && textOf(story.video_data.call_to_action.value?.lead_gen_form_id)) {
    if (setCtaForm(story.video_data.call_to_action, formId)) changed += 1
  }
  if (story?.template_data?.call_to_action && textOf(story.template_data.call_to_action.value?.lead_gen_form_id)) {
    if (setCtaForm(story.template_data.call_to_action, formId)) changed += 1
  }
  for (const child of story?.link_data?.child_attachments || []) {
    if (child?.call_to_action && textOf(child.call_to_action.value?.lead_gen_form_id)) {
      if (setCtaForm(child.call_to_action, formId)) changed += 1
    }
  }
  for (const child of story?.template_data?.child_attachments || []) {
    if (child?.call_to_action && textOf(child.call_to_action.value?.lead_gen_form_id)) {
      if (setCtaForm(child.call_to_action, formId)) changed += 1
    }
  }
  for (const row of payload.asset_feed_spec?.call_to_actions || []) {
    if (row && textOf(row.value?.lead_gen_form_id)) {
      if (setCtaForm(row, formId)) changed += 1
    }
  }
  if (payload.call_to_action && textOf(payload.call_to_action.value?.lead_gen_form_id)) {
    if (setCtaForm(payload.call_to_action, formId)) changed += 1
  }
  return changed
}

export function leadFormIdOf(value) {
  const id = textOf(value)
  return FORM_ID.test(id) ? id : ''
}

export function pageIdOf(creative) {
  return textOf(creative?.object_story_spec?.page_id)
}

/**
 * The new creative body with only the lead form id changed, or unchanged
 * when every current form is already this id. error when this creative
 * cannot take a form swap. The creative argument is not modified.
 */
export function planAdLeadForm(creative, leadFormId) {
  const formId = leadFormIdOf(leadFormId)
  if (!formId) return { error: 'lead_form_id has to be the form’s id from lead_forms.' }
  const problem = copyProblem(creative, 'lead form')
  if (problem) return { error: problem }
  const parsed = leadFormFromCreative(creative)
  if (!parsed.lead_form_id) {
    return { error: 'This ad’s button is not a lead form. Nothing was changed.' }
  }
  const before = keptOf(creative).lead_form_ids
  const keptBefore = keptOf(creative)
  if (before.length > 0 && before.every((id) => id === formId)) {
    return {
      unchanged: true,
      lead_form_id_before: parsed.lead_form_id,
      lead_form_id_after: formId,
      lead_form_ids_before: before,
      lead_form_ids_after: before,
      kept: keptBefore,
      page_id: pageIdOf(creative) || null,
    }
  }
  const payload = replayCreative(creative)
  keepTextOptions(creative, payload)
  if (!applyLeadForm(payload, formId)) {
    return { error: 'This ad has no lead form field the CRM can set. Nothing was changed.' }
  }
  keepTextOptions(creative, payload)
  const after = keptOf(payload)
  return {
    unchanged: false,
    lead_form_id_before: parsed.lead_form_id,
    lead_form_id_after: formId,
    lead_form_ids_before: before,
    lead_form_ids_after: after.lead_form_ids,
    creative: payload,
    kept: after,
    page_id: pageIdOf(creative) || pageIdOf(payload) || null,
  }
}

/**
 * A rebuilt creative for a new ad. When leadFormId is given, only that id
 * changes. Otherwise the copy is the original, field for field.
 *
 * options.link switches a lead-form ad to a website. options.lead_form_id
 * on a website ad rebuilds it as a lead ad. Same destination stays as the
 * copy above.
 */
export function planCopiedCreative(creative, leadFormId, options = {}) {
  const problem = copyProblem(creative, 'creative')
  if (problem) return { error: problem }
  const formAsked = leadFormId != null && String(leadFormId).trim() ? String(leadFormId).trim() : ''
  const linkAsked = textOf(options.link)
  const destination = creativeDestination(creative)
  if (formAsked && linkAsked) {
    return { error: 'Pass lead_form_id or link, not both. Nothing was changed.' }
  }
  if (linkAsked && destination === 'instant_form') {
    const switched = planCreativeToWebsite(creative, linkAsked, options.cta_type)
    if (switched.error) return switched
    return finishWebsiteCallNow({ unchanged: false, ...switched }, options, linkAsked)
  }
  if (formAsked && destination !== 'instant_form') {
    const switched = planCreativeToLeadForm(creative, formAsked, options.placeholder_link, options.cta_type)
    if (switched.error) return switched
    return { unchanged: false, ...switched }
  }
  if (formAsked) {
    const swapped = planAdLeadForm(creative, formAsked)
    if (swapped.error) return swapped
    const payload = swapped.creative || replayCreative(creative)
    keepTextOptions(creative, payload)
    const settled = settleCopiedCta(payload, 'instant_form', options.cta_type)
    if (settled.error) return settled
    return { ...swapped, unchanged: false, creative: payload, kept: keptOf(payload), destination: 'instant_form', summary: creativeSummary(payload) }
  }
  const payload = replayCreative(creative)
  keepTextOptions(creative, payload)
  const parsed = leadFormFromCreative(creative)
  const dest = parsed.destination === 'instant_form' ? 'instant_form' : 'website'
  const settled = settleCopiedCta(payload, dest, options.cta_type)
  if (settled.error) return settled
  keepTextOptions(creative, payload)
  const after = leadFormFromCreative(payload)
  return finishWebsiteCallNow({
    unchanged: false,
    lead_form_id_before: parsed.lead_form_id,
    lead_form_id_after: after.lead_form_id,
    creative: payload,
    kept: keptOf(payload),
    page_id: pageIdOf(creative) || null,
    destination: after.destination,
    summary: creativeSummary(payload),
  }, options, parsed.link)
}
