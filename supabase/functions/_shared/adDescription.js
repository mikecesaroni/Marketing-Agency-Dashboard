// Change only the description on a Meta ad creative, and leave the rest.
//
// Meta does not let you edit a creative's words after it is created. The
// caller reads the creative, builds the body this returns, posts it as a new
// creative, and points the existing ad at that creative. The ad id stays.
//
// One requested description replaces every description option. Placement
// rules keep the description label they already use, so the same rule still
// finds the text. A placement ad with no description yet gets one labelled
// description, and each rule points at that label.
//
// Read-only bits Meta sends back (label ids, image urls, the generated
// picture) are left off the body. Meta also returns mutually exclusive
// thumbnail pairs on read and refuses them on create: video_data
// image_hash with image_url, link_data image_hash with picture, photo_data
// image_hash with url, and asset_feed_spec videos thumbnail_hash with
// thumbnail_url. Keep the hash when it is present, otherwise keep the url.
// standard_enhancements is left off too: Meta rejects a create that sends
// it. Every other enhancement enroll status is copied.

const DESC_MAX = 255

const textOf = (value) => String(value ?? '').trim()

function texts(arr) {
  if (!Array.isArray(arr)) return []
  return arr.map((row) => textOf(typeof row === 'string' ? row : row?.text)).filter(Boolean)
}

function feedRows(arr) {
  if (!Array.isArray(arr)) return []
  return arr.map((row) => (typeof row === 'string' ? { text: row } : row)).filter((row) => textOf(row?.text))
}

/**
 * Put back bodies, titles, descriptions and links the rebuild dropped.
 * keepDescriptions false leaves a description change alone, and still
 * restores the other lists.
 */
export function keepTextOptions(source, payload, { keepDescriptions = true } = {}) {
  const srcFeed = source?.asset_feed_spec
  if (!srcFeed || typeof srcFeed !== 'object' || !payload || typeof payload !== 'object') return payload
  if (!payload.asset_feed_spec || typeof payload.asset_feed_spec !== 'object') {
    payload.asset_feed_spec = replayValue(srcFeed)
    stripRedundantThumbs(payload.asset_feed_spec)
    return payload
  }
  const dst = payload.asset_feed_spec
  const keys = keepDescriptions ? ['bodies', 'titles', 'descriptions', 'link_urls'] : ['bodies', 'titles', 'link_urls']
  for (const key of keys) {
    const from = key === 'link_urls' ? (Array.isArray(srcFeed.link_urls) ? srcFeed.link_urls : []) : feedRows(srcFeed[key])
    const to = key === 'link_urls' ? (Array.isArray(dst.link_urls) ? dst.link_urls : []) : feedRows(dst[key])
    if (from.length && to.length < from.length) dst[key] = replayValue(srcFeed[key])
  }
  return payload
}

function first(...vals) {
  const found = vals.map(textOf).find(Boolean)
  return found ? [found] : []
}

/** The description lines ad_copy would show for this creative. */
export function shownDescriptions(creative) {
  const feed = creative?.asset_feed_spec || {}
  const story = creative?.object_story_spec || {}
  const link = story.link_data || {}
  const video = story.video_data || {}
  const fromFeed = texts(feed.descriptions)
  if (fromFeed.length) return fromFeed
  return first(link.description, video.link_description, story.template_data?.description)
}

function labelName(label) {
  return label && typeof label === 'object' ? textOf(label.name) : ''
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

function isCarousel(story, feed) {
  if (Array.isArray(story?.link_data?.child_attachments) && story.link_data.child_attachments.length) return true
  if (Array.isArray(feed?.carousels) && feed.carousels.length) return true
  const formats = Array.isArray(feed?.ad_formats) ? feed.ad_formats : []
  return formats.some((format) => String(format).toUpperCase().includes('CAROUSEL'))
}

function replayValue(value) {
  if (Array.isArray(value)) return value.map((item) => replayValue(item))
  if (!value || typeof value !== 'object') return value
  const dropId = Object.prototype.hasOwnProperty.call(value, 'name')
    || Object.prototype.hasOwnProperty.call(value, 'customization_spec')
    || Object.prototype.hasOwnProperty.call(value, 'image_label')
    || Object.prototype.hasOwnProperty.call(value, 'body_label')
  const dropUrl = Boolean(value.hash || value.video_id)
  const out = {}
  for (const [key, item] of Object.entries(value)) {
    if (key === 'id' && dropId) continue
    if (key === 'url' && dropUrl) continue
    if ((key === 'width' || key === 'height') && value.hash) continue
    out[key] = replayValue(item)
  }
  return out
}

/** Meta returns both halves of these pairs on read and refuses both on create. */
function keepOneThumb(obj, hashKey, urlKey) {
  if (!obj || typeof obj !== 'object') return
  if (textOf(obj[hashKey])) delete obj[urlKey]
}

function stripRedundantThumbs(value) {
  if (Array.isArray(value)) {
    for (const item of value) stripRedundantThumbs(item)
    return
  }
  if (!value || typeof value !== 'object') return
  keepOneThumb(value, 'image_hash', 'image_url')
  keepOneThumb(value, 'image_hash', 'picture')
  keepOneThumb(value, 'image_hash', 'url')
  keepOneThumb(value, 'thumbnail_hash', 'thumbnail_url')
  keepOneThumb(value, 'hash', 'url')
  for (const item of Object.values(value)) stripRedundantThumbs(item)
}

function enhancementsForReplay(spec) {
  if (!spec || typeof spec !== 'object') return undefined
  const copy = replayValue(spec)
  const features = copy.creative_features_spec
  if (features && typeof features === 'object') {
    delete features.standard_enhancements
    if (!Object.keys(features).length) delete copy.creative_features_spec
  }
  return Object.keys(copy).length ? copy : undefined
}

export function replayCreative(creative) {
  const payload = {}
  const name = textOf(creative.name)
  if (name) payload.name = name.slice(0, 255)
  if (creative.object_story_spec && typeof creative.object_story_spec === 'object') {
    const actor = creative.object_story_spec.instagram_actor_id
    const story = replayValue(creative.object_story_spec)
    if (!story.instagram_user_id && actor) story.instagram_user_id = String(actor)
    delete story.instagram_actor_id
    payload.object_story_spec = story
  }
  if (creative.asset_feed_spec && typeof creative.asset_feed_spec === 'object') {
    payload.asset_feed_spec = replayValue(creative.asset_feed_spec)
  }
  const freedom = enhancementsForReplay(creative.degrees_of_freedom_spec)
  if (freedom) payload.degrees_of_freedom_spec = freedom
  if (typeof creative.url_tags === 'string' && creative.url_tags.trim()) payload.url_tags = creative.url_tags
  for (const key of ['contextual_multi_ads', 'platform_customizations', 'template_url_spec']) {
    if (creative[key] && typeof creative[key] === 'object') payload[key] = replayValue(creative[key])
  }
  if (typeof creative.use_page_actor_override === 'boolean') payload.use_page_actor_override = creative.use_page_actor_override
  stripRedundantThumbs(payload)
  return payload
}

function applyFeedDescriptions(feed, text) {
  const rules = Array.isArray(feed.asset_customization_rules) ? feed.asset_customization_rules : []
  const fromRules = []
  for (const rule of rules) {
    const name = labelName(rule?.description_label)
    if (name && !fromRules.includes(name)) fromRules.push(name)
  }
  if (rules.length && fromRules.length === 0) {
    feed.descriptions = [{ text, adlabels: [{ name: 'desc' }] }]
    for (const rule of rules) rule.description_label = { name: 'desc' }
    return
  }
  if (fromRules.length >= 1) {
    if (fromRules.length === 1) feed.descriptions = [{ text, adlabels: [{ name: fromRules[0] }] }]
    else feed.descriptions = fromRules.map((name) => ({ text, adlabels: [{ name }] }))
    const shared = fromRules.length === 1 ? fromRules[0] : ''
    if (shared) {
      for (const rule of rules) {
        if (!labelName(rule.description_label)) rule.description_label = { name: shared }
      }
    }
    return
  }
  feed.descriptions = [{ text }]
}

function setStoryDescription(story, text) {
  if (story?.video_data) story.video_data.link_description = text
  if (story?.link_data) story.link_data.description = text
  if (!story?.video_data && !story?.link_data && story?.template_data) story.template_data.description = text
  return Boolean(story?.video_data || story?.link_data || story?.template_data)
}

function syncExistingStoryDescription(story, text) {
  if (!story) return
  if (story.link_data && textOf(story.link_data.description)) story.link_data.description = text
  if (story.video_data && textOf(story.video_data.link_description)) story.video_data.link_description = text
  if (story.template_data && textOf(story.template_data.description)) story.template_data.description = text
}

/** What must stay put, so a caller can see the copy did not touch it. */
export function keptOf(creative) {
  const feed = creative?.asset_feed_spec || {}
  const story = creative?.object_story_spec || {}
  const link = story.link_data || {}
  const video = story.video_data || {}
  const images = []
  if (link.image_hash) images.push(String(link.image_hash))
  for (const image of feed.images || []) if (image?.hash) images.push(String(image.hash))
  const videos = []
  if (video.video_id) videos.push(String(video.video_id))
  for (const row of feed.videos || []) if (row?.video_id) videos.push(String(row.video_id))
  const leadForms = []
  const ctas = []
  const takeCta = (cta) => {
    if (!cta || typeof cta !== 'object') return
    if (cta.type && !ctas.includes(String(cta.type))) ctas.push(String(cta.type))
    const form = textOf(cta.value?.lead_gen_form_id)
    if (form && !leadForms.includes(form)) leadForms.push(form)
  }
  takeCta(link.call_to_action)
  takeCta(video.call_to_action)
  for (const row of feed.call_to_actions || []) takeCta(row)
  for (const type of feed.call_to_action_types || []) {
    if (type && !ctas.includes(String(type))) ctas.push(String(type))
  }
  const rules = Array.isArray(feed.asset_customization_rules) ? feed.asset_customization_rules : []
  return {
    page_id: textOf(story.page_id) || null,
    instagram_user_id: textOf(story.instagram_user_id) || null,
    images,
    videos,
    primary_texts: texts(feed.bodies).length ? texts(feed.bodies) : first(link.message, video.message),
    headlines: texts(feed.titles).length ? texts(feed.titles) : first(link.name, video.title),
    lead_form_ids: leadForms,
    call_to_action_types: ctas,
    link: textOf(link.link) || textOf((feed.link_urls || [])[0]?.website_url) || null,
    rules: rules.length,
    description_labels: rules.map((rule) => labelName(rule.description_label)).filter(Boolean),
    image_labels: rules.map((rule) => labelName(rule.image_label)).filter(Boolean),
  }
}

/**
 * The new creative body, or unchanged when every current description is
 * already this text. error when this creative is not one this can copy.
 * The creative argument is not modified.
 */
export function planAdDescription(creative, description) {
  const text = textOf(description)
  if (!text) return { error: 'description is needed.' }
  if (text.length > DESC_MAX) return { error: `description has to be ${DESC_MAX} characters or fewer.` }
  if (!creative || typeof creative !== 'object') return { error: 'This ad has no creative to copy. Nothing was changed.' }
  if (creative.source_instagram_media_id) {
    return { error: 'This ad uses an Instagram post. Its description cannot be changed from here. Nothing was changed.' }
  }
  if (creative.product_set_id) {
    return { error: 'This ad is a catalog ad. Its description cannot be changed from here. Nothing was changed.' }
  }
  const story = creative.object_story_spec
  const feed = creative.asset_feed_spec
  if (isCarousel(story, feed)) {
    return { error: 'This ad is a carousel. update_ad_description changes the description on a single image or video ad. Nothing was changed.' }
  }
  if (!story && !feed) {
    if (creative.object_story_id) {
      return { error: 'This ad uses an existing post. Its description cannot be changed without replacing that post. Nothing was changed.' }
    }
    return { error: 'This ad has no creative spec to copy. Nothing was changed.' }
  }

  const before = shownDescriptions(creative)
  const keptBefore = keptOf(creative)
  if (before.length > 0 && before.every((line) => line === text)) {
    return { unchanged: true, descriptions_before: before, descriptions_after: before, kept: keptBefore }
  }

  const payload = replayCreative(creative)
  if (feedCarriesCopy(payload.asset_feed_spec)) {
    applyFeedDescriptions(payload.asset_feed_spec, text)
    syncExistingStoryDescription(payload.object_story_spec, text)
  } else if (!setStoryDescription(payload.object_story_spec, text)) {
    return { error: 'This ad has no description field the CRM can set. Nothing was changed.' }
  }
  keepTextOptions(creative, payload, { keepDescriptions: false })

  return {
    unchanged: false,
    descriptions_before: before,
    descriptions_after: shownDescriptions(payload),
    creative: payload,
    kept: keptOf(payload),
  }
}
