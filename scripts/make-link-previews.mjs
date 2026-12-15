// Draws the card image for every kind of client link (public/og-*.png): the
// picture a message app shows beside the link.
//
//   node scripts/make-link-previews.mjs
//
// "Can we update the link previews to match what the link is for and the new
// theme" (2026-11-30). The cards wear the agency website's look, the same as
// the pages they open (src/client-theme.css): the paper header with the logo
// and the gold rule, the navy ground, Anton capitals with the second line in
// gold.
//
// LAID OUT FOR A SQUARE CROP. Slack and WhatsApp often show only the middle
// square of a card, so everything that matters (the logo, the two words, the
// line under them) sits inside the middle 630px. The stripes at the edges
// are there to be cut off.
//
// A tool, not a check: it is not run by `npm run check`. It needs Playwright
// with Chromium on the machine (not a dependency of the app) and the network
// for the two fonts. Run it again after changing the words below or adding a
// kind to netlify/lib/preview.js; scripts/check-link-preview.mjs fails if a
// kind has no card or a card is the wrong size.

import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { KINDS } from '../netlify/lib/preview.js'

const require = createRequire(import.meta.url)
const { chromium } = require('playwright')

// What each card says: a short label, two words (the second in gold), and
// one line. No long dashes: these are read by clients.
export const CARDS = {
  dashboard: { eyebrow: 'Live numbers', lines: ['Live KPI', 'Dashboard'], sub: 'Leads, spend and cost per lead. Updated every morning.' },
  report: { eyebrow: 'Last week', lines: ['Weekly', 'Ads Report'], sub: 'Your week in ads, in plain words.' },
  scripts: { eyebrow: 'Film this week', lines: ['Video', 'Scripts'], sub: 'Tap one, read it off your phone, film it.' },
  videos: { eyebrow: 'Yours to post', lines: ['Your', 'Content'], sub: 'Every video and image from your ads, ready to download and post.' },
  pay: { eyebrow: 'Secure checkout', lines: ['Your', 'Billing'], sub: 'Your plan and your payments, through Stripe.' },
  revenue: { eyebrow: 'Month by month', lines: ['Revenue', 'Tracking'], sub: 'Log each month. Watch your business grow.' },
  roadmap: { eyebrow: 'Your next 90 days', lines: ['90-Day', 'Roadmap'], sub: 'Where you stand, and what we do next.' },
  join: { eyebrow: 'Welcome', lines: ['Get', 'Started'], sub: 'Your plan with The Working Class Marketing.' },
}

const W = 1200
const H = 630
const logo = `data:image/jpeg;base64,${readFileSync(new URL('../public/brand/wc-logo.jpg', import.meta.url)).toString('base64')}`

const html = (card) => `<!doctype html>
<html><head><meta charset="utf-8">
<link href="https://fonts.googleapis.com/css2?family=Anton&family=DM+Sans:wght@500;700&display=swap" rel="stylesheet">
<style>
  * { box-sizing: border-box; margin: 0; }
  body { width: ${W}px; height: ${H}px; overflow: hidden; background: #0d1b23; color: #fff; font-family: 'DM Sans', sans-serif; }
  .top { height: 168px; background: #f8f7f5; border-bottom: 8px solid #e0a02a; display: flex; align-items: center; justify-content: center; }
  .top img { height: 132px; display: block; }
  .body { position: relative; height: ${H - 168}px; display: flex; align-items: center; justify-content: center; }
  /* The safety stripes at the edges: cut off by a square crop, on purpose. */
  .edge { position: absolute; top: 0; bottom: 0; width: 150px; background: repeating-linear-gradient(-45deg, #e0a02a 0 22px, transparent 22px 44px); opacity: 0.9; }
  .edge.l { left: 0; -webkit-mask: linear-gradient(90deg, #000 30%, transparent); mask: linear-gradient(90deg, #000 30%, transparent); }
  .edge.r { right: 0; -webkit-mask: linear-gradient(270deg, #000 30%, transparent); mask: linear-gradient(270deg, #000 30%, transparent); }
  .mid { width: 590px; text-align: center; }
  .eyebrow { display: inline-flex; align-items: center; gap: 14px; font-weight: 700; font-size: 25px; letter-spacing: 0.2em; text-transform: uppercase; color: #e0a02a; }
  .eyebrow::before { content: ''; width: 20px; height: 20px; background: #e0a02a; }
  h1 { margin-top: 14px; font-family: 'Anton', Impact, sans-serif; font-weight: 400; text-transform: uppercase; letter-spacing: 0.005em; line-height: 0.96; font-size: 138px; white-space: nowrap; }
  h1 span { display: block; width: max-content; margin: 0 auto; }
  h1 .hl { color: #e0a02a; }
  .sub { margin: 18px auto 0; max-width: 560px; font-weight: 500; font-size: 28px; line-height: 1.3; color: #e8edf1; text-wrap: balance; }
</style></head>
<body>
  <div class="top"><img src="${logo}" alt=""></div>
  <div class="body">
    <div class="edge l"></div><div class="edge r"></div>
    <div class="mid">
      <div class="eyebrow">${card.eyebrow}</div>
      <h1><span>${card.lines[0]}</span><span class="hl">${card.lines[1]}</span></h1>
      <p class="sub">${card.sub}</p>
    </div>
  </div>
</body></html>`

const missing = Object.keys(KINDS).filter((k) => !CARDS[k])
if (missing.length) {
  console.error(`No card words for: ${missing.join(', ')}. Add them to CARDS in this file.`)
  process.exit(1)
}

const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 })
// Inside page.evaluate the code runs in the browser, where globalThis is the page's window.
for (const [kind, k] of Object.entries(KINDS)) {
  await page.setContent(html(CARDS[kind]), { waitUntil: 'networkidle' })
  await page.evaluate(() => globalThis.document.fonts.ready)
  const fonts = await page.evaluate(() => [globalThis.document.fonts.check("138px 'Anton'"), globalThis.document.fonts.check("500 28px 'DM Sans'")])
  if (fonts.includes(false)) {
    console.error('The fonts did not load (no network?). Nothing was written.')
    process.exit(1)
  }
  // The two words must fit the middle of the card, and the whole column its height: shrink until they do.
  const fit = await page.evaluate(() => {
    const h1 = globalThis.document.querySelector('h1')
    const mid = globalThis.document.querySelector('.mid')
    const body = globalThis.document.querySelector('.body')
    let size = 138
    const wide = () => Math.max(...[...h1.children].map((s) => s.getBoundingClientRect().width))
    while ((wide() > 570 || mid.getBoundingClientRect().height > body.getBoundingClientRect().height - 76) && size > 60) {
      size -= 2
      h1.style.fontSize = `${size}px`
    }
    const r = mid.getBoundingClientRect()
    return { size, left: Math.round(r.left), right: Math.round(r.right), wide: Math.round(wide()) }
  })
  const file = new URL(`../public${k.image}`, import.meta.url)
  writeFileSync(file, await page.screenshot({ type: 'png' }))
  console.log(`${k.image}  ${CARDS[kind].lines.join(' ')}  (headline ${fit.size}px, ${fit.wide}px wide, column ${fit.left} to ${fit.right})`)
}
await browser.close()
