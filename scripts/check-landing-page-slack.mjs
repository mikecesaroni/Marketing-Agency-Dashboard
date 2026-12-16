// The landing-page channel message, without a database. The SQL trigger
// posts this same shape. Run: node scripts/check-landing-page-slack.mjs
import { readFileSync } from 'node:fs'
import { channelPlain, landingPageSlack, offerFromHtml, publicHttps, screenshotUrls, shouldAnnounce } from '../src/lib/landingPageSlack.js'

let failures = 0
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failures++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`)
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`)
}

const page = '<html><head><meta property="og:title" content="Ignored title"><meta name="description" content="Ignored description"></head><body><h1>Save $500 on a new heating or AC system install</h1></body></html>'
const titled = '<html><head><meta property="og:title" content="Spring install special"><meta name="description" content="A longer description"></head><body><p>No heading</p></body></html>'
const described = '<html><head><meta name="description" content="Book a tune-up this week"></head><body></body></html>'
const social = '<html><head><meta property="og:description" content="Neighbors save on a new system"></head></html>'
const taxed = '<h1>Acme 12-3456789 installs</h1>'
const long = `<h1>${'A'.repeat(180)}</h1>`

check('the first heading is the offer, ahead of the page title and the description', offerFromHtml(page), 'Save $500 on a new heating or AC system install')
check('with no heading, the page title is the offer', offerFromHtml(titled), 'Spring install special')
check('with neither, the description is the offer', offerFromHtml(described), 'Book a tune-up this week')
check('the social description is the last fallback', offerFromHtml(social), 'Neighbors save on a new system')
check('a tax id is not repeated, and a long line is cut', [offerFromHtml(taxed), offerFromHtml(long).length, offerFromHtml(long).endsWith('…')], ['Acme installs', 140, true])
check('a heading buried in a script tag is not the offer', offerFromHtml('<script><h1>Ignore me</h1></script><h1>The real offer</h1>'), 'The real offer')
check('an empty page has no offer', offerFromHtml('<html></html>'), '')

check('only a public https address is fetched or pictured', [
  publicHttps('https://belk.example/spring'),
  publicHttps('http://belk.example/spring'),
  publicHttps('https://localhost/spring'),
  publicHttps('https://files.local/spring'),
  publicHttps('https://10.0.0.5/spring'),
  publicHttps('https://192.168.1.4/spring'),
  publicHttps('https://127.0.0.1/spring'),
  publicHttps('https://user:pw@belk.example/spring'),
], ['https://belk.example/spring', '', '', '', '', '', '', ''])

const shots = screenshotUrls('https://belk.example/spring')
const longPage = `https://belk.example/${'a'.repeat(1950)}`
const longShots = screenshotUrls(longPage)
check('the pictures are Microlink addresses Slack can fetch, desktop and phone, with no key', [
  shots.desktop.startsWith('https://api.microlink.io/?url='),
  shots.desktop.includes(encodeURIComponent('https://belk.example/spring')),
  shots.desktop.includes('screenshot=true&meta=false&embed=screenshot.url'),
  shots.desktop.includes('viewport.width=1280&viewport.height=800'),
  shots.desktop.includes('waitUntil=load&waitForTimeout=8000'),
  shots.phone.includes('viewport.width=390&viewport.height=844&viewport.isMobile=true'),
  shots.phone.includes('waitUntil=load&waitForTimeout=8000'),
  shots.desktop.length > 0 && shots.desktop.length <= 2000 && shots.phone.length > 0 && shots.phone.length <= 2000,
  /[?&](?:key|apikey|token)=/i.test(`${shots.desktop} ${shots.phone}`),
  screenshotUrls('http://belk.example/spring'),
  longPage.length <= 2000,
  publicHttps(longPage) === longPage,
  longShots,
], [true, true, true, true, true, true, true, true, false, { desktop: '', phone: '' }, true, true, { desktop: '', phone: '' }])

const msg = landingPageSlack({
  clientName: 'Belk Heating',
  pageName: 'Spring special',
  offer: 'Save $500 on a new heating or AC system install',
  url: 'https://belk.example/spring',
  by: 'Kyle',
  verb: 'added',
})
check('the message is one line, the offer, the link and the phone picture', [
  msg.text,
  msg.blocks[0].text.text,
  msg.blocks.slice(1).map((b) => [b.type, b.title.text, b.image_url]),
  msg.blocks.some((b) => b.title?.text === 'Desktop' || b.alt_text?.includes('desktop')),
  msg.unfurl_links,
  msg.unfurl_media,
], [
  'Kyle added a landing page for Belk Heating: Spring special. Save $500 on a new heating or AC system install https://belk.example/spring',
  ':page_facing_up: *Kyle* added *Spring special* for *Belk Heating*\nSave $500 on a new heating or AC system install\n<https://belk.example/spring|View page>',
  [['image', 'Phone', shots.phone]],
  false,
  false,
  false,
])

const named = landingPageSlack({ clientName: 'Belk & Co', pageName: 'A <page>', offer: '', url: 'https://belk.example/spring', by: 'Sam', verb: 'published' })
check('a name cannot break the line, and a page with no offer still shows its phone picture', [
  named.text.startsWith('Sam published a landing page for Belk & Co: A <page>'),
  named.blocks[0].text.text.includes('*Belk &amp; Co*'),
  named.blocks[0].text.text.includes('*A &lt;page&gt;*'),
  named.blocks[0].text.text.includes('Save $500'),
  named.blocks.filter((b) => b.type === 'image').map((b) => b.title.text),
], [true, true, true, false, ['Phone']])

check('the same page and the same link are not posted twice', [
  shouldAnnounce({ op: 'INSERT', newUrl: 'https://belk.example/spring' }),
  shouldAnnounce({ op: 'INSERT', newUrl: 'not a link' }),
  shouldAnnounce({ op: 'UPDATE', oldUrl: 'https://belk.example/spring', newUrl: 'https://belk.example/spring/', oldPrimary: true, newPrimary: true }),
  shouldAnnounce({ op: 'UPDATE', oldUrl: 'https://belk.example/spring', newUrl: 'https://belk.example/fall', lastPostedUrl: 'https://belk.example/spring' }),
  shouldAnnounce({ op: 'UPDATE', oldUrl: 'https://belk.example/spring', newUrl: 'https://belk.example/spring', oldPrimary: false, newPrimary: true }),
  shouldAnnounce({ op: 'UPDATE', oldUrl: 'https://belk.example/spring/', newUrl: 'https://belk.example/spring', oldPrimary: false, newPrimary: true, lastPostedUrl: 'https://belk.example/spring' }),
], [true, false, false, true, true, false])

check('ampersands in the offer stay words in the notification and are escaped in the line', [
  channelPlain('Save $500 & a tune-up'),
  landingPageSlack({ clientName: 'Belk', pageName: 'Spring', offer: 'Save $500 & a tune-up', url: 'https://belk.example/spring', by: 'Kyle' }).text.includes('Save $500 & a tune-up'),
], ['Save $500 &amp; a tune-up', true])

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
const sqlFn = (sql, name) => {
  const marker = `create or replace function public.${name}`
  const start = sql.indexOf(marker)
  const end = start < 0 ? -1 : sql.indexOf('end $$;', start)
  return start < 0 || end < 0 ? '' : sql.slice(start, end + 'end $$;'.length)
}
const pageSql = read('supabase/slack-page-and-optimize.sql')
const fixSql = read('supabase/slack-landing-page-preview-fix.sql')
const js = read('src/lib/landingPageSlack.js')
const shotSql = sqlFn(pageSql, 'landing_page_shot')
const noteSql = sqlFn(pageSql, 'landing_page_channel_note')
const creates = [...fixSql.matchAll(/create or replace function public\.([a-z_]+)/g)].map((m) => m[1])
check('both SQL files build the same phone picture as this message', [
  shotSql !== '' && shotSql === sqlFn(fixSql, 'landing_page_shot'),
  noteSql !== '' && noteSql === sqlFn(fixSql, 'landing_page_channel_note'),
  shotSql.includes('&waitUntil=load&waitForTimeout=8000') && shotSql.includes('length(shot) > 2000'),
  shotSql.includes('viewport.width=390&viewport.height=844&viewport.isMobile=true') && shotSql.includes('viewport.width=1280&viewport.height=800'),
  shotSql.includes("language plpgsql immutable set search_path = ''") && !shotSql.includes('security definer'),
  noteSql.includes("language plpgsql security definer set search_path = ''"),
  noteSql.includes("'text', 'Phone'") && !noteSql.includes("'text', 'Desktop'"),
  noteSql.includes('slack_posted_url') && noteSql.includes("kind = 'page'") && noteSql.includes('insert into public.team_digests'),
  pageSql.includes('revoke all on function public.landing_page_shot(text, boolean) from public, anon, authenticated;'),
  pageSql.includes('revoke all on function public.landing_page_channel_note() from public, anon, authenticated;'),
  fixSql.includes('revoke all on function public.landing_page_shot(text, boolean) from public, anon, authenticated;'),
  fixSql.includes('revoke all on function public.landing_page_channel_note() from public, anon, authenticated;'),
  creates,
  js.includes('&waitUntil=load&waitForTimeout=8000') && js.includes("imageBlock(shots.phone, `${page} on a phone`, 'Phone')") && !js.includes('imageBlock(shots.desktop'),
  shots.phone.includes('waitUntil=load&waitForTimeout=8000') && shots.phone.length <= 2000 && !msg.blocks.some((b) => b.title?.text === 'Desktop'),
], [true, true, true, true, true, true, true, true, true, true, true, true, ['landing_page_shot', 'landing_page_channel_note'], true, true])

console.log(failures === 0 ? '\nAll checks passed' : `\n${failures} FAILED`)
process.exit(failures ? 1 : 0)
