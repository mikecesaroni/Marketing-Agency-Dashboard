// Archive, pause history, and the age_range / frequently_in targeting fix.
// Run: node scripts/check-ad-archive.mjs
import { readFileSync } from 'node:fs'
import { applyCreateAudience, applyUpdate, audienceForCreate, judgeUpdate, settleAgeRange, lockLocationExpansion, ageRangeNote, AGE_RANGE_NOTE, FREQUENTLY_IN_NOTE } from '../supabase/functions/_shared/adSetTargeting.js'
import { ARCHIVE_CANNOT, judgeChange, pauseMarks } from '../supabase/functions/bot-door/handsActions.js'
import { undoOf } from '../src/lib/bots.js'

let failures = 0
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failures += 1
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`)
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`)
}
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')

const widened = { age_min: 18, age_max: 65, age_range: [25, 54], targeting_automation: { advantage_audience: 0, individual_setting: { geo: 1 } } }
const dropped = settleAgeRange(widened)
check('ADVANTAGE OFF, WIDENED AGES COME FROM age_range AND THE FIELD GOES', [dropped.dropped, widened.age_min, widened.age_max, 'age_range' in widened], [true, 25, 54, false])

const kept = { age_min: 30, age_max: 50, age_range: [25, 45], targeting_automation: { advantage_audience: 0 } }
settleAgeRange(kept)
check('A REAL AGE RANGE IS KEPT AND age_range STILL GOES', [kept.age_min, kept.age_max, 'age_range' in kept], [30, 50, false])

const missing = { age_range: [30, 55], targeting_automation: { advantage_audience: 0 } }
settleAgeRange(missing)
check('MISSING AGES ARE TAKEN FROM age_range', [missing.age_min, missing.age_max, 'age_range' in missing], [30, 55, false])

const on = { age_min: 18, age_max: 65, age_range: [25, 54], targeting_automation: { advantage_audience: 1 } }
settleAgeRange(on)
check('ADVANTAGE ON KEEPS age_range', ['age_range' in on, on.age_min], [true, 18])
check('THE NOTE NAMES THE ERROR', [ageRangeNote({ age_range: [25, 54] }, { age_min: 25, targeting_automation: { advantage_audience: 0 } }) === AGE_RANGE_NOTE, /1487079/.test(AGE_RANGE_NOTE), /frequently_in/.test(FREQUENTLY_IN_NOTE)], [true, true, true])

const geo = { geo_locations: { countries: ['US'], location_types: ['frequently_in', 'home'] }, targeting_automation: { advantage_audience: 1, individual_setting: { geo: 1, age: 1 } } }
lockLocationExpansion(geo)
check('GEO EXPANSION GOES OFF AND frequently_in IS NOT SENT', [geo.geo_locations.location_types, geo.targeting_automation], [['home'], { advantage_audience: 1, individual_setting: { geo: 0, age: 1 } }])

const onlyFreq = { geo_locations: { location_types: ['frequently_in'] }, targeting_automation: {} }
lockLocationExpansion(onlyFreq)
check('A LIST THAT WAS ONLY frequently_in IS DROPPED RATHER THAN SENT EMPTY', ['location_types' in onlyFreq.geo_locations, onlyFreq.targeting_automation.individual_setting.geo], [false, 0])

const account = {
  ads: [
    { id: 'a1', name: 'Live', status: 'on' },
    { id: 'a2', name: 'Resting', status: 'paused' },
    { id: 'a4', name: 'Gone', status: 'archived' },
  ],
  ad_sets: [{ id: 's1', name: 'Homeowners', status: 'paused', daily_budget: 30 }],
  campaigns: [{ id: 'c1', name: 'Leads', status: 'paused', daily_budget: 40 }],
}
const limits = { max_budget: 100, max_raise_pct: 20, max_per_day: 40 }
const judged = judgeChange({ do: 'archive', level: 'ad', id: 'a2', why: 'Paused with no leads, freeing a slot under the 50-ad limit.' }, account, limits)
check('ARCHIVE IS ONLY A PAUSED AD, AND IT NEVER DELETES', [judged.patch, judged.before, judged.after, judgeChange({ do: 'archive', level: 'ad', id: 'a1', why: 'On.' }, account, limits).refused, judgeChange({ do: 'archive', level: 'adset', id: 's1', why: 'The set.' }, account, limits).refused, judgeChange({ do: 'archive', level: 'campaign', id: 'c1', why: 'The campaign.' }, account, limits).refused, judgeChange({ do: 'archive', level: 'ad', id: 'a4', why: 'Again.' }, account, limits).refused, judgeChange({ do: 'archive', level: 'ad', id: 'a2' }, account, limits).refused], [{ status: 'ARCHIVED' }, { status: 'paused' }, { status: 'archived' }, 'It has to be paused in Meta before it can be archived. Pause it first. Nothing was changed.', 'Archive is only for an ad. An ad set or a campaign is left as it is.', 'Archive is only for an ad. An ad set or a campaign is left as it is.', 'It is already archived.', 'why is needed, in 500 characters or fewer.'])

const marks = pauseMarks([
  { bot: 'Grok Bot 2.0', kind: 'publish', level: 'ad', object_id: 'a2', status: 'done', after: { status: 'paused' }, why: 'Created paused.', created_at: '2026-11-01T00:00:00.000Z' },
  { bot: 'Grok Bot 2.0', kind: 'pause', level: 'ad', object_id: 'a2', status: 'done', after: { status: 'paused' }, why: 'First pause.', created_at: '2026-12-01T00:00:00.000Z' },
  { bot: 'Night Bot', kind: 'turn_on', level: 'ad', object_id: 'a2', status: 'done', after: { status: 'on' }, why: 'Back on.', created_at: '2026-12-02T00:00:00.000Z' },
  { bot: 'Night Bot', kind: 'set_meta_status', level: 'ad', object_id: 'a2', status: 'done', after: { status: 'paused' }, why: 'Paused again.', created_at: '2026-12-03T00:00:00.000Z' },
  { bot: 'Night Bot', kind: 'pause', level: 'ad', object_id: 'a9', status: 'failed', after: { status: 'paused' }, why: 'No.', created_at: '2026-12-04T00:00:00.000Z' },
])
check('THE LATEST DONE PAUSE WINS, A LATER TURN-ON CLEARS IT, AND A FAILED ONE DOES NOT COUNT', [marks.get('a2'), marks.has('a9')], [{ paused_by: 'Night Bot', paused_at: '2026-12-03T00:00:00.000Z', paused_why: 'Paused again.' }, false])

const archived = { status: 'done', kind: 'archive', level: 'ad', object_id: 'a2', client_id: 'c1', before: { status: 'paused' }, after: { status: 'archived' } }
check('UNDO SAYS META CANNOT UN-ARCHIVE, AND SENDS NOTHING', [undoOf(archived), /cannot un-archive/.test(ARCHIVE_CANNOT)], [{ cannot: true, label: 'Meta cannot un-archive an ad. This stays archived and cannot be put back.' }, true])

const alias = judgeUpdate({ ad_set_id: 's1', advantage_audience: 0, why: 'Off.' })
const same = judgeUpdate({ advantage_audience: 0, targeting_automation: { advantage_audience: 0 } })
const clash = judgeUpdate({ advantage_audience: 0, targeting_automation: { advantage_audience: 1 } })
const bad = judgeUpdate({ advantage_audience: 2 })
const age = judgeUpdate({ advantage_audience: 0, age_min: 25 })
const created = audienceForCreate({ client_id: 'c', name: 'Winter', advantage_audience: 1 })
const createdClash = audienceForCreate({ advantage_audience: 1, targeting_automation: { advantage_audience: 0 } })
const createdAge = audienceForCreate({ location_types: ['home'], age_range: [25, 54] })
check('A TOP-LEVEL advantage_audience IS THE NESTED FIELD', [alias.advantage_audience, same.advantage_audience, /disagree/.test(clash.error), /0 or 1/.test(bad.error), /age_min/.test(age.error), created.advantage_audience, /disagree/.test(createdClash.error), /age_range/.test(createdAge.error)], [0, 0, true, true, true, 1, true, true])

const offBool = judgeUpdate({ advantage_audience: false })
const onBool = audienceForCreate({ advantage_audience: true })
const boolSame = judgeUpdate({ advantage_audience: false, targeting_automation: { advantage_audience: 0 } })
const boolClash = judgeUpdate({ advantage_audience: false, targeting_automation: { advantage_audience: true } })
check('advantage_audience true AND false ARE 1 AND 0', [offBool.advantage_audience, onBool.advantage_audience, boolSame.advantage_audience, /disagree/.test(boolClash.error)], [0, 1, 0, true])

const broad = { age_min: 32, age_max: 65, targeting_automation: { advantage_audience: 1, individual_setting: { geo: 1 } }, geo_locations: { countries: ['US'], location_types: ['home', 'recent'] } }
const copied = JSON.parse(JSON.stringify(broad))
const copiedResult = applyCreateAudience(copied, {})
const keptAge = JSON.parse(JSON.stringify(broad))
const keptResult = applyCreateAudience(keptAge, { advantage_audience: false })
const turnedOn = { age_min: 28, age_max: 60, targeting_automation: { advantage_audience: 0 } }
const turnedResult = applyCreateAudience(turnedOn, { advantage_audience: true })
const updatedOff = applyUpdate(JSON.parse(JSON.stringify(broad)), { advantage_audience: 0 })
const updatedOn = applyUpdate(JSON.parse(JSON.stringify(broad)), { location_types: ['home'] })
check('ADVANTAGE ON CLAMPS age_min ABOVE 25, AND false KEEPS IT', [
  copied.age_min, copiedResult.age_min_clamped, copied.targeting_automation.advantage_audience,
  keptAge.age_min, keptAge.targeting_automation.advantage_audience, keptResult.age_min_clamped,
  turnedOn.age_min, turnedOn.targeting_automation.advantage_audience, turnedResult.age_min_clamped,
  updatedOff.targeting.age_min, updatedOff.targeting.targeting_automation.advantage_audience, updatedOff.age_min_clamped,
  updatedOn.targeting.age_min, updatedOn.targeting.targeting_automation.advantage_audience, updatedOn.age_min_clamped,
], [25, { from: 32, to: 25 }, 1, 32, 0, undefined, 25, 1, { from: 28, to: 25 }, 32, 0, null, 25, 1, { from: 32, to: 25 }])

const panel = read('src/components/BotsPanel.jsx')
const store = read('src/lib/botsStore.js')
const undoFn = store.slice(store.indexOf('export async function undoBotAction'), store.indexOf('export async function listProposals'))
check('THE TEAM PAGE SHOWS THE SENTENCE INSTEAD OF A BUTTON, AND UNDO DOES NOT CALL META', [panel.includes('data-bot-undo-blocked'), panel.includes('data-bot-undo'), undoFn.indexOf('undo.cannot') < undoFn.indexOf('functions.invoke'), /if \(undo\.cannot\) throw new Error/.test(undoFn)], [true, true, true, true])

console.log(failures ? `\n${failures} FAILED` : '\nAll ad archive checks pass')
process.exit(failures ? 1 : 0)
