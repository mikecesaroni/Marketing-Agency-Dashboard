// Linking a HighLevel location id for a client with no GHL build job.
// Run: node scripts/check-ghl-location.mjs

import { readFileSync } from 'node:fs'
import { judgeGhlLocationLink } from '../src/lib/ghlQueue.js'
import { ghlQueueActions } from '../supabase/functions/bot-door/ghlQueueActions.js'
import { undoOf } from '../src/lib/bots.js'
import { spendsAChange } from '../supabase/functions/bot-door/handsActions.js'

let failures = 0
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failures++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`)
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`)
}

const CID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'
const OTHER = 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff'
const LOC = 've9EPM428h8vShlRW1KT'
const LOC2 = 'ab12CD34ef56GH78ij90'

check('a bad location id is refused', Boolean(judgeGhlLocationLink({ clientId: CID, locationId: 'not valid', why: 'Nightly calls.' }).error), true)
check('why is required', judgeGhlLocationLink({ clientId: CID, locationId: LOC, why: '' }).error, 'Say why, in a few words.')
check('the same link already on this client is already, and writes nothing', judgeGhlLocationLink({ clientId: CID, currentLink: LOC, locationId: LOC, why: 'Nightly calls.' }), { already: true, location_id: LOC })
check('a location held by another client names that client', judgeGhlLocationLink({
  clientId: CID,
  locationId: LOC,
  why: 'Nightly calls.',
  taken: { client_id: OTHER, name: 'Oak Street Plumbing' },
}).error, 'That location id is already linked to Oak Street Plumbing.')
check('a build job with a different location points at update_ghl_job', /update_ghl_job do:'location'/.test(judgeGhlLocationLink({
  clientId: CID,
  jobLocation: LOC2,
  locationId: LOC,
  why: 'Nightly calls.',
}).error), true)
check('unlink with no row is already', judgeGhlLocationLink({ clientId: CID, unlink: true, why: 'Wrong id.' }), { already: true, location_id: null })
check('a first link is a write of that id', judgeGhlLocationLink({ clientId: CID, locationId: LOC, why: 'Nightly calls.' }).next, LOC)

function fakeDb(tables) {
  const from = (name) => {
    const rows = tables[name] || (tables[name] = [])
    const q = { filters: [], insert: null, update: null, del: false }
    const hit = () => rows.filter((r) => q.filters.every((f) => f(r)))
    const api = {
      select: () => api,
      eq: (k, v) => (q.filters.push((r) => r[k] === v), api),
      gte: (k, v) => (q.filters.push((r) => String(r[k]) >= String(v)), api),
      insert: (row) => ((q.insert = row), api),
      update: (patch) => ((q.update = patch), api),
      delete: () => ((q.del = true), api),
      maybeSingle: async () => ({ data: hit()[0] || null, error: null }),
      then: (done) => {
        if (q.insert) rows.push({ ...q.insert })
        else if (q.update) hit().forEach((r) => Object.assign(r, q.update))
        else if (q.del) hit().forEach((r) => rows.splice(rows.indexOf(r), 1))
        done({ data: q.insert || q.update || q.del ? null : hit(), error: null })
      },
    }
    return api
  }
  return { from }
}

const client = { id: CID, name: 'Northside Heating & Air', archived: false }
const seed = () => ({
  clients: [client, { id: OTHER, name: 'Oak Street Plumbing', archived: false }],
  ghl_build_jobs: [],
  ghl_location_links: [],
  ghl_location_tokens: [],
  call_sync_state: [{ client_id: CID, source: 'ghl', calls_source: 'no_location', last_synced_at: '2026-12-26T08:00:00.000Z', last_error: null }],
  bot_actions: [],
})

const openKey = { can_act: false, act_limits: {} }
const handsKey = { can_act: true, act_limits: { ghl_job: true } }
const noTick = { can_act: true, act_limits: {} }

{
  const tables = seed()
  tables.ghl_location_tokens = [{ client_id: CID, location_id: LOC, token: 'saved-location-secret-must-not-leak' }]
  const read = await ghlQueueActions({ supabase: fakeDb(tables), action: 'ghl_location', body: {}, bot: 'Grok Bot 2.0', key: openKey, client })
  check('ANY OPEN KEY READS THE LOCATION, token_saved is true or false, and the token is not returned', [
    read.status,
    read.body.location_id,
    read.body.from,
    read.body.token_saved,
    read.body.call_sync.calls_source,
    JSON.stringify(read.body).includes('saved-location-secret-must-not-leak'),
    tables.bot_actions.length,
  ], [200, LOC, 'token', true, 'no_location', false, 0])
}

{
  const tables = seed()
  const refused = await ghlQueueActions({
    supabase: fakeDb(tables),
    action: 'link_ghl_location',
    body: { location_id: LOC, why: 'Nightly calls.' },
    bot: 'Grok Bot 2.0',
    key: openKey,
    client,
  })
  check('HANDS OFF CANNOT LINK A LOCATION', [refused.status, /Let it act on its own/.test(refused.body.error), tables.ghl_location_links.length, tables.bot_actions.length], [403, true, 0, 0])
}

{
  const tables = seed()
  const refused = await ghlQueueActions({
    supabase: fakeDb(tables),
    action: 'link_ghl_location',
    body: { location_id: LOC, why: 'Nightly calls.' },
    bot: 'Grok Bot 2.0',
    key: noTick,
    client,
  })
  check('THE TICK IS OFF: a real link is refused and nothing is written', [refused.status, refused.body.you_may, tables.ghl_location_links.length, tables.bot_actions.length], [403, { update_ghl_job: false }, 0, 0])
}

{
  const tables = seed()
  const dry = await ghlQueueActions({
    supabase: fakeDb(tables),
    action: 'link_ghl_location',
    body: { location_id: LOC, why: 'Nightly calls.', dry_run: true },
    bot: 'Grok Bot 2.0',
    key: handsKey,
    client,
  })
  check('DRY RUN WRITES NOTHING AND DOES NOT COUNT', [dry.status, dry.body.dry_run, dry.body.location_id, tables.ghl_location_links.length, tables.bot_actions.length], [200, true, LOC, 0, 0])
}

{
  const tables = seed()
  const saved = await ghlQueueActions({
    supabase: fakeDb(tables),
    action: 'link_ghl_location',
    body: { location_id: LOC, why: 'Nightly calls.' },
    bot: 'Grok Bot 2.0',
    key: handsKey,
    client,
  })
  const row = tables.bot_actions[0]
  const putBack = undoOf(row)
  check('A REAL LINK IS WRITTEN, LOGGED, COUNTED, AND CAN BE PUT BACK', [
    saved.status,
    saved.body.location_id,
    tables.ghl_location_links[0] && tables.ghl_location_links[0].location_id,
    row && row.kind,
    row && row.before,
    row && row.after,
    spendsAChange(row),
    putBack && putBack.rpc,
    putBack && putBack.args.p_location_id,
    putBack && putBack.args.p_expect_location_id,
  ], [200, LOC, LOC, 'ghl_location', { location_id: null }, { location_id: LOC }, true, 'ghl_location_restore', '', LOC])

  const again = await ghlQueueActions({
    supabase: fakeDb(tables),
    action: 'link_ghl_location',
    body: { location_id: LOC, why: 'Nightly calls.' },
    bot: 'Grok Bot 2.0',
    key: handsKey,
    client,
  })
  check('THE SAME LINK AGAIN WRITES NOTHING AND DOES NOT COUNT', [again.status, again.body.already, tables.bot_actions.length, tables.ghl_location_links.length], [200, true, 1, 1])

  tables.ghl_location_links.push({ client_id: OTHER, location_id: LOC2, linked_by: 'staff' })
  const clash = await ghlQueueActions({
    supabase: fakeDb(tables),
    action: 'link_ghl_location',
    body: { location_id: LOC2, why: 'Nightly calls.' },
    bot: 'Grok Bot 2.0',
    key: handsKey,
    client,
  })
  check('A LOCATION ALREADY ON ANOTHER CLIENT IS REFUSED AND NAMES THEM', [clash.status, clash.body.error, tables.ghl_location_links.find((r) => r.client_id === CID).location_id], [400, 'That location id is already linked to Oak Street Plumbing.', LOC])

  const gone = await ghlQueueActions({
    supabase: fakeDb(tables),
    action: 'link_ghl_location',
    body: { do: 'unlink', why: 'Wrong sub-account.' },
    bot: 'Grok Bot 2.0',
    key: handsKey,
    client,
  })
  check('UNLINK DELETES THE ROW AND CAN BE PUT BACK', [
    gone.status,
    gone.body.location_id,
    tables.ghl_location_links.filter((r) => r.client_id === CID).length,
    undoOf(tables.bot_actions.at(-1)).args.p_location_id,
  ], [200, null, 0, LOC])
}

{
  const tables = seed()
  tables.ghl_build_jobs = [{ client_id: CID, location_id: LOC2 }]
  const blocked = await ghlQueueActions({
    supabase: fakeDb(tables),
    action: 'link_ghl_location',
    body: { location_id: LOC, why: 'Nightly calls.' },
    bot: 'Grok Bot 2.0',
    key: handsKey,
    client,
  })
  check('A BUILD JOB WITH A DIFFERENT LOCATION IS REFUSED', [blocked.status, /update_ghl_job/.test(blocked.body.error), tables.ghl_location_links.length], [400, true, 0])
}

const door = readFileSync(new URL('../supabase/functions/bot-door/ghlQueueActions.js', import.meta.url), 'utf8')
check('the write uses the same tick as update_ghl_job and never selects a token', [
  /powers\.ghl_job/.test(door),
  /you_may: \{ update_ghl_job:/.test(door),
  /from\('ghl_location_tokens'\)\.select\('client_id, location_id'\)/.test(door),
  /select\([^)]*\btoken\b/.test(door),
], [true, true, true, false])

console.log(failures === 0 ? '\nAll GHL location checks pass' : `\n${failures} FAILED`)
process.exit(failures ? 1 : 0)
