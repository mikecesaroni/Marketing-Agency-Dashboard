// Self-check for the client-facing skin: the agency website's look on every
// page a client opens, and on no page of the CRM.
// Run: node scripts/check-client-theme.mjs
import { readFileSync, readdirSync } from 'node:fs'

let failures = 0
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failures++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`)
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`)
}
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')

const css = read('src/client-theme.css')
const bare = css.replace(/\/\*[\s\S]*?\*\//g, '')
const token = (name) => bare.match(new RegExp(`${name}:\\s*([^;]+);`))?.[1].trim()

// ------------------------------------------------- the site's own values
// Read off workingclassgroup.com's theme block on 2026-11-30. If the site is
// restyled, these are the lines to change.
check('the navy page, its deep tone and its card', [token('--wc-page'), token('--wc-deep'), token('--wc-card')], ['#0d1b23', '#0a141a', '#12212b'])
check('the gold, the gold for text, and the ink that sits on gold', [token('--wc-gold'), token('--wc-gold-text'), token('--wc-ink')], ['#e0a02a', '#e6b456', '#0b0f14'])
check('the paper of the header and the focus ring', [token('--wc-paper'), token('--wc-focus')], ['#f8f7f5', '#ffd166'])
check('Anton for headings, DM Sans for the rest', [/^'Anton'/.test(token('--wc-head')), /^'DM Sans'/.test(token('--font-sans'))], [true, true])
check('the site\'s corners: nothing rounder than 4px but a circle', ['--radius-md', '--radius-lg', '--radius-xl', '--radius-2xl', '--radius-3xl'].map(token), ['2px', '3px', '4px', '4px', '4px'])
check('the CRM\'s orange is the gold here, and its link blue too', [token('--color-orange-500'), token('--color-orange-400'), token('--color-sky-400'), token('--color-sky-300')], ['#e0a02a', '#e6b456', '#e0a02a', '#e6b456'])
check('gold as text on paper is the bronze that reads', token('--color-orange-700'), '#8a5a06')

// ------------------------------------------------------- only client pages
// Every rule is inside the scope, so nothing here can reach the CRM.
const selectors = []
// A selector list split on its own commas, not the ones inside :is( ) or :not( ).
const topLevel = (head) => {
  const out = []
  let depth = 0
  let cur = ''
  for (const ch of head) {
    if (ch === '(' || ch === '[') depth++
    if (ch === ')' || ch === ']') depth--
    if (ch === ',' && depth === 0) {
      out.push(cur.trim())
      cur = ''
    } else cur += ch
  }
  out.push(cur.trim())
  return out.filter(Boolean)
}
const walk = (text) => {
  for (const m of text.matchAll(/([^{}]+)\{((?:[^{}]|\{[^{}]*\})*)\}/g)) {
    const head = m[1].trim()
    if (head.startsWith('@media') || head.startsWith('@supports')) walk(m[2])
    else selectors.push(...topLevel(head))
  }
}
walk(bare)
check('there are rules to check', selectors.length > 30, true)
check('every rule is scoped to html.wc-client', selectors.filter((s) => !s.startsWith('html.wc-client')), [])
const app = read('src/App.jsx')
check('the app sets the scope from the address, before paint', [/const clientFacing = onPublicSite\(\) \|\| isPublicPath\(pathname\)/.test(app), /useLayoutEffect\(\(\) => \{\s*document\.documentElement\.classList\.toggle\('wc-client', clientFacing\)/.test(app)], [true, true])
const srcFiles = (dir) => readdirSync(new URL(`../${dir}`, import.meta.url), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? srcFiles(`${dir}/${e.name}`) : /\.(jsx?|css)$/.test(e.name) ? [`${dir}/${e.name}`] : []))
check('nothing else turns the skin on', srcFiles('src').filter((f) => read(f).includes('wc-client')).sort(), ['src/App.jsx', 'src/client-theme.css', 'src/index.css'])
const index = read('src/index.css')
check('the skin is loaded after Tailwind, outside its layers', [index.indexOf('@import "tailwindcss"') >= 0, index.indexOf('@import "./client-theme.css"') > index.indexOf('@import "tailwindcss"'), /@layer/.test(bare)], [true, true, false])
check('both shells load the two faces', ['client.html', 'index.html'].map((f) => /family=Anton/.test(read(f)) && /family=DM\+Sans/.test(read(f))), [true, true])

// ------------------------------------------------------------ the rules
check('gold carries ink, never white', /html\.wc-client :is\(\.bg-orange-500, \.bg-orange-600\) \{\s*color: var\(--wc-ink\);/.test(bare), true)
check('a gold button has the site\'s hard shadow, white on navy and ink on paper', [/box-shadow: 4px 4px 0 var\(--wc-shadow\)/.test(bare), token('--wc-shadow'), /\.bg-\\\[\\#070b14\\\] \{[^}]*--wc-shadow: rgba\(255, 255, 255, 0\.9\)/.test(bare)], [true, 'rgba(11, 15, 20, 0.9)', true])
check('a tab or toggle that is on is gold with no shadow', /:is\(\[aria-pressed\], \[role='tab'\]\) \{[^}]*box-shadow: none/.test(bare), true)
check('headings are Anton in capitals; a spaced label stays a label', /html\.wc-client :is\(h1, h2, h3\):not\(\[class\*='tracking-\[0'\]\) \{[^}]*font-family: var\(--wc-head\);[^}]*text-transform: uppercase/.test(bare), true)
check('the phone tab bar is the site\'s header: paper with a gold rule', /\[data-portal-tabs\]::before \{[^}]*background: var\(--wc-paper\);[^}]*border-bottom: 3px solid var\(--wc-gold\)/.test(bare), true)
// "A different background colour for the client business name area so the tabs are clearly deciphered as tabs" (2026-11-30).
check('the client\'s name sits on its own band in the sidebar, shown whole', [token('--wc-band'), /\[data-portal-client\] \{\s*background: var\(--wc-band\);/.test(bare), /\[data-portal-client\] > p \+ p \{[^}]*white-space: normal;/.test(bare), read('src/components/PortalSidebar.jsx').includes('data-portal-client')], ['#172e3d', true, true, true])
check('the keyboard focus ring is the site\'s', /:focus-visible \{\s*outline: 3px solid var\(--wc-focus\)/.test(bare), true)

// The growth graph's one colour: the site's gold fails the chart checks on
// the navy card (too light), so the bars use the step of it that passes.
check('the growth graph takes its colour from the skin, with the CRM\'s as the fallback', [token('--wc-bar'), read('src/components/reports/BusinessRevenue.jsx').includes("const BAR = 'var(--wc-bar, #0ea5e9)'")], ['#c98d1f', true])
check('and on a white card it takes the next step down, which passes there', /\[data-portal-page\] \{[^}]*--wc-bar: #bd841c;/.test(bare), true)

// --------------------------------------------- what the skin leans on
// The skin restyles by the classes and hooks the pages already carry. If a
// page drops one, the rule for it is dead and this says so.
const pages = ['src/pages/ClientDashboardPage.jsx', 'src/pages/ClientRevenuePage.jsx', 'src/pages/ClientVideosPage.jsx', 'src/pages/ClientBillingPage.jsx', 'src/pages/ClientJoinPage.jsx', 'src/pages/ScriptStudioPage.jsx', 'src/components/scripts/ScriptView.jsx', 'src/components/PortalTabs.jsx', 'src/components/PortalSidebar.jsx', 'src/components/reports/kit.jsx', 'src/components/reports/RevenueTracker.jsx', 'src/components/reports/BusinessRevenue.jsx']
const all = pages.map(read).join('\n')
for (const hook of ['bg-[#070b14]', 'bg-[#0f1626]', 'bg-[#FBFBF8]', 'bg-[#f8f7f5]', 'bg-orange-500', 'bg-orange-600', 'text-orange-400', 'text-orange-700', 'text-orange-100', 'border-sky-400/30', 'tracking-[0.18em]', 'rounded-[10px]', 'data-portal-tabs', 'data-portal-tab=', 'data-portal-side=', 'data-portal-sidebar']) {
  check(`a client page still carries ${hook}`, all.includes(hook), true)
}

// ------------------------------------------------- the tabs, on paper
// "I like the white background here so we can decipher side tab from screen
// area. Make all tabs like that" (2026-11-30): the four tabs built from the
// dark kit sit on paper like Video scripts, with the navy sidebar beside.
const tabPages = ['src/pages/ClientDashboardPage.jsx', 'src/pages/ClientRevenuePage.jsx', 'src/pages/ClientVideosPage.jsx', 'src/pages/ClientBillingPage.jsx', 'src/pages/ClientRoadmapPage.jsx']
check('each tab marks all three of its roots (loading, not valid, the page)', tabPages.map((f) => read(f).split('data-portal-page className="min-h-screen bg-[#070b14]').length - 1), [3, 3, 3, 3, 3])
check('and paints the body paper, to the edges of a phone', tabPages.map((f) => read(f).includes("document.body.style.background = '#f8f7f5'")), tabPages.map(() => true))
check('the signup page has no sidebar and stays navy', [read('src/pages/ClientJoinPage.jsx').includes('data-portal-page'), read('src/pages/ClientJoinPage.jsx').includes("document.body.style.background = '#0d1b23'")], [false, true])
check('the browser bar on a phone is the paper of the tab bar', /<meta name="theme-color" content="#f8f7f5" \/>/.test(read('client.html')), true)
check('a tab page is paper, its cards white', [/html\.wc-client \[data-portal-page\] \{\s*background-color: var\(--wc-paper\);/.test(bare), /\[data-portal-page\] \.bg-\\\[\\#0f1626\\\] \{\s*background-color: #ffffff;/.test(bare)], [true, true])
const turn = bare.match(/\[data-portal-page\] > :not\(\[data-portal-sidebar\]\) \{([^}]*)\}/)?.[1] || ''
check('the palette is turned over in the content, never in the sidebar', [/--color-white: #0b0f14;/.test(turn), /--color-slate-200: #1e293b;/.test(turn), /--color-emerald-300: #047857;/.test(turn), /--color-sky-300: #8a5a06;/.test(turn)], [true, true, true, true])
const back = bare.match(/:is\(\[data-lightbox\], \[class\*='bg-black'\], \[class\*='bg-\[#0b1220\]'\]\) \{([^}]*)\}/)?.[1] || ''
check('and turned back inside what stays dark: pictures, the full-size view, a chart readout', [/--color-white: #ffffff;/.test(back), /--color-slate-200: #e2e8f0;/.test(back), /--color-emerald-300: #6ee7b7;/.test(back)], [true, true, true])
check('every colour turned over is turned back', (turn.match(/--color-[a-z]+-?\d*/g) || []).filter((v) => !back.includes(`${v}:`)), [])
check('the pages still carry what the turn-back looks for', [read('src/pages/ClientDashboardPage.jsx').includes('data-lightbox'), read('src/pages/ClientDashboardPage.jsx').includes('bg-black/'), read('src/pages/ClientVideosPage.jsx').includes('bg-black'), read('src/components/reports/ChannelDailyChart.jsx').includes('bg-[#0b1220]/95')], [true, true, true, true])
check('the daily chart\'s dark grid is lightened on a white card', [/svg line\[stroke='#1e293b'\]/.test(bare), read('src/lib/channels.js').includes("grid: '#1e293b'")], [true, true])

console.log(failures === 0 ? '\nAll client theme checks pass' : `\n${failures} FAILED`)
process.exit(failures ? 1 : 0)
