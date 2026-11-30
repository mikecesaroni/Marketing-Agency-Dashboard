import { useCallback, useEffect, useRef, useState } from 'react'
import { ageOf, peek, put, refresh } from './portalCache'

/**
 * A read a client page opens on, through the cache in portalCache.js.
 *
 * The page gets what was read last at once (`data` is undefined only when
 * the key has never been read), and the read runs again behind it. When
 * there was nothing to show and the read fails, `data` is null and `error`
 * says why; when there was something on screen, a failed refresh is silent.
 *
 *   key      what to read, or null for "not yet" (a read that waits on another)
 *   loader   () => Promise of the value
 *   maxAge   ms. A value younger than this is used as it is, with no read
 *            behind it. For the pictures Meta signs, which need not be
 *            asked for again on every tap. 0 (the default) always refreshes.
 *
 * Returns { data, error, update, reload }:
 *   update(fn | value)   the page changed the value itself (a month saved);
 *                        it goes into the cache and beats any read still out
 *   reload()             read again now, for a "Check again" button
 */
export function useCachedRead(key, loader, { maxAge = 0 } = {}) {
  const [state, setState] = useState(() => ({ key, data: key ? peek(key) : undefined, error: '' }))
  const loaderRef = useRef(loader)
  useEffect(() => {
    loaderRef.current = loader
  })

  useEffect(() => {
    if (!key) return undefined
    let alive = true
    const had = peek(key)
    setState({ key, data: had, error: '' })
    if (had !== undefined && ageOf(key) < maxAge) return undefined
    refresh(key, () => loaderRef.current())
      .then((value) => {
        if (alive) setState({ key, data: value === undefined ? null : value, error: '' })
      })
      .catch((err) => {
        if (alive && had === undefined) setState({ key, data: null, error: err?.message || String(err) })
      })
    return () => {
      alive = false
    }
  }, [key, maxAge])

  const update = useCallback(
    (next) => {
      if (!key) return
      const value = typeof next === 'function' ? next(peek(key)) : next
      put(key, value)
      setState({ key, data: value, error: '' })
    },
    [key]
  )

  const reload = useCallback(async () => {
    if (!key) return undefined
    try {
      const value = await refresh(key, () => loaderRef.current())
      setState({ key, data: value === undefined ? null : value, error: '' })
      return value
    } catch (err) {
      if (peek(key) === undefined) setState({ key, data: null, error: err?.message || String(err) })
      return undefined
    }
  }, [key])

  // Between a change of key and the effect that follows it, show what the
  // cache has for the new key, never the old key's value.
  const data = state.key === key ? state.data : key ? peek(key) : undefined
  return { data, error: state.key === key ? state.error : '', update, reload }
}
