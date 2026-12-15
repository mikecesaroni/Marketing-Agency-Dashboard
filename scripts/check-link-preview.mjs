// Self-check for the link previews a message app shows for a client link.
// Run: node scripts/check-link-preview.mjs
import { existsSync, readFileSync } from 'node:fs'
import { CARD_VERSION, KINDS, lookupName, matchClientPath, previewMeta, rewriteHtml } from '../netlify/lib/preview.js'

let failures = 0
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failures++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`)
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`)
}

// ------------------------------------------------------------- which page
check('a dashboard link', matchClientPath('/dashboard/0f076c58f062a1b2c3d4e5f60718293a4b5c'), { kind: 'dashboard', token: '0f076c58f062a1b2c3d4e5f60718293a4b5c' })
check('a report link', matchClientPath('/report/abcdefghijklmnopqrstuvwx'), { kind: 'report', token: 'abcdefghijklmnopqrstuvwx' })
check('not the CRM dashboard, not a short token, not anything else', [matchClientPath('/dashboard'), matchClientPath('/dashboard/'), matchClientPath('/dashboard/short'), matchClientPath('/clients'), matchClientPath('/')], [null, null, null, null, null])

// ---------------------------------------------------------------- the words
const meta = previewMeta({ kind: 'dashboard', name: 'Belk Heating and Cooling', origin: 'https://x.netlify.app', pathname: '/dashboard/tok' })
check('Live KPI Dashboard for the business', meta.title, 'Live KPI Dashboard for Belk Heating and Cooling')
check('with a sentence, a card image and the address', [meta.description.length > 20, meta.image, meta.url], [true, 'https://x.netlify.app/og-kpi-dashboard.png?v=2', 'https://x.netlify.app/dashboard/tok'])
check('no name, still a title', previewMeta({ kind: 'dashboard', name: '', origin: 'https://x', pathname: '/d' }).title, 'Live KPI Dashboard')
check('the report has its own words', previewMeta({ kind: 'report', name: 'Belk', origin: 'https://x', pathname: '/r' }).title, 'Weekly ads report for Belk')
check('a scripts link', matchClientPath('/scripts/abcdefghijklmnopqrstuvwx'), { kind: 'scripts', token: 'abcdefghijklmnopqrstuvwx' })
check('the scripts page has its own words and card', [previewMeta({ kind: 'scripts', name: 'Belk', origin: 'https://x', pathname: '/s' }).title, previewMeta({ kind: 'scripts', name: '', origin: 'https://x', pathname: '/s' }).image], ['Video scripts for Belk', 'https://x/og-video-scripts.png?v=2'])
check('a videos link', matchClientPath('/videos/abcdefghijklmnopqrstuvwx'), { kind: 'videos', token: 'abcdefghijklmnopqrstuvwx' })
check('the videos page has its own words and card', [previewMeta({ kind: 'videos', name: 'Belk', origin: 'https://x', pathname: '/v' }).title, previewMeta({ kind: 'videos', name: '', origin: 'https://x', pathname: '/v' }).image], ['Your content for Belk', 'https://x/og-your-content.png?v=2'])
check('a billing link', matchClientPath('/pay/abcdefghijklmnopqrstuvwx'), { kind: 'pay', token: 'abcdefghijklmnopqrstuvwx' })
check('the billing page has its own words and card', [previewMeta({ kind: 'pay', name: 'Belk', origin: 'https://x', pathname: '/p' }).title, previewMeta({ kind: 'pay', name: '', origin: 'https://x', pathname: '/p' }).image], ['Billing for Belk', 'https://x/og-billing.png?v=2'])
check('no em dashes in the preview words', /[—–]/.test(Object.values(KINDS).map((k) => `${k.title('X')} ${k.description}`).join(' ')), false)

// -------------------------------------------------------------- the rewrite
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
const out = rewriteHtml(html, meta)
check('the title is replaced', out.includes('<title>Live KPI Dashboard for Belk Heating and Cooling</title>') && !out.includes('<title>The Working Class Marketing CRM</title>'), true)
check('the open graph tags are in the head', ['og:title', 'og:description', 'og:image', 'og:url', 'twitter:card'].every((p) => out.includes(p)) && out.indexOf('og:title') < out.indexOf('</head>'), true)
check('the body is untouched', out.slice(out.indexOf('<body')), html.slice(html.indexOf('<body')))

// Client paths are rewritten to client.html, and this rewrite runs on that
// shell. The preview has to land in its head, and must not grow a manifest
// or the home screen icon opens the CRM sign-in page again.
const clientShell = readFileSync(new URL('../client.html', import.meta.url), 'utf8')
const clientOut = rewriteHtml(clientShell, meta)
check('the preview still lands in client.html', clientOut.includes('<title>Live KPI Dashboard for Belk Heating and Cooling</title>') && clientOut.includes('og:title') && clientOut.indexOf('og:title') < clientOut.indexOf('</head>'), true)
check('rewriting client.html does not add the CRM manifest', /rel="manifest"/.test(clientOut), false)
check('the client shell still opens full screen, and its body is untouched', [clientOut.includes('apple-mobile-web-app-capable'), clientOut.slice(clientOut.indexOf('<body')) === clientShell.slice(clientShell.indexOf('<body'))], [true, true])
check('names are escaped', rewriteHtml('<html><head><title>x</title></head><body></body></html>', previewMeta({ kind: 'dashboard', name: 'A & B "Heating" <Co>', origin: 'https://x', pathname: '/d' })).includes('Live KPI Dashboard for A &amp; B &quot;Heating&quot; &lt;Co&gt;'), true)
check('a page with no title gets one', rewriteHtml('<html><head></head><body></body></html>', meta).includes('<title>Live KPI Dashboard for Belk Heating and Cooling</title>'), true)

// --------------------------------------------------------------- the lookup
const fakeFetch = (url, init) => {
  const body = JSON.parse(init.body)
  return Promise.resolve({ ok: true, json: () => Promise.resolve(body.p_token === 'good' ? 'Belk Heating and Cooling' : null) })
}
check('the name comes from client_link_name', await lookupName({ kind: 'dashboard', token: 'good', supabaseUrl: 'https://s/', anonKey: 'k', fetchFn: fakeFetch }), 'Belk Heating and Cooling')
check('a bad token gives no name', await lookupName({ kind: 'dashboard', token: 'bad', supabaseUrl: 'https://s', anonKey: 'k', fetchFn: fakeFetch }), '')
check('no keys, no call', await lookupName({ kind: 'dashboard', token: 'good', supabaseUrl: '', anonKey: '', fetchFn: () => Promise.reject(new Error('should not be called')) }), '')
check('a failing call gives no name rather than an error', await lookupName({ kind: 'dashboard', token: 'good', supabaseUrl: 'https://s', anonKey: 'k', fetchFn: () => Promise.reject(new Error('down')) }), '')

// --------------------------------------------------------------- the pieces
check('every kind has its card image', Object.values(KINDS).map((k) => existsSync(new URL(`../public${k.image}`, import.meta.url))), Object.values(KINDS).map(() => true))
const edge = readFileSync(new URL('../netlify/edge-functions/client-preview.ts', import.meta.url), 'utf8')
check('the edge function covers the eight paths and bypasses on error', edge.includes("path: ['/dashboard/*', '/report/*', '/scripts/*', '/videos/*', '/pay/*', '/join/*', '/revenue/*', '/roadmap/*']") && edge.includes("onError: 'bypass'"), true)
const sql = readFileSync(new URL('../supabase/client-dashboard.sql', import.meta.url), 'utf8')
check('the name lookup is in the SQL file', sql.includes('function client_link_name(p_kind text, p_token text)'), true)
// The lookup has grown a kind per tab since; the newest definition names them all.
const newest = readFileSync(new URL('../supabase/client-billing.sql', import.meta.url), 'utf8')
check('the newest lookup knows every tab with the dashboard token', newest.includes("p_kind in ('dashboard', 'scripts', 'videos', 'pay')"), true)

// A signup link (docs/client-signup.md): its own token and its own lookup.
check('a signup link has its own words and card', [previewMeta({ kind: 'join', name: 'Belk', origin: 'https://x', pathname: '/j' }).title, previewMeta({ kind: 'join', name: '', origin: 'https://x', pathname: '/j' }).title, previewMeta({ kind: 'join', name: 'Belk', origin: 'https://x', pathname: '/j' }).image], ['Get started: Belk', 'Get started with The Working Class Marketing', 'https://x/og-get-started.png?v=2'])
check('and its address is matched by its token', matchClientPath('/join/' + 'a'.repeat(36)), { kind: 'join', token: 'a'.repeat(36) })
check('the lookup names a signup by its own token', readFileSync(new URL('../supabase/client-signups.sql', import.meta.url), 'utf8').includes("when p_kind = 'join' then (select business_name from client_signups where token = p_token and revoked = false"), true)

// The Revenue tab (2026-11-30): its own address, words and card, named by the
// same dashboard token as the other tabs.
check('a revenue link', matchClientPath('/revenue/abcdefghijklmnopqrstuvwx'), { kind: 'revenue', token: 'abcdefghijklmnopqrstuvwx' })
check('the revenue page has its own words and card', [previewMeta({ kind: 'revenue', name: 'Acme Air', origin: 'https://x', pathname: '/r' }).title, previewMeta({ kind: 'revenue', name: '', origin: 'https://x', pathname: '/r' }).title, previewMeta({ kind: 'revenue', name: '', origin: 'https://x', pathname: '/r' }).image], ['Revenue Tracking for Acme Air', 'Revenue Tracking', 'https://x/og-revenue.png?v=2'])
check('the lookup names a revenue link by the dashboard token', readFileSync(new URL('../supabase/client-revenue-tab.sql', import.meta.url), 'utf8').includes("p_kind in ('dashboard', 'scripts', 'videos', 'pay', 'revenue')"), true)
check('and that file keeps the report and signup branches whole', [/when p_kind = 'report' then/.test(readFileSync(new URL('../supabase/client-revenue-tab.sql', import.meta.url), 'utf8')), /when p_kind = 'join' then \(select business_name from client_signups/.test(readFileSync(new URL('../supabase/client-revenue-tab.sql', import.meta.url), 'utf8'))], [true, true])

const roadmapSql = readFileSync(new URL('../supabase/client-roadmap-link.sql', import.meta.url), 'utf8')
check('a roadmap link', matchClientPath('/roadmap/' + 'c'.repeat(36)), { kind: 'roadmap', token: 'c'.repeat(36) })
check('the roadmap page has its own words and card', [previewMeta({ kind: 'roadmap', name: 'Acme Air', origin: 'https://x', pathname: '/r' }).title, previewMeta({ kind: 'roadmap', name: '', origin: 'https://x', pathname: '/r' }).title, previewMeta({ kind: 'roadmap', name: '', origin: 'https://x', pathname: '/r' }).image], ['90-day roadmap for Acme Air', '90-day roadmap', 'https://x/og-roadmap.png?v=2'])
check('the lookup names a roadmap link by the dashboard token and keeps report and signup', [/p_kind in \('dashboard', 'scripts', 'videos', 'pay', 'revenue', 'roadmap'\)/.test(roadmapSql), /when p_kind = 'report' then/.test(roadmapSql), /when p_kind = 'join' then \(select business_name from client_signups/.test(roadmapSql)], [true, true, true])

// The cards themselves (2026-11-30: "update the link previews to match what
// the link is for and the new theme"). Drawn by scripts/make-link-previews.mjs
// in the website's look, laid out so a square crop keeps the logo and words.
const pngSize = (file) => {
  const b = readFileSync(new URL(`../public${file}`, import.meta.url))
  return b.subarray(1, 4).toString() === 'PNG' ? [b.readUInt32BE(16), b.readUInt32BE(20)] : null
}
check('a redrawn card gets a new address, so apps do not show the one they kept', [CARD_VERSION, previewMeta({ kind: 'revenue', name: '', origin: 'https://x', pathname: '/r' }).image], ['2', 'https://x/og-revenue.png?v=2'])
check('every card is a 1200 by 630 picture', Object.values(KINDS).map((k) => pngSize(k.image)), Object.values(KINDS).map(() => [1200, 630]))
check('the head says the size, what the picture shows and whose site it is', ['og:image:width" content="1200"', 'og:image:height" content="630"', 'og:image:alt" content="Live KPI Dashboard for Belk Heating and Cooling"', 'og:site_name" content="The Working Class Marketing"'].map((t) => out.includes(t)), [true, true, true, true])
const maker = readFileSync(new URL('./make-link-previews.mjs', import.meta.url), 'utf8')
const cardWords = maker.match(/export const CARDS = \{([\s\S]*?)\n\}/)?.[1] || ''
check('the maker has words for every kind of link', Object.keys(KINDS).filter((k) => !new RegExp(`\\b${k}: \\{ eyebrow:`).test(cardWords)), [])
check('no long dashes on a card', /[—–]/.test(cardWords), false)
check('the cards wear the site\'s navy, gold, paper and Anton', ['#0d1b23', '#e0a02a', '#f8f7f5', "'Anton'"].map((v) => maker.includes(v)), [true, true, true, true])
check('the revenue link says both things it is for', [/business brought in each month/.test(KINDS.revenue.description), /jobs from your ads/.test(KINDS.revenue.description), /growth/.test(KINDS.revenue.description)], [true, true, true])
check('a description fits a preview (under 160 characters)', Object.values(KINDS).filter((k) => k.description.length > 160).map((k) => k.prefix), [])

console.log(failures === 0 ? '\nAll checks passed' : `\n${failures} FAILED`)
process.exit(failures ? 1 : 0)
