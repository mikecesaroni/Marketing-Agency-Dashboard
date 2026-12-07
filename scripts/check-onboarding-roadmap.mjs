// The onboarding roadmap: which steps a package gets, and that the database
// file agrees and will not make a second copy.
//
// Run: node scripts/check-onboarding-roadmap.mjs

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { ONBOARDING_STATUSES, ONBOARDING_STEPS, onboardingRoadmapNote, onboardingStepKeys } from '../src/lib/onboardingRoadmap.js'
import { TASK_STATUSES } from '../src/lib/tasks.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const sql = readFileSync(join(root, 'supabase/onboarding-roadmap.sql'), 'utf8')
const panel = readFileSync(join(root, 'src/components/OnboardingRoadmapPanel.jsx'), 'utf8')
const door = readFileSync(join(root, 'supabase/functions/bot-door/roadmapActions.js'), 'utf8')
const guide = readFileSync(join(root, 'supabase/functions/bot-door/handler.js'), 'utf8')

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

const keys = (client, extra) => onboardingStepKeys(client, extra)
const ALL = ONBOARDING_STEPS.map((step) => step.key)

check('twelve steps, one per team, in call order', same(ALL, ['ghl', 'phone', 'missed_call', 'inbox', 'reviews', 'gbp', 'lsa', 'google_ads', 'meta', 'landing', 'creative', 'call']))
check('status is the task board four', same(ONBOARDING_STATUSES.map((status) => status.key), TASK_STATUSES.map((status) => status.key)))
check('static ads and video is one step with both roles', same(ONBOARDING_STEPS.find((step) => step.key === 'creative').owners, ['Static Ads Designer', 'Video Editor']))
check('every step has a client-facing milestone', ONBOARDING_STEPS.every((step) => step.milestone && step.owners.length))

check('no package includes every step', same(keys({}), ALL))
check('a blank client is told why', onboardingRoadmapNote({}).includes('every setup step'))
check(
  'Maintenance on Meta skips Google, Local Services and the Business Profile, and keeps the creative',
  same(keys({ tier: 1, meta_ad_account_id: 'act_1' }), ['ghl', 'phone', 'missed_call', 'inbox', 'reviews', 'meta', 'landing', 'creative', 'call'])
)
check(
  'a stray Google id on Maintenance-on-Meta still does not add Google Ads',
  !keys({ tier: 1, meta_ad_account_id: 'act_1', google_ads_customer_id: '123-456-7890' }).includes('google_ads')
)
check(
  'Maintenance whose one channel is Google gets Google Ads and not Meta or the creative',
  same(keys({ tier: 1, google_ads_customer_id: '1234567890' }), ['ghl', 'phone', 'missed_call', 'inbox', 'reviews', 'google_ads', 'landing', 'call'])
)
check('the $2,500 package includes Google, Local Services, the profile, Meta and the creative', same(keys({ tier: 2 }), ALL))
check('a $3,500 fee is the same list', same(keys({ monthly_fee: 3500 }), keys({ tier: 3 })))
check(
  'The Foundation keeps Meta access and Local Services, and leaves off ads creative and Google Ads',
  same(keys({ foundation: true }), ['ghl', 'phone', 'missed_call', 'inbox', 'reviews', 'gbp', 'lsa', 'meta', 'landing', 'call'])
)
check('a known package says the list is the package, not every step', onboardingRoadmapNote({ tier: 2 }).includes('this package'))

const catalog = [...sql.matchAll(/^\s*\((\d+), '([^']*)', '([^']*)', '([^']*)', '([^']*)', '([^']*)', '([^']*)'\),?$/gm)].map((match) => ({
  sort: Number(match[1]),
  key: match[2],
  title: match[3],
  owners: match[4] ? match[4].split('|') : [],
  milestone: match[5],
  rule: match[6],
  platform: match[7],
}))
check(
  'the database catalog is the same list, in the same words',
  same(
    catalog.map((step) => [step.sort, step.key, step.title, step.owners, step.milestone, step.rule, step.platform]),
    ONBOARDING_STEPS.map((step) => [step.sort, step.key, step.title, step.owners, step.milestone, step.rule, step.platform])
  )
)
check('unknown includes every step; a known package filters by the access-tracker platforms', /where not v_has_channel\s+or srt\.rule = 'always'\s+or \(srt\.rule = 'platform' and srt\.platform = any \(v_required\)\)\s+or \(srt\.rule = 'creative' and 'meta' = any \(v_required\) and not v_foundation\)/.test(sql))
check('the package signals are the access tracker ones', [/v_google_only := v_tier = 1 and not v_meta_account/.test(sql), /v_has_channel := v_foundation or v_tier > 0/.test(sql), /v_lsa_applies := v_tier >= 2 or v_foundation/.test(sql)].every(Boolean))

check('a roadmap that exists is returned untouched', /if v_existing is not null then\s+return jsonb_build_object\('created', false, 'reason', 'already exists'/.test(sql))
check('a race inserts nothing over the row that won', /on conflict \(client_id\) do nothing/.test(sql) && /on conflict \(client_id, step_key\) do nothing/.test(sql))
check('resubmitting the form does not run again', /old\.intake_submitted_at is not null/.test(sql))
check('a link sent with no form yet does not create one', /if new\.intake_submitted_at is null then\s+return new;/.test(sql))
check('the form still saves if creation fails', /exception when others then\s+raise warning/.test(sql))
check('this file does not copy a roadmap onto clients who already exist', !/insert into public\.client_onboarding_roadmaps[\s\S]{0,240}from public\.clients/i.test(sql))
check('it does not write the 90-day task rows', !/insert into public\.tasks/i.test(sql))

check('anon cannot create or write the tables', [/grant execute on function public\.create_onboarding_roadmap\(uuid, text, text\) to anon/.test(sql), /grant (select|insert|update|delete|all) on table public\.client_onboarding_steps to anon/.test(sql)].every((hit) => !hit))
check('signed-in staff can create, and can read and update a step', [/grant execute on function public\.create_onboarding_roadmap\(uuid, text, text\) to authenticated/.test(sql), /grant select, update on table public\.client_onboarding_steps to authenticated/.test(sql)].every(Boolean))
check('the creator is taken back from public and anon', /revoke all on function public\.create_onboarding_roadmap\(uuid, text, text\) from public, anon, authenticated/.test(sql))

check('the client page has the staff button', panel.includes('Create onboarding roadmap') && panel.includes('data-create-onboarding-roadmap'))
check('the Bot door roadmap read asks for the milestone and does not write the new tables', [/from\('client_onboarding_steps'\)/.test(door), /milestone_label/.test(door), /\.from\('client_onboarding_steps'\)[\s\S]{0,80}\.(insert|update|upsert|delete)\(/.test(door) === false].every(Boolean))
check('the guide tells a Bot the milestone is not a step to hand out', guide.includes('milestone_label') && guide.includes('Do not hand those out with delegate'))

if (failures) {
  console.error(`\n${failures} failed`)
  process.exit(1)
}
console.log('\nall onboarding roadmap checks passed')
