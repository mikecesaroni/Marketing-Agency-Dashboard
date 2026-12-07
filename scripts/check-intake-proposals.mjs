// Intake drafts, and the privileges TRUNCATE would bypass.
//
// Run: node scripts/check-intake-proposals.mjs

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { applyProposal, blankState, callSheetForBot, sheetWriteKeys } from '../src/lib/callSheet.js'
import { handsPowers } from '../supabase/functions/bot-door/handsActions.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (path) => readFileSync(join(root, path), 'utf8')

let failures = 0
function check(name, cond) {
  if (cond) console.log(`PASS  ${name}`)
  else {
    failures++
    console.error(`FAIL  ${name}`)
  }
}

const sql = read('supabase/intake-proposals.sql')
const TABLES = ['client_call_sheet', 'client_contacts', 'client_offers', 'client_access', 'client_onboarding_roadmaps', 'client_onboarding_steps', 'intake_proposals']
const revoked = [...sql.matchAll(/revoke truncate, references, trigger on table public\.([a-z0-9_]+) from authenticated, anon;/g)].map((match) => match[1])
check('TRUNCATE, REFERENCES and TRIGGER are revoked on the seven staff tables', JSON.stringify(revoked) === JSON.stringify(TABLES))
check('no other table is named in a truncate revoke', (sql.match(/revoke truncate/g) || []).length === TABLES.length)
check('staff can read and decide a draft, and cannot insert or delete one', /for select to authenticated using \(true\)/.test(sql) && /for update to authenticated using \(true\)/.test(sql) && !/for insert/.test(sql) && !/for delete/.test(sql) && !/to anon using/.test(sql))
check('the tick is its own function an admin calls, and anon cannot', /create or replace function public\.bot_propose_intake_set/.test(sql) && /if not public\.is_admin\(\)/.test(sql) && /if not k\.can_act/.test(sql) && /revoke all on function public\.bot_propose_intake_set\(uuid, boolean\) from public, anon/.test(sql))

const accepted = applyProposal(blankState(), { question_number: 55, value: 'On replacements' })
check('accept copies a draft in as confirmed', accepted.state.sheet.answers['55']?.value === 'On replacements' && accepted.state.sheet.answers['55']?.confirmed === true)
let secretCode = ''
try {
  applyProposal(blankState(), { question_number: 55, value: 'password: hunter2' })
} catch (err) {
  secretCode = err.code
}
let einCode = ''
try {
  applyProposal(blankState(), { question_number: 20, value: '12-3456789' })
} catch (err) {
  einCode = err.code
}
check('a secret and the EIN are refused', secretCode === 'secret' && einCode === 'ein')

const offered = applyProposal(blankState(), { field: 'offer', value: { name: '$79 tune-up', ok_to_advertise: true } })
check('an offer draft becomes an offer row', offered.state.offers[0]?.name === '$79 tune-up' && offered.state.offers[0]?.ok_to_advertise === true)

const shown = callSheetForBot({
  sheet: blankState().sheet,
  ghl: { ein: '12-3456789', legal_business_name: 'Northside Heating LLC', timezone: 'America/Chicago' },
  contacts: { meta_2fa: { name: 'Sam Codes', cell: '512-555-0199' }, owner: { name: 'Pat Owner', cell: '512-555-0100' } },
  offers: [],
  landingPages: [],
  intake: {},
})
const shownText = JSON.stringify(shown)
check('the bot view keeps the last 4, the legal name, and a 2FA name, and drops the phone and the full EIN', shown.answers['20']?.value === '6789' && shown.contacts.find((row) => row.role === 'meta_2fa')?.cell == null && shown.contacts.find((row) => row.role === 'owner')?.cell === '512-555-0100' && shown.answers['18']?.value === 'Northside Heating LLC' && !shownText.includes('12-3456789') && !shownText.includes('512-555-0199'))

const keys = sheetWriteKeys()
check('the call sheet does not write the EIN back', !keys.ghl.includes('ein') && keys.ghl.includes('legal_business_name'))
check('full access includes filing drafts and still excludes the full EIN', handsPowers({ can_act: false, act_limits: { full_access: true } }).propose_intake === true && handsPowers({ can_act: false, act_limits: { full_access: true } }).read_full_ein === false)

const panel = read('src/components/CallSheetPanel.jsx')
const queue = read('src/components/IntakeProposalQueue.jsx')
const count = read('src/components/IntakeProposalCount.jsx')
const page = read('src/pages/ClientDetailPage.jsx')
const home = read('src/pages/HomePage.jsx')
const bots = read('src/components/BotsPanel.jsx')
check('the call sheet shows the EIN as the last 4 and the other GoHighLevel fields as read only', panel.includes('data-ein-last4') && panel.includes('data-ghl-on-file') && panel.includes("GHL_KEYS.filter((key) => key !== 'ein')"))
check('the client page has the queue and the dashboard has the count', page.includes('<IntakeProposalQueue') && queue.includes('data-accept-proposal') && queue.includes('data-reject-proposal') && home.includes('<IntakeProposalCount') && count.includes('data-intake-proposal-count'))
check('the Team page has the tick, on with full access', bots.includes('data-bot-power-propose-intake') && bots.includes('hands.full_access || hands.propose_intake'))

console.log(failures === 0 ? '\nAll intake proposal checks pass' : `\n${failures} FAILED`)
process.exit(failures ? 1 : 0)
