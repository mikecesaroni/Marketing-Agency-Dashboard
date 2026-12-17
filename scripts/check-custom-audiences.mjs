// Self-check for custom audiences: list them, create one, and retarget with them.
// Run: node scripts/check-custom-audiences.mjs
//
// Listing is any open key. Creating spends nothing, so it does not need full
// reins. A dry run writes nothing. A name already on the account is not made
// again. An Instagram audience never uses a Page-backed account.
import { readFileSync } from 'node:fs'
import { audienceActions } from '../supabase/functions/bot-door/audienceActions.js'
import { metaFullActions } from '../supabase/functions/bot-door/metaFullActions.js'
import { meets1000Minimum, shapeCustomAudience } from '../supabase/functions/_shared/customAudiences.js'
import { undoOf } from '../src/lib/bots.js'

let failures = 0
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failures++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`)
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`)
}
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')

const CLIENT_ID = '22222222-3333-4444-8555-666666666666'
const ACT = 'act_1234567890'
const PIXEL = { id: '111222333', name: 'Northside pixel', is_unavailable: false }
const WHY = 'Retarget people who already visited the site.'
const PAGE = '333444555'
const IG = '777888999'
const FORM = '555666777'

const clientOf = (over = {}) => ({
  id: CLIENT_ID,
  name: 'Northside Heating & Air',
  meta_ad_account_id: '1234567890',
  meta_page_id: PAGE,
  meta_pixel_id: null,
  paused_at: null,
  archived: false,
  bot_full_meta: false,
  ...over,
})

const KEY = { can_act: true, act_limits: { audiences: true, max_per_day: 40 } }

function harness({ client, key = KEY, audiences = [], pixels = [PIXEL], pages = [], instagram = [{ id: IG, username: 'northside' }], create = {}, actions = [], fail = {} } = {}) {
  const state = { client, actions: actions.map((a) => ({ ...a })), posts: [], calls: [] }
  const supabase = {
    from(table) {
      const q = { filters: [], row: null }
      const api = {
        select() { return api },
        eq(k, v) { q.filters.push((r) => r[k] === v); return api },
        gte(k, v) { q.filters.push((r) => String(r[k] || '') >= String(v)); return api },
        insert(row) { q.row = row; return api },
        then(done) {
          if (table === 'bot_actions' && q.row) {
            state.actions.push(q.row)
            done({ error: null })
            return
          }
          if (table === 'bot_actions') {
            done({ data: state.actions.filter((r) => q.filters.every((f) => f(r))), error: null })
            return
          }
          done({ data: [], error: null })
        },
      }
      return api
    },
  }
  const ask = async (fn, body) => {
    state.calls.push({ fn, body })
    if (fail[body.action]) return { ok: false, error: fail[body.action] }
    if (body.action === 'custom_audiences') return { ok: true, data: { ad_account_id: ACT, audiences, ...(audiences.truncated ? { truncated: true } : {}) } }
    if (body.action === 'ad_pixels') return { ok: true, data: { pixels } }
    if (body.action === 'page_lead_terms') return { ok: true, data: { promote_pages: pages } }
    if (body.action === 'instagram_accounts') return { ok: true, data: { instagram_accounts: instagram } }
    if (body.action === 'create_custom_audience') {
      if (create.error) return { ok: false, error: create.error }
      return { ok: true, data: { ok: true, id: create.id || '999888777', name: body.name } }
    }
    return { ok: false, error: `unexpected ${body.action}` }
  }
  const post = async (text) => { state.posts.push(text) }
  const run = (body) => audienceActions({ supabase, action: body.action || 'create_custom_audience', body: { client_id: CLIENT_ID, ...body }, bot: 'Ads Bot', key, client: state.client, ask, post, now: new Date() })
  return { state, run }
}

const calls = (state) => state.calls.map((c) => c.body.action)
const logged = (state) => state.actions.map((a) => [a.kind, a.level, a.platform, a.object_id, a.status])

check('1,000 IS MET FROM THE LOWER BOUND, MISSED FROM THE UPPER, AND UNKNOWN WHILE META IS STILL FILLING IT', [
  meets1000Minimum(1000, 1000),
  meets1000Minimum(1500, 2000),
  meets1000Minimum(0, 999),
  meets1000Minimum(500, 1500),
  meets1000Minimum(null, null),
  meets1000Minimum('', ''),
], [true, true, false, null, null, null])

{
  const row = shapeCustomAudience({
    id: '12345',
    name: 'Site visitors',
    subtype: 'WEBSITE',
    approximate_count_lower_bound: '1200',
    approximate_count_upper_bound: '1400',
    delivery_status: { code: 200, description: 'Ready' },
    operation_status: 'Normal',
    retention_days: 30,
    time_created: '1700000000',
    rule: '{"inclusions":{"operator":"or","rules":[]}}',
  })
  check('A LIST ROW KEEPS META’S FIELDS AND THE 1,000 FLAG', [row.meets_1000_minimum, row.subtype, row.retention_days, row.delivery_status, row.operation_status, row.rule.inclusions.operator], [true, 'WEBSITE', 30, { code: 200, description: 'Ready' }, { code: null, description: 'Normal' }, 'or'])
}

{
  const open = harness({ client: clientOf({ paused_at: '2026-12-01T00:00:00Z' }), key: { can_act: false, act_limits: {} }, audiences: [
    { id: '12345', name: 'Site visitors', subtype: 'WEBSITE', approximate_count_lower_bound: 1200, approximate_count_upper_bound: 1400, meets_1000_minimum: true, rule: null },
    { id: '67890', name: 'Too small', subtype: 'ENGAGEMENT', approximate_count_lower_bound: 4, approximate_count_upper_bound: 40, meets_1000_minimum: false },
  ] })
  const listed = await open.run({ action: 'custom_audiences' })
  check('ANY OPEN KEY CAN LIST, INCLUDING A PAUSED CLIENT THAT CANNOT ACT', [listed.status, listed.body.ok, listed.body.ad_account_id, listed.body.audiences.map((a) => [a.id, a.meets_1000_minimum]), calls(open.state), open.state.actions.length], [200, true, ACT, [['12345', true], ['67890', false]], ['custom_audiences'], 0])

  const none = harness({ client: clientOf({ meta_ad_account_id: '' }) })
  const missing = await none.run({ action: 'custom_audiences' })
  check('NO AD ACCOUNT IS REFUSED AND META IS NOT ASKED', [missing.status, /no Meta ad account/.test(missing.body.error), calls(none.state).length], [400, true, 0])
}

{
  const dry = harness({ client: clientOf(), key: { can_act: false, act_limits: {} } })
  const would = await dry.run({ dry_run: true, name: ' Site visitors ', audience_type: 'website' })
  const rule = would.body.rule
  check('WEBSITE DRY RUN: the default is 30 days of PageViews on the one pixel, and nothing is written', [
    would.status, would.body.dry_run, would.body.status, would.body.audience_type, would.body.subtype, would.body.retention_days, would.body.payload, rule.inclusions.rules[0].event_sources, rule.inclusions.rules[0].retention_seconds, rule.inclusions.rules[0].filter.filters[0], calls(dry.state), dry.state.actions.length, dry.state.posts.length,
  ], [200, true, 'would_create', 'website', 'WEBSITE', 30, { name: 'Site visitors', prefill: true, rule }, [{ type: 'pixel', id: '111222333' }], 30 * 86400, { field: 'event', operator: 'eq', value: 'PageView' }, ['ad_pixels', 'custom_audiences'], 0, 0])

  const url = harness({ client: clientOf() })
  const filtered = await url.run({ dry_run: true, name: 'Pricing visitors', audience_type: 'website', retention_days: '14', url_contains: ' /pricing ' })
  check('WEBSITE url_contains FILTERS THE URL AND A NUMERIC STRING IS A WHOLE NUMBER OF DAYS', [filtered.status, filtered.body.retention_days, filtered.body.rule.inclusions.rules[0].filter.filters[0], filtered.body.rule.inclusions.rules[0].retention_seconds], [200, 14, { field: 'url', operator: 'i_contains', value: '/pricing' }, 14 * 86400])
}

{
  const many = harness({ client: clientOf(), pixels: [PIXEL, { id: '444555666', name: 'Other', is_unavailable: false }] })
  const held = await many.run({ dry_run: true, name: 'Site visitors', audience_type: 'website' })
  const picked = harness({ client: clientOf(), pixels: [PIXEL, { id: '444555666', name: 'Other', is_unavailable: false }] })
  const chosen = await picked.run({ dry_run: true, name: 'Site visitors', audience_type: 'website', pixel_id: '444555666' })
  const stranger = harness({ client: clientOf(), pixels: [PIXEL] })
  const no = await stranger.run({ dry_run: true, name: 'Site visitors', audience_type: 'website', pixel_id: '999999999' })
  check('SEVERAL PIXELS NEED pixel_id, AND A PIXEL FROM ANOTHER ACCOUNT IS REFUSED', [held.status, /Pass pixel_id/.test(held.body.error), many.state.actions.length, chosen.body.rule.inclusions.rules[0].event_sources[0].id, no.status, /not an available pixel/.test(no.body.error)], [400, true, 0, '444555666', 400, true])
}

{
  const page = harness({ client: clientOf() })
  const would = await page.run({ dry_run: true, name: 'Page engagers', audience_type: 'fb_page_engagers', retention_days: 60 })
  const other = harness({ client: clientOf(), pages: [{ id: '888999000', name: 'Northside' }] })
  const supplied = await other.run({ dry_run: true, name: 'Page engagers', audience_type: 'fb_page_engagers', page_id: '888999000' })
  const bad = harness({ client: clientOf(), pages: [] })
  const refused = await bad.run({ dry_run: true, name: 'Page engagers', audience_type: 'fb_page_engagers', page_id: '121212121' })
  const bare = harness({ client: clientOf({ meta_page_id: '' }) })
  const none = await bare.run({ dry_run: true, name: 'Page engagers', audience_type: 'fb_page_engagers' })
  check('PAGE ENGAGERS USE THE SAVED PAGE, OR A PAGE THIS ACCOUNT CAN PROMOTE', [
    would.status, would.body.subtype, would.body.rule.inclusions.rules[0].event_sources, would.body.rule.inclusions.rules[0].filter.filters[0].value, would.body.retention_days, calls(page.state).includes('page_lead_terms'),
    supplied.body.rule.inclusions.rules[0].event_sources[0].id, calls(other.state).includes('page_lead_terms'),
    refused.status, /not/.test(refused.body.error), none.status, /no Facebook Page/.test(none.body.error),
  ], [200, 'ENGAGEMENT', [{ type: 'page', id: PAGE }], 'page_engaged', 60, false, '888999000', true, 400, true, 400, true])
}

{
  const one = harness({ client: clientOf() })
  const would = await one.run({ dry_run: true, name: 'Instagram engagers', audience_type: 'ig_engagers' })
  const empty = harness({ client: clientOf(), instagram: [] })
  const none = await empty.run({ dry_run: true, name: 'Instagram engagers', audience_type: 'ig_engagers' })
  const two = harness({ client: clientOf(), instagram: [{ id: IG, username: 'a' }, { id: '121212121', username: 'b' }] })
  const held = await two.run({ dry_run: true, name: 'Instagram engagers', audience_type: 'ig_engagers' })
  const picked = harness({ client: clientOf(), instagram: [{ id: IG, username: 'a' }, { id: '121212121', username: 'b' }] })
  const chosen = await picked.run({ dry_run: true, name: 'Instagram engagers', audience_type: 'ig_engagers', ig_account_id: '121212121' })
  check('INSTAGRAM BUSINESS IS REQUIRED, AND A PAGE-BACKED ACCOUNT IS NOT A FALLBACK', [
    would.status, would.body.rule.inclusions.rules[0].event_sources, would.body.rule.inclusions.rules[0].filter.filters[0].value,
    none.status, none.body.error.includes("Northside Heating & Air's ad account act_1234567890") && /no Instagram Business account linked/.test(none.body.error) && /Page-backed Instagram accounts cannot be used for Instagram engagement audiences/.test(none.body.error), calls(empty.state).some((a) => a === 'page_backed_instagram_accounts'),
    held.status, /ig_account_id/.test(held.body.error), chosen.body.rule.inclusions.rules[0].event_sources[0],
  ], [200, [{ type: 'ig_business', id: IG }], 'ig_business_profile_all', 400, true, false, 400, true, { type: 'ig_business', id: '121212121' }])
}

{
  const openers = harness({ client: clientOf() })
  const opened = await openers.run({ dry_run: true, name: 'Opened, not submitted', audience_type: 'lead_form_openers_no_submit', lead_form_id: FORM, lead_form_ids: [FORM, '666777888'] })
  const rule = opened.body.rule
  const submitters = harness({ client: clientOf() })
  const submitted = await submitters.run({ dry_run: true, name: 'Submitted', audience_type: 'lead_form_submitters', lead_form_ids: ['666777888'], retention_days: 90 })
  const missing = harness({ client: clientOf() })
  const noForm = await missing.run({ dry_run: true, name: 'Submitted', audience_type: 'lead_form_submitters' })
  const far = harness({ client: clientOf() })
  const tooLong = await far.run({ dry_run: true, name: 'Submitted', audience_type: 'lead_form_submitters', lead_form_id: FORM, retention_days: 91 })
  const bare = harness({ client: clientOf({ meta_page_id: '' }) })
  const noPage = await bare.run({ dry_run: true, name: 'Opened, not submitted', audience_type: 'lead_form_openers_no_submit', lead_form_id: FORM })
  check('LEAD FORM OPENERS ARE lead_generation_dropoff WITH owner_id, AND SUBMITTERS INCLUDE owner_id', [
    opened.status, opened.body.audience_type, 'subtype' in opened.body.payload, 'exclusions' in rule, rule.inclusions.rules[0].event_sources, rule.inclusions.rules[0].filter.filters[0].value,
    submitted.body.rule.inclusions.rules[0].event_sources, submitted.body.rule.inclusions.rules[0].filter.filters[0].value, 'exclusions' in submitted.body.rule, submitted.body.retention_days,
    noForm.status, /lead_form_id/.test(noForm.body.error), tooLong.status, /1 to 90/.test(tooLong.body.error), calls(openers.state),
    noPage.status, /Facebook Page/.test(noPage.body.error),
  ], [200, 'lead_form_openers_no_submit', false, false, [{ type: 'lead', id: FORM, owner_id: PAGE }, { type: 'lead', id: '666777888', owner_id: PAGE }], 'lead_generation_dropoff', [{ type: 'lead', id: '666777888', owner_id: PAGE }], 'lead_generation_submitted', false, 90, 400, true, 400, true, ['custom_audiences'], 400, true])
}

{
  const dup = harness({ client: clientOf(), audiences: [{ id: '12345', name: '  Site Visitors  ' }] })
  const again = await dup.run({ name: 'site visitors', audience_type: 'website', why: WHY })
  const dry = harness({ client: clientOf(), key: { can_act: false, act_limits: {} }, audiences: [{ id: '12345', name: 'Site visitors' }] })
  const would = await dry.run({ dry_run: true, name: 'SITE VISITORS', audience_type: 'website' })
  check('A MATCHING NAME IS NOT CREATED AGAIN, ON A REAL RUN OR A DRY RUN', [
    again.status, again.body, calls(dup.state).includes('create_custom_audience'), dup.state.actions.length, dup.state.posts.length,
    would.status, would.body.already_exists, would.body.dry_run, would.body.payload, dry.state.actions.length,
  ], [200, { ok: true, already_exists: true, status: 'already_exists', id: '12345', name: '  Site Visitors  ', ad_account_id: ACT }, false, 0, 0, 200, true, true, undefined, 0])
}

{
  const real = harness({ client: clientOf({ bot_full_meta: false }) })
  const made = await real.run({ name: 'Site visitors', audience_type: 'website', why: WHY, retention_days: 30 })
  const row = real.state.actions[0]
  const sent = real.state.calls.find((c) => c.body.action === 'create_custom_audience').body
  check('A REAL RUN CREATES IT, LOGS kind audience, AND DOES NOT NEED FULL REINS', [
    made.status, made.body, real.state.client.bot_full_meta, logged(real.state), row.after, row.summary, real.state.posts.length, undoOf(row), 'subtype' in sent, sent.prefill, sent.rule.inclusions.operator, sent.ad_account_id,
  ], [200, { ok: true, status: 'created', id: '999888777', name: 'Site visitors', audience_type: 'website', subtype: 'WEBSITE', retention_days: 30, ad_account_id: ACT, changes_left_today: 39 }, false, [['audience', 'account', 'meta', '999888777', 'done']], { id: '999888777', name: 'Site visitors', audience_type: 'website', subtype: 'WEBSITE', retention_days: 30, ad_account_id: ACT }, 'Created the custom audience "Site visitors" on Northside Heating & Air\'s ad account', 1, null, false, true, 'or', ACT])

  const open = harness({ client: clientOf(), key: { can_act: false, act_limits: { full_access: true, max_per_day: 40 } } })
  const via = await open.run({ name: 'From full access', audience_type: 'ig_engagers', why: WHY })
  check('FULL ACCESS TURNS create_custom_audience ON WITHOUT THE TICK STORED', [via.status, via.body.status, via.body.subtype, open.state.client.bot_full_meta], [200, 'created', 'IG_BUSINESS', false])
}

{
  const quiet = harness({ client: clientOf() })
  const noWhy = await quiet.run({ name: 'Site visitors', audience_type: 'website' })
  const unticked = harness({ client: clientOf(), key: { can_act: true, act_limits: { max_per_day: 40 } } })
  const noTick = await unticked.run({ name: 'Site visitors', audience_type: 'website', why: WHY })
  const shut = harness({ client: clientOf(), key: { can_act: false, act_limits: { audiences: true } } })
  const noAct = await shut.run({ name: 'Site visitors', audience_type: 'website', why: WHY })
  const spent = harness({
    client: clientOf(),
    key: { can_act: true, act_limits: { audiences: true, max_per_day: 1 } },
    actions: [{ bot: 'Ads Bot', kind: 'pause', status: 'done', created_at: new Date().toISOString() }],
  })
  const over = await spent.run({ name: 'Site visitors', audience_type: 'website', why: WHY })
  const paused = harness({ client: clientOf({ paused_at: '2026-12-01T00:00:00Z' }) })
  const held = await paused.run({ name: 'Site visitors', audience_type: 'website', why: WHY })
  const archived = harness({ client: clientOf({ archived: true }) })
  const gone = await archived.run({ name: 'Site visitors', audience_type: 'website', why: WHY })
  const odd = harness({ client: clientOf() })
  const badType = await odd.run({ dry_run: true, name: 'Nope', audience_type: 'lookalike' })
  const fraction = harness({ client: clientOf() })
  const days = await fraction.run({ dry_run: true, name: 'Site visitors', audience_type: 'website', retention_days: 30.5 })
  const long = harness({ client: clientOf() })
  const year = await long.run({ dry_run: true, name: 'Site visitors', audience_type: 'website', retention_days: 181 })
  check('GUARDS: why, THE TICK, can_act, THE DAY, PAUSED, ARCHIVED, THE TYPE AND THE DAY RANGE', [
    noWhy.status, /why is needed/.test(noWhy.body.error), calls(quiet.state).length,
    noTick.status, noTick.body.you_may, calls(unticked.state).length,
    noAct.status, /only propose/.test(noAct.body.error),
    over.status, over.body.changes_left_today, calls(spent.state).length, spent.state.actions.length,
    held.status, /paused/.test(held.body.error), calls(paused.state).length,
    gone.status, /archived/.test(gone.body.error),
    badType.status, /audience_type/.test(badType.body.error),
    days.status, /whole number/.test(days.body.error),
    year.status, /1 to 180/.test(year.body.error),
  ], [400, true, 0, 403, { create_custom_audience: false }, 0, 403, true, 400, 0, 0, 1, 400, true, 0, 400, true, 400, true, 400, true, 400, true])
}

{
  const broken = harness({ client: clientOf(), create: { error: 'create custom audience: (#190) bad token access_token=EAAnotarealtoken123456789012345' } })
  const failed = await broken.run({ name: 'Site visitors', audience_type: 'website', why: WHY })
  check('META’S REFUSAL IS WRITTEN AS FAILED AND THE TOKEN IS NOT RETURNED', [failed.status, /access_token=\(hidden\)/.test(failed.body.error), /EAAnotareal/.test(JSON.stringify(failed.body)), logged(broken.state), broken.state.client.meta_ad_account_id], [502, true, false, [['audience', 'account', 'meta', null, 'failed']], '1234567890'])
}

{
  const src = read('supabase/functions/bot-door/audienceActions.js')
  const manage = read('supabase/functions/meta-manage/index.ts')
  const door = read('supabase/functions/bot-door/handler.js')
  const docs = read('docs/bot-door.md')
  const guide = door.slice(door.indexOf('const META_FULL_GUIDE'), door.indexOf('const GUIDE'))
  check('THE DOOR DOES NOT NEED FULL REINS, AND A PAGE-BACKED INSTAGRAM ACCOUNT IS NEVER READ', [
    /bot_full_meta/.test(src),
    /page_backed_instagram_accounts/.test(manage),
    manage.indexOf("action === 'create_custom_audience'") > manage.indexOf('callerCheck') && manage.indexOf("action === 'create_custom_audience'") < manage.indexOf("client_id is required"),
    manage.indexOf("action === 'custom_audiences'") > manage.indexOf("client_id is required"),
    door.includes("'custom_audiences', 'create_custom_audience'"),
    /audience_type is website, fb_page_engagers, ig_engagers, lead_form_openers_no_submit or lead_form_submitters/.test(guide),
    /meets_1000_minimum/.test(guide),
    /custom_audiences and excluded_custom_audiences/.test(guide),
    docs.includes('| `custom_audiences`') && docs.includes('| `create_custom_audience`') && docs.includes('you_may.create_custom_audience'),
  ], [false, false, true, true, true, true, true, true, true])
}

{
  const KEY_FULL = { can_act: true, act_limits: { run_meta_ads: true, max_per_day: 40 } }
  const client = clientOf({ bot_full_meta: true, meta_page_id: 'p1' })
  const audiences = [
    { id: '12345', name: 'Site visitors' },
    { id: '67890', name: 'Submitted' },
  ]
  const adset = {
    id: 's9', name: 'Homeowners', campaign_id: 'c9', status: 'ACTIVE', effective_status: 'ACTIVE', daily_budget: '4000',
  }
  function door(body, { overviewAds = true } = {}) {
    const calls = []
    const actions = []
    const supabase = {
      from(table) {
        const q = { filters: [], row: null }
        const api = {
          select() { return api },
          eq() { return api },
          gte() { return api },
          insert(row) { q.row = row; return api },
          then(done) {
            if (table === 'bot_actions' && q.row) actions.push(q.row)
            done(table === 'bot_actions' && !q.row ? { data: actions, error: null } : { error: null })
          },
        }
        return api
      },
    }
    const ask = async (fn, payload) => {
      calls.push(payload)
      if (payload.action === 'custom_audiences') return { ok: true, data: { audiences } }
      if (payload.action === 'overview') return { ok: true, data: { campaigns: [{ id: 'c9', daily_budget: '0' }], adsets: [adset], ads: [] } }
      if (payload.action === 'adset_targeting') {
        return { ok: true, data: { geo_locations: {}, age_min: 25, age_max: 65, genders: [], custom_audiences: [{ id: '12345', name: 'Site visitors' }], excluded_custom_audiences: [{ id: '67890', name: 'Submitted' }], flexible_spec: [] } }
      }
      if (payload.action === 'update_ad_set_targeting') return { ok: true, data: { before_targeting: { custom_audiences: [{ id: 'aud-old' }] } } }
      if (payload.action === 'create_adset_copy') return overviewAds ? { ok: true, data: { adset_id: 'new-set' } } : { ok: false, error: 'not this test' }
      return { ok: false, error: `unexpected ${payload.action}` }
    }
    return metaFullActions({ supabase, action: body.action, body, bot: 'Ads Bot', key: KEY_FULL, client, ask, post: async () => {}, why: undefined, limits: undefined, used: undefined }).then((out) => ({ out, calls, actions }))
  }
  const looked = await door({ action: 'ad_set_targeting', client_id: CLIENT_ID, ad_set_id: 's9' })
  check('THE DOOR’S ad_set_targeting RETURNS BOTH AUDIENCE LISTS', [looked.out.status, looked.out.body.custom_audiences, looked.out.body.excluded_custom_audiences, looked.actions.length], [200, [{ id: '12345', name: 'Site visitors' }], [{ id: '67890', name: 'Submitted' }], 0])

  const updated = await door({ action: 'update_ad_set_targeting', client_id: CLIENT_ID, ad_set_id: 's9', custom_audiences: [], why: WHY })
  const sent = updated.calls.find((c) => c.action === 'update_ad_set_targeting')
  const kept = await door({ action: 'update_ad_set_targeting', client_id: CLIENT_ID, ad_set_id: 's9', location_types: ['home'], why: WHY })
  const keptSent = kept.calls.find((c) => c.action === 'update_ad_set_targeting')
  const bad = await door({ action: 'update_ad_set_targeting', client_id: CLIENT_ID, ad_set_id: 's9', custom_audiences: ['99999'], why: WHY })
  check('AN UPDATE CLEARS WITH [], KEEPS A LIST THAT WAS LEFT OFF, AND REFUSES AN UNKNOWN ID BEFORE IT IS LOGGED', [
    updated.out.status, sent.custom_audiences, 'excluded_custom_audiences' in sent, updated.actions[0].before.targeting.custom_audiences,
    'custom_audiences' in keptSent, keptSent.location_types,
    bad.out.status, /not on/.test(bad.out.body.error), bad.actions.length, bad.calls.some((c) => c.action === 'update_ad_set_targeting'),
  ], [200, [], false, [{ id: 'aud-old' }], false, ['home'], 400, true, 0, false])
}

console.log(failures ? `\n${failures} FAILED` : '\nAll custom audience checks pass')
process.exit(failures ? 1 : 0)
