// The access tracker and the launch-gate array append.
//
// Run: node scripts/check-access-tracker.mjs
//
// The page and supabase/access-tracker.sql have to name the same platforms
// and the same gaps. Overdue is computed, so the boundary is tested here:
// exactly 48 hours is not overdue.

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { containsSecret, launchGateMissing, sheetProgress } from '../src/lib/callSheet.js'
import {
  ACCESS_GATE_MESSAGES,
  ACCESS_OVERDUE_MS,
  ACCESS_PLATFORMS,
  ACCESS_STATUSES,
  accessGateMissing,
  accessOverdue,
  accessWriteRow,
  overdueAccessItems,
  rejectsSecret,
  requiredAccessPlatforms,
} from '../src/lib/accessTracker.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (path) => readFileSync(join(root, path), 'utf8')

let failures = 0
function check(name, cond, detail = '') {
  if (cond) console.log(`PASS  ${name}`)
  else {
    failures++
    console.error(`FAIL  ${name}${detail ? ` — ${detail}` : ''}`)
  }
}

function same(left, right) {
  return JSON.stringify(left) === JSON.stringify(right)
}

const keys = (client, extra) => requiredAccessPlatforms(client, extra)

check('seven platforms, in gate order', same(ACCESS_PLATFORMS.map((platform) => platform.key), ['meta', 'google_ads', 'google_lsa', 'gbp', 'website_dns', 'gohighlevel', 'lc_phone']))
check('five statuses, in step order', same(ACCESS_STATUSES.map((status) => status.key), ['not_started', 'requested', 'invite_sent', 'accepted', 'verified']))

check('no channel data requires Meta, Business Profile, GoHighLevel and the website', same(keys({}), ['meta', 'gbp', 'website_dns', 'gohighlevel']))
check('tier 2 requires Meta, Google Ads, LSA, Business Profile, the website and GoHighLevel', same(keys({ tier: 2 }), ['meta', 'google_ads', 'google_lsa', 'gbp', 'website_dns', 'gohighlevel']))
check('a $3,500 fee is tier 3 and requires the same', same(keys({ monthly_fee: 3500 }), keys({ tier: 3 })))
check('Maintenance on Meta does not require Google', same(keys({ tier: 1, meta_ad_account_id: 'act_1' }), ['meta', 'website_dns', 'gohighlevel']))
check(
  'a stray Google id on Maintenance-on-Meta still does not require Google Ads',
  same(keys({ tier: 1, meta_ad_account_id: 'act_1', google_ads_customer_id: '123-456-7890' }), ['meta', 'website_dns', 'gohighlevel'])
)
check(
  'Maintenance whose one channel is Google requires Google Ads, not Meta',
  same(keys({ tier: 1, google_ads_customer_id: '1234567890' }), ['google_ads', 'website_dns', 'gohighlevel'])
)
check(
  'that Google-only client with Local Services live also requires LSA',
  same(keys({ tier: 1, google_ads_customer_id: '1234567890', lsa_active: true }), ['google_ads', 'google_lsa', 'website_dns', 'gohighlevel'])
)
check(
  'The Foundation requires Meta, LSA, Business Profile, the website and GoHighLevel',
  same(keys({ foundation: true }), ['meta', 'google_lsa', 'gbp', 'website_dns', 'gohighlevel'])
)
check(
  'The Foundation with a Google Ads id also requires Google Ads',
  same(keys({ foundation: true, google_ads_customer_id: '999' }), ['meta', 'google_ads', 'google_lsa', 'gbp', 'website_dns', 'gohighlevel'])
)

const port = { answers: { 113: { value: 'Port the advertised number into HighLevel' } } }
const forward = { answers: { 113: { value: { phone_plan: 'New tracking number that forwards' } } } }
const keep = { answers: { 113: { value: 'Keep as-is' } } }
check('a HighLevel phone plan adds LC Phone', keys({}, port).includes('lc_phone') && keys({}, forward).includes('lc_phone'))
check('keep as-is does not add LC Phone', !keys({}, keep).includes('lc_phone') && !keys({}).includes('lc_phone'))

const now = Date.parse('2026-12-07T12:00:00.000Z')
const hours = (n) => new Date(now - n * 3600000).toISOString()
check('exactly 48 hours is not overdue', accessOverdue({ status: 'requested', requested_at: new Date(now - ACCESS_OVERDUE_MS).toISOString() }, now) === false)
check('one millisecond past 48 hours is overdue', accessOverdue({ status: 'requested', requested_at: new Date(now - ACCESS_OVERDUE_MS - 1).toISOString() }, now) === true)
check('accepted and not started are never overdue', !accessOverdue({ status: 'accepted', accepted_at: hours(100) }, now) && !accessOverdue({ status: 'not_started', updated_at: hours(100) }, now))
check('invite sent uses its own stamp, and a missing stamp falls back to updated_at', accessOverdue({ status: 'invite_sent', requested_at: hours(100), invite_sent_at: hours(1) }, now) === false && accessOverdue({ status: 'requested', updated_at: hours(49) }, now) === true)

const cid = '00000000-0000-4000-8000-000000000001'
const listed = overdueAccessItems(
  [
    { client_id: cid, platform: 'meta', status: 'requested', requested_at: hours(50), clients: { name: 'North', archived: false } },
    { client_id: '00000000-0000-4000-8000-000000000002', platform: 'gbp', status: 'invite_sent', invite_sent_at: hours(80), clients: { name: 'South', archived: true } },
    { client_id: '00000000-0000-4000-8000-000000000003', platform: 'website_dns', status: 'invite_sent', invite_sent_at: hours(60), clients: { name: 'East', archived: false } },
  ],
  [],
  now
)
check('overdue list skips archived clients and is oldest first', same(listed.map((item) => item.clientName), ['East', 'North']))

const samples = ['password: hunter2', 'PIN is 1234', 'credential is in the password manager', 'the pin drops on Tuesday', '']
check(
  'the access secret check agrees with the call sheet',
  samples.every((sample) => rejectsSecret(sample) === containsSecret(sample))
)
let threw = false
try {
  accessWriteRow(cid, { platform: 'meta', status: 'requested', note: 'password: hunter2' })
} catch (error) {
  threw = error.code === 'secret' && /password manager/.test(error.message)
}
const kept = accessWriteRow(cid, { platform: 'meta', status: 'requested', note: 'credential is in the password manager' })
check('a pasted password is refused and a pointer to the password manager is kept', threw && kept.note.includes('password manager') && kept.status === 'requested')

const blankMissing = accessGateMissing({}, {}, {}, [])
check(
  'an empty tracker is missing the default four',
  same(blankMissing, ['Meta access accepted', 'Google Business Profile access accepted', 'website and DNS access accepted', 'GoHighLevel access accepted'])
)
const accepted = keys({}).map((platform) => ({ platform, status: 'accepted' }))
check('accepted rows clear the access gate', accessGateMissing({}, {}, {}, accepted).length === 0)
check('verified counts as accepted', accessGateMissing({}, {}, {}, keys({}).map((platform) => ({ platform, status: 'verified' }))).length === 0)

const pageWithout = launchGateMissing({})
const pageWith = launchGateMissing({ access: [] })
check('the page gate ignores access until the rows are loaded', !pageWithout.some((item) => item.includes('access accepted')) && pageWithout.length === pageWith.length - 4)
check('an empty access array adds those four gaps', pageWith.filter((item) => ACCESS_GATE_MESSAGES.includes(item)).length === 4)
check('the count stays 7 of 7 when access is not loaded', sheetProgress({}).gateTotal === 7)

function gateBody(sql) {
  return sql.match(/function public\.client_launch_gate_missing\(p_client_id uuid\)[\s\S]*?\n\$\$;/)?.[0] || ''
}

const original = ['financing yes/no', 'financing provider and terms', 'advertised phone verified against the website', 'offers ok to advertise', 'approved and banned claims', '24/7 yes/no', 'a landing page', 'a named 2FA contact']
for (const path of ['supabase/call-sheet.sql', 'supabase/access-tracker.sql']) {
  const sql = read(path)
  const body = gateBody(sql)
  check(`${path} appends every original gap with array_append`, original.every((item) => body.includes(`array_append(missing, '${item}')`)))
  check(`${path} does not append a bare string onto the gate array`, body.length > 0 && !/\|\|\s*'/.test(body))
}

const tracker = read('supabase/access-tracker.sql')
check('overdue is more than 48 hours, computed', /interval '48 hours'/.test(tracker) && /<\s*p_now\s*-/.test(tracker) && !/overdue boolean/.test(tracker))
check(
  'the access table is staff-only',
  /enable row level security/.test(tracker) && /revoke all on table public\.client_access from public, anon/.test(tracker) && /grant select, insert, update, delete on table public\.client_access to authenticated/.test(tracker)
)
check('the new file does not drop data or open a client or bot door', !/drop table/i.test(tracker) && !/drop column/i.test(tracker) && !/function onboarding_link_load/.test(tracker) && !/function bot_/.test(tracker))
check('the replacement gate names every access gap', ACCESS_GATE_MESSAGES.every((item) => tracker.includes(`'${item}'`)))

const page = read('src/pages/ClientDetailPage.jsx')
const home = read('src/pages/HomePage.jsx')
const panel = read('src/components/CallSheetPanel.jsx')
check('the tracker sits on the client page, next to the call sheet', /AccessTrackerPanel/.test(page) && /id="access-tracker"/.test(read('src/components/AccessTrackerPanel.jsx')) && /label: 'Access'/.test(page))
check('the dashboard lists overdue access', /OverdueAccessList/.test(home))
check('the launch-gate count includes the access rows', /progress\.gateTotal/.test(panel) && /#access-tracker/.test(panel))

const banned = ['Coelho', 'Plumbquick', 'Horizon HVAC', 'Neighborhood Electric', 'Dynamic Flow']
const fresh = [
  'src/lib/accessTracker.js',
  'src/components/AccessTrackerPanel.jsx',
  'src/components/OverdueAccessList.jsx',
  'supabase/access-tracker.sql',
]
check('the new files do not carry private client names from the spec', fresh.every((path) => banned.every((name) => !read(path).includes(name))))

if (failures) {
  console.error(`\n${failures} access-tracker check(s) failed`)
  process.exit(1)
}
console.log('\nAll access-tracker checks passed')
