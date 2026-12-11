// Self-check for ad_lead_forms: which lead form and destination each Meta ad uses.
// Run: node scripts/check-ad-lead-forms.mjs
//
// The creative shapes are the ones Meta actually stores: an instant form on
// link_data, a website link, a video creative with a form, and an asset_feed
// creative. The read is the real meta-manage action, with Meta stood in for.
// It only GETs. A name Meta will not give is left off, and the ad still comes back.
import { readFileSync } from 'node:fs'
import { leadFormFromCreative } from '../supabase/functions/_shared/adLeadForm.js'

let failures = 0
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failures += 1
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`)
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`)
}
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')

const instantForm = {
  id: 'cr-form',
  object_story_spec: {
    page_id: '9',
    link_data: {
      link: 'https://fb.me/',
      message: 'Free quote',
      call_to_action: { type: 'SIGN_UP', value: { lead_gen_form_id: '1732693825060300' } },
    },
  },
}
const website = {
  id: 'cr-web',
  object_url: 'https://activeair.example/ignored',
  object_story_spec: {
    page_id: '9',
    link_data: {
      link: 'https://activeair.example/quote',
      call_to_action: { type: 'LEARN_MORE', value: { link: 'https://activeair.example/quote' } },
    },
  },
}
const videoForm = {
  id: 'cr-video',
  object_story_spec: {
    page_id: '9',
    video_data: {
      video_id: 'v1',
      call_to_action: { type: 'GET_QUOTE', value: { link: 'https://fb.me/', lead_gen_form_id: '777' } },
    },
  },
}
const assetFeed = {
  id: 'cr-feed',
  asset_feed_spec: {
    link_urls: [{ website_url: 'https://activeair.example/feed' }],
    call_to_actions: [{ type: 'LEARN_MORE', value: { lead_gen_form_id: '888' } }],
  },
}
const assetWebsite = {
  id: 'cr-feed-web',
  asset_feed_spec: { link_urls: [{ website_url: 'https://activeair.example/site' }], call_to_action_types: ['LEARN_MORE'] },
}
const topLevelForm = {
  id: 'cr-ig',
  call_to_action: { type: 'SIGN_UP', value: { lead_gen_form_id: '555', link: 'https://fb.me/' } },
}
const objectUrl = { id: 'cr-url', object_url: 'https://activeair.example/' }
const messageOnly = {
  id: 'cr-msg',
  call_to_action_type: 'MESSAGE_PAGE',
  object_story_spec: { page_id: '9', link_data: { message: 'Message us' } },
}
const carousel = {
  id: 'cr-carousel',
  object_story_spec: {
    link_data: {
      link: 'https://activeair.example/carousel',
      child_attachments: [{ link: 'https://activeair.example/one', call_to_action: { type: 'SIGN_UP', value: { lead_gen_form_id: '444' } } }],
    },
  },
}

check('an instant form: the form id on the button, and the link it still carries', leadFormFromCreative(instantForm), { lead_form_id: '1732693825060300', destination: 'instant_form', link: 'https://fb.me/', cta_type: 'SIGN_UP' })
check('a website link: the link_data link, no form', leadFormFromCreative(website), { lead_form_id: null, destination: 'website', link: 'https://activeair.example/quote', cta_type: 'LEARN_MORE' })
check('a video creative with a form reads video_data', leadFormFromCreative(videoForm), { lead_form_id: '777', destination: 'instant_form', link: 'https://fb.me/', cta_type: 'GET_QUOTE' })
check('an asset_feed creative reads the form and the website url', leadFormFromCreative(assetFeed), { lead_form_id: '888', destination: 'instant_form', link: 'https://activeair.example/feed', cta_type: 'LEARN_MORE' })
check('an asset_feed creative with only a website url is a website', leadFormFromCreative(assetWebsite), { lead_form_id: null, destination: 'website', link: 'https://activeair.example/site', cta_type: 'LEARN_MORE' })
check('the creative’s own call_to_action is a form too', leadFormFromCreative(topLevelForm), { lead_form_id: '555', destination: 'instant_form', link: 'https://fb.me/', cta_type: 'SIGN_UP' })
check('object_url is the link when the story has none', leadFormFromCreative(objectUrl), { lead_form_id: null, destination: 'website', link: 'https://activeair.example/', cta_type: null })
check('a creative with neither a form nor a link is other', leadFormFromCreative(messageOnly), { lead_form_id: null, destination: 'other', link: null, cta_type: 'MESSAGE_PAGE' })
check('a carousel form is read off the child attachment', leadFormFromCreative(carousel).lead_form_id, '444')
check('no creative, or a creative with nothing to read, is unknown', [leadFormFromCreative(null), leadFormFromCreative({ id: 'cr-bare' }), leadFormFromCreative(undefined)], [{ lead_form_id: null, destination: 'unknown', link: null, cta_type: null }, { lead_form_id: null, destination: 'unknown', link: null, cta_type: null }, { lead_form_id: null, destination: 'unknown', link: null, cta_type: null }])

// ---------------------------------------------------------------- the read
const URL_ = 'https://x.supabase.co'
const SERVICE = 'service-key-0123456789abcdef'
const env = { SUPABASE_URL: URL_, SUPABASE_SERVICE_ROLE_KEY: SERVICE, META_ACCESS_TOKEN: 'meta-token' }
const answer = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })

const row = (id, name, status, adset, campaign, account, creative) => ({ id, name, effective_status: status, adset_id: adset, campaign_id: campaign, account_id: account, creative })
const ADS = {
  1001: row('1001', 'Meridian form', 'ACTIVE', '2001', '3001', '111', instantForm),
  1002: row('1002', 'Meridian site', 'PAUSED', '2001', '3001', '111', website),
  1003: row('1003', 'Meridian clip', 'ACTIVE', '2002', '3001', '111', videoForm),
  1004: row('1004', 'Meridian sizes', 'ACTIVE', '2002', '3002', '111', assetFeed),
  1005: row('1005', 'Meridian message', 'ACTIVE', '2001', '3001', '111', messageOnly),
  1009: row('1009', 'Somebody else’s ad', 'ACTIVE', '9001', '9001', '999', instantForm),
}
const ADSETS = {
  2001: { id: '2001', account_id: '111' },
  9001: { id: '9001', account_id: '999' },
}
const FORMS = {
  1732693825060300: { id: '1732693825060300', name: 'Active Air Quality' },
  777: { id: '777', name: 'Clip form' },
}

const sent = []
let handler
globalThis.Deno = { env: { get: (name) => env[name] }, serve: (h) => (handler = h) }
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url))
  const method = init.method || 'GET'
  if (u.origin === URL_ && u.pathname.startsWith('/rest/v1/clients')) return answer([{ id: 'c1', name: 'Active Air Quality', meta_ad_account_id: '111', meta_page_id: 'p1', meta_pixel_id: null }])
  if (u.origin !== 'https://graph.facebook.com') return answer({}, 404)
  const path = u.pathname.replace(/^\/v[0-9.]+\//, '').replace(/\/$/, '')
  sent.push({ method, path, fields: u.searchParams.get('fields'), ids: u.searchParams.get('ids'), limit: u.searchParams.get('limit') })
  if (method !== 'GET') return answer({ error: { message: 'This read must not post.', code: 100 } }, 400)
  if (path === 'act_111/ads') {
    return answer({ data: ['1001', '1002', '1003', '1004', '1005'].map((id) => ADS[id]), paging: { next: 'https://graph.facebook.com/next' } })
  }
  if (path.endsWith('/ads')) {
    const adSetId = path.slice(0, -4)
    return answer({ data: Object.values(ADS).filter((ad) => ad.adset_id === adSetId && ad.account_id === '111') })
  }
  if (path === '' && u.searchParams.get('ids')) {
    const body = {}
    for (const id of u.searchParams.get('ids').split(',')) body[id] = FORMS[id] || { error: { message: 'no name', code: 100 } }
    return answer(body)
  }
  if (FORMS[path]) return answer(FORMS[path])
  if (path === '888') return answer({ error: { message: 'no name', code: 100 } }, 400)
  if (ADS[path]) return answer(ADS[path])
  if (ADSETS[path]) return answer(ADSETS[path])
  return answer({ error: { message: 'Unsupported get request.', code: 100 } }, 400)
}
await import('../supabase/functions/meta-manage/model.js')

const call = async (body, { key = SERVICE } = {}) => {
  sent.length = 0
  const res = await handler(new Request(`${URL_}/functions/v1/meta-manage`, { method: 'POST', headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), 'content-type': 'application/json' }, body: JSON.stringify({ action: 'ad_lead_forms', client_id: 'c1', ...body }) }))
  return { status: res.status, body: await res.json().catch(() => null), gets: sent.filter((s) => s.method === 'GET').map((s) => s.path), posts: sent.filter((s) => s.method !== 'GET') }
}
const brief = (ad) => ({ ad_id: ad.ad_id, destination: ad.destination, lead_form_id: ad.lead_form_id, link: ad.link, cta_type: ad.cta_type, lead_form_name: ad.lead_form_name || null })

{
  const none = await call({}, { key: '' })
  check('NO KEY, NO READ: Meta is never asked', [none.status, none.body.reason, none.gets.length + none.posts.length], [401, 'no_key', 0])
}
{
  const listed = await call({})
  check('THE ACCOUNT LIST IS A GET, CAPPED, AND EACH CREATIVE IS READ', [listed.status, listed.posts.length, listed.gets[0], sent.find((s) => s.path === 'act_111/ads')?.limit, listed.body.truncated, listed.body.limit, listed.body.ads.map(brief), /meta-token/.test(JSON.stringify(listed.body))], [200, 0, 'act_111/ads', '100', true, 100, [
    { ad_id: '1001', destination: 'instant_form', lead_form_id: '1732693825060300', link: 'https://fb.me/', cta_type: 'SIGN_UP', lead_form_name: 'Active Air Quality' },
    { ad_id: '1002', destination: 'website', lead_form_id: null, link: 'https://activeair.example/quote', cta_type: 'LEARN_MORE', lead_form_name: null },
    { ad_id: '1003', destination: 'instant_form', lead_form_id: '777', link: 'https://fb.me/', cta_type: 'GET_QUOTE', lead_form_name: 'Clip form' },
    { ad_id: '1004', destination: 'instant_form', lead_form_id: '888', link: 'https://activeair.example/feed', cta_type: 'LEARN_MORE', lead_form_name: null },
    { ad_id: '1005', destination: 'other', lead_form_id: null, link: null, cta_type: 'MESSAGE_PAGE', lead_form_name: null },
  ], false])
  check('a form Meta will not name is still returned, and the token stays out of the answer', [listed.body.ads[3].lead_form_id, listed.body.ads[3].lead_form_name, listed.gets.includes(''), listed.posts.length], ['888', undefined, true, 0])
}
{
  const oneSet = await call({ ad_set_id: '2001' })
  check('AN AD SET LISTS ONLY ITS ADS, AFTER THE AD SET IS CHECKED', [oneSet.status, oneSet.gets.slice(0, 2), oneSet.body.ads.map((a) => a.ad_id), oneSet.body.truncated, oneSet.body.ads.every((a) => a.ad_set_id === '2001' && a.campaign_id === '3001')], [200, ['2001', '2001/ads'], ['1001', '1002', '1005'], undefined, true])
  const theirs = await call({ ad_set_id: '9001' })
  check('SOMEBODY ELSE’S AD SET IS REFUSED BEFORE ITS ADS ARE READ', [theirs.status, /does not belong/.test(theirs.body.error), theirs.gets, theirs.posts.length], [400, true, ['9001'], 0])
}
{
  const picked = await call({ ad_ids: ['1003', '1002'] })
  check('NAMED ADS COME BACK IN THAT ORDER, AND A SINGLE FORM IS LOOKED UP ON ITS OWN', [picked.status, picked.body.ads.map(brief), picked.gets, picked.body.limit], [200, [
    { ad_id: '1003', destination: 'instant_form', lead_form_id: '777', link: 'https://fb.me/', cta_type: 'GET_QUOTE', lead_form_name: 'Clip form' },
    { ad_id: '1002', destination: 'website', lead_form_id: null, link: 'https://activeair.example/quote', cta_type: 'LEARN_MORE', lead_form_name: null },
  ], ['1003', '1002', '777'], 2])
  const unnamed = await call({ ad_ids: ['1004'] })
  check('A FORM WITH NO NAME STILL RETURNS THE AD', [unnamed.status, unnamed.body.ads[0].destination, unnamed.body.ads[0].lead_form_id, unnamed.body.ads[0].lead_form_name, unnamed.posts.length], [200, 'instant_form', '888', undefined, 0])
  const stranger = await call({ ad_ids: ['1001', '1009'] })
  const missing = await call({ ad_ids: ['1001', '404040'] })
  const wrongSet = await call({ ad_set_id: '2001', ad_ids: ['1003'] })
  const tooMany = await call({ ad_ids: Array.from({ length: 51 }, (_, i) => String(1000 + i)) })
  const notAList = await call({ ad_ids: '1001' })
  check('AN AD FROM ANOTHER ACCOUNT, A MISSING AD, OR AN AD FROM ANOTHER AD SET IS REFUSED, AND NOTHING IS POSTED', [stranger.status, /1009/.test(stranger.body.error), stranger.posts.length, missing.status, /404040/.test(missing.body.error), wrongSet.status, /not in that ad set/.test(wrongSet.body.error), tooMany.status, /50/.test(tooMany.body.error), tooMany.gets.length, notAList.status, /list of ad ids/.test(notAList.body.error)], [400, true, 0, 400, true, 400, true, 400, true, 0, 400, true])
}

{
  const src = read('supabase/functions/meta-manage/index.ts')
  const at = src.indexOf("if (action === 'ad_lead_forms')")
  const part = src.slice(at, src.indexOf("if (action === 'search_geolocation')"))
  const door = read('supabase/functions/bot-door/metaFullActions.js')
  const fn = door.slice(door.indexOf('async function readAdLeadForms'), door.indexOf('/** A form id from lead_forms'))
  check('THE READ ONLY GETs, AND THE DOOR COUNTS IT AS A READ', [/graphPost\(/.test(part), /graphGet\(/.test(part), /leadFormFromCreative\(/.test(part), /bot_actions|graph\.facebook|\.from\(/.test(fn), door.indexOf("if (action === 'ad_lead_forms')") < door.indexOf('const blocked = metaReinsBlock'), read('supabase/functions/meta-manage/model.js').includes('ad_lead_forms')], [false, true, true, false, true, true])
}

console.log(failures ? `\n${failures} FAILED` : '\nAll ad lead form checks pass')
process.exit(failures ? 1 : 0)
