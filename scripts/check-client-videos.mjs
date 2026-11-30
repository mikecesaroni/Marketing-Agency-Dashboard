// Self-check for the client's videos tab: the shaping of a row, the ways
// to get a clip, the download name, the words, and the wiring between the
// page, the dashboard, the function and the SQL.
// Run: node scripts/check-client-videos.mjs
import { readFileSync } from 'node:fs'
import { detailLine, downloadName, driveFileUrl, durationLabel, foldUploads, frameSrc, idsNeedingMeta, linkExpired, mergeClientVideos, shapeLabel, shapeVideo, summaryLine, usablePoster, wayToGet, whenLabel } from '../src/lib/clientVideos.js'
import { KINDS } from '../netlify/lib/preview.js'

let failures = 0
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failures++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`)
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`)
}
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
const today = new Date('2026-10-19T12:00:00')

// ------------------------------------------------------------- one row
const crm = { ad_id: '120249926026630617', name: 'WC_Pillar | Oct 9 | $99 heat check', published_at: '2026-10-12T15:18:05Z', source: 'crm', video_id: '1047763368294524', storage_path: 'abc/1791573708090-Pillar-HVAC-10-09-2026.mp4', file_name: 'Pillar HVAC 10-09-2026.mp4', thumb: 'https://t/x.jpg', duration_seconds: 35.7, width: 1080, height: 1920 }
const v = shapeVideo(crm, null)
check('a CRM row: our file, the poster, the size', [v.adId, v.source, v.path, v.driveId, v.metaUrl, v.poster, v.seconds, v.width, v.height, v.videoId], ['120249926026630617', 'crm', 'abc/1791573708090-Pillar-HVAC-10-09-2026.mp4', '', '', 'https://t/x.jpg', 35.7, 1080, 1920, '1047763368294524'])
check('a clip from the Drive folder: no file of ours, the Drive id', [shapeVideo({ ...crm, storage_path: 'drive:1AbC' }).path, shapeVideo({ ...crm, storage_path: 'drive:1AbC' }).driveId], ['', '1AbC'])
const synced = { ad_id: '9001', name: 'Fall tune-up', published_at: '2026-10-01T00:00:00+00:00', source: 'synced' }
const creative = { ad_id: '9001', kind: 'video', video: 'https://meta/v.mp4?sig', image: 'https://meta/poster.jpg', thumb: null, video_id: '77' }
const s = shapeVideo(synced, creative)
check('a synced row with Meta\'s copy: no file, Meta\'s link and poster', [s.source, s.path, s.metaUrl, s.poster, s.videoId, s.seconds], ['synced', '', 'https://meta/v.mp4?sig', 'https://meta/poster.jpg', '77', 0])
check('an empty row still shapes', [shapeVideo(null).name, shapeVideo({}).adId], ['Video ad', ''])
check('the rows merged with a Map or an object, in order', [mergeClientVideos([crm, synced], new Map([['9001', creative]])).map((x) => x.metaUrl), mergeClientVideos([synced], { 9001: creative })[0].metaUrl, mergeClientVideos(null, null)], [['', 'https://meta/v.mp4?sig'], 'https://meta/v.mp4?sig', []])

// ------------------------------------------------------ the way to get it
check('our file downloads; Meta\'s copy opens; Drive opens; else nothing', [wayToGet(v), wayToGet(s), wayToGet(shapeVideo({ ...crm, storage_path: 'drive:1AbC' })), wayToGet(shapeVideo(synced))], ['download', 'meta', 'drive', 'none'])
check('Meta is asked only for the clips we do not hold, so many at once', [idsNeedingMeta([v, shapeVideo(synced), s, shapeVideo({ ...synced, ad_id: '9002' })]), idsNeedingMeta([shapeVideo(synced), shapeVideo({ ...synced, ad_id: '9002' })], 1)], [['9001', '9002'], ['9001']])
check('the Drive file page', driveFileUrl('1AbC'), 'https://drive.google.com/file/d/1AbC/view')

// ------------------------------------------------------------- the words
check('the download name is the ad name made safe, with the clip\'s own extension', [downloadName(v), downloadName({ ...v, path: 'x/clip.MOV' }), downloadName({ name: '', path: '' }), downloadName({ name: '  ---  ' })], ['WC_Pillar-Oct-9-99-heat-check.mp4', 'WC_Pillar-Oct-9-99-heat-check.mov', 'video.mp4', 'video.mp4'])
check('the download name is never longer than 84 characters', downloadName({ name: 'x'.repeat(200) }).length, 84)
check('how long', [durationLabel(35.7), durationLabel(65), durationLabel(0), durationLabel(null)], ['0:36', '1:05', '', ''])
check('what shape', [shapeLabel(1080, 1920), shapeLabel(1080, 1080), shapeLabel(1920, 1080), shapeLabel(0, 0)], ['Vertical', 'Square', 'Landscape', ''])
check('when, with the year only once it is not this one', [whenLabel('2026-10-12T15:18:05Z', today), whenLabel('2025-10-12T15:18:05Z', today), whenLabel('2026-10-01', today), whenLabel('', today)], ['Oct 12', 'Oct 12, 2025', 'Oct 1', ''])
check('the line under a name', [detailLine(v, today), detailLine(s, today), detailLine(shapeVideo({ ad_id: '1' }), today)], ['Published Oct 12 · 0:36 · Vertical', 'Live since Oct 1', ''])
check('the sentence at the top', [summaryLine([]), summaryLine([v]), summaryLine([v, shapeVideo({ ...crm, ad_id: '2' })]), summaryLine([s, shapeVideo(synced)]), summaryLine([v, s, shapeVideo(synced)])], [
  'No video ads have gone live on your account yet.',
  '1 video ad has gone live. Every one of them is here to watch and download.',
  '2 video ads have gone live. Every one of them is here to watch and download.',
  '2 video ads have gone live. Watch them here; the files open from Meta\'s copy.',
  '3 video ads have gone live. 1 is here to download; the rest open from Meta\'s copy.',
])
check('no em dashes in the words', /[—–]/.test([read('src/lib/clientVideos.js'), read('src/pages/ClientVideosPage.jsx'), KINDS.videos.description].join(' ')), false)

// ------------------------------------------------------------- the wiring
const sql = read('supabase/client-videos.sql')
check('the token-gated list is in the SQL file, for anon', [sql.includes('function client_videos_load(p_token text)'), sql.includes('grant execute on function client_videos_load(text) to anon, authenticated'), sql.includes('security definer')], [true, true, true])
check('the list takes the CRM\'s video ads and the synced ones that reported plays', [sql.includes('p.video_id is not null or p.size_key is null'), sql.includes('video_plays > 0'), sql.includes('a.meta_video_id = p.video_id')], [true, true, true])
check('the link preview knows the videos tab in both SQL copies', [sql.includes("p_kind in ('dashboard', 'scripts', 'videos')"), read('supabase/script-studio.sql').includes("p_kind in ('dashboard', 'scripts', 'videos')")], [true, true])
const fn = read('supabase/functions/client-dashboard/index.ts')
check('the function hands over Meta\'s copy only for the ads the list names', [fn.includes("body.action === 'videos'"), fn.includes('rpc/client_videos_load'), fn.includes('asked.filter((id) => own.has(id))'), fn.includes('.slice(0, 60)')], [true, true, true, true])
const store = read('src/lib/clientVideoStore.js')
check('the page reads the list through the function and asks Meta in sixties', [store.includes("rpc('client_videos_load'"), store.includes("action: 'videos'"), store.includes('i += 60')], [true, true, true])
check('the bucket link downloads under the clip\'s own name', store.includes('{ download: name || true }'), true)
const page = read('src/pages/ClientVideosPage.jsx')
check('the videos page plays, downloads, opens Meta\'s copy or the Drive file, and says when it cannot', ['data-video-download', 'data-video-open', 'data-video-drive', 'data-video-none', 'data-videos-empty', '<video src={src}'].map((m) => page.includes(m)), [true, true, true, true, true, true])
const dash = read('src/pages/ClientDashboardPage.jsx')
check('the dashboard\'s ad cards and lightbox carry the download, and point at the tab', [dash.split('data-ad-download').length - 1 >= 1, dash.includes("link={videoLink(videos.get(String(a.key)), creatives.get(String(a.key)))}"), dash.includes('<VideoLink link={videoLink(videos.get(String(lightbox.ad.key)), lightbox.creative)} />'), dash.includes("portalPath('videos', token)")], [true, true, true, true])
check('the help chat stays off the videos page', /videos/.test(read('src/components/HelpChat.jsx')), true)

// ------------------------------------------------- a still for every clip
// "Are we able to get previews for all videos, some are showing up as black"
// (2026-11-30). The cover saved with a video is a link Meta signs for a few
// days; 126 of the 129 saved had run out, and a dead cover is a black card.
const NOW = Date.UTC(2026, 10, 30, 12)
const stamp = (ms) => Math.floor(ms / 1000).toString(16)
const signed = (ms) => `https://scontent.example.fbcdn.net/v/t15/thumb.jpg?_nc_cat=1&oh=00_abc&oe=${stamp(ms)}`
check('a signed link past its stamp has run out', [linkExpired(signed(NOW - 86400000), NOW), linkExpired(signed(NOW - 1000), NOW), linkExpired(signed(NOW), NOW)], [true, true, true])
check('one still inside its stamp has not', [linkExpired(signed(NOW + 60000), NOW), linkExpired(signed(NOW + 4 * 86400000), NOW)], [false, false])
check('the stamp is read wherever it sits in the link, in either case', [linkExpired(`https://x.fbcdn.net/a.jpg?oe=${stamp(NOW - 5000).toUpperCase()}&oh=1`, NOW), linkExpired(`https://x.fbcdn.net/a.jpg?oh=1&oe=${stamp(NOW - 5000)}`, NOW)], [true, true])
check('a link with no stamp is taken to be good', [linkExpired('https://example.com/poster.jpg', NOW), linkExpired('https://example.com/p.jpg?code=abcdef12', NOW), linkExpired('', NOW), linkExpired(null, NOW)], [false, false, false, false])
check('a cover that has run out is not used; a good one is', [usablePoster({ poster: signed(NOW - 86400000) }, NOW), usablePoster({ poster: signed(NOW + 86400000) }, NOW) !== '', usablePoster({ poster: '' }, NOW), usablePoster(null, NOW)], ['', true, '', ''])
check('a frame of the clip itself, half a second in', [frameSrc('https://x.supabase.co/storage/v1/object/public/client-files/c1/clip.mp4'), frameSrc('https://video.example/v.mp4?oe=abc#t=9'), frameSrc('')], ['https://x.supabase.co/storage/v1/object/public/client-files/c1/clip.mp4#t=0.5', 'https://video.example/v.mp4?oe=abc#t=0.5', ''])
check('the card uses the cover while it works, else the frame, and opens a clip only near the screen', [/const cover = coverFailed \? '' : usablePoster\(v\)/.test(page), /img\.onerror = \(\) => alive && setCoverFailed\(true\)/.test(page), /near && <video src=\{frameSrc\(src\)\} controls preload="metadata" playsInline onPlay=\{fromTheStart\}/.test(page), /new IntersectionObserver\(/.test(page)], [true, true, true, true])
check('the first press of play still starts from the start', /if \(e\.currentTarget\.currentTime < 1\) e\.currentTarget\.currentTime = 0/.test(page), true)

// --------------------------------- every clip the editor put in is listed
// "All videos put into the CRM from the editor show up in Content for them to
// download, for example if it was published manually then cleared from the
// new videos area" (2026-11-30). 58 of the 130 on file never reached a client.
const up = (id, videoId, over = {}) => ({ ad_id: `upload-${id}`, name: `Clip ${id}`, published_at: '2026-11-04T15:00:00Z', source: 'upload', video_id: videoId, storage_path: `c1/${id}.mp4`, file_name: `${id}.mp4`, thumb: null, duration_seconds: 27, width: 1080, height: 1920, caption: `Caption ${id}`, ...over })
const U = shapeVideo(up('a', 'vid-a'))
check('an uploaded clip is its own kind, with our file to download', [U.source, U.adId, U.path, U.videoId, wayToGet(U)], ['upload', 'upload-a', 'c1/a.mp4', 'vid-a', 'download'])
check('its day is the day it was put in', detailLine(U, new Date('2026-11-30T12:00:00')), 'Added Nov 4 · 0:27 · Vertical')
check('Meta is not asked about an upload, even one in the client\'s Drive', idsNeedingMeta([shapeVideo(up('d', 'vid-d', { storage_path: 'drive:xyz' })), shapeVideo({ ad_id: '900', name: 'Old ad', source: 'synced' })]), ['900'])
// Published by hand: the ad comes from the sync with no file, the clip from the upload.
const hand = [{ ad_id: '900', name: 'WC_Northside | Nov 6 | Heat check', published_at: '2026-11-06T00:00:00Z', source: 'synced' }, up('a', 'vid-a'), up('b', 'vid-b')]
const beforeMeta = mergeClientVideos(hand)
check('until Meta says which video an ad plays, both are listed', beforeMeta.map((v) => v.adId), ['900', 'upload-a', 'upload-b'])
const afterMeta = mergeClientVideos(hand, new Map([['900', { ad_id: '900', video: 'https://video.example/900.mp4', image: 'https://img.example/900.jpg', video_id: 'vid-a' }]]))
check('once it has, the upload is folded into the ad: one card', afterMeta.map((v) => v.adId), ['900', 'upload-b'])
check('the ad keeps its name and date and gains our file and caption', [afterMeta[0].name, afterMeta[0].source, afterMeta[0].path, afterMeta[0].caption, wayToGet(afterMeta[0]), detailLine(afterMeta[0], new Date('2026-11-30T12:00:00')).split(' · ')[0]], ['WC_Northside | Nov 6 | Heat check', 'synced', 'c1/a.mp4', 'Caption a', 'download', 'Live since Nov 6'])
check('an upload no ad matches stays as its own card', [afterMeta[1].adId, afterMeta[1].source, afterMeta[1].path], ['upload-b', 'upload', 'c1/b.mp4'])
const twoAds = foldUploads([shapeVideo({ ad_id: '1', source: 'synced' }, { video_id: 'vid-a' }), shapeVideo({ ad_id: '2', source: 'synced' }, { video_id: 'vid-a' }), shapeVideo(up('a', 'vid-a'))])
check('the same clip in two ads gives both the file, and the upload still goes once', twoAds.map((v) => `${v.adId}:${v.path}`), ['1:c1/a.mp4', '2:c1/a.mp4'])
check('an ad that already has a file is left alone', foldUploads([shapeVideo({ ad_id: '1', source: 'crm', video_id: 'vid-a', storage_path: 'c1/own.mp4' }), shapeVideo(up('a', 'vid-a'))]).map((v) => `${v.adId}:${v.path}`), ['1:c1/own.mp4', 'upload-a:c1/a.mp4'])
check('no uploads, nothing changes', [foldUploads([]).length, foldUploads(undefined).length, mergeClientVideos([{ ad_id: '7', source: 'crm', storage_path: 'c1/x.mp4' }]).map((v) => v.adId)], [0, 0, ['7']])
const contentSql = read('supabase/client-content.sql')
check('the read lists every clip with a file that no ad of ours points at', [/uploads as \(/.test(contentSql), /coalesce\(a\.storage_path, ''\) <> ''/.test(contentSql), /not exists \(\s*select 1 from published_ads p\s*where p\.client_id = a\.client_id and p\.video_id is not null and p\.video_id = a\.meta_video_id/.test(contentSql), /'source', 'upload', 'video_id', meta_video_id/.test(contentSql)], [true, true, true, true])
check('a clip whose upload failed is left out', /a\.status is distinct from 'error'/.test(contentSql), true)
check('it is named for a client: the ad name or headline written for it, else its file name', /coalesce\(\s*nullif\(btrim\(a\.copy->>'ad_name'\), ''\),\s*nullif\(btrim\(a\.copy->>'headline'\), ''\),/.test(contentSql), true)

console.log(failures === 0 ? '\nAll client videos checks pass' : `\n${failures} FAILED`)
process.exit(failures ? 1 : 0)
