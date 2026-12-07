import { supabase } from './supabaseClient'
import { readFunctionError } from './functionError'

// The browser side of drive-folders. The function holds the service account.
// This file only asks it to act.

async function call(body) {
  const { data, error } = await supabase.functions.invoke('drive-folders', { body })
  if (error) {
    const { status, detail } = await readFunctionError(error)
    if (!status || status === 404) {
      throw new Error('Could not reach the Drive folder function. Deploy drive-folders in Supabase and try again.')
    }
    throw new Error(detail || 'The Drive folder request failed.')
  }
  if (data?.error) throw new Error(data.error)
  return data
}

export function driveFolderStatus() {
  return call({ action: 'status' })
}

export function setDriveParent(folderId) {
  return call({ action: 'set_parent', folder_id: folderId })
}

export function setDriveSharing(sharing) {
  return call({ action: 'set_sharing', sharing })
}

/** The form's own token. Makes a folder for that client only. */
export function ensureDriveFolder(token) {
  return call({ action: 'ensure', token })
}

/**
 * Open the client's linked folder for anyone with the link, using the
 * current setting (edit, or view). The link stays even when Drive says no.
 */
export function applyDriveSharing(clientId, folderId) {
  return call({ action: 'share', client_id: clientId, ...(folderId ? { folder_id: folderId } : {}) })
}

export function previewDriveBackfill() {
  return call({ action: 'backfill' })
}

export function runDriveBackfill() {
  return call({ action: 'backfill', confirm: true })
}
