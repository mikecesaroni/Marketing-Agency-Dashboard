// Whether a Drive file sits inside a client's linked folders.
//
// Drive's "in parents" is the direct parent only, and a client's footage is
// often a few folders down (a top folder, then "Job videos", then a job).
// Walking UP from the file until a linked folder appears answers that for
// one file, which is what a download has to know. Listing still asks Drive
// for one folder's own children, so the caller can open the next folder.
//
// Plain JavaScript with the Drive call handed in, so
// scripts/check-drive-assets.mjs runs the real check in Node. drive-video
// copies the walk (that function is deployed as one file). Keep the depth
// the same in both.

/** How many parents up a file may sit and still count as inside the folder. */
export const TREE_DEPTH = 12

/** A Drive file or folder id. Anything else is refused before it reaches a query. */
export const DRIVE_ID = /^[A-Za-z0-9_-]{16,80}$/

const FOLDER = 'application/vnd.google-apps.folder'

/**
 * True when one of `parents` is a linked folder, or a parent of one, within
 * TREE_DEPTH steps. `lookup(id)` returns that folder's own parent ids, or
 * null when the folder is missing or trashed (that branch stops).
 */
export async function insideTree(parents, roots, lookup) {
  const rootSet = new Set(roots)
  let frontier = [...(parents || [])]
  const seen = new Set()
  for (let depth = 0; depth < TREE_DEPTH && frontier.length; depth++) {
    const next = []
    for (const id of frontier) {
      if (!id || seen.has(id)) continue
      seen.add(id)
      if (rootSet.has(id)) return true
      const up = await lookup(id)
      if (!up) continue
      for (const p of up) next.push(p)
    }
    frontier = next
  }
  return false
}

/** A link that opens the file or folder in Drive. It carries no login. */
export function driveViewLink(id, folder) {
  return folder ? `https://drive.google.com/drive/folders/${id}` : `https://drive.google.com/file/d/${id}/view`
}

/**
 * The Drive query for one folder's children. Folders are always included, so
 * a video or image filter does not hide the way into the next folder.
 * `folderId` is an id already checked by DRIVE_ID; the quote is still escaped.
 */
export function browseQuery(folderId, type) {
  const id = String(folderId).replace(/'/g, "\\'")
  let q = `'${id}' in parents and trashed = false`
  if (type === 'video') q += ` and (mimeType = '${FOLDER}' or mimeType contains 'video/')`
  else if (type === 'image') q += ` and (mimeType = '${FOLDER}' or mimeType contains 'image/')`
  return q
}

/** A Google Doc, Sheet, Slide, shortcut or folder has no bytes to download. */
export function isDownloadable(mime) {
  const m = String(mime || '')
  return Boolean(m) && !m.startsWith('application/vnd.google-apps.')
}

/** One row of a browse, with nothing Drive uses to authenticate. */
export function shapeEntry(file) {
  const mime = String(file.mimeType || '')
  const folder = mime === FOLDER
  const shortcut = mime === 'application/vnd.google-apps.shortcut'
  return {
    id: String(file.id),
    name: String(file.name || ''),
    mime_type: mime,
    size: folder ? null : Number(file.size) || null,
    created_time: file.createdTime || null,
    modified_time: file.modifiedTime || null,
    kind: folder ? 'folder' : shortcut ? 'shortcut' : 'file',
    link: driveViewLink(file.id, folder),
  }
}
