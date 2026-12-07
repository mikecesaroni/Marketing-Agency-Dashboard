// The onboarding call sheet and the launch gate.
//
// Run: node scripts/check-call-sheet.mjs
//
// The gate has two copies on purpose: this module decides what the page
// shows, and supabase/call-sheet.sql refuses the mark in the database.
// They have to name the same gaps.

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  CONTACT_ROLES,
  GATE_MESSAGES,
  QUESTIONS,
  SECTIONS,
  applyPartEdit,
  answersOk,
  blankState,
  buildSheetRow,
  confirmQuestion,
  containsSecret,
  contactRows,
  launchGateMissing,
  questionView,
  sheetProgress,
} from '../src/lib/callSheet.js'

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

const numbers = QUESTIONS.map((question) => question.n)
const missingNumbers = []
for (let n = 1; n <= 162; n++) if (!numbers.includes(n)) missingNumbers.push(n)
check('162 questions, numbered 1 through 162', QUESTIONS.length === 162 && missingNumbers.length === 0, missingNumbers.join(','))
check('question numbers are unique', new Set(numbers).size === 162)
check('sixteen sections, in order, covering every question', SECTIONS.length === 16 && SECTIONS.every((section, index) => section.n === index + 1))
check(
  'every question sits in its section range',
  QUESTIONS.every((question) => {
    const section = SECTIONS[question.section - 1]
    return section && question.n >= section.from && question.n <= section.to
  })
)
check('the sections tile the list without a gap', SECTIONS[0].from === 1 && SECTIONS[15].to === 162 && SECTIONS.every((section, index) => index === 0 || section.from === SECTIONS[index - 1].to + 1))
check('about a hundred new answers, not a rewrite of the old form', QUESTIONS.filter((question) => question.fresh).length >= 80)

const homes = new Set(['column', 'intake', 'ghl', 'answers', 'contact'])
check(
  'every part names a home we can save',
  QUESTIONS.every((question) => !question.parts || question.parts.every((part) => homes.has(part.home)))
)

const formCheck = read('scripts/check-client-form.mjs')
const intakeList = formCheck.match(/const INTAKE_COLUMNS = new Set\(\[([^\]]+)\]\)/)
const ghlList = formCheck.match(/const GHL_COLUMNS = new Set\(\[([^\]]+)\]\)/)
const intakeColumns = new Set([...intakeList[1].matchAll(/'([^']+)'/g)].map((match) => match[1]))
const ghlColumns = new Set([...ghlList[1].matchAll(/'([^']+)'/g)].map((match) => match[1]))
const intakeKeys = [...new Set(QUESTIONS.flatMap((question) => (question.parts || []).flatMap((part) => [part.home === 'intake' ? part.key : null, part.prefill?.[0] === 'intake' ? part.prefill[1] : null, part.mirror?.[0] === 'intake' ? part.mirror[1] : null]).filter(Boolean)))]
const ghlKeys = [...new Set(QUESTIONS.flatMap((question) => (question.parts || []).filter((part) => part.home === 'ghl').map((part) => part.key)))]
check('intake questions only use columns the form already has', intakeKeys.every((key) => intakeColumns.has(key)), intakeKeys.filter((key) => !intakeColumns.has(key)).join(', '))
check('ghl questions only use columns the setup form already has', ghlKeys.every((key) => ghlColumns.has(key)), ghlKeys.filter((key) => !ghlColumns.has(key)).join(', '))

check('owner cell is question 2 and says so', QUESTIONS.find((question) => question.n === 2)?.prompt === 'Owner personal cell')
check('the signup form relabels the intake phone', /label: 'Owner personal cell'/.test(read('src/lib/clientForm.js')))
check('the staff intake form relabels it too', /Owner personal cell/.test(read('src/components/OnboardingIntakeForm.jsx')))
check('the copied summary relabels it too', /Owner personal cell/.test(read('src/lib/intakeSummary.js')))

const gateNumbers = QUESTIONS.filter((question) => question.gate).map((question) => question.n)
check('launch-gate markers sit on the fields the gate actually reads', gateNumbers.join(',') === '8,9,51,59,67,68,69,100,111,162', gateNumbers.join(','))
check('nine contact roles, including both 2FA seats and a backup', CONTACT_ROLES.join(',') === 'owner,day_to_day,approver,billing,dispatcher,web_person,meta_2fa,google_2fa,backup_2fa', CONTACT_ROLES.join(','))

const empty = launchGateMissing(blankState())
check(
  'an empty sheet is missing every gate item, in the database wording',
  empty.join(' | ') === GATE_MESSAGES.filter((item) => item !== 'financing provider and terms').join(' | '),
  empty.join(' | ')
)

const ready = blankState()
ready.sheet = {
  ...ready.sheet,
  financing_available: false,
  advertised_phone: '555-0100',
  advertised_phone_source_url: 'https://example.com',
  advertised_phone_verified: true,
  advertised_phone_verified_on: '2026-12-07',
  offers_ok_to_advertise: 'none',
  approved_claims: 'family owned',
  banned_claims: 'none',
  offers_247: true,
}
ready.landingPages = [{ url: 'https://example.com/quote' }]
ready.contacts = { meta_2fa: { name: 'Office manager' } }
check('a filled gate has nothing missing', launchGateMissing(ready).length === 0, launchGateMissing(ready).join(', '))

const financed = { ...ready, sheet: { ...ready.sheet, financing_available: true, financing_provider: '', financing_terms: '' } }
check('financing yes without provider and terms is not ready', launchGateMissing(financed).includes('financing provider and terms'))
const financedOk = { ...ready, sheet: { ...ready.sheet, financing_available: true, financing_provider: 'Service Finance', financing_terms: 'as low as $99/mo' } }
check('financing yes with provider and terms is ready', launchGateMissing(financedOk).length === 0, launchGateMissing(financedOk).join(', '))

const offerInstead = { ...ready, sheet: { ...ready.sheet, offers_ok_to_advertise: '' }, offers: [{ name: 'Tune-up', ok_to_advertise: true }] }
check('an offer ticked OK to advertise counts', !launchGateMissing(offerInstead).includes('offers ok to advertise'))
check('a backup 2FA name does not stand in for the person who receives the codes', launchGateMissing({ ...ready, contacts: { backup_2fa: { name: 'Backup' } } }).includes('a named 2FA contact'))
check('google 2FA name is enough', launchGateMissing({ ...ready, contacts: { google_2fa: { name: 'Bookkeeper' } } }).length === 0)
check('an unverified advertised phone is not enough', launchGateMissing({ ...ready, sheet: { ...ready.sheet, advertised_phone_verified: false } }).includes('advertised phone verified against the website'))
check('a phone with no source page is not enough', launchGateMissing({ ...ready, sheet: { ...ready.sheet, advertised_phone_source_url: '' } }).includes('advertised phone verified against the website'))

const prefilled = blankState()
prefilled.intake = { financing_available: true, phone_for_ads: '555-0199', website: 'https://example.com' }
check('a signup answer does not satisfy the gate until it is confirmed onto the sheet', launchGateMissing(prefilled).includes('financing yes/no'))
const financing = QUESTIONS.find((question) => question.n === 67)
const confirmed = confirmQuestion(prefilled, financing)
check('confirming copies the prefilled yes onto the sheet', confirmed.sheet.financing_available === true)
check('and the financing gap closes', !launchGateMissing(confirmed).includes('financing yes/no'))
const phone = QUESTIONS.find((question) => question.n === 111)
const phoneView = questionView(phone, prefilled)
check('the advertised number shows as unconfirmed prefill', phoneView.prefilled === true && phoneView.confirmed === false)
const signupOnly = questionView(QUESTIONS.find((question) => question.n === 97), { ...blankState(), intake: { checkup: { signup_call_time: 'Tue after 2', signup_notes: 'Dog in the yard' } } })
check('signup notes stored beside the checkup do not mark the checkup filled', signupOnly.filled === false)

const edited = applyPartEdit(confirmed, QUESTIONS.find((question) => question.n === 51), QUESTIONS.find((question) => question.n === 51).parts[0], 'no')
check('a yes/no stores false, not the word no', edited.sheet.offers_247 === false)

const verified = applyPartEdit(
  applyPartEdit(blankState(), phone, phone.parts[0], '555-0100'),
  phone,
  phone.parts[2],
  true,
  { today: '2026-12-07' }
)
check('ticking verified stamps the date', verified.sheet.advertised_phone_verified === true && verified.sheet.advertised_phone_verified_on === '2026-12-07')
const retyped = applyPartEdit(verified, phone, phone.parts[0], '555-0111')
check('changing the number clears the verification', retyped.sheet.advertised_phone_verified === false && retyped.sheet.advertised_phone_verified_on === '')

check('a password-manager note is allowed', containsSecret('credential is in the password manager') === false && containsSecret('1Password share sent') === false)
check('a pasted password, PIN or code is refused', containsSecret('password: hunter2') && containsSecret('The PIN is 1234') && containsSecret('2FA: 998877'))
let threw = false
try {
  applyPartEdit(blankState(), QUESTIONS.find((question) => question.n === 115), QUESTIONS.find((question) => question.n === 115).parts[0], 'password: 1234')
} catch (err) {
  threw = /password manager/.test(err.message)
}
check('the sheet refuses to store that paste', threw)

const row = buildSheetRow('00000000-0000-4000-8000-000000000001', { ...blankState().sheet, offers_247: false, answers: { 11: { value: 'security@example.com', confirmed: true } } })
check('empty text columns are stored as null, and a real answer is kept', row.financing_provider === null && row.offers_247 === false && row.answers[11].value === 'security@example.com')
check('a nested secret is not a legal answer', answersOk({ 115: { value: { port_pin_location: 'pin: 9999' }, confirmed: true } }) === false)
check('a flat answer is legal', answersOk({ 46: { value: { service_zips: '78701' }, confirmed: true } }))
check('an out of range question number is not', answersOk({ 200: { value: 'x', confirmed: true } }) === false)

const contacts = contactRows('00000000-0000-4000-8000-000000000001', {
  meta_2fa: { name: 'Office', cell: '555-0101', notes: 'credential is in the password manager' },
  owner: { name: '', cell: '' },
})
check('a named 2FA contact is saved and a blank role is not', contacts.length === 1 && contacts[0].role === 'meta_2fa' && contacts[0].notes.includes('password manager'))
let contactThrew = false
try {
  contactRows('00000000-0000-4000-8000-000000000001', { meta_2fa: { name: 'Office', notes: 'password: secret' } })
} catch {
  contactThrew = true
}
check('a contact note cannot carry a password', contactThrew)

const progress = sheetProgress(ready)
check('the launch-gate count is 7 of 7 when nothing is missing', progress.gateDone === 7 && progress.gateTotal === 7 && progress.total === 162)

const sql = read('supabase/call-sheet.sql')
const gateBody = sql.match(/function public\.client_launch_gate_missing\(p_client_id uuid\)[\s\S]*?\n\$\$;/)?.[0] || ''
check('the SQL names every gate gap the page names', GATE_MESSAGES.every((item) => sql.includes(`'${item}'`)))
check('gate gaps are appended with array_append, never a bare string', gateBody.includes('array_append') && !/\|\|\s*'/.test(gateBody))
check('the SQL adds the ready flag and does not drop or rename anything', /add column if not exists ready_for_ads/.test(sql) && !/drop column/i.test(sql) && !/drop table/i.test(sql))
check('the new tables are staff-only', /enable row level security/.test(sql) && /revoke all on table public.client_call_sheet from public, anon/.test(sql) && /to authenticated/.test(sql))
check('client token doors are not rewritten here', !/function onboarding_link_load/.test(sql) && !/function bot_/.test(sql))
check('the panel is on the client page', /CallSheetPanel/.test(read('src/pages/ClientDetailPage.jsx')) && /id="call-sheet"/.test(read('src/pages/ClientDetailPage.jsx')))

const banned = ['Coelho', 'Plumbquick', 'Horizon HVAC', 'Neighborhood Electric', 'Dynamic Flow']
const freshFiles = ['src/lib/callSheet.js', 'src/components/CallSheetPanel.jsx', 'supabase/call-sheet.sql']
check(
  'the new files do not carry private client names from the spec',
  freshFiles.every((path) => banned.every((name) => !read(path).includes(name)))
)

if (failures) {
  console.error(`\n${failures} call-sheet check(s) failed`)
  process.exit(1)
}
console.log('\nAll call-sheet checks passed')
