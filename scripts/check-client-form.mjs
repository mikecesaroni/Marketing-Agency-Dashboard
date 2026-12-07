// Self-check for the client onboarding form spec. Run: node scripts/check-client-form.mjs
//
// The form writes straight into two tables through the token functions, so a
// key that is not a real column is silently dropped by onboarding_apply().
// The column lists below are the tables as they stand (2026-09-25); a new
// question needs its column added there, and here.

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  CHECKUP_FORM_KEYS,
  FORM_FIELDS,
  FORM_STEPS,
  GHL_FORM_KEYS,
  INTAKE_FORM_KEYS,
  SIGNUP_EXTRA_KEYS,
  SIGNUP_PREFILL,
  emptyAnswers,
  mergeAnswers,
  missingOnStep,
  prefillAccount,
  progress,
  splitAnswers,
  stepsFor,
  withSignupExtras,
} from '../src/lib/clientForm.js'
import { QUESTIONS, blankState, questionView } from '../src/lib/callSheet.js'
import { CLIENT_INTAKE_KEYS } from '../src/lib/intakeSummary.js'
import { CHECKUP_KEYS } from '../src/lib/marketingCheckup.js'
import { GHL_REQUIRED_KEYS } from '../src/lib/ghlSetupFields.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (path) => readFileSync(join(root, path), 'utf8')

let failures = 0
function check(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  if (!ok) failures++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`)
  if (!ok) console.log(`        expected ${JSON.stringify(expected)}\n        got      ${JSON.stringify(actual)}`)
}

const INTAKE_COLUMNS = new Set(['business_name', 'contact_phone', 'contact_email', 'website', 'service_area', 'years_in_business', 'services_offered', 'most_profitable_service', 'service_want_more', 'average_job_value', 'current_monthly_revenue', 'busy_season', 'leads_needed_per_month', 'current_ads_what_works', 'ideal_customer', 'why_people_choose', 'most_common_objection', 'reviews_star_rating', 'reviews_count', 'has_before_after_photos', 'has_video_footage', 'has_logo', 'licensed_insured_certified', 'leads_go_to', 'who_answers_leads', 'response_time_to_lead', 'crm_system', 'has_meta_access', 'has_website_access', 'has_google_business', 'main_goal', 'success_90_days', 'competitors_to_beat', 'bad_experience_past_marketers', 'meta_status', 'lsa_status', 'google_status', 'meta_ad_budget_per_day', 'lsa_ad_budget_per_day', 'call_notes', 'industry_trade', 'owner_name', 'cta_offering', 'current_offers_guarantees', 'jobs_to_avoid', 'target_cities', 'service_radius_miles', 'customer_age_min', 'customer_age_max', 'brand_color_primary', 'brand_color_secondary', 'phone_for_ads', 'booking_url', 'offer_headline', 'offer_fine_print', 'guarantee', 'financing_available', 'license_number', 'typical_price_range', 'lead_form_questions', 'words_to_avoid'])
const GHL_COLUMNS = new Set(['legal_business_name', 'dba_name', 'business_address', 'business_city', 'business_state', 'business_postal_code', 'business_country', 'timezone', 'main_phone', 'support_email', 'ein', 'business_entity_type', 'website_url', 'privacy_policy_url', 'terms_url', 'authorized_rep_name', 'authorized_rep_email', 'authorized_rep_phone', 'sms_opt_in_method', 'sample_sms_message', 'booking_url', 'review_link', 'service_area', 'service_pricing', 'notes', 'preferred_area_code'])

check('every key is unique', new Set(FORM_FIELDS.map((f) => f.key)).size, FORM_FIELDS.length)
check('every intake key is a real column', INTAKE_FORM_KEYS.filter((k) => !INTAKE_COLUMNS.has(k)), [])
check('every ghl key is a real column', GHL_FORM_KEYS.filter((k) => !GHL_COLUMNS.has(k)), [])
check('every field names its table', FORM_FIELDS.filter((f) => !['intake', 'ghl', 'checkup', 'signup'].includes(f.table)).map((f) => f.key), [])
check('the ghl step covers everything the build needs', GHL_REQUIRED_KEYS.filter((k) => !GHL_FORM_KEYS.includes(k)), [])
check('the ghl build fields are required on the form', GHL_REQUIRED_KEYS.filter((k) => !FORM_FIELDS.find((f) => f.key === k)?.required), [])
check('the client page counts the same intake keys', CLIENT_INTAKE_KEYS, INTAKE_FORM_KEYS)
check('the radius stays a column, and is not on the short form', [INTAKE_COLUMNS.has('service_radius_miles'), FORM_FIELDS.some((f) => f.key === 'service_radius_miles')], [true, false])
check('what makes you better stays a column, and is asked on the call sheet instead', [INTAKE_COLUMNS.has('why_people_choose'), FORM_FIELDS.some((f) => f.key === 'why_people_choose')], [true, false])
check('one short step for the link a client is sent', FORM_STEPS.map((s) => s.key), ['before'])
// "Take that out of the onboarding form": we make the Drive folder and the
// onboarding message carries the link; the form never asks for it.
check('no photos step', FORM_STEPS.some((s) => s.drive || s.key === 'photos'), false)
check('every step has fields of its own', FORM_STEPS.every((s) => s.fields.length > 0), true)
check('dropped: the questions almost nobody answered', ['average_job_value', 'customer_age_min', 'brand_color_primary', 'has_logo', 'leads_needed_per_month', 'lsa_ad_budget_per_day', 'bad_experience_past_marketers', 'offer_headline', 'words_to_avoid', 'response_time_to_lead', 'crm_system', 'service_pricing', 'terms_url', 'dba_name'].filter((k) => FORM_FIELDS.some((f) => f.key === k)), [])
check('monthly revenue is not on the short form, and a save does not touch that column', [FORM_FIELDS.some((f) => f.key === 'current_monthly_revenue'), 'current_monthly_revenue' in splitAnswers(emptyAnswers()).intake], [false, false])
check('select fields carry options', FORM_FIELDS.filter((f) => f.type === 'select' && !(f.options?.length > 0)).map((f) => f.key), [])
check('prefill sources exist, or are the email column the short form no longer asks', FORM_FIELDS.filter((f) => f.prefillFrom && !FORM_FIELDS.some((g) => g.key === f.prefillFrom) && f.prefillFrom !== 'contact_email').map((f) => f.key), [])

check('old ghl-only link: just the account step', stepsFor('ghl').map((s) => s.key), ['account'])
check('old intake-only link is the same short form', stepsFor('intake').map((s) => s.key), ['before'])
check('plain link: the short form', stepsFor('').map((s) => s.key), ['before'])

const SHORT_KEYS = ['business_name', 'owner_name', 'contact_phone', 'phone_for_ads', 'website', 'service_area', 'services_offered', 'signup_call_time', 'signup_notes']
check('the short form is these fields, in this order', FORM_STEPS[0].fields.map((f) => f.key), SHORT_KEYS)
check('five of them are required', FORM_STEPS[0].fields.filter((f) => f.required).map((f) => f.key), ['business_name', 'owner_name', 'contact_phone', 'service_area', 'services_offered'])
check('the two notes are not columns', SIGNUP_EXTRA_KEYS.filter((k) => INTAKE_COLUMNS.has(k) || GHL_COLUMNS.has(k)), [])
check('the checkup is not on the client form; the questions still exist for the call', [CHECKUP_FORM_KEYS, CHECKUP_KEYS.length > 40], [[], true])

const empty = emptyAnswers()
check('empty answers: a string, or an empty list for a tap-all question', FORM_FIELDS.every((f) => (f.type === 'multi' ? Array.isArray(empty[f.key]) && empty[f.key].length === 0 : empty[f.key] === '')), true)
const merged = mergeAnswers(empty, { business_name: 'Belk', service_radius_miles: 25, contact_email: 'd@b.com', ignored: 'x', checkup: { gbp: 'yes_locked', signup_call_time: 'Tue after 2', signup_notes: 'Dog in the yard' } }, { ein: '12-3456789' })
check('merge: short answers and the two notes, email kept for the account link, checkup taps not turned into fields', [merged.business_name, merged.signup_call_time, merged.signup_notes, merged.contact_email, merged.ein, 'service_radius_miles' in merged, 'gbp' in merged, 'ignored' in merged], ['Belk', 'Tue after 2', 'Dog in the yard', 'd@b.com', '12-3456789', false, false, false])

const step = FORM_STEPS[0]
check('missing on the step, in order', missingOnStep(step, empty), ['business_name', 'owner_name', 'contact_phone', 'service_area', 'services_offered'])
check('nothing missing once the required ones are answered', missingOnStep(step, { business_name: 'Belk', owner_name: 'Dale', contact_phone: '555', service_area: 'Austin, TX', services_offered: 'AC repair' }), [])

const pre = prefillAccount({ ...empty, business_name: 'Belk Heating', owner_name: 'Dale', contact_phone: '555', contact_email: 'd@b.com', website: 'belk.com', legal_business_name: 'Belk Heating LLC' })
check('prefill: account fields from earlier answers, never over a typed one', [pre.legal_business_name, pre.main_phone, pre.support_email, pre.authorized_rep_name, pre.authorized_rep_email, pre.website_url], ['Belk Heating LLC', '555', 'd@b.com', 'Dale', 'd@b.com', 'belk.com'])

const split = splitAnswers({ ...empty, business_name: 'Belk', service_radius_miles: '25', meta_ad_budget_per_day: 'lots', why_people_choose: 'We show up', ein: ' ' })
check('split writes the short columns only, and does not clear an answer the form no longer asks', [split.intake.business_name, 'service_radius_miles' in split.intake, 'why_people_choose' in split.intake, 'meta_ad_budget_per_day' in split.intake, 'current_monthly_revenue' in split.intake, 'checkup' in split.intake, split.ghl.ein, 'ein' in split.intake], ['Belk', false, false, false, false, false, null, false])

const kept = ['most_profitable_service', 'why_people_choose', 'ideal_customer', 'current_offers_guarantees', 'service_radius_miles', 'target_cities', 'jobs_to_avoid', 'typical_price_range', 'licensed_insured_certified', 'lead_form_questions', 'main_goal', 'industry_trade', 'years_in_business', 'reviews_star_rating', 'financing_available']
check('columns that moved to the call are absent from a short save', kept.filter((k) => k in split.intake), [])

const noted = splitAnswers({ ...empty, business_name: 'Belk', signup_call_time: 'Tue after 2' }, { checkupBase: { gbp: 'no', site_has: ['call'], signup_notes: 'Old note' } })
check('best time is stored in checkup, and the checkup answers already there are copied through', noted.intake.checkup, { gbp: 'no', site_has: ['call'], signup_call_time: 'Tue after 2' })
const cleared = splitAnswers({ ...empty }, { checkupBase: { gbp: 'no', signup_call_time: 'Tue after 2' } })
check('clearing the best time removes that key and keeps the checkup answer', cleared.intake.checkup, { gbp: 'no' })
check('a checkup save keeps the signup notes and does not treat them as checkup answers', withSignupExtras({ gbp: 'no', signup_call_time: 'Tue after 2', signup_notes: 'Dog' }, { gbp: 'yes_access' }), { gbp: 'yes_access', signup_call_time: 'Tue after 2', signup_notes: 'Dog' })

const p = progress({ ...empty, business_name: 'Belk', website: 'x' })
check('progress counts required and all', [p.required, p.answered, p.requiredTotal, p.total], [1, 2, 5, 9])

check('no long dashes in what a client reads', FORM_FIELDS.filter((f) => /[—–]/.test([f.label, f.help, f.placeholder, ...(f.options || []).map((o) => o.label || o)].join(' '))).map((f) => f.key), [])

const intake = {
  business_name: 'Belk',
  owner_name: 'Dale',
  contact_phone: '555-0100',
  phone_for_ads: '555-0199',
  website: 'https://belk.example',
  service_area: 'Round Rock, TX',
  services_offered: 'AC repair',
  why_people_choose: 'We show up',
  checkup: { gbp: 'no', signup_call_time: 'Tue after 2' },
}
const ctx = { ...blankState(), intake }
const prefillOk = SIGNUP_PREFILL.every(({ key, question }) => {
  const view = questionView(QUESTIONS.find((q) => q.n === question), ctx)
  const shown = view.parts.some((item) => String(item.value) === String(intake[key]) || String(item.value) === String(intake[key]).replace('https://', ''))
  return view.prefilled === true && view.confirmed === false && (shown || key === 'website' || key === 'phone_for_ads')
})
check('each short-form answer that maps to a call-sheet question shows as unconfirmed prefill', prefillOk, true)
const why = questionView(QUESTIONS.find((q) => q.n === 80), ctx)
check('an older answer still prefills its call-sheet question with Confirm', why.prefilled === true && why.confirmed === false && why.parts[0].value === 'We show up', true)
const onlyTime = questionView(QUESTIONS.find((q) => q.n === 97), { ...blankState(), intake: { checkup: { signup_call_time: 'Tue after 2', signup_notes: 'Dog' } } })
check('the two signup notes do not count as the marketing checkup', onlyTime.filled, false)
const realCheckup = questionView(QUESTIONS.find((q) => q.n === 97), ctx)
check('a real checkup answer still counts', realCheckup.filled, true)

const page = read('src/pages/ClientOnboardingPage.jsx')
check('sending the form still stamps intake through the same token function', /onboarding_link_save_intake',\s*\{\s*p_token: token, p_data: intake, p_submit: submit\s*\}/.test(page), true)
check('the page does not call a new token function', (page.match(/supabase\.rpc\('([^']+)'/g) || []).sort(), ["supabase.rpc('onboarding_link_load'", "supabase.rpc('onboarding_link_save_ghl'", "supabase.rpc('onboarding_link_save_intake'"])

if (failures > 0) {
  console.log(`\n${failures} check(s) FAILED`)
  process.exit(1)
}
console.log('\nAll client form checks passed.')
