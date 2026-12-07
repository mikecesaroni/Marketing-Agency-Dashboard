// Drive folders the CRM creates for a client, and the message a person copies
// to send them the link.
//
// Pure decisions. The edge function (supabase/functions/drive-folders) does
// the Drive calls. scripts/check-drive-folders.mjs runs this file in Node.
//
// The write happens with the same service account the read functions already
// use (GOOGLE_SERVICE_ACCOUNT_JSON). This file does not sign a token and does
// not store one. The read functions stay on drive.readonly. The write
// function asks for the drive scope on its own token.
//
// Sending the message is off. clientMessageDecision never says send, even
// when a stored switch is on. A person copies the words. Nothing here emails
// or texts.

import { DRIVE_ID } from './driveTree.js'

/** The scope the write function asks for. The read functions do not use this. */
export const WRITE_SCOPE = 'https://www.googleapis.com/auth/drive'

/** Subfolders under "<Business> - Media". */
export const SUBFOLDERS = ['Logos', 'Job Photos', 'Videos', 'Docs']

/** How long a "creating" row may sit before another try may take it over. */
export const STALE_MS = 2 * 60 * 1000

/** A client form token: 64 hex characters (supabase/ghl-setup.sql). */
export const ONBOARDING_TOKEN = /^[0-9a-f]{64}$/i

const FOLDER_MIME = 'application/vnd.google-apps.folder'

/**
 * The client message, exactly as approved. Merge fields stay as braces until
 * fillDriveMessage runs. Line breaks are part of the wording.
 */
export const DRIVE_CLIENT_MESSAGE = [
  'Hey {first_name}! We set up a shared Google Drive folder for {business}: {drive_link}',
  '',
  "Please drop in everything you've got: your logo, photos of jobs, your team and trucks, before-and-afters, and any videos (phone video is perfect). Real photos make your ads perform way better than stock.",
  '',
  "Keep adding new job photos and videos there as you go, and we'll turn them into fresh ads and posts. Anyone with the link can add files, so no login is needed.",
].join('\n')

/** The last sentence. View-only sharing makes this untrue. The words stay. */
export const DRIVE_LINK_LAST_SENTENCE = 'Anyone with the link can add files, so no login is needed.'

/**
 * Shown to staff when the sharing setting is view-only. The message is not
 * rewritten. The client still sees the approved words.
 */
export const VIEW_ONLY_WARNING =
  'The last sentence says anyone with the link can add files. Link sharing is view-only, so that sentence no longer holds. The message was not changed.'

const put = (text, key, value) => text.split(key).join(value)

/**
 * The message with the three fields filled. Sharing does not change the
 * words: a view-only folder still gets this text, and staff see the warning
 * beside it.
 *
 * first_name empty becomes "there" ("Hey there!"). business empty becomes
 * "your business".
 */
export function fillDriveMessage({ first_name, business, drive_link } = {}) {
  const name = String(first_name || '').trim() || 'there'
  const biz = String(business || '').trim() || 'your business'
  const link = String(drive_link || '').trim()
  return put(put(put(DRIVE_CLIENT_MESSAGE, '{first_name}', name), '{business}', biz), '{drive_link}', link)
}

/**
 * Whether the CRM should email or text the message. Always no. The stored
 * switch can be read, and it still does not send.
 */
export function clientMessageDecision() {
  return { send: false, reason: 'Sending to clients is off. Nothing is emailed or texted.' }
}

/** "<Business> - Media", with controls and slashes taken out. */
export function mediaFolderName(business) {
  let clean = ''
  for (const ch of String(business || '')) {
    const code = ch.codePointAt(0)
    clean += code < 32 || ch === '\\' || ch === '/' ? ' ' : ch
  }
  clean = clean.replace(/\s+/g, ' ').trim().slice(0, 140)
  return `${clean || 'Client'} - Media`
}

/** The link a client opens. */
export function folderUrl(id) {
  return `https://drive.google.com/drive/folders/${id}?usp=sharing`
}

/**
 * writer for "anyone with the link can edit" (the default). reader only when
 * the setting is exactly "view". Anything else stays on edit.
 */
export function linkRole(sharing) {
  return sharing === 'view' ? 'reader' : 'writer'
}

/** The permission body Drive is given. Not listed in search. */
export function anyonePermission(sharing) {
  return { type: 'anyone', role: linkRole(sharing), allowFileDiscovery: false }
}

/** Subfolder names that are not already there. */
export function missingSubfolders(existingNames) {
  const have = new Set((existingNames || []).map((n) => String(n)))
  return SUBFOLDERS.filter((n) => !have.has(n))
}

/**
 * What ensure should do for one client.
 *
 * link: a folder is already on the client, or this job already made one.
 *       Never make a second.
 * wait: another try is in the middle of making it.
 * create / takeover: make one, or take a failed or stale try.
 */
export function planEnsure({ driveFolderId, job, now = Date.now() }) {
  const existing = String(driveFolderId || '').trim()
  if (DRIVE_ID.test(existing)) return { kind: 'link', folderId: existing, reason: 'already linked' }
  const made = String(job?.folder_id || '').trim()
  if (DRIVE_ID.test(made)) return { kind: 'link', folderId: made, reason: 'job already made one' }
  if (!job) return { kind: 'create' }
  if (job.status === 'creating') {
    const started = Date.parse(job.started_at || '')
    if (Number.isFinite(started) && now - started < STALE_MS) return { kind: 'wait' }
    return { kind: 'takeover' }
  }
  if (job.status === 'failed' || job.status === 'skipped' || job.status === 'created') return { kind: 'takeover' }
  return { kind: 'create' }
}

/**
 * Whether a Bot may save this folder id onto the client.
 * same: already that folder. share only, no new log row.
 * refuse: a different folder is already there and replace is not true.
 * save: write it.
 */
export function planLink({ currentId, nextId, replace }) {
  const current = String(currentId || '').trim()
  const next = String(nextId || '').trim()
  if (!DRIVE_ID.test(next)) return { kind: 'refuse', error: 'That link is not a Google Drive folder.' }
  if (current === next) return { kind: 'same', folderId: next }
  if (current && replace !== true) {
    return {
      kind: 'refuse',
      error: 'This client already has a Drive folder linked. Pass replace: true to change it. The current link was left as it is.',
    }
  }
  return { kind: 'save', folderId: next, previous: current }
}

/**
 * A folder id from an https://drive.google.com folder link only.
 * A bare id, a file link, and any other host are refused.
 */
export function folderIdFromUrl(input) {
  const raw = String(input || '').trim()
  let url
  try {
    url = new URL(raw)
  } catch {
    return ''
  }
  if (url.protocol !== 'https:' || url.hostname !== 'drive.google.com') return ''
  const fromPath = url.pathname.match(/\/folders\/([A-Za-z0-9_-]{16,80})/)
  const id = fromPath ? fromPath[1] : String(url.searchParams.get('id') || '')
  return DRIVE_ID.test(id) ? id : ''
}

const SECRET_KEY = /refresh_token|access_token|client_secret|private_key|id_token/i

/** Drops secret-shaped keys and redacts tokens in strings. */
export function scrub(value) {
  if (Array.isArray(value)) return value.map(scrub)
  if (value && typeof value === 'object') {
    const out = {}
    for (const [key, item] of Object.entries(value)) {
      if (SECRET_KEY.test(key)) continue
      out[key] = scrub(item)
    }
    return out
  }
  if (typeof value === 'string') {
    return value
      .replace(/ya29\.[A-Za-z0-9_-]+/g, '[redacted]')
      .replace(/-----BEGIN[\s\S]*?-----END[^\n-]*-----/g, '[redacted]')
  }
  return value
}

/** A Drive error safe to show. Tokens are taken out. */
export function publicDriveError(message) {
  return String(scrub(String(message || 'Drive refused the request.'))).slice(0, 300)
}

/**
 * The same, with the storage-quota failure said in plain words. A service
 * account has no My Drive of its own. The parent has to be a Shared Drive
 * (or a folder in one) with the service account as a Content manager.
 */
export function driveFailure(message) {
  const text = publicDriveError(message)
  if (/storageQuotaExceeded|storage quota|do not have storage quota/i.test(String(message || '') + text)) {
    return 'Google refused because this service account has no Drive storage of its own. Put the parent folder in a Shared Drive, add the service account as a Content manager, and try again.'
  }
  return text
}

export function isFolderMime(mime) {
  return mime === FOLDER_MIME
}

export { FOLDER_MIME }
