// Self-check for signup links: what a link for a plan charges, what the
// client's signup page says at each point, where a link stands on the CRM's
// list, and that the pieces around it are wired. docs/client-signup.md.
// Run: node scripts/check-client-signup.mjs
//
// The rule: NOBODY IS A CLIENT UNTIL MONEY ARRIVES, THE PAGE NEVER OFFERS A
// LINK THAT CHARGES A DIFFERENT AMOUNT THAN THE SIGNUP OWES, AND THE FORM
// OPENS ONLY ONCE THE PAYMENTS ARE IN.

import { readFileSync, readdirSync, statSync } from 'node:fs'
import { SLACK_INVITE_KEY, SLACK_WHY, slackInvite, slackMessageLines } from '../src/lib/slackInvite.js'
import { joinPath, setupChoices, setupLinkAmount, signupIsOpen, signupMessage, signupOffer, signupPlan, signupRow, signupStatus, signupSummary, signupsToFinish } from '../src/lib/clientSignup.js'

let failures = 0
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failures++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`)
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`)
}
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')

const LINKS = {
  stripe_setup_link: 'https://buy.stripe.com/setup',
  stripe_setup_link_amount: '2500',
  stripe_monthly_link: 'https://buy.stripe.com/m998',
  stripe_monthly_1500_link: 'https://buy.stripe.com/m1500',
  stripe_monthly_2500_link: 'https://buy.stripe.com/m2500',
  stripe_monthly_3500_link: '',
}
const ID = '99999999-9999-4999-8999-999999999999'

// --- what a link charges -----------------------------------------------------
check('the address', joinPath('abc'), '/join/abc')
check('the setup fee is what the saved setup link charges', [setupLinkAmount(LINKS), setupLinkAmount({ ...LINKS, stripe_setup_link: '' }), setupLinkAmount({ ...LINKS, stripe_setup_link_amount: '' }), setupLinkAmount({})], [2500, 0, 0, 0])
check('the plan is the monthly price, with the setup fee', signupOffer({ tier: 1, links: LINKS }), { tier: 1, monthly: 1500, setup: 2500, problems: [] })
check('the Meta and Google plan', [signupOffer({ tier: 2, links: LINKS }).monthly, signupOffer({ tier: 2, links: LINKS }).problems.length], [2500, 0])
check('the setup fee waived', signupOffer({ tier: 1, withSetup: false, links: LINKS }), { tier: 1, monthly: 1500, setup: 0, problems: [] })
check('a plan with no subscription link saved cannot get a link, and says where to add it', [signupOffer({ tier: 3, links: LINKS }).problems.length, /\$3,500 a month/.test(signupOffer({ tier: 3, links: LINKS }).problems[0]), /Payments, under Stripe/.test(signupOffer({ tier: 3, links: LINKS }).problems[0])], [1, true, true])
check('no setup link saved: only "No setup fee" can be made', [signupOffer({ tier: 1, links: { ...LINKS, stripe_setup_link: '' } }).problems.length, signupOffer({ tier: 1, withSetup: false, links: { ...LINKS, stripe_setup_link: '' } }).problems.length], [1, 0])
check('no plan picked is a problem, not a guess', signupOffer({ links: LINKS }).problems, ['Pick the plan they are signing up for.'])

// --- the $500 setup fee: a second link, picked when the link is made ---------
// "Make a new $500 setup fee link and have it be an option when adding a new
// client" (2026-12-02).
const WITH500 = { ...LINKS, stripe_setup_500_link: 'https://buy.stripe.com/s500' }
check('the setup fees on offer: the standard one, $1,500, $500, and none', setupChoices(WITH500), [{ key: 'standard', amount: 2500, ready: true }, { key: '1500', amount: 1500, ready: false }, { key: '500', amount: 500, ready: true }, { key: 'none', amount: 0, ready: true }])
check('with no $500 link saved it is offered greyed, and a link for it cannot be made', [setupChoices(LINKS).find((c) => c.key === '500'), signupOffer({ tier: 1, setup: '500', links: LINKS }).problems.length, /\$500 setup fee link/.test(signupOffer({ tier: 1, setup: '500', links: LINKS }).problems[0])], [{ key: '500', amount: 500, ready: false }, 1, true])
check('a link with the $500 setup fee', [signupOffer({ tier: 1, setup: '500', links: WITH500 }), signupRow({ businessName: 'A', tier: 1, setup: '500', links: WITH500 }).row.setup_fee], [{ tier: 1, monthly: 1500, setup: 500, problems: [] }, 500])
check('picking none or the standard one by name', [signupOffer({ tier: 1, setup: 'none', links: WITH500 }).setup, signupOffer({ tier: 1, setup: 'standard', links: WITH500 }).setup], [0, 2500])
check('the signup page sends a $500 signup to the $500 link, and a $2,500 one to the standard link', [signupPlan({ signup: { id: ID, setup_fee: 500, monthly_fee: 1500, tier: 1 }, state: {}, links: WITH500 }).setup.link, signupPlan({ signup: { id: ID, setup_fee: 2500, monthly_fee: 1500, tier: 1 }, state: {}, links: WITH500 }).setup.link], [`https://buy.stripe.com/s500?client_reference_id=${ID}`, `https://buy.stripe.com/setup?client_reference_id=${ID}`])
check('a fee no link charges gets no button, never a wrong charge', [signupPlan({ signup: { id: ID, setup_fee: 500, monthly_fee: 1500, tier: 1 }, state: {}, links: LINKS }).setup.link, signupPlan({ signup: { id: ID, setup_fee: 750, monthly_fee: 1500, tier: 1 }, state: {}, links: WITH500 }).setup.link], ['', ''])
check('both client pages are handed the $500 link by the database', [/'stripe_setup_500_link'/.test(read('supabase/client-signups.sql')), /'stripe_setup_500_link'/.test(read('supabase/client-billing.sql'))], [true, true])
check('the maker offers them by name', [/choices\.map\(\(c\) =>/.test(read('src/components/SignupLinkPanel.jsx')), read('src/components/SignupLinkPanel.jsx').includes('data-signup-setup={c.key}')], [true, true])
check('the add form offers the fee too', [read('src/components/AddClientForm.jsx').includes('data-setup-option={c.key}'), /setup_fee: setup \? fees\.find/.test(read('src/components/AddClientForm.jsx'))], [true, true])
check('Payments, Stripe has a box for it', [read('src/components/StripePanel.jsx').includes("['Setup fee link ($500)', 'setup500',"), read('src/lib/stripeLinks.js').includes("export const SETUP_500_KEY = 'stripe_setup_500_link'")], [true, true])
// --- the $1,500 setup fee: a third link, the same way -------------------------
// "Add this as 1500 set up fee option to the set up client link where they pay"
// (2026-12-04).
const WITH1500 = { ...WITH500, stripe_setup_1500_link: 'https://buy.stripe.com/s1500' }
check('with its link saved, $1,500 is offered between the standard fee and $500', setupChoices(WITH1500).map((c) => [c.key, c.amount, c.ready]), [['standard', 2500, true], ['1500', 1500, true], ['500', 500, true], ['none', 0, true]])
check('a link with the $1,500 setup fee', [signupOffer({ tier: 1, setup: '1500', links: WITH1500 }), signupRow({ businessName: 'A', tier: 1, setup: '1500', links: WITH1500 }).row.setup_fee], [{ tier: 1, monthly: 1500, setup: 1500, problems: [] }, 1500])
check('with no $1,500 link saved a link for it cannot be made, and the reason names the amount', signupOffer({ tier: 1, setup: '1500', links: WITH500 }).problems, ['There is no $1,500 setup fee link saved. Add it on Payments, under Stripe, or pick another setup fee.'])
check('the signup page sends each fee to the link that charges it', [1500, 500, 2500].map((fee) => signupPlan({ signup: { id: ID, setup_fee: fee, monthly_fee: 1500, tier: 1 }, state: {}, links: WITH1500 }).setup.link), [`https://buy.stripe.com/s1500?client_reference_id=${ID}`, `https://buy.stripe.com/s500?client_reference_id=${ID}`, `https://buy.stripe.com/setup?client_reference_id=${ID}`])
check('the $1,500 setup fee is not mixed up with the $1,500 a month link', [signupPlan({ signup: { id: ID, setup_fee: 1500, monthly_fee: 1500, tier: 1 }, state: {}, links: WITH1500 }).monthly.link, signupPlan({ signup: { id: ID, setup_fee: 1500, monthly_fee: 1500, tier: 1 }, state: {}, links: WITH500 }).setup.link], [`https://buy.stripe.com/m1500?client_reference_id=${ID}`, ''])
check('a standard fee that is itself $1,500 is offered once, not twice', setupChoices({ ...WITH1500, stripe_setup_link_amount: '1500' }).map((c) => c.key), ['standard', '500', 'none'])
check('both client pages are handed the $1,500 link by the database', [/'stripe_setup_1500_link'/.test(read('supabase/client-signups.sql')), /'stripe_setup_1500_link'/.test(read('supabase/client-billing.sql'))], [true, true])
check('Payments, Stripe has a box for it too, and the box is saved', [read('src/components/StripePanel.jsx').includes("['Setup fee link ($1,500)', 'setup1500',"), read('src/lib/stripeLinks.js').includes("export const SETUP_1500_KEY = 'stripe_setup_1500_link'"), (read('src/lib/stripeLinks.js').match(/SETUP_1500_KEY/g) || []).length], [true, true, 4])
check('a payment link lives in settings, never in the code', /buy\.stripe\.com\/[A-Za-z0-9]{16,}/.test([read('src/lib/stripeLinks.js'), read('src/lib/clientBilling.js'), read('src/lib/clientSignup.js'), read('supabase/client-signups.sql'), read('supabase/client-billing.sql'), read('docs/client-signup.md'), read('docs/stripe-setup.md')].join('\n')), false)

check('the row that is saved', signupRow({ businessName: '  Northside Heating ', email: ' Owner@Example.com ', tier: 2, links: LINKS, by: 'Ethan' }), { row: { business_name: 'Northside Heating', contact_email: 'owner@example.com', tier: 2, monthly_fee: 2500, setup_fee: 2500, created_by: 'Ethan' } })
check('the email is optional', signupRow({ businessName: 'A', tier: 1, withSetup: false, links: LINKS }).row, { business_name: 'A', contact_email: null, tier: 1, monthly_fee: 1500, setup_fee: 0, created_by: null })
check('no name, a bad email and a plan with no link are refused with the reason', [Boolean(signupRow({ businessName: ' ', tier: 1, links: LINKS }).error), Boolean(signupRow({ businessName: 'A', email: 'nope', tier: 1, links: LINKS }).error), Boolean(signupRow({ businessName: 'A', tier: 3, links: LINKS }).error), signupRow({ businessName: 'A', tier: 3, links: LINKS }).row], [true, true, true, undefined])

// --- the client's page -------------------------------------------------------
const state = (over = {}) => ({ setup_paid: false, setup_paid_on: null, monthly_started: false, monthly_started_on: null, form_submitted_at: null, ...over })
const data = (signup = {}, st = {}, extra = {}) => ({ signup: { id: ID, business_name: 'Northside Heating', contact_email: 'owner@example.com', tier: 1, monthly_fee: 1500, setup_fee: 2500, ...signup }, state: state(st), onboarding_token: null, links: LINKS, ...extra })
const brief = (p) => [p.stage, p.setup.status, p.monthly.status, p.form.status]

{
  const p = signupPlan(data())
  check('nothing paid: both payments offered, the form locked', brief(p), ['pay', 'due', 'not-started', 'locked'])
  check('the buttons carry the SIGNUP id for the webhook, and the email', [p.setup.link, p.monthly.link], [`https://buy.stripe.com/setup?client_reference_id=${ID}&prefilled_email=owner%40example.com`, `https://buy.stripe.com/m1500?client_reference_id=${ID}&prefilled_email=owner%40example.com`])
  check('the plan is said in the client\'s words', [p.name, p.monthly.package.name, p.monthly.package.includes.length > 0, p.monthly.amount, p.setup.amount], ['Northside Heating', 'CRM / Marketing Maintenance', true, 1500, 2500])
}
{
  const p = signupPlan(data({}, { setup_paid: true, setup_paid_on: '2026-11-27' }))
  check('the setup fee in but no form link came back: its button goes, the monthly one stays, the form stays locked', [brief(p), p.setup.link, Boolean(p.monthly.link), p.form.path], [['pay', 'paid', 'not-started', 'locked'], '', true, ''])
  // 2026-12-15: "make so they can also start filling out onboarding form even if monthly is not paid yet".
  const q = signupPlan(data({}, { setup_paid: true, setup_paid_on: '2026-11-27' }, { onboarding_token: 'tok123' }))
  check('the setup fee in: the form opens before the monthly, which is still offered and still owed', [brief(q), q.form.path, Boolean(q.monthly.link), q.paid], [['pay', 'paid', 'not-started', 'open'], '/onboarding/tok123', true, false])
  check('the CRM list says when the form came in before the monthly', signupStatus({ client_id: 'c', setup_fee: 2500, state: { setup_paid: true, form_submitted_at: '2026-12-15T10:00:00Z' } }).label, 'Setup fee paid, monthly not started, form in')
}
{
  const p = signupPlan(data({}, { monthly_started: true }))
  check('the subscription first, no form link: the setup fee is still owed, the form locked', brief(p), ['pay', 'due', 'active', 'locked'])
  check('the subscription first, with the form link: the form opens while the setup fee is still owed', brief(signupPlan(data({}, { monthly_started: true }, { onboarding_token: 't' }))), ['pay', 'due', 'active', 'open'])
}
{
  const p = signupPlan(data({}, { setup_paid: true, monthly_started: true }, { onboarding_token: 'tok123' }))
  check('both in: the form opens, at their onboarding link', [brief(p), p.form.path, p.setup.link, p.monthly.link, p.paid], [['form', 'paid', 'active', 'open'], '/onboarding/tok123', '', '', true])
}
check('both in but no form link came back: the form stays locked rather than linking nowhere', brief(signupPlan(data({}, { setup_paid: true, monthly_started: true }))), ['form', 'paid', 'active', 'locked'])
check('the form in: done', brief(signupPlan(data({}, { setup_paid: true, monthly_started: true, form_submitted_at: '2026-11-27T15:00:00Z' }, { onboarding_token: 'tok123' }))), ['done', 'paid', 'active', 'done'])
{
  const p = signupPlan(data({ setup_fee: 0, tier: 2, monthly_fee: 2500, contact_email: null }))
  check('no setup fee: one payment, and no setup step at all', [brief(p), p.setup.link, p.monthly.link], [['pay', 'none', 'not-started', 'locked'], '', `https://buy.stripe.com/m2500?client_reference_id=${ID}`])
  check('and the subscription alone opens the form', brief(signupPlan(data({ setup_fee: 0 }, { monthly_started: true }, { onboarding_token: 't' }))), ['form', 'none', 'active', 'open'])
}
check('a setup fee the saved link does not charge is never offered a wrong link', [signupPlan(data({ setup_fee: 1000 })).setup.link, signupPlan(data({ setup_fee: 1000 })).setup.status], ['', 'due'])
check('a monthly price with no saved link is never offered another price\'s link', signupPlan(data({ tier: 3, monthly_fee: 3500 })).monthly.link, '')
check('only an https link ever goes to a client', signupPlan({ ...data(), links: { ...LINKS, stripe_setup_link: 'javascript:alert(1)', stripe_monthly_1500_link: 'http://buy.stripe.com/x' } }).setup.link + signupPlan({ ...data(), links: { ...LINKS, stripe_monthly_1500_link: 'http://buy.stripe.com/x' } }).monthly.link, '')
check('an empty answer does not throw', brief(signupPlan(null)), ['pay', 'none', 'not-started', 'locked'])

// --- the CRM's list ----------------------------------------------------------
const row = (over = {}, st = {}) => ({ id: 's1', business_name: 'Northside Heating', tier: 1, monthly_fee: 1500, setup_fee: 2500, opened_at: null, client_id: null, finished_at: null, revoked: false, state: state(st), ...over })
check('where a link stands, in order', [
  signupStatus(row()).key,
  signupStatus(row({ opened_at: '2026-11-27T10:00:00Z' })).key,
  signupStatus(row({ client_id: 'c1' }, { setup_paid: true })).label,
  signupStatus(row({ client_id: 'c1' }, { monthly_started: true })).label,
  signupStatus(row({ client_id: 'c1' }, { setup_paid: true, monthly_started: true })).key,
  signupStatus(row({ client_id: 'c1' }, { setup_paid: true, monthly_started: true, form_submitted_at: 'x' })).key,
  signupStatus(row({ revoked: true })).key,
], ['sent', 'opened', 'Setup fee paid, monthly not started', 'Monthly started, setup fee not paid', 'form', 'done', 'cancelled'])
check('no setup fee: the subscription alone is paid in full', signupStatus(row({ setup_fee: 0, client_id: 'c1' }, { monthly_started: true })).key, 'form')
check('a cancelled link that was paid anyway is still shown as paid: the money is real', signupStatus(row({ revoked: true, client_id: 'c1' }, { setup_paid: true, monthly_started: true })).key, 'form')
check('open links are the ones still worth chasing', [row(), row({ revoked: true }), row({ client_id: 'c1' }, { setup_paid: true, monthly_started: true, form_submitted_at: 'x' }), row({ client_id: 'c1' }, { setup_paid: true })].map(signupIsOpen), [true, false, false, true])
check('what a link charges, in a few words', [signupSummary(row()), signupSummary(row({ tier: 2, monthly_fee: 2500, setup_fee: 0 }))], ['$1,500 plan · $2,500 setup + $1,500/mo', 'Meta and Google · $2,500/mo'])
check('the message carries the link and no dashes', [signupMessage({ url: 'https://x/join/t' }).includes('https://x/join/t'), /[—–]/.test(signupMessage({ url: 'u' }))], [true, false])
// Their words, kept whole ("also make this the message", 2026-12-02).
check('the message, word for word', signupMessage({ url: 'https://x/join/t' }), 'Here is your link to get started with The Working Class Marketing:\nhttps://x/join/t\n\nIt takes you through payment first, then a short form about your business so we can start building your ads. Once that’s completed, we will get on our first onboarding call!')
// --- the Slack invite: in the message, on their signup page, at the end of the form
// "Add Slack link into copy message or have it in the form. And say this will
// be our primary form of communication going forward so join now" (2026-12-04).
const INVITE = 'https://join.slack.com/t/acme/shared_invite/zt-abc'
check('why to join, in their words', SLACK_WHY, 'This will be our primary form of communication going forward, so join now.')
check('the message with the Slack invite, word for word', signupMessage({ url: 'https://x/join/t', slack: INVITE }), `Here is your link to get started with The Working Class Marketing:\nhttps://x/join/t\n\nIt takes you through payment first, then a short form about your business so we can start building your ads. Once that’s completed, we will get on our first onboarding call!\n\nAlso join our Slack here:\n${INVITE}\n${SLACK_WHY}`)
check('with no invite saved the message is the one it always was', [signupMessage({ url: 'u', slack: '' }) === signupMessage({ url: 'u' }), slackMessageLines(''), /slack/i.test(signupMessage({ url: 'u' }))], [true, [], false])
check('no dashes in it either', /[—–]/.test(signupMessage({ url: 'u', slack: INVITE })), false)
check('only an https Slack address ever goes to a client', [INVITE, ` ${INVITE} `, 'https://the-team.slack.com/archives/C1', 'http://join.slack.com/t/acme', 'https://evil.example/join.slack.com/t/acme', 'https://notslack.com/t/acme', 'https://slack.com.evil.example/t', 'javascript:alert(1)', 'join us', '', null].map(slackInvite), [INVITE, INVITE, 'https://the-team.slack.com/archives/C1', '', '', '', '', '', '', '', ''])
check('a saved value that is not a Slack link never reaches the message', signupMessage({ url: 'u', slack: 'https://evil.example/x' }) === signupMessage({ url: 'u' }), true)
check('the signup page is handed the invite with its other settings, and shows it only when one is saved', [SLACK_INVITE_KEY, signupPlan({ ...data(), links: { ...LINKS, [SLACK_INVITE_KEY]: INVITE } }).slack, signupPlan(data()).slack, signupPlan({ ...data(), links: { ...LINKS, [SLACK_INVITE_KEY]: 'https://evil.example/x' } }).slack], ['client_slack_invite', INVITE, '', ''])
{
  const join = read('src/pages/ClientJoinPage.jsx')
  const form = read('src/pages/ClientOnboardingPage.jsx')
  const panel = read('src/components/SignupLinkPanel.jsx')
  check('their signup page has the card, with the line and a button that opens Slack in its own tab', [/\{plan\.slack && \(\s*<Panel as="section"[^>]*data-join-slack>/.test(join), join.includes('{SLACK_WHY}'), /href=\{plan\.slack\}\s*target="_blank"\s*rel="noreferrer"/.test(join)], [true, true, true])
  check('the form says it on the thank-you screen, from what its own token function hands it', [form.includes('setSlack(slackInvite(data.slack_invite))'), /\{slack && \(\s*<div[^>]*data-form-slack>/.test(form), form.includes('{SLACK_WHY}'), /href=\{slack\}\s*target="_blank"\s*rel="noreferrer"/.test(form)], [true, true, true, true])
  check('Copy message carries the saved invite, and the box to save it is under the maker', [panel.includes('signupMessage({ url: url(made), slack })'), panel.includes('data-signup-slack-input'), panel.includes('saveSlackInvite(slackDraft)')], [true, true, true])
  const store = read('src/lib/slackInviteStore.js')
  check('the box refuses anything that is not a Slack link, and an empty box clears it', [store.includes("if (String(value || '').trim() && !clean) throw new Error("), /upsert\(\{ key: SLACK_INVITE_KEY, value: clean,/.test(store)], [true, true])
  const signupSql = read('supabase/client-signups.sql')
  const slackSql = read('supabase/client-slack-invite.sql')
  check('the database hands it to the signup page and the form, and to no other client page', [/'stripe_monthly_3500_link', 'client_slack_invite'\)/.test(signupSql), slackSql.includes("'slack_invite', (select a.value from app_settings a where a.key = 'client_slack_invite'),"), /client_slack_invite/.test(read('supabase/client-billing.sql'))], [true, true, false])
  // THE INVITE IS SAVED IN SETTINGS, NEVER IN THE CODE: the repo is public
  // and the link lets whoever holds it into the workspace.
  const walk = (dir) => readdirSync(new URL(`../${dir}`, import.meta.url)).flatMap((f) => {
    const p = `${dir}/${f}`
    if (statSync(new URL(`../${p}`, import.meta.url)).isDirectory()) return walk(p)
    return /\.(js|jsx|mjs|ts|sql|md|txt|json|html|toml)$/.test(f) ? [p] : []
  })
  const real = /join\.slack\.com\/t\/[A-Za-z0-9-]+\/shared_invite\/zt-[A-Za-z0-9-]{8,}/
  check('no real Slack invite is written anywhere in the code, the SQL or the docs', ['src', 'scripts', 'supabase', 'docs', 'netlify', 'public'].flatMap(walk).filter((p) => real.test(read(p))), [])
}
check('a signup is finished once: a client made and not yet told', signupsToFinish([row(), row({ id: 's2', client_id: 'c1' }), row({ id: 's3', client_id: 'c2', finished_at: 'x' })]).map((r) => r.id), ['s2'])

// --- the wiring --------------------------------------------------------------
const sql = read('supabase/client-signups.sql')
check('the page reads through one token function the anon key can call', [sql.includes('create or replace function public.client_signup_load(p_token text)'), sql.includes('grant execute on function public.client_signup_load(text) to anon, authenticated')], [true, true])
check('only the webhook\'s service key can make a client from a signup', [sql.includes('revoke all on function public.client_signup_claim(uuid) from anon'), sql.includes('revoke all on function public.client_signup_claim(uuid) from authenticated'), sql.includes('grant execute on function public.client_signup_claim(uuid) to service_role')], [true, true, true])
check('the claim locks the signup, so two payments at once make one client', sql.includes('select * into s from client_signups where id = p_id for update'), true)
check('the form link is handed over only once both payments are in', /'onboarding_token', case when paid then/.test(sql), true)
check('the table is closed to everybody but the team', [sql.includes('alter table public.client_signups enable row level security'), /for all to authenticated/.test(sql), /to anon/.test(sql.slice(sql.indexOf('create policy'), sql.indexOf('end $$')))], [true, true, false])

const hook = read('supabase/functions/stripe-webhook/index.ts')
check('the webhook asks the claim only after no client has that id', hook.indexOf("if (rows?.[0]) return { client: rows[0], via: 'client_reference_id' }") < hook.indexOf('await claimSignup(db, clientRef)') && hook.includes("db.post('rpc/client_signup_claim', { p_id: ref }"), true)
check('and tells the channel about a client it made', [hook.includes("if (result.newClientId) await announceNewClient(result.newClientId)"), hook.includes("action: 'client_added'")], [true, true])

const page = read('src/pages/ClientJoinPage.jsx')
check('the page keeps asking while there is something to wait for, faster while a checkout is open, and stops when done', [page.includes('setInterval(tick, paying ? CHECK_WHILE_PAYING_MS : CHECK_EVERY_MS)'), page.includes("if (!stage || stage === 'done') return undefined"), page.includes("if (paying || document.visibilityState === 'visible') load()")], [true, true, true])

// THEY STAY ON THE PAGE. "Can we make it so they stay on same page when they
// pay the fees and it does not open a new window to pay each fee then they
// have to come back to fill out the form" (2026-12-02). Stripe's checkout
// cannot be drawn inside another page, so it is one small window this page
// runs: on to the next payment, shut when nothing is owed, then the form.
check('a pay button opens the checkout in a small window over the page', [/window\.open\(href, 'wc-checkout', `popup=yes,width=\$\{w\},height=\$\{h\}/.test(page), /onClick=\{payHere\('setup', setup\.link\)\}/.test(page), /onClick=\{payHere\('monthly', monthly\.link\)\}/.test(page)], [true, true, true])
check('where the browser refuses the window, the button is still a plain link to Stripe in a new tab', [/const w = openCheckout\(href\)\s*if \(!w\) return\s*e\.preventDefault\(\)/.test(page), /<GoButton href=\{setup\.link\} newTab/.test(page), /<GoButton href=\{monthly\.link\} newTab/.test(page)], [true, true, true])
check('when the setup fee lands, the same window goes on to the monthly plan', [/if \(paying === 'setup' && !setupOwed\) \{/.test(page), /w\.location\.href = nextLink\s*setPaying\('monthly'\)/.test(page)], [true, true])
check('when nothing is left to pay the window is closed', [/\} else if \(paying === 'monthly' && monthlyOn\) \{\s*closePay\(\)/.test(page), /payWindow\.current\?\.close\(\)/.test(page)], [true, true])
check('a window they shut themselves gives the button back', /if \(paying && payWindow\.current\?\.closed\) \{\s*payWindow\.current = null\s*setPaying\(''\)/.test(page), true)
check('paid while the page was open: the form opens by itself, in this tab', [/if \(stage === 'pay'\) sawUnpaid\.current = true/.test(page), /if \(stage !== 'form' \|\| !sawUnpaid\.current \|\| !formPath\) return undefined/.test(page), /setTimeout\(\(\) => window\.location\.assign\(formPath\), FORM_OPENS_AFTER_MS\)/.test(page), /<GoButton href=\{form\.path\} data-form-button>/.test(page)], [true, true, true, true])
check('a signup opened already paid does not jump: the button is there', /const sawUnpaid = useRef\(false\)/.test(page), true)
check('/join/back is where Stripe can send people: it never loads a signup', [/const RETURN_TOKEN = 'back'/.test(page), /return token === RETURN_TOKEN \? <BackFromStripe \/> : <Signup token=\{token\} \/>/.test(page)], [true, true])
check('in the checkout window it waits for the page to steer it; alone it goes back to the signup this browser had open', [/viaWindow \? 8000 : 400/.test(page), /if \(viaWindow\) window\.close\(\)/.test(page), /window\.location\.replace\(`\/join\/\$\{token\}`\)/.test(page), /\/\^\[A-Za-z0-9_-\]\{20,\}\$\/\.test\(token\)/.test(page)], [true, true, true, true])
check('the only thing kept on the device is which signup was open', [(page.match(/localStorage\.(setItem|getItem)\(REMEMBER_KEY/g) || []).length, /sessionStorage|indexedDB/.test(page)], [2, false])
check('no em dash in what a client reads', /[—–]/.test(page.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')), false)

// THE CHANNEL HEARS THE MONEY. "Make sure there is a CRM update message when
// a client pays through the onboarding link and when they finish the form"
// (2026-12-02). The payment line is posted by the database, on the payments
// table, so it needs nobody's page open; the form line by the form page.
const note = read('supabase/signup-payment-note.sql')
const noteCode = note.replace(/^\s*--.*$/gm, '')
check('a payment that has just become paid is what posts, and only that', [/if new\.status is distinct from 'paid' or new\.client_id is null then\s*return new;/.test(noteCode), /if tg_op = 'UPDATE' and old\.status = 'paid' then\s*return new;/.test(noteCode), /after insert or update of status on public\.payments\s*for each row execute function public\.signup_payment_note\(\)/.test(noteCode)], [true, true, true])
check('only for a client who came through a signup link', /from public\.client_signups g\s*where g\.client_id = new\.client_id and g\.claimed_at > now\(\) - interval '60 days'/.test(noteCode), true)
check('what is paid is read the way the signup page reads it', /st := public\.client_signup_state\(s\.id\);/.test(noteCode), true)
check('one line for the setup fee and one for the plan starting, each once', [/subj := 'signup-pay:' \|\| s\.id::text \|\| ':' \|\| k;/.test(noteCode), /if exists \(select 1 from public\.team_digests d where d\.kind = 'client' and d\.subject = subj\) then\s*continue;/.test(noteCode), /foreach k in array array\['setup', 'monthly'\]::text\[\] loop/.test(noteCode)], [true, true, true])
check('the line says who, how much, through what, and what is still to come', [/'paid the \$' \|\| to_char\(amount, 'FM999,999,990'\) \|\| ' setup fee'/.test(noteCode), /'started the \$' \|\| to_char\(amount, 'FM999,999,990'\) \|\| '\/mo plan'/.test(noteCode), /' through their signup link · ' \|\| left_to_do/.test(noteCode), ['Monthly plan not started yet', 'Setup fee not paid yet', 'All paid. Waiting on their onboarding form', 'All paid, and their form is in'].every((w) => noteCode.includes(`'${w}'`))], [true, true, true, true])
check('IT CAN NEVER FAIL A PAYMENT: everything is inside a block that swallows any error', [/exception when others then\s*null;\s*end;\s*return new;\s*end \$\$;/.test(noteCode), (noteCode.match(/return new;/g) || []).length], [true, 3])
check('the webhook is read from the vault at that moment, never written down', [/hook := public\.slack_webhook\(\);/.test(noteCode), /hooks\.slack\.com/.test(note)], [true, false])
check('it is logged under a kind the log allows', /'client',\s*case when posted then 'sent'/.test(noteCode), true)
check('nobody can call it by hand, and the file can be run again', [/revoke all on function public\.signup_payment_note\(\) from public, anon, authenticated;/.test(noteCode), /if not exists \(\s*select 1 from pg_trigger\s*where tgname = 'signup_payment_note'/.test(noteCode)], [true, true])
check('and the form page tells the channel the moment the form is sent', /announceForm\(token, form\)\.catch\(\(\) => \{\}\)/.test(read('src/pages/ClientOnboardingPage.jsx')), true)

const app = read('src/App.jsx')
check('the route is public, on the CRM and on the client-facing site', (app.match(/<Route path="\/join\/:token" element=\{<ClientJoinPage \/>\} \/>/g) || []).length, 2)
check('Netlify serves it from the client shell', /from = "\/join\/\*"\s*\n\s*to = "\/client\.html"/.test(read('netlify.toml')), true)
check('the Clients page has the button, and the CRM finishes a signup when a page opens', [read('src/pages/ClientsPage.jsx').includes('<SignupLinkPanel onClientMade={loadClients} />'), read('src/components/Layout.jsx').includes('m.finishSignups()')], [true, true])
const store = read('src/lib/clientSignupStore.js')
check('finishing is claimed first with a write only one browser can win', store.includes(".update({ finished_at: new Date().toISOString() }).eq('id', s.id).is('finished_at', null).select('id')") && store.indexOf("is('finished_at', null).select('id')") < store.indexOf('createOnboardingTasks({ id: s.client_id'), true)

if (failures) {
  console.log(`\n${failures} check(s) failed`)
  process.exit(1)
}
console.log('\nAll client signup checks passed')
