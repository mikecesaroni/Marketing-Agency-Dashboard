// Files for a client's Meta media library: pictures and a video, checked
// before anything is sent to an ad account.
//
// Used by the Bot door (supabase/functions/bot-door/mediaActions.js) and by
// meta-publish, which is the only place that talks to Meta. Both run the
// same checks, so a signed-in person and a Bot are held to the same caps.
//
// Caps, stated once:
//   6 files in one call.
//   A picture is a PNG or a JPEG, 8 MB at most, 600 pixels on each side at
//   least. 1080 x 1350 and 1080 x 1920 are the usual sizes, not the only ones.
//   A video is an https address only (a drive_file download link is one).
//   It is not sent as bytes. 400 MB when the address says how big it is.
//   A drive_file link is still accepted when it does not say, because that
//   link is one file the CRM already granted and Meta downloads it. An
//   address that says it is a video but not how big is accepted too, and
//   Meta's own limit applies.
//
// Plain JavaScript. No token, no ad account, no upload.

/** How many files one call may carry. */
export const MAX_FILES = 6
/** The most one picture may weigh. Same ceiling as a static a Bot hands in. */
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024
/** The most a video may weigh when its address says the size. */
export const MAX_VIDEO_BYTES = 400 * 1024 * 1024
/** Meta's practical floor for a picture that can run as an ad, on each side. */
export const MIN_SIDE = 600

const DRIVE_VIDEO = /^https:\/\/[^/\s]+\/functions\/v1\/drive-video\?t=[0-9a-f-]{36}$/i

const clip = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n)

/** A web address a file may be fetched from: https, a named public host. The URL, or null. */
export function safePublicUrl(raw) {
  let u
  try {
    u = new URL(String(raw || '').trim())
  } catch {
    return null
  }
  const host = u.hostname.toLowerCase()
  if (u.protocol !== 'https:' || u.username || u.password) return null
  if (!host.includes('.') || /^[0-9.]+$/.test(host) || host.includes(':') || host.startsWith('[')) return null
  if (/(^|\.)(localhost|local|internal|lan|home|corp|intranet)$/.test(host)) return null
  return u
}

/** The short-lived download link drive_file hands a Bot. */
export function isDriveVideoLink(raw) {
  return DRIVE_VIDEO.test(String(raw || ''))
}

/** The name the Media Library shows. The label, made safe, plus the type. */
export function libraryFileName(label, ext) {
  const slug = String(label || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'creative'
  const clean = ext === 'jpeg' ? 'jpg' : String(ext || 'png').replace(/[^a-z0-9]/g, '') || 'png'
  return `${slug}.${clean}`
}

/**
 * What a run of bytes is, when it is a PNG or a JPEG: { mime, ext, width, height }.
 * Null for anything else, including WebP. The PNG and JPEG walks match
 * sniffImage in the Bot door's dropActions.js.
 */
export function sniffPngJpeg(bytes) {
  const b = bytes
  if (!b || b.length < 30) return null
  const u16 = (i) => (b[i] << 8) | b[i + 1]
  const u32 = (i) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) {
    return { mime: 'image/png', ext: 'png', width: u32(16), height: u32(20) }
  }
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    let i = 2
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i += 1; continue }
      const m = b[i + 1]
      if (m === 0xff) { i += 1; continue }
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { mime: 'image/jpeg', ext: 'jpg', width: u16(i + 7), height: u16(i + 5) }
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue }
      i += 2 + u16(i + 2)
    }
  }
  return null
}

/** A picture this library will take, or the reason it will not. */
export function judgeImage(bytes) {
  if (!bytes || bytes.length > MAX_IMAGE_BYTES) return { error: 'That picture is over 8 MB. Export it smaller.' }
  const tag = (i) => (bytes.length >= i + 4 ? String.fromCharCode(bytes[i], bytes[i + 1], bytes[i + 2], bytes[i + 3]) : '')
  if (tag(0) === 'RIFF' && tag(8) === 'WEBP') return { error: 'WebP is not accepted. Export a PNG or a JPEG.' }
  const info = sniffPngJpeg(bytes)
  if (!info) return { error: 'It has to be a PNG or a JPEG.' }
  if (info.width < MIN_SIDE || info.height < MIN_SIDE) {
    return { error: `It is ${info.width} x ${info.height}. Each side needs ${MIN_SIDE} pixels at least. 1080 x 1350 and 1080 x 1920 are the usual sizes.` }
  }
  return info
}

/** The bytes a caller sent as base64 (a data: address is fine). { bytes } or { error }. */
export function decodeBase64(raw) {
  const text = String(raw || '').replace(/^data:[^,]*,/, '').replace(/\s+/g, '')
  if (!text) return { error: 'A picture needs a url or data.' }
  if (text.length > Math.ceil(MAX_IMAGE_BYTES / 3) * 4 + 4) return { error: 'That picture is over 8 MB. Export it smaller.' }
  let bin
  try {
    bin = atob(text)
  } catch {
    return { error: 'data has to be the picture’s bytes in base64.' }
  }
  if (bin.length > MAX_IMAGE_BYTES) return { error: 'That picture is over 8 MB. Export it smaller.' }
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i)
  return { bytes: out }
}

const cancel = (res) => res?.body?.cancel?.().catch(() => {})

/**
 * Fetches a public https address, following redirects by hand so each hop is
 * checked. range: true reads only the size and the type, and does not keep
 * the body. Otherwise the body is kept, up to maxBytes.
 */
async function fetchChecked(raw, call, { maxBytes = MAX_IMAGE_BYTES, range = false } = {}) {
  let url = safePublicUrl(raw)
  if (!url) return { error: 'The address has to be https, on a public site.' }
  for (let hop = 0; hop < 4; hop += 1) {
    const stop = new AbortController()
    const timer = setTimeout(() => stop.abort(), 20000)
    let res
    try {
      res = await call(url.href, {
        method: 'GET',
        redirect: 'manual',
        headers: range ? { Range: 'bytes=0-0' } : { Accept: 'image/*' },
        signal: stop.signal,
      })
    } catch {
      return { error: 'The file could not be fetched from that address.' }
    } finally {
      clearTimeout(timer)
    }
    if (res.status >= 300 && res.status < 400) {
      const next = res.headers.get('location')
      await cancel(res)
      url = next ? safePublicUrl(new URL(next, url).href) : null
      if (!url) return { error: 'That address sends on to somewhere a file cannot be fetched from.' }
      continue
    }
    if (!res.ok && res.status !== 206) {
      await cancel(res)
      return { error: `That address answered ${res.status}.` }
    }
    const type = String(res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase()
    const rangeHeader = String(res.headers.get('content-range') || '')
    const lenHeader = res.headers.get('content-length')
    const total = /\/(\d+)\s*$/.exec(rangeHeader)
    const length = total ? Number(total[1]) : lenHeader && /^\d+$/.test(lenHeader) ? Number(lenHeader) : null
    if (range) {
      await cancel(res)
      return { url: url.href, type, length }
    }
    if (length !== null && length > maxBytes) {
      await cancel(res)
      return { error: 'That picture is over 8 MB. Export it smaller.' }
    }
    const reader = res.body && res.body.getReader ? res.body.getReader() : null
    if (!reader) {
      const bytes = new Uint8Array(await res.arrayBuffer())
      if (bytes.length > maxBytes) return { error: 'That picture is over 8 MB. Export it smaller.' }
      return { url: url.href, type, bytes }
    }
    const parts = []
    let size = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.length
      if (size > maxBytes) {
        await reader.cancel().catch(() => {})
        return { error: 'That picture is over 8 MB. Export it smaller.' }
      }
      parts.push(value)
    }
    const bytes = new Uint8Array(size)
    let at = 0
    for (const p of parts) { bytes.set(p, at); at += p.length }
    return { url: url.href, type, bytes }
  }
  return { error: 'That address sends on too many times.' }
}

async function checkVideo(raw, call) {
  const peeked = await fetchChecked(raw, call, { range: true })
  if (peeked.error) return peeked
  if (peeked.length !== null && peeked.length > MAX_VIDEO_BYTES) return { error: 'That video is over 400 MB.' }
  const drive = isDriveVideoLink(peeked.url)
  const videoType = peeked.type.startsWith('video/')
  if (peeked.length === null && !drive && !videoType) {
    return { error: 'That address did not say how big the video is. Use a drive_file download link, or an address that sends the size.' }
  }
  if (peeked.type.startsWith('image/') || peeked.type.startsWith('text/') || peeked.type.includes('html')) {
    return { error: 'That address is not a video.' }
  }
  if (peeked.type && !videoType && peeked.type !== 'application/octet-stream' && peeked.type !== 'binary/octet-stream' && !drive) {
    return { error: 'That address is not a video.' }
  }
  return { url: peeked.url }
}

/** image or video, from an explicit type or from a video file name on the address. */
export function kindOf(raw) {
  const t = String(raw?.type || '').trim().toLowerCase()
  if (t === 'video' || t === 'image') return t
  if (/\.(mp4|mov|m4v|webm)(?:$|\?)/i.test(String(raw?.url || ''))) return 'video'
  return 'image'
}

/** One file, checked. { label, type, status: 'ready', url?, data?, ... } or status 'error'. */
export async function prepareOne(raw, call) {
  const label = clip(raw?.label ?? raw?.name, 80)
  const type = kindOf(raw)
  if (!label) return { label: '', type, status: 'error', error: 'Each file needs a label (or a name), up to 80 characters.' }
  if (type === 'video') {
    if (raw?.data) return { label, type, status: 'error', error: 'A video is sent as an https address (url), not as bytes. A drive_file download link is one.' }
    const url = String(raw?.url || '').trim()
    if (!url) return { label, type, status: 'error', error: 'A video needs a url: an https address, or a drive_file download link.' }
    const checked = await checkVideo(url, call)
    if (checked.error) return { label, type, status: 'error', error: checked.error }
    return { label, type, status: 'ready', url: checked.url }
  }
  const data = raw?.data ? String(raw.data) : ''
  const url = String(raw?.url || '').trim()
  if (data && url) return { label, type, status: 'error', error: 'Send a picture as url or as data, not both.' }
  if (!data && !url) return { label, type, status: 'error', error: 'A picture needs a url (https, including a drive_file link) or data (base64 PNG or JPEG).' }
  if (data) {
    const decoded = decodeBase64(data)
    if (decoded.error) return { label, type, status: 'error', error: decoded.error }
    const judged = judgeImage(decoded.bytes)
    if (judged.error) return { label, type, status: 'error', error: judged.error }
    return { label, type, status: 'ready', data, ext: judged.ext, mime: judged.mime, width: judged.width, height: judged.height }
  }
  const got = await fetchChecked(url, call, { maxBytes: MAX_IMAGE_BYTES })
  if (got.error) return { label, type, status: 'error', error: got.error }
  const judged = judgeImage(got.bytes)
  if (judged.error) return { label, type, status: 'error', error: judged.error }
  return { label, type, status: 'ready', url: got.url, ext: judged.ext, mime: judged.mime, width: judged.width, height: judged.height }
}

/**
 * The picture's bytes, after prepareOne has already said it is ready.
 * { bytes, ext, mime } or { error }. call is fetch.
 */
export async function imageBytes(file, call) {
  if (file?.data) {
    const decoded = decodeBase64(file.data)
    if (decoded.error) return decoded
    const judged = judgeImage(decoded.bytes)
    if (judged.error) return judged
    return { bytes: decoded.bytes, ext: judged.ext, mime: judged.mime }
  }
  const got = await fetchChecked(file?.url, call, { maxBytes: MAX_IMAGE_BYTES })
  if (got.error) return got
  const judged = judgeImage(got.bytes)
  if (judged.error) return judged
  return { bytes: got.bytes, ext: judged.ext, mime: judged.mime }
}

/** The whole list, or { error } when the list itself is not one this will take. */
export async function prepareFiles(list, call) {
  if (!Array.isArray(list) || list.length === 0) return { error: `files is needed: a list of { label, url or data }, ${MAX_FILES} at most.` }
  if (list.length > MAX_FILES) return { error: `Up to ${MAX_FILES} files in one call.` }
  const files = []
  for (const raw of list) files.push(await prepareOne(raw || {}, call))
  return { files }
}
