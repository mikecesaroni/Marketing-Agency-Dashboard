// A static with a 9:16 and no Instagram account is published on Facebook
// only, using the 4:5. Run: node scripts/check-facebook-fallback.mjs
//
// What runs is meta-publish/model.js, with Meta and Supabase stood in for.
import { FACEBOOK_FEED_SPEC, FACEBOOK_ONLY_NOTE } from '../supabase/functions/_shared/adPlacement.js'

let failures = 0
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failures += 1
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`)
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`)
}

const URL_ = 'https://x.supabase.co'
const SERVICE = 'service-key-0123456789abcdef'
const env = (name) => ({ SUPABASE_URL: URL_, SUPABASE_SERVICE_ROLE_KEY: SERVICE, META_ACCESS_TOKEN: 'meta-token' })[name] || ''
const answer = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 4, 56, 0, 0, 5, 70])

function world({ ig = [], pageBacked = [], creativeFails = false, adFails = false, lead = false } = {}) {
  const posts = []
  const urls = []
  let hashes = 0
  const fetch = async (url, init = {}) => {
    const u = String(url)
    urls.push(u)
    const method = init.method || 'GET'
    if (u.includes('/rest/v1/clients')) return answer([{ id: 'c1', name: 'Northside', paused_at: null, meta_ad_account_id: '123', meta_page_id: 'page9' }])
    if (u.includes('/rest/v1/landing_pages')) return answer([])
    if (u.includes('/rest/v1/published_ads')) return answer({}, 201)
    if (u.startsWith('https://cdn.example/')) return new Response(PNG, { status: 200, headers: { 'content-type': 'image/png' } })
    if (u.includes('/instagram_accounts')) return answer({ data: ig })
    if (u.includes('/page_backed_instagram_accounts')) return answer({ data: pageBacked })
    if (u.includes('/set1')) return answer({ id: 'set1', name: 'Home', account_id: '123', campaign_id: 'camp1', status: 'PAUSED', effective_status: 'PAUSED', optimization_goal: lead ? 'LEAD_GENERATION' : 'LINK_CLICKS', destination_type: lead ? 'ON_AD' : 'WEBSITE', daily_budget: '2000' })
    if (method === 'POST' && u.includes('/adimages')) {
      hashes += 1
      return answer({ images: { source: { hash: `hash${hashes}` } } })
    }
    if (u.includes('/adcreatives') && method !== 'DELETE') {
      const params = new URLSearchParams(init.body)
      const spec = JSON.parse(params.get('asset_feed_spec') || 'null')
      const story = JSON.parse(params.get('object_story_spec') || '{}')
      posts.push({ kind: 'creative', spec, story, validate: params.get('execution_options') })
      if (creativeFails) return answer({ error: { message: 'creative refused', error_subcode: 1 } }, 400)
      return answer({ id: 'cr1' })
    }
    if (u.includes('/act_123/ads')) {
      posts.push({ kind: 'ad' })
      if (adFails) return answer({ error: { message: 'Select an Instagram account or a Facebook Page to represent your business on Instagram', error_subcode: 1772103 } }, 400)
      return answer({ id: 'ad1' })
    }
    if (method === 'DELETE') {
      posts.push({ kind: 'delete', url: u })
      return answer({ success: true })
    }
    return answer({ data: [] })
  }
  return { fetch, posts, urls }
}

const served = []
globalThis.Deno = { env: { get: (name) => env(name) || undefined }, serve: (handler) => served.push(handler) }
await import('../supabase/functions/meta-publish/model.js')
const handler = served[0]

const ad = (images) => ({
  stamp: '1797013568498',
  ad_name: 'Tune-up',
  images,
  primary_text: 'We come today.',
  headline: 'Same day',
  description: 'Call',
  link_url: 'https://northside.example/free-estimate',
})
const ask = async (w, body) => {
  globalThis.fetch = w.fetch
  const res = await handler(new Request('https://x.supabase.co/functions/v1/meta-publish', {
    method: 'POST',
    headers: { authorization: `Bearer ${SERVICE}`, 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'publish_batch', client_id: 'c1', adset_id: 'set1', published_by: 'Grok Bot 2.0', ...body }),
  }))
  return { status: res.status, body: await res.json() }
}
const uploads = (w) => w.urls.filter((u) => u.includes('/adimages')).length
const fetched = (w, name) => w.urls.some((u) => u.includes(name))

{
  const w = world()
  const out = await ask(w, { ads: [ad({ feed: 'https://cdn.example/feed.png', story: 'https://cdn.example/story.png' })] })
  const creative = w.posts.find((p) => p.kind === 'creative')
  const plan = { image: '4:5', size_key: 'feed', placements: FACEBOOK_FEED_SPEC, customization_rules: 0, left_off: '9:16' }
  check('NO INSTAGRAM: only the 4:5 is uploaded, as a single image with no customization rules', [
    out.status,
    out.body.ok,
    out.body.note,
    out.body.results[0].fallback,
    out.body.results[0].needs_instagram,
    out.body.results[0].per_placement,
    out.body.results[0].sizes,
    out.body.results[0].placement_note,
    out.body.results[0].plan,
    uploads(w),
    fetched(w, 'story.png'),
    creative.story.instagram_user_id,
    creative.story.link_data.image_hash,
    creative.story.link_data.message,
    creative.story.link_data.call_to_action,
    creative.spec,
    JSON.stringify(creative).includes('asset_customization_rules'),
    JSON.stringify(creative).includes('instagram'),
    w.posts.some((p) => p.kind === 'ad'),
  ], [200, true, FACEBOOK_ONLY_NOTE, 'facebook_only', false, false, ['feed'], FACEBOOK_ONLY_NOTE, plan, 1, false, undefined, 'hash1', 'We come today.', { type: 'LEARN_MORE', value: { link: 'https://northside.example/free-estimate' } }, null, false, false, true])
}

{
  const w = world({ pageBacked: [{ id: 'ig9' }] })
  const out = await ask(w, { ads: [ad({ feed: 'https://cdn.example/feed.png', story: 'https://cdn.example/story.png' })] })
  const creative = w.posts.find((p) => p.kind === 'creative')
  check('A PAGE-BACKED INSTAGRAM ACCOUNT IS USED, and the 9:16 goes out', [
    out.body.results[0].fallback ?? null,
    out.body.results[0].instagram_source,
    out.body.note,
    uploads(w),
    creative.story.instagram_user_id,
    creative.spec.images.length > 1,
    JSON.stringify(creative.spec).includes('instagram_positions'),
  ], [null, 'page_backed', undefined, 2, 'ig9', true, true])
}

{
  const w = world({ ig: [{ id: 'ig1' }] })
  const out = await ask(w, { ads: [ad({ feed: 'https://cdn.example/feed.png', story: 'https://cdn.example/story.png' })] })
  const creative = w.posts.find((p) => p.kind === 'creative')
  check('A LINKED INSTAGRAM ACCOUNT IS USED, and the Page is not asked', [
    out.body.results[0].fallback ?? null,
    creative.story.instagram_user_id,
    uploads(w),
    w.urls.some((u) => u.includes('page_backed_instagram_accounts')),
  ], [null, 'ig1', 2, false])
}

{
  const w = world()
  const out = await ask(w, { ads: [ad({ story: 'https://cdn.example/story.png', square: 'https://cdn.example/square.png' })] })
  check('NO 4:5 AND NO INSTAGRAM PUBLISHES NOTHING, and says so', [
    out.body.ok,
    out.body.results[0].ok,
    /no 4:5/.test(out.body.results[0].error) && /Nothing was published/.test(out.body.results[0].error),
    uploads(w),
  ], [false, false, true, 0])
}

{
  const w = world({ adFails: true })
  const out = await ask(w, { ads: [ad({ feed: 'https://cdn.example/feed.png', story: 'https://cdn.example/story.png' })] })
  check('A FAILED FACEBOOK-ONLY PUBLISH IS SAID, and the 4:5 is not sent everywhere instead', [
    out.body.results[0].ok,
    /Facebook-only publish did not go through/.test(out.body.results[0].error),
    w.posts.filter((p) => p.kind === 'ad').length,
    w.posts.some((p) => p.kind === 'delete'),
    out.body.results[0].fallback ?? null,
  ], [false, true, 1, true, null])
}

{
  const w = world()
  const out = await ask(w, { dry_run: true, ads: [ad({ feed: 'https://cdn.example/feed.png', story: 'https://cdn.example/story.png' })] })
  const creative = w.posts.find((p) => p.kind === 'creative')
  check('A DRY RUN REPORTS THE SINGLE 4:5 FACEBOOK-ONLY PLAN AND SAVES NO AD', [
    out.body.dry_run,
    out.body.ok,
    out.body.checks[0].note,
    out.body.checks[0].fallback,
    out.body.checks[0].plan,
    creative.validate,
    creative.story.link_data.image_hash,
    creative.spec,
    JSON.stringify(creative).includes('asset_customization_rules'),
    w.posts.some((p) => p.kind === 'ad'),
  ], [true, true, FACEBOOK_ONLY_NOTE, 'facebook_only', { image: '4:5', size_key: 'feed', placements: FACEBOOK_FEED_SPEC, customization_rules: 0, left_off: '9:16' }, '["validate_only"]', 'hash1', null, false, false])
}

{
  const w = world()
  const out = await ask(w, { ads: [ad({ feed: 'https://cdn.example/only-feed.png' })] })
  const creative = w.posts.find((p) => p.kind === 'creative')
  check('A SINGLE 4:5 WITH NO INSTAGRAM IS UNCHANGED', [
    out.body.results[0].fallback ?? null,
    out.body.note ?? null,
    out.body.results[0].plan ?? null,
    out.body.results[0].sizes,
    uploads(w),
    creative.story.link_data.image_hash,
    creative.story.link_data.message,
    creative.spec,
    creative.story.instagram_user_id ?? null,
  ], [null, null, null, ['feed'], 1, 'hash1', 'We come today.', null, null])
}

{
  const w = world()
  const copy = ad({ feed: 'https://cdn.example/feed.png', story: 'https://cdn.example/story.png' })
  copy.primary_text = 'One'
  copy.headline = 'H1'
  copy.description = 'D1'
  copy.primary_texts = ['One', 'Two', 'Three']
  copy.headlines = ['H1', 'H2', 'H3']
  copy.descriptions = ['D1', 'D2', 'D3']
  const out = await ask(w, { ads: [copy] })
  const creative = w.posts.find((p) => p.kind === 'creative')
  check('3/3/3 ON THE FACEBOOK-ONLY PATH STAYS ON THE SINGLE 4:5, with no customization rules', [
    out.body.results[0].fallback,
    uploads(w),
    creative.story.link_data.image_hash,
    creative.story.link_data.message ?? null,
    creative.spec.optimization_type,
    creative.spec.bodies.map((b) => b.text),
    creative.spec.titles.map((t) => t.text),
    creative.spec.descriptions.map((d) => d.text),
    creative.spec.asset_customization_rules ?? null,
    creative.story.instagram_user_id ?? null,
  ], ['facebook_only', 1, 'hash1', null, 'DEGREES_OF_FREEDOM', ['One', 'Two', 'Three'], ['H1', 'H2', 'H3'], ['D1', 'D2', 'D3'], null, null])
}

{
  const w = world({ lead: true })
  const copy = ad({ feed: 'https://cdn.example/feed.png', story: 'https://cdn.example/story.png' })
  copy.cta = 'GET_QUOTE'
  copy.lead_form_id = '1076691511944520'
  copy.lead_form_name = 'Active Air'
  const out = await ask(w, { ads: [copy] })
  const creative = w.posts.find((p) => p.kind === 'creative')
  check('THE LEAD FORM AND CTA STAY ON THE SINGLE 4:5', [
    out.body.ok,
    out.body.results[0].fallback,
    creative.story.link_data.link,
    creative.story.link_data.call_to_action,
    creative.spec,
  ], [true, 'facebook_only', 'https://northside.example/free-estimate', { type: 'GET_QUOTE', value: { lead_gen_form_id: '1076691511944520' } }, null])
}

{
  const w = world({ ig: [{ id: 'ig1' }] })
  const out = await ask(w, { ads: [ad({ feed: 'https://cdn.example/feed.png', custom: 'https://cdn.example/other.png' })] })
  const creative = w.posts.find((p) => p.kind === 'creative')
  check('FEWER THAN TWO CUSTOMIZATION RULES COLLAPSES TO A SINGLE IMAGE', [
    out.body.results[0].fallback ?? null,
    uploads(w),
    creative.story.link_data.image_hash,
    creative.spec,
    JSON.stringify(creative).includes('asset_customization_rules'),
    creative.story.instagram_user_id ?? null,
  ], [null, 2, 'hash1', null, false, null])
}

if (failures) {
  console.log(`${failures} failed`)
  process.exit(1)
}
console.log('facebook-only fallback: ok')
