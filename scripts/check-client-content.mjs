// Self-check for the client's Content tab: the images beside the videos,
// the names they download under, the words, the share menu's fallbacks, and
// the rename (the label changes, the address does not).
// Run: node scripts/check-client-content.mjs
import { readFileSync, existsSync } from 'node:fs'
import { STATIC_SIZES, contentCounts, contentFeed, contentMessage, contentSummary, mainFile, mergeClientStatics, otherFiles, sectionsFor, shapeStatic, sizeLabel, staticDetail, staticDownloadName } from '../src/lib/clientContent.js'
import { shapeVideo } from '../src/lib/clientVideos.js'
import { PORTAL_TABS, portalPath } from '../src/lib/clientPortal.js'
import { homeScreenLabel } from '../src/lib/homeScreen.js'
import { KINDS } from '../netlify/lib/preview.js'

let failures = 0
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failures++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`)
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`)
}
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
const today = new Date('2026-11-30T12:00:00')

// ------------------------------------------------------------- one image
const row = { stamp: '1795911301917', name: '$99 Heat Check', ad_name: 'WC_Acme | Nov 3 | static', published_at: '2026-11-03T15:00:00Z', caption: '  Furnace ready for winter?  ', files: [{ size: 'story', path: 'ads/c1/1795911301917-story.png' }, { size: 'feed', path: 'ads/c1/1795911301917-feed.png' }, { size: 'square', path: 'ads/c1/1795911301917-square.png' }] }
const s = shapeStatic(row)
check('an image: its name, its caption trimmed, its files portrait first', [s.stamp, s.name, s.caption, s.files.map((f) => `${f.size}:${f.label}`)], ['1795911301917', '$99 Heat Check', 'Furnace ready for winter?', ['feed:Portrait', 'square:Square', 'story:Story']])
check('the card shows and downloads the portrait size; the rest are the other sizes', [mainFile(s).path, otherFiles(s).map((f) => f.label)], ['ads/c1/1795911301917-feed.png', ['Square', 'Story']])
check('with no portrait file the next size leads', mainFile(shapeStatic({ ...row, files: [row.files[0], row.files[2]] })).size, 'square')
check('no headline: the ad name; neither: a plain word', [shapeStatic({ ...row, name: ' ' }).name, shapeStatic({}).name], ['WC_Acme | Nov 3 | static', 'Image ad'])
check('a file with no path is left out, and an image with no file left is not shown', [shapeStatic({ ...row, files: [{ size: 'feed', path: '' }, row.files[0]] }).files.length, mergeClientStatics([row, { ...row, stamp: '2', files: [] }, { stamp: '3' }]).map((x) => x.stamp)], [1, ['1795911301917']])
check('the order the database gave is kept (newest first)', mergeClientStatics([{ ...row, stamp: 'b' }, { ...row, stamp: 'a' }]).map((x) => x.stamp), ['b', 'a'])
check('a size this file has not met still gets a label', [sizeLabel('banner'), sizeLabel(''), shapeStatic({ ...row, files: [{ size: 'banner', path: 'p.png' }, row.files[1]] }).files.map((f) => f.size)], ['Banner', 'Image', ['feed', 'banner']])
check('the three sizes, portrait first', STATIC_SIZES.map((x) => x.key), ['feed', 'square', 'story'])

// ------------------------------------------------------------- the words
check('the download name is the headline made safe, then the size', [staticDownloadName(s, mainFile(s)), staticDownloadName(s, otherFiles(s)[1]), staticDownloadName({ name: '' }, { size: 'feed' }), staticDownloadName({ name: '---' }, {})], ['99-Heat-Check-portrait.png', '99-Heat-Check-story.png', 'image-portrait.png', 'image-image.png'])
check('the download name is never long', staticDownloadName({ name: 'x'.repeat(300) }, { size: 'story' }).length, 80)
check('the line under an image', [staticDetail(s, today), staticDetail(shapeStatic({ ...row, files: [row.files[0]] }), today), staticDetail(shapeStatic({ files: [row.files[0]] }), today)], ['Published Nov 3 · 3 sizes', 'Published Nov 3', ''])
const v = shapeVideo({ ad_id: '1', name: 'A video', source: 'crm', storage_path: 'c1/a.mp4', caption: ' Words for it ' })
check('a video carries its caption when the CRM wrote one', [v.caption, shapeVideo({ ad_id: '2' }).caption], ['Words for it', ''])
check('how many of each', contentCounts([v, v], [s]), { all: 3, videos: 2, images: 1 })
check('the sentence at the top', [contentSummary([], []), contentSummary([v], []), contentSummary([v, v], [s]), contentSummary([], [s, s]), contentSummary(null, null)], [
  'Nothing has gone live on your account yet.',
  '1 video from your ads, here to download and post.',
  '2 videos and 1 image from your ads, here to download and post.',
  '2 images from your ads, here to download and post.',
  'Nothing has gone live on your account yet.',
])
check('what a filter shows: All is one list, the others one kind', [sectionsFor('all'), sectionsFor('videos'), sectionsFor('images'), sectionsFor('nope')], [{ feed: true, videos: false, images: false }, { feed: false, videos: true, images: false }, { feed: false, videos: false, images: true }, { feed: true, videos: false, images: false }])
// "Organized by most recently published even if it is static or video" (2026-11-30).
const V = (adId, publishedAt) => ({ adId, publishedAt })
const S = (stamp, publishedAt) => ({ stamp, publishedAt })
const FEED = contentFeed([V('v-nov11', '2026-11-11T15:00:00+00:00'), V('v-oct14', '2026-10-14T00:00:00+00:00'), V('v-nodate', '')], [S('s-nov23', '2026-11-23T15:00:00+00:00'), S('s-nov04', '2026-11-04T09:30:00Z'), S('s-oct14', '2026-10-14T00:00:00+00:00')])
check('videos and images in one list, newest first', FEED.map((f) => f.key), ['image:s-nov23', 'video:v-nov11', 'image:s-nov04', 'video:v-oct14', 'image:s-oct14', 'video:v-nodate'])
check('each says what it is and carries its own card data', [FEED[0].kind, FEED[1].kind, FEED[0].item.stamp, FEED[1].item.adId], ['image', 'video', 's-nov23', 'v-nov11'])
check('the same moment keeps the order it came in; no date goes last', [FEED[3].kind, FEED[4].kind, FEED[5].key], ['video', 'image', 'video:v-nodate'])
check('a time zone does not fool the order', contentFeed([V('late', '2026-11-04T23:30:00-06:00')], [S('early', '2026-11-05T01:00:00+00:00')]).map((f) => f.key), ['video:late', 'image:early'])
check('nothing in, nothing out', [contentFeed([], []), contentFeed(undefined, undefined)], [[], []])
check('the page draws the one list for All and a kind for the others', [/show\.feed && \(\s*<section className="mt-6" data-feed>/.test(readFileSync(new URL('../src/pages/ClientVideosPage.jsx', import.meta.url), 'utf8')), /f\.kind === 'video' \? <VideoCard key=\{f\.key\}/.test(readFileSync(new URL('../src/pages/ClientVideosPage.jsx', import.meta.url), 'utf8'))], [true, true])
const page = read('src/pages/ClientVideosPage.jsx')
check('no em dashes in the words', /[—–]/.test([read('src/lib/clientContent.js'), page, KINDS.videos.description].join(' ')), false)
check('a client reads "images", never "statics"', /statics?\b/i.test(page.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '').replace(/data\??\.statics|mergeClientStatics|staticDetail|staticDownloadName/g, '')), false)

// ------------------------------------------------------------- the message
const msg = contentMessage({ firstName: 'Dana Smith', url: 'https://x/videos/tok' })
check('the message to a client: their first name, their Content link, what to tap', [msg.startsWith('Hey Dana, '), msg.includes('Here is your Content page: https://x/videos/tok'), msg.includes('Tap Download or Share on anything there')], [true, true, true])
check('no name on file: no name, and no gap where it would be', contentMessage({ url: 'u' }).startsWith('Hey, everything'), true)
check('it says why to post, and has no dashes', [/check your page before they call/.test(msg), /[\u2014\u2013]/.test(msg)], [true, false])
const panel = read('src/components/ClientDashboardsPanel.jsx')
check('the Reports page copies it with the client\'s own Content link', [panel.includes("publicLink(portalPath('videos', c.dashboard_token))"), panel.includes('data-content-message'), panel.includes('Copy content message')], [true, true, true])

// ------------------------------------------------------------- the rename
const tab = PORTAL_TABS.find((t) => t.key === 'videos')
check('the tab is Content, at the address it always had', [tab.label, tab.prefix, portalPath('videos', 'tok')], ['Content', '/videos/', '/videos/tok'])
check('the icon on a phone and the link preview say content', [homeScreenLabel('/videos/abc'), KINDS.videos.title('Acme'), KINDS.videos.title(''), existsSync(new URL(`../public${KINDS.videos.image}`, import.meta.url))], ['My Content', 'Your content for Acme', 'Your content', true])
check('the page is named Content and keeps the tab key the bar and the sidebar know', [page.includes('>Content</p>'), page.includes('`Content for ${data.client.name}`'), page.includes('<PortalTabs token={token} active="videos" dark />'), page.includes('<PortalSidebar token={token} active="videos" name={name} />')], [true, true, true, true])
check('no public /content/ address: that is the CRM\'s own page', [read('src/lib/publicSite.js').includes("'/content/'"), read('src/App.jsx').includes('path="/content/:token"')], [false, false])

// ------------------------------------------------------------- the wiring
const sql = read('supabase/client-content.sql')
check('the one read hands back the images beside the videos, for anon, by token', [sql.includes('function client_videos_load(p_token text)'), sql.includes("'statics', coalesce("), sql.includes("'videos', coalesce("), sql.includes('grant execute on function client_videos_load(text) to anon, authenticated'), sql.includes('security definer')], [true, true, true, true, true])
check('only published statics, once each, with the files under their stamp', [sql.includes('p.size_key is not null and p.stamp is not null'), sql.includes('group by p.stamp'), sql.includes("cf.storage_path like 'ads/' || (select id from c)::text || '/' || l.stamp || '-%'"), sql.includes('f.files is not null')], [true, true, true, true])
check('the captions come from the copy written for the ad', [sql.includes("nullif(btrim(s.primary_text), '')"), sql.includes("a.copy->>'primary_text'")], [true, true])
check('the videos rule did not change', [sql.includes('p.video_id is not null or p.size_key is null'), sql.includes('video_plays > 0'), sql.includes('a.meta_video_id = p.video_id')], [true, true, true])
check('the page shows images with a download, the other sizes, a share and a caption', ['data-image-card', 'data-image-download', 'data-image-size', 'data-share', 'data-caption-copy', 'data-content-filter', 'mergeClientStatics(data?.statics)'].map((m) => page.includes(m)), [true, true, true, true, true, true, true])
check('share is offered only where the browser can share that kind of file', [page.includes("canShareFiles('video/mp4')"), page.includes("canShareFiles('image/png')"), page.includes('{canShare && <ShareButton')], [true, true, true])
const share = read('src/lib/shareFile.js')
check('the share menu: closing it is not an error, and a tap gone stale asks for one more', [share.includes("if (err?.name === 'AbortError') return 'cancelled'"), share.includes("if (err?.name === 'NotAllowedError') return 'blocked'"), page.includes("setState(out === 'blocked' ? 'ready' : 'idle')"), page.includes('if (!file.current) {')], [true, true, true, true])
check('a video shares only when we hold the file', page.indexOf("if (way === 'download') {") < page.indexOf('<ShareButton url={publicUrl(v.path)}') && page.indexOf('<ShareButton url={publicUrl(v.path)}') < page.indexOf("if (way === 'meta') {"), true)

console.log(failures === 0 ? '\nAll client content checks pass' : `\n${failures} FAILED`)
process.exit(failures ? 1 : 0)
