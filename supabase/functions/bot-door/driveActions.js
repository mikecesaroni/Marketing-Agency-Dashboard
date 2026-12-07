// The Bot door: a client's Google Drive footage, and the logo and colours
// the CRM already keeps.
//
// 2026-12-04: the Video Editor bot needs each active client's footage. The
// Drive folder is linked on the client, and the Studio already reads it
// through drive-assets. The door had no action for it.
//
// Folders the CRM creates (drive-folders) use this same service account, so
// a file in one of those folders is readable here. This file still only
// reads. The write scope stays in drive-folders.
//
// THREE CALLS, all behind the same key as everything else. None of them
// needs the hands turned on (they only read, the way ads and lead_forms do):
//
//   drive_files { client_id, folder_id?, page_token?, type? }
//                         one folder's files and subfolders.
//   drive_file  { client_id, file_id }
//                         a short-lived download link for one file that
//                         sits inside this client's folder.
//   brand       { client_id }
//                         the logo the Studio remembers, and the two brand
//                         colours from the onboarding form.
//
// THE DOOR STILL NEVER TALKS TO GOOGLE. Listing and the download link go to
// drive-assets, the function the Studio uses, which holds the service
// account. This file only decides whether the call is allowed and what of
// the answer a Bot is handed. The download link is one the CRM minted. It
// is not a Google login, and the Google token never comes back here.
//
// A PAUSED CLIENT IS LEFT ALONE. Footage is their property and a paused
// client is not being worked. The same line make_lead_form uses.
//
// Plain JavaScript with what it needs handed in, bundled into model.js
// (`npm run bot-model`) and run in Node by scripts/check-bot-door.mjs.

import { DRIVE_ID } from '../_shared/driveTree.js'

const clip = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n)

/** A colour the Studio can paint with, or '' when the form holds a description. */
export function hexColour(value) {
  const raw = String(value || '').trim()
  if (/^#[0-9a-f]{6}$/i.test(raw)) return raw.toUpperCase()
  if (/^[0-9a-f]{6}$/i.test(raw)) return `#${raw.toUpperCase()}`
  return ''
}

/**
 * The logo the Studio remembers (clients.logo_path): a Drive file, a file
 * in the client-files bucket, or null. Nothing else is invented.
 */
export function logoFrom(path, supabaseUrl) {
  const raw = String(path || '').trim()
  if (!raw) return null
  if (raw.startsWith('drive:')) {
    const id = raw.slice('drive:'.length)
    if (!DRIVE_ID.test(id)) return { where: 'drive', file_id: null, link: null, note: 'The Studio has a Drive logo saved, but the id is not one drive_file can use.' }
    return {
      where: 'drive',
      file_id: id,
      link: `https://drive.google.com/file/d/${id}/view`,
      note: 'The Studio remembers this file. drive_file downloads it when it is still inside their folder. The link above only opens it in Drive.',
    }
  }
  if (raw.includes('..') || raw.includes('\\') || /[\r\n]/.test(raw) || /^[a-z]+:/i.test(raw)) return null
  const base = String(supabaseUrl || '').replace(/\/$/, '')
  const encoded = raw.split('/').map((part) => encodeURIComponent(part)).join('/')
  return {
    where: 'files',
    path: raw,
    link: base ? `${base}/storage/v1/object/public/client-files/${encoded}` : null,
    note: 'A file in the CRM’s client-files bucket. The link is the file itself.',
  }
}

/** The two colour fields, as stored and as a hex when that is what was typed. */
export function coloursFrom(row) {
  const one = (value) => {
    const text = clip(value, 80)
    if (!text) return null
    const hex = hexColour(text)
    return hex ? { text, hex } : { text, hex: null }
  }
  return { primary: one(row?.brand_color_primary), secondary: one(row?.brand_color_secondary) }
}

const LEAK = /access_token|ya29\.|private_key|GOOGLE_SERVICE_ACCOUNT/i
const DOWNLOAD = /^https:\/\/[^/\s]+\/functions\/v1\/drive-video\?t=[0-9a-f-]{36}$/i

/** What a Bot is handed from a drive-assets answer. Refuses anything that looks like a Google login. */
export function driveAnswer(action, data) {
  const body = data && typeof data === 'object' ? data : {}
  if (LEAK.test(JSON.stringify(body))) return { error: 'The CRM refused to pass that answer on: it was not a plain file list.' }
  if (action === 'drive_files') {
    return {
      folder: body.folder || null,
      linked_folders: Array.isArray(body.linked_folders) ? body.linked_folders : [],
      files: Array.isArray(body.files) ? body.files : [],
      next_page_token: body.next_page_token || null,
      note: clip(body.note, 400) || 'Read only. Nothing in Drive was changed.',
    }
  }
  if (!DOWNLOAD.test(String(body.download_url || ''))) return { error: 'The CRM did not return a download link for that file.' }
  return {
    file: body.file || null,
    download_url: String(body.download_url),
    expires_at: body.expires_at || null,
    note: clip(body.note, 400) || 'Open the link to download the file. It works for a short time and then stops. It is not a Google login.',
  }
}

/**
 * drive_files, drive_file and brand.
 * ask(fn, body) calls one of the CRM's functions.
 */
export async function driveActions({ supabase, action, body, client, ask, supabaseUrl }) {
  const who = { id: client.id, name: client.name, paused: Boolean(client.paused_at) }
  if (client.paused_at) {
    return { status: 400, body: { error: `${client.name} is paused, so their Drive is not opened from here. A paused client is left alone.` } }
  }

  if (action === 'brand') {
    const { data, error } = await supabase.from('onboarding_intake').select('brand_color_primary, brand_color_secondary, has_logo').eq('client_id', client.id).maybeSingle()
    if (error) throw new Error(error.message)
    const colours = coloursFrom(data)
    const logo = logoFrom(client.logo_path, supabaseUrl)
    const said = clip(data?.has_logo, 80)
    const missing = !data ? `${client.name} has no onboarding form on file, so there are no brand colours to read.` : !colours.primary && !colours.secondary ? 'The onboarding form has no brand colour filled in.' : ''
    return {
      status: 200,
      body: {
        client: who,
        logo,
        colors: colours,
        logo_on_the_form: said || null,
        drive_linked: Boolean(client.drive_folder_id),
        note: ['Read only. The logo is the one the Ad Studio remembers for this client. The colours are the two they typed on the onboarding form (a hex when it is one, otherwise the words they used). Other logos may sit in their Drive folder: drive_files lists it.', missing].filter(Boolean).join(' '),
      },
    }
  }

  if (action === 'drive_files') {
    const payload = { action: 'browse', client_id: client.id }
    const folderId = String(body.folder_id || '').trim()
    const page = String(body.page_token || '').trim()
    const type = String(body.type || '').trim().toLowerCase()
    if (folderId) {
      if (!DRIVE_ID.test(folderId)) return { status: 400, body: { error: 'folder_id has to be a folder id from drive_files.' } }
      payload.folder_id = folderId
    }
    if (page) {
      if (page.length > 2000) return { status: 400, body: { error: 'page_token is not one drive_files returned.' } }
      payload.page_token = page
    }
    if (type) {
      if (type !== 'video' && type !== 'image') return { status: 400, body: { error: 'type is video or image, or leave it off to list every file. Folders are listed either way.' } }
      payload.type = type
    }
    const read = await ask('drive-assets', payload)
    if (!read.ok) return { status: /no Drive folder|not a folder|not inside|was not found/i.test(read.error) ? 400 : 502, body: { error: clip(read.error, 400) } }
    const shaped = driveAnswer('drive_files', read.data)
    if (shaped.error) return { status: 502, body: { error: shaped.error } }
    return { status: 200, body: { client: who, ...shaped } }
  }

  const fileId = String(body.file_id || '').trim()
  if (!DRIVE_ID.test(fileId)) return { status: 400, body: { error: 'file_id is needed: a file id from drive_files. Folders are opened with drive_files, not downloaded.' } }
  const read = await ask('drive-assets', { action: 'download', client_id: client.id, file_id: fileId })
  if (!read.ok) return { status: /not in a Drive folder|not a file|was not found|no Drive folder/i.test(read.error) ? 400 : 502, body: { error: clip(read.error, 400) } }
  const shaped = driveAnswer('drive_file', read.data)
  if (shaped.error) return { status: 502, body: { error: shaped.error } }
  return { status: 200, body: { client: who, ...shaped } }
}
