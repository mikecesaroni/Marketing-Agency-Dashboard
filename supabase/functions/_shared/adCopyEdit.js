// Change the words or the button on a Meta ad creative, and leave the rest.
//
// Meta does not edit a creative. The caller reads it, posts the body this
// returns as a new creative, and points the same ad at that creative.
// Media, the lead form, the link, the Page and the status stay.
//
// Two creative shapes:
//   asset_feed_spec with bodies, titles or descriptions — replace the lists
//     that were sent. A list left off stays as it is.
//   object_story_spec link_data or video_data — one message, one headline,
//     one description. More than one item is refused. This rebuild does not
//     convert a single-text creative into an asset feed.

import { keptOf, keepTextOptions, replayCreative, shownDescriptions } from './adDescription.js'
import { leadFormFromCreative } from './adLeadForm.js'
import { applyCtaType, judgeCtaType } from './adCopyDestination.js'
import { copyProblem } from './adLeadFormSwap.js'

const textOf = (value) => String(value ?? '').trim()

// Meta's asset-feed caps. Title and description 255, body 1024.
export const COPY_LIMITS = {
  primary_texts: { label: 'primary text', maxItems: 3, maxLen: 1024 },
  headlines: { label: 'headline', maxItems: 3, maxLen: 255 },
  descriptions: { label: 'description', maxItems: 3, maxLen: 255 },
}

function textsOf(arr) {
  if (!Array.isArray(arr)) return []
  return arr.map((row) => textOf(typeof row === 'string' ? row : row?.text)).filter(Boolean)
}

function first(...vals) {
  const found = vals.map(textOf).find(Boolean)
  return found ? [found] : []
}

function feedCarriesCopy(feed) {
  if (!feed || typeof feed !== 'object') return false
  if (feed.optimization_type === 'PLACEMENT' || feed.optimization_type === 'DEGREES_OF_FREEDOM') return true
  if (Array.isArray(feed.asset_customization_rules) && feed.asset_customization_rules.length) return true
  if (Array.isArray(feed.bodies) && feed.bodies.length) return true
  if (Array.isArray(feed.titles) && feed.titles.length) return true
  if (Array.isArray(feed.descriptions) && feed.descriptions.length) return true
  return false
}

/** The words ad_copy would show for this creative. */
export function shownCopy(creative) {
  const feed = creative?.asset_feed_spec || {}
  const story = creative?.object_story_spec || {}
  const link = story.link_data || {}
  const video = story.video_data || {}
  const bodies = textsOf(feed.bodies)
  const titles = textsOf(feed.titles)
  return {
    primary_texts: bodies.length ? bodies : first(link.message, video.message),
    headlines: titles.length ? titles : first(link.name, video.title),
    descriptions: shownDescriptions(creative),
  }
}

function readList(raw, key) {
  if (raw == null) return { omitted: true, list: null }
  if (!Array.isArray(raw)) return { error: `${key} has to be a list of text.` }
  const part = COPY_LIMITS[key]
  const out = []
  for (const item of raw) {
    if (item != null && typeof item !== 'string' && typeof item !== 'number') {
      return { error: `${key} has to be a list of text.` }
    }
    const text = textOf(item)
    if (!text) continue
    if (text.length > part.maxLen) {
      return { error: `A ${part.label} is ${text.length} characters. ${part.maxLen} is the most.` }
    }
    if (!out.includes(text)) out.push(text)
  }
  if (out.length < 1 || out.length > part.maxItems) {
    return { error: `${key} takes 1 to ${part.maxItems}. You sent ${out.length}.` }
  }
  return { omitted: false, list: out }
}

export function readCopyAsk(body) {
  const primary = readList(body?.primary_texts, 'primary_texts')
  if (primary.error) return primary
  const headlines = readList(body?.headlines, 'headlines')
  if (headlines.error) return headlines
  const descriptions = readList(body?.descriptions, 'descriptions')
  if (descriptions.error) return descriptions
  if (primary.omitted && headlines.omitted && descriptions.omitted) {
    return { error: 'Send primary_texts, headlines or descriptions. At least one list is needed.' }
  }
  return {
    primary_texts: primary.omitted ? null : primary.list,
    headlines: headlines.omitted ? null : headlines.list,
    descriptions: descriptions.omitted ? null : descriptions.list,
  }
}

function sameList(a, b) {
  return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, i) => item === b[i])
}

function replaceFeedList(feed, key, list) {
  const prev = Array.isArray(feed[key]) ? feed[key] : []
  feed[key] = list.map((text, i) => {
    const old = prev[i] && typeof prev[i] === 'object' ? prev[i] : prev[0]
    const row = { text }
    if (old && typeof old === 'object' && Array.isArray(old.adlabels) && old.adlabels.length) {
      row.adlabels = old.adlabels.map((label) => (label && typeof label === 'object' ? { name: textOf(label.name) } : label)).filter((label) => textOf(label?.name || label))
    }
    return row
  })
}

function setStoryCopy(story, lists) {
  if (!story || typeof story !== 'object') return false
  const link = story.link_data
  const video = story.video_data
  const template = story.template_data
  if (link) {
    if (lists.primary_texts) link.message = lists.primary_texts[0]
    if (lists.headlines) link.name = lists.headlines[0]
    if (lists.descriptions) link.description = lists.descriptions[0]
    return true
  }
  if (video) {
    if (lists.primary_texts) video.message = lists.primary_texts[0]
    if (lists.headlines) video.title = lists.headlines[0]
    if (lists.descriptions) video.link_description = lists.descriptions[0]
    return true
  }
  if (template) {
    if (lists.primary_texts) template.message = lists.primary_texts[0]
    if (lists.headlines) template.name = lists.headlines[0]
    if (lists.descriptions) template.description = lists.descriptions[0]
    return true
  }
  return false
}

function askedMany(lists) {
  return (lists.primary_texts && lists.primary_texts.length > 1)
    || (lists.headlines && lists.headlines.length > 1)
    || (lists.descriptions && lists.descriptions.length > 1)
}

/**
 * The new creative body with the requested words replaced, or unchanged
 * when every requested list already matches. error when this creative
 * cannot take the change. The creative argument is not modified.
 */
export function planAdCopy(creative, ask) {
  const lists = ask && (ask.primary_texts !== undefined || ask.headlines !== undefined || ask.descriptions !== undefined)
    ? ask
    : readCopyAsk(ask || {})
  if (lists.error) return { error: lists.error }
  const problem = copyProblem(creative, 'words')
  if (problem) return { error: problem }

  const before = shownCopy(creative)
  const keptBefore = keptOf(creative)
  const feedCopy = feedCarriesCopy(creative.asset_feed_spec)
  if (!feedCopy && askedMany(lists)) {
    return { error: 'This ad has one primary text, one headline and one description. Send one of each, or leave a list off. Nothing was changed.' }
  }

  const afterWanted = {
    primary_texts: lists.primary_texts || before.primary_texts,
    headlines: lists.headlines || before.headlines,
    descriptions: lists.descriptions || before.descriptions,
  }
  if (
    (!lists.primary_texts || sameList(before.primary_texts, lists.primary_texts))
    && (!lists.headlines || sameList(before.headlines, lists.headlines))
    && (!lists.descriptions || sameList(before.descriptions, lists.descriptions))
  ) {
    return {
      unchanged: true,
      primary_texts_before: before.primary_texts,
      headlines_before: before.headlines,
      descriptions_before: before.descriptions,
      primary_texts_after: before.primary_texts,
      headlines_after: before.headlines,
      descriptions_after: before.descriptions,
      kept: keptBefore,
    }
  }

  const payload = replayCreative(creative)
  keepTextOptions(creative, payload)
  if (feedCopy) {
    if (!payload.asset_feed_spec || typeof payload.asset_feed_spec !== 'object') payload.asset_feed_spec = {}
    if (lists.primary_texts) replaceFeedList(payload.asset_feed_spec, 'bodies', lists.primary_texts)
    if (lists.headlines) replaceFeedList(payload.asset_feed_spec, 'titles', lists.headlines)
    if (lists.descriptions) replaceFeedList(payload.asset_feed_spec, 'descriptions', lists.descriptions)
    if (payload.object_story_spec) {
      const sync = {}
      if (lists.primary_texts?.length === 1) sync.primary_texts = lists.primary_texts
      if (lists.headlines?.length === 1) sync.headlines = lists.headlines
      if (lists.descriptions?.length === 1) sync.descriptions = lists.descriptions
      if (Object.keys(sync).length) setStoryCopy(payload.object_story_spec, sync)
    }
  } else if (!setStoryCopy(payload.object_story_spec, lists)) {
    return { error: 'This ad has no text field the CRM can set. Nothing was changed.' }
  }

  const after = shownCopy(payload)
  return {
    unchanged: false,
    primary_texts_before: before.primary_texts,
    headlines_before: before.headlines,
    descriptions_before: before.descriptions,
    primary_texts_after: after.primary_texts.length ? after.primary_texts : afterWanted.primary_texts,
    headlines_after: after.headlines.length ? after.headlines : afterWanted.headlines,
    descriptions_after: after.descriptions.length ? after.descriptions : afterWanted.descriptions,
    creative: payload,
    kept: keptOf(payload),
  }
}

/**
 * The new creative body with only the button changed. Validated against
 * the ad's destination: lead-form types on a lead ad, website types on a
 * website ad.
 */
export function planAdCta(creative, ctaType) {
  const problem = copyProblem(creative, 'button')
  if (problem) return { error: problem }
  const parsed = leadFormFromCreative(creative)
  const destination = parsed.destination === 'instant_form' ? 'instant_form' : 'website'
  const judged = judgeCtaType(destination, ctaType)
  if (judged.error) return judged
  const before = textOf(parsed.cta_type).toUpperCase() || null
  const keptBefore = keptOf(creative)
  if (before === judged.type) {
    return {
      unchanged: true,
      cta_type_before: before,
      cta_type_after: judged.type,
      destination,
      kept: keptBefore,
    }
  }
  const payload = replayCreative(creative)
  keepTextOptions(creative, payload)
  applyCtaType(payload, judged.type, destination, parsed)
  return {
    unchanged: false,
    cta_type_before: before,
    cta_type_after: judged.type,
    destination,
    creative: payload,
    kept: keptOf(payload),
  }
}
