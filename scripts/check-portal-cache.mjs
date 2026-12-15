// Self-check for the client portal's cache: every tab opens on what was read
// last and reads again behind it, and the other tabs are read ahead of time.
// Run: node scripts/check-portal-cache.mjs
import { readFileSync } from 'node:fs'
import { ageOf, forgetAll, has, peek, prefetch, put, refresh } from '../src/lib/portalCache.js'

let failures = 0
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failures++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`)
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`)
}
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
// A read the test finishes by hand, to put things in between.
const slow = () => {
  let done
  let fail
  const calls = { n: 0 }
  const promise = new Promise((res, rej) => {
    done = res
    fail = rej
  })
  return { loader: () => (calls.n++, promise), done, fail, calls }
}

// ------------------------------------------------------------ the basics
forgetAll()
check('a key never read is undefined, not null', [peek('a'), has('a'), ageOf('a')], [undefined, false, Infinity])
check('a read is kept', [await refresh('a', async () => ({ v: 1 })), peek('a'), has('a')], [{ v: 1 }, { v: 1 }, true])
check('null is an answer (a link that is not valid) and is kept as one', [await refresh('gone', async () => null), has('gone'), peek('gone')], [null, true, null])
check('a read again replaces it', [await refresh('a', async () => ({ v: 2 })), peek('a')], [{ v: 2 }, { v: 2 }])
check('its age is counted from the read', [ageOf('a') < 1000, ageOf('a', Date.now() + 60000) >= 60000], [true, true])

// --------------------------------------------- ONE REQUEST AT A TIME PER KEY
forgetAll()
const one = slow()
const p1 = refresh('k', one.loader)
const p2 = refresh('k', one.loader)
prefetch('k', one.loader)
await Promise.resolve()
check('two callers and a read-ahead share one request', [one.calls.n, p1 === p2], [1, true])
one.done('fresh')
check('and both get the answer', [await p1, await p2, peek('k')], ['fresh', 'fresh', 'fresh'])
const again = slow()
prefetch('k', again.loader)
await Promise.resolve()
check('reading ahead does nothing when the key is already kept', again.calls.n, 0)
const fresh = slow()
const p3 = refresh('k', fresh.loader)
await Promise.resolve()
check('but opening the tab reads again behind what is kept', [fresh.calls.n, peek('k')], [1, 'fresh'])
fresh.done('newer')
await p3
check('and the newer answer takes its place', peek('k'), 'newer')

// ---------------------------------- A SAVE BEATS A READ THAT WAS ALREADY OUT
forgetAll()
put('m', { months: 1 })
const out = slow()
const pending = refresh('m', out.loader)
await Promise.resolve()
put('m', { months: 2 }) // the client saves a month while the read is out
out.done({ months: 1 }) // the read lands with what the server had before
check('the read that was out resolves to the saved value', await pending, { months: 2 })
check('and the saved value stays', peek('m'), { months: 2 })
check('the next read is believed again', [await refresh('m', async () => ({ months: 3 })), peek('m')], [{ months: 3 }, { months: 3 }])

// ------------------------------------------------------------- failures
forgetAll()
put('f', 'good')
let threw = ''
await refresh('f', async () => {
  throw new Error('down')
}).catch((e) => {
  threw = e.message
})
check('a failed read says so and leaves the last good value', [threw, peek('f')], ['down', 'good'])
check('and the key can be read again straight after', await refresh('f', async () => 'back'), 'back')
let unhandled = 0
const onUnhandled = () => unhandled++
process.on('unhandledRejection', onUnhandled)
prefetch('quiet', async () => {
  throw new Error('down')
})
await new Promise((r) => setTimeout(r, 20))
process.off('unhandledRejection', onUnhandled)
check('a read-ahead that fails is quiet and keeps nothing', [unhandled, has('quiet')], [0, false])

// ------------------------------------------------- NOTHING ON THE DEVICE
const cache = read('src/lib/portalCache.js')
const hook = read('src/lib/useCachedRead.js')
const data = read('src/lib/portalData.js')
const code = (s) => s.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')
check('memory only: no localStorage, sessionStorage or IndexedDB anywhere in it', [cache, hook, data].map((s) => /localStorage|sessionStorage|indexedDB/.test(code(s))), [false, false, false])
check('the cache itself touches no network', /supabase|\bfetch\(/.test(code(cache)), false)
check('every read is token-gated and read-only: no table access', /\.from\('/.test(code(data)), false)

// ------------------------------------------------------------ the pieces
check('the reads the tabs open on, by name', ['dashboard', 'scorecard', 'business', 'videos', 'billing', 'creatives'].map((n) => new RegExp(`\\b${n}: `).test(data)), [true, true, true, true, true, true])
check('the other tabs are read ahead, but not Meta\'s pictures', data.match(/export const READ_AHEAD = (\[[^\]]+\])/)?.[1], "['dashboard', 'scorecard', 'business', 'videos', 'billing', 'roadmap']")
check('video scripts is read ahead too, from any other tab', /if \(active !== 'scripts'\) prefetchStudio\(token\)/.test(data), true)
check('Meta\'s signed links are kept ten minutes, no longer', /SIGNED_LINK_AGE = 10 \* 60 \* 1000/.test(data), true)
const tabs = read('src/components/PortalTabs.jsx')
check('the tab bar reads ahead a moment after it draws', [tabs.includes('prefetchPortal(token, active)'), /setTimeout\(\(\) => prefetchPortal\(token, active\), 300\)/.test(tabs), /clearTimeout\(id\)/.test(tabs)], [true, true, true])
const page = (f) => read(`src/pages/${f}`)
check('every tab opens through the cache', [
  page('ClientDashboardPage.jsx').includes("portalRead('dashboard', token)") && page('ClientDashboardPage.jsx').includes("portalRead('scorecard', token)"),
  page('ClientRevenuePage.jsx').includes("portalRead('dashboard', token)") && page('ClientRevenuePage.jsx').includes("portalRead('business', token)"),
  page('ClientVideosPage.jsx').includes("portalRead('videos', token)"),
  page('ClientBillingPage.jsx').includes("portalRead('billing', token)"),
  page('ScriptStudioPage.jsx').includes('cachedStudio(token)'),
], [true, true, true, true, true])
check('the pictures wait for the numbers and use the ten minutes', [/useCachedRead\(data \? picsRead\.key : null, picsRead\.loader, \{ maxAge: SIGNED_LINK_AGE \}\)/.test(page('ClientDashboardPage.jsx')), /useCachedRead\(needMeta\.length \? linksRead\.key : null, linksRead\.loader, \{ maxAge: SIGNED_LINK_AGE \}\)/.test(page('ClientVideosPage.jsx'))], [true, true])
check('a month saved goes into the cache, so the other tab has it', [/update: setData/.test(page('ClientRevenuePage.jsx')), /update: setBusiness/.test(page('ClientRevenuePage.jsx')), /put\(key, value\)/.test(hook)], [true, true, true])
check('a failed refresh is silent when something is already on screen', /if \(alive && had === undefined\) setState\(\{ key, data: null, error:/.test(hook), true)
const studio = read('src/lib/scriptStudioStore.js')
check('video scripts keeps its own answer and shares one request', [/const studioCache = new Map\(\)/.test(studio), /if \(studioPending\.has\(token\)\) return studioPending\.get\(token\)/.test(studio), /localStorage|sessionStorage/.test(code(studio))], [true, true, false])
check('and a change made on the page is not undone by a read that was out', /if \(cancelled \|\| touched\.current\) return/.test(page('ScriptStudioPage.jsx')), true)

console.log(failures === 0 ? '\nAll portal cache checks pass' : `\n${failures} FAILED`)
process.exit(failures ? 1 : 0)
