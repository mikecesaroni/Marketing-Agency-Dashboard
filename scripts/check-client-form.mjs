// Self-check for the rich client onboarding form. Run: node scripts/check-client-form.mjs
//
// The form writes straight into the tables through the token functions, so a
// key that is not a real column is silently dropped by onboarding_apply().
// The column lists below are those tables. financing_answer and
// authorized_rep_title arrive with supabase/intake-v2.sql.

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  CHECKUP_FORM_KEYS,
  FORM_FIELDS,
  FORM_STEPS,
  GHL_FORM_KEYS,
  INTAKE_FORM_KEYS,
  KEY_CHECKUP_KEYS,
  OWNED_PREFILL_NUMBERS,
  SIGNUP_EXTRA_KEYS,
  emptyAnswers,
  fieldSatisfied,
  fieldVisible,
  firstMissingSection,
  formHasSecret,
  maskEin,
  mergeAnswers,
  progress,
  splitAnswers,
  stepsFor,
  withSignupExtras,
} from '../src/lib/clientForm.js'
import { QUESTIONS, blankState, confirmQuestion, launchGateMissing, questionView } from '../src/lib/callSheet.js'
import { CLIENT_INTAKE_KEYS } from '../src/lib/intakeSummary.js'
import { CHECKUP, CHECKUP_KEYS } from '../src/lib/marketingCheckup.js'
import { GHL_REQUIRED_KEYS } from '../src/lib/ghlSetupFields.js'
import { INTAKE_SECTIONS } from '../src/lib/intakeQuestions.js'
import { judgeUpload } from '../src/lib/intakeUpload.js'
import { bookingLink } from '../src/lib/bookingLink.js'
import { ROADMAP_NEEDS, buildRoadmap } from '../src/lib/roadmap.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (path) => readFileSync(join(root, path), 'utf8')

let failures = 0
function check(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  if (!ok) failures++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`)
  if (!ok) console.log(`        expected ${JSON.stringify(expected)}\n        got      ${JSON.stringify(actual)}`)
}

const INTAKE_COLUMNS = new Set(['business_name', 'contact_phone', 'contact_email', 'website', 'service_area', 'years_in_business', 'services_offered', 'most_profitable_service', 'service_want_more', 'average_job_value', 'current_monthly_revenue', 'busy_season', 'leads_needed_per_month', 'current_ads_what_works', 'ideal_customer', 'why_people_choose', 'most_common_objection', 'reviews_star_rating', 'reviews_count', 'has_before_after_photos', 'has_video_footage', 'has_logo', 'licensed_insured_certified', 'leads_go_to', 'who_answers_leads', 'response_time_to_lead', 'crm_system', 'has_meta_access', 'has_website_access', 'has_google_business', 'main_goal', 'success_90_days', 'competitors_to_beat', 'bad_experience_past_marketers', 'meta_status', 'lsa_status', 'google_status', 'meta_ad_budget_per_day', 'lsa_ad_budget_per_day', 'call_notes', 'industry_trade', 'owner_name', 'cta_offering', 'current_offers_guarantees', 'jobs_to_avoid', 'target_cities', 'service_radius_miles', 'customer_age_min', 'customer_age_max', 'brand_color_primary', 'brand_color_secondary', 'phone_for_ads', 'booking_url', 'offer_headline', 'offer_fine_print', 'guarantee', 'financing_available', 'license_number', 'typical_price_range', 'lead_form_questions', 'words_to_avoid', 'financing_answer'])
const GHL_COLUMNS = new Set(['legal_business_name', 'dba_name', 'business_address', 'business_city', 'business_state', 'business_postal_code', 'business_country', 'timezone', 'main_phone', 'support_email', 'ein', 'business_entity_type', 'website_url', 'privacy_policy_url', 'terms_url', 'authorized_rep_name', 'authorized_rep_email', 'authorized_rep_phone', 'sms_opt_in_method', 'sample_sms_message', 'booking_url', 'review_link', 'service_area', 'service_pricing', 'notes', 'preferred_area_code', 'authorized_rep_title'])

const TABLES = new Set(['intake', 'ghl', 'checkup', 'sheet', 'offer', 'membership', 'hours', 'reviews', 'colors', 'ages', 'pair', 'address', 'rep', 'policies', 'group', 'contact', 'users', 'alerts', 'busy', 'call', 'upload', 'note'])
const REQUIRED_KEYS = ['business_name', 'owner_name', 'contact_phone', 'contact_email', 'phone_for_ads', 'industry_trade', 'customer_mix', 'services_offered', 'most_profitable_service', 'cta_offering', 'offers_ok', 'financing_answer', 'licensed_insured_certified', 'approved_claims', 'words_to_avoid', 'home_base_city', 'service_area', 'hours_grid', 'offers_247', 'ideal_customer', 'why_people_choose', 'logo', 'content', 'gbp', 'review_ask', 'lsa', 'seo', 'site', 'meta_ads', 'phone_line', 'missed_call', 'reply_speed', 'inbox', 'follow_up', 'crm', 'past_list', 'leads_now', 'top_goal', 'legal_business_name', 'business_entity_type', 'ein', 'legal_address', 'timezone', 'website_url', 'main_phone', 'support_email', 'authorized_rep', 'sms_opt_in_method', 'access_call']
const KEY_SET = ['content', 'crm', 'follow_up', 'gbp', 'inbox', 'leads_now', 'lsa', 'meta_ads', 'missed_call', 'past_list', 'phone_line', 'reply_speed', 'review_ask', 'seo', 'site', 'top_goal']
const ADDRESS_PARTS = new Set(['business_address', 'business_city', 'business_state', 'business_postal_code'])
const GATE_STILL = ['financing yes/no', 'advertised phone verified against the website', 'offers ok to advertise', 'approved and banned claims', '24/7 yes/no', 'a landing page', 'a named 2FA contact']

const allFields = INTAKE_SECTIONS.flatMap((step) => step.fields)
const empty = emptyAnswers()

check('ten sections, in order', FORM_STEPS.map((step) => step.key), ['about', 'services', 'offers', 'proof', 'area', 'customers', 'brand', 'goals', 'account', 'team'])
check('every step has fields of its own', FORM_STEPS.every((step) => step.fields.length > 0), true)
// 2026-12-14: "get rid of" who pays invoices and the three code contacts (10.3 to 10.6). The
// team asks for the code contact on the call sheet, where the launch gate still needs one.
check('the full question set is on the form', new Set(allFields.map((field) => field.qid)).size >= 111, true)
check('the invoice and code-contact questions are off the form', ['billing_contact', 'meta_2fa', 'google_2fa', 'backup_2fa'].some((key) => allFields.some((field) => field.key === key)), false)
check('every key is unique', new Set(FORM_FIELDS.map((field) => field.key)).size, FORM_FIELDS.length)
check('every field names a table the save understands', FORM_FIELDS.filter((field) => !TABLES.has(field.table)).map((field) => `${field.key}:${field.table}`), [])
check('every intake key is a real column', INTAKE_FORM_KEYS.filter((key) => !INTAKE_COLUMNS.has(key)), [])
check('every ghl key is a real column', GHL_FORM_KEYS.filter((key) => !GHL_COLUMNS.has(key)), [])
check('the client page counts the same intake keys', CLIENT_INTAKE_KEYS, INTAKE_FORM_KEYS)
check('the required questions are these, in this order', FORM_FIELDS.filter((field) => field.required).map((field) => field.key), REQUIRED_KEYS)
check('select fields carry options', FORM_FIELDS.filter((field) => field.type === 'select' && !(field.options?.length > 0)).map((field) => field.key), [])
check('the two notes are not columns', SIGNUP_EXTRA_KEYS.filter((key) => INTAKE_COLUMNS.has(key) || GHL_COLUMNS.has(key)), [])
check('the form has no password, PIN or code field', FORM_FIELDS.some((field) => field.type === 'password' || /password|passcode|\bpin\b/i.test(`${field.label} ${field.help || ''}`)), false)
check('no long dashes in what a client reads', FORM_FIELDS.filter((field) => /[—–]/.test([field.label, field.help, field.placeholder, ...(field.options || []).map((option) => option.label || option)].join(' '))).map((field) => field.key), [])

const requiredCheckup = CHECKUP_KEYS.filter((key) => CHECKUP[key].required).sort()
check('all 16 key checkup questions are on the form, with the same labels', [KEY_CHECKUP_KEYS.slice().sort(), KEY_CHECKUP_KEYS.filter((key) => FORM_FIELDS.find((field) => field.key === key)?.label !== CHECKUP[key].label)], [KEY_SET, []])
check('those 16 are exactly the checkup questions the roadmap counts', requiredCheckup, KEY_SET)
check('the photos question is asked once and echoed in the goals section', [allFields.filter((field) => field.key === 'content').length, allFields.filter((field) => field.echoOf === 'content').length], [1, 1])

const addressRequired = FORM_FIELDS.find((field) => field.key === 'legal_address')?.required === true
check(
  'the ghl build fields are required on the form',
  GHL_REQUIRED_KEYS.filter((key) => (ADDRESS_PARTS.has(key) ? !addressRequired : !FORM_FIELDS.find((field) => field.key === key)?.required)),
  [],
)
check('the ghl step covers everything the build needs', GHL_REQUIRED_KEYS.filter((key) => !GHL_FORM_KEYS.includes(key) && !ADDRESS_PARTS.has(key)), [])

check('old ghl-only link: just the account step', stepsFor('ghl').map((step) => step.key), ['account'])
check('an intake link and a plain link are the full form', [stepsFor('intake').map((step) => step.key), stepsFor('').map((step) => step.key)], [FORM_STEPS.map((step) => step.key), FORM_STEPS.map((step) => step.key)])

const provider = FORM_FIELDS.find((field) => field.key === 'financing_provider')
check('financing follow-ups stay hidden until the answer is yes', [fieldVisible(provider, empty), fieldVisible(provider, { ...empty, financing_answer: 'not sure' }), fieldVisible(provider, { ...empty, financing_answer: 'yes' })], [false, false, true])

const logo = FORM_FIELDS.find((field) => field.key === 'logo')
check('skipping the logo counts as answered', [fieldSatisfied(logo, { ...empty, logo_later: true }, { uploads: [] }), fieldSatisfied(logo, empty, { uploads: [{ kind: 'logo', name: 'mark.png' }] })], [true, true])

const started = {
  ...empty,
  business_name: 'Belk',
  owner_name: 'Dale',
  contact_phone: '555',
  contact_email: 'd@b.com',
  phone_same: true,
  industry_trade: 'HVAC',
  customer_mix: 'homes',
}
check('resume starts at the first section that still has a required gap', firstMissingSection(FORM_STEPS, started), 1)

const blankProgress = progress(empty)
const optionalLeft = blankProgress.total - blankProgress.requiredTotal - (blankProgress.answered - blankProgress.required)
check('a blank form has not started the required questions', blankProgress.required, 0)
check('the progress line names the percent and the minutes left', blankProgress.label, `${blankProgress.pct}% done · about ${blankProgress.minutesLeft} min left`)
check('minutes left is 20 seconds a required question and 8 seconds an optional one', blankProgress.minutesLeft, Math.ceil((blankProgress.requiredTotal * 20 + optionalLeft * 8) / 60))

check('a password written into an answer is refused', formHasSecret({ ...empty, ideal_customer: 'password is hunter2' }), true)
check('a normal sentence is kept', formHasSecret({ ...empty, ideal_customer: 'Homeowners who want it done right' }), false)
check('an EIN is shown back masked', maskEin('12-3456789'), '•••-••-6789')

const fresh = splitAnswers(empty)
check('an empty save does not touch revenue or the team call notes', ['current_monthly_revenue', 'call_notes'].filter((key) => key in fresh.intake), [])
check('a blank owned answer is left out when nothing was loaded', 'business_name' in fresh.intake, false)

const merged = mergeAnswers(empty, {
  business_name: 'Belk',
  why_people_choose: 'On time',
  current_monthly_revenue: 4000,
  call_notes: 'Team note',
  checkup: { review_reply: 'all', gbp: 'no', signup_notes: 'Dog in the yard', signup_call_time: 'Tue after 2' },
}, { ein_last4: '6789', ein: '12-3456789', authorized_rep_title: 'Owner' })
check('the loaded form keeps the last 4 and drops the full EIN', [merged.ein, merged.ein_on_file, merged.authorized_rep.title, JSON.stringify(merged).includes('12-3456789')], ['', '6789', 'Owner', false])

const saved = splitAnswers(merged, {
  checkupBase: { review_reply: 'all', gbp: 'no', signup_notes: 'Dog in the yard', signup_call_time: 'Tue after 2' },
  loadedIntake: { business_name: 'Belk', why_people_choose: 'On time', current_monthly_revenue: 4000, call_notes: 'Team note' },
})
check('an owned answer is written back', [saved.intake.business_name, saved.intake.why_people_choose], ['Belk', 'On time'])
check('revenue and call notes are not in the save', ['current_monthly_revenue', 'call_notes'].filter((key) => key in saved.intake), [])
check('a checkup answer the form does not ask survives, and so do the signup notes', [saved.intake.checkup.review_reply, saved.intake.checkup.signup_notes, saved.intake.checkup.gbp], ['all', 'Dog in the yard', 'no'])
check('a checkup save keeps the signup notes and does not treat them as checkup answers', withSignupExtras({ gbp: 'no', signup_call_time: 'Tue after 2', signup_notes: 'Dog', logo_later: 'yes' }, { gbp: 'yes_access' }), { gbp: 'yes_access', signup_call_time: 'Tue after 2', signup_notes: 'Dog', logo_later: 'yes' })

const cleared = splitAnswers({ ...merged, why_people_choose: '' }, {
  checkupBase: saved.intake.checkup,
  loadedIntake: { why_people_choose: 'On time' },
})
check('clearing an owned answer that was loaded writes null', cleared.intake.why_people_choose, null)

const nine = splitAnswers({ ...empty, ein: '123456789' })
const last4 = splitAnswers({ ...empty, ein: '6789' })
check('a full EIN is sent only on the ghl payload', [nine.ghl.ein, 'ein' in nine.intake], ['12-3456789', false])
check('a last 4 does not replace the stored EIN', 'ein' in last4.ghl, false)

function sheetFromForm(answers) {
  const split = splitAnswers(answers)
  const ctx = blankState()
  ctx.intake = split.intake
  ctx.offers = (split.intake._extra.offers || []).map((row) => ({ ...row, ok_to_advertise: null }))
  for (const [n, value] of Object.entries(split.intake._extra.prefills || {})) {
    if (value == null) continue
    ctx.sheet.answers[n] = { value, confirmed: false }
  }
  return { split, ctx }
}

const filled = {
  ...empty,
  business_name: 'Belk',
  financing_answer: 'yes',
  offers_247: 'false',
  offers_ok: 'ok',
  approved_claims: ['Licensed'],
  words_to_avoid: ['Cheapest'],
  offers: [{ name: '$50 off', terms: 'New customers', ends_on: 'next month', client_ok: true }],
  financing_provider: ['GreenSky'],
  financing_terms: 'As low as $99/mo',
}
const gate = sheetFromForm(filled)
const before = launchGateMissing(gate.ctx)
check('gate facts from the form do not pass the launch gate', GATE_STILL.every((item) => before.includes(item)), true)
check('a ticked offer is stored as the client saying yes, not as ok to advertise', [gate.split.intake._extra.offers[0].client_ok, gate.split.intake._extra.offers[0].ok_to_advertise == null, 'offers_ok_to_advertise' in gate.split.intake, 'financing_available' in gate.split.intake], [true, true, false, false])

const unsure = questionView(QUESTIONS.find((question) => question.n === 67), { ...blankState(), intake: { financing_answer: 'not sure', financing_available: true } })
check('not sure does not prefill financing as yes or no, even over an older yes', [unsure.prefilled, unsure.parts[0].value], [false, null])

let confirmed = confirmQuestion(gate.ctx, QUESTIONS.find((question) => question.n === 51))
confirmed = confirmQuestion(confirmed, QUESTIONS.find((question) => question.n === 100))
const after = launchGateMissing(confirmed)
check('Confirm is what copies 24/7 and the claims onto the gate; the 2FA name is asked on the call', [
  after.includes('24/7 yes/no'),
  after.includes('a named 2FA contact'),
  after.includes('approved and banned claims'),
  after.includes('financing yes/no'),
  after.includes('offers ok to advertise'),
  confirmed.contacts?.meta_2fa?.name || '',
], [false, true, false, true, true, ''])
check('the form only prefills question numbers it owns, and no longer the code contacts', [[51, 59, 100].every((n) => OWNED_PREFILL_NUMBERS.includes(n)), [6, 8, 9, 10].some((n) => OWNED_PREFILL_NUMBERS.includes(n))], [true, false])

const checkup = Object.fromEntries(KEY_CHECKUP_KEYS.map((key) => [key, CHECKUP[key].options[0].value]))
const road = buildRoadmap({ intake: { business_name: 'Belk', checkup }, start: '2026-12-07' })
check('eight or more of the 16 key answers make a roadmap', [ROADMAP_NEEDS, KEY_CHECKUP_KEYS.length, road.ready, road.progress.required >= ROADMAP_NEEDS], [8, 16, true, true])

check('a logo over 8 MB is refused', judgeUpload({ kind: 'logo', fileName: 'mark.png', byteSize: 9 * 1024 * 1024 }).ok, false)
check('a phone video under 500 MB is allowed', judgeUpload({ kind: 'video', fileName: 'job.mp4', byteSize: 100 * 1024 * 1024 }).ok, true)
check('a spreadsheet is not a certificate', judgeUpload({ kind: 'coi', fileName: 'policy.xlsx', byteSize: 1000 }).ok, false)
check('only an https booking link is shown', [bookingLink('https://links.example/calendar'), bookingLink('http://links.example/calendar'), bookingLink('javascript:alert(1)')], ['https://links.example/calendar', '', ''])

const page = read('src/pages/ClientOnboardingPage.jsx')
check('sending the form still stamps intake through the same token function', /onboarding_link_save_intake',\s*\{\s*p_token: token, p_data: sent\.intake, p_submit: submit\s*\}/.test(page), true)
check('closing the tab saves without submitting', /onboarding-beacon/.test(page) && /p_submit: false/.test(page), true)
check('the page does not call a new token function', (page.match(/supabase\.rpc\('([^']+)'/g) || []).sort(), ["supabase.rpc('onboarding_link_load'", "supabase.rpc('onboarding_link_save_ghl'", "supabase.rpc('onboarding_link_save_intake'"])
check('the thank-you page says what happens next and does not invent a call time', [/What we will do on the call/.test(page), /Your 90-day plan is on its way to your email/.test(page), /We will call you to book the access call/.test(page), /Have someone call me to book/.test(read('src/components/IntakeQuestion.jsx'))], [true, true, true, true])
check('the slack ping sends the token and the form name, not the answers', /export const announceForm = \(token, form\) => call\(\{ action: 'form_submitted', token, form \}\)/.test(read('src/lib/teamBriefClient.js')), true)

const sql = read('supabase/intake-v2.sql')
check('the schema file is additive', [/add column if not exists financing_answer/.test(sql), /add column if not exists authorized_rep_title/.test(sql), /create table if not exists public\.client_membership_plans/.test(sql), /create table if not exists public\.intake_uploads/.test(sql), /create or replace function onboarding_link_save_intake/.test(sql)], [true, true, true, true, true])
check('new tables are staff only', [/revoke all on table public\.client_membership_plans from public, anon/.test(sql), /revoke all on table public\.intake_uploads from public, anon/.test(sql), /revoke truncate, references, trigger on table public\.client_membership_plans from authenticated, anon/.test(sql), /revoke truncate, references, trigger on table public\.intake_uploads from authenticated, anon/.test(sql), /grant [^;]*on table public\.(client_membership_plans|intake_uploads) to anon/.test(sql)], [true, true, true, true, false])
check('the load returns the last 4 and strips the EIN', [/v_ghl := v_ghl - 'ein'/.test(sql), /ein_last4/.test(sql)], [true, true])
check('submit moves the roadmap stamp the same way as before, and a form offer never passes the gate', [/intake_submitted_at = now\(\)/.test(sql), /ok_to_advertise is never set true from the form/.test(sql), /raise exception 'secret_refused'/.test(sql)], [true, true, true])
check('uploads go to a private bucket', [/values \('intake-files', 'intake-files', false\)/.test(sql), /set public = false/.test(sql)], [true, true])

const beacon = read('supabase/functions/onboarding-beacon/index.ts')
const uploadFn = read('supabase/functions/onboarding-upload/index.ts')
check('the close-tab save never submits', /p_submit: false/.test(beacon) && !/p_submit: true/.test(beacon), true)
check('a signed upload is only for that client and that kind', [/path\.startsWith\(`\$\{clientId\}\/\$\{kind\}\/`\)/.test(uploadFn), /createSignedUploadUrl/.test(uploadFn), /JWT verification OFF/.test(uploadFn)], [true, true, true])

if (failures > 0) {
  console.log(`\n${failures} check(s) FAILED`)
  process.exit(1)
}
console.log('\nAll client form checks passed.')
