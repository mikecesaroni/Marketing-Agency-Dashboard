// Handing a file to the phone's own share menu, so a client can send a video
// or an image straight to Instagram or Facebook, or save it to their Photos,
// without hunting for a download first. Browser only (the Web Share API);
// where a browser cannot share files the page simply shows no Share button
// and the Download stays.

/** Can this browser share a file of this kind? Asked with an empty stand-in file. */
export function canShareFiles(type = 'image/png') {
  try {
    if (typeof navigator === 'undefined' || typeof navigator.canShare !== 'function' || typeof File === 'undefined') return false
    const name = String(type).startsWith('video/') ? 'a.mp4' : 'a.png'
    return navigator.canShare({ files: [new File(['x'], name, { type })] })
  } catch {
    return false
  }
}

/** The file behind a link, as a File the share menu can take. Throws when it cannot be fetched. */
export async function fetchAsFile(url, name, type) {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`The file did not load (${res.status}).`)
  const blob = await res.blob()
  return new File([blob], name, { type: blob.type || type })
}

/**
 * Opens the share menu with the file. Returns 'shared', 'cancelled' (they
 * closed the menu) or 'blocked': the browser wants a fresh tap, which
 * happens when fetching a large file took longer than a tap stays good for.
 * The caller keeps the file and shares it on the next tap.
 */
export async function shareFile(file, title = '') {
  try {
    await navigator.share({ files: [file], ...(title ? { title } : {}) })
    return 'shared'
  } catch (err) {
    if (err?.name === 'AbortError') return 'cancelled'
    if (err?.name === 'NotAllowedError') return 'blocked'
    throw err
  }
}
