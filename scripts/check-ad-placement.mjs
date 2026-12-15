// Self-check for placement images: aspect labels, which rule serves Stories
// and Reels, a 4:5-only ad, a refused placement creative, and the read-only
// ad_placement_assets action. Run: node scripts/check-ad-placement.mjs
import { readFileSync } from 'node:fs'
import {
  FACEBOOK_FEED_SPEC,
  FACEBOOK_ONLY_NOTE,
  REELS_SPEC,
  STORY_SPEC,
  adImagesByHash,
  aspectOf,
  placementFromCreative,
  placementRefusalMessage,
  placementRulePlan,
  publicImageUrl,
  publishPlacementReport,
} from '../supabase/functions/_shared/adPlacement.js'

let failures = 0
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failures += 1
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`)
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`)
}
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')

check('1:1, 4:5, 9:16 and 1.91:1, and anything else is other', [
  aspectOf(1080, 1080),
  aspectOf(1080, 1350),
  aspectOf(1080, 1920),
  aspectOf(1200, 628),
  aspectOf(800, 500),
  aspectOf(0, 10),
], [
  { aspect_ratio: 1, label: '1:1' },
  { aspect_ratio: 0.8, label: '4:5' },
  { aspect_ratio: 0.5625, label: '9:16' },
  { aspect_ratio: 1.91, label: '1.91:1' },
  { aspect_ratio: 1.6, label: 'other' },
  { aspect_ratio: null, label: 'other' },
])

const both = placementRulePlan(['story', 'feed'])
check('a 4:5 and a 9:16: Stories, then Reels, then the 4:5 as the low-priority default', both.rules.map((rule) => ({
  size_key: rule.size_key,
  priority: rule.priority,
  is_default: rule.is_default,
  facebook: rule.customization_spec.facebook_positions || null,
  instagram: rule.customization_spec.instagram_positions || null,
  messenger: rule.customization_spec.messenger_positions || null,
  whatsapp: rule.customization_spec.whatsapp_positions || null,
  platforms: rule.customization_spec.publisher_platforms || null,
})), [
  { size_key: 'story', priority: 1, is_default: false, facebook: ['story'], instagram: ['story'], messenger: null, whatsapp: null, platforms: ['facebook', 'instagram'] },
  { size_key: 'story', priority: 2, is_default: false, facebook: ['facebook_reels'], instagram: ['reels'], messenger: null, whatsapp: null, platforms: ['facebook', 'instagram'] },
  { size_key: 'feed', priority: 3, is_default: true, facebook: null, instagram: null, messenger: null, whatsapp: null, platforms: null },
])
check('the story and reels specs are the ones the rules use', [both.rules[0].customization_spec, both.rules[1].customization_spec], [STORY_SPEC, REELS_SPEC])
check('Messenger Stories and WhatsApp Status are not on either 9:16 rule', [/messenger|whatsapp|status/.test(JSON.stringify(STORY_SPEC) + JSON.stringify(REELS_SPEC))], [false])

const feedImage = { size_key: 'feed', hash: 'feedhash', label: '4:5' }
const storyImage = { size_key: 'story', hash: 'storyhash', label: '9:16' }
check('both sizes report the 9:16 on Stories and Reels and the 4:5 everywhere else', publishPlacementReport(['feed', 'story'], [feedImage, storyImage]), {
  per_placement: true,
  fallback: null,
  placement_note: 'The 9:16 serves Facebook Stories, Instagram Stories, Facebook Reels and Instagram Reels. The 4:5 serves every other placement.',
  serves: {
    story: { hash: 'storyhash', label: '9:16', size_key: 'story' },
    reels: { hash: 'storyhash', label: '9:16', size_key: 'story' },
    feed: { hash: 'feedhash', label: '4:5', size_key: 'feed' },
  },
})
check('only a 4:5 is a normal one-image ad, and the answer says so', publishPlacementReport(['feed'], [feedImage]), {
  per_placement: false,
  fallback: null,
  placement_note: 'Only the 4:5 image was provided, so that one image serves every placement.',
  serves: {
    story: { hash: 'feedhash', label: '4:5', size_key: 'feed' },
    reels: { hash: 'feedhash', label: '4:5', size_key: 'feed' },
    feed: { hash: 'feedhash', label: '4:5', size_key: 'feed' },
  },
})
check('a placement creative that cannot be built is refused, and names the reason', placementRefusalMessage(['feed', 'story'], 'No Instagram account is linked, and Stories and Reels need one before a 9:16 can be assigned.'), 'This static has a 4:5 and a 9:16, so it has to go out as a placement creative. No Instagram account is linked, and Stories and Reels need one before a 9:16 can be assigned. Nothing was published for this ad, and a single image was not used instead.')

const publish = read('supabase/functions/meta-publish/index.ts')
check('publish builds those rules, reports the images, and does not pad the 4:5 onto Stories', [
  publish.includes('placementRulePlan(sizeKeys)'),
  publish.includes('priority: rule.priority'),
  publish.includes('images_attached: built.images_attached'),
  publish.includes('placement_note: built.placement_note'),
  publish.includes('per_placement: facebookOnly ? false : Object.keys(hashes).length > 1 && !fellBack,'),
  publish.includes("if (!input.video && Object.keys(hashes).length > 1)"),
  publish.includes('placementRefusalMessage(Object.keys(hashes), why)'),
  publish.includes("if (!igIdentity || (Object.keys(hashes).length <= 1 && !texts)) throw err"),
  publish.includes("facebook_positions: ['story', 'facebook_reels']"),
  publish.includes('page_backed_instagram_accounts'),
  publish.includes('facebookOnlyParams'),
  publish.includes('FACEBOOK_ONLY_NOTE'),
  publish.includes('facebookOnlyFailure'),
], [true, true, true, true, true, true, true, false, false, true, true, true, true])
check('no Instagram and a 9:16 is a single 4:5 with no customization rules, and the note says the 9:16 was left off', [
  FACEBOOK_FEED_SPEC,
  FACEBOOK_ONLY_NOTE.includes('The 9:16 was left off because there is no Instagram account'),
  FACEBOOK_FEED_SPEC.instagram_positions,
  publish.includes('placements: FACEBOOK_FEED_SPEC'),
  publish.includes('if (rules.length < 2)'),
  publish.includes('customization_spec: FACEBOOK_FEED_SPEC'),
  publish.includes('function facebookOnlyParams('),
  read('src/components/PublishToMetaPanel.jsx').includes('data-facebook-only-note'),
], [{ publisher_platforms: ['facebook'], facebook_positions: ['feed', 'profile_feed', 'video_feeds'] }, true, undefined, true, true, false, true, true])
check('the Bot door keeps that report on the ad and on the log', [
  read('supabase/functions/bot-door/publishActions.js').includes('images_attached: res.images_attached'),
  read('supabase/functions/bot-door/publishActions.js').includes('per_placement: res.per_placement'),
  read('supabase/functions/bot-door/publishActions.js').includes('...placement'),
  read('supabase/functions/bot-door/publishActions.js').includes('clean(res.note)'),
  read('src/components/PublishToMetaPanel.jsx').includes('data-placement-note'),
], [true, true, true, true, true])

const tokenUrl = 'https://scontent.xx.fbcdn.net/v/img.png?access_token=secret-token&foo=1'
check('an image URL loses its access token', publicImageUrl(tokenUrl), 'https://scontent.xx.fbcdn.net/v/img.png?foo=1')
check('adimages rows are keyed by hash, and the token is already gone', adImagesByHash({
  data: [{ hash: 'storyhash', width: 1080, height: 1920, name: 'story.png', url: tokenUrl }],
}), { storyhash: { width: 1080, height: 1920, url: 'https://scontent.xx.fbcdn.net/v/img.png?foo=1', name: 'story.png' } })

const byHash = {
  feedhash: { width: 1080, height: 1350, url: 'https://img.example/feed.png', name: 'feed' },
  storyhash: { width: 1080, height: 1920, url: tokenUrl, name: 'story' },
}
const placementCreative = {
  id: 'cr-place',
  asset_feed_spec: {
    optimization_type: 'PLACEMENT',
    images: [
      { hash: 'feedhash', adlabels: [{ name: 'img_feed' }] },
      { hash: 'storyhash', adlabels: [{ name: 'img_story' }] },
    ],
    videos: [{ video_id: 'vid1', thumbnail_hash: 'thumb1', adlabels: [{ name: 'vid' }] }],
    asset_customization_rules: [
      { customization_spec: STORY_SPEC, image_label: { name: 'img_story' }, priority: 1 },
      { customization_spec: REELS_SPEC, image_label: { name: 'img_story' }, priority: 2 },
      { customization_spec: {}, is_default: true, image_label: { name: 'img_feed' }, priority: 3 },
    ],
  },
}
const readPlacement = placementFromCreative(placementCreative, byHash)
check('a placement creative resolves both images and says which one serves where', {
  per_placement: readPlacement.per_placement,
  placement_note: readPlacement.placement_note,
  images: readPlacement.images.map((image) => ({ hash: image.hash, label: image.label, width: image.width, height: image.height, url: image.url, adlabels: image.adlabels })),
  videos: readPlacement.videos,
  serves: readPlacement.serves,
  rules: readPlacement.rules.map((rule) => ({ hash: rule.hash, is_default: rule.is_default, priority: rule.priority, facebook: rule.customization_spec.facebook_positions || null })),
}, {
  per_placement: true,
  placement_note: null,
  images: [
    { hash: 'feedhash', label: '4:5', width: 1080, height: 1350, url: 'https://img.example/feed.png', adlabels: ['img_feed'] },
    { hash: 'storyhash', label: '9:16', width: 1080, height: 1920, url: 'https://scontent.xx.fbcdn.net/v/img.png?foo=1', adlabels: ['img_story'] },
  ],
  videos: [{ video_id: 'vid1', thumbnail_hash: 'thumb1', adlabels: ['vid'] }],
  serves: {
    story: { hash: 'storyhash', label: '9:16', adlabels: ['img_story'] },
    reels: { hash: 'storyhash', label: '9:16', adlabels: ['img_story'] },
    feed: { hash: 'feedhash', label: '4:5', adlabels: ['img_feed'] },
  },
  rules: [
    { hash: 'storyhash', is_default: false, priority: 1, facebook: ['story'] },
    { hash: 'storyhash', is_default: false, priority: 2, facebook: ['facebook_reels'] },
    { hash: 'feedhash', is_default: true, priority: 3, facebook: null },
  ],
})

const single = placementFromCreative({
  id: 'cr-one',
  object_story_spec: { link_data: { image_hash: 'feedhash', link: 'https://offers.example/' } },
}, byHash)
check('no placement feed: one image serves every placement, and the answer says Meta crops or pads it', {
  per_placement: single.per_placement,
  note: single.placement_note,
  rules: single.rules,
  serves: single.serves,
  hash: single.images[0].hash,
  label: single.images[0].label,
}, {
  per_placement: false,
  note: 'This creative has no placement feed. One image serves every placement, and Meta crops or pads it to fit.',
  rules: [],
  serves: {
    story: { hash: 'feedhash', label: '4:5', adlabels: [] },
    reels: { hash: 'feedhash', label: '4:5', adlabels: [] },
    feed: { hash: 'feedhash', label: '4:5', adlabels: [] },
  },
  hash: 'feedhash',
  label: '4:5',
})

// The live Express ad 120250594632850694. The 9:16 rule names Stories and
// Reels together. The 4:5 rule has only age_min and age_max, and is_default
// is false. The 9:16 is listed first, which is what used to fill the feed.
const liveCreative = {
  id: 'cr-live',
  asset_feed_spec: {
    optimization_type: 'PLACEMENT',
    images: [
      { hash: 'storyhash', adlabels: [{ name: 'img_story' }] },
      { hash: 'feedhash', adlabels: [{ name: 'img_feed' }] },
    ],
    asset_customization_rules: [
      {
        priority: 1,
        image_label: { name: 'img_story' },
        customization_spec: {
          publisher_platforms: ['facebook', 'instagram'],
          facebook_positions: ['story', 'facebook_reels'],
          instagram_positions: ['story', 'reels'],
        },
      },
      {
        priority: 2,
        is_default: false,
        image_label: { name: 'img_feed' },
        customization_spec: { age_min: 18, age_max: 65 },
      },
    ],
  },
}
const liveRead = placementFromCreative(liveCreative, byHash)
check('a rule that names Stories and Reels does not take the feed; the age-only rule does', {
  per_placement: liveRead.per_placement,
  story: liveRead.serves.story,
  reels: liveRead.serves.reels,
  feed: liveRead.serves.feed,
  is_default: liveRead.rules.map((rule) => rule.is_default),
  age: liveRead.rules[1].customization_spec,
}, {
  per_placement: true,
  story: { hash: 'storyhash', label: '9:16', adlabels: ['img_story'] },
  reels: { hash: 'storyhash', label: '9:16', adlabels: ['img_story'] },
  feed: { hash: 'feedhash', label: '4:5', adlabels: ['img_feed'] },
  is_default: [false, false],
  age: { age_min: 18, age_max: 65 },
})
check('the raw creative is not returned, so a token inside it cannot ride along', ['asset_feed_spec' in readPlacement, JSON.stringify(readPlacement).includes('secret-token')], [false, false])

// ---------------------------------------------------------------- the read
const URL_ = 'https://x.supabase.co'
const SERVICE = 'service-key-0123456789abcdef'
const env = { SUPABASE_URL: URL_, SUPABASE_SERVICE_ROLE_KEY: SERVICE, META_ACCESS_TOKEN: 'meta-token' }
const answer = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })

const sent = []
let handler
globalThis.Deno = { env: { get: (name) => env[name] }, serve: (h) => (handler = h) }
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url))
  const method = init.method || 'GET'
  if (u.origin === URL_ && u.pathname.startsWith('/rest/v1/clients')) {
    return answer([{ id: 'c1', name: 'Express Home Services', meta_ad_account_id: '111', meta_page_id: 'p1', meta_pixel_id: null }])
  }
  if (u.origin !== 'https://graph.facebook.com') return answer({}, 404)
  const path = u.pathname.replace(/^\/v[0-9.]+\//, '').replace(/\/$/, '')
  sent.push({ method, path, fields: u.searchParams.get('fields'), hashes: u.searchParams.get('hashes') })
  if (method !== 'GET') return answer({ error: { message: 'This read must not post.', code: 100 } }, 400)
  if (path === 'act_111/adimages') {
    return answer({
      data: [
        { hash: 'feedhash', width: 1080, height: 1350, name: 'feed.png', url: 'https://scontent.xx.fbcdn.net/feed.png?access_token=meta-token' },
        { hash: 'storyhash', width: 1080, height: 1920, name: 'story.png', url: 'https://scontent.xx.fbcdn.net/story.png?access_token=meta-token' },
      ],
    })
  }
  if (path === '120250594632850694') {
    return answer({
      id: path,
      name: 'No hot water, full house?',
      effective_status: 'ACTIVE',
      adset_id: '120250261283760694',
      campaign_id: '900',
      account_id: '111',
      creative: { ...placementCreative, id: '1143762681898217' },
    })
  }
  if (path === '120250594632850695') {
    return answer({
      id: '120250594632850695',
      name: 'No hot water, full house?',
      effective_status: 'ACTIVE',
      adset_id: '120250261283760694',
      campaign_id: '900',
      account_id: '111',
      creative: liveCreative,
    })
  }
  if (path === '120250000000000001') {
    return answer({
      id: path,
      name: 'Only the 4:5',
      effective_status: 'PAUSED',
      adset_id: '120250261283760694',
      campaign_id: '900',
      account_id: '111',
      creative: { id: 'cr-one', object_story_spec: { link_data: { image_hash: 'feedhash' } } },
    })
  }
  if (path === '999000') {
    return answer({ id: path, name: 'Somebody else', effective_status: 'ACTIVE', account_id: '999', adset_id: '1', campaign_id: '1', creative: { id: 'x' } })
  }
  return answer({ error: { message: 'Unsupported get request.', code: 100 } }, 400)
}
await import('../supabase/functions/meta-manage/model.js')

const call = async (body, { key = SERVICE } = {}) => {
  sent.length = 0
  const res = await handler(new Request(`${URL_}/functions/v1/meta-manage`, {
    method: 'POST',
    headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'ad_placement_assets', client_id: 'c1', ...body }),
  }))
  return { status: res.status, body: await res.json().catch(() => null), gets: sent.filter((s) => s.method === 'GET').map((s) => s.path), posts: sent.filter((s) => s.method !== 'GET') }
}

{
  const none = await call({ ad_id: '120250594632850694' }, { key: '' })
  check('NO KEY, NO READ: Meta is never asked', [none.status, none.body.reason, none.gets.length + none.posts.length], [401, 'no_key', 0])
}
{
  const placed = await call({ ad_id: '120250594632850694' })
  check('A PLACEMENT CREATIVE IS A GET, AND THE TOKEN STAYS OUT OF THE ANSWER', [
    placed.status,
    placed.posts.length,
    placed.gets,
    placed.body.per_placement,
    placed.body.serves.story,
    placed.body.serves.reels.label,
    placed.body.serves.feed,
    placed.body.images.map((image) => image.label),
    /meta-token|access_token=/.test(JSON.stringify(placed.body)),
    read('supabase/functions/meta-manage/model.js').includes('ad_placement_assets'),
  ], [
    200,
    0,
    ['120250594632850694', 'act_111/adimages'],
    true,
    { hash: 'storyhash', label: '9:16', adlabels: ['img_story'] },
    '9:16',
    { hash: 'feedhash', label: '4:5', adlabels: ['img_feed'] },
    ['4:5', '9:16'],
    false,
    true,
  ])
}
{
  const live = await call({ ad_id: '120250594632850695' })
  check('THE LIVE RULE SET: STORIES AND REELS ARE THE 9:16, AND THE FEED IS THE 4:5', [
    live.status,
    live.posts.length,
    live.body.serves.story,
    live.body.serves.reels,
    live.body.serves.feed,
    live.body.rules.map((rule) => rule.is_default),
  ], [
    200,
    0,
    { hash: 'storyhash', label: '9:16', adlabels: ['img_story'] },
    { hash: 'storyhash', label: '9:16', adlabels: ['img_story'] },
    { hash: 'feedhash', label: '4:5', adlabels: ['img_feed'] },
    [false, false],
  ])
}
{
  const only = await call({ ad_id: '120250000000000001' })
  check('ONLY A 4:5 SAYS ONE IMAGE SERVES EVERY PLACEMENT', [
    only.status,
    only.posts.length,
    only.body.per_placement,
    only.body.placement_note,
    only.body.serves.story.hash,
    only.body.serves.reels.hash,
    only.body.serves.feed.hash,
    only.gets[0],
  ], [
    200,
    0,
    false,
    'This creative has no placement feed. One image serves every placement, and Meta crops or pads it to fit.',
    'feedhash',
    'feedhash',
    'feedhash',
    '120250000000000001',
  ])
}
{
  const stranger = await call({ ad_id: '999000' })
  const missing = await call({ ad_id: '404040' })
  const blank = await call({})
  check('AN AD FROM ANOTHER ACCOUNT, A MISSING AD, OR NO AD ID IS REFUSED, AND NOTHING IS POSTED', [
    stranger.status,
    /not in/.test(stranger.body.error),
    stranger.posts.length,
    missing.status,
    /404040/.test(missing.body.error),
    missing.posts.length,
    blank.status,
    blank.gets.length,
  ], [400, true, 0, 400, true, 0, 400, 0])
}

console.log(failures ? `\n${failures} FAILED` : '\nAll placement checks pass')
process.exit(failures ? 1 : 0)
