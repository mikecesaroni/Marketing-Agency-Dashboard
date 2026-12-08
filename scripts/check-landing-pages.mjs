// Self-check for the landing pages arithmetic. Run: node scripts/check-landing-pages.mjs
import { readFileSync } from 'node:fs'
import { NO_LANDING_PAGE, checkPublishLink, defaultMetaLink, guessPurpose, labelFromUrl, landingPageInfo, landingPagesBlock, landingPagesForBot, normalizeUrl, pagesForMetaLink, pagesText, pageTitle, pickPublishPage, resolveAdLink, shortUrl, sortPages } from '../src/lib/landingPages.js'

let failures = 0
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failures++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`)
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`)
}

check('a bare domain and path gets https', normalizeUrl('workingclassgroup.com/dynamic-flow'), 'https://workingclassgroup.com/dynamic-flow')
check('a full link is kept, UTM and all', normalizeUrl('https://x.com/p?utm_source=facebook&utm_medium=paid'), 'https://x.com/p?utm_source=facebook&utm_medium=paid')
check('words are not an address', [normalizeUrl('dynamic flow'), normalizeUrl(''), normalizeUrl('localhost'), normalizeUrl('ftp://x.com/a')], ['', '', '', ''])
check('shortUrl drops scheme, www and the trailing slash', shortUrl('https://www.workingclassgroup.com/reliable-heating-and-cooling/'), 'workingclassgroup.com/reliable-heating-and-cooling')
check('label from the last path segment', labelFromUrl('workingclassgroup.com/reliable-heating-and-cooling'), 'Reliable Heating And Cooling')
check('label keeps short words upper case and drops .html', labelFromUrl('https://x.com/hvac-tune-up.html'), 'HVAC Tune Up')
check('label for a bare domain is the domain', labelFromUrl('https://www.reliableheatandair.com/'), 'reliableheatandair.com')
check('purpose guesses', [guessPurpose('https://x.com/book-now'), guessPurpose('https://x.com/p?utm_source=facebook'), guessPurpose('https://x.com/p?gclid=abc'), guessPurpose('https://x.com/p')], ['booking', 'meta', 'google', ''])

const pages = [
  { id: '1', url: 'https://x.com/book', purpose: 'booking', label: '', notes: '', created_at: '2026-09-01' },
  { id: '2', url: 'https://x.com/google-lp', purpose: 'google', label: 'Search page', notes: 'AW tag on it', created_at: '2026-09-02' },
  { id: '3', url: 'https://x.com/meta-b', purpose: 'meta', label: '', notes: '', created_at: '2026-09-03' },
  { id: '4', url: 'https://x.com/meta-a', purpose: 'meta', label: '', notes: '', created_at: '2026-09-01' },
  { id: '5', url: 'https://x.com/', purpose: 'site', label: '', notes: '', created_at: '2026-09-01' },
]
check('sorted by purpose then oldest first', sortPages(pages).map((p) => p.id), ['4', '3', '2', '1', '5'])
check('a title is the label, else made from the link', [pageTitle(pages[1]), pageTitle(pages[0])], ['Search page', 'Book'])
check('copy-all text', pagesText('Dynamic Flow', pages.slice(0, 2)).split('\n'), ['Dynamic Flow landing pages', '- Search page (Google Ads): https://x.com/google-lp  AW tag on it', '- Book (Booking): https://x.com/book'])
check('copy-all with nothing says so', pagesText('X', []), 'X: no landing pages saved yet.')
check('the brief block names each page by purpose', landingPagesBlock(pages.slice(1, 3)).split('\n'), ['=== LANDING PAGES (where the ads send people) ===', 'Meta ads: https://x.com/meta-b', 'Google Ads: https://x.com/google-lp (Search page). AW tag on it'])
check('no pages, no block', landingPagesBlock([]), '')
check('Meta link choices: Meta pages first, booking left out', pagesForMetaLink(pages).map((p) => p.id), ['4', '3', '5', '2'])
check('website leads pulls the saved Meta page', defaultMetaLink(pages, { needsLink: true }), 'https://x.com/meta-a')
check('with no Meta page the website page stands in', defaultMetaLink(pages.filter((p) => p.purpose !== 'meta'), { needsLink: true }), 'https://x.com/')
check('an instant-form objective leaves the box alone', defaultMetaLink(pages, { needsLink: false }), '')
check('nothing saved, nothing pulled', defaultMetaLink([], { needsLink: true }), '')

const picked = pickPublishPage(pages)
check('publish uses the newest Meta page, not an older Meta page and not a newer website page', [picked.id, picked.url], ['3', 'https://x.com/meta-b'])
check('a page marked primary wins even when it is older', pickPublishPage([{ ...pages[4], is_primary: true }, pages[2]]).url, 'https://x.com/')
check('with no Meta page the newest website page is used', pickPublishPage(pages.filter((p) => p.purpose !== 'meta')).url, 'https://x.com/')
check('a booking page is used only when nothing else is saved', pickPublishPage(pages.filter((p) => p.purpose === 'booking')).url, 'https://x.com/book')
check('no pages, no publish link', pickPublishPage([]), null)
check('the list a Bot sees names the page publish uses, and includes the id an update needs', landingPagesForBot(pages).map((p) => [p.id, p.name, p.url, p.purpose, p.primary || false]), [
  ['3', 'Meta B', 'https://x.com/meta-b', 'meta', true],
  ['2', 'Search page', 'https://x.com/google-lp', 'google', false],
  ['5', 'x.com', 'https://x.com/', 'site', false],
  ['4', 'Meta A', 'https://x.com/meta-a', 'meta', false],
  ['1', 'Book', 'https://x.com/book', 'booking', false],
])
check('an https link is kept, a bare host becomes https, http is refused', [checkPublishLink('https://x.com/p').url, checkPublishLink('x.com/p').url, checkPublishLink('http://x.com/p').error, checkPublishLink('').url], ['https://x.com/p', 'https://x.com/p', 'link has to be an https address, like https://example.com/your-page.', ''])
check('no link uses the landing page and says which', resolveAdLink('', pages), { link: 'https://x.com/meta-b', landing_page: landingPageInfo(pages[2]), source: 'landing_page' })
check('a passed https link overrides, and the main website is not consulted', resolveAdLink('https://other.example/spring', pages), { link: 'https://other.example/spring', landing_page: null, source: 'link' })
check('a passed link that is one of the saved pages names that page', resolveAdLink('https://x.com/', pages).landing_page.name, 'x.com')
check('nothing saved and no link is refused in so many words', resolveAdLink('http://nope.example', []), { error: 'link has to be an https address, like https://example.com/your-page.' })
check('nothing saved and no link names where to add one', resolveAdLink('', []), { error: NO_LANDING_PAGE })

const publishFn = readFileSync(new URL('../supabase/functions/meta-publish/index.ts', import.meta.url), 'utf8')
check('the publish function reads landing pages live and never fills a missing link from the website on the Meta card', [/link_url: a\.link_url \|\| linkUrlIn \|\| client\.website_url/.test(publishFn), /rest\/v1\/landing_pages/.test(publishFn), publishFn.includes('resolveAdLink') && publishFn.includes('NO_LANDING_PAGE')], [false, true, true])

console.log(failures === 0 ? '\nAll checks passed' : `\n${failures} FAILED`)
process.exit(failures ? 1 : 0)
