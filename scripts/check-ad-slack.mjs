// Self-check for the ads shown in a CRM-updates Slack post.
// Run: node scripts/check-ad-slack.mjs
//
// The rule: ONE POST PER EVENT, THE OLD SENTENCE FIRST. A publish or a
// switch-on shows each ad so the channel can see the creative: the name,
// the client, the picture. The body, the headline and the description are
// not in the blocks, the picture title or the text fallback, and a link
// does not unfurl. A pause or a switch-off is the sentence only: no image,
// and a link must not unfurl a picture. A missing picture on a publish is
// left out. The message stays inside Slack's 50 blocks and 3000 characters.

import { adCreativeBlocks, adCreativeSlack, adsForStatus, adsManagerUrl, bestImage, decorateAds, publicFileUrl, slackHttps, slackImageUrl } from '../src/lib/adSlack.js'
import { adsPublishedSlack } from '../src/lib/teamBrief.js'

let failures = 0
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failures++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`)
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`)
}

const act = '123456789'
const video = {
  name: 'WC_Video | 2026-12-10 | Year-round | $79 tune-up',
  client: 'Northside Heating & Air',
  adset: 'Homeowners',
  primaryText: 'Furnace ready for winter?',
  headline: '$79 tune-up',
  description: 'Book a winter tune-up',
  imageUrl: 'https://cdn.example/thumb.jpg',
  videoUrl: 'https://x.supabase.co/storage/v1/object/public/client-files/videos/tune-up.mp4',
  video: true,
  adId: '120200000000000001',
  accountId: `act_${act}`,
}
const still = {
  name: 'WC_Static | 2026-12-10 | Winter | AC died? Same-day repair',
  client: 'Northside Heating & Air',
  adset: 'Homeowners',
  primaryText: 'Heat out? We are there today.',
  headline: 'Same-day repair',
  description: 'Call the shop today',
  imageUrl: 'https://x.supabase.co/storage/v1/object/public/client-files/ads/c1/1-feed.png',
  adId: '120200000000000002',
  accountId: act,
}
const summary = ':robot_face: *Grok Bot 2.0* published 2 ads for *Northside Heating  Air* on its own: on.'
const post = adCreativeSlack({ summary, ads: [video, still] })
const texts = post.blocks.filter((b) => b.type === 'section').map((b) => b.text.text)
const images = post.blocks.filter((b) => b.type === 'image')

check('the sentence is the text fallback and the first block, and there is one message', [post.text, post.blocks[0].text.text, post.thread_ts, post.blocks.length <= 50], [summary, summary, undefined, true])
check('both ads are in that message, video then static', texts.slice(1).map((t) => t.split('\n')[0]), [`*${video.name}*`, `*${still.name}*`])
check('each ad names the client and the ad set, and leaves out the body, the headline and the description', texts.slice(1).every((t) => t.includes('Northside Heating &amp; Air · ad set Homeowners') && (t.includes('$79 tune-up') || t.includes('Same-day repair')) && !t.includes('Furnace ready for winter?') && !t.includes('Heat out? We are there today.') && !t.includes('*Headline:*') && !t.includes('Book a winter tune-up') && !t.includes('Call the shop today')), true)
const dumped = JSON.stringify(post)
check('the text fallback and the picture title do not carry the body, headline or description', [post.text.includes('Furnace ready for winter?') || post.text.includes('Heat out?'), dumped.includes('Furnace ready for winter?') || dumped.includes('Heat out? We are there today.') || dumped.includes('*Headline:*') || dumped.includes('Book a winter tune-up') || dumped.includes('Call the shop today'), images.map((b) => b.title.text)], [false, false, [video.name, still.name]])
check('the pictures are image blocks, a video keeps its thumbnail and a link to the file', [images.map((b) => [b.image_url, b.alt_text.startsWith('Ad creative:'), b.title.type, b.title.emoji]), texts[1].includes(`<${video.videoUrl}|Watch the video>`)], [[['https://cdn.example/thumb.jpg', true, 'plain_text', false], ['https://x.supabase.co/storage/v1/object/public/client-files/ads/c1/1-feed.png', true, 'plain_text', false]], true])
check('each ad links to Ads Manager on that account and that ad', [texts[1].includes(adsManagerUrl(video.accountId, video.adId)), texts[2].includes(adsManagerUrl(still.accountId, still.adId)), adsManagerUrl(`act_${act}`, video.adId)], [true, true, `https://adsmanager.facebook.com/adsmanager/manage/ads?act=${act}&selected_ad_ids=${video.adId}`])
check('a preview link already in hand is used, and a made-up id is not a link', [adCreativeSlack({ summary: 'One.', ads: [{ ...still, previewUrl: 'https://fb.example/preview/1' }] }).blocks[1].text.text.includes('<https://fb.example/preview/1|Preview>'), adsManagerUrl(act, 'new1'), adsManagerUrl('not-an-account', video.adId)], [true, '', ''])

const bare = adCreativeSlack({ summary: 'Paused.', ads: [{ name: 'Old static', client: 'Acme', adset: 'Leads', adId: '120200000000000009', accountId: act, imageUrl: 'http://insecure.example/a.png', videoUrl: 'javascript:alert(1)' }] })
check('a missing or unsafe picture degrades to the words, and the sentence stays', [bare.text, bare.blocks.map((b) => b.type), bare.blocks[1].text.text.includes('Old static'), bare.blocks[1].text.text.includes('http://'), bare.blocks[1].text.text.includes('javascript:')], ['Paused.', ['section', 'section'], true, false, false])

const long = 'Offer. '.repeat(400)
const clipped = adCreativeSlack({ summary: 'One.', ads: [{ name: 'Long', client: 'Acme', adset: 'Leads', primaryText: long, headline: 'Short', description: 'A description', imageUrl: 'https://cdn.example/a.png' }] })
check('a long body, a headline and a description are left out, and the section stays inside 3000 characters', [clipped.blocks[1].text.text.length <= 3000, clipped.blocks[1].text.text.includes('Offer.'), clipped.blocks[1].text.text.includes('*Headline:*'), clipped.blocks[1].text.text.includes('Short'), clipped.blocks[1].text.text.includes('A description'), clipped.blocks[1].text.text.includes('*Long*'), clipped.text], [true, false, false, false, false, true, 'One.'])

const many = adCreativeSlack({ summary: 'Many.', ads: Array.from({ length: 30 }, (_, i) => ({ name: `Ad ${i + 1}`, client: 'Acme', adset: 'Leads', imageUrl: `https://cdn.example/${i}.png`, adId: String(120200000000000100 + i), accountId: act })) })
check('a long batch stays one message inside 50 blocks and says how many were left out', [many.blocks.length <= 50, many.blocks.filter((b) => b.type === 'image').length, many.blocks.at(-1).type, many.blocks.at(-1).elements[0].text, many.text], [true, 20, 'context', 'And 10 more ads in this same post.', 'Many.'])

const angled = adCreativeSlack({ summary: 'x', ads: [{ name: 'A <b> & co', client: 'Tom & Co', primaryText: '<script>', headline: 'Head <b>', description: 'Desc <i>' }] })
check('angles in the name are escaped, the copy is left out, and a png is preferred to a webp', [angled.blocks[1].text.text.includes('<script>') || angled.blocks[1].text.text.includes('&lt;script&gt;') || angled.blocks[1].text.text.includes('Head') || angled.blocks[1].text.text.includes('Desc'), angled.blocks[1].text.text.includes('A &lt;b&gt; &amp; co'), bestImage({ feed: 'https://cdn.example/a.webp', square: 'https://cdn.example/a.png' }), slackImageUrl('https://cdn.example/clip.mp4'), slackHttps('https://cdn.example/ok')], [false, true, 'https://cdn.example/a.png', '', 'https://cdn.example/ok'])

const off = adCreativeSlack({ summary: 'Paused the ad "Winter static".', ads: [still, video], images: false })
const offDump = JSON.stringify(off)
check('a pause or a switch-off is the sentence only: no image, no copy, and a link cannot unfurl a picture', [off.text, off.blocks, off.unfurl_links, off.unfurl_media, offDump.includes('image_url'), offDump.includes(still.imageUrl), offDump.includes(video.imageUrl), offDump.includes('Furnace ready for winter?'), offDump.includes('Heat out? We are there today.'), offDump.includes('*Headline:*'), offDump.includes('Book a winter tune-up'), offDump.includes('Call the shop today')], ['Paused the ad "Winter static".', undefined, false, false, false, false, false, false, false, false, false, false])
const switched = adCreativeSlack({ summary: 'Turned on.', ads: [still] })
check('a publish or a switch-on still carries the picture, and a link cannot unfurl the copy back', [switched.blocks.some((b) => b.type === 'image' && b.image_url === still.imageUrl), switched.unfurl_links, switched.unfurl_media, switched.text.includes('Heat out?'), JSON.stringify(switched).includes('Heat out? We are there today.'), JSON.stringify(switched).includes('*Headline:*'), JSON.stringify(switched).includes('Call the shop today')], [true, false, false, false, false, false, false])

const filled = decorateAds(
  [{ ad_id: '120200000000000001', name: 'Winter video', client: 'Acme', adset: 'Homeowners' }, { ad_id: '120200000000000002', name: 'Winter static', client: 'Acme' }],
  {
    supabaseUrl: 'https://x.supabase.co',
    accountId: act,
    published: [
      { ad_id: '120200000000000001', video_id: 'mv1', adset_name: 'Homeowners', ad_account_id: act },
      { ad_id: '120200000000000002', stamp: '1765000000001', adset_name: 'Lookalike', ad_account_id: act },
    ],
    saved: [{ stamp: '1765000000001', primary_text: 'No heat? We come today.', headline: 'Same-day' }],
    files: [{ storage_path: 'ads/c1/1765000000001-feed.png' }, { storage_path: 'ads/c1/1765000000001-square.webp' }],
    videos: [{ meta_video_id: 'mv1', thumb_url: 'https://cdn.example/thumb.jpg', storage_path: 'videos/c1/tune-up.mp4', copy: { primary_text: 'Furnace ready?', headline: '$79' } }],
  },
)
check('rows the CRM already has fill the picture and the words, with no Meta call', filled.map((a) => [a.image_url, a.video_url, a.primary_text, a.headline, a.adset_name, a.video_id]), [
  ['https://cdn.example/thumb.jpg', 'https://x.supabase.co/storage/v1/object/public/client-files/videos/c1/tune-up.mp4', 'Furnace ready?', '$79', 'Homeowners', 'mv1'],
  [publicFileUrl('https://x.supabase.co', 'ads/c1/1765000000001-feed.png'), '', 'No heat? We come today.', 'Same-day', 'Lookalike', null],
])
check('a drive path and a missing file are not turned into a link', [publicFileUrl('https://x.supabase.co', 'drive:abc'), publicFileUrl('http://x.supabase.co', 'ads/a.png'), publicFileUrl('https://x.supabase.co', '../secret')], ['', '', ''])

check('a status change on an ad is that ad, and on an ad set is each ad in it', [
  adsForStatus({ level: 'ad', id: 'a1', name: 'Old', ads: [{ id: 'a1', name: 'Old', adset_id: 's1' }], adsets: [{ id: 's1', name: 'Homeowners' }], clientName: 'Acme', accountId: act }),
  adsForStatus({ level: 'adset', id: 's1', name: 'Homeowners', ads: [{ id: 'a1', name: 'One', ad_set_id: 's1' }, { id: 'a2', name: 'Two', ad_set_id: 's1' }, { id: 'a3', name: 'Other', adset_id: 's2' }], adsets: [{ id: 's1', name: 'Homeowners' }], clientName: 'Acme', accountId: act }).map((a) => a.name),
  adsForStatus({ level: 'campaign', id: 'c1', ads: [{ id: 'a1', adset_id: 's1' }] }),
], [[{ name: 'Old', client: 'Acme', adset: 'Homeowners', adId: 'a1', accountId: act }], ['One', 'Two'], []])

const human = adsPublishedSlack({
  client: { id: 'c1', name: 'Don Air & Co' },
  ads: [
    { ad_id: '120200000000000011', ad_name: 'Don Air 11-02 1-1', video_id: 'v1', campaign_name: 'WC_Fall', adset_name: 'Homeowners', ad_account_id: act, image_url: 'https://cdn.example/v.jpg', video_url: 'https://cdn.example/v.mp4', primary_text: 'Book a tune-up', headline: '$79', description: 'Book today' },
    { ad_id: '120200000000000012', ad_name: 'Don Air 11-02 2-1', video_id: 'v2', campaign_name: 'WC_Fall', adset_name: 'Homeowners', ad_account_id: act, image_url: 'https://cdn.example/w.jpg', primary_text: 'Same week', headline: 'Winter', description: 'This week' },
  ],
  by: 'Kyle Smith',
  appUrl: 'https://crm.example',
})
const humanDump = JSON.stringify(human)
check('a person publishing keeps the old sentence and shows both creatives under it, without the copy', [human.text, human.blocks[0].text.text, human.blocks.filter((b) => b.type === 'image').length, human.blocks.at(-1).type, human.blocks[1].text.text.includes('ad set Homeowners'), human.unfurl_links, human.unfurl_media, human.text.includes('Book a tune-up') || humanDump.includes('Book a tune-up') || humanDump.includes('Same week') || humanDump.includes('*Headline:*') || humanDump.includes('$79') || humanDump.includes('Winter') || humanDump.includes('Book today') || humanDump.includes('This week')], ['Kyle published 2 video ads to Meta for Don Air & Co: Don Air 11-02 1-1, Don Air 11-02 2-1 (campaign WC_Fall · paused until switched on in Ads Manager)', '🚀 *Kyle* published *2 video ads* to Meta for <https://crm.example/client/c1#meta|Don Air &amp; Co>: Don Air 11-02 1-1, Don Air 11-02 2-1 · campaign WC_Fall · paused until switched on in Ads Manager', 2, 'context', true, false, false, false])

const plain = adsPublishedSlack({ client: { id: 'c1', name: 'Acme' }, ads: [{ ad_id: '9', ad_name: 'Fall tune-up' }] })
check('the old one-line publish, with no picture, still reads the same and does not invent an image', [plain.text, plain.blocks[0].text.text, plain.blocks.filter((b) => b.type === 'image').length, plain.blocks[1].text.text.includes('Fall tune-up')], ['Someone published 1 image ad to Meta for Acme: Fall tune-up (paused until switched on in Ads Manager)', '🚀 *Someone* published *1 image ad* to Meta for Acme: Fall tune-up · paused until switched on in Ads Manager', 0, true])

console.log(failures === 0 ? '\nAll ad Slack checks pass' : `\n${failures} FAILED`)
process.exit(failures === 0 ? 0 : 1)
