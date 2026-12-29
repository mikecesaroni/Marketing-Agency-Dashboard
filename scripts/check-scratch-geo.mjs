// From-scratch create_ad_set geo: Canadian cities and FSAs, excluded_geo,
// US behavior unchanged, and dry_run on create_campaign and the other writes.
// Run: node scripts/check-scratch-geo.mjs
import { readFileSync } from 'node:fs'
import { createAdSetFromScratch } from '../supabase/functions/bot-door/adsetScratchActions.js'
import { metaFullActions } from '../supabase/functions/bot-door/metaFullActions.js'
import { isDryRun } from '../supabase/functions/_shared/dryRun.js'

let failures = 0
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failures++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`)
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`)
}
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')

check('DRY_RUN IS BOOLEAN TRUE OR THE STRING true', [
  isDryRun(true), isDryRun('true'), isDryRun('TRUE'), isDryRun(false), isDryRun('false'), isDryRun(1), isDryRun(undefined),
], [true, true, true, false, false, false, false])

const CLIENT = { id: '11111111-2222-4333-8444-555555555555', name: 'Northside Heating & Air', meta_ad_account_id: '1234567890', meta_page_id: '998877', meta_pixel_id: '111222333', bot_full_meta: true, market: 'Austin, TX' }
const CA_CLIENT = { ...CLIENT, market: 'Burnaby, BC' }

const CITY = {
  austin: { key: '2524318', name: 'Austin', type: 'city', region: 'Texas', country_code: 'US' },
  burnaby: { key: '2420379', name: 'Burnaby', type: 'city', region: 'British Columbia', country_code: 'CA' },
  vancouver: { key: '2420605', name: 'Vancouver', type: 'city', region: 'British Columbia', country_code: 'CA' },
  surrey: { key: '2420550', name: 'Surrey', type: 'city', region: 'British Columbia', country_code: 'CA' },
  richmond: { key: '2420478', name: 'Richmond', type: 'city', region: 'British Columbia', country_code: 'CA' },
  langley: { key: '2420301', name: 'Langley', type: 'city', region: 'British Columbia', country_code: 'CA' },
  maple: { key: '2420333', name: 'Maple Ridge', type: 'city', region: 'British Columbia', country_code: 'CA' },
  mission: { key: '2420366', name: 'Mission', type: 'city', region: 'British Columbia', country_code: 'CA' },
  delta: { key: '2420123', name: 'Delta', type: 'city', region: 'British Columbia', country_code: 'CA' },
  white: { key: '2420700', name: 'White Rock', type: 'city', region: 'British Columbia', country_code: 'CA' },
  westvan: { key: '2420711', name: 'West Vancouver', type: 'city', region: 'British Columbia', country_code: 'CA' },
  springfieldMo: { key: '1', name: 'Springfield', type: 'city', region: 'Missouri', country_code: 'US' },
  springfieldIl: { key: '2', name: 'Springfield', type: 'city', region: 'Illinois', country_code: 'US' },
}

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
  { id: 'c-house', name: 'WC_House', objective: 'OUTCOME_LEADS', special_ad_categories: ['HOUSING'] },
]
const manageCalls = []
const ask = async (fn, body) => {
  manageCalls.push(body)
  if (body.action === 'overview') return { ok: true, data: { campaigns, adsets: [] } }
  if (body.action === 'search_geolocation') {
    const q = String(body.q || '')
    const country = String(body.country_code || 'US')
    if (body.location_type === 'zip') {
      if (country === 'US' && q === '78701') return { ok: true, data: { locations: [{ key: 'US:78701', name: '78701', type: 'zip', region: 'Texas', country_code: 'US' }] } }
      if (country === 'CA' && /^V5H/i.test(q)) return { ok: true, data: { locations: [{ key: 'CA:V5H', name: 'V5H', type: 'zip', region: 'British Columbia', country_code: 'CA' }] } }
      return { ok: true, data: { locations: [] } }
    }
    const hits = Object.values(CITY).filter((row) => row.country_code === country && row.name.toLowerCase() === q.toLowerCase())
    if (/springfield/i.test(q) && country === 'US') return { ok: true, data: { locations: [CITY.springfieldMo, CITY.springfieldIl] } }
    return { ok: true, data: { locations: hits } }
  }
  if (body.action === 'ad_pixels') return { ok: true, data: { pixels: [{ id: '111222333', name: 'Northside pixel' }] } }
  if (body.action === 'custom_audiences') return { ok: true, data: { audiences: [] } }
  if (body.action === 'create_adset_scratch') {
    if (body.dry_run) return { ok: true, data: { dry_run: true, payload: { ...body, status: 'PAUSED' }, targeting: body.targeting, status: 'PAUSED' } }
    return { ok: true, data: { adset_id: 'new-scratch', name: `WC_${body.name}`, status: 'PAUSED', payload: body } }
  }
  if (body.action === 'create_funded_campaign') {
    if (body.dry_run) return { ok: true, data: { dry_run: true, payload: body, status: 'PAUSED' } }
    return { ok: true, data: { campaign_id: 'new-camp', name: `WC_${body.name}`, status: 'PAUSED' } }
  }
  return { ok: false, error: `no stand-in for ${body.action}` }
}
const helpers = {
  judgeNewBudget: (daily) => ({ daily_budget: Number(daily), daily_budget_cents: Math.round(Number(daily) * 100) }),
  newBudgetSpent: async () => 0,
  takenName: async () => '',
  audiencesAllowed: async () => null,
  logAction: async (_db, row) => { tables.bot_actions.push(row) },
}
const base = {
  supabase, client: CLIENT, bot: 'Launch Bot', ask, post: async () => {}, why: 'Launch the empty account.', limits: { max_budget: 100, max_per_day: 40 }, used: 0, now: new Date('2026-12-29T12:00:00Z'), ...helpers,
}

manageCalls.length = 0
const usCity = await createAdSetFromScratch({
  ...base,
  body: { campaign_id: 'c-abo', name: 'Austin leads', geo: [{ city: 'Austin, TX', radius_miles: 20 }], optimization: 'lead_form', daily_budget: 20 },
})
const usCall = manageCalls.find((c) => c.action === 'create_adset_scratch')
const usSearch = manageCalls.find((c) => c.action === 'search_geolocation')
check('US CITY BEHAVIOR IS UNCHANGED: Austin, TX STILL RESOLVES IN THE US', [
  usCity.status, usCall.targeting.geo_locations.cities, usSearch.country_code, usSearch.q,
], [200, [{ key: '2524318', radius: 20, distance_unit: 'mile' }], 'US', 'Austin'])

manageCalls.length = 0
const usZip = await createAdSetFromScratch({
  ...base,
  body: { campaign_id: 'c-abo', name: 'Zip leads', geo: { type: 'zips', zips: ['78701'] }, optimization: 'lead_form', daily_budget: 15 },
})
const zipCall = manageCalls.find((c) => c.action === 'create_adset_scratch')
check('US ZIP BEHAVIOR IS UNCHANGED', [usZip.status, zipCall.targeting.geo_locations.zips], [200, [{ key: 'US:78701' }]])

const badState = await createAdSetFromScratch({
  ...base,
  body: { campaign_id: 'c-abo', name: 'Bad state', geo: { type: 'radius', city: 'Austin, ZZ', radius_miles: 20 }, optimization: 'lead_form', daily_budget: 20 },
})
check('AN UNKNOWN REGION IS STILL REFUSED', [badState.status, /not a US state or a Canadian province/.test(badState.body.error)], [400, true])

tables.ghl_setup = [{ client_id: CA_CLIENT.id, business_country: 'CA', business_state: 'BC' }]
manageCalls.length = 0
tables.bot_actions.length = 0
const burnaby = await createAdSetFromScratch({
  ...base,
  client: CA_CLIENT,
  body: { campaign_id: 'c-abo', name: 'Burnaby leads', geo: { type: 'radius', city: 'Burnaby, BC', radius_miles: 15 }, optimization: 'lead_form', daily_budget: 20, dry_run: true },
})
check('BURNABY, BC RESOLVES AND THE DRY RUN RETURNS THE CITY KEY AND NAME', [
  burnaby.status, burnaby.body.dry_run, burnaby.body.targeting.geo_locations.cities, burnaby.body.resolved_geo.cities[0], tables.bot_actions.length, manageCalls.some((c) => c.action === 'search_geolocation' && c.country_code === 'CA' && c.q === 'Burnaby'),
], [200, true, [{ key: '2420379', radius: 15, distance_unit: 'mile' }], { key: '2420379', name: 'Burnaby', region: 'British Columbia', country_code: 'CA', radius_miles: 15 }, 0, true])

const named = await createAdSetFromScratch({
  ...base,
  client: CA_CLIENT,
  body: { campaign_id: 'c-abo', name: 'Named city', geo: [{ name: 'Burnaby', region: 'British Columbia', country: 'CA', radius_miles: 15 }], optimization: 'lead_form', daily_budget: 20, dry_run: true },
})
const keyed = await createAdSetFromScratch({
  ...base,
  client: CA_CLIENT,
  body: { campaign_id: 'c-abo', name: 'Keyed city', geo: [{ key: '2420379', radius_miles: 15 }], optimization: 'lead_form', daily_budget: 20, dry_run: true },
})
check('CITY SHAPES {name, region, country, radius_miles} AND {key, radius_miles} ARE ACCEPTED', [
  named.status, named.body.targeting.geo_locations.cities, keyed.status, keyed.body.targeting.geo_locations.cities,
], [200, [{ key: '2420379', radius: 15, distance_unit: 'mile' }], 200, [{ key: '2420379', radius: 15, distance_unit: 'mile' }]])

tables.ghl_setup = []
const ambiguous = await createAdSetFromScratch({
  ...base,
  body: { campaign_id: 'c-abo', name: 'Ambiguous', geo: { type: 'radius', city: 'Springfield', radius_miles: 15 }, optimization: 'lead_form', daily_budget: 20 },
})
check('AN AMBIGUOUS CITY IS REFUSED AND THE CANDIDATES ARE LISTED', [
  ambiguous.status, /more than one city/.test(ambiguous.body.error), (ambiguous.body.candidates || []).map((c) => c.key).sort(),
], [400, true, ['1', '2']])

manageCalls.length = 0
const fsa = await createAdSetFromScratch({
  ...base,
  client: CA_CLIENT,
  body: { campaign_id: 'c-abo', name: 'FSA leads', geo: { type: 'zips', zips: ['V5H'] }, optimization: 'lead_form', daily_budget: 20, dry_run: true },
})
const fullPostal = await createAdSetFromScratch({
  ...base,
  client: CA_CLIENT,
  body: { campaign_id: 'c-abo', name: 'Postal leads', geo: { type: 'zips', zips: ['V5H 1A1'] }, optimization: 'lead_form', daily_budget: 20, dry_run: true },
})
const badPostal = await createAdSetFromScratch({
  ...base,
  client: CA_CLIENT,
  body: { campaign_id: 'c-abo', name: 'Bad postal', geo: { type: 'zips', zips: ['V5H1'] }, optimization: 'lead_form', daily_budget: 20 },
})
check('CANADIAN FSA AND FULL POSTAL MAP TO CA:V5H, AND A BAD FORMAT IS REFUSED', [
  fsa.status, fsa.body.targeting.geo_locations.zips, fullPostal.status, fullPostal.body.targeting.geo_locations.zips, badPostal.status, /not a 5-digit US ZIP/.test(badPostal.body.error),
], [200, [{ key: 'CA:V5H' }], 200, [{ key: 'CA:V5H' }], 400, true])

manageCalls.length = 0
tables.bot_actions.length = 0
const penguin = await createAdSetFromScratch({
  ...base,
  client: CA_CLIENT,
  body: {
    campaign_id: 'c-abo',
    name: 'Penguin metro',
    geo: [
      { name: 'Vancouver', region: 'BC', country: 'CA', radius_miles: 15 },
      { name: 'Burnaby', region: 'BC', country: 'CA', radius_miles: 15 },
    ],
    excluded_geo: [
      { city: 'Surrey, BC' },
      { name: 'Richmond', region: 'BC', country: 'CA' },
      'Langley, BC',
      { city: 'Maple Ridge, BC' },
      { city: 'Mission, BC' },
      { city: 'Delta, BC' },
      { city: 'White Rock, BC' },
      { city: 'West Vancouver, BC' },
    ],
    optimization: 'lead_form',
    daily_budget: 20,
    dry_run: true,
  },
})
const excludedKeys = (penguin.body.targeting?.excluded_geo_locations?.cities || []).map((c) => c.key).sort()
check('PENGUIN-STYLE EXCLUSIONS APPEAR IN THE DRY-RUN PAYLOAD', [
  penguin.status, penguin.body.dry_run, penguin.body.targeting.geo_locations.cities, excludedKeys, penguin.body.payload.targeting.excluded_geo_locations.cities.length, tables.bot_actions.length,
], [200, true, [{ key: '2420605', radius: 15, distance_unit: 'mile' }, { key: '2420379', radius: 15, distance_unit: 'mile' }], ['2420123', '2420301', '2420333', '2420366', '2420478', '2420550', '2420700', '2420711'], 8, 0])

const contained = await createAdSetFromScratch({
  ...base,
  client: CA_CLIENT,
  body: { campaign_id: 'c-abo', name: 'Contained', geo: [{ city: 'Burnaby, BC', radius_miles: 15 }], excluded_geo: [{ city: 'Burnaby, BC' }], optimization: 'lead_form', daily_budget: 20 },
})
check('AN EXCLUSION THAT FULLY CONTAINS THE INCLUDED CITY IS REFUSED', [contained.status, /fully contains|every city/.test(contained.body.error)], [400, true])

const houseExclude = await createAdSetFromScratch({
  ...base,
  client: CA_CLIENT,
  body: { campaign_id: 'c-house', name: 'House exclude', geo: [{ city: 'Burnaby, BC', radius_miles: 15 }], excluded_geo: [{ city: 'Surrey, BC' }], optimization: 'lead_form', daily_budget: 20 },
})
const houseZip = await createAdSetFromScratch({
  ...base,
  client: CA_CLIENT,
  body: { campaign_id: 'c-house', name: 'House zip', geo: { type: 'zips', zips: ['V5H'] }, optimization: 'lead_form', daily_budget: 20 },
})
check('SPECIAL AD CATEGORIES STILL REFUSE EXCLUSIONS AND ZIPS', [
  houseExclude.status, /cannot exclude|no exclusions/.test(houseExclude.body.error), houseZip.status, /ZIP/.test(houseZip.body.error),
], [400, true, 400, true])

tables.bot_actions.length = 0
manageCalls.length = 0
const dryCamp = await metaFullActions({
  supabase,
  action: 'create_campaign',
  body: { name: 'Dry website', objective: 'leads', budget_mode: 'abo', why: 'Check the payload only.', dry_run: true },
  bot: 'Launch Bot',
  key: { can_act: true, act_limits: { run_meta_ads: true } },
  client: { ...CLIENT, meta_pixel_id: '111222333' },
  ask,
  post: async () => {},
})
check('CREATE_CAMPAIGN DRY_RUN RETURNS THE PAYLOAD AND WRITES NOTHING', [
  dryCamp.status, dryCamp.body.dry_run, manageCalls.some((c) => c.action === 'create_funded_campaign' && c.dry_run === true), manageCalls.some((c) => c.action === 'create_funded_campaign' && c.dry_run !== true), tables.bot_actions.length,
], [200, true, true, false, 0])

const dryCampString = await metaFullActions({
  supabase,
  action: 'create_campaign',
  body: { name: 'Dry string', objective: 'leads', budget_mode: 'abo', why: 'String true is a dry run.', dry_run: 'true' },
  bot: 'Launch Bot',
  key: { can_act: true, act_limits: { run_meta_ads: true } },
  client: { ...CLIENT, meta_pixel_id: '111222333' },
  ask,
  post: async () => {},
})
check('THE STRING true IS A DRY RUN ON CREATE_CAMPAIGN', [dryCampString.status, dryCampString.body.dry_run, tables.bot_actions.length], [200, true, 0])

const door = [
  'supabase/functions/bot-door/adsetScratchActions.js',
  'supabase/functions/bot-door/metaFullActions.js',
  'supabase/functions/bot-door/pageActions.js',
  'supabase/functions/bot-door/pixelActions.js',
  'supabase/functions/bot-door/audienceActions.js',
  'supabase/functions/bot-door/leadFormActions.js',
  'supabase/functions/bot-door/mediaActions.js',
  'supabase/functions/bot-door/publishActions.js',
  'supabase/functions/bot-door/adsetActions.js',
  'supabase/functions/bot-door/googleHands.js',
  'supabase/functions/bot-door/ghlQueueActions.js',
  'supabase/functions/bot-door/handsActions.js',
  'supabase/functions/bot-door/clientPauseActions.js',
  'supabase/functions/bot-door/googleIdActions.js',
  'supabase/functions/bot-door/driveLinkActions.js',
  'supabase/functions/bot-door/proposalActions.js',
  'supabase/functions/bot-door/landingPageActions.js',
  'supabase/functions/bot-door/dropActions.js',
  'supabase/functions/bot-door/intakeActions.js',
  'supabase/functions/bot-door/videoDropActions.js',
  'supabase/functions/bot-door/roadmapActions.js',
  'supabase/functions/bot-door/handler.js',
  'supabase/functions/meta-manage/index.ts',
]
const missing = door.filter((file) => !/isDryRun|dry_run === true \|\|/.test(read(file)))
check('EVERY AUDITED WRITE FILE CHECKS dry_run BEFORE A WRITE', missing, [])

const manage = read('supabase/functions/meta-manage/index.ts')
check('META-MANAGE CREATE_CAMPAIGN AND CREATE_FUNDED_CAMPAIGN HONOR dry_run BEFORE graphPost', [
  /if \(action === 'create_campaign'\)[\s\S]*isDryRun\(body\.dry_run\)[\s\S]*graphPost/.test(manage),
  /if \(action === 'create_funded_campaign'\)[\s\S]*isDryRun\(body\.dry_run\)[\s\S]*graphPost/.test(manage),
  manage.includes("if (isDryRun(body.dry_run)) body.dry_run = true"),
], [true, true, true])

const doorFull = read('supabase/functions/bot-door/metaFullActions.js')
check('UPDATE_AD_COPY AND UPDATE_AD_CTA HONOR dry_run, INCLUDING THE STRING true', [
  /if \(action === 'update_ad_copy'\)[\s\S]*isDryRun\(body\.dry_run\)[\s\S]*graphPost/.test(manage),
  /if \(action === 'update_ad_cta'\)[\s\S]*isDryRun\(body\.dry_run\)[\s\S]*graphPost/.test(manage),
  /async function updateAdCopy[\s\S]*?const dry = isDryRun\(body\.dry_run\)/.test(doorFull),
  /async function updateAdCta[\s\S]*?const dry = isDryRun\(body\.dry_run\)/.test(doorFull),
  /dry_run === true/.test(manage.slice(manage.indexOf("if (action === 'update_ad_copy')"), manage.indexOf("if (action === 'copy_published_ad')"))),
  /dry_run === true/.test(doorFull.slice(doorFull.indexOf('async function updateAdCopy'), doorFull.indexOf('async function duplicateAd'))),
], [true, true, true, true, false, false])

console.log(failures === 0 ? '\nAll scratch geo checks pass' : `\n${failures} FAILED`)
process.exit(failures === 0 ? 0 : 1)
