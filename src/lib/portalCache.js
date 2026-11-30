// What the client's pages have read, kept for the life of the browser tab.
//
// "Are you able to get rid of the couple second loading time every time I
// click on the video scripts tab ... let's dial in the cache on this so it
// is seamless for users" (2026-11-30). docs/client-portal-cache.md.
//
// Every tab of a client's link used to read its data again each time it was
// opened and show a "Loading" line until it came back. Now each read is
// kept here by key. A tab opens on what was read last, at once, and reads
// again behind it (stale while revalidate); the other tabs are read ahead of
// time so even the first tap is instant.
//
// The rules, pinned in scripts/check-portal-cache.mjs:
//   - ONE REQUEST AT A TIME PER KEY. A tab opening while a read-ahead is
//     still out joins it instead of asking twice.
//   - A SAVE BEATS A READ THAT WAS ALREADY OUT. When the page puts a value
//     here itself (a month the client just logged), a read that set off
//     before it cannot land after it and bring the old value back.
//   - NOTHING IS WRITTEN TO THE DEVICE. It is memory only: closing the tab
//     forgets it, and nothing of a client's numbers is left on a shared
//     phone or computer.
//
// Pure: no network in here. The reads themselves are in portalData.js.

const values = new Map() // key -> the last value read or put
const stamps = new Map() // key -> when that was, in ms
const versions = new Map() // key -> how many times a value was put by hand
const pending = new Map() // key -> the read in flight

/** The last value for a key. undefined means it has never been read. */
export const peek = (key) => values.get(key)

export const has = (key) => values.has(key)

/** How long ago a key was read or put, in ms. Infinity when it never was. */
export const ageOf = (key, now = Date.now()) => (stamps.has(key) ? now - stamps.get(key) : Infinity)

/** The page's own value for a key (something the person just changed). Beats any read still out. */
export function put(key, value, now = Date.now()) {
  values.set(key, value)
  stamps.set(key, now)
  versions.set(key, (versions.get(key) || 0) + 1)
}

/**
 * Reads a key again and keeps the answer. Callers asking while a read is
 * out share it. Resolves to what the cache holds afterwards, which is the
 * page's own newer value when one was put while the read was out. A failed
 * read rejects and leaves the last good value where it was.
 */
export function refresh(key, loader) {
  if (pending.has(key)) return pending.get(key)
  const before = versions.get(key) || 0
  const run = Promise.resolve()
    .then(loader)
    .then((value) => {
      if ((versions.get(key) || 0) !== before) return values.get(key)
      values.set(key, value)
      stamps.set(key, Date.now())
      return value
    })
    .finally(() => pending.delete(key))
  pending.set(key, run)
  return run
}

/** Reads ahead of time, quietly, when there is nothing for the key yet. A failure is the page's to report when it is opened. */
export function prefetch(key, loader) {
  if (values.has(key) || pending.has(key)) return
  refresh(key, loader).catch(() => {})
}

/** Empties the cache. For the checks. */
export function forgetAll() {
  values.clear()
  stamps.clear()
  versions.clear()
  pending.clear()
}
