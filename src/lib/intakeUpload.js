// What the public form is allowed to upload.
//
// Logos, job photos and certificates stay small. A phone video can be large,
// and the signed upload is one request, so the cap is the size Supabase
// Storage accepts in a single put. The bucket is private. This file only
// decides yes or no; it never sees the bytes.

const MB = 1024 * 1024

const IMAGE_EXT = ['png', 'jpg', 'jpeg', 'heic', 'webp']
const LOGO_EXT = ['png', 'jpg', 'jpeg', 'heic', 'svg', 'pdf', 'ai', 'eps']
const COI_EXT = ['pdf', 'jpg', 'jpeg', 'png', 'heic']
const VIDEO_EXT = ['mp4', 'mov']

export const UPLOAD_RULES = {
  logo: { max: 8 * MB, ext: LOGO_EXT, label: 'a logo (PNG, JPG, HEIC, SVG, PDF, AI or EPS, up to 8 MB)' },
  photo: { max: 8 * MB, ext: IMAGE_EXT, label: 'a photo (PNG, JPG or HEIC, up to 8 MB)' },
  video: { max: 500 * MB, ext: VIDEO_EXT, label: 'a video (MP4 or MOV, up to 500 MB)' },
  coi: { max: 8 * MB, ext: COI_EXT, label: 'a certificate (PDF or a photo, up to 8 MB)' },
}

export function fileExt(name) {
  const parts = String(name || '').toLowerCase().split('.')
  return parts.length > 1 ? parts.pop() : ''
}

/** { ok, error }. error is a sentence a client can read. */
export function judgeUpload({ kind, fileName, byteSize } = {}) {
  const rule = UPLOAD_RULES[kind]
  if (!rule) return { ok: false, error: 'That kind of file is not accepted.' }
  const size = Number(byteSize)
  if (!Number.isFinite(size) || size <= 0) return { ok: false, error: 'That file is empty.' }
  if (size > rule.max) return { ok: false, error: `That file is too large. Send ${rule.label}.` }
  if (!rule.ext.includes(fileExt(fileName))) return { ok: false, error: `That file type is not accepted. Send ${rule.label}.` }
  return { ok: true }
}
