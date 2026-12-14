// Self-check for the offer reader every writer shares
// (supabase/functions/_shared/offerFacts.js).
// Run: node scripts/check-offer-facts.mjs
//
// 2026-12-14: "fix the offers so the writers use them". The form's offer
// answers live on the intake, the call sheet and client_offers; the writers
// saw some of them under the wrong names.

import { financingWords, offerFacts, offerLines, offersText } from '../supabase/functions/_shared/offerFacts.js'

let failures = 0
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failures++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`)
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`)
}

const today = '2026-12-14'

// A client who filled in the new form: the offer, a headline, warranty
// chips, two specials (one over), never-run, and financing still unconfirmed.
const fresh = offerFacts({
  intake: { cta_offering: '$50 off any repair', offer_headline: 'Free tune-up', offer_fine_print: 'New customers only', guarantee: '100% satisfaction', current_offers_guarantees: 'Parts, Labor', financing_answer: 'yes' },
  sheet: {
    answers: {
      59: { value: 'Client says the ticked offers are OK to advertise', confirmed: false },
      60: { value: 'Not the cheapest in town', confirmed: false },
      68: { value: ['GreenSky'], confirmed: false },
      69: { value: 'As low as $99/mo', confirmed: false },
      70: { value: { min: '$1,500' }, confirmed: false },
    },
  },
  offers: [
    { kind: 'special', name: 'Seniors', terms: '$25 off', ends_on: null, client_ok: true },
    { kind: 'special', name: 'Fall deal', terms: '$100 off', ends_on: '2026-11-30', client_ok: true },
    { kind: 'special', name: 'Not for ads', terms: '10% off', client_ok: false },
    { kind: 'membership', name: 'Club', price: '$15/mo' },
  ],
  today,
})
check('the offer is the headline with the client\'s own words, not the warranties', fresh.offer, 'Free tune-up (in their words: $50 off any repair)')
check('specials still running and OK for ads; one past its end, one not for ads and the membership are left out', fresh.specials, [{ name: 'Seniors', terms: '$25 off', ends_on: '' }])
check('never-run and financing come from the client\'s own answers until the team confirms them', [fresh.neverRun, fresh.financing], ['Not the cheapest in town', { available: true, provider: 'GreenSky', terms: 'As low as $99/mo', minJob: '$1,500', disclaimer: '' }])
check('the lines a writer gets', offerLines(fresh), [
  ['The offer to run', 'Free tune-up (in their words: $50 off any repair)'],
  ['Small print on the offer', 'New customers only'],
  ['Specials running now (OK to advertise)', 'Seniors: $25 off'],
  ['Offers they never want run (never write these)', 'Not the cheapest in town'],
  ['Guarantee', '100% satisfaction'],
  ['Warranties', 'Parts, Labor'],
  ['Financing', 'Yes. Advertise it as: As low as $99/mo, through GreenSky, minimum job $1,500'],
])

const confirmed = offerFacts({ intake: { financing_answer: 'yes' }, sheet: { offers_never_run: 'No percent off', financing_available: false, answers: { 60: { value: 'Old answer' } } }, today })
check('the team\'s confirmed column wins over the client\'s answer, financing included', [confirmed.neverRun, confirmed.financing.available, financingWords(confirmed.financing)], ['No percent off', false, 'No. Never mention financing, payments or nothing down.'])

const legacy = offerFacts({ intake: { current_offers_guarantees: '$500 off new install. $99 furnace tune up' }, today })
check('an older client who typed offers into the old question: that is the offer, not repeated as warranties', [legacy.offer, legacy.warranties], ['$500 off new install. $99 furnace tune up', ''])

const chipsOnly = offerFacts({ intake: { current_offers_guarantees: 'Parts' }, offers: [{ name: 'Inspection', terms: '', client_ok: true }], today })
check('warranty chips alone are never the offer; a running special is', [chipsOnly.offer, chipsOnly.warranties, chipsOnly.has], ['Inspection', 'Parts', true])

const noAds = offerFacts({ sheet: { answers: { 59: { value: 'Do not put these offers on ads' } } }, offers: [{ name: 'Seniors', terms: '$25 off', client_ok: true }, { name: 'Approved', terms: '$40 off', ok_to_advertise: true }], today })
check('"do not put these on ads" keeps the specials off, unless the team ticked one OK', [noAds.okInAds, noAds.specials.map((s) => s.name)], ['not_in_ads', ['Approved']])

check('financing yes with no terms: low monthly payments, never a made-up figure', financingWords(offerFacts({ intake: { financing_available: true } }).financing), 'Yes. Say low monthly payments (no monthly figure is on file, so never give one)')
check('nothing on file: no lines, nothing to say', [offerLines(offerFacts({})), offersText(offerFacts({})), offerFacts({}).has], [[], '', false])
check('one line each, as text', offersText(offerFacts({ intake: { cta_offering: 'Free estimates', guarantee: 'We make it right' } })), 'The offer to run: Free estimates\nGuarantee: We make it right')
check('a headline already inside the offer is not said twice', offerFacts({ intake: { cta_offering: 'Free tune-up for new customers', offer_headline: 'Free tune-up' } }).offer, 'Free tune-up for new customers')

// The ad copy writer reads them by client id, and what is deployed is its build.
const { readFileSync } = await import('node:fs')
const adCopy = readFileSync(new URL('../supabase/functions/ad-copy/index.ts', import.meta.url), 'utf8')
check('the ad copy writer reads the three places, drops the offer-as-button line when it has them, and has the OFFERS rule', [/onboarding_intake\?select=\$\{OFFER_INTAKE_COLUMNS\}/.test(adCopy), /client_call_sheet\?select=\$\{OFFER_SHEET_COLUMNS\}/.test(adCopy), /client_offers\?select=\$\{OFFER_ROW_COLUMNS\}/.test(adCopy), /'What the button says'/.test(adCopy), /Never write\s+an offer listed under "Offers they never want run"/.test(adCopy)], [true, true, true, false, true])
const { buildFunction } = await import('./build-function-model.mjs')
check('ad-copy model.js is the build of the function and the offer reader as they stand (npm run function-model -- ad-copy)', readFileSync(new URL('../supabase/functions/ad-copy/model.js', import.meta.url), 'utf8') === (await buildFunction('ad-copy')), true)

console.log(failures ? `\n${failures} FAILED` : '\nAll offer facts checks pass')
process.exit(failures ? 1 : 0)
