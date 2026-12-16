// The GoHighLevel build queue: the packet, the Slack line, the status
// changes, and the SQL the form submit runs.
//
// Run: node scripts/check-ghl-queue.mjs

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { enqueuePlan, filterGhlJobs, GHL_PACKET_FIELDS, ghlReadiness, ghlSlackText, judgeGhlUpdate, scrubEin } from '../src/lib/ghlQueue.js'
import { automaticStage, boardRow, ghlBuilding, ghlReady } from '../src/lib/onboardingStage.js'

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

const EIN = '12-3456789'
const row = {
  legal_business_name: 'Oak Street Plumbing LLC',
  ein: EIN,
  main_phone: '512-555-0100',
  website_url: 'https://oak.example',
  ein_last4: '6789',
}
const labels = ghlReadiness(row)
const labelText = JSON.stringify(labels)
check('readiness is labels, and the tax id is a label with no digits', [
  labels.ready.includes('legal name'),
  labels.ready.includes('tax id'),
  labels.ready.includes('main phone'),
  labels.ready.includes('website'),
  labels.missing.includes('street'),
  labelText.includes(EIN),
  labelText.includes('6789'),
  labelText.includes('512-555-0100'),
  labelText.includes('oak.example'),
], [true, true, true, true, true, false, false, false, false])

check('a last-4 already on the row still counts as the tax id, without showing it', [
  ghlReadiness({ ein_last4: '6789' }).ready.includes('tax id'),
  JSON.stringify(ghlReadiness({ ein_last4: '6789' })).includes('6789'),
], [true, false])

const slack = ghlSlackText({
  name: 'Oak 12-3456789 Plumbing',
  plan: '$1,500 plan',
  ready: labels.ready,
  missing: labels.missing,
  url: 'https://crm.workingclassgroup.com/client/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
  source: 'intake',
})
check('the Slack line names the client, the labels and the CRM link, and drops the tax id', [
  slack.includes('Oak'),
  slack.includes('tax id'),
  slack.includes('$1,500 plan'),
  slack.includes('https://crm.workingclassgroup.com/client/'),
  slack.includes(EIN),
  slack.includes('6789'),
  slack.includes('/onboarding/'),
], [true, true, true, true, false, false, false])

check('a form link and a token are not posted', [
  ghlSlackText({ name: 'Oak', url: 'https://example.com/onboarding/secrettoken' }).includes('secrettoken'),
  ghlSlackText({ name: 'Oak', url: 'https://example.com/join/secrettoken' }).includes('secrettoken'),
], [false, false])

const queued = { client_id: 'c1', status: 'queued', owner: null, blocked_reason: null, location_id: null }
check('a second submit reuses the job', [enqueuePlan(null, 'intake').create, enqueuePlan(queued, 'ghl').create, enqueuePlan(null, 'other').create], [true, false, false])

check('claim, built, blocked and location follow one set of rules', [
  judgeGhlUpdate(queued, { do: 'claim', actor: 'Grok Bot 2.0' }).next,
  judgeGhlUpdate({ ...queued, status: 'in_progress', owner: 'Grok Bot 2.0' }, { do: 'claim', actor: 'Grok Bot 2.0' }).already,
  judgeGhlUpdate(queued, { do: 'blocked', reason: 'Waiting on the website' }).next.status,
  judgeGhlUpdate(queued, { do: 'blocked', reason: 'no' }).error,
  judgeGhlUpdate(queued, { do: 'blocked', reason: 'password is hunter2' }).error,
  judgeGhlUpdate(queued, { do: 'location', locationId: 've9EPM428h8vShlRW1KT' }).next.location_id,
  judgeGhlUpdate(queued, { do: 'location', locationId: 'not valid' }).error ? true : false,
  judgeGhlUpdate({ ...queued, status: 'built', location_id: 've9EPM428h8vShlRW1KT' }, { do: 'built', locationId: 've9EPM428h8vShlRW1KT' }).already,
], [
  { status: 'in_progress', owner: 'Grok Bot 2.0', blocked_reason: null, location_id: null, step: 'in_progress' },
  true,
  'blocked',
  'Say why it is blocked, in a few words.',
  'That looks like a password or code. Leave it out.',
  've9EPM428h8vShlRW1KT',
  true,
  true,
])

check('a tax id typed into a reason is scrubbed before it is stored', [
  scrubEin('EIN 12-3456789 on the form'),
  judgeGhlUpdate(queued, { do: 'blocked', reason: 'Waiting on 12-3456789' }).next.blocked_reason,
], ['EIN on the form', 'Waiting on'])

const jobs = [
  { client_id: 'c1', status: 'queued' },
  { client_id: 'c2', status: 'built' },
  { client_id: 'c3', status: 'blocked' },
]
check('open is everything not built', [
  filterGhlJobs(jobs).map((job) => job.client_id),
  filterGhlJobs(jobs, { status: 'built' }).map((job) => job.client_id),
  filterGhlJobs(jobs, { status: 'all', clientId: 'c2' }).map((job) => job.status),
], [['c1', 'c3'], ['c2'], ['built']])

const client = { id: 'c1', name: 'Oak', tier: 1, monthly_fee: 1500, drive_folder_id: 'folder' }
const link = { intake_submitted_at: '2026-12-07T18:00:00Z', access_call_at: '2026-12-12T15:00:00Z' }
check('the job moves the existing stage: claim is Building, built is GHL ready, and a client with no job is unchanged', [
  automaticStage({ client, link, steps: [], ghlJob: { status: 'in_progress' } }),
  ghlBuilding({ ghlJob: { status: 'in_progress' }, steps: [] }),
  automaticStage({ client, link, steps: [{ step_key: 'ghl', status: 'todo' }], ghlJob: { status: 'built' } }),
  ghlReady({ client, link, steps: [], ghlJob: { status: 'built' } }),
  automaticStage({ client, link: { intake_submitted_at: link.intake_submitted_at }, steps: [] }),
  boardRow({ client, link, steps: [{ step_key: 'ghl', status: 'todo' }], ghlJob: { status: 'blocked', blocked_reason: 'Waiting on the website' } }).blocking,
], ['building', true, 'ghl_ready', true, 'form_done', 'GHL blocked: Waiting on the website'])

const sql = read('supabase/ghl-build-queue.sql')
const page = [read('src/pages/OnboardingBoardPage.jsx'), read('src/components/GhlQueuePanel.jsx'), read('src/lib/onboardingBoardStore.js')].join('\n')
const door = read('supabase/functions/bot-door/ghlQueueActions.js')
check('the SQL is additive, staff can read, anon cannot, and the functions pin search_path', [
  /create table if not exists public\.ghl_build_jobs/.test(sql),
  /create table if not exists public\.ghl_build_events/.test(sql),
  /alter table public\.ghl_build_jobs enable row level security/.test(sql),
  /alter table public\.ghl_build_events enable row level security/.test(sql),
  /revoke all on table public\.ghl_build_jobs from public, anon/.test(sql),
  /revoke all on table public\.ghl_build_events from public, anon/.test(sql),
  /grant [^;]*to anon/.test(sql),
  /revoke truncate, references, trigger on table public\.ghl_build_jobs from authenticated, anon/.test(sql),
  /revoke truncate, references, trigger on table public\.ghl_build_events from authenticated, anon/.test(sql),
  /security definer[\s\S]*set search_path = ''/.test(sql),
  /drop table/.test(sql),
  /'ghl'/.test(sql) && /team_digests_kind_check/.test(sql),
], [true, true, true, true, true, true, false, true, true, true, false, true])

check('the form stamps queue one job, the Slack line is labels, and a second submit does nothing', [
  /after insert or update of intake_submitted_at, ghl_submitted_at/.test(sql),
  /on conflict \(client_id\) do nothing/.test(sql),
  /ghl_build_labels/.test(sql),
  /'tax id'/.test(sql),
  /net\.http_post/.test(sql),
  /slack_webhook\(\)/.test(sql),
  /crm\.workingclassgroup\.com\/client\//.test(sql),
  /s\.ein\s*\|\|/.test(sql),
  /exception when others then/.test(sql),
], [true, true, true, true, true, true, true, false, true])

check('the staff page and the door do not email or text a client', [
  page.includes('data-ghl-queue'),
  page.includes("supabase.rpc('ghl_build_apply'"),
  /functions\.invoke|twilio|sendEmail|sendSms|nodemailer/i.test(page),
  /from\('ghl_build_jobs'\)/.test(door),
  /kind: 'ghl_job'/.test(door),
  /you_may\.update_ghl_job|powers\.ghl_job/.test(door),
], [true, true, false, true, true, true])

const revoke = read('supabase/ghl-build-queue-revoke-writes.sql')
check('signed-in users cannot write the build queue tables', /revoke insert, update, delete on public\.ghl_build_jobs, public\.ghl_build_events from authenticated;/.test(revoke), true)

// `text[] || 'legal name'` resolves to anyarray || anyarray. Postgres then
// parses the bare literal as an array and throws 22P02. array_append and a
// ::text cast both keep the literal as one element.
function functionBody(sql, name) {
  return sql.match(new RegExp(`create or replace function public\\.${name}[\\s\\S]*?\\nend \\$\\$;`))?.[0] || ''
}

function untypedArrayAppends(body) {
  return [...body.matchAll(/\b(\w+)\s*:=\s*\1\s*\|\|\s*'([^']*)'(?!\s*::)/g)].map((match) => match[0])
}

function appendsLabel(body, arrayName, label) {
  const quoted = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`array_append\\(\\s*${arrayName}\\s*,\\s*'${quoted}'\\s*\\)`).test(body)
    || new RegExp(`\\b${arrayName}\\s*\\|\\|\\s*'${quoted}'\\s*::\\s*text\\b`).test(body)
}

function textArrayAppendBugs(sql) {
  const code = sql.replace(/--.*$/gm, '')
  const names = new Set([...code.matchAll(/\b(?!returns\b)([A-Za-z_][A-Za-z0-9_]*)\s+text\[\]/g)].map((match) => match[1]))
  return [...names].flatMap((name) => untypedArrayAppends(code).filter((hit) => hit.startsWith(`${name} :=`)))
}

const badSample = "ready text[] := array[]::text[];\n  ready := ready || 'legal name';"
const goodAppend = "ready := array_append(ready, 'legal name');"
const goodCast = "ready := ready || 'legal name'::text;"
check('the append check flags an untyped text[] || literal and allows a typed one', [
  untypedArrayAppends(badSample),
  untypedArrayAppends(goodAppend),
  untypedArrayAppends(goodCast),
  textArrayAppendBugs("ready text[] := '{}';\n  -- ready := ready || 'legal name';\n"),
  textArrayAppendBugs(badSample),
], [["ready := ready || 'legal name'"], [], [], [], ["ready := ready || 'legal name'"]])

const labelsBody = functionBody(sql, 'ghl_build_labels\\(p_client_id uuid\\)')
const submitBody = functionBody(sql, 'ghl_build_on_submit\\(\\)')
const packetLabels = GHL_PACKET_FIELDS.map(([, label]) => label)
check('ghl_build_labels appends every packet label without an untyped array literal', [
  labelsBody.includes('security definer') && /set search_path = ''/.test(labelsBody),
  untypedArrayAppends(labelsBody),
  textArrayAppendBugs(sql),
  packetLabels.filter((label) => !appendsLabel(labelsBody, 'ready', label) || !appendsLabel(labelsBody, 'missing', label)),
  [...labelsBody.matchAll(/array_append\(/g)].length,
], [true, [], [], [], packetLabels.length * 2])

check('a submit failure is logged and still does not undo the form', [
  /exception when others then\n    raise warning 'ghl_build_on_submit failed: %', sqlerrm;\n  end;\n  return new;/.test(submitBody),
  /exception when others then\s+null;/.test(submitBody),
  /security definer/.test(submitBody) && /set search_path = ''/.test(submitBody),
], [true, false, true])

const fix = read('supabase/ghl-build-queue-fix-labels.sql')
const fixRest = fix
  .replace(/create or replace function[\s\S]*?\nend \$\$;/g, '')
  .replace(/--.*$/gm, '')
  .trim()
check('the live fix replaces the same two functions and changes no data', [
  functionBody(fix, 'ghl_build_labels\\(p_client_id uuid\\)') === labelsBody,
  functionBody(fix, 'ghl_build_on_submit\\(\\)') === submitBody,
  fixRest,
  textArrayAppendBugs(fix),
  /\b(grant|revoke|alter|drop|policy)\b/i.test(fix),
], [true, true, '', [], false])

console.log(failures === 0 ? '\nAll GHL queue checks pass' : `\n${failures} FAILED`)
process.exit(failures ? 1 : 0)
