// Account status on meta_ad_account, and create_ad_set from scratch.
// Run: node scripts/check-meta-account-launch.mjs
//
// Read only status labels. can_run is false for a disabled or unsettled
// account. From-scratch payloads for a radius, ZIPs, a lead form and a
// website. Always paused. A pixel from another account is refused. dry_run
// writes nothing. Copy mode and the create_ad_set gates stay as they were.
import { readFileSync } from 'node:fs'
import { pixelOnList } from '../supabase/functions/_shared/accountPixels.js'
import { AGENCY_BUSINESS_ID, shapeAccountBusiness, shapeAccountStatus } from '../supabase/functions/_shared/adAccountStatus.js'
import { metaAccountActions } from '../supabase/functions/bot-door/metaAccountActions.js'
import { createAdSetFromScratch } from '../supabase/functions/bot-door/adsetScratchActions.js'
import { judgeNewBudget, metaFullActions, metaReinsBlock } from '../supabase/functions/bot-door/metaFullActions.js'

let failures = 0
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failures++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`)
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`)
}
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')

check('STATUS LABELS ARE THE PLAIN META NAMES', [
  shapeAccountStatus({ account_status: 1 }).account_status_label,
  shapeAccountStatus({ account_status: 2 }).account_status_label,
  shapeAccountStatus({ account_status: 3 }).account_status_label,
  shapeAccountStatus({ account_status: 7 }).account_status_label,
  shapeAccountStatus({ account_status: 9 }).account_status_label,
  shapeAccountStatus({ account_status: 101 }).account_status_label,
], ['ACTIVE', 'DISABLED', 'UNSETTLED', 'PENDING_RISK_REVIEW', 'IN_GRACE_PERIOD', 'CLOSED'])

const disabled = shapeAccountStatus({ account_status: 2, disable_reason: 1, funding_source_details: { type: 1, display_string: 'Visa *4242', id: 'secret-card' } })
const unsettled = shapeAccountStatus({ account_status: 3, disable_reason: 0 })
const active = shapeAccountStatus({ account_status: 1, disable_reason: 0, amount_spent: '1500', spend_cap: '50000', balance: '200', currency: 'USD', funding_source_details: { type: 1, display_string: 'Visa *4242', credit_card: '4111111111111111' } })
check('CAN_RUN IS FALSE FOR A DISABLED OR UNSETTLED ACCOUNT, AND CARD DATA IS DROPPED', [
  disabled.can_run, disabled.cannot_run_reasons.length > 0, unsettled.can_run, /UNSETTLED/.test(unsettled.cannot_run_reasons.join(' ')),
  active.can_run, active.funding_source_details, 'credit_card' in (active.funding_source_details || {}), JSON.stringify(active).includes('4111111111111111'),
], [false, true, false, true, true, { type: 1, display_string: 'Visa *4242' }, false, false])

const agencyOwned = shapeAccountBusiness({ business: { id: AGENCY_BUSINESS_ID, name: 'The Working Class' }, owner: AGENCY_BUSINESS_ID })
const clientOwned = shapeAccountBusiness({ business: { id: '555000111', name: 'Client portfolio' }, owner: '555000111' })
const noBusiness = shapeAccountBusiness({ owner: '123' })
check('OWNED_BY_AGENCY IS TRUE ONLY FOR THE AGENCY PORTFOLIO ID', [
  AGENCY_BUSINESS_ID, agencyOwned.business, agencyOwned.owned_by_agency, clientOwned.owned_by_agency, noBusiness.business, noBusiness.owned_by_agency, noBusiness.owner,
], ['1191797372977574', { id: '1191797372977574', name: 'The Working Class' }, true, false, null, false, '123'])

const CLIENT = { id: '11111111-2222-4333-8444-555555555555', name: 'Northside Heating & Air', meta_ad_account_id: '1234567890', meta_page_id: '998877', meta_pixel_id: '111222333', bot_full_meta: true }
const asked = []
const statusAsk = async (fn, body) => {
  asked.push(body.action)
  if (body.action === 'ad_pixels') return { ok: true, data: { pixels: [{ id: '111222333', name: 'Northside pixel', last_fired_time: null, creation_time: null, is_unavailable: false }] } }
  if (body.action === 'ad_account_status') return { ok: true, data: { ...shapeAccountStatus({ account_status: 2, disable_reason: 3, amount_spent: '10', currency: 'USD' }), ...shapeAccountBusiness({ business: { id: AGENCY_BUSINESS_ID, name: 'The Working Class' }, owner: AGENCY_BUSINESS_ID }) } }
  return { ok: false, error: 'unexpected' }
}
const looked = await metaAccountActions({ client: CLIENT, ask: statusAsk })
check('THE ACCOUNT READ RETURNS can_run FALSE FOR A DISABLED ACCOUNT AND ASKS ONLY READS', [looked.status, looked.body.can_run, looked.body.account_status_label, asked.sort(), looked.body.pixels[0].id, looked.body.business, looked.body.owned_by_agency], [200, false, 'DISABLED', ['ad_account_status', 'ad_pixels'], '111222333', { id: AGENCY_BUSINESS_ID, name: 'The Working Class' }, true])

const tables = {
  onboarding_intake: [{ client_id: CLIENT.id, service_area: 'Austin, TX', service_radius_miles: 20, customer_age_min: 25, customer_age_max: 65 }],
  client_call_sheet: [],
  ghl_setup: [],
  bot_actions: [],
}
const supabase = {
  from(name) {
    const rows = tables[name] || (tables[name] = [])
    const q = { filters: [] }
    const hit = () => rows.filter((r) => q.filters.every((f) => f(r)))
    const api = {
      select: () => api,
      eq: (k, v) => (q.filters.push((r) => r[k] === v), api),
      in: (k, vs) => (q.filters.push((r) => vs.includes(r[k])), api),
      gte: () => api,
      maybeSingle: async () => ({ data: hit()[0] || null, error: null }),
      insert: (row) => {
        rows.push({ ...row })
        return { error: null }
      },
      then: (done) => done({ data: hit(), error: null }),
    }
    return api
  },
}

const campaigns = [
  { id: 'c-abo', name: 'WC_Empty', objective: 'OUTCOME_LEADS' },
  { id: 'c-cbo', name: 'WC_CBO', objective: 'OUTCOME_LEADS', daily_budget: '4000' },
]
const manageCalls = []
const ask = async (fn, body) => {
  manageCalls.push(body)
  if (body.action === 'overview') return { ok: true, data: { campaigns, adsets: [] } }
  if (body.action === 'search_geolocation') {
    if (body.location_type === 'zip' && body.q === '78701') return { ok: true, data: { locations: [{ key: 'US:78701', name: '78701', type: 'zip', region: 'Texas', country_code: 'US' }] } }
    if (body.location_type === 'city' && /austin/i.test(body.q)) return { ok: true, data: { locations: [{ key: '2524318', name: 'Austin', type: 'city', region: 'Texas', country_code: 'US' }] } }
    return { ok: true, data: { locations: [] } }
  }
  if (body.action === 'ad_pixels') return { ok: true, data: { pixels: [{ id: '111222333', name: 'Northside pixel' }, { id: 444555666, name: 'Shared Business pixel' }] } }
  if (body.action === 'custom_audiences') return { ok: true, data: { audiences: [] } }
  if (body.action === 'create_adset_scratch') {
    if (body.dry_run) return { ok: true, data: { dry_run: true, payload: { ...body, status: 'PAUSED' }, targeting: body.targeting, status: 'PAUSED' } }
    return { ok: true, data: { adset_id: 'new-scratch', name: `WC_${body.name}`, status: 'PAUSED', payload: body } }
  }
  return { ok: false, error: `no stand-in for ${body.action}` }
}
const helpers = {
  judgeNewBudget,
  newBudgetSpent: async () => 0,
  takenName: async () => '',
  audiencesAllowed: async () => null,
  logAction: async (_db, row) => { tables.bot_actions.push(row) },
}
const base = {
  supabase, client: CLIENT, bot: 'Launch Bot', ask, post: async () => {}, why: 'Launch the empty account.', limits: { max_budget: 100, max_per_day: 40 }, used: 0, now: new Date('2026-12-29T12:00:00Z'), ...helpers,
}

manageCalls.length = 0
const radius = await createAdSetFromScratch({
  ...base,
  body: { campaign_id: 'c-abo', name: 'Radius leads', geo: { type: 'radius', lat: 30.27, lng: -97.74, radius_miles: 15 }, optimization: 'lead_form', daily_budget: 20, location_types: ['home'], advantage_audience: false },
})
const radiusCall = manageCalls.find((c) => c.action === 'create_adset_scratch')
check('FROM SCRATCH RADIUS: PAUSED, ON_AD, LEAD_GENERATION, PIN TARGETING, AGE 25-65', [
  radius.status, radius.body.ad_set.status, radiusCall.status, radiusCall.optimization, radiusCall.targeting.geo_locations.custom_locations, radiusCall.targeting.age_min, radiusCall.targeting.age_max, radiusCall.targeting.geo_locations.location_types, radiusCall.targeting.targeting_automation.advantage_audience, radiusCall.daily_budget_cents, radiusCall.page_id,
], [200, 'paused', 'PAUSED', 'lead_form', [{ latitude: 30.27, longitude: -97.74, radius: 15, distance_unit: 'mile' }], 25, 65, ['home'], 0, 2000, '998877'])

manageCalls.length = 0
const zips = await createAdSetFromScratch({
  ...base,
  body: { campaign_id: 'c-abo', name: 'Zip leads', geo: { type: 'zips', zips: ['78701'] }, optimization: 'lead_form', daily_budget: 15, location_types: ['home', 'recent'], advantage_audience: true, age_min: 30 },
})
const zipCall = manageCalls.find((c) => c.action === 'create_adset_scratch')
check('FROM SCRATCH ZIPS USE META ZIP KEYS, AND ADVANTAGE+ LOWERS age_min ABOVE 25', [
  zips.status, zipCall.targeting.geo_locations.zips, zipCall.targeting.geo_locations.location_types, zipCall.targeting.age_min, zipCall.targeting.targeting_automation.advantage_audience, zips.body.age_min_clamped,
], [200, [{ key: 'US:78701' }], ['home', 'recent'], 25, 1, { from: 30, to: 25 }])

manageCalls.length = 0
const web = await createAdSetFromScratch({
  ...base,
  body: { campaign_id: 'c-abo', name: 'Site leads', geo: [{ city: 'Austin, TX', radius_miles: 20 }], optimization: 'website', pixel_id: '111222333', link: 'https://northside.example/quote', daily_budget: 20 },
})
const webCall = manageCalls.find((c) => c.action === 'create_adset_scratch')
check('FROM SCRATCH WEBSITE USES THE ACCOUNT PIXEL, OFFSITE LEAD, AND A CITY KEY', [
  web.status, webCall.optimization, webCall.pixel_id, webCall.custom_event_type, webCall.targeting.geo_locations.cities, webCall.status,
], [200, 'website', '111222333', 'LEAD', [{ key: '2524318', radius: 20, distance_unit: 'mile' }], 'PAUSED'])

const foreign = await createAdSetFromScratch({
  ...base,
  body: { campaign_id: 'c-abo', name: 'Wrong pixel', geo: { type: 'zips', zips: ['78701'] }, optimization: 'website', pixel_id: '999888777', link: 'https://northside.example/quote', daily_budget: 20 },
})
check('A PIXEL THAT IS NOT ON THIS ACCOUNT IS REFUSED', [foreign.status, /not a pixel|Unknown pixel/.test(foreign.body.error), tables.bot_actions.filter((r) => r.object_name === 'WC_Wrong pixel').length], [400, true, 0])

manageCalls.length = 0
const shared = await createAdSetFromScratch({
  ...base,
  body: { campaign_id: 'c-abo', name: 'Shared pixel', geo: { type: 'zips', zips: ['78701'] }, optimization: 'website', pixel_id: 444555666, link: 'https://northside.example/quote', daily_budget: 20 },
})
const sharedCall = manageCalls.find((c) => c.action === 'create_adset_scratch')
check('A PIXEL THE ACCOUNT READ LISTS, INCLUDING A SHARED ONE, IS ACCEPTED AS TEXT', [
  shared.status, sharedCall.pixel_id, pixelOnList([{ id: 444555666 }], '444555666'), pixelOnList([{ id: '111222333' }], '999888777'),
], [200, '444555666', true, false])

const missingCamp = await createAdSetFromScratch({
  ...base,
  body: { campaign_id: 'not-theirs', name: 'No campaign', geo: { type: 'zips', zips: ['78701'] }, optimization: 'lead_form', daily_budget: 20 },
})
check('A CAMPAIGN THAT IS NOT IN THIS ACCOUNT IS REFUSED', [missingCamp.status, /not a campaign in this client/.test(missingCamp.body.error)], [400, true])

const noGeoTables = { ...tables, onboarding_intake: [{ client_id: CLIENT.id }], bot_actions: [] }
const noGeoDb = {
  from(name) {
    const rows = noGeoTables[name] || (noGeoTables[name] = [])
    const q = { filters: [] }
    const hit = () => rows.filter((r) => q.filters.every((f) => f(r)))
    const api = {
      select: () => api,
      eq: (k, v) => (q.filters.push((r) => r[k] === v), api),
      maybeSingle: async () => ({ data: hit()[0] || null, error: null }),
      then: (done) => done({ data: hit(), error: null }),
    }
    return api
  },
}
const missingGeo = await createAdSetFromScratch({
  ...base,
  supabase: noGeoDb,
  body: { campaign_id: 'c-abo', name: 'No geo', optimization: 'lead_form', daily_budget: 20 },
})
check('A MISSING GEO IS REFUSED IN PLAIN WORDS', [missingGeo.status, /geo is needed/.test(missingGeo.body.error)], [400, true])

tables.bot_actions.length = 0
manageCalls.length = 0
const dry = await createAdSetFromScratch({
  ...base,
  body: { campaign_id: 'c-abo', name: 'Dry leads', geo: { type: 'radius', city: 'Austin, TX', radius_miles: 20 }, optimization: 'lead_form', daily_budget: 20, dry_run: true },
})
check('DRY_RUN RETURNS THE PAYLOAD, WRITES NOTHING, AND POSTS NO CREATE', [
  dry.status, dry.body.dry_run, dry.body.payload.status, dry.body.targeting.geo_locations.cities, tables.bot_actions.length, manageCalls.filter((c) => c.action === 'create_adset_scratch' && c.dry_run !== true).length, manageCalls.some((c) => c.action === 'create_adset_scratch' && c.dry_run === true),
], [200, true, 'PAUSED', [{ key: '2524318', radius: 20, distance_unit: 'mile' }], 0, 0, true])

const copySrc = read('supabase/functions/bot-door/metaFullActions.js')
check('COPY MODE STILL REQUIRES A SOURCE WHEN ONE IS NAMED, AND FROM SCRATCH IS ONLY THE EMPTY PATH', [
  copySrc.includes("if (body.from_scratch === true || (!namedScratchId && !aliasScratch))"),
  copySrc.includes("copy_targeting_from_ad_set_id is not an ad set in this client’s ad account."),
  copySrc.includes("action: 'create_adset_copy'"),
  /from_scratch[\s\S]*create_adset_copy/.test(copySrc) === false || copySrc.indexOf('createAdSetFromScratch') < copySrc.indexOf("action: 'create_adset_copy'"),
], [true, true, true, true])

const paused = metaReinsBlock({ can_act: true, act_limits: { run_meta_ads: true } }, { ...CLIENT, paused_at: '2026-12-01' })
const noReins = metaReinsBlock({ can_act: true, act_limits: { run_meta_ads: true } }, { ...CLIENT, bot_full_meta: false })
const noSwitch = metaReinsBlock({ can_act: true, act_limits: {} }, CLIENT)
check('GATING IS UNCHANGED: PAUSED, NO REINS, AND NO run_meta_ads STILL REFUSE', [
  paused.status, /paused/.test(paused.body.error), noReins.status, /full Meta reins/.test(noReins.body.error), noSwitch.status, /Run Meta ads/.test(noSwitch.body.error),
], [400, true, 403, true, 403, true])

const gated = await metaFullActions({
  supabase, action: 'create_ad_set', body: { campaign_id: 'c-abo', name: 'Gated', from_scratch: true, geo: { type: 'zips', zips: ['78701'] }, optimization: 'lead_form', daily_budget: 20, why: 'Should not run.' },
  bot: 'Launch Bot', key: { can_act: true, act_limits: { run_meta_ads: true } }, client: { ...CLIENT, paused_at: '2026-12-01' }, ask, post: async () => {},
})
check('FROM SCRATCH USES THE SAME PAUSED-CLIENT REFUSAL AND WRITES NOTHING', [gated.status, /paused/.test(gated.body.error), tables.bot_actions.length], [400, true, 0])

// meta-manage: status read and scratch create, with Meta stood in for.
const URL_ = 'https://x.supabase.co'
const SERVICE = 'service-key-0123456789abcdef'
const env = { SUPABASE_URL: URL_, SUPABASE_SERVICE_ROLE_KEY: SERVICE, META_ACCESS_TOKEN: 'meta-token' }
const answer = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })
const sent = []
let handler
let accountStatus = 1
let ownershipFails = false
globalThis.Deno = { env: { get: (name) => env[name] }, serve: (h) => (handler = h) }
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url))
  if (u.origin === URL_ && u.pathname.startsWith('/rest/v1/clients')) {
    return answer([{ id: 'c1', name: 'Northside Heating & Air', meta_ad_account_id: '11111', meta_page_id: 'p1', meta_pixel_id: '111222333' }])
  }
  if (u.origin !== 'https://graph.facebook.com') return answer({}, 404)
  const path = u.pathname.replace(/^\/v[0-9.]+\//, '')
  if ((init.method || 'GET') === 'GET') {
    sent.push({ get: path, fields: u.searchParams.get('fields') })
    if (path === 'act_11111') {
      const fields = u.searchParams.get('fields') || ''
      if (fields.includes('business') || fields.includes('owner')) {
        if (ownershipFails) return answer({ error: { message: 'Unsupported get request. business.', code: 100 } }, 400)
        return answer({ business: { id: '1191797372977574', name: 'The Working Class' }, owner: '1191797372977574' })
      }
      return answer({
        account_status: accountStatus,
        disable_reason: accountStatus === 2 ? 1 : 0,
        funding_source_details: { type: 1, display_string: 'Visa *4242', id: 'do-not-return' },
        amount_spent: '2500',
        spend_cap: '100000',
        balance: '0',
        currency: 'USD',
      })
    }
    if (path === 'c-abo') return answer({ id: 'c-abo', account_id: '11111', objective: 'OUTCOME_LEADS', bid_strategy: 'LOWEST_COST_WITHOUT_CAP' })
    if (path === 'c-other') return answer({ id: 'c-other', account_id: '999', objective: 'OUTCOME_LEADS' })
    if (path === 'act_11111/adspixels') {
      return answer({ data: [{ id: '111222333', name: 'Owned pixel' }, { id: 444555666, name: 'Shared Business pixel' }] })
    }
    if (path === '111222333') return answer({ id: '111222333', account_id: '11111' })
    if (path === '444555666') return answer({ error: { message: 'Unsupported get request. Shared pixel node.', code: 100 } }, 400)
    if (path === '999888777') return answer({ id: '999888777', account_id: '999' })
    return answer({ error: { message: 'Unsupported get request.', code: 100 } }, 400)
  }
  const form = Object.fromEntries(new URLSearchParams(String(init.body)))
  delete form.access_token
  sent.push({ post: path, form })
  if (path === 'act_11111/adsets') return answer({ id: 'made-scratch' })
  return answer({ success: true })
}
await import('../supabase/functions/meta-manage/model.js')
const call = async (body) => {
  sent.length = 0
  const res = await handler(new Request(`${URL_}/functions/v1/meta-manage`, { method: 'POST', headers: { authorization: `Bearer ${SERVICE}`, 'content-type': 'application/json' }, body: JSON.stringify({ client_id: 'c1', ...body }) }))
  return { status: res.status, body: await res.json().catch(() => null), posts: sent.filter((s) => s.post), gets: sent.filter((s) => s.get) }
}

accountStatus = 1
const live = await call({ action: 'ad_account_status' })
accountStatus = 2
const dead = await call({ action: 'ad_account_status' })
accountStatus = 3
const unpaid = await call({ action: 'ad_account_status' })
check('META-MANAGE STATUS IS GET ONLY, LABELS THE ACCOUNT, AND DROPS THE FUNDING ID', [
  live.status, live.body.account_status_label, live.body.can_run, live.body.funding_source_details, 'id' in (live.body.funding_source_details || {}), live.posts.length,
  dead.body.can_run, dead.body.account_status_label, unpaid.body.can_run, unpaid.body.account_status_label,
], [200, 'ACTIVE', true, { type: 1, display_string: 'Visa *4242' }, false, 0, false, 'DISABLED', false, 'UNSETTLED'])
check('META-MANAGE STATUS ALSO RETURNS THE BUSINESS PORTFOLIO AND owned_by_agency', [
  live.body.business, live.body.owner, live.body.owned_by_agency, live.gets.some((g) => String(g.fields || '').includes('business{id,name}')), live.posts.length,
], [{ id: '1191797372977574', name: 'The Working Class' }, '1191797372977574', true, true, 0])

ownershipFails = true
accountStatus = 1
const unreadOwner = await call({ action: 'ad_account_status' })
ownershipFails = false
check('A FAILED OWNERSHIP READ STILL RETURNS STATUS, WITH NULL AND A NOTE', [
  unreadOwner.status, unreadOwner.body.account_status_label, unreadOwner.body.can_run, unreadOwner.body.business, unreadOwner.body.owner, unreadOwner.body.owned_by_agency, /business|could not read/.test(unreadOwner.body.business_note || ''), unreadOwner.posts.length,
], [200, 'ACTIVE', true, null, null, null, true, 0])

const scratch = {
  action: 'create_adset_scratch',
  campaign_id: 'c-abo',
  name: 'Launch',
  optimization: 'lead_form',
  page_id: 'p1',
  daily_budget_cents: 2000,
  targeting: { geo_locations: { custom_locations: [{ latitude: 30.27, longitude: -97.74, radius: 15, distance_unit: 'mile' }], location_types: ['home'] }, age_min: 25, age_max: 65, targeting_automation: { advantage_audience: 0 } },
}
const made = await call(scratch)
const posted = made.posts[0]
check('META-MANAGE CREATES THE SCRATCH AD SET PAUSED, WITH THE BUILT TARGETING', [
  made.status, made.body.status, made.body.adset_id, posted.post, posted.form.status, posted.form.optimization_goal, posted.form.destination_type, JSON.parse(posted.form.promoted_object).page_id, posted.form.daily_budget, posted.form.bid_strategy,
], [200, 'PAUSED', 'made-scratch', 'act_11111/adsets', 'PAUSED', 'LEAD_GENERATION', 'ON_AD', 'p1', '2000', 'LOWEST_COST_WITHOUT_CAP'])

const dryManage = await call({ ...scratch, dry_run: true })
check('META-MANAGE DRY_RUN READS THE CAMPAIGN AND POSTS NOTHING', [dryManage.status, dryManage.body.dry_run, dryManage.body.payload.status, dryManage.posts.length, dryManage.gets.some((g) => g.get === 'c-abo')], [200, true, 'PAUSED', 0, true])

const otherPixel = await call({ ...scratch, optimization: 'website', pixel_id: '999888777', page_id: undefined })
const otherCamp = await call({ ...scratch, campaign_id: 'c-other' })
check('META-MANAGE REFUSES A PIXEL OR A CAMPAIGN FROM ANOTHER ACCOUNT, AND CREATES NOTHING', [
  otherPixel.status, /not on/.test(otherPixel.body.error), otherPixel.posts.length, otherCamp.status, /does not belong/.test(otherCamp.body.error), otherCamp.posts.length,
], [400, true, 0, 400, true, 0])

const sharedPixel = await call({ ...scratch, optimization: 'website', pixel_id: '444555666', page_id: undefined, link: 'https://northside.example/quote', dry_run: true })
check('META-MANAGE ACCEPTS A SHARED PIXEL THE adspixels READ LISTS, EVEN WHEN THE PIXEL NODE CANNOT BE READ', [
  sharedPixel.status, sharedPixel.body.dry_run, sharedPixel.body.payload.promoted_object.pixel_id, sharedPixel.posts.length, sharedPixel.gets.some((g) => g.get === 'act_11111/adspixels'), sharedPixel.gets.some((g) => g.get === '444555666'),
], [200, true, '444555666', 0, true, false])

const door = read('supabase/functions/bot-door/metaAccountActions.js').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*(\/\/|--).*$/gm, '')
check('THE DOOR STATUS READ WRITES NOTHING AND NEVER HOLDS THE META TOKEN', [/graph\.facebook|META_ACCESS_TOKEN|graphPost/.test(door), /\.(insert|update|upsert|delete)\(/.test(door)], [false, false])

console.log(failures === 0 ? '\nAll meta account launch checks pass' : `\n${failures} FAILED`)
process.exit(failures === 0 ? 0 : 1)
