// The Bot door: a finished video, dropped the way a person drops one.
//
// The Content page drop (src/lib/adVideoStore.js uploadVideo) puts the MP4
// in the client-files bucket and writes one client_files row. That row is
// the queue video-sweep reads. The sweep sends it to Meta, copy-ahead
// transcribes it and writes the words, and publish is unchanged. This file
// creates that same storage object and that same row. It does not talk to
// Meta and it does not publish.
//
// A 50 MB file must not arrive in the door's body. Two calls:
//
//   prepare_video_drop { client_id, file_name, content_type, size_bytes, width, height, note? }
//     Checks the client, the name, video/mp4, the size and the shape.
//     Returns a short-lived signed upload URL for a path the door chose.
//     Writes a pending row. Does not write the queue and does not count
//     as a change.
//
//   confirm_video_drop { client_id, upload_id }
//     The Bot has PUT the bytes to that URL. This checks the object is
//     there, the size, the type, and the MP4 header (9:16 or 4:5, not
//     longer than about 90 seconds). Only then does it write the
//     client_files row, marked with this key's name the way a static
//     hand-in is (uploaded_by and made_by_bot). One bot_actions row, and
//     one of the day's changes.
//
// Needs you_may.drop_videos. Full access turns that on unless the key has
// drop_videos set to false: an explicit off overrides full access. The key's
// hands have to be on. A paused or archived client is refused. Undo, from the
// Team page, removes the queue row before the clip is published.
//
// Plain JavaScript with what it needs handed in, bundled into model.js
// (`npm run bot-model`) and run in Node by scripts/check-bot-door.mjs.

import { MAX_VIDEO_BYTES, videoPath } from '../../../src/lib/adVideos.js'
import { handsLimits, handsPowers, spendsAChange } from './handsActions.js'
import { isDryRun } from '../_shared/dryRun.js'

export { MAX_VIDEO_BYTES }
/** Longer than this is not the clip the board is for. About 15 seconds is the usual length. Meta Reels allow up to 90 seconds. */
export const MAX_VIDEO_SECONDS = 90
/** How long confirm will still accept the upload. */
export const UPLOAD_MINUTES = 15
/** Signed upload URLs asked for at once, so a loop cannot fill the bucket. */
export const MAX_PENDING = 3
const BUCKET = 'client-files'

// {"action":"guide","topic":"videos"}. Kept off the default guide, which is
// held to 10,000 characters. The default guide only points here.
export const VIDEOS_GUIDE = {
  what: 'Drop a finished MP4 onto the Content page, the same way a person does. The file goes in the client-files bucket. One client_files row is the queue. The video sweep sends it to Meta, the words are written from the clip, and publish is the same call as any other clip. These two calls do not publish it and do not talk to Meta.',
  caps: {
    file: 'MP4 only. video/mp4. 50 MB at most. About 15 seconds is the usual length. Longer than 90 seconds is refused.',
    shape: '9:16 (1080 × 1920) or 4:5 (1080 × 1350). The ratio is what is checked. A 16:9 clip is refused.',
    per_day: 'confirm_video_drop counts as one of your changes for the day (your_limits.max_per_day). prepare_video_drop does not.',
    waiting: '3 uploads may be waiting at once. Each address lasts 15 minutes.',
  },
  rules: [
    'you_may.drop_videos has to be true. An explicit off on the key overrides full access. The key’s hands have to be on. A paused or archived client is refused.',
    'Do not send the file in this call. prepare_video_drop returns signed_url. PUT the raw bytes there with Content-Type: video/mp4. Then confirm_video_drop with the upload_id.',
    'The size you declare has to be the size that lands. The shape and the length are read from the file, not from what you declared.',
    'The queue row is marked with this key’s name (uploaded_by and made_by_bot), the same way a static hand-in is.',
    'Nothing is on the board until confirm succeeds. Undo, on the Team page, takes the clip off the board before it is published.',
  ],
  prepare_video_drop: {
    client_id: 'uuid from clients. An active client, not paused',
    file_name: 'an .mp4 name, 120 characters at most',
    content_type: 'video/mp4',
    size_bytes: 'the file’s size in bytes, 50 MB at most',
    width: 'pixels. 1080 for both allowed shapes',
    height: '1920 for 9:16, or 1350 for 4:5',
    note: 'optional, 300 characters. Shown with the clip',
  },
  prepare_returns: {
    upload_id: 'send this to confirm_video_drop',
    path: 'where the file will sit. The door chose it',
    signed_url: 'PUT the raw MP4 bytes here. The token is in the URL. Do not send a bearer key',
    expires_at: 'confirm before this. About 15 minutes',
    put: 'PUT, header Content-Type: video/mp4',
  },
  confirm_video_drop: { client_id: 'the same client as prepare', upload_id: 'from prepare_video_drop' },
  confirm_returns: {
    dropped: 'true when the queue row is written',
    storage_path: 'the client_files path',
    aspect: '9:16 or 4:5, read from the file',
    duration_seconds: 'read from the file',
    changes_left_today: 'after this one change',
  },
  example: [
    { action: 'prepare_video_drop', client_id: 'uuid', file_name: 'coelho-tuneup.mp4', content_type: 'video/mp4', size_bytes: 4200000, width: 1080, height: 1920, note: 'post tomorrow morning' },
    { action: 'confirm_video_drop', client_id: 'uuid', upload_id: 'from prepare' },
  ],
}
const NOT_ON = 'This key can only propose. An admin turns on "Let it act on its own" for it on the Team page. Until then, a person drops the clip on the Content page.'
const NOT_TICKED = 'This key may not drop videos. An admin ticks "Drop videos" for it on the Team page, under its limits. Until then, a person drops the clip on the Content page.'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const clip = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n)

const RATIOS = [
  { key: '9:16', ratio: 1080 / 1920 },
  { key: '4:5', ratio: 1080 / 1350 },
]

/** '9:16', '4:5', or '' when the shape is neither. */
export function aspectOf(width, height) {
  const w = Number(width)
  const h = Number(height)
  if (!Number.isFinite(w) || !Number.isFinite(h) || w < 2 || h < 2) return ''
  const ratio = w / h
  const hit = RATIOS.find((item) => Math.abs(ratio - item.ratio) <= 0.02)
  return hit ? hit.key : ''
}

function u32(bytes, i) {
  return ((bytes[i] << 24) | (bytes[i + 1] << 16) | (bytes[i + 2] << 8) | bytes[i + 3]) >>> 0
}

function fourcc(bytes, i) {
  return String.fromCharCode(bytes[i], bytes[i + 1], bytes[i + 2], bytes[i + 3])
}

function walk(bytes, start, end, visit) {
  let i = start
  while (i + 8 <= end) {
    let size = u32(bytes, i)
    const type = fourcc(bytes, i + 4)
    let header = 8
    if (size === 1) {
      if (i + 16 > end) return
      size = u32(bytes, i + 8) * 4294967296 + u32(bytes, i + 12)
      header = 16
    } else if (size === 0) {
      size = end - i
    }
    if (!Number.isFinite(size) || size < header || i + size > end) return
    visit(type, i + header, i + size)
    i += size
  }
}

function readMvhd(bytes, start, end) {
  if (end - start < 20) return null
  const version = bytes[start]
  if (version !== 0 && version !== 1) return null
  const timescaleAt = start + 4 + (version === 0 ? 8 : 16)
  const durationAt = timescaleAt + 4
  if (durationAt + (version === 0 ? 4 : 8) > end) return null
  const timescale = u32(bytes, timescaleAt)
  if (!timescale) return null
  const duration = version === 0 ? u32(bytes, durationAt) : u32(bytes, durationAt) * 4294967296 + u32(bytes, durationAt + 4)
  return duration / timescale
}

function readTkhd(bytes, start, end) {
  if (end - start < 84) return null
  const version = bytes[start]
  if (version !== 0 && version !== 1) return null
  const width = u32(bytes, end - 8) / 65536
  const height = u32(bytes, end - 4) / 65536
  if (width < 2 || height < 2) return null
  return { width: Math.round(width), height: Math.round(height) }
}

function moovFacts(bytes, start, end) {
  let duration = null
  let dims = null
  walk(bytes, start, end, (type, a, b) => {
    if (type === 'mvhd' && duration == null) duration = readMvhd(bytes, a, b)
    if (type === 'trak') {
      walk(bytes, a, b, (inner, c, d) => {
        if (inner !== 'tkhd') return
        const box = readTkhd(bytes, c, d)
        if (box && (!dims || box.width * box.height > dims.width * dims.height)) dims = box
      })
    }
  })
  if (duration == null || !dims) return null
  return { ...dims, duration }
}

function scanMoov(bytes) {
  let found = null
  for (let i = 4; i + 8 < bytes.length; i += 1) {
    if (fourcc(bytes, i) !== 'moov') continue
    const size = u32(bytes, i - 4)
    if (size < 16 || i - 4 + size > bytes.length) continue
    const facts = moovFacts(bytes, i + 4, i - 4 + size)
    if (facts) found = facts
  }
  return found
}

const MP4_BRANDS = new Set(['isom', 'iso2', 'iso5', 'iso6', 'mp41', 'mp42', 'avc1', 'dash', 'M4V '])

function isMp4Start(bytes) {
  if (!bytes || bytes.length < 12 || fourcc(bytes, 4) !== 'ftyp') return false
  const size = u32(bytes, 0)
  if (size < 16 || size > bytes.length) return false
  for (let i = 8; i + 4 <= size; i += 4) {
    const brand = fourcc(bytes, i)
    if (MP4_BRANDS.has(brand) || brand.startsWith('mp4')) return true
  }
  return false
}

/**
 * What an MP4's own header says: { width, height, duration } or { problem }.
 * `head` is the start of the file. `tail` is the end, for a file whose
 * moov atom sits there. Either window may be the whole file.
 */
export function inspectMp4(head, tail = null) {
  if (!isMp4Start(head)) return { problem: 'That file is not an MP4.' }
  let facts = null
  walk(head, 0, head.length, (type, start, end) => {
    if (type === 'moov' && !facts) facts = moovFacts(head, start, end)
  })
  if (!facts && tail && tail.length) facts = scanMoov(tail)
  if (!facts) facts = scanMoov(head)
  if (!facts) return { problem: 'The clip’s length and shape could not be read. Export the MP4 with the header at the front (fast start) and try again.' }
  return { width: facts.width, height: facts.height, duration: facts.duration }
}

function fileNameOf(raw) {
  const base = String(raw || '').split(/[/\\]/).pop() || ''
  const name = base.replace(/\s+/g, ' ').trim()
  if (!name || name.length > 120 || !/\.mp4$/i.test(name) || /[\\/]/.test(name)) return ''
  return name
}

function contentTypeOf(raw) {
  return String(raw || '').split(';')[0].trim().toLowerCase()
}

/**
 * What is wrong with a prepare request, or '' when it may have an upload URL.
 * Does not look at the file. Confirm reads the file.
 */
export function videoRequestProblem({ fileName, contentType, sizeBytes, width, height }) {
  if (!fileNameOf(fileName)) return 'file_name has to be an .mp4 name, 120 characters at most.'
  if (contentTypeOf(contentType) !== 'video/mp4') return 'content_type has to be video/mp4.'
  const size = Number(sizeBytes)
  if (!Number.isInteger(size) || size < 1) return 'size_bytes has to be the file’s size in bytes.'
  if (size > MAX_VIDEO_BYTES) return `That video is over ${Math.round(MAX_VIDEO_BYTES / (1024 * 1024))} MB. Export it smaller. A clip of about 15 seconds at 1080p fits.`
  const w = Number(width)
  const h = Number(height)
  if (!Number.isInteger(w) || !Number.isInteger(h)) return 'width and height have to be whole numbers of pixels.'
  if (!aspectOf(w, h)) return 'The shape has to be 9:16 (1080 × 1920) or 4:5 (1080 × 1350).'
  return ''
}

function mayDrop(key) {
  const powers = handsPowers(key)
  if (!powers.acting) return { status: 403, body: { error: NOT_ON, you_can_act: false, you_may: { drop_videos: false } } }
  if (!powers.drop_videos) return { status: 403, body: { error: NOT_TICKED, you_may: { drop_videos: false } } }
  return null
}

async function changesUsed(supabase, bot, now) {
  const dayAgo = new Date(now.getTime() - 86400000).toISOString()
  const mine = await supabase.from('bot_actions').select('kind, status').eq('bot', bot).gte('created_at', dayAgo)
  if (mine.error) throw new Error(mine.error.message)
  return (mine.data || []).filter(spendsAChange).length
}

async function signUpload({ supabase, env, call, path }) {
  const base = String(env?.('SUPABASE_URL') || '').replace(/\/$/, '')
  const serviceKey = String(env?.('SUPABASE_SERVICE_ROLE_KEY') || '')
  if (base && serviceKey && call) {
    try {
      const signPath = path.split('/').map((part) => encodeURIComponent(part)).join('/')
      const res = await call(`${base}/storage/v1/object/upload/sign/client-files/${signPath}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${serviceKey}`, apikey: serviceKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ expiresIn: UPLOAD_MINUTES * 60 }),
      })
      const data = await res.json().catch(() => null)
      const raw = data && (data.signedUrl || data.signedURL || data.url)
      if (res.ok && raw) {
        const text = String(raw)
        return text.startsWith('http') ? text : `${base}/storage/v1${text.startsWith('/') ? '' : '/'}${text}`
      }
    } catch {
      // The storage client below is the same signature.
    }
  }
  const signed = await supabase.storage.from(BUCKET).createSignedUploadUrl(path)
  if (signed?.error || !signed?.data?.signedUrl) return ''
  return String(signed.data.signedUrl)
}

async function objectMeta(supabase, path) {
  const slash = path.lastIndexOf('/')
  const folder = slash >= 0 ? path.slice(0, slash) : ''
  const name = path.slice(slash + 1)
  const listed = await supabase.storage.from(BUCKET).list(folder, { limit: 100, search: name })
  if (listed?.error) return { error: clip(listed.error.message || listed.error, 200) }
  const row = (listed?.data || []).find((item) => item.name === name)
  if (!row) return { missing: true }
  const size = Number(row.metadata?.size ?? row.metadata?.contentLength)
  const type = contentTypeOf(row.metadata?.mimetype || row.metadata?.contentType || '')
  return { size, type }
}

async function toBytes(data) {
  if (!data) return null
  if (data instanceof Uint8Array) return data
  if (typeof data.arrayBuffer === 'function') return new Uint8Array(await data.arrayBuffer())
  return null
}

function publicObjectUrl(base, path) {
  const encoded = path.split('/').map((part) => encodeURIComponent(part)).join('/')
  return `${base}/storage/v1/object/public/client-files/${encoded}`
}

async function readWindows({ supabase, env, call, path, size }) {
  const base = String(env?.('SUPABASE_URL') || '').replace(/\/$/, '')
  const headLen = 1024 * 1024
  const tailLen = 4 * 1024 * 1024
  if (base && call && size > headLen + tailLen) {
    try {
      const url = publicObjectUrl(base, path)
      const headRes = await call(url, { method: 'GET', headers: { Range: `bytes=0-${headLen - 1}` } })
      const tailStart = Math.max(0, size - tailLen)
      const tailRes = await call(url, { method: 'GET', headers: { Range: `bytes=${tailStart}-${size - 1}` } })
      if (headRes?.status === 206 && tailRes?.status === 206) {
        return { head: new Uint8Array(await headRes.arrayBuffer()), tail: new Uint8Array(await tailRes.arrayBuffer()) }
      }
    } catch {
      // The full download below covers a bucket that ignored Range.
    }
  }
  const got = await supabase.storage.from(BUCKET).download(path)
  if (got?.error || !got?.data) return null
  const bytes = await toBytes(got.data)
  if (!bytes) return null
  return { head: bytes, tail: null }
}

async function removeObject(supabase, path) {
  await supabase.storage.from(BUCKET).remove([path]).catch(() => {})
}

/**
 * prepare_video_drop or confirm_video_drop.
 * Returns { status, body }.
 */
export async function videoDropActions({ supabase, action, body, bot, key, client, env = () => '', call, now = new Date() }) {
  const refused = mayDrop(key)
  if (refused) return refused
  if (client.paused_at) return { status: 400, body: { error: `${client.name} is paused, so a clip is not dropped for them.` } }

  if (action === 'prepare_video_drop') return prepare({ supabase, body, bot, key, client, env, call, now })
  if (action === 'confirm_video_drop') return confirm({ supabase, body, bot, key, client, env, call, now })
  return { status: 400, body: { error: 'Unknown video action.' } }
}

async function prepare({ supabase, body, bot, key, client, env, call, now }) {
  const fileName = fileNameOf(body.file_name)
  const problem = videoRequestProblem({ fileName, contentType: body.content_type, sizeBytes: body.size_bytes, width: body.width, height: body.height })
  if (problem) return { status: 400, body: { error: problem } }

  const limits = handsLimits(key)
  const used = await changesUsed(supabase, bot, now)
  if (used >= limits.max_per_day) {
    return { status: 429, body: { error: `You have made ${limits.max_per_day} changes in the last day, which is your limit. Nothing was uploaded.`, changes_left_today: 0 } }
  }

  const open = await supabase.from('bot_video_uploads').select('id, expires_at, status').eq('bot', bot).eq('status', 'pending')
  if (open.error) throw new Error(open.error.message)
  const pending = (open.data || []).filter((row) => String(row.expires_at) > now.toISOString())
  if (pending.length >= MAX_PENDING) {
    return { status: 429, body: { error: `You already have ${MAX_PENDING} video uploads waiting. Confirm one, or wait ${UPLOAD_MINUTES} minutes and start again.` } }
  }

  let stamp = now.getTime()
  let path = ''
  for (let n = 0; n < 8; n += 1) {
    path = videoPath(client.id, fileName, stamp)
    const taken = await supabase.from('client_files').select('id').eq('storage_path', path).maybeSingle()
    if (taken.error) throw new Error(taken.error.message)
    const pendingPath = await supabase.from('bot_video_uploads').select('id, status').eq('storage_path', path)
    if (pendingPath.error) throw new Error(pendingPath.error.message)
    const busy = (pendingPath.data || []).some((item) => item.status !== 'refused')
    if (!taken.data && !busy) break
    stamp += 1
  }

  if (isDryRun(body.dry_run)) {
    return { status: 200, body: { dry_run: true, path, note: 'Checked and nothing was stored.' } }
  }

  const id = crypto.randomUUID()
  const expires = new Date(now.getTime() + UPLOAD_MINUTES * 60 * 1000)
  const note = clip(body.note, 300) || null
  const saved = await supabase.from('bot_video_uploads').insert({
    id,
    bot,
    client_id: client.id,
    storage_path: path,
    file_name: fileName,
    content_type: 'video/mp4',
    size_bytes: Number(body.size_bytes),
    width: Number(body.width),
    height: Number(body.height),
    note,
    status: 'pending',
    expires_at: expires.toISOString(),
  })
  if (saved.error) throw new Error(saved.error.message)

  const signedUrl = await signUpload({ supabase, env, call, path })
  if (!signedUrl) {
    await supabase.from('bot_video_uploads').update({ status: 'refused' }).eq('id', id)
    return { status: 502, body: { error: 'The CRM could not prepare an upload address. Nothing was stored.' } }
  }

  return {
    status: 200,
    body: {
      upload_id: id,
      path,
      signed_url: signedUrl,
      expires_at: expires.toISOString(),
      content_type: 'video/mp4',
      put: 'PUT the raw MP4 bytes to signed_url. Header Content-Type: video/mp4. Do not send the file to this door.',
      note: `Nothing is on the board yet. PUT the file, then call confirm_video_drop with this upload_id within ${UPLOAD_MINUTES} minutes.`,
    },
  }
}

async function confirm({ supabase, body, bot, key, client, env, call, now }) {
  const uploadId = String(body.upload_id || '').trim()
  if (!UUID.test(uploadId)) return { status: 400, body: { error: 'upload_id has to be the id prepare_video_drop returned.' } }

  const found = await supabase.from('bot_video_uploads').select('id, bot, client_id, storage_path, file_name, content_type, size_bytes, width, height, note, status, expires_at').eq('id', uploadId).maybeSingle()
  if (found.error) throw new Error(found.error.message)
  const row = found.data
  if (!row || row.bot !== bot) return { status: 404, body: { error: 'No upload with that id for this key.' } }
  if (row.client_id !== client.id) return { status: 400, body: { error: 'client_id does not match the upload. Use the same client as prepare_video_drop.' } }
  if (row.status === 'confirmed') return { status: 400, body: { error: 'That upload was already confirmed. It is already on the board.' } }
  if (row.status !== 'pending') return { status: 400, body: { error: 'That upload is no longer open. Start again with prepare_video_drop.' } }
  if (isDryRun(body.dry_run)) {
    return { status: 200, body: { dry_run: true, upload_id: uploadId, note: 'Checked and nothing was written.' } }
  }
  if (String(row.expires_at) <= now.toISOString()) {
    await removeObject(supabase, row.storage_path)
    await supabase.from('bot_video_uploads').update({ status: 'refused' }).eq('id', row.id).eq('status', 'pending')
    return { status: 400, body: { error: `That upload address expired. Start again with prepare_video_drop. The file was not kept.` } }
  }

  const limits = handsLimits(key)
  const used = await changesUsed(supabase, bot, now)
  if (used >= limits.max_per_day) {
    await removeObject(supabase, row.storage_path)
    await supabase.from('bot_video_uploads').update({ status: 'refused' }).eq('id', row.id).eq('status', 'pending')
    return { status: 429, body: { error: `You have made ${limits.max_per_day} changes in the last day, which is your limit. The clip was not added. Start again with prepare_video_drop once a change has aged out.`, changes_left_today: 0 } }
  }

  const meta = await objectMeta(supabase, row.storage_path)
  if (meta.error) return { status: 502, body: { error: `The file could not be checked: ${meta.error}` } }
  if (meta.missing) return { status: 400, body: { error: 'The file is not there yet. PUT it to the signed_url from prepare_video_drop, then confirm.' } }
  if (!Number.isFinite(meta.size) || meta.size !== Number(row.size_bytes)) {
    await removeObject(supabase, row.storage_path)
    return { status: 400, body: { error: `The file that landed is ${Number.isFinite(meta.size) ? meta.size : 'an unknown number of'} bytes. prepare_video_drop was told ${row.size_bytes}. Start again with the real size.` } }
  }
  if (meta.type !== 'video/mp4') {
    await removeObject(supabase, row.storage_path)
    return { status: 400, body: { error: 'The file that landed is not video/mp4. PUT it with Content-Type: video/mp4, or start again.' } }
  }

  const windows = await readWindows({ supabase, env, call, path: row.storage_path, size: meta.size })
  if (!windows) return { status: 502, body: { error: 'The file could not be read back. Nothing was added to the board.' } }
  const seen = inspectMp4(windows.head, windows.tail)
  if (seen.problem) {
    await removeObject(supabase, row.storage_path)
    return { status: 400, body: { error: seen.problem } }
  }
  const aspect = aspectOf(seen.width, seen.height)
  if (!aspect) {
    await removeObject(supabase, row.storage_path)
    return { status: 400, body: { error: `The clip is ${seen.width} × ${seen.height}. It has to be 9:16 (1080 × 1920) or 4:5 (1080 × 1350).` } }
  }
  if (seen.duration > MAX_VIDEO_SECONDS) {
    await removeObject(supabase, row.storage_path)
    return { status: 400, body: { error: `The clip is ${Math.round(seen.duration)} seconds. Keep it to about ${MAX_VIDEO_SECONDS} seconds. About 15 seconds is the usual length.` } }
  }

  const fileRow = {
    client_id: client.id,
    file_name: row.file_name,
    file_type: 'video/mp4',
    file_size: meta.size,
    storage_path: row.storage_path,
    description: 'Ad video',
    uploaded_by: bot,
    drop_note: row.note || null,
    made_by_bot: bot,
    date_uploaded: now.toISOString(),
  }
  const already = await supabase.from('client_files').select('id').eq('client_id', client.id).eq('storage_path', row.storage_path).maybeSingle()
  if (already.error) throw new Error(already.error.message)
  if (already.data) {
    await supabase.from('bot_video_uploads').update({ status: 'confirmed' }).eq('id', row.id).eq('status', 'pending')
    return { status: 400, body: { error: 'That upload was already confirmed. It is already on the board.' } }
  }
  const inserted = await supabase.from('client_files').insert(fileRow)
  if (inserted.error) {
    await removeObject(supabase, row.storage_path)
    await supabase.from('bot_video_uploads').update({ status: 'refused' }).eq('id', row.id).eq('status', 'pending')
    throw new Error(inserted.error.message)
  }

  const before = { on_the_board: false }
  const after = {
    on_the_board: true,
    storage_path: row.storage_path,
    file_name: row.file_name,
    file_size: meta.size,
    width: seen.width,
    height: seen.height,
    duration_seconds: Math.round(seen.duration * 10) / 10,
    uploaded_by: bot,
  }
  const logged = await supabase.from('bot_actions').insert({
    client_id: client.id,
    bot,
    kind: 'drop_video',
    platform: 'crm',
    level: 'video',
    object_id: row.storage_path,
    object_name: row.file_name,
    before,
    after,
    summary: `Dropped ${row.file_name} for ${client.name}.`,
    why: row.note,
    status: 'done',
  })
  if (logged.error) {
    await supabase.from('client_files').delete().eq('client_id', client.id).eq('storage_path', row.storage_path)
    await removeObject(supabase, row.storage_path)
    await supabase.from('bot_video_uploads').update({ status: 'refused' }).eq('id', row.id).eq('status', 'pending')
    throw new Error(logged.error.message)
  }

  const marked = await supabase.from('bot_video_uploads').update({ status: 'confirmed' }).eq('id', row.id).eq('status', 'pending')
  if (marked.error) throw new Error(marked.error.message)

  return {
    status: 200,
    body: {
      dropped: true,
      upload_id: row.id,
      storage_path: row.storage_path,
      file_name: row.file_name,
      width: seen.width,
      height: seen.height,
      aspect,
      duration_seconds: after.duration_seconds,
      changes_left_today: Math.max(0, limits.max_per_day - used - 1),
      note: 'On the Content page as a clip this key dropped. The video sweep sends it to Meta, then the words are written, the same as a clip a person dropped. This call did not publish it.',
    },
  }
}

/**
 * Whether a drop can still be taken off the board. publishedIds are Meta
 * video ids already on a published ad.
 */
export function videoDropUndo({ publishedIds = [] } = {}) {
  if ((publishedIds || []).filter(Boolean).length) {
    return { ok: false, error: 'This clip has already been published, so it stays.' }
  }
  return { ok: true }
}

/**
 * Takes a dropped clip off the board before it is published: the client_files
 * row, the bucket object, and an ad_videos row the sweep may already have
 * written. Refuses once a published ad points at the clip.
 */
export async function removeVideoDrop({ supabase, clientId, storagePath }) {
  const path = String(storagePath || '')
  if (!clientId || !path || path.startsWith('drive:')) return { ok: false, error: 'There is no clip to take off the board.' }
  const videos = await supabase.from('ad_videos').select('meta_video_id').eq('client_id', clientId).eq('storage_path', path)
  if (videos.error) return { ok: false, error: 'The clip could not be checked. It was left as it is.' }
  const ids = (videos.data || []).map((row) => row.meta_video_id).filter(Boolean)
  let published = []
  if (ids.length) {
    const pubs = await supabase.from('published_ads').select('video_id').eq('client_id', clientId).in('video_id', ids)
    if (pubs.error) return { ok: false, error: 'The clip could not be checked. It was left as it is.' }
    published = pubs.data || []
  }
  const judged = videoDropUndo({ publishedIds: published.map((row) => row.video_id) })
  if (!judged.ok) return judged
  const removed = await supabase.from('client_files').delete().eq('client_id', clientId).eq('storage_path', path)
  if (removed.error) return { ok: false, error: 'The clip could not be taken off the board.' }
  await removeObject(supabase, path)
  await supabase.from('ad_videos').delete().eq('client_id', clientId).eq('storage_path', path)
  return { ok: true }
}
