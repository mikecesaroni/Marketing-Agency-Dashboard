// Self-check for a Facebook Page id and the Lead Ads terms.
// Run: node scripts/check-meta-page.mjs
//
// The rule: FILL A BLANK PAGE ID. NEVER OVERWRITE ONE. READ THE TERMS
// WITHOUT WRITING. A DRY RUN WRITES NOTHING, EVEN WHEN THE TICK IS OFF.
import { readFileSync } from 'node:fs'
import { pageActions } from '../supabase/functions/bot-door/pageActions.js'
import { pickPage } from '../src/lib/pickPage.js'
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
const OTHER_ID = '33333333-4444-4555-8666-777777777777'
const PAGE = '111222333444555'
const OTHER_PAGE = '999888777666555'
const TOS = (id) => `https://www.facebook.com/ads/leadgen/tos?page_id=${id}`
const WHY = 'The lead form needs this Page before the next ad.'
const ESM = { id: PAGE, name: 'ESM Electric' }
const TITO = { id: OTHER_PAGE, name: 'Tito’s Appliances' }

const clientOf = (over = {}) => ({
  id: CLIENT_ID,
  name: 'Anthony Sagrero',
  meta_ad_account_id: '1234567890',
  meta_page_id: null,
  meta_pixel_id: null,
  paused_at: null,
  archived: false,
  bot_full_meta: false,
  ...over,
})

const KEY = { can_act: true, act_limits: { meta_page: true, max_per_day: 40 } }

function harness({ client, key = KEY, promote = [ESM], managed = [], tos = {}, others = [], accounts = [], actions = [], fail = null } = {}) {
  const state = {
    client,
    others,
    accounts,
    actions: actions.map((a) => ({ ...a })),
    posts: [],
    calls: [],
  }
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
          if (table === 'clients') {
            done({ data: [state.client, ...state.others], error: null })
            return
          }
          if (table === 'meta_ad_accounts') {
            done({ data: state.accounts.filter((r) => q.filters.every((f) => f(r))), error: null })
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
    if (fail) return { ok: false, error: fail }
    if (body.action !== 'page_lead_terms') return { ok: false, error: `unexpected ${body.action}` }
    const requested = String(body.page_id || '').trim()
    const saved = String(state.client.meta_page_id || '').trim()
    const sole = promote.length === 1 ? promote[0].id : ''
    const pageId = requested || (/^\d{5,30}$/.test(saved) ? saved : '') || sole || ''
    const known = [...promote, ...managed].find((p) => p.id === pageId)
    const accepted = pageId ? (Object.prototype.hasOwnProperty.call(tos, pageId) ? tos[pageId] : null) : null
    return {
      ok: true,
      data: {
        ok: true,
        client_id: client.id,
        saved_page_id: saved || null,
        page_id: pageId || null,
        page_name: known?.name || null,
        promote_pages: promote.map((p) => ({ ...p, access_token: 'EAAshouldneverleave' })),
        managed_pages: managed,
        leadgen_tos_accepted: accepted,
        tos_url: pageId ? TOS(pageId) : null,
      },
    }
  }
  const post = async (text) => { state.posts.push(text) }
  const run = (action, body) => pageActions({
    supabase, action, body: { client_id: CLIENT_ID, ...body }, bot: 'Ads Bot', key, client: state.client, ask, post, now: new Date(),
  })
  return { state, run }
}

const calls = (state) => state.calls.map((c) => [c.fn, c.body.action, c.body.page_id || null])

{
  const saved = harness({ client: clientOf({ meta_page_id: PAGE }), promote: [ESM, TITO], tos: { [PAGE]: true } })
  const readSaved = await saved.run('meta_page', {})
  check('meta_page WITH A SAVED PAGE: terms are true, the url is built, and nothing is written', [
    readSaved.status, readSaved.body, calls(saved.state), saved.state.actions.length, saved.state.client.meta_page_id,
  ], [200, {
    ok: true, client_id: CLIENT_ID, saved_page_id: PAGE, page_id: PAGE,
    promote_pages: [ESM, TITO], leadgen_tos_accepted: true, tos_url: TOS(PAGE),
  }, [['meta-manage', 'page_lead_terms', null]], 0, PAGE])

  const none = harness({ client: clientOf(), promote: [], tos: {} })
  const readNone = await none.run('meta_page', {})
  check('meta_page WITH NO PAGE SAVED AND NONE TO PROMOTE: nulls, and it still answers', [
    readNone.status, readNone.body, none.state.actions.length,
  ], [200, {
    ok: true, client_id: CLIENT_ID, saved_page_id: null, page_id: null,
    promote_pages: [], leadgen_tos_accepted: null, tos_url: null,
  }, 0])

  const open = harness({ client: clientOf(), promote: [ESM], tos: { [PAGE]: false } })
  const readOpen = await open.run('meta_page', {})
  check('meta_page WITH NO PAGE SAVED: the only promote_page is checked and terms can be false', [
    readOpen.status, readOpen.body.saved_page_id, readOpen.body.page_id, readOpen.body.leadgen_tos_accepted, readOpen.body.tos_url, open.state.actions.length,
  ], [200, null, PAGE, false, TOS(PAGE), 0])

  const quiet = harness({ client: clientOf({ meta_page_id: PAGE }), tos: { [PAGE]: 'unknown' } })
  const readQuiet = await quiet.run('meta_page', { page_id: PAGE })
  check('meta_page WHEN META WILL NOT SAY: leadgen_tos_accepted is null and the url is still there', [
    readQuiet.status, readQuiet.body.leadgen_tos_accepted, readQuiet.body.tos_url, quiet.state.calls[0].body.page_id, quiet.state.actions.length,
  ], [200, null, TOS(PAGE), PAGE, 0])
}

{
  const held = harness({ client: clientOf({ meta_page_id: `  ${PAGE}  ` }), key: { can_act: false, act_limits: {} } })
  const already = await held.run('set_meta_page', {})
  check('ALREADY SET: the saved id comes back and nothing is asked or overwritten', [
    already.status, already.body, calls(held.state), held.state.client.meta_page_id, held.state.actions.length,
  ], [200, { ok: true, status: 'already_set', page_id: PAGE, tos_url: TOS(PAGE) }, [], `  ${PAGE}  `, 0])
}

{
  const off = { can_act: false, act_limits: {} }
  const dry = harness({ client: clientOf(), key: off, promote: [ESM], tos: { [PAGE]: true } })
  const would = await dry.run('set_meta_page', { dry_run: true })
  check('ONE PROMOTE PAGE, DRY RUN: would set it with the tick off and no why, and writes nothing', [
    would.status, would.body, calls(dry.state), dry.state.client.meta_page_id, dry.state.actions.length, dry.state.posts.length,
  ], [200, {
    ok: true, dry_run: true, status: 'would_set', page_id: PAGE, page_name: 'ESM Electric',
    leadgen_tos_accepted: true, tos_url: TOS(PAGE),
  }, [['meta-manage', 'page_lead_terms', null]], null, 0, 0])

  const real = harness({ client: clientOf({ bot_full_meta: false }), promote: [ESM], tos: { [PAGE]: false } })
  const set = await real.run('set_meta_page', { why: WHY })
  const row = real.state.actions[0]
  check('ONE PROMOTE PAGE: a real run saves it without full reins, and the miss on terms can be false', [
    set.status, set.body, calls(real.state), real.state.client.meta_page_id, real.state.client.bot_full_meta,
    [row.kind, row.level, row.platform, row.object_id, row.status, row.before, row.after, row.why, row.summary],
    real.state.posts.length, undoOf(row),
  ], [200, {
    ok: true, status: 'set', page_id: PAGE, page_name: 'ESM Electric', leadgen_tos_accepted: false, tos_url: TOS(PAGE),
  }, [['meta-manage', 'page_lead_terms', null]], PAGE, false,
  ['page', 'account', 'meta', PAGE, 'done', { meta_page_id: null }, { meta_page_id: PAGE, name: 'ESM Electric' }, WHY, 'Saved the Facebook Page "ESM Electric" on Anthony Sagrero'],
  1, null])
}

{
  const many = [ESM, TITO]
  const dry = harness({ client: clientOf({ name: 'MCL Construction' }), promote: many })
  const held = await dry.run('set_meta_page', { dry_run: true })
  check('SEVERAL PAGES AND NO page_id: dry run is 400 with the list and writes nothing', [
    held.status, held.body, dry.state.actions.length, dry.state.client.meta_page_id,
  ], [400, {
    error: 'MCL Construction has 2 Pages to choose from. Pass page_id for the one to save. Nothing was saved.',
    pages: many,
  }, 0, null])

  const bare = harness({ client: clientOf({ name: 'MCL Construction' }), promote: many })
  const refused = await bare.run('set_meta_page', { why: WHY })
  check('SEVERAL PAGES AND NO page_id: a real run is refused and the miss is written down', [
    refused.status, refused.body.pages, bare.state.client.meta_page_id, bare.state.actions.map((a) => [a.kind, a.status, a.object_id]),
  ], [400, many, null, [['page', 'failed', null]]])

  const picked = harness({ client: clientOf({ name: 'MCL Construction' }), promote: many, tos: { [OTHER_PAGE]: null } })
  const adopted = await picked.run('set_meta_page', { why: WHY, page_id: OTHER_PAGE })
  check('AN EXPLICIT page_id IN THE LIST IS SAVED, AND TERMS CAN BE NULL', [
    adopted.status, adopted.body, picked.state.calls.map((c) => c.body.page_id || null), picked.state.client.meta_page_id, picked.state.actions[0].status,
  ], [200, {
    ok: true, status: 'set', page_id: OTHER_PAGE, page_name: 'Tito’s Appliances', leadgen_tos_accepted: null, tos_url: TOS(OTHER_PAGE),
  }, [null, OTHER_PAGE], OTHER_PAGE, 'done'])

  const bad = harness({ client: clientOf({ name: 'MCL Construction' }), promote: many })
  const no = await bad.run('set_meta_page', { why: WHY, page_id: 'abc' })
  check('A page_id THAT IS NOT NUMERIC IS REFUSED WITH THE CANDIDATES', [
    no.status, /page_id has to be/.test(no.body.error), no.body.pages, bad.state.client.meta_page_id,
  ], [400, true, many, null])

  const missing = harness({ client: clientOf({ name: 'MCL Construction' }), promote: many })
  const absent = await missing.run('set_meta_page', { why: WHY, page_id: '123456789' })
  check('A page_id THAT IS NOT A CANDIDATE IS REFUSED', [
    absent.status, /not a Page/.test(absent.body.error), absent.body.pages.map((p) => p.id), missing.state.client.meta_page_id,
  ], [400, true, [PAGE, OTHER_PAGE], null])
}

{
  const named = harness({
    client: clientOf(),
    promote: [ESM, TITO],
    accounts: [{ ad_account_id: '1234567890', name: 'ESM Electric LLC', business_name: 'ESM Electric LLC' }],
    tos: { [PAGE]: true },
  })
  const set = await named.run('set_meta_page', { dry_run: true })
  check('WHEN THE CLIENT NAME DOES NOT MATCH, THE AD ACCOUNT NAME DOES', [
    set.status, set.body.page_id, set.body.page_name, set.body.status, named.state.actions.length,
  ], [200, PAGE, 'ESM Electric', 'would_set', 0])
}

{
  const other = { id: OTHER_ID, name: 'Northside Heating', archived: false, meta_page_id: PAGE }
  const clash = harness({ client: clientOf(), promote: [ESM], others: [other] })
  const refused = await clash.run('set_meta_page', { why: WHY })
  check('A PAGE ALREADY ON ANOTHER CLIENT IS REFUSED AND NOTHING IS WRITTEN', [
    refused.status, /already on Northside Heating/.test(refused.body.error), clash.state.client.meta_page_id, clash.state.actions.length,
  ], [409, true, null, 0])

  const archived = harness({ client: clientOf(), promote: [ESM], others: [{ ...other, archived: true }], tos: { [PAGE]: true } })
  const ok = await archived.run('set_meta_page', { dry_run: true })
  check('A PAGE ON AN ARCHIVED CLIENT DOES NOT BLOCK THIS ONE', [ok.status, ok.body.status, ok.body.page_id], [200, 'would_set', PAGE])
}

{
  const paused = harness({ client: clientOf({ paused_at: '2026-12-01T00:00:00Z' }) })
  const held = await paused.run('set_meta_page', { why: WHY })
  check('A PAUSED CLIENT IS REFUSED BEFORE META IS ASKED', [
    held.status, held.body.error, calls(paused.state), paused.state.actions.length, paused.state.client.meta_page_id,
  ], [400, 'Anthony Sagrero is paused, so no Page is saved. A paused client is left alone.', [], 0, null])
}

{
  const quiet = harness({ client: clientOf(), promote: [ESM] })
  const noWhy = await quiet.run('set_meta_page', {})
  check('A REAL RUN WITHOUT why IS REFUSED BEFORE META IS ASKED', [
    noWhy.status, noWhy.body.error, calls(quiet.state), quiet.state.actions.length,
  ], [400, 'why is needed: the reason for this Page, up to 500 characters.', [], 0])

  const unticked = harness({ client: clientOf(), key: { can_act: true, act_limits: { max_per_day: 40 } }, promote: [ESM] })
  const noTick = await unticked.run('set_meta_page', { why: WHY })
  check('THE TICK IS OFF: a real run is refused and nothing is sent', [
    noTick.status, noTick.body, calls(unticked.state), unticked.state.actions.length,
  ], [403, { error: 'This key may not set a Facebook Page. Full access turns you_may.set_meta_page on. A dry_run still works.', you_may: { set_meta_page: false } }, [], 0])

  const shut = harness({ client: clientOf(), key: { can_act: false, act_limits: { meta_page: true } }, promote: [ESM] })
  const noAct = await shut.run('set_meta_page', { why: WHY })
  check('A KEY THAT CANNOT ACT IS REFUSED EVEN WITH THE TICK STORED', [
    noAct.status, /only propose/.test(noAct.body.error), noAct.body.you_may, calls(shut.state).length,
  ], [403, true, { set_meta_page: false }, 0])

  const spent = harness({
    client: clientOf(),
    key: { can_act: true, act_limits: { meta_page: true, max_per_day: 1 } },
    promote: [ESM],
    actions: [{ bot: 'Ads Bot', kind: 'pause', status: 'done', created_at: new Date().toISOString() }],
  })
  const over = await spent.run('set_meta_page', { why: WHY })
  check('THE DAILY LIMIT REFUSES A REAL RUN AND DOES NOT ASK META', [
    over.status, over.body, calls(spent.state), spent.state.actions.length, spent.state.client.meta_page_id,
  ], [400, { error: 'You have made 1 change in the last day, which is your limit. Nothing was saved.', changes_left_today: 0 }, [], 1, null])

  const open = harness({ client: clientOf({ bot_full_meta: false }), key: { can_act: false, act_limits: { full_access: true, max_per_day: 40 } }, promote: [ESM], tos: { [PAGE]: true } })
  const made = await open.run('set_meta_page', { why: WHY })
  check('FULL REINS ARE NOT REQUIRED, AND FULL ACCESS TURNS set_meta_page ON', [
    made.status, made.body.status, made.body.page_id, open.state.client.bot_full_meta, open.state.client.meta_page_id,
  ], [200, 'set', PAGE, false, PAGE])
}

{
  const broken = harness({ client: clientOf(), fail: 'promote_pages: (#190) bad token access_token=EAAnotarealtoken123456789012345' })
  const no = await broken.run('set_meta_page', { why: WHY })
  check('META’S NO IS PASSED ON, THE TOKEN IS HIDDEN, AND THE MISS IS WRITTEN DOWN', [
    no.status, /bad token/.test(no.body.error), /access_token=\(hidden\)/.test(no.body.error), /EAAnotarealtoken/.test(JSON.stringify(no.body) + JSON.stringify(broken.state.actions)),
    broken.state.client.meta_page_id, broken.state.actions.map((a) => a.status),
  ], [502, true, true, false, null, ['failed']])
}

const both = [
  { id: '111', name: 'Tito’s Appliances' },
  { id: '222', name: 'ESM Electric' },
]
check('pickPage: the client name still wins, and a two-argument call is unchanged', [
  pickPage('Tito Appliances', both, ['ESM Electric LLC']),
  pickPage('Anthony Sagrero', both),
], ['111', null])
check('pickPage: an extra name matches when the client name does not', [
  pickPage('Anthony Sagrero', both, ['ESM Electric LLC']),
  pickPage('Anthony Sagrero', both, 'ESM Electric LLC'),
  pickPage('Anthony Sagrero', both, { name: 'ESM Electric LLC', business_name: 'Somewhere Else' }),
], ['222', '222', '222'])
check('pickPage: a tie on the client name stays blank, and an extra name does not break it', [
  pickPage('Horizon', [{ id: 'a', name: 'Horizon Water Co' }, { id: 'b', name: 'Horizon HVAC' }], ['Horizon Water Co']),
], [null])

const pageSrc = code(read('supabase/functions/bot-door/pageActions.js'))
const handler = read('supabase/functions/bot-door/handler.js')
const manage = read('supabase/functions/meta-manage/index.ts')
const health = read('supabase/functions/meta-account-health/index.ts')
const publish = read('supabase/functions/meta-publish/index.ts')
const hands = read('supabase/functions/bot-door/handsActions.js')
const docs = read('docs/bot-door.md')
const guard = manage.indexOf('const caller = await callerCheck(req)')
const at = manage.indexOf("if (action === 'page_lead_terms')")
const clientReq = manage.indexOf("if (!clientId) return json({ error: 'client_id is required.' }, 400)")
const block = manage.slice(at, clientReq)
check('THE DOOR WIRES BOTH ACTIONS, DOES NOT REQUIRE FULL REINS, AND THE META TOPIC LISTS THEM', [
  handler.includes("import { pageActions } from './pageActions.js'"),
  handler.includes("action === 'set_meta_page' || action === 'meta_page' ? await pageActions(given)"),
  handler.includes("'create_pixel', 'meta_page', 'set_meta_page'"),
  /bot_full_meta/.test(pageSrc),
  hands.includes("['set_meta_page', 'meta_page']"),
  handler.includes('meta_page reads the Page'),
  handler.includes('set_meta_page saves clients.meta_page_id'),
  handler.includes('meta_page: {'),
  handler.includes('set_meta_page: {'),
  docs.includes('| `meta_page`'),
  docs.includes('| `set_meta_page`'),
  docs.includes('you_may.set_meta_page'),
], [true, true, true, false, true, true, true, true, true, true, true, true])
check('META-MANAGE READS THE TERMS AFTER THE CALLER CHECK AND DOES NOT RETURN A TOKEN', [
  guard > 0 && guard < at && at < clientReq,
  block.includes('readPromotePages'),
  block.includes('leadgenTos'),
  block.includes('promote_pages'),
  block.includes('managed_pages: managedFull.map(({ id, name })'),
  block.includes('tos_url: tosUrl(target)'),
  /access_token/.test(block),
], [true, true, true, true, true, true, false])
check('HEALTH AND PUBLISH ASK promote_pages AND AUTO-PICK THE ONLY PAGE', [
  health.includes('promote_pages'),
  health.includes('if (promoted.sole) pageId = promoted.sole'),
  publish.includes('promote_pages'),
  publish.includes('suggested_page_id: used?.id || solePromote || null'),
], [true, true, true, true])

if (failures) {
  console.log(`\n${failures} failed`)
  process.exit(1)
}
console.log('\nall meta page checks passed')
