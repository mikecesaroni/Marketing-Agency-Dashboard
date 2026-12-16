// Self-check for create_pixel: save a Meta pixel id on a client.
// Run: node scripts/check-create-pixel.mjs
//
// The rule: ADOPT THE ONE PIXEL ALREADY THERE, OR CREATE ONE WHEN THERE
// ARE NONE. NEVER OVERWRITE A SAVED ID. NEVER SPEND. A DRY RUN WRITES
// NOTHING, EVEN WHEN THE TICK IS OFF.
import { readFileSync } from 'node:fs'
import { pixelActions } from '../supabase/functions/bot-door/pixelActions.js'
import { undoOf } from '../src/lib/bots.js'

let failures = 0
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failures++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`)
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`)
}
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
const code = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*(\/\/|--).*$/gm, '')

const CLIENT_ID = '22222222-3333-4444-8555-666666666666'
const ACT = 'act_1234567890'
const ONE = { id: '111222333', name: 'Northside pixel', is_unavailable: false }
const TWO = { id: '444555666', name: 'The other pixel', is_unavailable: false }
const GONE = { id: '777888999', name: 'Retired pixel', is_unavailable: true }
const WHY = 'The landing page needs a pixel before the next ad.'

const clientOf = (over = {}) => ({
  id: CLIENT_ID,
  name: 'Northside Heating & Air',
  meta_ad_account_id: '1234567890',
  meta_pixel_id: null,
  paused_at: null,
  archived: false,
  bot_full_meta: false,
  ...over,
})

const KEY = { can_act: true, act_limits: { pixels: true, max_per_day: 40 } }

function harness({ client, key = KEY, pixels = [], create = {}, actions = [], failList = null } = {}) {
  const state = { client, actions: actions.map((a) => ({ ...a })), posts: [], calls: [] }
  const supabase = {
    from(table) {
      const q = { filters: [], patch: null, row: null }
      const api = {
        select() { return api },
        eq(k, v) { q.filters.push((r) => r[k] === v); return api },
        gte(k, v) { q.filters.push((r) => String(r[k] || '') >= String(v)); return api },
        update(patch) { q.patch = patch; return api },
        insert(row) { q.row = row; return api },
        then(done) {
          if (table === 'bot_actions' && q.row) {
            state.actions.push(q.row)
            done({ error: null })
            return
          }
          if (table === 'clients' && q.patch) {
            if (q.filters.every((f) => f(state.client))) Object.assign(state.client, q.patch)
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
    if (body.action === 'ad_pixels') {
      if (failList) return { ok: false, error: failList }
      return { ok: true, data: { pixels } }
    }
    if (body.action === 'create_pixel') {
      if (create.error) return { ok: false, error: create.error }
      return { ok: true, data: { ok: true, id: create.id || '999888777', name: body.name } }
    }
    return { ok: false, error: `unexpected ${body.action}` }
  }
  const post = async (text) => { state.posts.push(text) }
  const run = (body) => pixelActions({ supabase, body: { client_id: CLIENT_ID, ...body }, bot: 'Ads Bot', key, client: state.client, ask, post, now: new Date() })
  return { state, run }
}

const calls = (state) => state.calls.map((c) => [c.fn, c.body.action])
const logged = (state) => state.actions.map((a) => [a.kind, a.level, a.platform, a.object_id, a.status, a.before, a.after, a.why])

{
  const h = harness({ client: clientOf({ meta_pixel_id: '  555666777  ' }), key: { can_act: false, act_limits: {} } })
  const set = await h.run({})
  check('ALREADY SET: the saved id is returned and nothing is asked, written or overwritten', [set.status, set.body, calls(h.state), h.state.client.meta_pixel_id, h.state.actions.length, h.state.posts.length], [200, { ok: true, status: 'already_set', pixel_id: '555666777', ad_account_id: ACT }, [], '  555666777  ', 0, 0])
}

{
  const off = { can_act: true, act_limits: {} }
  const dry = harness({ client: clientOf(), key: off, pixels: [] })
  const would = await dry.run({ dry_run: true })
  check('NO PIXELS, DRY RUN: would create the default name, with the tick off and no why, and writes nothing', [would.status, would.body, calls(dry.state), dry.state.client.meta_pixel_id, dry.state.actions.length], [200, { ok: true, dry_run: true, status: 'would_create', name: 'Northside Heating & Air Pixel', ad_account_id: ACT }, [['meta-manage', 'ad_pixels']], null, 0])

  const real = harness({ client: clientOf(), pixels: [GONE] })
  const made = await real.run({ why: WHY, name: '  Winter Pixel  ' })
  const row = real.state.actions[0]
  check('NO AVAILABLE PIXELS: a real run creates one, saves the id, and an unavailable pixel is not adopted', [made.status, made.body, calls(real.state), real.state.calls[1].body, real.state.client.meta_pixel_id, real.state.client.bot_full_meta, logged(real.state), row.summary, real.state.posts.length, undoOf(row)], [200, { ok: true, status: 'created', pixel_id: '999888777', name: 'Winter Pixel', ad_account_id: ACT, changes_left_today: 39 }, [['meta-manage', 'ad_pixels'], ['meta-manage', 'create_pixel']], { action: 'create_pixel', ad_account_id: ACT, name: 'Winter Pixel' }, '999888777', false, [['pixel', 'account', 'meta', '999888777', 'done', { meta_pixel_id: null }, { meta_pixel_id: '999888777', name: 'Winter Pixel', ad_account_id: ACT, adopted: false }, WHY]], 'Created the Meta pixel "Winter Pixel" on Northside Heating & Air\'s ad account and saved its id', 1, null])
}

{
  const dry = harness({ client: clientOf(), pixels: [ONE, GONE] })
  const would = await dry.run({ dry_run: true })
  check('ONE AVAILABLE PIXEL, DRY RUN: would adopt it and would not create a second', [would.status, would.body, calls(dry.state), dry.state.client.meta_pixel_id, dry.state.actions.length], [200, { ok: true, dry_run: true, status: 'would_adopt', pixel_id: '111222333', name: 'Northside pixel', ad_account_id: ACT }, [['meta-manage', 'ad_pixels']], null, 0])

  const real = harness({ client: clientOf(), pixels: [ONE] })
  const adopted = await real.run({ why: WHY })
  check('ONE AVAILABLE PIXEL: a real run saves that id and does not create', [adopted.status, adopted.body.status, adopted.body.pixel_id, adopted.body.name, calls(real.state), real.state.client.meta_pixel_id, real.state.actions[0].after.adopted, real.state.actions[0].summary.startsWith('Adopted the Meta pixel')], [200, 'adopted', '111222333', 'Northside pixel', [['meta-manage', 'ad_pixels']], '111222333', true, true])
}

{
  const many = [ONE, TWO]
  const dry = harness({ client: clientOf(), pixels: many })
  const held = await dry.run({ dry_run: true })
  check('SEVERAL PIXELS, DRY RUN: refused, with the list, and nothing is written', [held.status, held.body, calls(dry.state), dry.state.actions.length], [400, { error: 'Northside Heating & Air has 2 pixels on this ad account. Pass pixel_id for the one to save. Nothing was created.', pixels: [{ id: '111222333', name: 'Northside pixel', is_unavailable: false }, { id: '444555666', name: 'The other pixel', is_unavailable: false }], ad_account_id: ACT }, [['meta-manage', 'ad_pixels']], 0])

  const bare = harness({ client: clientOf(), pixels: many })
  const refused = await bare.run({ why: WHY })
  check('SEVERAL PIXELS AND NO pixel_id: a real run is refused, nothing is created, and the miss is written down as failed', [refused.status, /Pass pixel_id/.test(refused.body.error), refused.body.pixels.map((p) => p.id), calls(bare.state), bare.state.client.meta_pixel_id, bare.state.actions.map((a) => [a.kind, a.status, a.object_id])], [400, true, ['111222333', '444555666'], [['meta-manage', 'ad_pixels']], null, [['pixel', 'failed', null]]])

  const picked = harness({ client: clientOf(), pixels: many })
  const adopted = await picked.run({ why: WHY, pixel_id: '444555666' })
  check('SEVERAL PIXELS WITH pixel_id: that one is adopted and a new one is not created', [adopted.status, adopted.body, calls(picked.state), picked.state.client.meta_pixel_id, picked.state.actions[0].status], [200, { ok: true, status: 'adopted', pixel_id: '444555666', name: 'The other pixel', ad_account_id: ACT, changes_left_today: 39 }, [['meta-manage', 'ad_pixels']], '444555666', 'done'])

  const missing = harness({ client: clientOf(), pixels: many })
  const no = await missing.run({ why: WHY, pixel_id: '123456789' })
  check('A pixel_id THAT IS NOT ON THIS ACCOUNT IS REFUSED', [no.status, /not an available pixel/.test(no.body.error), no.body.pixels.length, missing.state.client.meta_pixel_id, calls(missing.state).some((c) => c[1] === 'create_pixel')], [400, true, 2, null, false])
}

{
  const paused = harness({ client: clientOf({ paused_at: '2026-12-01T00:00:00Z', meta_pixel_id: null }) })
  const held = await paused.run({ why: WHY })
  check('A PAUSED CLIENT IS REFUSED BEFORE META IS ASKED', [held.status, held.body.error, calls(paused.state), paused.state.actions.length, paused.state.client.meta_pixel_id], [400, 'Northside Heating & Air is paused, so no pixel is saved. A paused client is left alone.', [], 0, null])
}

{
  const open = harness({ client: clientOf({ bot_full_meta: false }), key: { can_act: false, act_limits: { full_access: true, max_per_day: 40 } }, pixels: [] })
  const made = await open.run({ why: WHY })
  check('FULL REINS ARE NOT REQUIRED, AND FULL ACCESS TURNS make_pixels ON WITHOUT THE TICK STORED', [made.status, made.body.status, made.body.pixel_id, open.state.client.bot_full_meta, open.state.client.meta_pixel_id, calls(open.state)], [200, 'created', '999888777', false, '999888777', [['meta-manage', 'ad_pixels'], ['meta-manage', 'create_pixel']]])
}

{
  const quiet = harness({ client: clientOf(), pixels: [] })
  const noWhy = await quiet.run({})
  check('A REAL RUN WITHOUT why IS REFUSED BEFORE META IS ASKED', [noWhy.status, noWhy.body.error, calls(quiet.state), quiet.state.actions.length, quiet.state.client.meta_pixel_id], [400, 'why is needed: the reason for this pixel, up to 500 characters.', [], 0, null])

  const unticked = harness({ client: clientOf(), key: { can_act: true, act_limits: { max_per_day: 40 } }, pixels: [] })
  const noTick = await unticked.run({ why: WHY })
  check('THE TICK IS OFF: a real run is refused and nothing is sent', [noTick.status, noTick.body, calls(unticked.state), unticked.state.actions.length], [403, { error: 'This key may not make pixels. Full access turns you_may.make_pixels on. A dry_run still works.', you_may: { make_pixels: false } }, [], 0])

  const shut = harness({ client: clientOf(), key: { can_act: false, act_limits: { pixels: true } }, pixels: [] })
  const noAct = await shut.run({ why: WHY })
  check('A KEY THAT CANNOT ACT IS REFUSED EVEN WITH THE TICK STORED', [noAct.status, /only propose/.test(noAct.body.error), noAct.body.you_may, calls(shut.state).length], [403, true, { make_pixels: false }, 0])

  const spent = harness({
    client: clientOf(),
    key: { can_act: true, act_limits: { pixels: true, max_per_day: 1 } },
    pixels: [],
    actions: [{ bot: 'Ads Bot', kind: 'pause', status: 'done', created_at: new Date().toISOString() }],
  })
  const over = await spent.run({ why: WHY })
  check('THE DAILY LIMIT REFUSES A REAL RUN AND DOES NOT ASK META', [over.status, over.body, calls(spent.state), spent.state.actions.length, spent.state.client.meta_pixel_id], [400, { error: 'You have made 1 change in the last day, which is your limit. Nothing was saved.', changes_left_today: 0 }, [], 1, null])
}

{
  const named = harness({ client: clientOf(), pixels: [] })
  const long = await named.run({ why: WHY, name: 'n'.repeat(121) })
  check('A NAME OVER 120 CHARACTERS IS REFUSED AND NOTHING IS CREATED', [long.status, long.body.error, calls(named.state).some((c) => c[1] === 'create_pixel'), named.state.client.meta_pixel_id], [400, 'name has to be 120 characters or less.', false, null])

  const broken = harness({ client: clientOf(), pixels: [], create: { error: 'create pixel: (#190) bad token access_token=EAAnotarealtoken123456789012345' } })
  const no = await broken.run({ why: WHY })
  check('META’S NO IS PASSED ON, THE TOKEN IS HIDDEN, AND THE MISS IS WRITTEN DOWN', [no.status, /bad token/.test(no.body.error), /access_token=\(hidden\)/.test(no.body.error), /EAAnotarealtoken/.test(JSON.stringify(no.body) + JSON.stringify(broken.state.actions)), broken.state.client.meta_pixel_id, broken.state.actions.map((a) => a.status), broken.state.posts.length], [502, true, true, false, null, ['failed'], 0])
}

const pixelSrc = code(read('supabase/functions/bot-door/pixelActions.js'))
const handler = read('supabase/functions/bot-door/handler.js')
const manage = read('supabase/functions/meta-manage/index.ts')
const hands = read('supabase/functions/bot-door/handsActions.js')
const docs = read('docs/bot-door.md')
const guard = manage.indexOf('const caller = await callerCheck(req)')
const at = manage.indexOf("if (action === 'create_pixel')")
const clientReq = manage.indexOf("if (!clientId) return json({ error: 'client_id is required.' }, 400)")
const block = manage.slice(at, clientReq)
check('THE DOOR WIRES create_pixel, DOES NOT REQUIRE FULL REINS, AND THE GUIDE PUTS IT ON THE META TOPIC', [
  handler.includes("import { pixelActions } from './pixelActions.js'"),
  handler.includes("action === 'create_pixel' ? await pixelActions(given)"),
  handler.includes("'ad_activity', 'meta_ad_account', 'create_pixel'"),
  /bot_full_meta/.test(pixelSrc),
  hands.includes("['make_pixels', 'pixels']"),
  handler.includes('create_pixel saves clients.meta_pixel_id'),
  handler.includes("create_pixel: {"),
  docs.includes('| `create_pixel`'),
  docs.includes('you_may.make_pixels'),
], [true, true, true, false, true, true, true, true, true])
check('META-MANAGE CREATES THE PIXEL AFTER THE CALLER CHECK, WITH THE SAME TOKEN, AND DOES NOT RETURN IT', [
  guard > 0 && guard < at && at < clientReq,
  manage.includes("const META_API_VERSION = 'v21.0'"),
  block.includes('pixelAccount('),
  block.includes('graphPost(`${pixelAct}/adspixels`'),
  block.includes('hideToken'),
  block.includes('return json({ ok: true, id, name })'),
  block.includes("error: 'name is needed.'"),
  block.includes('name has to be 120 characters or less.'),
  /access_token/.test(block),
], [true, true, true, true, true, true, true, true, false])

if (failures) {
  console.log(`\n${failures} failed`)
  process.exit(1)
}
console.log('\nall create_pixel checks passed')
