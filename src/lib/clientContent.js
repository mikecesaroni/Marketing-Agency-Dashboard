// The client's Content tab, the pure half for the images and the tab as a
// whole. (The videos' own shaping is in clientVideos.js.)
//
// "Make the client facing videos tab Content, and also have all the statics
// there. We want them to easily be able to post all videos and statics
// organically as well" (2026-11-30). The tab keeps its address
// (/videos/<token>) and its one read (client_videos_load, now defined in
// supabase/client-content.sql), which hands back `statics` beside `videos`:
// every static the CRM published for the client, with its image files in
// the bucket and the caption written for it.
//
// A client says "images", not "statics", so that is the word on the page.
//
// Plain JavaScript with no imports but the videos' helpers, so
// scripts/check-client-content.mjs can load it in Node.

import { whenLabel } from './clientVideos.js'

/**
 * The sizes a static is saved in, in the order the page offers them: the
 * portrait one first, because it is what a Facebook or Instagram post wants.
 * `key` is the word in the file name (ads/<client>/<stamp>-<key>.png).
 */
export const STATIC_SIZES = [
  { key: 'feed', label: 'Portrait', use: 'Facebook and Instagram posts' },
  { key: 'square', label: 'Square', use: 'Google profile and square posts' },
  { key: 'story', label: 'Story', use: 'Stories' },
]

const sizeRank = (key) => {
  const at = STATIC_SIZES.findIndex((s) => s.key === key)
  return at === -1 ? STATIC_SIZES.length : at
}

/** "Portrait" for feed and so on; the key itself, capitalised, for a size this file has not met. */
export function sizeLabel(key) {
  const k = String(key || '')
  return STATIC_SIZES.find((s) => s.key === k)?.label || (k ? k.charAt(0).toUpperCase() + k.slice(1) : 'Image')
}

/**
 * One image for the page, from a `statics` row of client_videos_load:
 * { stamp, name, ad_name, published_at, caption, files: [{ size, path }] }.
 * Files with no path are left out and the rest put in the page's order.
 */
export function shapeStatic(row) {
  const files = (Array.isArray(row?.files) ? row.files : [])
    .filter((f) => f && String(f.path || ''))
    .map((f) => ({ size: String(f.size || ''), path: String(f.path), label: sizeLabel(f.size) }))
    .sort((a, b) => sizeRank(a.size) - sizeRank(b.size) || a.path.localeCompare(b.path))
  return {
    stamp: String(row?.stamp || ''),
    name: String(row?.name || '').trim() || String(row?.ad_name || '').trim() || 'Image ad',
    publishedAt: row?.published_at || '',
    caption: String(row?.caption || '').trim(),
    files,
  }
}

/** Every row shaped, in the order the database gave them (newest first). One with no file left is not shown. */
export function mergeClientStatics(rows) {
  return (rows || []).map(shapeStatic).filter((s) => s.files.length > 0)
}

/** The file shown on the card and behind its big button: the portrait one when there is one. */
export const mainFile = (s) => s?.files?.[0] || null

/** The other sizes, for the small links under the button. */
export const otherFiles = (s) => (s?.files || []).slice(1)

/**
 * The name an image downloads under: its name made safe for a file system,
 * then the size. "$99 Heat Check" in portrait becomes 99-Heat-Check-portrait.png.
 */
export function staticDownloadName(s, file) {
  const base = String(s?.name || 'image')
    .replace(/[^A-Za-z0-9_]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 70)
  const size = String(file?.label || sizeLabel(file?.size)).toLowerCase().replace(/[^a-z0-9]+/g, '-')
  return `${base || 'image'}-${size || 'image'}.png`
}

/** The line under an image's name: when it went out and how many sizes there are. */
export function staticDetail(s, today = new Date()) {
  const parts = []
  const when = whenLabel(s?.publishedAt, today)
  if (when) parts.push(`Published ${when}`)
  const n = (s?.files || []).length
  if (n > 1) parts.push(`${n} sizes`)
  return parts.join(' · ')
}

const count = (n, one, many) => `${n} ${n === 1 ? one : many}`

/** How many of each, for the filter buttons. */
export function contentCounts(videos, statics) {
  const v = (videos || []).length
  const i = (statics || []).length
  return { all: v + i, videos: v, images: i }
}

/** The sentence at the top of the tab. */
export function contentSummary(videos, statics) {
  const { videos: v, images: i } = contentCounts(videos, statics)
  if (v + i === 0) return 'Nothing has gone live on your account yet.'
  const parts = [v ? count(v, 'video', 'videos') : '', i ? count(i, 'image', 'images') : ''].filter(Boolean)
  return `${parts.join(' and ')} from your ads, here to download and post.`
}

/**
 * Which sections a filter shows. `filter` is 'all', 'videos' or 'images';
 * anything else is all. "All" is ONE list, newest first, videos and images
 * together (`feed`), since 2026-11-30: "can we have the content page be
 * organized by most recently published even if it is static or video".
 * Until then it was every video, then every image.
 */
export function sectionsFor(filter) {
  if (filter === 'videos') return { feed: false, videos: true, images: false }
  if (filter === 'images') return { feed: false, videos: false, images: true }
  return { feed: true, videos: false, images: false }
}

const publishedMs = (iso) => {
  const t = Date.parse(String(iso || ''))
  return Number.isFinite(t) ? t : null
}

/**
 * Everything published, videos and images in one list, newest first:
 * [{ kind: 'video' | 'image', key, publishedAt, item }]. `videos` and
 * `statics` are the shaped lists (mergeClientVideos, mergeClientStatics).
 * Anything with no date goes last, and two things published at the same
 * moment keep the order they came in (videos before images).
 */
export function contentFeed(videos, statics) {
  const rows = [
    ...(videos || []).map((v) => ({ kind: 'video', key: `video:${v.adId}`, publishedAt: v.publishedAt || '', item: v })),
    ...(statics || []).map((s) => ({ kind: 'image', key: `image:${s.stamp}`, publishedAt: s.publishedAt || '', item: s })),
  ]
  return rows
    .map((r, i) => ({ r, i, t: publishedMs(r.publishedAt) }))
    .sort((a, b) => (a.t === null) - (b.t === null) || (b.t ?? 0) - (a.t ?? 0) || a.i - b.i)
    .map((x) => x.r)
}

/**
 * The note the agency sends a client about the Content tab: how to get to
 * it, and why posting what is there matters ("tell them how to get into the
 * right spot to download those statics and videos, and how important it is
 * that they be posting these organically; we want to build trust and build
 * up their profiles", 2026-11-30). `url` is their own Content link, which
 * opens on the Content tab, so there is no "then tap" step to explain;
 * `firstName` the owner's first name when the onboarding form gave one.
 * Plain words, no dashes: it goes out as a text.
 */
export function contentMessage({ firstName = '', url = '' } = {}) {
  const name = String(firstName || '').trim().split(/\s+/)[0] || ''
  return [
    `Hey${name ? ` ${name}` : ''}, everything we've made for your ads, videos and images, is now in one place for you to download and post yourself.`,
    '',
    `Here is your Content page: ${url}`,
    '',
    'Tap Download or Share on anything there. On your phone, Share sends it straight to Facebook or Instagram. Copy the caption gives you the words to go with it.',
    '',
    "Please post these. When people see your ad, they check your page before they call. A page with recent posts looks like a real, busy company. An empty one doesn't. Two or three posts a week is plenty, and it's free.",
    '',
    'Any trouble getting in, text us.',
  ].join('\n')
}

