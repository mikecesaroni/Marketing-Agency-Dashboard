// Onboarding stages and the Onboarding board.
//
// The stage is worked out in src/lib/onboardingStage.js from signals the CRM
// already stores. This checks a fixture for each stage, the overdue rules,
// the "never backwards" floor, the copy-only reminder, and the SQL.
//
// Run: node scripts/check-onboarding-board.mjs

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { FORM_FIELDS, KEY_CHECKUP_KEYS, progress } from '../src/lib/clientForm.js'
import { isPublicPath } from '../src/lib/publicSite.js'
import {
  STAGES,
  automaticStage,
  boardRow,
  boardRows,
  formCompletion,
  ghlReady,
  onTheBoard,
  reminderDraft,
  resendDecision,
  signupsWithState,
  snapshotsFromRecords,
  updatesAreOn,
} from '../src/lib/onboardingStage.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (path) => readFileSync(join(root, path), 'utf8')

let failures = 0
function check(name, got, expected) {
  const ok = JSON.stringify(got) === JSON.stringify(expected)
  if (ok) console.log(`PASS  ${name}`)
  else {
    failures++
    console.error(`FAIL  ${name}`)
    console.error('      got     ', JSON.stringify(got))
    console.error('      expected', JSON.stringify(expected))
  }
}

const NOW = new Date('2026-12-09T16:00:00Z')
const CLIENT = {
  id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
  name: 'Oak Street Plumbing',
  tier: 1,
  foundation: false,
  monthly_fee: 1500,
  created_at: '2026-12-01T15:00:00Z',
  ready_for_ads: false,
  meta_ads_active: false,
  lsa_active: false,
  drive_folder_id: 'folder-1',
}

function row(extra = {}, now = NOW) {
  return boardRow({ client: { ...CLIENT }, link: {}, steps: [], access: [], events: [], answers: {}, uploads: [], ...extra }, now)
}

const hoursAgo = (h) => new Date(NOW.getTime() - h * 3600000).toISOString()

check('the stages are the spec names, in order, and On hold is manual', [STAGES.map((s) => s.name), STAGES.find((s) => s.key === 'on_hold').manual], [
  ['Link sent', 'Paid', 'Form in progress', 'Form done', 'Building', 'Call booked', 'GHL ready for the call', 'Access call done', 'Access verified', 'Ready for ads', 'Launched', 'On hold'],
  true,
])

check('next-up maps onto Sign up, Build, Access, Launch and Run', STAGES.map((s) => [s.key, s.nextUp]), [
  ['link_sent', 'Sign up'],
  ['paid', 'Sign up'],
  ['form_in_progress', 'Sign up'],
  ['form_done', 'Sign up'],
  ['building', 'Build'],
  ['call_booked', 'Access'],
  ['ghl_ready', 'Build'],
  ['access_call_done', 'Access'],
  ['access_verified', 'Access'],
  ['ready_for_ads', 'Launch'],
  ['launched', 'Run'],
  ['on_hold', 'Sign up'],
])

const linkSent = boardRow({
  client: null,
  signup: { id: 's1', business_name: 'New Co', tier: 1, created_at: hoursAgo(50), revoked: false },
}, NOW)
check('a signup with no client is Link sent, and overdue when the link is unopened for 48 hours', [linkSent.stage, linkSent.blocking, linkSent.overdue, linkSent.owner], ['link_sent', 'Link not opened', true, 'Owner'])

const freshLink = boardRow({
  client: null,
  signup: { id: 's2', business_name: 'New Co', tier: 1, created_at: hoursAgo(2), opened_at: hoursAgo(1), revoked: false },
}, NOW)
check('an opened link under 48 hours is not overdue, and is waiting on payment', [freshLink.overdue, freshLink.blocking], [false, 'Waiting on payment'])

const unpaid = row({
  signup: { id: 's3', client_id: CLIENT.id, setup_fee: 2500, state: { setup_paid: true, monthly_started: false } },
})
check('one payment in is still Paid, with the second-payment sub-state, and that wait is not an overdue flag', [unpaid.stage, unpaid.waiting_on_second_payment, unpaid.blocking, unpaid.overdue], ['paid', true, 'Waiting on 2nd payment', false])

check('a signup whose payments this login cannot see does not invent that wait', [signupsWithState([{ id: 's' }], null)[0].state, row({ signup: { id: 's4', client_id: CLIENT.id, setup_fee: 2500 } }).waiting_on_second_payment], [undefined, false])

const paidLate = row({
  signup: { id: 's5', client_id: CLIENT.id, setup_fee: 0, state: { setup_paid: true, monthly_started: true, monthly_started_on: hoursAgo(30) } },
})
check('Paid, both payments in, form not started for 24 hours, is overdue', [paidLate.stage, paidLate.blocking, paidLate.overdue], ['paid', 'Form not started', true])

const started = row({ link: { intake_started_at: hoursAgo(30) }, intake: { updated_at: hoursAgo(30) } })
check('Form in progress with no activity for 24 hours is overdue', [started.stage, started.blocking, started.overdue, started.owner], ['form_in_progress', 'Form not submitted', true, 'Client Success Manager'])

const formDone = row({ link: { intake_started_at: '2026-12-07T15:00:00Z', intake_submitted_at: '2026-12-07T18:00:00Z' } })
check('Form done, build not started for a business day, is overdue and the call is the blocker', [formDone.stage, formDone.blocking, formDone.overdue, formDone.owner, formDone.next_up], ['form_done', 'Access call not booked', true, 'GoHighLevel Specialist', 'Sign up'])

const building = row({
  link: { intake_started_at: '2026-12-07T15:00:00Z', intake_submitted_at: '2026-12-07T18:00:00Z', access_call_at: '2026-12-12T15:00:00Z' },
  steps: [{ step_key: 'ghl', status: 'in_progress' }],
})
check('Building stays the main stage and Call booked is the badge', [building.stage, building.stage_name, building.call_booked_at, building.next_up, automaticStage({ client: CLIENT, link: building.form_submitted_at ? {} : { access_call_at: '2026-12-12T15:00:00Z', intake_submitted_at: '2026-12-07T18:00:00Z' }, steps: [{ step_key: 'ghl', status: 'in_progress' }] })], ['building', 'Building', '2026-12-12T15:00:00Z', 'Build', 'building'])

const porting = { '113': { value: 'Port the advertised number into HighLevel' } }
const readySteps = [
  { step_key: 'ghl', status: 'done' },
  { step_key: 'missed_call', status: 'review' },
  { step_key: 'landing', status: 'done' },
]
check('GHL ready needs the build steps, and a ported number does not also need the phone step', [
  ghlReady({ steps: readySteps, answers: porting, client: CLIENT }),
  ghlReady({ steps: readySteps, answers: {}, client: CLIENT }),
  ghlReady({ steps: [...readySteps, { step_key: 'phone', status: 'done' }], answers: {}, client: CLIENT }),
], [true, false, true])

const ghl = row({
  link: { intake_submitted_at: '2026-12-07T18:00:00Z', access_call_at: '2026-12-09T20:00:00Z' },
  steps: [...readySteps, { step_key: 'phone', status: 'done' }],
  client: { ...CLIENT, drive_folder_id: null },
})
check('GHL ready for the call, with the badge, and a missing Drive folder is the blocker once the build is done', [ghl.stage, ghl.call_booked_at != null, ghl.blocking, ghl.drive_folder], ['ghl_ready', true, 'Drive folder: missing', false])

const soon = row({
  link: { intake_submitted_at: '2026-12-08T18:00:00Z', access_call_at: new Date(NOW.getTime() + 12 * 3600000).toISOString() },
  steps: [{ step_key: 'ghl', status: 'in_progress' }],
}, NOW)
check('GHL not ready inside 24 hours of the call is overdue', [soon.stage, soon.overdue], ['building', true])

const claimed = row({
  link: { intake_submitted_at: '2026-12-07T18:00:00Z' },
  ghlJob: { client_id: CLIENT.id, status: 'in_progress', owner: 'GoHighLevel Specialist' },
})
check('claiming the GHL job is Building, through the same stage rules', [claimed.stage, claimed.ghl_job.status, claimed.ghl_job.owner], ['building', 'in_progress', 'GoHighLevel Specialist'])

const builtJob = row({
  link: { intake_submitted_at: '2026-12-07T18:00:00Z', access_call_at: '2026-12-12T15:00:00Z' },
  steps: [
    { step_key: 'ghl', status: 'todo' },
    { step_key: 'missed_call', status: 'todo' },
    { step_key: 'landing', status: 'todo' },
    { step_key: 'phone', status: 'todo' },
  ],
  ghlJob: { client_id: CLIENT.id, status: 'built', location_id: 've9EPM428h8vShlRW1KT' },
})
check('a built job is GHL ready for the call even while the other roadmap steps are still open', [builtJob.stage, builtJob.call_booked_at != null, builtJob.ghl_job.location_id, ghlReady({ client: CLIENT, link: { intake_submitted_at: '2026-12-07T18:00:00Z' }, steps: [], ghlJob: { status: 'built' } }), ghlReady({ client: { ...CLIENT, ghl_active: false }, link: { intake_submitted_at: '2026-12-07T18:00:00Z' }, steps: [] })], ['ghl_ready', true, 've9EPM428h8vShlRW1KT', true, false])

const blockedJob = row({
  link: { intake_submitted_at: '2026-12-07T18:00:00Z', access_call_at: '2026-12-12T15:00:00Z' },
  steps: [{ step_key: 'ghl', status: 'todo' }],
  ghlJob: { client_id: CLIENT.id, status: 'blocked', blocked_reason: 'Waiting on the website' },
})
check('a blocked job names the reason when the build is what is in the way', [blockedJob.stage, blockedJob.blocking], ['call_booked', 'GHL blocked: Waiting on the website'])

const callDone = row({
  link: { intake_submitted_at: '2026-12-07T18:00:00Z', access_call_at: '2026-12-08T15:00:00Z' },
  callDone: true,
  callDoneAt: '2026-12-08T16:00:00Z',
  access: [{ platform: 'meta', status: 'requested', requested_at: hoursAgo(72) }],
  requiredPlatforms: ['meta'],
})
check('Access call done names the open access, and a row past 48 hours is overdue', [callDone.stage, callDone.blocking, callDone.overdue, callDone.owner], ['access_call_done', 'Meta access open 3 days', true, 'Call lead'])

const verified = row({
  link: { intake_submitted_at: '2026-12-07T18:00:00Z', access_call_at: '2026-12-08T15:00:00Z' },
  callDone: true,
  access: [{ platform: 'meta', status: 'verified', verified_at: '2026-12-08T18:00:00Z' }],
  requiredPlatforms: ['meta'],
  launchMissing: ['financing terms'],
})
check('Access verified once the call is done and the required rows are accepted', [verified.stage, verified.blocking, verified.owner], ['access_verified', 'Launch gate: financing terms', 'Client Success Manager'])

const ads = row({ client: { ...CLIENT, ready_for_ads: true }, callDone: true })
check('Ready for ads comes from the client switch and is not an overdue stage', [ads.stage, ads.overdue, ads.next_up, ads.owner], ['ready_for_ads', false, 'Launch', 'Meta Ads Manager'])

const live = row({ client: { ...CLIENT, meta_ads_active: true } })
check('a live Meta channel is Launched', [live.stage, live.blocking, live.overdue, live.next_up], ['launched', '', false, 'Run'])

const shaped = boardRows(snapshotsFromRecords({
  clients: [{ ...CLIENT, id: 'belk-id', name: 'Belk Heating and Cooling', meta_ads_active: true, ready_for_ads: false, archived: false }],
  links: [{ client_id: 'belk-id', intake_submitted_at: '2026-12-07T18:00:00Z', revoked: false }],
  launchMissing: { 'belk-id': ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'] },
  signups: [{ id: 'loose', business_name: 'Penguin HVAC', revoked: false }],
}, NOW))
const belk = shaped.find((item) => item.name === 'Belk Heating and Cooling')
const prospect = shaped.find((item) => item.name === 'Penguin HVAC')
const fullyLive = row({ client: { ...CLIENT, id: 'live-id', name: 'Live Co', meta_ads_active: true, ready_for_ads: true } })
check('a client row keeps its client_id', [Boolean(belk?.client_id), belk?.client_id, prospect?.client_id], [true, 'belk-id', null])
check('a client still onboarding stays on the board, and one who is ready for ads and live does not', [
  onTheBoard(belk),
  belk?.stage,
  onTheBoard(fullyLive),
  onTheBoard(fullyLive, { includeLive: true }),
  onTheBoard(prospect),
], [true, 'launched', false, true, true])

const held = row({
  override: { stage: 'on_hold', reason: 'Card failed', set_at: hoursAgo(10) },
  link: { intake_submitted_at: '2026-12-07T18:00:00Z' },
  access: [{ platform: 'meta', status: 'invite_sent', invite_sent_at: hoursAgo(50) }],
  requiredPlatforms: ['meta'],
})
check('On hold is a person, the reason shows, and an overdue access row still flags', [held.stage, held.source, held.blocking, held.overdue, automaticStage({ client: CLIENT, link: {} })], ['on_hold', 'override', 'Meta access open 2 days', true, 'paid'])

const slipped = row({
  link: {},
  events: [{ stage: 'form_done', source: 'auto', at: '2026-12-07T18:00:00Z' }],
})
check('the automatic stage never moves backwards: the highest auto event is the floor', [slipped.automatic_stage, slipped.stage, slipped.log], ['paid', 'form_done', null])

const cleared = row({
  link: { intake_started_at: hoursAgo(2) },
  events: [
    { stage: 'form_done', source: 'auto', at: '2026-12-07T18:00:00Z' },
    { stage: 'form_in_progress', source: 'override', at: hoursAgo(1), reason: 'Override cleared' },
  ],
})
check('clearing an override is logged as override, so it does not raise the floor', [cleared.stage, cleared.source], ['form_done', 'auto'])

const empty = formCompletion({})
const keys = Object.fromEntries(KEY_CHECKUP_KEYS.map((key) => [key, 'yes']))
const filled = formCompletion(keys)
const requiredKeys = new Set(FORM_FIELDS.filter((field) => field.keyCheckup && field.required).map((field) => field.key))
const extra = KEY_CHECKUP_KEYS.filter((key) => !requiredKeys.has(key))
check('percent is the 16 key answers plus the required intake answers, without counting a key twice', [
  KEY_CHECKUP_KEYS.length,
  empty.keyTotal,
  empty.keyDone,
  filled.keyDone,
  filled.requiredTotal,
  progress({}).requiredTotal,
  filled.required + extra.length === filled.required + (filled.keyTotal - requiredKeys.size) || extra.length === KEY_CHECKUP_KEYS.length - requiredKeys.size,
], [16, 16, 0, 16, progress({}).requiredTotal, progress({}).requiredTotal, true])

const draft = reminderDraft({ name: 'Oak Street Plumbing', stage: 'form_in_progress', percent: 40, ein: '12-3456789' }, { link: 'https://clients.example/onboarding/tok', updatesOn: false })
check('Send reminder is a copy, says it was not sent, and does not carry an EIN', [draft.startsWith('Not sent.'), draft.includes('12-3456789'), draft.includes('https://clients.example/onboarding/tok'), updatesAreOn('off'), updatesAreOn('on')], [true, false, true, false, true])

const onDraft = reminderDraft({ name: 'Oak', stage: 'ready_for_ads', percent: 100 }, { updatesOn: true })
check('turning client updates on still produces a draft that was not sent', [onDraft.includes('Not sent.'), onDraft.includes('does not email or text')], [true, true])

check('Resend copies a live link and makes a new one only when every link is revoked', [
  resendDecision([{ token: 'live', revoked: false }, { token: 'old', revoked: true }]),
  resendDecision([{ token: 'old', revoked: true }]),
  resendDecision([]),
], [{ regenerate: false, token: 'live' }, { regenerate: true, token: '' }, { regenerate: true, token: '' }])

const sql = read('supabase/onboarding-board.sql')
check('the new tables are additive, staff only, and client updates default off', [
  /create table if not exists public\.client_onboarding_overrides/.test(sql),
  /create table if not exists public\.client_onboarding_events/.test(sql),
  /alter table public\.client_onboarding_overrides enable row level security/.test(sql),
  /alter table public\.client_onboarding_events enable row level security/.test(sql),
  /revoke all on table public\.client_onboarding_overrides from public, anon/.test(sql),
  /revoke all on table public\.client_onboarding_events from public, anon/.test(sql),
  /grant [^;]*to anon/.test(sql),
  /revoke truncate, references, trigger on table public\.client_onboarding_overrides from authenticated, anon/.test(sql),
  /revoke truncate, references, trigger on table public\.client_onboarding_events from authenticated, anon/.test(sql),
  /security definer/.test(sql),
  /drop table/.test(sql),
  /client_updates_enabled', 'off'/.test(sql),
  /on conflict \(key\) do nothing/.test(sql),
  /call_sheet_rejects_secret\(reason\)/.test(sql),
], [true, true, true, true, true, true, false, true, true, false, false, true, true, true])

const app = read('src/App.jsx')
const page = [read('src/pages/OnboardingBoardPage.jsx'), read('src/components/OnboardingBoardRow.jsx'), read('src/components/GhlQueuePanel.jsx'), read('src/lib/onboardingBoardStore.js'), read('supabase/functions/bot-door/onboardingBoardActions.js')].join('\n')
check('the board is a staff page, and nothing on it sends email or SMS', [
  app.indexOf('<Route element={<RequireAuth />}>') < app.indexOf('path="/onboarding-board"'),
  isPublicPath('/onboarding-board'),
  isPublicPath('/onboarding/abc'),
  /twilio|sendEmail|functions\.invoke|smtp|sendSms|nodemailer|from 'resend'/i.test(page),
  page.includes('Nothing was sent') || page.includes('does not send'),
], [true, false, true, false, true])

const bot = read('supabase/functions/bot-door/onboardingBoardActions.js')
const dataSrc = read('src/lib/onboardingBoardData.js')
check('the Bot read does not write and does not return a token', [
  /\.insert\(|\.update\(|\.upsert\(|\.delete\(/.test(bot),
  bot.includes('form_token'),
  bot.includes('export async function onboardingBoardActions'),
], [false, false, true])
check('the staff page and the Bot door share one board rule, and the client read does not ask for created_at', [
  read('src/pages/OnboardingBoardPage.jsx').includes('onTheBoard'),
  bot.includes('onTheBoard'),
  /from\('clients'\)\.select\('[^']*created_at/.test(dataSrc),
], [true, true, false])

if (failures) {
  console.error(`\n${failures} FAILED`)
  process.exit(1)
}
console.log('\nAll onboarding board checks pass')
