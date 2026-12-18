// Self-check for meta-manage's duplicate_adset: the copy of an ad set a Bot
// starts a trial with.
// Run: node scripts/check-meta-adset-copy.mjs
//
// 2026-12-04: "duplicating an existing ad set (same audience, form and
// placements) with a new daily budget, and choosing which existing ads go in
// it ... and still no brand-new campaigns or audiences."
//
// What runs is model.js, so that is what is called here: the real function,
// with Meta and Supabase stood in for. What it sends Meta is kept, in order.
import { readFileSync } from 'node:fs'

let failures = 0
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failures += 1
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`)
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`)
}
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')

const URL_ = 'https://x.supabase.co'
const SERVICE = 'service-key-0123456789abcdef'
const env = { SUPABASE_URL: URL_, SUPABASE_SERVICE_ROLE_KEY: SERVICE, META_ACCESS_TOKEN: 'meta-token' }
const answer = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })

// The client's account is 111. 999 is somebody else's.
const THINGS = {
  s1: { id: 's1', name: 'Homeowners', account_id: '111', campaign_id: 'c0', daily_budget: '5000', destination_type: 'ON_AD', bid_strategy: 'COST_CAP', bid_amount: '150', bid_constraints: { roas_average_floor: 100 }, campaign: { id: 'c0', name: 'WC_Leads', objective: 'OUTCOME_LEADS' }, targeting: { geo_locations: { countries: ['US'], location_types: ['home', 'recent'] }, age_min: 30, age_max: 65, targeting_automation: { advantage_audience: 1, individual_setting: { geo: 1 } }, publisher_platforms: ['facebook', 'instagram'], instagram_positions: ['stream'], flexible_spec: [{ interests: [{ id: '6003139266461', name: 'Homeownership' }] }], bid_strategy: 'COST_CAP', bid_amount: 150, bid_constraints: { roas_average_floor: 100 }, bid_adjustments: { lookalike: 1 } } },
  sFreq: { id: 'sFreq', name: 'Wide', account_id: '111', campaign_id: 'c0', daily_budget: '8000', destination_type: 'ON_AD', campaign: { id: 'c0', name: 'WC_Leads', objective: 'OUTCOME_LEADS' }, targeting: { geo_locations: { countries: ['US'], location_types: ['frequently_in', 'home', 'recent'] }, age_min: 30, targeting_automation: { advantage_audience: 1, individual_setting: { geo: 1 } }, flexible_spec: [{ interests: [{ id: '1', name: 'Home' }] }] } },
  sAge: { id: 'sAge', name: 'Widened', account_id: '111', campaign_id: 'c0', daily_budget: '5000', destination_type: 'ON_AD', campaign: { id: 'c0', name: 'WC_Leads', objective: 'OUTCOME_LEADS' }, targeting: { geo_locations: { countries: ['US'], location_types: ['home', 'recent'] }, age_min: 18, age_max: 65, age_range: [25, 54], targeting_automation: { advantage_audience: 1, individual_setting: { geo: 1 } } } },
  sAgeKeep: { id: 'sAgeKeep', name: 'Real ages', account_id: '111', campaign_id: 'c0', daily_budget: '5000', destination_type: 'ON_AD', campaign: { id: 'c0', objective: 'OUTCOME_LEADS' }, targeting: { geo_locations: { countries: ['US'], location_types: ['home'] }, age_min: 30, age_max: 50, age_range: [25, 45], targeting_automation: { advantage_audience: 1 } } },
  aPaused: { id: 'aPaused', name: 'Resting', account_id: '111', status: 'PAUSED' },
  aLive: { id: 'aLive', name: 'Running', account_id: '111', status: 'ACTIVE' },
  aLeads: { id: 'aLeads', name: 'Has leads', account_id: '111', status: 'PAUSED' },
  'a-locked': { id: 'a-locked', name: 'No activity permission', account_id: '111', status: 'PAUSED' },
  'aPaused/insights': { data: [{ actions: [{ action_type: 'link_click', value: '4' }] }] },
  'aLeads/insights': { data: [{ actions: [{ action_type: 'onsite_conversion.lead_grouped', value: '3' }, { action_type: 'offsite_conversion.fb_pixel_lead', value: '3' }] }] },
  sUS: { id: 'sUS', name: 'Whole country', account_id: '111', campaign_id: 'c0', daily_budget: '5000', destination_type: 'ON_AD', campaign: { id: 'c0', name: 'WC_Leads', objective: 'OUTCOME_LEADS' }, targeting: { geo_locations: { countries: ['US'], regions: [{ key: '3847' }], location_types: ['home', 'recent'] }, age_min: 25, age_max: 54, genders: [1], custom_audiences: [{ id: 'aud1' }], excluded_custom_audiences: [{ id: 'aud2' }], flexible_spec: [{ interests: [{ id: '1', name: 'Home' }] }], targeting_automation: { advantage_audience: 1, individual_setting: { geo: 1 } } } },
  sAud: { id: 'sAud', name: 'Retarget', account_id: '111', campaign_id: 'c0', daily_budget: '5000', destination_type: 'ON_AD', campaign: { id: 'c0', name: 'WC_Leads', objective: 'OUTCOME_LEADS' }, targeting: { geo_locations: { countries: ['US'], location_types: ['home'] }, age_min: 30, custom_audiences: [{ id: '12345', name: 'Site visitors' }], excluded_custom_audiences: [{ id: '67890', name: 'Too small' }] } },
  s2: { id: 's2', name: 'In the campaign budget', account_id: '111', campaign_id: 'c1', destination_type: 'ON_AD', bid_strategy: 'COST_CAP', bid_amount: '200', campaign: { id: 'c1', name: 'WC_CBO', objective: 'OUTCOME_LEADS', daily_budget: '9000', bid_strategy: 'LOWEST_COST_WITHOUT_CAP' }, targeting: { geo_locations: { countries: ['US'], location_types: ['home'] }, age_min: 25, bid_strategy: 'LOWEST_COST_WITH_BID_CAP', bid_amount: 200 } },
  c0: { id: 'c0', name: 'WC_Leads', account_id: '111', objective: 'OUTCOME_LEADS' },
  c1: { id: 'c1', name: 'WC_CBO', account_id: '111', objective: 'OUTCOME_LEADS', daily_budget: '9000', bid_strategy: 'LOWEST_COST_WITHOUT_CAP' },
  cCap: { id: 'cCap', name: 'WC_Cost cap', account_id: '111', objective: 'OUTCOME_LEADS', daily_budget: '9000', bid_strategy: 'COST_CAP' },
  sCap: { id: 'sCap', name: 'In the cost cap', account_id: '111', campaign_id: 'cCap', daily_budget: '4000', destination_type: 'ON_AD', bid_strategy: 'COST_CAP', bid_amount: '150', bid_constraints: { roas_average_floor: 100 }, campaign: { id: 'cCap', daily_budget: '9000', bid_strategy: 'COST_CAP' }, targeting: { geo_locations: { countries: ['US'] }, age_min: 30, bid_strategy: 'COST_CAP', bid_amount: 150, bid_constraints: { roas_average_floor: 100 }, bid_adjustments: { lookalike: 1 } } },
  cBid: { id: 'cBid', name: 'Capped campaign', account_id: '111', bid_strategy: 'COST_CAP', bid_amount: '250', daily_budget: '8000' },
  sBid: { id: 'sBid', name: 'Capped set', account_id: '111', campaign_id: 'c0', bid_strategy: 'LOWEST_COST_WITH_BID_CAP', bid_amount: '180', campaign: { id: 'c0' } },
  sCboBid: { id: 'sCboBid', name: 'Under the campaign', account_id: '111', campaign_id: 'c1', bid_strategy: 'COST_CAP', bid_amount: '100', campaign: { id: 'c1', daily_budget: '9000', bid_strategy: 'LOWEST_COST_WITHOUT_CAP' } },
  emptyCamp: { id: 'emptyCamp', name: 'WC_Empty paused', account_id: '111', status: 'PAUSED' },
  'emptyCamp/ads': { data: [] },
  'emptyCamp/adsets': { data: [{ id: 'quiet', status: 'PAUSED', effective_status: 'PAUSED' }] },
  liveCamp: { id: 'liveCamp', name: 'On', account_id: '111', status: 'ACTIVE' },
  adCamp: { id: 'adCamp', name: 'Has an ad', account_id: '111', status: 'PAUSED' },
  'adCamp/ads': { data: [{ id: 'adp', status: 'PAUSED' }] },
  childCamp: { id: 'childCamp', name: 'Child on', account_id: '111', status: 'PAUSED' },
  'childCamp/ads': { data: [] },
  'childCamp/adsets': { data: [{ id: 'son', status: 'PAUSED', effective_status: 'ACTIVE' }] },
  noEdge: { id: 'noEdge', name: 'Unreadable', account_id: '111', status: 'PAUSED' },
  otherPaused: { id: 'otherPaused', name: 'Theirs', account_id: '999', status: 'PAUSED' },
  cDown: { id: 'cDown', name: 'WC_Down', account_id: '111', daily_budget: '6000' },
  cHigh: { id: 'cHigh', name: 'WC_High', account_id: '111', daily_budget: '9000' },
  cMid: { id: 'cMid', name: 'WC_Mid', account_id: '111', daily_budget: '7500' },
  emptySet: { id: 'emptySet', name: 'WC_Empty set', account_id: '111', status: 'PAUSED', daily_budget: '1000' },
  'emptySet/ads': { data: [] },
  cNew: { id: 'cNew', name: 'WC_Empty', account_id: '111', objective: 'OUTCOME_LEADS' },
  c9: { id: 'c9', name: 'Theirs', account_id: '999', objective: 'OUTCOME_LEADS' },
  cFund: { id: 'cFund', name: 'WC_Give', account_id: '111', objective: 'OUTCOME_LEADS', daily_budget: '8000' },
  cFin: { id: 'cFin', name: 'WC_Finance', account_id: '111', objective: 'OUTCOME_LEADS', daily_budget: '9000', bid_strategy: 'LOWEST_COST_WITHOUT_CAP', special_ad_categories: ['FINANCIAL_PRODUCTS_SERVICES'], special_ad_category_country: ['US'] },
  sZip: { id: 'sZip', name: 'Zips', account_id: '111', campaign_id: 'c0', daily_budget: '5000', destination_type: 'ON_AD', campaign: { id: 'c0', objective: 'OUTCOME_LEADS' }, targeting: { geo_locations: { zips: [{ key: 'US:06051' }], location_types: ['home'] }, age_min: 35, age_max: 54, genders: [2] } },
  sFin: { id: 'sFin', name: 'Finance set', account_id: '111', campaign_id: 'cFin', targeting: { geo_locations: { zips: [{ key: 'US:06051' }], location_types: ['home'] }, excluded_geo_locations: { cities: [{ key: '2421836' }] }, age_min: 35, age_max: 54, genders: [1], targeting_automation: { advantage_audience: 1 } }, campaign: { id: 'cFin', special_ad_categories: ['FINANCIAL_PRODUCTS_SERVICES'], special_ad_category_country: ['US'] } },
  cSales: { id: 'cSales', name: 'WC_Sales', account_id: '111', objective: 'OUTCOME_SALES' },
  cLow: { id: 'cLow', name: 'WC_Low', account_id: '111', daily_budget: '1000' },
  madeHold: { id: 'madeHold', name: 'WC_New', account_id: '111', daily_budget: '2000' },
  sSales: { id: 'sSales', name: 'Buyers', account_id: '111', campaign_id: 'cSales', daily_budget: '6000', campaign: { id: 'cSales', objective: 'OUTCOME_SALES' }, targeting: { geo_locations: { countries: ['US'], location_types: ['home'] }, age_min: 25 } },
  p1: { id: 'p1', access_token: 'page-token' },
  '111111111111111': { id: '111111111111111', status: 'ACTIVE', page: { id: 'p1' } },
  '999999999999999': { id: '999999999999999', status: 'ACTIVE', page: { id: 'p9' } },
  s3: { id: 's3', name: 'Runs to a date', account_id: '111', campaign_id: 'c0', lifetime_budget: '90000', destination_type: 'ON_AD', campaign: { id: 'c0', name: 'WC_Leads' } },
  s9: { id: 's9', name: 'Somebody else’s', account_id: '999', campaign_id: 'c9', daily_budget: '5000', destination_type: 'ON_AD', campaign: { id: 'c9', name: 'Theirs' } },
  a1: { id: 'a1', name: 'WC_Video | hog', account_id: '111', adset_id: 's1', creative: { id: 'cr1' }, adset: { id: 's1', destination_type: 'ON_AD' } },
  a2: { id: 'a2', name: 'Static | starved', account_id: '111', adset_id: 's1', creative: { id: 'cr2' }, adset: { id: 's1', destination_type: 'ON_AD' } },
  a3: { id: 'a3', name: 'WC_From the other ad set', account_id: '111', adset_id: 's4', creative: { id: 'cr3' }, adset: { id: 's4', destination_type: 'ON_AD' } },
  a4: { id: 'a4', name: 'WC_Goes to the website', account_id: '111', adset_id: 's5', creative: { id: 'cr4' }, adset: { id: 's5', destination_type: 'WEBSITE' } },
  a9: { id: 'a9', name: 'Somebody else’s ad', account_id: '999', adset_id: 's9', creative: { id: 'cr9' }, adset: { id: 's9', destination_type: 'ON_AD' } },
}

const sent = []
let refuse = new Set()
let audienceMode = ''
const AUDIENCE_ROWS = [
  { id: '12345', name: 'Site visitors', subtype: 'WEBSITE', approximate_count_lower_bound: 1500, approximate_count_upper_bound: 2000, delivery_status: { code: 200, description: 'Ready' }, operation_status: { code: 200, description: 'Normal' }, retention_days: 30, time_created: '1700000000', rule: { inclusions: { operator: 'or', rules: [] } } },
  { id: '67890', name: 'Too small', subtype: 'ENGAGEMENT', approximate_count_lower_bound: 20, approximate_count_upper_bound: 40, retention_days: 30 },
  { id: '55555', name: 'Still filling', subtype: 'WEBSITE', approximate_count_lower_bound: 400, approximate_count_upper_bound: 2000 },
]
let handler
globalThis.Deno = { env: { get: (name) => env[name] }, serve: (h) => (handler = h) }
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url))
  if (u.origin === URL_ && u.pathname.startsWith('/rest/v1/clients')) return answer([{ id: 'c1', name: 'Northside Heating & Air', meta_ad_account_id: '111', meta_page_id: 'p1', meta_pixel_id: null }])
  if (u.origin !== 'https://graph.facebook.com') return answer({}, 404)
  const path = u.pathname.replace(/^\/v[0-9.]+\//, '')
  if ((init.method || 'GET') === 'GET') {
    sent.push({ get: path, fields: u.searchParams.get('fields'), type: u.searchParams.get('type'), location_types: u.searchParams.get('location_types'), q: u.searchParams.get('q'), country_code: u.searchParams.get('country_code') })
    if (path === 'search') {
      return answer({
        data: [
          { key: '2420605', name: 'Meridian', type: 'city', region: 'Mississippi', country_code: 'US' },
          { key: '2440397', name: 'Meridian', type: 'city', region: 'Idaho', country_code: 'CA' },
          { key: 'US:39301', name: '39301', type: 'zip', region: 'Mississippi', country_code: 'US', primary_city: 'Meridian' },
        ],
      })
    }
    if (path === 'act_111/adsets') return answer({ data: [{ id: 's1', campaign_id: 'c0', daily_budget: '5000' }, { id: 's2', campaign_id: 'c0', daily_budget: '3000' }] })
    if (path === 'act_111/campaigns') return answer({ data: [{ id: 'c1', name: 'WC_Leads', status: 'PAUSED', special_ad_categories: ['FINANCIAL_PRODUCTS_SERVICES'], special_ad_category_country: ['US'] }] })
    if (path === 'act_111/ads') return answer({ data: [] })
    if (path === 'act_111/customaudiences') {
      if (audienceMode === 'rule_fails') {
        if (String(u.searchParams.get('fields') || '').includes('rule')) {
          return answer({ error: { message: "Please reduce the amount of data you're asking for, then retry your request", code: 1 } }, 400)
        }
        return answer({ data: AUDIENCE_ROWS.map(({ rule, ...row }) => row) })
      }
      if (audienceMode === 'pages') {
        const after = u.searchParams.get('after')
        if (!after) return answer({ data: [AUDIENCE_ROWS[0]], paging: { cursors: { after: 'cursor2' }, next: 'https://graph.facebook.com/v21.0/act_111/customaudiences?access_token=SECRET' } })
        return answer({ data: [AUDIENCE_ROWS[1]] })
      }
      return answer({ data: AUDIENCE_ROWS })
    }
    if (path === 'act_111/instagram_accounts') return answer({ data: [{ id: '777888999', username: 'northside' }] })
    if (path === 'act_111/activities') {
      if (u.searchParams.get('oid') === 'a-locked') return answer({ error: { message: 'permission', code: 10 } }, 400)
      const oid = u.searchParams.get('oid')
      return answer({ data: [
        { event_type: 'update_ad_run_status', event_time: '2026-12-01T00:00:00+0000', actor_name: 'Ada', object_id: oid },
        { event_type: 'update_ad_run_status', event_time: '2026-12-02T00:00:00+0000', actor_name: 'Other', object_id: 'someone-else' },
      ] })
    }
    return THINGS[path] ? answer(THINGS[path]) : answer({ error: { message: 'Unsupported get request.', code: 100 } }, 400)
  }
  const form = Object.fromEntries(new URLSearchParams(String(init.body)))
  const token = form.access_token
  delete form.access_token
  sent.push({ post: path, form, token })
  if (form.targeting && refuse.has('advantage')) {
    return answer({ error: { message: 'This ad set has to keep Advantage+ audience on.', error_user_title: 'Advantage+ audience', code: 100, error_subcode: 1870194 } }, 400)
  }
  const key = path.endsWith('/copies') ? 'copy' : path === 'act_111/adsets' ? 'create_adset' : path === 'act_111/campaigns' ? 'create_campaign' : path === 'act_111/ads' ? `ad:${JSON.parse(form.creative).creative_id}` : form.status && Object.keys(form).length === 1 ? 'turn_on' : 'daily_min_spend_target' in form ? 'share' : 'budget'
  if (refuse.has(key)) return answer({ error: { message: `Meta refused (${key})`, code: 100 } }, 400)
  if (key === 'copy') return answer({ copied_adset_id: 'new1', ad_object_ids: [] })
  if (path === 'act_111/customaudiences' || path === 'act_11111/customaudiences') return answer({ id: '12345999', name: form.name })
  if (key === 'create_adset') return answer({ id: 'new-set' })
  if (key === 'create_campaign') return answer({ id: 'new-camp' })
  if (key.startsWith('ad:')) return answer({ id: `new-${key.slice(3)}` })
  return answer({ success: true })
}
await import('../supabase/functions/meta-manage/model.js')
const call = async (body, { key = SERVICE, no = [] } = {}) => {
  sent.length = 0
  refuse = new Set(no)
  const res = await handler(new Request(`${URL_}/functions/v1/meta-manage`, { method: 'POST', headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), 'content-type': 'application/json' }, body: JSON.stringify({ action: 'duplicate_adset', client_id: 'c1', ...body }) }))
  return { status: res.status, body: await res.json().catch(() => null), posts: sent.filter((s) => s.post).map((s) => ({ ...s })), gets: sent.filter((s) => s.get).map((s) => s.get) }
}
const want = { adset_id: 's1', ad_ids: ['a2', 'a3'], daily_budget_cents: 2500 }

{
  const none = await call(want, { key: '' })
  check('NOBODY BUT THE CRM OR THE TEAM: with no key it says nothing and Meta is never asked', [none.status, none.body.reason, none.gets.length + none.posts.length], [401, 'no_key', 0])
}
{
  const r = await call(want)
  check('A COPY, MADE BY META ITSELF, PAUSED: then its name and budget, then the chosen ads by the creative they already have', [r.status, r.posts.map((p) => [p.post, p.form])], [200, [
    ['s1/copies', { deep_copy: 'false', status_option: 'PAUSED', rename_options: '{"rename_strategy":"NO_RENAME"}' }],
    ['new1', { name: 'WC_Homeowners - Trial', daily_budget: '2500' }],
    ['act_111/ads', { name: 'WC_Static | starved', adset_id: 'new1', creative: '{"creative_id":"cr2"}', status: 'ACTIVE' }],
    ['act_111/ads', { name: 'WC_From the other ad set', adset_id: 'new1', creative: '{"creative_id":"cr3"}', status: 'ACTIVE' }],
  ]])
  check('it answers with what it made, and the ad set is left paused unless asked', [r.body.ok, r.body.adset_id, r.body.name, r.body.status, r.body.budget_on, r.body.campaign_id, r.body.ads, r.body.failed_ads, [...new Set(r.posts.map((p) => p.token))]], [true, 'new1', 'WC_Homeowners - Trial', 'PAUSED', 'adset', 'c0', [{ ad_id: 'new-cr2', from_ad_id: 'a2', name: 'WC_Static | starved' }, { ad_id: 'new-cr3', from_ad_id: 'a3', name: 'WC_From the other ad set' }], [], ['meta-token']])
  check('NO CAMPAIGN AND NO AUDIENCE IS MADE: nothing is posted to the account\'s campaigns or ad sets, and no targeting is ever sent', [r.posts.some((p) => /\/(campaigns|adsets)$/.test(p.post)), r.posts.some((p) => 'targeting' in p.form || 'campaign_id' in p.form || 'promoted_object' in p.form)], [false, false])
}
{
  const on = await call({ ...want, ad_ids: ['a2'], name: 'Trial of the rest', status: 'ACTIVE' })
  check('ASKED TO, IT IS SWITCHED ON LAST: only once the budget is set and an ad is in', [on.body.status, on.posts.map((p) => p.post), on.posts.at(-1).form, on.posts[1].form.name], ['ACTIVE', ['s1/copies', 'new1', 'act_111/ads', 'new1'], { status: 'ACTIVE' }, 'WC_Trial of the rest'])
  const cbo = await call({ adset_id: 's2', ad_ids: ['a2'], daily_budget_cents: 3000 })
  check('WHERE THE CAMPAIGN HOLDS THE BUDGET the copy gets no budget of its own: a cap out of the campaign\'s, and the same held for it, asked for apart', [cbo.status, cbo.body.budget_on, cbo.body.campaign_daily_budget_cents, cbo.posts[1].form, cbo.posts[2].form, cbo.body.share_held, cbo.posts.some((p) => 'daily_budget' in p.form)], [200, 'campaign', 9000, { name: 'WC_In the campaign budget - Trial', daily_spend_cap: '3000' }, { daily_min_spend_target: '3000' }, true, false])
  const noShare = await call({ adset_id: 's2', ad_ids: ['a2'], daily_budget_cents: 3000, status: 'ACTIVE' }, { no: ['share'] })
  check('a no to the share does not cost the cap: it is still made, with its ads, and switched on as asked', [noShare.status, noShare.body.share_held, noShare.body.share_error, noShare.body.ads.length, noShare.body.status], [200, false, 'hold a share of the campaign’s budget: Meta refused (share)', 1, 'ACTIVE'])
}
{
  const theirs = await call({ ...want, adset_id: 's9' })
  const theirAd = await call({ ...want, ad_ids: ['a2', 'a9'] })
  check('ONLY THIS CLIENT\'S OWN ACCOUNT: somebody else\'s ad set, or somebody else\'s ad, is refused before anything is made', [theirs.status, theirs.body.error, theirs.posts.length, theirAd.status, theirAd.body.error, theirAd.posts.length], [400, "That ad set does not belong to Northside Heating & Air's ad account.", 0, 400, "The ad a9 does not belong to Northside Heating & Air's ad account.", 0])
  const elsewhere = await call({ ...want, ad_ids: ['a4'] })
  const dated = await call({ ...want, adset_id: 's3' })
  const many = await call({ ...want, ad_ids: ['1', '2', '3', '4', '5', '6', '7'] })
  const noAds = await call({ ...want, ad_ids: [] })
  const tiny = await call({ ...want, daily_budget_cents: 50 })
  check('what cannot work is refused before anything is made: an ad that sends people somewhere else, an ad set on a lifetime budget, too many ads, none, a budget under a dollar', [[elsewhere.status, elsewhere.body.error, elsewhere.posts.length], [dated.status, dated.body.error, dated.posts.length], [many.status, many.body.error], [noAds.status, noAds.body.error], [tiny.status, tiny.posts.length]], [[400, 'The ad "WC_Goes to the website" sends people somewhere else than this ad set does (a form against a website), so it cannot go in a copy of it.', 0], [400, 'That ad set runs on a lifetime budget. A copy with a daily budget cannot be made from it here.', 0], [400, 'A new ad set can start with 6 ads at most.'], [400, 'ad_ids is required: the ads to put in the new ad set.'], [500, 0]])
  const dry = await call({ ...want, validate_only: true })
  check('asked only to check, it reads, checks and makes nothing', [dry.status, dry.body.validate_only, dry.body.name, dry.body.ads.map((a) => a.from_ad_id), dry.posts.length, dry.gets], [200, true, 'WC_Homeowners - Trial', ['a2', 'a3'], 0, ['s1', 'a2', 'a3']])
}
{
  const noBudget = await call({ ...want, status: 'ACTIVE' }, { no: ['budget'] })
  check('IF THE BUDGET WILL NOT SET, IT STOPS: no ads go in, it is never switched on, and the paused copy left behind is named', [noBudget.status, noBudget.body.left_behind, /A paused copy was left in the account without its budget set\.$/.test(noBudget.body.error), noBudget.posts.map((p) => p.post)], [502, { adset_id: 'new1', status: 'PAUSED' }, true, ['s1/copies', 'new1']])
  const noCopy = await call(want, { no: ['copy'] })
  check('if Meta will not copy it, nothing else is tried', [noCopy.status, noCopy.body.error, noCopy.posts.length], [502, 'copy ad set: Meta refused (copy)', 1])
  const oneAd = await call({ ...want, status: 'ACTIVE' }, { no: ['ad:cr3'] })
  check('an ad Meta refuses is named and the rest go in', [oneAd.status, oneAd.body.ads.map((a) => a.from_ad_id), oneAd.body.failed_ads, oneAd.body.status], [200, ['a2'], [{ from_ad_id: 'a3', name: 'WC_From the other ad set', error: 'copy ad: Meta refused (ad:cr3)' }], 'ACTIVE'])
  const noAd = await call({ ...want, status: 'ACTIVE' }, { no: ['ad:cr2', 'ad:cr3'] })
  check('with no ad in it, it is never switched on, and the empty paused copy is named', [noAd.status, noAd.body.left_behind, noAd.posts.some((p) => p.form.status === 'ACTIVE' && p.post === 'new1')], [502, { adset_id: 'new1', status: 'PAUSED' }, false])
  const stuck = await call({ ...want, status: 'ACTIVE' }, { no: ['turn_on'] })
  check('made but not switched on is said as it is: paused, with Meta\'s reason', [stuck.status, stuck.body.ok, stuck.body.status, stuck.body.turn_on_error], [200, true, 'PAUSED', 'turn on the new ad set: Meta refused (turn_on)'])
}
{
  const src = read('supabase/functions/meta-manage/index.ts')
  const at = src.indexOf("if (action === 'duplicate_adset')")
  const part = src.slice(at, src.indexOf("return json({ error: `Unknown action", at))
  check('in the source: whose ad set it is gets checked before the copy, the copy is always made paused, and the switch-on comes after the ads', [part.indexOf('!== account') > 0 && part.indexOf('!== account') < part.indexOf('/copies`'), /status_option: 'PAUSED'/.test(part), /status_option: (status|'ACTIVE')/.test(part), part.indexOf('`${account}/ads`') < part.indexOf("{ status: 'ACTIVE' }, token, 'turn on the new ad set'"), read('supabase/functions/meta-manage/model.js').includes('duplicate_adset')], [true, true, false, true, true])
}

const callCopy = async (body, no = []) => {
  sent.length = 0
  refuse = new Set(no)
  const res = await handler(new Request(`${URL_}/functions/v1/meta-manage`, { method: 'POST', headers: { authorization: `Bearer ${SERVICE}`, 'content-type': 'application/json' }, body: JSON.stringify({ action: 'create_adset_copy', client_id: 'c1', ...body }) }))
  return { status: res.status, body: await res.json().catch(() => null), posts: sent.filter((s) => s.post).map((s) => ({ ...s })), gets: sent.filter((s) => s.get).map((s) => ({ ...s })) }
}
{
  const base = { campaign_id: 'c0', copy_targeting_from_ad_set_id: 's1', name: 'Winter leads', lead_form_id: '111111111111111', fund_from_ad_set_id: 's1', daily_budget_cents: 1000 }
  const missing = await callCopy({ ...base, fund_from_ad_set_id: undefined, daily_budget_cents: 1000 })
  const raised = await callCopy({ ...base, daily_budget_cents: 5000 })
  const matched = await callCopy(base)
  const created = matched.posts.find((p) => p.post === 'act_111/adsets')
  const targeting = JSON.parse(created.form.targeting)
  const otherCampaign = await callCopy({ ...base, fund_from_ad_set_id: 's2' })
  const cbo = await callCopy({ campaign_id: 'c1', copy_targeting_from_ad_set_id: 's2', name: 'Share', lead_form_id: '111111111111111', daily_budget_cents: 1000 })
  const cboFund = await callCopy({ campaign_id: 'c1', copy_targeting_from_ad_set_id: 's2', name: 'Share', lead_form_id: '111111111111111', fund_from_ad_set_id: 's1' })
  const cboNone = await callCopy({ campaign_id: 'c1', copy_targeting_from_ad_set_id: 's2', name: 'Share', lead_form_id: '111111111111111' })
  const other = await callCopy({ ...base, fund_from_ad_set_id: 's9' })
  const wrongForm = await callCopy({ ...base, lead_form_id: '999999999999999' })
  const active = await callCopy({ ...base, status: 'ACTIVE' })
  const rolled = await callCopy(base, ['create_adset'])
  check('WITHOUT A SOURCE, OR FOR MORE THAN IT CAN GIVE, NOTHING IS POSTED', [missing.status, /fund_from_ad_set_id is required/.test(missing.body.error), missing.posts.length, raised.status, /more than this ad set can give/.test(raised.body.error), raised.posts.length, otherCampaign.status, /in campaign_id/.test(otherCampaign.body.error), otherCampaign.posts.length], [400, true, 0, 400, true, 0, 400, true, 0])
  check('THE SOURCE IS LOWERED BY EXACTLY THE NEW BUDGET, location_types is kept, and no campaign budget is sent', [matched.status, matched.body.status, matched.body.adset_id, matched.body.funded_from, matched.posts.map((p) => [p.post, p.form.daily_budget, p.form.status]), created.form.daily_budget, targeting.geo_locations.location_types, targeting.geo_locations.countries, targeting.age_min, matched.body.age_min_clamped, JSON.parse(created.form.promoted_object).page_id, created.form.campaign_id, Number(matched.posts[0].form.daily_budget) + Number(created.form.daily_budget)], [200, 'PAUSED', 'new-set', { id: 's1', name: 'Homeowners', before_cents: 5000, after_cents: 4000 }, [['s1', '4000', undefined], ['act_111/adsets', '1000', 'PAUSED']], '1000', ['home', 'recent'], ['US'], 25, { from: 30, to: 25 }, 'p1', 'c0', 5000])
  check('IF THE NEW AD SET IS NOT CREATED THE SOURCE BUDGET IS PUT BACK', [rolled.status, /was not created/.test(rolled.body.error) === false, rolled.posts.map((p) => [p.post, p.form.daily_budget]), rolled.body.budget_still_lowered], [502, true, [['s1', '4000'], ['act_111/adsets', '1000'], ['s1', '5000']], undefined])
  check('A CAMPAIGN THAT HOLDS THE BUDGET TAKES NO AD SET BUDGET, and another account or another Page’s form is refused', [cbo.status, cbo.posts.length, cboFund.status, cboFund.posts.length, cboNone.status, cboNone.posts[0].form.daily_budget, other.status, other.posts.length, wrongForm.status, wrongForm.posts.length, active.status, active.posts.length], [400, 0, 400, 0, 200, undefined, 400, 0, 400, 0, 400, 0])

  const places = { cities: [{ key: '2420605', radius: 20, distance_unit: 'mile' }], zips: [{ key: 'US:39301' }] }
  const geo = { ...places, location_types: ['home'] }
  const excluded = { zips: [{ key: 'US:39201' }] }
  const located = await callCopy({ ...base, replace_geo: true, geo_locations: places, excluded_geo_locations: excluded })
  const placed = JSON.parse(located.posts.find((p) => p.post === 'act_111/adsets').form.targeting)
  const exact = await callCopy({ ...base, replace_geo: true, geo_locations: { cities: [{ key: '2420605', radius: 0 }] } })
  const exactTargeting = JSON.parse(exact.posts.find((p) => p.post === 'act_111/adsets').form.targeting)
  const short = await callCopy({ ...base, replace_geo: true, geo_locations: { cities: [{ key: '2420605', radius: 5, distance_unit: 'mile' }] } })
  const wide = await callCopy({ ...base, replace_geo: true, geo_locations: { cities: [{ key: '2420605', radius: 51 }] } })
  const zipRadius = await callCopy({ ...base, replace_geo: true, geo_locations: { zips: [{ key: 'US:39301', radius: 10 }] } })
  check('A NEW PLACE LIST REPLACES ONLY THE PLACES, and the budget move is unchanged', [located.status, placed.geo_locations, placed.excluded_geo_locations, placed.geo_locations.location_types, placed.age_min, placed.age_max, located.posts.map((p) => [p.post, p.form.daily_budget]), Number(located.posts[0].form.daily_budget) + Number(located.posts[1].form.daily_budget)], [200, geo, excluded, ['home'], 25, 65, [['s1', '4000'], ['act_111/adsets', '1000']], 5000])
  check('A RADIUS OF 0 IS THE CITY ITSELF, and a radius out of range or a radius on a ZIP is refused before anything is posted', [exact.status, exactTargeting.cities || exactTargeting.geo_locations.cities, exactTargeting.excluded_geo_locations, exactTargeting.age_min, short.status, short.posts.length, /10 to 50/.test(short.body.error), wide.status, wide.posts.length, zipRadius.status, /ZIP has no radius/.test(zipRadius.body.error), zipRadius.posts.length], [200, [{ key: '2420605' }], undefined, 25, 400, 0, true, 400, 0, 400, true, 0])
}

{
  sent.length = 0
  const res = await handler(new Request(`${URL_}/functions/v1/meta-manage`, { method: 'POST', headers: { authorization: `Bearer ${SERVICE}`, 'content-type': 'application/json' }, body: JSON.stringify({ action: 'search_geolocation', client_id: 'c1', location_type: 'city', q: 'Meridian' }) }))
  const body = await res.json()
  const get = sent.find((s) => s.get === 'search')
  const zipRes = await handler(new Request(`${URL_}/functions/v1/meta-manage`, { method: 'POST', headers: { authorization: `Bearer ${SERVICE}`, 'content-type': 'application/json' }, body: JSON.stringify({ action: 'search_geolocation', client_id: 'c1', location_type: 'zip', q: '39301' }) }))
  const zipBody = await zipRes.json()
  const zipGet = sent.filter((s) => s.get === 'search').at(-1)
  const one = await handler(new Request(`${URL_}/functions/v1/meta-manage`, { method: 'POST', headers: { authorization: `Bearer ${SERVICE}`, 'content-type': 'application/json' }, body: JSON.stringify({ action: 'adset_targeting', client_id: 'c1', ad_set_id: 's1' }) }))
  const oneBody = await one.json()
  const otherSet = await handler(new Request(`${URL_}/functions/v1/meta-manage`, { method: 'POST', headers: { authorization: `Bearer ${SERVICE}`, 'content-type': 'application/json' }, body: JSON.stringify({ action: 'adset_targeting', client_id: 'c1', ad_set_id: 's9' }) }))
  const otherBody = await otherSet.json()
  check('PLACE SEARCH ASKS META FOR A US CITY OR A US ZIP AND DROPS ANYTHING ELSE', [res.status, get.type, get.location_types, get.q, get.country_code, body.locations, zipRes.status, zipGet.location_types, zipBody.locations], [200, 'adgeolocation', '["city"]', 'Meridian', 'US', [{ key: '2420605', name: 'Meridian', type: 'city', region: 'Mississippi', country_code: 'US', primary_city: '' }], 200, '["zip"]', [{ key: 'US:39301', name: '39301', type: 'zip', region: 'Mississippi', country_code: 'US', primary_city: 'Meridian' }]])
  check('ONE AD SET’S PLACES ARE READ ONLY WHEN IT IS IN THIS CLIENT’S ACCOUNT', [one.status, oneBody.geo_locations.location_types, oneBody.geo_locations.countries, oneBody.age_min, oneBody.age_max, oneBody.genders, oneBody.targeting_automation, oneBody.publisher_platforms, oneBody.instagram_positions, oneBody.messenger_positions, oneBody.flexible_spec, otherSet.status, /does not belong/.test(otherBody.error)], [200, ['home', 'recent'], ['US'], 30, 65, [], { advantage_audience: 1 }, ['facebook', 'instagram'], ['stream'], [], [{ interests: [{ id: '6003139266461', name: 'Homeownership' }] }], 400, true])
}

{
  const callFund = async (body, no = []) => {
    sent.length = 0
    refuse = new Set(no)
    const res = await handler(new Request(`${URL_}/functions/v1/meta-manage`, { method: 'POST', headers: { authorization: `Bearer ${SERVICE}`, 'content-type': 'application/json' }, body: JSON.stringify({ action: 'create_funded_campaign', client_id: 'c1', ...body }) }))
    return { status: res.status, body: await res.json().catch(() => null), posts: sent.filter((s) => s.post).map((s) => ({ ...s })) }
  }
  const made = await callFund({ name: 'Website leads', objective: 'OUTCOME_LEADS', budget_mode: 'cbo', daily_budget_cents: 2000, fund_from: { level: 'campaign', id: 'cFund' }, pixel_id: '55555' })
  const created = made.posts.find((p) => p.post === 'act_111/campaigns')
  const rolled = await callFund({ name: 'Website leads', objective: 'OUTCOME_LEADS', budget_mode: 'cbo', daily_budget_cents: 2000, fund_from: { level: 'campaign', id: 'cFund' }, pixel_id: '55555' }, ['create_campaign'])
  const tooMuch = await callFund({ name: 'Website leads', objective: 'OUTCOME_LEADS', budget_mode: 'cbo', daily_budget_cents: 7600, fund_from: { level: 'campaign', id: 'cFund' }, pixel_id: '55555' })
  const noDaily = await callFund({ name: 'Website leads', objective: 'OUTCOME_LEADS', budget_mode: 'cbo', daily_budget_cents: 1000, fund_from: { level: 'campaign', id: 'cSales' }, pixel_id: '55555' })
  const abo = await callFund({ name: 'Budgets later', objective: 'OUTCOME_SALES', budget_mode: 'abo', pixel_id: '55555' })
  const active = await callFund({ name: 'Website leads', objective: 'OUTCOME_LEADS', budget_mode: 'abo', pixel_id: '55555', status: 'ACTIVE' })
  const housed = await callFund({ name: 'Website leads', objective: 'OUTCOME_LEADS', budget_mode: 'abo', pixel_id: '55555', special_ad_categories: ['HOUSING'] })
  check('A FUNDED CAMPAIGN IS PAUSED, AND THE SOURCE IS LOWERED BY EXACTLY THE NEW BUDGET', [made.status, made.body.campaign_id, made.body.status, made.body.funded_from, made.posts.map((p) => [p.post, p.form.daily_budget, p.form.status, p.form.objective]), created.form.special_ad_categories, created.form.special_ad_category_country, created.form.is_adset_budget_sharing_enabled, Number(made.posts[0].form.daily_budget) + Number(created.form.daily_budget)], [200, 'new-camp', 'PAUSED', { level: 'campaign', id: 'cFund', name: 'WC_Give', before_cents: 8000, after_cents: 6000 }, [['cFund', '6000', undefined, undefined], ['act_111/campaigns', '2000', 'PAUSED', 'OUTCOME_LEADS']], '[]', undefined, undefined, 8000])
  check('IF THE CAMPAIGN IS NOT CREATED THE SOURCE BUDGET IS PUT BACK', [rolled.status, rolled.posts.map((p) => [p.post, p.form.daily_budget]), rolled.body.budget_still_lowered], [502, [['cFund', '6000'], ['act_111/campaigns', '2000'], ['cFund', '8000']], undefined])
  check('A SOURCE THAT CANNOT KEEP $5, OR HAS NO DAILY BUDGET, IS NOT POSTED', [tooMuch.status, tooMuch.posts.length, /keep \$5/.test(tooMuch.body.error), noDaily.status, noDaily.posts.length, /no daily budget/.test(noDaily.body.error)], [400, 0, true, 400, 0, true])
  check('AN ABO CAMPAIGN SETS NO BUDGET, AND ACTIVE IS REFUSED', [abo.status, abo.posts.length, abo.posts[0].form.daily_budget, abo.posts[0].form.is_adset_budget_sharing_enabled, abo.posts[0].form.status, abo.body.objective, active.status, active.posts.length], [200, 1, undefined, 'false', 'PAUSED', 'OUTCOME_SALES', 400, 0])
  const housedPost = housed.posts[0].form
  const finance = await callFund({ name: 'Express financing', objective: 'OUTCOME_LEADS', budget_mode: 'abo', pixel_id: '55555', special_ad_categories: ['FINANCIAL_PRODUCTS_SERVICES'] })
  const financePost = finance.posts[0].form
  const credit = await callFund({ name: 'Old credit', objective: 'OUTCOME_LEADS', budget_mode: 'abo', pixel_id: '55555', special_ad_categories: ['credit'], special_ad_category_country: ['us'] })
  const badCat = await callFund({ name: 'Nope', objective: 'OUTCOME_LEADS', budget_mode: 'abo', pixel_id: '55555', special_ad_categories: ['MORTGAGE'] })
  const noneCat = await callFund({ name: 'None', objective: 'OUTCOME_LEADS', budget_mode: 'abo', pixel_id: '55555', special_ad_categories: ['NONE'], special_ad_category_country: ['US'] })
  check('A SPECIAL AD CATEGORY IS PASSED THROUGH, THE CAMPAIGN STAYS PAUSED, A MISSING COUNTRY BECOMES US, AND AN UNKNOWN VALUE IS REFUSED', [housed.status, housedPost.status, housedPost.special_ad_categories, housedPost.special_ad_category_country, finance.status, financePost.status, financePost.special_ad_categories, financePost.special_ad_category_country, finance.body.status, credit.posts[0].form.special_ad_categories, credit.posts[0].form.special_ad_category_country, badCat.status, badCat.posts.length, /MORTGAGE/.test(badCat.body.error) && /FINANCIAL_PRODUCTS_SERVICES/.test(badCat.body.error), noneCat.status, noneCat.posts.length, /NONE does not take/.test(noneCat.body.error)], [200, 'PAUSED', '["HOUSING"]', '["US"]', 200, 'PAUSED', '["FINANCIAL_PRODUCTS_SERVICES"]', '["US"]', 'PAUSED', '["CREDIT"]', '["US"]', 400, 0, true, 400, 0, true])
  const finSet = await callCopy({ campaign_id: 'cFin', copy_targeting_from_ad_set_id: 'sUS', name: 'New Britain', lead_form_id: '111111111111111', replace_geo: true, geo_locations: { cities: [{ key: '2423488', radius: 15, distance_unit: 'mile' }] } })
  const finAd = finSet.posts.find((p) => p.post === 'act_111/adsets')
  const finTargeting = JSON.parse(finAd.form.targeting)
  const finZip = await callCopy({ campaign_id: 'cFin', copy_targeting_from_ad_set_id: 'sZip', name: 'Copied zips', lead_form_id: '111111111111111' })
  const finBadGeo = await callCopy({ campaign_id: 'cFin', copy_targeting_from_ad_set_id: 'sUS', name: 'With a zip', lead_form_id: '111111111111111', replace_geo: true, geo_locations: { cities: [{ key: '2423488', radius: 15, distance_unit: 'mile' }], zips: [{ key: 'US:06051' }] } })
  const finShort = await callCopy({ campaign_id: 'cFin', copy_targeting_from_ad_set_id: 'sUS', name: 'Ten miles', lead_form_id: '111111111111111', replace_geo: true, geo_locations: { cities: [{ key: '2423488', radius: 10, distance_unit: 'mile' }] } })
  check('A FINANCIAL CAMPAIGN ACCEPTS A 15 MILE CITY AND DOES NOT COPY ZIPS, EXCLUSIONS, AGE, OR GENDER', [finSet.status, finAd.form.status, finTargeting.geo_locations, finTargeting.excluded_geo_locations, finTargeting.genders, finTargeting.age_min, finTargeting.age_max, finZip.status, finZip.posts.length, /ZIP codes/.test(finZip.body.error), finBadGeo.status, finBadGeo.posts.length, finShort.status, finShort.posts.length, /15 mile/.test(finShort.body.error)], [200, 'PAUSED', { cities: [{ key: '2423488', radius: 15, distance_unit: 'mile' }], location_types: ['home'] }, undefined, undefined, 18, 65, 400, 0, true, 400, 0, 400, 0, true])
  const freshCamp = await callFund({ name: 'Horizon leads', objective: 'OUTCOME_LEADS', budget_mode: 'cbo', new_budget: true, daily_budget_cents: 2000 })
  const freshPost = freshCamp.posts.find((p) => p.post === 'act_111/campaigns')
  const freshHigh = await callFund({ name: 'Horizon leads', objective: 'OUTCOME_LEADS', budget_mode: 'cbo', new_budget: true, daily_budget_cents: 5100 })
  const freshMix = await callFund({ name: 'Horizon leads', objective: 'OUTCOME_LEADS', budget_mode: 'cbo', new_budget: true, daily_budget_cents: 2000, fund_from: { level: 'campaign', id: 'cFund' } })
  const freshSales = await callFund({ name: 'Horizon leads', objective: 'OUTCOME_SALES', budget_mode: 'cbo', new_budget: true, daily_budget_cents: 2000 })
  check('A NEW BUDGET CAMPAIGN IS PAUSED LEADS SPEND, AND IT DOES NOT LOWER A SOURCE', [freshCamp.status, freshCamp.body.destination, freshCamp.body.new_budget, freshCamp.body.daily_budget_cents, freshPost.form.status, freshPost.form.objective, freshPost.form.bid_strategy, freshPost.form.daily_budget, freshCamp.posts.length, freshHigh.status, freshHigh.posts.length, /\$50/.test(freshHigh.body.error), freshMix.status, freshMix.posts.length, freshSales.status, freshSales.posts.length], [200, 'instant_form', true, 2000, 'PAUSED', 'OUTCOME_LEADS', 'LOWEST_COST_WITHOUT_CAP', '2000', 1, 400, 0, true, 400, 0, 400, 0])

  const web = { destination: 'website', campaign_id: 'c0', copy_targeting_from_ad_set_id: 's1', name: 'Landing', link: 'https://example.com/offer', promoted_pixel_id: '55555', custom_event_type: 'LEAD', fund_from: { level: 'ad_set', id: 's1' }, daily_budget_cents: 1000 }
  const site = await callCopy(web)
  const siteAd = site.posts.find((p) => p.post === 'act_111/adsets')
  const promoted = JSON.parse(siteAd.form.promoted_object)
  const siteTargeting = JSON.parse(siteAd.form.targeting)
  const rolledSet = await callCopy(web, ['create_adset'])
  const purchase = await callCopy({ ...web, custom_event_type: 'PURCHASE' })
  const bought = await callCopy({ ...web, campaign_id: 'cSales', copy_targeting_from_ad_set_id: 'sSales', custom_event_type: 'PURCHASE', fund_from: { level: 'ad_set', id: 'sSales' } })
  const http = await callCopy({ ...web, link: 'http://example.com/offer' })
  const floor = await callCopy({ ...web, daily_budget_cents: 4600 })
  const onCampaign = await callCopy({ destination: 'website', campaign_id: 'c1', copy_targeting_from_ad_set_id: 's2', name: 'On the campaign', link: 'https://example.com/offer', promoted_pixel_id: '55555' })
  check('A WEBSITE AD SET OPTIMISES OFFSITE, AND THE SOURCE KEEPS AT LEAST $5', [site.status, site.body.destination, site.body.funded_from.after_cents, siteAd.form.optimization_goal, siteAd.form.destination_type, siteAd.form.status, promoted, siteTargeting.geo_locations.location_types, site.posts.map((p) => [p.post, p.form.daily_budget])], [200, 'website', 4000, 'OFFSITE_CONVERSIONS', 'WEBSITE', 'PAUSED', { pixel_id: '55555', custom_event_type: 'LEAD' }, ['home', 'recent'], [['s1', '4000'], ['act_111/adsets', '1000']]])
  check('IF THE WEBSITE AD SET IS NOT CREATED THE SOURCE IS PUT BACK, AND PURCHASE NEEDS A SALES CAMPAIGN', [rolledSet.status, rolledSet.posts.map((p) => [p.post, p.form.daily_budget]), purchase.status, purchase.posts.length, bought.status, JSON.parse(bought.posts.find((p) => p.post === 'act_111/adsets').form.promoted_object).custom_event_type, http.status, http.posts.length, floor.status, floor.posts.length, onCampaign.status, onCampaign.posts.length, onCampaign.posts[0].form.daily_budget], [502, [['s1', '4000'], ['act_111/adsets', '1000'], ['s1', '5000']], 400, 0, 200, 'PURCHASE', 400, 0, 400, 0, 200, 1, undefined])

  const undo = async (body) => {
    sent.length = 0
    refuse = new Set()
    const res = await handler(new Request(`${URL_}/functions/v1/meta-manage`, { method: 'POST', headers: { authorization: `Bearer ${SERVICE}`, 'content-type': 'application/json' }, body: JSON.stringify({ action: 'undo_funded_spend', client_id: 'c1', ...body }) }))
    return { status: res.status, body: await res.json().catch(() => null), posts: sent.filter((s) => s.post).map((s) => ({ ...s })) }
  }
  const back = await undo({ made_level: 'campaign', made_id: 'madeHold', source_level: 'campaign', source_id: 'cFund', source_daily_budget_cents: 8000 })
  const raised = await undo({ made_level: 'campaign', made_id: 'madeHold', source_level: 'campaign', source_id: 'cLow', source_daily_budget_cents: 5000 })
  check('PUTTING THE BUDGET BACK CANNOT RAISE THE TOTAL', [back.status, back.posts.map((p) => [p.post, p.form.status, p.form.daily_budget]), raised.status, /raise the total/.test(raised.body.error), raised.posts.length], [200, [['madeHold', 'PAUSED', undefined]], 400, true, 0])

  const across = await callCopy({ destination: 'website', campaign_id: 'cNew', copy_targeting_from_ad_set_id: 's1', name: 'From the other campaign', link: 'https://example.com/offer', promoted_pixel_id: '55555', fund_from: { level: 'ad_set', id: 's1' }, daily_budget_cents: 1000 })
  const acrossAd = across.posts.find((p) => p.post === 'act_111/adsets')
  const fromCbo = await callCopy({ destination: 'website', campaign_id: 'cNew', copy_targeting_from_ad_set_id: 's2', name: 'From the campaign budget', link: 'https://example.com/offer', promoted_pixel_id: '55555', fund_from: { level: 'ad_set', id: 's1' }, daily_budget_cents: 1000 })
  const theirCamp = await callCopy({ destination: 'website', campaign_id: 'c9', copy_targeting_from_ad_set_id: 's1', name: 'Not theirs', link: 'https://example.com/offer', promoted_pixel_id: '55555', fund_from: { level: 'ad_set', id: 's1' }, daily_budget_cents: 1000 })
  const leadOther = await callCopy({ ...{ campaign_id: 'c0', copy_targeting_from_ad_set_id: 's2', name: 'Winter leads', lead_form_id: '111111111111111', fund_from_ad_set_id: 's1', daily_budget_cents: 1000 } })
  const leadOtherAd = leadOther.posts.find((p) => p.post === 'act_111/adsets')
  check('A WEBSITE AD SET CAN COPY TARGETING FROM ANOTHER CAMPAIGN IN THIS ACCOUNT, and a lead form can too', [across.status, across.body.copy_of, acrossAd.form.campaign_id, across.posts.map((p) => p.post), fromCbo.status, fromCbo.posts.find((p) => p.post === 'act_111/adsets').form.daily_budget, theirCamp.status, /does not belong/.test(theirCamp.body.error), theirCamp.posts.length, leadOther.status, leadOther.body.copy_of, leadOtherAd.form.campaign_id], [200, 's1', 'cNew', ['s1', 'act_111/adsets'], 200, '1000', 400, true, 0, 200, 's2', 'c0'])

  const aboForm = abo.posts[0].form
  const leadAgain = await callCopy({ campaign_id: 'c0', copy_targeting_from_ad_set_id: 's1', name: 'Winter leads', lead_form_id: '111111111111111', fund_from_ad_set_id: 's1', daily_budget_cents: 1000 })
  const leadForm = leadAgain.posts.find((p) => p.post === 'act_111/adsets').form
  const leadTargeting = JSON.parse(leadForm.targeting)
  const webBid = siteAd.form
  const webTargeting = JSON.parse(webBid.targeting)
  const cboBid = onCampaign.posts[0].form
  const cboLeadCall = await callCopy({ campaign_id: 'c1', copy_targeting_from_ad_set_id: 's2', name: 'Share', lead_form_id: '111111111111111' })
  const cboLead = cboLeadCall.posts[0].form
  const cappedWeb = await callCopy({ destination: 'website', campaign_id: 'cCap', copy_targeting_from_ad_set_id: 's1', name: 'Blocked', link: 'https://example.com/offer', promoted_pixel_id: '55555' })
  const cappedLead = await callCopy({ campaign_id: 'cCap', copy_targeting_from_ad_set_id: 'sCap', name: 'Blocked form', lead_form_id: '111111111111111', daily_budget_cents: 1000, fund_from_ad_set_id: 'sCap' })
  const bidKeys = (form, targeting) => ['bid_amount', 'bid_constraints', 'bid_adjustments'].every((key) => !(key in form) && !(key in targeting))
  check('A CBO CAMPAIGN IS LOWEST COST WITHOUT A CAP, AND AN ABO CAMPAIGN SETS NO BID STRATEGY', [created.form.bid_strategy, 'bid_strategy' in aboForm, aboForm.bid_amount], ['LOWEST_COST_WITHOUT_CAP', false, undefined])
  check('AN AD SET DOES NOT COPY BID FIELDS: ABO SETS LOWEST COST, CBO SENDS NONE, AND A CAP CAMPAIGN IS REFUSED BEFORE ANY POST', [webBid.bid_strategy, bidKeys(webBid, webTargeting), 'bid_strategy' in webTargeting, leadForm.bid_strategy, bidKeys(leadForm, leadTargeting), 'bid_strategy' in cboBid, 'bid_amount' in cboBid, 'bid_strategy' in cboLead, 'bid_amount' in cboLead, cappedWeb.status, cappedWeb.posts.length, /COST_CAP/.test(cappedWeb.body.error) && /Nothing was created/.test(cappedWeb.body.error), cappedLead.status, cappedLead.posts.length, /COST_CAP/.test(cappedLead.body.error)], ['LOWEST_COST_WITHOUT_CAP', true, false, 'LOWEST_COST_WITHOUT_CAP', true, false, false, false, false, 400, 0, true, 400, 0, true])
  const freshSet = await callCopy({ campaign_id: 'cNew', copy_targeting_from_ad_set_id: 's1', name: 'Horizon form', lead_form_id: '111111111111111', new_budget: true, daily_budget_cents: 2000 })
  const freshSetAd = freshSet.posts.find((p) => p.post === 'act_111/adsets')
  const freshSetTargeting = JSON.parse(freshSetAd.form.targeting)
  const freshSetHigh = await callCopy({ campaign_id: 'cNew', copy_targeting_from_ad_set_id: 's1', name: 'Too much', form_id: '111111111111111', new_budget: true, daily_budget_cents: 5100 })
  const freshOnCbo = await callCopy({ campaign_id: 'c1', copy_targeting_from_ad_set_id: 's2', name: 'On the campaign budget', lead_form_id: '111111111111111', new_budget: true, daily_budget_cents: 2000 })
  check('A NEW BUDGET LEAD AD SET COPIES ADVANTAGE AUDIENCE FROM ANOTHER CAMPAIGN AND LOWERS NOTHING', [freshSet.status, freshSet.body.new_budget, freshSet.body.funded_from, freshSetAd.form.campaign_id, freshSetAd.form.daily_budget, freshSetAd.form.optimization_goal, freshSetAd.form.destination_type, freshSetTargeting.targeting_automation.advantage_audience, freshSet.posts.map((p) => p.post), freshSetHigh.status, freshSetHigh.posts.length, freshOnCbo.status, freshOnCbo.posts.length, /holds the budget/.test(freshOnCbo.body.error)], [200, true, undefined, 'cNew', '2000', 'LEAD_GENERATION', 'ON_AD', 1, ['act_111/adsets'], 400, 0, 400, 0, true])

  const parentFields = onCampaign.gets.filter((g) => g.get === 'c1').map((g) => g.fields)
  const leadCampaign = (cboLeadCall.gets.find((g) => g.get === 's2')?.fields.match(/campaign\{([^}]*)\}/) || ['', ''])[1]
  check('A PARENT CAMPAIGN READ ASKS FOR THE BID STRATEGY AND NOT BID AMOUNT', [parentFields.some((fields) => fields.split(',').includes('bid_amount')), parentFields.some((fields) => fields.split(',').includes('bid_strategy')), leadCampaign.split(',').includes('bid_amount'), leadCampaign.split(',').includes('bid_strategy')], [false, true, false, true])
}

{
  const callManage = async (action, body, no = []) => {
    sent.length = 0
    refuse = new Set(no)
    const res = await handler(new Request(`${URL_}/functions/v1/meta-manage`, { method: 'POST', headers: { authorization: `Bearer ${SERVICE}`, 'content-type': 'application/json' }, body: JSON.stringify({ action, client_id: 'c1', ...body }) }))
    return { status: res.status, body: await res.json().catch(() => null), posts: sent.filter((s) => s.post).map((s) => ({ ...s })), gets: sent.filter((s) => s.get).map((s) => ({ ...s })) }
  }
  const cleared = await callManage('set_bid_strategy', { level: 'campaign', object_id: 'cBid', bid_strategy: 'LOWEST_COST_WITHOUT_CAP' })
  const onSet = await callManage('set_bid_strategy', { level: 'adset', object_id: 'sBid', bid_strategy: 'LOWEST_COST_WITHOUT_CAP' })
  const under = await callManage('set_bid_strategy', { level: 'adset', object_id: 'sCboBid', bid_strategy: 'LOWEST_COST_WITHOUT_CAP' })
  const theirs = await callManage('set_bid_strategy', { level: 'adset', object_id: 's9', bid_strategy: 'LOWEST_COST_WITHOUT_CAP' })
  const other = await callManage('set_bid_strategy', { level: 'campaign', object_id: 'cBid', bid_strategy: 'COST_CAP' })
  const withAmount = await callManage('set_bid_strategy', { level: 'campaign', object_id: 'cBid', bid_strategy: 'COST_CAP', bid_amount_cents: 250 })
  const minRoas = await callManage('set_bid_strategy', { level: 'adset', object_id: 'sBid', bid_strategy: 'LOWEST_COST_WITH_MIN_ROAS' })
  const minBack = await callManage('set_bid_strategy', { level: 'adset', object_id: 'sBid', bid_strategy: 'LOWEST_COST_WITH_MIN_ROAS', bid_constraints: { roas_average_floor: 100 } })
  check('LOWEST COST WITHOUT A CAP SENDS NO BID AMOUNT, AND A CAP IS PUT BACK ONLY WITH THE LOGGED AMOUNT', [cleared.status, cleared.posts[0].form, cleared.body.before.bid_strategy, onSet.posts[0].form, under.status, under.posts.length, /holds the budget/.test(under.body.error), theirs.status, theirs.posts.length, other.status, other.posts.length, withAmount.status, withAmount.posts[0].form, minRoas.status, minRoas.posts.length, minBack.posts[0].form.bid_strategy, JSON.parse(minBack.posts[0].form.bid_constraints)], [200, { bid_strategy: 'LOWEST_COST_WITHOUT_CAP' }, 'COST_CAP', { bid_strategy: 'LOWEST_COST_WITHOUT_CAP' }, 400, 0, true, 400, 0, 400, 0, 200, { bid_strategy: 'COST_CAP', bid_amount: '250' }, 400, 0, 'LOWEST_COST_WITH_MIN_ROAS', { roas_average_floor: 100 }])
  const campaignLists = (src) => {
    const nested = [...src.matchAll(/campaign\{([^}]*)\}/g)].map((m) => m[1])
    const branch = [...src.matchAll(/level === ['"]campaign['"]\s*\?\s*['"]([^'"]+)['"]/g)].map((m) => m[1])
    return [...nested, ...branch].filter((list) => list.split(',').includes('bid_amount'))
  }
  const setFields = onSet.gets[0].fields
  check('A CAMPAIGN READ DOES NOT ASK FOR BID AMOUNT', [cleared.gets.map((g) => g.fields), campaignLists(read('supabase/functions/meta-manage/index.ts')), campaignLists(read('supabase/functions/meta-manage/model.js')), setFields.includes('bid_strategy') && setFields.includes('bid_amount') && setFields.includes('bid_constraints') && !/campaign\{[^}]*\bbid_amount\b/.test(setFields)], [['id,name,account_id,bid_strategy,daily_budget,lifetime_budget'], [], [], true])

  const restored = await callManage('return_funding', { made_level: 'campaign', made_id: 'emptyCamp', source_level: 'campaign', source_id: 'cDown', restore_cents: 2000, original_daily_budget_cents: 8000 })
  const cappedAt = await callManage('return_funding', { made_level: 'campaign', made_id: 'emptyCamp', source_level: 'campaign', source_id: 'cMid', restore_cents: 2000, original_daily_budget_cents: 8000 })
  const already = await callManage('return_funding', { made_level: 'campaign', made_id: 'emptyCamp', source_level: 'campaign', source_id: 'cFund', restore_cents: 2000, original_daily_budget_cents: 8000 })
  const higher = await callManage('return_funding', { made_level: 'campaign', made_id: 'emptyCamp', source_level: 'campaign', source_id: 'cHigh', restore_cents: 2000, original_daily_budget_cents: 8000 })
  const notPaused = await callManage('return_funding', { made_level: 'campaign', made_id: 'liveCamp', source_level: 'campaign', source_id: 'cDown', restore_cents: 2000, original_daily_budget_cents: 8000 })
  const hasAds = await callManage('return_funding', { made_level: 'campaign', made_id: 'adCamp', source_level: 'campaign', source_id: 'cDown', restore_cents: 2000, original_daily_budget_cents: 8000 })
  const childOn = await callManage('return_funding', { made_level: 'campaign', made_id: 'childCamp', source_level: 'campaign', source_id: 'cDown', restore_cents: 2000, original_daily_budget_cents: 8000 })
  const unreadable = await callManage('return_funding', { made_level: 'campaign', made_id: 'noEdge', source_level: 'campaign', source_id: 'cDown', restore_cents: 2000, original_daily_budget_cents: 8000 })
  const notTheirs = await callManage('return_funding', { made_level: 'campaign', made_id: 'otherPaused', source_level: 'campaign', source_id: 'cDown', restore_cents: 2000, original_daily_budget_cents: 8000 })
  const setBack = await callManage('return_funding', { made_level: 'adset', made_id: 'emptySet', source_level: 'adset', source_id: 's1', restore_cents: 1000, original_daily_budget_cents: 6000 })
  const stuck = await callManage('return_funding', { made_level: 'campaign', made_id: 'emptyCamp', source_level: 'campaign', source_id: 'cDown', restore_cents: 2000, original_daily_budget_cents: 8000 }, ['turn_on'])
  check('RETURN FUNDING PUTS BACK THE LOGGED AMOUNT, NEVER ABOVE THE ORIGINAL, THEN DELETES THE EMPTY PAUSED OBJECT', [restored.status, restored.posts.map((p) => [p.post, p.form.daily_budget, p.form.status]), restored.body.source_before_cents, restored.body.source_after_cents, cappedAt.posts[0].form.daily_budget, already.posts.map((p) => [p.post, p.form.status, p.form.daily_budget]), higher.posts.length, higher.posts[0].form, setBack.posts.map((p) => [p.post, p.form.daily_budget, p.form.status])], [200, [['cDown', '8000', undefined], ['emptyCamp', undefined, 'DELETED']], 6000, 8000, '8000', [['emptyCamp', 'DELETED', undefined]], 1, { status: 'DELETED' }, [['s1', '6000', undefined], ['emptySet', undefined, 'DELETED']]])
  check('RETURN FUNDING REFUSES A LIVE OBJECT, ADS, AN ACTIVE CHILD, ANOTHER ACCOUNT, OR AN UNREADABLE LIST, AND A FAILED DELETE KEEPS THE RESTORED BUDGET', [notPaused.status, notPaused.posts.length, /not paused/.test(notPaused.body.error), hasAds.status, hasAds.posts.length, /has ads/.test(hasAds.body.error), childOn.status, childOn.posts.length, /ad set that is on/.test(childOn.body.error), unreadable.status, unreadable.posts.length, notTheirs.status, notTheirs.posts.length, stuck.status, stuck.posts.map((p) => [p.post, p.form.daily_budget, p.form.status]), stuck.body.budget_restored, stuck.body.source_after_cents], [400, 0, true, 400, 0, true, 400, 0, true, 502, 0, 400, 0, 502, [['cDown', '8000', undefined], ['emptyCamp', undefined, 'DELETED']], true, 8000])
  const overview = await callManage('overview', {})
  const campaignGet = overview.gets.find((g) => g.get === 'act_111/campaigns')
  check('THE ACCOUNT OVERVIEW ASKS META FOR EACH CAMPAIGN\'S SPECIAL AD CATEGORY', [overview.status, campaignGet.fields.includes('special_ad_categories'), campaignGet.fields.includes('special_ad_category_country'), overview.body.campaigns[0].special_ad_categories, overview.body.campaigns[0].special_ad_category_country], [200, true, true, ['FINANCIAL_PRODUCTS_SERVICES'], ['US']])
}

{
  const callTarget = async (body, no = []) => {
    sent.length = 0
    refuse = new Set(no)
    const res = await handler(new Request(`${URL_}/functions/v1/meta-manage`, { method: 'POST', headers: { authorization: `Bearer ${SERVICE}`, 'content-type': 'application/json' }, body: JSON.stringify({ client_id: 'c1', ...body }) }))
    return { status: res.status, body: await res.json().catch(() => null), posts: sent.filter((s) => s.post).map((s) => ({ ...s })), gets: sent.filter((s) => s.get).map((s) => s.get) }
  }
  const kept = await callCopy({ campaign_id: 'c0', copy_targeting_from_ad_set_id: 'sFreq', name: 'Wide copy', lead_form_id: '111111111111111', fund_from_ad_set_id: 'sFreq', daily_budget_cents: 1000 })
  const keptTargeting = JSON.parse(kept.posts.find((p) => p.post === 'act_111/adsets').form.targeting)
  const narrowed = await callCopy({ campaign_id: 'c0', copy_targeting_from_ad_set_id: 's1', name: 'Live there', lead_form_id: '111111111111111', fund_from_ad_set_id: 's1', daily_budget_cents: 1000, location_types: ['recent'], targeting_automation: { advantage_audience: 0 } })
  const narrowTargeting = JSON.parse(narrowed.posts.find((p) => p.post === 'act_111/adsets').form.targeting)
  const bad = await callCopy({ campaign_id: 'c0', copy_targeting_from_ad_set_id: 's1', name: 'Visitors', lead_form_id: '111111111111111', fund_from_ad_set_id: 's1', daily_budget_cents: 1000, location_types: ['travel_in'] })
  check('A COPY KEEPS location_types AND ADVANTAGE AUDIENCE UNLESS THEY ARE SET', [kept.status, keptTargeting.geo_locations.location_types, keptTargeting.targeting_automation, keptTargeting.age_min, kept.body.age_min_clamped, narrowTargeting.geo_locations.location_types, narrowTargeting.targeting_automation, narrowTargeting.age_min, narrowed.body.age_min_clamped, narrowTargeting.flexible_spec, bad.status, bad.posts.length, /travel_in/.test(bad.body.error)], [200, ['frequently_in', 'home', 'recent'], { advantage_audience: 1, individual_setting: { geo: 1 } }, 25, { from: 30, to: 25 }, ['recent'], { advantage_audience: 0, individual_setting: { geo: 0 } }, 30, undefined, [{ interests: [{ id: '6003139266461', name: 'Homeownership' }] }], 400, 0, true])

  const updated = await callTarget({ action: 'update_ad_set_targeting', ad_set_id: 's1', location_types: ['home'], targeting_automation: { advantage_audience: 0 }, placements: { publisher_platforms: ['facebook'], facebook_positions: ['feed'] } })
  const written = JSON.parse(updated.posts[0].form.targeting)
  const onlyAdvantage = await callTarget({ action: 'update_ad_set_targeting', ad_set_id: 's1', targeting_automation: { advantage_audience: 0 } })
  const advantageOnly = JSON.parse(onlyAdvantage.posts[0].form.targeting)
  const refused = await callTarget({ action: 'update_ad_set_targeting', ad_set_id: 's1', targeting_automation: { advantage_audience: 0 } }, ['advantage'])
  const stranger = await callTarget({ action: 'update_ad_set_targeting', ad_set_id: 's9', location_types: ['home'] })
  const none = await callTarget({ action: 'update_ad_set_targeting', ad_set_id: 's1' })
  const stored = { geo_locations: { countries: ['US'], location_types: ['frequently_in', 'home', 'recent'] }, age_min: 30, targeting_automation: { advantage_audience: 1 } }
  const restored = await callTarget({ action: 'restore_ad_set_targeting', ad_set_id: 's1', targeting: stored })
  const emptyRestore = await callTarget({ action: 'restore_ad_set_targeting', ad_set_id: 's1', targeting: {} })
  check('AN UPDATE WRITES THE TARGETING BACK WITH ONLY THOSE FIELDS CHANGED', [updated.status, written.geo_locations, written.age_min, written.age_max, written.targeting_automation, written.publisher_platforms, written.facebook_positions, written.instagram_positions, written.flexible_spec, 'daily_budget' in updated.posts[0].form, advantageOnly.geo_locations.location_types, advantageOnly.targeting_automation, advantageOnly.instagram_positions], [200, { countries: ['US'], location_types: ['home'] }, 30, 65, { advantage_audience: 0, individual_setting: { geo: 0 } }, ['facebook'], ['feed'], ['stream'], [{ interests: [{ id: '6003139266461', name: 'Homeownership' }] }], false, ['home', 'recent'], { advantage_audience: 0, individual_setting: { geo: 0 } }, ['stream']])
  check('META’S REFUSAL IS RETURNED WITH THE CODE, AND A STRANGER’S AD SET IS NOT WRITTEN', [refused.status, /Advantage\+ audience/.test(refused.body.error), refused.body.detail.subcode, refused.body.before_targeting.age_min, refused.posts.length, stranger.status, stranger.posts.length, none.status, none.posts.length, none.gets.length], [502, true, 1870194, 30, 1, 400, 0, 400, 0, 0])
  check('PUTTING THE TARGETING BACK WRITES THE STORED OBJECT AND DOES NOT CHANGE THE BUDGET', [restored.status, JSON.parse(restored.posts[0].form.targeting), 'daily_budget' in restored.posts[0].form, restored.posts[0].form.status, emptyRestore.status, emptyRestore.posts.length], [200, stored, false, undefined, 400, 0])
  const moved = await callTarget({ action: 'update_ad_set_targeting', ad_set_id: 'sUS', replace_geo: true, geo_locations: { cities: [{ key: '2524318', radius: 25, distance_unit: 'mile' }, { key: '2403962', radius: 25, distance_unit: 'mile' }] }, targeting_automation: { advantage_audience: 0 } })
  const placed = JSON.parse(moved.posts[0].form.targeting)
  check('A PLACE LIST REPLACES THE COUNTRY, AND CITIES DO NOT KEEP COUNTRIES', [moved.status, placed.geo_locations, 'countries' in placed.geo_locations, 'regions' in placed.geo_locations, placed.age_min, placed.age_max, placed.genders, placed.custom_audiences, placed.excluded_custom_audiences, placed.flexible_spec, placed.targeting_automation, 'daily_budget' in moved.posts[0].form], [200, { cities: [{ key: '2524318', radius: 25, distance_unit: 'mile' }, { key: '2403962', radius: 25, distance_unit: 'mile' }], location_types: ['home'] }, false, false, 25, 54, [1], [{ id: 'aud1' }], [{ id: 'aud2' }], [{ interests: [{ id: '1', name: 'Home' }] }], { advantage_audience: 0, individual_setting: { geo: 0 } }, false])
  const finTune = await callTarget({ action: 'update_ad_set_targeting', ad_set_id: 'sFin', replace_geo: true, geo_locations: { cities: [{ key: '2423488', radius: 15, distance_unit: 'mile' }] } })
  const finWritten = JSON.parse(finTune.posts[0].form.targeting)
  const finTuneZip = await callTarget({ action: 'update_ad_set_targeting', ad_set_id: 'sFin', replace_geo: true, geo_locations: { zips: [{ key: 'US:06051' }] } })
  check('UPDATING A FINANCIAL AD SET ACCEPTS A 15 MILE CITY AND DOES NOT SEND ZIPS, EXCLUSIONS, AGE, OR GENDER', [finTune.status, finWritten.geo_locations, finWritten.excluded_geo_locations, finWritten.genders, finWritten.age_min, finWritten.age_max, finTuneZip.status, finTuneZip.posts.length, /ZIP codes/.test(finTuneZip.body.error)], [200, { cities: [{ key: '2423488', radius: 15, distance_unit: 'mile' }], location_types: ['home'] }, undefined, undefined, 18, 65, 400, 0, true])

  const aliased = await callTarget({ action: 'update_ad_set_targeting', ad_set_id: 's1', advantage_audience: 0 })
  const aliasWritten = JSON.parse(aliased.posts[0].form.targeting)
  const clash = await callTarget({ action: 'update_ad_set_targeting', ad_set_id: 's1', advantage_audience: 1, targeting_automation: { advantage_audience: 0 } })
  const stray = await callTarget({ action: 'update_ad_set_targeting', ad_set_id: 's1', advantage_audience: 0, age_min: 21 })
  check('A TOP-LEVEL advantage_audience IS APPLIED, AND A CLASH OR age_min IS NOT WRITTEN', [aliased.status, aliasWritten.targeting_automation.advantage_audience, aliasWritten.targeting_automation.individual_setting.geo, clash.status, /disagree/.test(clash.body.error), clash.posts.length, stray.status, /age_min/.test(stray.body.error), stray.posts.length], [200, 0, 0, 400, true, 0, 400, true, 0])

  const boolOff = await callCopy({ campaign_id: 'c0', copy_targeting_from_ad_set_id: 's1', name: 'Hard age', lead_form_id: '111111111111111', fund_from_ad_set_id: 's1', daily_budget_cents: 1000, advantage_audience: false })
  const boolOffTargeting = JSON.parse(boolOff.posts.find((p) => p.post === 'act_111/adsets').form.targeting)
  const boolOn = await callCopy({ campaign_id: 'c0', copy_targeting_from_ad_set_id: 's1', name: 'Still broad', lead_form_id: '111111111111111', fund_from_ad_set_id: 's1', daily_budget_cents: 1000, advantage_audience: true })
  const boolOnTargeting = JSON.parse(boolOn.posts.find((p) => p.post === 'act_111/adsets').form.targeting)
  const boolUpdate = await callTarget({ action: 'update_ad_set_targeting', ad_set_id: 's1', advantage_audience: false })
  const boolUpdateTargeting = JSON.parse(boolUpdate.posts[0].form.targeting)
  const leftOn = await callTarget({ action: 'update_ad_set_targeting', ad_set_id: 's1', location_types: ['recent'] })
  const leftOnTargeting = JSON.parse(leftOn.posts[0].form.targeting)
  check('advantage_audience false KEEPS age_min ABOVE 25, AND ADVANTAGE ON CLAMPS IT TO 25', [
    boolOff.status, boolOffTargeting.targeting_automation.advantage_audience, boolOffTargeting.age_min, boolOff.body.age_min_clamped,
    boolOn.status, boolOnTargeting.targeting_automation.advantage_audience, boolOnTargeting.age_min, boolOn.body.age_min_clamped,
    boolUpdate.status, boolUpdateTargeting.targeting_automation.advantage_audience, boolUpdateTargeting.age_min, boolUpdate.body.age_min_clamped,
    leftOn.status, leftOnTargeting.targeting_automation.advantage_audience, leftOnTargeting.age_min, leftOn.body.age_min_clamped, /lowered from 30 to 25/.test(leftOn.body.note || ''),
  ], [200, 0, 30, undefined, 200, 1, 25, { from: 30, to: 25 }, 200, 0, 30, undefined, 200, 1, 25, { from: 30, to: 25 }, true])

  const aged = await callTarget({ action: 'update_ad_set_targeting', ad_set_id: 'sAge', targeting_automation: { advantage_audience: 0 } })
  const agedTargeting = JSON.parse(aged.posts[0].form.targeting)
  const keptAges = await callTarget({ action: 'update_ad_set_targeting', ad_set_id: 'sAgeKeep', targeting_automation: { advantage_audience: 0 } })
  const keptAgeTargeting = JSON.parse(keptAges.posts[0].form.targeting)
  const forced = await callTarget({ action: 'update_ad_set_targeting', ad_set_id: 'sFreq', location_types: ['home'], targeting_automation: { advantage_audience: 0 } })
  const forcedTargeting = JSON.parse(forced.posts[0].form.targeting)
  const agedCopy = await callCopy({ campaign_id: 'c0', copy_targeting_from_ad_set_id: 'sAge', name: 'Ages', lead_form_id: '111111111111111', fund_from_ad_set_id: 'sAge', daily_budget_cents: 1000, targeting_automation: { advantage_audience: 0 } })
  const agedCopyTargeting = JSON.parse(agedCopy.posts.find((p) => p.post === 'act_111/adsets').form.targeting)
  check('ADVANTAGE OFF DROPS age_range AND TURNS GEO EXPANSION OFF', [aged.status, 'age_range' in agedTargeting, agedTargeting.age_min, agedTargeting.age_max, agedTargeting.targeting_automation.individual_setting.geo, /1487079/.test(aged.body.note || ''), keptAgeTargeting.age_min, keptAgeTargeting.age_max, 'age_range' in keptAgeTargeting, forcedTargeting.geo_locations.location_types, forcedTargeting.targeting_automation, /frequently_in/.test(forced.body.note || ''), agedCopy.status, agedCopyTargeting.age_min, agedCopyTargeting.age_max, 'age_range' in agedCopyTargeting, /1487079/.test(agedCopy.body.note || '')], [200, false, 25, 54, 0, true, 30, 50, false, ['home'], { advantage_audience: 0, individual_setting: { geo: 0 } }, true, 200, 25, 54, false, true])

  const archived = await callTarget({ action: 'update', level: 'ad', object_id: 'aPaused', status: 'ARCHIVED' })
  const stillOn = await callTarget({ action: 'update', level: 'ad', object_id: 'aLive', status: 'ARCHIVED' })
  const notAnAd = await callTarget({ action: 'update', level: 'adset', object_id: 's1', status: 'ARCHIVED' })
  const leads = await callTarget({ action: 'ad_lifetime_leads', ad_id: 'aLeads' })
  const quiet = await callTarget({ action: 'ad_lifetime_leads', ad_id: 'aPaused' })
  const activity = await callTarget({ action: 'ad_activity', ad_id: 'aPaused' })
  const locked = await callTarget({ action: 'ad_activity', ad_id: 'a-locked' })
  check('AN AD CAN BE ARCHIVED ONLY WHILE IT IS PAUSED, AND THE READS STAY READS', [archived.status, archived.posts.at(-1).form.status, archived.posts.length, stillOn.status, stillOn.posts.length, /paused in Meta/.test(stillOn.body.error), notAnAd.status, /only for an ad/.test(notAnAd.body.error), leads.body.leads, quiet.body.leads, activity.body.activities, locked.body.activities, /cannot read/.test(locked.body.note || '')], [200, 'ARCHIVED', 1, 400, 0, true, 400, true, 3, 0, [{ event_type: 'update_ad_run_status', event_time: '2026-12-01T00:00:00+0000', actor_name: 'Ada' }], [], true])

  const list = await callTarget({ action: 'custom_audiences' })
  audienceMode = 'pages'
  const paged = await callTarget({ action: 'custom_audiences' })
  audienceMode = 'rule_fails'
  const noRule = await callTarget({ action: 'custom_audiences' })
  audienceMode = ''
  const ig = await callTarget({ action: 'instagram_accounts' })
  check('CUSTOM AUDIENCES ARE LISTED WITH THE 1,000 FLAG, PAGES ARE FOLLOWED WITHOUT THE TOKEN URL, AND A RULE REFUSAL RETRIES', [
    list.status,
    list.body.audiences.map((a) => [a.id, a.meets_1000_minimum, a.subtype]),
    list.body.audiences[0].rule.inclusions.operator,
    paged.body.audiences.map((a) => a.id),
    paged.gets.some((g) => String(g).includes('access_token=SECRET')),
    noRule.body.audiences.map((a) => a.rule),
    ig.body.instagram_accounts,
    /page_backed_instagram_accounts/.test(read('supabase/functions/meta-manage/index.ts')),
  ], [200, [['12345', true, 'WEBSITE'], ['67890', false, 'ENGAGEMENT'], ['55555', null, 'WEBSITE']], 'or', ['12345', '67890'], false, [null, null, null], [{ id: '777888999', username: 'northside' }], false])

  const rule = { inclusions: { operator: 'or', rules: [{ event_sources: [{ type: 'page', id: '333444555' }], retention_seconds: 2592000, filter: { operator: 'and', filters: [{ field: 'event', operator: 'eq', value: 'page_engaged' }] } }] } }
  const made = await callTarget({ action: 'create_custom_audience', ad_account_id: '11111', name: 'Site visitors', subtype: 'ENGAGEMENT', rule })
  const posted = JSON.parse(made.posts[0].form.rule)
  check('CREATING AN AUDIENCE OMITS subtype, JSON-STRINGIFIES rule ONCE, AND DOES NOT NEED A CLIENT ROW', [made.status, made.body, made.posts[0].post, 'subtype' in made.posts[0].form, made.posts[0].form.prefill, typeof posted, posted.inclusions.rules[0].filter.filters[0].value, made.gets.includes('clients')], [200, { ok: true, id: '12345999', name: 'Site visitors' }, 'act_11111/customaudiences', false, 'true', 'object', 'page_engaged', false])

  const base = { campaign_id: 'c0', copy_targeting_from_ad_set_id: 'sAud', name: 'Retarget copy', lead_form_id: '111111111111111', fund_from_ad_set_id: 'sAud', daily_budget_cents: 1000 }
  const copied = await callCopy({ ...base, custom_audiences: ['12345'], excluded_custom_audiences: [{ id: '55555' }] })
  const copiedTargeting = JSON.parse(copied.posts.find((p) => p.post === 'act_111/adsets').form.targeting)
  const cleared = await callCopy({ ...base, name: 'Cleared', custom_audiences: [] })
  const clearedTargeting = JSON.parse(cleared.posts.find((p) => p.post === 'act_111/adsets').form.targeting)
  const unknownCopy = await callCopy({ ...base, name: 'Missing', custom_audiences: ['99999'] })
  const audienceClash = await callCopy({ ...base, name: 'Clash', custom_audiences: ['67890'] })
  const bothLists = await callCopy({ ...base, name: 'Both', custom_audiences: ['12345'], excluded_custom_audiences: ['12345'] })
  check('A COPY SETS, CLEARS, AND REFUSES AUDIENCE IDS BEFORE ANY BUDGET MOVES', [
    copied.status, copiedTargeting.custom_audiences, copiedTargeting.excluded_custom_audiences, copiedTargeting.age_min,
    cleared.status, 'custom_audiences' in clearedTargeting, clearedTargeting.excluded_custom_audiences,
    unknownCopy.status, /not on/.test(unknownCopy.body.error), unknownCopy.posts.length,
    audienceClash.status, /both/.test(audienceClash.body.error), audienceClash.posts.length,
    bothLists.status, bothLists.posts.length,
  ], [200, [{ id: '12345' }], [{ id: '55555' }], 30, 200, false, [{ id: '67890', name: 'Too small' }], 400, true, 0, 400, true, 0, 400, 0])

  const set = await callTarget({ action: 'update_ad_set_targeting', ad_set_id: 'sAud', custom_audiences: ['55555'] })
  const setTargeting = JSON.parse(set.posts[0].form.targeting)
  const clear = await callTarget({ action: 'update_ad_set_targeting', ad_set_id: 'sAud', excluded_custom_audiences: [] })
  const clearTargeting = JSON.parse(clear.posts[0].form.targeting)
  const keep = await callTarget({ action: 'update_ad_set_targeting', ad_set_id: 'sAud', location_types: ['home'] })
  const keepTargeting = JSON.parse(keep.posts[0].form.targeting)
  const missing = await callTarget({ action: 'update_ad_set_targeting', ad_set_id: 'sAud', custom_audiences: ['99999'] })
  const overlap = await callTarget({ action: 'update_ad_set_targeting', ad_set_id: 'sAud', custom_audiences: ['67890'] })
  const same = await callTarget({ action: 'update_ad_set_targeting', ad_set_id: 'sAud', custom_audiences: ['12345'], excluded_custom_audiences: ['12345'] })
  const snapshot = { geo_locations: { countries: ['US'] }, custom_audiences: [{ id: '12345', name: 'Site visitors' }], excluded_custom_audiences: [{ id: '67890', name: 'Too small' }] }
  const restoredAud = await callTarget({ action: 'restore_ad_set_targeting', ad_set_id: 'sAud', targeting: snapshot })
  check('AN UPDATE REPLACES, CLEARS OR KEEPS AUDIENCE LISTS, AND RESTORE WRITES THE STORED ONES BACK', [
    set.status, setTargeting.custom_audiences, setTargeting.excluded_custom_audiences,
    'excluded_custom_audiences' in clearTargeting, clearTargeting.custom_audiences,
    keepTargeting.custom_audiences, keepTargeting.excluded_custom_audiences, keep.gets.includes('act_111/customaudiences'),
    missing.status, missing.posts.length, overlap.status, overlap.posts.length, same.status, same.posts.length,
    restoredAud.status, JSON.parse(restoredAud.posts[0].form.targeting),
  ], [200, [{ id: '55555' }], [{ id: '67890', name: 'Too small' }], false, [{ id: '12345', name: 'Site visitors' }], [{ id: '12345', name: 'Site visitors' }], [{ id: '67890', name: 'Too small' }], false, 400, 0, 400, 0, 400, 0, 200, snapshot])
}

console.log(failures ? `\n${failures} FAILED` : '\nAll ad set copy checks pass')
process.exit(failures ? 1 : 0)
