// Self-check for "Add to Home Screen" on a client's page: the CRM manifest
// comes off, the icon is named for the page, and both come back on a CRM
// page. Also: every client prefix is rewritten to /client.html in
// public/_redirects, above the /* catch-all. Netlify reads that file before
// netlify.toml and the first match wins, so a missing line here serves
// index.html (and its manifest) and the phone icon opens the sign-in page.
// Run: node scripts/check-home-screen.mjs

import { readFileSync } from 'node:fs'
import { applyHomeScreen, homeScreenLabel } from '../src/lib/homeScreen.js'
import { PUBLIC_PREFIXES } from '../src/lib/publicSite.js'

let failures = 0
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failures++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`)
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`)
}

check('each client page names its icon', ['/dashboard/abc', '/report/abc', '/approve/abc', '/onboarding/abc', '/scripts/abc', '/videos/abc', '/pay/abc', '/join/abc', '/revenue/abc', '/roadmap/abc'].map(homeScreenLabel), ['KPI Dashboard', 'Weekly Report', 'Ad Approval', 'Onboarding', 'Video Scripts', 'My Content', 'Billing', 'Get Started', 'My Revenue', 'Roadmap'])
check('a CRM page is left alone', ['/', '/clients', '/client/abc', '/dashboard', '/login'].map(homeScreenLabel), ['', '', '', '', ''])

// A stand-in for the document: a head with the manifest link and the iOS
// title, the way index.html has them.
function fakeDoc() {
  const head = { children: [] }
  const node = (tag, attrs) => {
    const el = { tag, attrs: { ...attrs }, parentNode: null, nextSibling: null }
    el.getAttribute = (k) => (k in el.attrs ? el.attrs[k] : null)
    el.setAttribute = (k, v) => {
      el.attrs[k] = v
    }
    return el
  }
  const link = node('link', { rel: 'manifest', href: '/manifest.webmanifest' })
  const meta = node('meta', { name: 'apple-mobile-web-app-title', content: 'Working Class' })
  const relink = () => {
    for (let i = 0; i < head.children.length; i++) {
      head.children[i].parentNode = head
      head.children[i].nextSibling = head.children[i + 1] || null
    }
  }
  head.removeChild = (el) => {
    head.children = head.children.filter((c) => c !== el)
    el.parentNode = null
    relink()
  }
  head.insertBefore = (el, before) => {
    const i = before ? head.children.indexOf(before) : -1
    if (i < 0) head.children.push(el)
    else head.children.splice(i, 0, el)
    relink()
  }
  head.children = [link, meta]
  relink()
  const doc = {
    head,
    querySelector: (sel) => {
      if (sel === 'link[rel="manifest"]') return head.children.find((c) => c.tag === 'link' && c.attrs.rel === 'manifest') || null
      if (sel === 'meta[name="apple-mobile-web-app-title"]') return head.children.find((c) => c.tag === 'meta') || null
      return null
    },
  }
  return { doc, head, link, meta }
}

const { doc, head, link, meta } = fakeDoc()
const restore = applyHomeScreen(doc, 'KPI Dashboard')
check('on a client page the CRM manifest is gone, so the icon saves the page itself', head.children.includes(link), false)
check('...and the icon is named for the page', meta.attrs.content, 'KPI Dashboard')
restore()
check('back on a CRM page the manifest is back where it was, first in the head', head.children.indexOf(link), 0)
check('...and the iOS title is the CRM again', meta.attrs.content, 'Working Class')
check('applying twice and restoring twice is harmless', (() => {
  const r1 = applyHomeScreen(doc, 'Weekly Report')
  const r2 = applyHomeScreen(doc, 'Weekly Report')
  r2()
  r1()
  return [head.children.filter((c) => c === link).length, meta.attrs.content]
})(), [1, 'Working Class'])
check('a document with neither tag is fine', (() => {
  const r = applyHomeScreen({ querySelector: () => null }, 'KPI Dashboard')
  r()
  return 'ok'
})(), 'ok')

// public/_redirects is applied before netlify.toml. The first matching rule
// wins, and /* matches every client path, so each client prefix has to be
// rewritten to /client.html on its own line above that catch-all. A line
// after /* never runs. /privacy stays a real file. The CRM catch-all stays.
function redirectRules(text) {
  const rules = []
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const [from, to, status] = line.split(/\s+/)
    rules.push({ from, to, status: status || '' })
  }
  return rules
}

const rules = redirectRules(readFileSync(new URL('../public/_redirects', import.meta.url), 'utf8'))
const catchAt = rules.findIndex((r) => r.from === '/*')
const beforeCatchAll = catchAt < 0 ? [] : rules.slice(0, catchAt)
check('the CRM catch-all still serves index.html', catchAt > -1 && rules[catchAt].to === '/index.html' && rules[catchAt].status === '200', true)
check('the privacy page is still a real file, above the catch-all', beforeCatchAll.some((r) => r.from === '/privacy' && r.to === '/privacy.html' && r.status === '200'), true)
for (const prefix of PUBLIC_PREFIXES) {
  const from = `${prefix}*`
  const hit = beforeCatchAll.find((r) => r.from === from)
  check(`${from} rewrites to /client.html before /*`, Boolean(hit && hit.to === '/client.html' && hit.status === '200'), true)
}
// A rule under /* never runs, and a rewrite to index.html is the bug.
const decoy = redirectRules('# note\n/dashboard/* /index.html 200\n/* /index.html 200\n/report/* /client.html 200\n')
const decoyBefore = decoy.slice(0, decoy.findIndex((r) => r.from === '/*'))
check('a rewrite to index.html does not count', decoyBefore.some((r) => r.from === '/dashboard/*' && r.to === '/client.html'), false)
check('a client rewrite after /* does not count', decoyBefore.some((r) => r.from === '/report/*'), false)

if (failures) {
  console.log(`\n${failures} check(s) failed`)
  process.exit(1)
}
console.log('\nall checks passed')
