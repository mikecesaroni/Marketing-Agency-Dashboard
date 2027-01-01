// CALL_NOW needs a phone. Meta rejects an https link on that button.
// Run: node scripts/check-call-now-phone.mjs
import { applyCallNowPhone, maskCallPhone, normalizeCallPhone, resolveCallPhone, storedClientPhone } from '../supabase/functions/_shared/callNowPhone.js'
import { planCopiedCreative } from '../supabase/functions/_shared/adLeadFormSwap.js'

let failures = 0
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failures += 1
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`)
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`)
}

check('10 digits, dashes and parentheses become +1 E.164', [
  normalizeCallPhone('5555550123').e164,
  normalizeCallPhone('555-555-0123').tel,
  normalizeCallPhone('(555) 555-0123').tel,
  normalizeCallPhone('+15555550123').tel,
  normalizeCallPhone('15555550123').e164,
], ['+15555550123', 'tel:+15555550123', 'tel:+15555550123', 'tel:+15555550123', '+15555550123'])

check('clearly invalid numbers are refused', [
  Boolean(normalizeCallPhone('123').error),
  Boolean(normalizeCallPhone('abcdefghij').error),
  Boolean(normalizeCallPhone('012-425-9879').error),
  Boolean(normalizeCallPhone('').error),
], [true, true, true, true])

check('stored phone prefers phone_for_ads, then contact_phone, then main_phone', [
  storedClientPhone({ phone_for_ads: '555-555-0123', contact_phone: '2125550100' }, { main_phone: '6175550100' }),
  storedClientPhone({ contact_phone: '(212) 555-0100' }, { main_phone: '6175550100' }),
  storedClientPhone({}, { main_phone: '617-555-0100' }),
  storedClientPhone({}, {}),
], ['+15555550123', '+12125550100', '+16175550100', ''])

check('asked phone wins, and a missing phone is a clear error', [
  resolveCallPhone('555-555-0123', '+16175550100').e164,
  resolveCallPhone('', '+16175550100').source,
  Boolean(resolveCallPhone('', '').error),
  maskCallPhone('+15555550123'),
], ['+15555550123', 'stored', true, '+*******0123'])

const website = {
  id: 'cr-web',
  object_story_spec: {
    page_id: '555001',
    link_data: {
      link: 'https://hometown.example/quote',
      message: 'Visit us',
      image_hash: 'webhash',
      call_to_action: { type: 'LEARN_MORE', value: { link: 'https://hometown.example/quote' } },
    },
  },
}
const copied = planCopiedCreative(website, undefined, { cta_type: 'CALL_NOW', call_tel: 'tel:+15555550123' })
check('A WEBSITE COPY WITH CALL_NOW KEEPS THE HTTPS PAGE AND PUTS tel:+E164 ON THE BUTTON', [
  copied.creative.object_story_spec.link_data.link,
  copied.creative.object_story_spec.link_data.call_to_action,
  copied.summary.link,
  copied.call_to_action,
], [
  'https://hometown.example/quote',
  { type: 'CALL_NOW', value: { link: 'tel:+15555550123' } },
  'https://hometown.example/quote',
  { type: 'CALL_NOW', value: { link: 'tel:+15555550123' } },
])

const learn = planCopiedCreative(website)
check('A LEARN_MORE COPY STILL PUTS THE HTTPS LINK ON THE BUTTON', [
  learn.summary.cta_type,
  learn.creative.object_story_spec.link_data.call_to_action,
], ['LEARN_MORE', { type: 'LEARN_MORE', value: { link: 'https://hometown.example/quote' } }])

const payload = {
  object_story_spec: { link_data: { link: 'https://hometown.example/quote', call_to_action: { type: 'CALL_NOW', value: { link: 'https://hometown.example/quote' } } } },
}
applyCallNowPhone(payload, 'tel:+15555550123')
check('applyCallNowPhone changes only the button link', [
  payload.object_story_spec.link_data.link,
  payload.object_story_spec.link_data.call_to_action.value.link,
], ['https://hometown.example/quote', 'tel:+15555550123'])

// meta-publish: the creative a dry run would send.
const URL_ = 'https://x.supabase.co'
const SERVICE = 'service-key-0123456789abcdef'
const env = (name) => ({ SUPABASE_URL: URL_, SUPABASE_SERVICE_ROLE_KEY: SERVICE, META_ACCESS_TOKEN: 'meta-token' })[name] || ''
const answer = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 4, 56, 0, 0, 5, 70])

function world({ intake = [], ghl = [] } = {}) {
  const posts = []
  const fetch = async (url, init = {}) => {
    const u = String(url)
    const method = init.method || 'GET'
    if (u.includes('/rest/v1/clients')) return answer([{ id: 'c1', name: 'Northside', paused_at: null, meta_ad_account_id: '123', meta_page_id: 'page9' }])
    if (u.includes('/rest/v1/landing_pages')) return answer([{ id: 'lp1', url: 'https://northside.example/free-estimate', label: 'Free estimate', purpose: 'meta', created_at: '2026-11-02T00:00:00.000Z' }])
    if (u.includes('/rest/v1/onboarding_intake')) return answer(intake)
    if (u.includes('/rest/v1/ghl_setup')) return answer(ghl)
    if (u.includes('/rest/v1/published_ads')) return answer({}, 201)
    if (u.startsWith('https://cdn.example/')) return new Response(PNG, { status: 200, headers: { 'content-type': 'image/png' } })
    if (u.includes('/set1')) return answer({ id: 'set1', name: 'Home', account_id: '123', campaign_id: 'camp1', status: 'PAUSED', effective_status: 'PAUSED', optimization_goal: 'LINK_CLICKS', destination_type: 'WEBSITE', daily_budget: '2000' })
    if (method === 'POST' && u.includes('/adimages')) return answer({ images: { source: { hash: 'hash1' } } })
    if (u.includes('/adcreatives') && method !== 'DELETE') {
      const params = new URLSearchParams(init.body)
      const story = JSON.parse(params.get('object_story_spec') || '{}')
      posts.push({ story, validate: params.get('execution_options') })
      return answer({ id: 'cr1' })
    }
    return answer({ data: [] })
  }
  return { fetch, posts }
}

const served = []
globalThis.Deno = { env: { get: (name) => env(name) || undefined }, serve: (handler) => served.push(handler) }
await import('../supabase/functions/meta-publish/model.js')
const handler = served[0]
const ask = async (w, body) => {
  globalThis.fetch = w.fetch
  const res = await handler(new Request('https://x.supabase.co/functions/v1/meta-publish', {
    method: 'POST',
    headers: { authorization: `Bearer ${SERVICE}`, 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'publish_batch', client_id: 'c1', adset_id: 'set1', published_by: 'Grok Bot 2.0', dry_run: true, ...body }),
  }))
  return { status: res.status, body: await res.json() }
}
const ad = (extra) => ({
  stamp: '1797013568498',
  ad_name: 'Tune-up',
  images: { feed: 'https://cdn.example/feed.png' },
  primary_text: 'We come today.',
  headline: 'Same day',
  description: 'Call',
  link_url: 'https://northside.example/free-estimate',
  ...extra,
})

{
  const w = world()
  const out = await ask(w, { ads: [ad({ cta: 'CALL_NOW', phone: '555-555-0123' })] })
  const story = w.posts[0]?.story || {}
  check('PUBLISH CALL_NOW WITH A PHONE SENDS tel:+E164 AND KEEPS THE HTTPS PAGE', [
    out.status, out.body.ok, out.body.checks[0].phone, out.body.checks[0].call_to_action,
    story.link_data.link, story.link_data.call_to_action,
  ], [
    200, true, '+*******0123', { type: 'CALL_NOW', value: { link: 'tel:+15555550123' } },
    'https://northside.example/free-estimate', { type: 'CALL_NOW', value: { link: 'tel:+15555550123' } },
  ])
}

{
  const w = world()
  const out = await ask(w, { ads: [ad({ cta: 'CALL_NOW' })] })
  check('PUBLISH CALL_NOW WITH NO PHONE AND NO STORED PHONE FAILS THE DRY RUN', [
    out.status, /phone/i.test(out.body.error || ''), w.posts.length,
  ], [400, true, 0])
}

{
  const w = world({ intake: [{ phone_for_ads: '(555) 555-0123' }] })
  const out = await ask(w, { ads: [ad({ cta: 'CALL_NOW' })] })
  check('PUBLISH CALL_NOW FALLS BACK TO THE INTAKE PHONE FOR ADS', [
    out.status, out.body.checks[0].call_to_action, w.posts[0].story.link_data.call_to_action.value.link,
  ], [200, { type: 'CALL_NOW', value: { link: 'tel:+15555550123' } }, 'tel:+15555550123'])
}

{
  const w = world()
  const out = await ask(w, { ads: [ad({ cta: 'LEARN_MORE' })] })
  check('PUBLISH LEARN_MORE STILL SENDS THE HTTPS LINK ON THE BUTTON', [
    out.status, w.posts[0].story.link_data.call_to_action, out.body.checks[0].call_to_action,
  ], [200, { type: 'LEARN_MORE', value: { link: 'https://northside.example/free-estimate' } }, { type: 'LEARN_MORE', value: { link: 'https://northside.example/free-estimate' } }])
}

console.log(failures === 0 ? '\nAll CALL_NOW phone checks pass' : `\n${failures} FAILED`)
process.exit(failures ? 1 : 0)
