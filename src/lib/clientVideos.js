// The client's videos, the pure half.
//
// A client's own link has a Content tab (it was "Your videos" until
// 2026-11-30; the images' half is clientContent.js): every video ad that went
// live on their account, to watch and to download and post on their own
// pages. The rows come from client_videos_load (supabase/client-videos.sql):
// the ads published through the CRM, with the clip's path in the bucket
// when the CRM uploaded it, and the ads made straight in Ads Manager that
// the nightly sync knows from their video plays. What the database cannot
// give is Meta's own copy of a clip, which the client-dashboard function
// fetches on request (its `videos` action) for the rows with no file of
// ours: a signed link that expires, used straight away.
//
// Plain JavaScript with no imports, so scripts/check-client-videos.mjs can
// load it in Node. The network half is clientVideoStore.js.

const DRIVE_PREFIX = 'drive:'

/**
 * One video for the page, from a client_videos_load row and whatever Meta
 * said about the same ad (a creative from the client-dashboard function,
 * or nothing). `path` is the clip in our bucket, '' when we have none;
 * `driveId` the file in the client's Drive folder when it was published
 * from there; `metaUrl` Meta's own copy when it was fetched.
 */
export function shapeVideo(row, creative) {
  const stored = String(row?.storage_path || '')
  const drive = stored.startsWith(DRIVE_PREFIX)
  return {
    adId: String(row?.ad_id || ''),
    name: String(row?.name || '').trim() || 'Video ad',
    publishedAt: row?.published_at || '',
    // 'crm' an ad the CRM published, 'upload' a clip the editor put in that
    // no ad of ours points at (published by hand, or not yet), else an ad
    // made in Ads Manager that the sync knows from its plays.
    source: row?.source === 'crm' ? 'crm' : row?.source === 'upload' ? 'upload' : 'synced',
    path: stored && !drive ? stored : '',
    driveId: drive ? stored.slice(DRIVE_PREFIX.length) : '',
    metaUrl: creative?.video || '',
    poster: row?.thumb || creative?.image || creative?.thumb || '',
    seconds: Number(row?.duration_seconds) || 0,
    width: Number(row?.width) || 0,
    height: Number(row?.height) || 0,
    videoId: String(row?.video_id || creative?.video_id || ''),
    // The words written for the ad, to paste under their own post. Only on
    // a video the CRM published and wrote copy for.
    caption: String(row?.caption || '').trim(),
  }
}

/**
 * Meta signs its picture links and writes the moment they stop working into
 * them (oe=, seconds since 1970 in hex). True once that moment has passed.
 * A link with no such stamp is taken to be good.
 *
 * This is why video cards went black ("are we able to get previews for all
 * videos, some are showing up as black", 2026-11-30): the cover saved with a
 * video we published is one of these links, good for about four days, and
 * 126 of the 129 saved had run out.
 */
export function linkExpired(url, now = Date.now()) {
  const m = String(url || '').match(/[?&]oe=([0-9a-f]{8})(?:&|$)/i)
  return m ? parseInt(m[1], 16) * 1000 <= now : false
}

/** The saved cover when its link still works, else '' (the card then shows a frame of the clip itself). */
export const usablePoster = (v, now = Date.now()) => (v?.poster && !linkExpired(v.poster, now) ? v.poster : '')

/**
 * A clip's address opened half a second in. A browser asked for only the
 * start of a file (preload="metadata") draws that frame as the still, with
 * no cover picture needed: the preview comes from the clip, so it cannot
 * run out. Half a second, not the first frame, because an ad often opens
 * on black.
 */
export const frameSrc = (src) => (src ? `${String(src).split('#')[0]}#t=0.5` : '')

/**
 * A clip the editor put in and the ad it was published as by hand are the
 * same video, and the client should see it once. The database cannot tell
 * (it does not know which video an Ads Manager ad uses), but Meta can: once
 * it has said which video an ad plays, an upload with that same video id is
 * folded into the ad. The ad keeps its name and its "Live since" date and
 * gains our file to download; the upload's own card goes. An upload no ad
 * matches stays, as its own card.
 *
 * "All videos put into the CRM from the editor show up in Content for them
 * to download, for example if it was published manually then cleared from
 * the new videos area" (2026-11-30).
 */
export function foldUploads(list) {
  const uploads = new Map((list || []).filter((v) => v.source === 'upload' && v.videoId).map((v) => [v.videoId, v]))
  if (!uploads.size) return list || []
  const used = new Set()
  const out = (list || []).map((v) => {
    const u = v.source !== 'upload' && v.videoId && !v.path && !v.driveId ? uploads.get(v.videoId) : null
    if (!u) return v
    used.add(u.adId)
    return { ...v, path: u.path, driveId: u.driveId, poster: v.poster || u.poster, seconds: v.seconds || u.seconds, width: v.width || u.width, height: v.height || u.height, caption: v.caption || u.caption }
  })
  return out.filter((v) => !used.has(v.adId))
}

/** Every row shaped, in the order the database gave them (newest first), with uploads folded into the ads they became. `creatives` is a Map or an object by ad id. */
export function mergeClientVideos(rows, creatives) {
  const lookup = (id) => (creatives instanceof Map ? creatives.get(id) : creatives?.[id]) || null
  return foldUploads((rows || []).map((r) => shapeVideo(r, lookup(String(r?.ad_id || '')))))
}

/**
 * How the client gets this one: 'download' (our file, under its own name),
 * 'meta' (Meta's copy, opened in a new tab and saved from the player),
 * 'drive' (their own Drive folder), or 'none' when nothing can be offered.
 */
export function wayToGet(v) {
  if (v?.path) return 'download'
  if (v?.metaUrl) return 'meta'
  if (v?.driveId) return 'drive'
  return 'none'
}

/** The ad ids whose clip is not in our bucket, so Meta's copy is worth asking for. At most `limit`. */
export function idsNeedingMeta(list, limit = 60) {
  return (list || [])
    // An upload is not an ad, so Meta has nothing to say about its id.
    .filter((v) => !v.path && !v.metaUrl && v.adId && v.source !== 'upload')
    .map((v) => v.adId)
    .slice(0, limit)
}

/** The Drive file's page, for a clip published from the client's folder. */
export const driveFileUrl = (driveId) => (driveId ? `https://drive.google.com/file/d/${encodeURIComponent(driveId)}/view` : '')

/**
 * The name the download arrives under: the ad's name made safe for a file
 * system, with the clip's own extension. "WC_Belk | Oct 9 | $99 heat check"
 * becomes WC_Belk-Oct-9-99-heat-check.mp4.
 */
export function downloadName(v) {
  const ext = /\.(mp4|mov|m4v|webm)$/i.exec(String(v?.path || ''))?.[1]?.toLowerCase() || 'mp4'
  const base = String(v?.name || 'video')
    .replace(/[^A-Za-z0-9_]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
  return `${base || 'video'}.${ext}`
}

/** "0:32" or "1:05"; '' when the length is not known. */
export function durationLabel(seconds) {
  const s = Math.round(Number(seconds) || 0)
  if (s <= 0) return ''
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** "Vertical", "Square" or "Landscape"; '' when the size is not known. */
export function shapeLabel(width, height) {
  const w = Number(width) || 0
  const h = Number(height) || 0
  if (!w || !h) return ''
  if (h > w * 1.15) return 'Vertical'
  if (w > h * 1.15) return 'Landscape'
  return 'Square'
}

/** "Oct 9", or "Oct 9, 2025" once it is not this year. */
export function whenLabel(iso, today = new Date()) {
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(String(iso)) ? `${iso}T12:00:00` : iso)
  if (Number.isNaN(d.getTime())) return ''
  const sameYear = d.getFullYear() === today.getFullYear()
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) })
}

/** The line under a video's name: when it went live, how long it is, its shape. */
export function detailLine(v, today = new Date()) {
  const parts = []
  const when = whenLabel(v?.publishedAt, today)
  // An upload has no ad of ours behind it: the day is the day it was put in.
  if (when) parts.push(`${v?.source === 'crm' ? 'Published' : v?.source === 'upload' ? 'Added' : 'Live since'} ${when}`)
  const len = durationLabel(v?.seconds)
  if (len) parts.push(len)
  const shape = shapeLabel(v?.width, v?.height)
  if (shape) parts.push(shape)
  return parts.join(' · ')
}

/** The sentence at the top: how many have gone live and how many are files to download. */
export function summaryLine(list) {
  const n = (list || []).length
  if (n === 0) return 'No video ads have gone live on your account yet.'
  const files = (list || []).filter((v) => v.path).length
  const videos = n === 1 ? '1 video ad has' : `${n} video ads have`
  if (files === n) return `${videos} gone live. Every one of them is here to watch and download.`
  if (files === 0) return `${videos} gone live. Watch them here; the files open from Meta's copy.`
  return `${videos} gone live. ${files === 1 ? '1 is' : `${files} are`} here to download; the rest open from Meta's copy.`
}
