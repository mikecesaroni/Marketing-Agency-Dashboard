// Self-check for the client portal: one link, several tabs.
// Run: node scripts/check-client-portal.mjs
import { readFileSync } from 'node:fs'
import { PORTAL_TABS, portalLinkPath, portalPath, portalTabFor } from '../src/lib/clientPortal.js'
import { PUBLIC_PREFIXES } from '../src/lib/publicSite.js'

let failures = 0
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failures++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`)
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`)
}
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')

check('six tabs today: numbers, scripts, content, revenue, billing and roadmap', PORTAL_TABS.map((t) => t.key), ['numbers', 'scripts', 'videos', 'revenue', 'billing', 'roadmap'])
check('every tab is a client page', PORTAL_TABS.every((t) => PUBLIC_PREFIXES.includes(t.prefix)), true)
check('the address of a tab', [portalPath('numbers', 'tok'), portalPath('scripts', 'tok'), portalPath('videos', 'tok'), portalPath('revenue', 'tok'), portalPath('billing', 'tok'), portalPath('roadmap', 'tok'), portalPath('nope', 'tok')], ['/dashboard/tok', '/scripts/tok', '/videos/tok', '/revenue/tok', '/pay/tok', '/roadmap/tok', '/dashboard/tok'])
check('the tab an address is on', [portalTabFor('/dashboard/tok'), portalTabFor('/scripts/tok'), portalTabFor('/videos/tok'), portalTabFor('/revenue/tok'), portalTabFor('/pay/tok'), portalTabFor('/roadmap/tok'), portalTabFor('/report/tok'), portalTabFor('/dashboard/'), portalTabFor('/')], ['numbers', 'scripts', 'videos', 'revenue', 'billing', 'roadmap', '', '', ''])
check('the one link to send opens on the numbers', portalLinkPath('tok'), '/dashboard/tok')
check('no em dashes in the tab words', /[—–]/.test(JSON.stringify(PORTAL_TABS)), false)

// Every tab's page renders the tab bar, and the router serves every tab in both lists.
const app = read('src/App.jsx')
for (const t of PORTAL_TABS) {
  const route = `path="${t.prefix}:token"`
  check(`${t.key}: routed on the CRM and on the client-facing site`, app.split(route).length - 1, 2)
}
check('the dashboard renders the tabs as the numbers tab', /<PortalTabs token=\{token\} active="numbers" dark \/>/.test(read('src/pages/ClientDashboardPage.jsx')), true)
check('the scripts page renders the tabs as the scripts tab', /<PortalTabs token=\{token\} active="scripts" \/>/.test(read('src/pages/ScriptStudioPage.jsx')), true)
check('the videos page renders the tabs as the videos tab', /<PortalTabs token=\{token\} active="videos" dark \/>/.test(read('src/pages/ClientVideosPage.jsx')), true)
check('the revenue page renders the tabs as the revenue tab', /<PortalTabs token=\{token\} active="revenue" dark \/>/.test(read('src/pages/ClientRevenuePage.jsx')), true)
check('the billing page renders the tabs as the billing tab', /<PortalTabs token=\{token\} active="billing" dark \/>/.test(read('src/pages/ClientBillingPage.jsx')), true)
check('the roadmap page renders the tabs as the roadmap tab', /<PortalTabs token=\{token\} active="roadmap" dark \/>/.test(read('src/pages/ClientRoadmapPage.jsx')), true)
// On a computer the pages go down the left like the CRM; the top bar is for phones.
const sidebarOn = (file, key) => new RegExp(`<PortalSidebar token=\\{token\\} active="${key}"`).test(read(file)) && /lg:pl-64/.test(read(file))
check('every page renders the sidebar and clears it', [sidebarOn('src/pages/ClientDashboardPage.jsx', 'numbers'), sidebarOn('src/pages/ScriptStudioPage.jsx', 'scripts'), sidebarOn('src/pages/ClientVideosPage.jsx', 'videos'), sidebarOn('src/pages/ClientRevenuePage.jsx', 'revenue'), sidebarOn('src/pages/ClientBillingPage.jsx', 'billing'), sidebarOn('src/pages/ClientRoadmapPage.jsx', 'roadmap')], [true, true, true, true, true, true])
check('the sidebar is for computers, the bar for phones', [/hidden lg:fixed .*lg:flex lg:w-64/.test(read('src/components/PortalSidebar.jsx')), /lg:hidden/.test(read('src/components/PortalTabs.jsx'))], [true, true])
// Five tabs fit a 360px phone: one column each, the icon over a short word.
const tabs = read('src/components/PortalTabs.jsx')
check('the bar gives each of the six tabs a column, the icon over the word', [tabs.includes("6: 'grid-cols-6'"), /flex min-h-\[56px\] flex-col items-center/.test(tabs), /sm:flex-row/.test(tabs)], [true, true, false])
check('a phone shows the short label, and the full name is still read out', [/\{t\.short \|\| t\.label\}/.test(tabs), /aria-label=\{t\.label\}/.test(tabs)], [true, true])
// "Revenue Tracking" stacks as two words, so every label sits in a two-line
// box (the icons stay level) and no single word may be wider than a tab.
check('labels may wrap, in a box two lines tall', [/whitespace-nowrap/.test(tabs), /flex h-\[26px\] max-w-full items-center/.test(tabs)], [false, true])
check('every word of a phone label fits a fifth of a small phone', PORTAL_TABS.every((t) => (t.short || t.label).split(' ').every((w) => w.length <= 8)), true)
check('the revenue tab reads Revenue Tracking', PORTAL_TABS.find((t) => t.key === 'revenue').label, 'Revenue Tracking')
check('every tab has an icon', PORTAL_TABS.map((t) => tabs.includes(`${t.key}: (`)), PORTAL_TABS.map(() => true))

console.log(failures === 0 ? '\nAll client portal checks pass' : `\n${failures} FAILED`)
process.exit(failures ? 1 : 0)
