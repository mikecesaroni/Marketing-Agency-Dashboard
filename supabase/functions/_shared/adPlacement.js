// Which image serves which Meta placement, and how a publish reports that.
//
// Plain JS, no Deno imports, so scripts/check-ad-placement.mjs can run it in
// Node against sample creative JSON. Nothing here calls Meta or the database.
//
// The 9:16 rule names the positions Meta still accepts on a placement
// creative for a lead ad:
//   facebook story, instagram story, facebook reels, instagram reels.
// Messenger Stories (messenger_positions: story) was retired on 27 Oct 2026
// and is dropped with no error. Putting messenger on the rule with no
// position left can drop the whole rule, so it is not named.
// WhatsApp Status is whatsapp_positions: ['status']. It needs a WhatsApp
// identity and Instagram Stories beside it, and an instant-form lead ad is
// not a supported destination. Naming it would make the creative fail, and
// a failed placement creative is refused rather than published as the 4:5
// alone, so Status is left off.

const text = (v) => String(v ?? '').replace(/\s+/g, ' ').trim()

export const DEFAULT_SIZE_ORDER = ['feed', 'square', 'story']

// 9:16. Two rules share this image: Stories, then Reels. They are separate
// rules on purpose. One customization_spec that names story and reels
// together was accepted by Meta and still left Stories on the default image.
export const STORY_SPEC = {
  publisher_platforms: ['facebook', 'instagram'],
  facebook_positions: ['story'],
  instagram_positions: ['story'],
}

export const REELS_SPEC = {
  publisher_platforms: ['facebook', 'instagram'],
  facebook_positions: ['facebook_reels'],
  instagram_positions: ['reels'],
}

// 1:1. The placements that crop a tall image badly or refuse it.
export const SQUARE_SPEC = {
  publisher_platforms: ['facebook', 'instagram'],
  facebook_positions: ['right_hand_column', 'marketplace', 'search'],
  instagram_positions: ['explore', 'explore_home'],
}

// Facebook feed only. Used when a static has a 9:16 and the client has no
// Instagram account to represent the business there. The 4:5 serves these
// feed positions. Stories and Reels are left off (they are the 9:16), and
// there is no Instagram position and no empty default rule: an empty default
// matches every placement, including Instagram, which is the failure this
// path exists to avoid.
export const FACEBOOK_FEED_SPEC = {
  publisher_platforms: ['facebook'],
  facebook_positions: ['feed', 'profile_feed', 'video_feeds'],
}

export const FACEBOOK_ONLY_NOTE =
  'Ran on Facebook only because no Instagram account is linked. Only the 4:5 was used. Placements are Facebook feed (publisher_platforms facebook, no Instagram positions). The 9:16 was left off because there is no Instagram account.'

const KNOWN = [
  { label: '1:1', ratio: 1 },
  { label: '4:5', ratio: 0.8 },
  { label: '9:16', ratio: 0.5625 },
  { label: '1.91:1', ratio: 1.91 },
]

const SIZE_LABEL = {
  square: { label: '1:1', aspect_ratio: 1 },
  feed: { label: '4:5', aspect_ratio: 0.8 },
  story: { label: '9:16', aspect_ratio: 0.5625 },
}

/** width/height → { aspect_ratio, label }. Unknown ratios are "other". */
export function aspectOf(width, height) {
  const w = Number(width)
  const h = Number(height)
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
    return { aspect_ratio: null, label: 'other' }
  }
  const raw = w / h
  for (const known of KNOWN) {
    if (Math.abs(raw - known.ratio) <= 0.02) return { aspect_ratio: known.ratio, label: known.label }
  }
  return { aspect_ratio: Math.round(raw * 10000) / 10000, label: 'other' }
}

/** Measured pixels when they match a known ratio, otherwise the size key. */
export function labelFor(sizeKey, width, height) {
  const measured = aspectOf(width, height)
  if (measured.label !== 'other') return measured
  if (SIZE_LABEL[sizeKey]) return { ...SIZE_LABEL[sizeKey] }
  return measured
}

function uniqueKeys(sizeKeys) {
  const keys = []
  const seen = new Set()
  for (const key of sizeKeys || []) {
    const name = text(key)
    if (!name || seen.has(name)) continue
    seen.add(name)
    keys.push(name)
  }
  return keys
}

/**
 * The customization rules a multi-size creative sends.
 * Specific rules come first, priority 1 highest. The default is last, with
 * an empty customization_spec, is_default true, and the highest priority
 * number (lowest priority). Meta requires that default, and without a
 * priority the empty spec matches every placement, including Stories.
 * Returns { defaultSize, rules }. One size still returns a single default
 * rule; the publisher does not send that as a feed spec.
 */
export function placementRulePlan(sizeKeys) {
  const keys = uniqueKeys(sizeKeys)
  const seen = new Set(keys)
  const defaultSize = DEFAULT_SIZE_ORDER.find((key) => seen.has(key)) || keys[0] || null
  const specific = []
  if (seen.has('story') && defaultSize !== 'story') {
    specific.push({ size_key: 'story', customization_spec: STORY_SPEC })
    specific.push({ size_key: 'story', customization_spec: REELS_SPEC })
  }
  if (seen.has('square') && defaultSize !== 'square') {
    specific.push({ size_key: 'square', customization_spec: SQUARE_SPEC })
  }
  const rules = specific.map((rule, i) => ({ ...rule, is_default: false, priority: i + 1 }))
  if (defaultSize) {
    rules.push({
      size_key: defaultSize,
      customization_spec: {},
      is_default: true,
      priority: rules.length + 1,
    })
  }
  return { defaultSize, rules }
}

const ONLY_NOTE = {
  feed: 'Only the 4:5 image was provided, so that one image serves every placement.',
  story: 'Only the 9:16 image was provided, so that one image serves every placement.',
  square: 'Only the 1:1 image was provided, so that one image serves every placement.',
}

/**
 * What a publish should say about the images it actually attached.
 * sizeKeys are the sizes on the creative, not the sizes that were dropped.
 * images are { size_key, hash, label }.
 * fallback is always null here: a single 4:5 is a normal one-image ad, and
 * a placement creative that cannot be built is refused before this runs.
 */
export function publishPlacementReport(sizeKeys, images) {
  const keys = uniqueKeys(sizeKeys)
  const plan = placementRulePlan(keys)
  const list = Array.isArray(images) ? images : []
  const byKey = {}
  for (const image of list) byKey[image.size_key] = image
  const specific = plan.rules.some((rule) => !rule.is_default)
  const perPlacement = keys.length > 1 && specific
  let placement_note
  if (!perPlacement) {
    placement_note = ONLY_NOTE[keys[0]] || 'One image was provided, so that image serves every placement.'
  } else if (keys.includes('feed') && keys.includes('story')) {
    placement_note = 'The 9:16 serves Facebook Stories, Instagram Stories, Facebook Reels and Instagram Reels. The 4:5 serves every other placement.'
  } else {
    placement_note = 'Each image serves the placements it is shaped for. The default image serves every placement that is not named.'
  }
  return {
    per_placement: perPlacement,
    fallback: null,
    placement_note,
    serves: servesFromRules(plan.rules, byKey, list[0] || null),
  }
}

function brief(image) {
  if (!image || !image.hash) return null
  return { hash: image.hash, label: image.label || 'other', size_key: image.size_key || null }
}

function servesFromRules(rules, byKey, first) {
  return assignServes(rules, (rule) => brief(byKey[rule.size_key]), brief(first))
}

function namesStory(spec) {
  const fb = spec.facebook_positions || []
  const ig = spec.instagram_positions || []
  const ms = spec.messenger_positions || []
  return fb.includes('story') || ig.includes('story') || ms.includes('story')
}

function namesReels(spec) {
  const fb = spec.facebook_positions || []
  const ig = spec.instagram_positions || []
  return fb.includes('facebook_reels') || ig.includes('reels')
}

function namesFeed(spec) {
  const fb = spec.facebook_positions || []
  const ig = spec.instagram_positions || []
  return fb.includes('feed') || ig.includes('stream')
}

// Positions and platforms choose a placement. Age, and every other audience
// key, does not. A spec that only has age_min and age_max is the image for
// the placements no rule named.
export const PLACEMENT_SPEC_KEYS = [
  'publisher_platforms',
  'facebook_positions',
  'instagram_positions',
  'messenger_positions',
  'audience_network_positions',
  'whatsapp_positions',
]

function hasPlacementKeys(spec) {
  if (!spec || typeof spec !== 'object') return false
  return PLACEMENT_SPEC_KEYS.some((key) => Array.isArray(spec[key]) && spec[key].length > 0)
}

function priorityOf(rule) {
  const n = Number(rule?.priority)
  return Number.isFinite(n) ? n : null
}

/** is_default, or the rule whose spec names no placement. Lowest priority wins when several do. */
function fallbackRule(rules) {
  const list = rules || []
  const marked = list.find((rule) => rule.is_default)
  if (marked) return marked
  const bare = list.filter((rule) => !hasPlacementKeys(rule.customization_spec))
  if (!bare.length) return null
  return bare.reduce((best, rule) => {
    const bp = priorityOf(best)
    const rp = priorityOf(rule)
    if (bp == null) return rule
    if (rp == null) return best
    return rp > bp ? rule : best
  })
}

/**
 * story, reels and feed. A rule that names positions fills only those
 * positions. Feed (facebook feed, instagram stream) stays on the rule with
 * no placement keys, or on is_default, unless a rule names the feed itself.
 * A higher priority (a lower number) wins when two rules name the same group.
 */
function assignServes(rules, imageOf, baseImage) {
  const fallback = fallbackRule(rules)
  const base = (fallback && imageOf(fallback)) || baseImage || null
  const serves = { story: base, reels: base, feed: base }
  const specific = (rules || []).filter((rule) => rule !== fallback && hasPlacementKeys(rule.customization_spec))
  specific.sort((a, b) => {
    const ap = priorityOf(a)
    const bp = priorityOf(b)
    if (ap == null && bp == null) return 0
    if (ap == null) return -1
    if (bp == null) return 1
    return bp - ap
  })
  for (const rule of specific) {
    const hit = imageOf(rule)
    if (!hit) continue
    const spec = rule.customization_spec || {}
    if (namesStory(spec)) serves.story = hit
    if (namesReels(spec)) serves.reels = hit
    if (namesFeed(spec)) serves.feed = hit
  }
  return serves
}

/**
 * Said instead of publishing the 4:5 alone when a static has more than one
 * size and the placement creative cannot be created.
 */
export function placementRefusalMessage(sizeKeys, reason) {
  const keys = new Set(uniqueKeys(sizeKeys))
  const lead = keys.has('feed') && keys.has('story')
    ? 'This static has a 4:5 and a 9:16, so it has to go out as a placement creative.'
    : 'This static has more than one image size, so it has to go out as a placement creative.'
  const why = text(reason) || 'The placement creative could not be created.'
  return `${lead} ${why} Nothing was published for this ad, and a single image was not used instead.`
}

/** Drop access_token from a Meta image URL before it leaves the function. */
export function publicImageUrl(url) {
  const raw = text(url)
  if (!raw) return null
  try {
    const parsed = new URL(raw)
    parsed.searchParams.delete('access_token')
    return parsed.toString()
  } catch {
    return raw.replace(/([?&])access_token=[^&]*/g, '$1').replace(/[?&]$/, '').replace(/\?&/, '?') || null
  }
}

function labelNames(adlabels) {
  const names = []
  for (const label of Array.isArray(adlabels) ? adlabels : []) {
    const name = text(typeof label === 'string' ? label : label?.name)
    if (name && !names.includes(name)) names.push(name)
  }
  return names
}

function pushHash(into, hash, adlabels) {
  const id = text(hash)
  if (!id) return
  const found = into.find((row) => row.hash === id)
  const labels = labelNames(adlabels)
  if (found) {
    for (const name of labels) if (!found.adlabels.includes(name)) found.adlabels.push(name)
    return
  }
  into.push({ hash: id, adlabels: labels })
}

/** Image hashes on a creative, in the order they are trusted. */
export function hashesFromCreative(creative) {
  const out = []
  const spec = creative?.object_story_spec || {}
  const feed = creative?.asset_feed_spec || {}
  const link = spec.link_data || {}
  pushHash(out, link.image_hash, [])
  for (const child of link.child_attachments || []) pushHash(out, child?.image_hash, [])
  pushHash(out, spec.video_data?.image_hash, [])
  for (const image of feed.images || []) pushHash(out, image?.hash, image?.adlabels)
  return out
}

function videosFromCreative(creative) {
  const out = []
  const spec = creative?.object_story_spec || {}
  const feed = creative?.asset_feed_spec || {}
  const push = (videoId, thumbnail, adlabels) => {
    const id = text(videoId)
    if (!id || out.some((row) => row.video_id === id)) return
    out.push({ video_id: id, thumbnail_hash: text(thumbnail) || null, adlabels: labelNames(adlabels) })
  }
  push(spec.video_data?.video_id, spec.video_data?.image_hash, [])
  for (const video of feed.videos || []) push(video?.video_id, video?.thumbnail_hash, video?.adlabels)
  return out
}

const NO_PLACEMENT_NOTE = 'This creative has no placement feed. One image serves every placement, and Meta crops or pads it to fit.'

function imageRecord(row, byHash) {
  const known = byHash[row.hash] || {}
  const aspect = aspectOf(known.width, known.height)
  return {
    hash: row.hash,
    adlabels: row.adlabels,
    width: Number(known.width) > 0 ? Number(known.width) : null,
    height: Number(known.height) > 0 ? Number(known.height) : null,
    aspect_ratio: aspect.aspect_ratio,
    label: aspect.label,
    url: publicImageUrl(known.url),
  }
}

function ruleImage(rule, images) {
  const name = text(rule?.image_label?.name || rule?.image_label)
  if (!name) return null
  return images.find((image) => image.adlabels.includes(name)) || null
}

/**
 * creative: a Graph creative.
 * byHash: { [hash]: { width, height, url, name } } from adimages. Optional.
 * Returns the placement read: images, videos, rules, serves, per_placement.
 * Does not return the raw creative, so an access token on an image URL cannot
 * ride out inside it.
 */
export function placementFromCreative(creative, byHash = {}) {
  const hashes = hashesFromCreative(creative)
  const images = hashes.map((row) => imageRecord(row, byHash))
  const videos = videosFromCreative(creative)
  const feed = creative?.asset_feed_spec
  const rawRules = Array.isArray(feed?.asset_customization_rules) ? feed.asset_customization_rules : []
  const rules = rawRules.map((rule) => {
    const image = ruleImage(rule, images)
    const spec = rule?.customization_spec && typeof rule.customization_spec === 'object' ? rule.customization_spec : {}
    return {
      customization_spec: spec,
      image_label: text(rule?.image_label?.name || rule?.image_label) || null,
      video_label: text(rule?.video_label?.name || rule?.video_label) || null,
      is_default: Boolean(rule?.is_default) || Object.keys(spec).length === 0,
      priority: Number.isFinite(Number(rule?.priority)) ? Number(rule.priority) : null,
      hash: image?.hash || null,
      label: image?.label || null,
    }
  })
  const placementRules = feed?.optimization_type === 'PLACEMENT' && rules.some((rule) => !rule.is_default)
  const byLabel = {}
  for (const image of images) {
    for (const name of image.adlabels) byLabel[name] = image
  }
  const defaultRule = rules.find((rule) => rule.is_default) || null
  const defaultImage = (defaultRule && images.find((image) => image.hash === defaultRule.hash)) || images[0] || null
  const imageOf = (rule) => serveBrief(images.find((row) => row.hash === rule.hash))
  const serves = placementRules
    ? assignServes(rules, imageOf, serveBrief(images[0]))
    : { story: serveBrief(defaultImage), reels: serveBrief(defaultImage), feed: serveBrief(defaultImage) }
  return {
    per_placement: Boolean(placementRules),
    placement_note: placementRules ? null : NO_PLACEMENT_NOTE,
    images,
    videos,
    rules: placementRules ? rules : [],
    serves,
  }
}

function serveBrief(image) {
  if (!image?.hash) return null
  return { hash: image.hash, label: image.label || 'other', adlabels: image.adlabels || [] }
}

/** adimages GET body → { [hash]: { width, height, url, name } }. */
export function adImagesByHash(body) {
  const rows = []
  if (Array.isArray(body?.data)) rows.push(...body.data)
  const images = body?.images
  if (images && typeof images === 'object' && !Array.isArray(images)) rows.push(...Object.values(images))
  const out = {}
  for (const row of rows) {
    const hash = text(row?.hash)
    if (!hash) continue
    out[hash] = {
      width: Number(row.width) > 0 ? Number(row.width) : null,
      height: Number(row.height) > 0 ? Number(row.height) : null,
      url: publicImageUrl(row.url),
      name: text(row.name) || null,
    }
  }
  return out
}
