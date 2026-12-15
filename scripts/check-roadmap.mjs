// Self-check for the marketing checkup and the 90-day roadmap built from it.
// Run: node scripts/check-roadmap.mjs
//
// The rule: A ROADMAP IS BUILT ONLY FROM WHAT THE CLIENT ANSWERED, IN THE
// ORDER THAT STOPS MONEY LEAKING FIRST. Nothing unanswered is guessed, no
// step promises work outside their plan without saying so, and every number
// it quotes names its source.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { createElement } from 'react'
import { Circle, Document, Font, Image, Page, Path, Svg, Text, View, renderToBuffer } from '@react-pdf/renderer'
import { rolldown } from 'rolldown'
import { emailAddress, emailStatus, firstName, roadmapEmail } from '../src/lib/roadmapEmail.js'
import { STUCK_AFTER_MS, createRoadmapEmailHandler } from '../supabase/functions/roadmap-email/handler.js'
import { CHECKUP, CHECKUP_GROUPS, CHECKUP_KEYS, answerLabel, checkupProgress, cleanCheckup, formatCheckup, toggleAnswer } from '../src/lib/marketingCheckup.js'
import { ADDONS_PER_PHASE, AREAS, EVIDENCE, LEAD_STANDARD, LEVELS, PHASES, PHASE_SIZE, PLAN_COVERS, ROADMAP_NEEDS, buildRoadmap, leadMath, levelOf, planCovers, reviewTarget } from '../src/lib/roadmap.js'
import { phaseScale, roadmapDocument, roadmapFileName, stepHeight } from '../src/lib/roadmapPdf.js'
import { PUBLIC_CHECKUP_KEYS, TEAM_ONLY_CHECKUP_KEYS, buildClientRoadmap, easternDay, roadmapPdfStart } from '../src/lib/clientRoadmap.js'

let failures = 0
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failures++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`)
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`)
}
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
const at = (p) => new URL(`../${p}`, import.meta.url).pathname

// A business with almost nothing in place, and one with everything.
const WEAK = {
  business_name: 'Northside Heating & Air', industry_trade: 'HVAC', service_area: 'Round Rock, TX', service_radius_miles: 25, target_cities: 'Georgetown, Pflugerville, Hutto', most_profitable_service: 'Full system replacements', reviews_count: '14', reviews_star_rating: '4.3', busy_season: 'Slow in Feb', main_goal: '30 booked jobs a month and two new techs busy', current_offers_guarantees: '',
  checkup: { team_size: 'small', customer_mix: 'homes', job_value: 'v3', membership: 'no', financing: 'no', spanish: 'served', gbp: 'yes_locked', review_ask: 'verbal', review_reply: 'none', gbp_upkeep: 'never', maps_rank: 'no', lsa: 'unsure', google_ads: 'never', seo: 'never', listings: ['yelp'], site: 'dated', site_has: ['photos'], site_tracking: 'no', accounts: ['fb_page'], socials: ['facebook'], meta_ads: 'boost', ad_spend: 'low', content: 'some', on_camera: 'maybe', phone_line: 'personal', missed_call: 'voicemail', after_hours: 'voicemail', call_booking: 'unsure', reply_speed: 'day', inbox: 'many', follow_up: 'none', estimate_chase: 'manual', crm: 'paper', past_list: 'mid', past_touch: 'never', lead_sources: ['referrals', 'lead_sites'], leads_now: 'l0', capacity: 'c5', close_rate: 'mid', print: ['cards'], hiring: 'soon', top_goal: 'leads' },
}
const STRONG = {
  business_name: 'Summit Plumbing', industry_trade: 'Plumbing', service_area: 'Denver, CO', service_radius_miles: 30, most_profitable_service: 'Water heater installs', reviews_count: '212', reviews_star_rating: '4.9', current_offers_guarantees: '$50 off',
  checkup: { gbp: 'yes_access', review_ask: 'auto', review_reply: 'all', gbp_upkeep: 'often', maps_rank: 'yes', lsa: 'running', google_ads: 'running', seo: 'now', site: 'good', site_has: ['call', 'form', 'booking', 'reviews', 'photos', 'services', 'cities', 'chat'], site_tracking: 'yes', accounts: ['domain', 'fb_page', 'ad_account', 'gbp', 'google_ads'], socials: ['facebook', 'instagram'], meta_ads: 'running', content: 'lots', on_camera: 'yes', phone_line: 'business', missed_call: 'auto', after_hours: 'live', call_booking: 'high', reply_speed: 'five', inbox: 'one', follow_up: 'auto', estimate_chase: 'auto', crm: 'software', past_list: 'big', past_touch: 'monthly', leads_now: 'l11', print: ['wraps', 'signs', 'hangers', 'cards'], top_goal: 'quality', job_value: 'v2', close_rate: 'good' },
}
const START = '2026-12-07'
const plan = (intake, client) => buildRoadmap({ client: { name: intake.business_name, ...client }, intake, start: START })
const steps = (r) => r.phases.flatMap((p) => p.steps)
const ids = (r) => r.phases.map((p) => p.steps.map((s) => s.id))

// ------------------------------------------------------------ the checkup
check('every question has a key that is its own, a label, and a place in the team\'s list', [CHECKUP_KEYS.filter((k) => CHECKUP[k].key !== k || !CHECKUP[k].label), CHECKUP_KEYS.filter((k) => CHECKUP_GROUPS.filter((g) => g.keys.includes(k)).length !== 1)], [[], []])
check('the nine systems in the picture are each asked about: website, missed call text back, print, one inbox, business phone, local SEO, reviews, campaigns to past customers, lead follow-up', ['site', 'missed_call', 'print', 'inbox', 'phone_line', 'seo', 'review_ask', 'past_touch', 'follow_up'].filter((k) => !CHECKUP[k]), [])
check('what research added on top: after hours, call booking, open estimates, maintenance plan, financing, hiring, Spanish, who holds the logins, other listings', ['after_hours', 'call_booking', 'estimate_chase', 'membership', 'financing', 'hiring', 'spanish', 'accounts', 'listings'].filter((k) => !CHECKUP[k]), [])
check('only real answers are kept: an unknown question or answer is left out, and "None of these" stands alone', cleanCheckup({ gbp: 'no', lsa: 'whatever', made_up: 'x', site_has: ['call', 'none', 'lasers'], print: ['none'], socials: [], tried_before: '  SEO company  ' }), { gbp: 'no', site_has: ['call'], print: ['none'], tried_before: 'SEO company' })
check('a saved checkup that is not an object is nothing', [cleanCheckup(null), cleanCheckup('x'), cleanCheckup([1])], [{}, {}, {}])
check('tapping a tap-all answer: on, off, and none clears the rest', [toggleAnswer([], 'call'), toggleAnswer(['call', 'form'], 'call'), toggleAnswer(['call'], 'none'), toggleAnswer(['none'], 'form')], [['call'], ['form'], ['none'], ['form']])
check('an answer in the words they tapped', [answerLabel('gbp', 'yes_locked'), answerLabel('print', ['wraps', 'signs']), answerLabel('gbp', ''), answerLabel('nope', 'x')], ['Yes, but I cannot get into it', 'Truck or van wraps, Yard signs', '', ''])
check('how much is answered', (({ answered, total, required, requiredTotal }) => [answered, total === CHECKUP_KEYS.length, required, requiredTotal])(checkupProgress(WEAK.checkup)), [42, true, 16, 16])
check('the pasteable summary is grouped, in their words', [formatCheckup({ gbp: 'no', missed_call: 'voicemail' }), formatCheckup({})], ['GOOGLE\nDo you have a Google Business Profile?: No\n\nWHEN A LEAD COMES IN\nYou miss a call. What happens?: It goes to voicemail', ''])

// ------------------------------------------------------------ the areas
check('twelve areas, and their weights add up to 100', [AREAS.length, AREAS.reduce((n, a) => n + a.weight, 0)], [12, 100])
check('catching a lead counts for more than any one way of finding one', AREAS.find((a) => a.key === 'response').weight === Math.max(...AREAS.map((a) => a.weight)), true)
check('the words for a score', [null, 0, 34, 35, 69, 70, 89, 90, 100].map((n) => LEVELS[levelOf(n)].label), ['Not answered', 'Fix first', 'Fix first', 'Needs work', 'Needs work', 'Solid', 'Solid', 'Strong', 'Strong'])

const weak = plan(WEAK, { tier: 1 })
const strong = plan(STRONG, { tier: 2 })
check('almost nothing in place scores low; everything in place scores high', [weak.score < 40, weak.headline, strong.score >= 90, strong.headline], [true, 'A lot of room to grow', true, 'Strong. Time to scale'])
check('the three biggest leaks are the ones that count most and score worst', [weak.leaks.map((x) => x.key), strong.leaks], [['response', 'followup', 'reviews'], []])
check('what was found is said in plain words, from their own answers', [weak.areas.find((x) => x.key === 'reviews').finding, weak.areas.find((x) => x.key === 'response').finding, weak.areas.find((x) => x.key === 'customers').finding], ['14 Google reviews at 4.3 stars. Customers are asked in person, sometimes.', 'Missed calls go to voicemail. New leads wait until later the same day.', 'A list of 100 to 500 past customers who never hear from you.'])
// NOTHING UNANSWERED IS GUESSED.
const partial = plan({ checkup: { gbp: 'no', review_ask: 'none', lsa: 'none', seo: 'never', site: 'none', meta_ads: 'never', content: 'few', phone_line: 'personal' } }, {})
check('an area nobody answered has no score and is left out of the total', [partial.areas.find((x) => x.key === 'customers').score, partial.areas.find((x) => x.key === 'customers').levelLabel, partial.areas.find((x) => x.key === 'print').score, partial.score > 0], [null, 'Not answered', null, true])
check('and no step is made for a question nobody answered', steps(partial).filter((s) => ['missed_call', 'speed', 'follow_up', 'past', 'print', 'estimates', 'calls'].includes(s.id)).map((s) => s.id), [])
const thin = plan({ checkup: { gbp: 'no', lsa: 'none' } }, { tier: 1 })
check(`a roadmap needs ${ROADMAP_NEEDS} of the key answers: with fewer there is no plan, only what is missing`, [thin.ready, steps(thin).length, thin.targets, thin.needs, thin.progress.required, partial.ready], [false, 0, [], [], 2, true])
check('no answers at all is not an error', (({ ready, score, headline }) => [ready, score, headline])(buildRoadmap({ client: { name: 'A' }, intake: null })), [false, null, 'Not enough answers yet'])

// ------------------------------------------------------------ the order
check('three phases of thirty days', PHASES.map((p) => [p.name, p.from, p.to]), [['Catch every lead', 1, 30], ['Get found', 31, 60], ['Scale what works', 61, 90]])
check('dated from day one', [weak.phases.map((p) => p.dates), weak.start, weak.end], [['Dec 7 to Jan 5', 'Jan 6 to Feb 4', 'Feb 5 to Mar 6'], '2026-12-07', '2027-03-06'])
// CATCH EVERY LEAD COMES FIRST: no money goes into finding people until the
// call, the reply and the follow-up are fixed.
check('the leaks are closed in phase one, before anything brings in more', ['lead_desk', 'missed_call', 'speed', 'follow_up'].filter((id) => !ids(weak)[0].includes(id)), [])
check('ads launch in phase one after the phone is fixed, are tuned in phase two, and get more budget in phase three', [ids(weak)[0].indexOf('meta_launch') > ids(weak)[0].indexOf('follow_up'), ids(weak)[1].includes('meta_tune'), ids(weak)[2].includes('scale')], [true, true, true])
check('the last step of the 90 days is always the review, and the next 90', [weak, strong, partial].map((r) => r.phases[2].steps.at(-1).id), ['review', 'review', 'review'])
check(`a phase holds ${PHASE_SIZE} steps, no more than ${ADDONS_PER_PHASE} of them add-ons`, [weak, strong, partial, plan(WEAK, {}), plan(WEAK, { foundation: true })].flatMap((r) => r.phases.filter((p) => p.steps.length > PHASE_SIZE || p.steps.filter((s) => s.addon).length > ADDONS_PER_PHASE)), [])
check('a step is on the roadmap once', [weak, plan(WEAK, {})].map((r) => { const all = [...steps(r), ...r.later, ...r.extras].map((s) => s.id); return all.length - new Set(all).size }), [0, 0])
check('what they want most is pulled forward', [plan({ ...WEAK, checkup: { ...WEAK.checkup, top_goal: 'reviews' } }, { tier: 2 }).phases.findIndex((p) => p.steps.some((s) => s.id === 'review_push')) <= plan(WEAK, { tier: 2 }).phases.findIndex((p) => p.steps.some((s) => s.id === 'review_push')), steps(plan({ ...WEAK, checkup: { ...WEAK.checkup, top_goal: 'leaks' } }, { tier: 1 })).find((s) => s.id === 'missed_call').priority > steps(weak).find((s) => s.id === 'missed_call').priority], [true, true])
check('a business with it all in place gets no fix-it steps, only tuning and scale', [ids(strong), strong.extras.length, strong.later.length], [[['lead_desk', 'meta_launch'], ['lsa', 'search', 'meta_tune', 'video'], ['scale', 'referrals', 'review']], 0, 0])
check('the setup step says only the parts they are missing', [steps(weak).find((s) => s.id === 'lead_desk').title, steps(strong).find((s) => s.id === 'lead_desk').title], ['Set up one number, one inbox and one board for every lead', 'Measure every call and every form'])
check('each step says what we do and how anybody can tell it is done', [weak, strong, partial].flatMap((r) => [...steps(r), ...r.later, ...r.extras]).filter((s) => !s.title || !s.us || !s.done || !s.areaName).map((s) => s.id), [])
check('a step is written to their business: the job they want, where they work, their towns', [steps(weak).find((s) => s.id === 'meta_launch').us.includes('Full system replacements, within 25 miles of Round Rock, TX'), [...steps(weak), ...weak.extras].find((s) => s.id === 'cities').us.includes('Georgetown, Pflugerville, Hutto')], [true, true])

// ------------------------------------------------------------ their plan
check('what each plan covers', [PLAN_COVERS[1], PLAN_COVERS.foundation.includes('website'), PLAN_COVERS.foundation.includes('meta'), PLAN_COVERS[2].includes('lsa'), [1, 2, 3, 'foundation'].every((k) => PLAN_COVERS[k].includes('crm'))], [['crm', 'meta', 'content'], true, false, true, true])
check('the plan is read off the client', [planCovers({ tier: 1 }), planCovers({ monthly_fee: 2500 }) === PLAN_COVERS[2], planCovers({ foundation: true, tier: 1 }) === PLAN_COVERS.foundation, planCovers({}), planCovers(null)], [PLAN_COVERS[1], true, true, null, null])
const addons = (r) => [...new Set([...steps(r), ...r.extras].filter((s) => s.addon).map((s) => s.service))].sort()
check('A STEP OUTSIDE THEIR PLAN IS MARKED, never quietly promised', [addons(weak), addons(plan(WEAK, { tier: 2 })), addons(plan(WEAK, { foundation: true }))], [['gbp', 'lsa', 'past', 'print', 'reviews', 'search', 'seo', 'website'], ['print', 'seo', 'website'], ['content', 'meta', 'print', 'search']])
check('work they pay for is never crowded out by add-ons: everything in the plan is on the phases or after them, never in the add-on list', [weak.extras.filter((s) => !s.addon), weak.later.filter((s) => s.addon)], [[], []])
const unknown = plan(WEAK, {})
check('a client whose plan is not set gets no marks at all', [unknown.planKnown, [...steps(unknown), ...unknown.later].filter((s) => s.addon).length, unknown.extras.length, unknown.later.length > 0], [false, 0, 0, true])

// ------------------------------------------------------------ what it says
const all = [weak, strong, partial, unknown, plan(WEAK, { tier: 2 }), plan(WEAK, { foundation: true })]
const everyStep = all.flatMap((r) => [...steps(r), ...r.later, ...r.extras])
const said = [...everyStep.flatMap((s) => [s.title, s.us, s.you, s.done, s.why]), ...all.flatMap((r) => [...r.areas.map((x) => x.finding), ...r.targets.flatMap((t) => [t.label, t.from, t.to]), ...r.needs, r.headline, r.math?.text]), ...PHASES.flatMap((p) => [p.name, p.goal]), ...Object.values(EVIDENCE).map((e) => e.text)].filter(Boolean)
check('no long dashes in anything a client reads', said.filter((t) => /[—–]/.test(t)), [])
// Google's rules and the FTC's: every customer is asked. The roadmap never
// promises to send only the happy ones to Google.
check('REVIEWS ARE NEVER GATED: every customer is asked, and nothing steers only happy ones to Google', [steps(plan(WEAK, { tier: 2 })).find((s) => s.id === 'review_ask').us.includes('Every customer is asked'), said.filter((t) => /only (the )?(happy|satisfied|5.star)|unhappy (customers|ones) (are|go|get) (sent|kept|routed)|(block|stop|prevent|filter)[a-z]* (bad|negative) reviews/i.test(t))], [true, []])
check('every number it quotes names where it came from', [Object.entries(EVIDENCE).filter(([, e]) => !e.text || !e.source || !/^https:\/\//.test(e.url)).map(([k]) => k), everyStep.filter((s) => s.evidence && !EVIDENCE[s.evidence]).map((s) => s.id), everyStep.filter((s) => s.evidence && s.source !== EVIDENCE[s.evidence].source).length], [[], [], 0])
check('and the roadmap lists the sources its phases used, once each', [weak.sources.length === new Set(steps(weak).filter((s) => s.evidence).map((s) => EVIDENCE[s.evidence].source)).size, weak.sources.every((s) => s.url && s.source), strong.sources.map((s) => s.source)], [true, true, ['Google Local Services Help']])
check('a step still reads with its number taken out', everyStep.filter((s) => /\d+ percent|\d times/.test(`${s.us} ${s.you} ${s.done} ${s.title}`) && s.id !== 'scale').map((s) => s.id), [])
check(`the lead target is the agency's standard: ${LEAD_STANDARD} a week`, [LEAD_STANDARD, weak.targets[0], strong.targets[0].to, weak.targets[1].to], ['5 to 7', { label: 'New leads a week', from: '0 to 2', to: '5 to 7 or more' }, 'Up by a quarter', 'Inside 5 minutes'])
check('the next review count worth aiming for', [0, 14, 22, 48, 100, 212].map(reviewTarget), [25, 25, 50, 75, 150, 250])
check('what a lead is worth is worked from their own two answers, and not at all without them', [leadMath({ job_value: 'v3', close_rate: 'mid' }).monthly, /not a promise/.test(weak.math.text), leadMath({ job_value: 'v3', close_rate: 'unsure' }), leadMath({})], [7600, true, null, null])
check('what we need from them follows what they said they can log in to', [weak.needs[0], weak.needs[1], weak.needs.at(-1), strong.needs.some((n) => /photos/.test(n))], ['Add us to your Facebook page. We send the link; it takes a minute.', 'Help us find who can log in to your Facebook ad account. You told us you cannot get into it.', 'Two minutes a week telling us which leads became jobs.', false])
check('openings are for the team: add-ons outside the plan, hiring, after hours, no maintenance plan, no financing, Spanish, lead sites', [weak.openings.length, /^11 steps are outside their plan/.test(weak.openings[0]), weak.openings.some((o) => /hiring campaign/.test(o)), strong.openings], [7, true, true, []])

// ------------------------------------------------------------ the PDF
const fonts = { anton: at('public/fonts/anton-400.woff'), regular: at('public/fonts/dm-sans-400.woff'), medium: at('public/fonts/dm-sans-500.woff'), bold: at('public/fonts/dm-sans-700.woff') }
check('the fonts and the mark the PDF is drawn with are in the site', [...Object.values(fonts), at('public/brand/wc-mark.jpg'), at('public/fonts/LICENSE.txt')].filter((f) => !existsSync(f)), [])
const pages = (buf) => (buf.toString('latin1').match(/\/Type\s*\/Page\b(?!s)/g) || []).length
for (const [name, r] of [['almost nothing in place', weak], ['everything in place', strong], ['plan not set', unknown]]) {
  const buf = await renderToBuffer(roadmapDocument({ roadmap: r, fonts, logo: at('public/brand/wc-mark.jpg'), prepared: '2026-12-04' }))
  check(`a real PDF is made, seven pages, for a business with ${name}`, [buf.subarray(0, 5).toString(), pages(buf), buf.length > 40000], ['%PDF-', 7, true])
}
check('a phase fits its page: the cards are drawn a little smaller when they say a lot, never under 86 percent', [all.flatMap((r) => r.phases.map((p) => phaseScale(p.steps))).filter((k) => k < 0.86 || k > 1), phaseScale([]), stepHeight({ title: 'A', us: 'B', done: 'C' }) > 40], [[], 1, true])
check('a step is short enough to fit its card', everyStep.filter((s) => s.title.length > 62 || s.us.length > 270 || (s.you || '').length > 150 || s.done.length > 110).map((s) => s.id), [])
const pdf = read('src/lib/roadmapPdfCore.js')
check('the page footer sets no line height (with one, the library prints no footer at all)', [/const footText = \{ fontFamily: 'DM Sans', fontSize: 7, fontWeight: 500, color: C\.muted \}/.test(pdf), (pdf.match(/style: footText/g) || []).length], [true, 2])
check('what is for the team never reaches the client: the openings are not in the PDF', /openings/.test(pdf), false)
check('the file is named for the client', [roadmapFileName('Northside Heating & Air'), roadmapFileName(''), roadmapFileName('Café José / Plumbing')], ['Northside-Heating-Air-90-Day-Roadmap.pdf', 'Client-90-Day-Roadmap.pdf', 'Cafe-Jose-Plumbing-90-Day-Roadmap.pdf'])

// ------------------------------------------------------------ in the CRM
const panel = read('src/components/RoadmapPanel.jsx')
const dl = read('src/lib/roadmapPdfDownload.js')
check('the PDF library is loaded on the click, never with the page', [/await Promise\.all\(\[import\('@react-pdf\/renderer'\), import\('\.\/roadmapPdf\.js'\)\]\)/.test(dl), /^import .*(@react-pdf|roadmapPdf(\.js)?')/m.test(dl), /@react-pdf|roadmapPdf'/.test(panel)], [true, false, false])
check('the roadmap is on every client\'s page, with its own jump pill', [read('src/pages/ClientDetailPage.jsx').includes('<RoadmapPanel client={client} intake={intake} onIntake={setIntake} />'), read('src/pages/ClientDetailPage.jsx').includes("{ id: 'roadmap', label: 'Roadmap' }")], [true, true])
check('a roadmap is never saved, only the answers, and to the column the form writes', [/from\('onboarding_intake'\)\.update\(change\)/.test(read('src/lib/roadmapStore.js')), /checkup: withSignupExtras\(have\?\.checkup, cleanCheckup\(checkup\)\)/.test(read('src/lib/roadmapStore.js')), /alter table public\.onboarding_intake add column if not exists checkup jsonb/.test(read('supabase/onboarding-checkup.sql'))], [true, true, true])

// ------------------------------------------------------------ the email
// "Make it so it automatically emails it to the client after it's made."
const mail = roadmapEmail({ roadmap: weak, owner: 'Dale Smith' })
check('the email says what is attached, the three phases in order, and what costs them most', [mail.subject, mail.text.split('\n')[0], mail.text.includes('1. Catch every lead (Dec 7 to Jan 5)\n2. Get found (Jan 6 to Feb 4)\n3. Scale what works (Feb 5 to Mar 6)'), mail.text.includes('The three things costing you most right now: Phone and lead response, Lead follow-up and Reviews.'), mail.text.trim().endsWith('The Working Class Marketing')], ['Your 90-day roadmap, Northside Heating & Air', 'Hi Dale,', true, true, true])
check('it leaves the score out, makes no promise, and has no long dashes', [/\b22\b|out of 100/.test(mail.text), /guarantee/i.test(mail.text), /[—–]/.test(mail.text + mail.html)], [false, false, false])
check('a name is written into the HTML safely', [mail.html.includes('Northside Heating &amp; Air'), roadmapEmail({ roadmap: { ...weak, name: '<b>x</b>' }, owner: '' }).html.includes('<b>x</b>')], [true, false])
check('with nothing leaking it says so', /scaling what already works/.test(roadmapEmail({ roadmap: strong, owner: '' }).text), true)
check('who it greets', ['Dale Smith', ' maria ', 'J', 'Dale & Kim', '', null, '12345'].map(firstName), ['Dale', 'maria', '', 'Dale', '', '', ''])
check('only a real address is ever written to', [' Owner@Northside.example ', 'a@b', 'not an email', 'a@b.com, c@d.com', '', null].map(emailAddress), ['owner@northside.example', '', '', '', '', ''])

// The function, every way in, on a stand-in database and a stand-in mail
// service. The PDF it draws is real.
const CLIENT = '11111111-2222-4333-8444-555555555555'
const TOKEN = 'a'.repeat(36)
function standIn({ intake = { ...WEAK, owner_name: 'Dale', contact_email: 'Owner@Northside.example ' }, submitted = true, archived = false, env = {}, mailFails = false } = {}) {
  const tables = {
    onboarding_links: [{ token: TOKEN, client_id: CLIENT, revoked: false, intake_submitted_at: submitted ? '2026-12-04T10:00:00Z' : null }],
    clients: [{ id: CLIENT, name: 'Northside Heating & Air', tier: 1, foundation: false, monthly_fee: 1500, archived }],
    onboarding_intake: [{ client_id: CLIENT, ...intake }],
    roadmap_emails: [],
  }
  const sent = []
  const clock = { at: Date.parse('2026-12-04T15:00:00Z') }
  let n = 0
  const from = (name) => {
    const rows = tables[name]
    const q = { filters: [], insert: null, update: null }
    const hit = () => rows.filter((r) => q.filters.every(([k, v]) => r[k] === v))
    const api = {
      select: () => api,
      eq: (k, v) => (q.filters.push([k, v]), api),
      insert: (row) => ((q.insert = row), api),
      update: (change) => ((q.update = change), api),
      maybeSingle: async () => ({ data: hit()[0] || null, error: null }),
      single: async () => {
        if (!q.insert) return { data: hit()[0] || null, error: null }
        // The one-automatic-row-per-client index.
        if (q.insert.auto && rows.some((r) => r.auto && r.client_id === q.insert.client_id)) return { data: null, error: { message: 'duplicate key' } }
        const row = { id: `row${++n}`, updated_at: new Date(clock.at).toISOString(), ...q.insert }
        rows.push(row)
        return { data: row, error: null }
      },
      then: (done) => {
        if (q.update) for (const r of hit()) Object.assign(r, q.update)
        done({ data: null, error: null })
      },
    }
    return api
  }
  const settings = { SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'service', SUPABASE_ANON_KEY: 'anon', RESEND_API_KEY: 're_key', REPORT_FROM: 'Agency <reports@agency.example>', ...env }
  const handle = createRoadmapEmailHandler({
    createClient: () => ({ from, auth: { getUser: async (jwt) => ({ data: { user: jwt === 'staff-jwt' ? { email: 'ethan@agency.example' } : null } }) } }),
    createElement,
    pdf: { Circle, Document, Font, Image, Page, Path, Svg, Text, View },
    renderToBuffer,
    env: (k) => settings[k] || '',
    assets: at('public'),
    now: () => new Date(clock.at),
    fetch: async (url, init = {}) => {
      if (String(url).includes('/auth/v1/settings')) return { ok: init.headers?.apikey === 'new-style-key' }
      sent.push({ url, auth: init.headers.Authorization, ...JSON.parse(init.body) })
      return mailFails ? { ok: false, status: 422, json: async () => ({ message: 'The domain is not verified.' }) } : { ok: true, status: 200, json: async () => ({ id: 're_123' }) }
    },
  })
  const ask = async (body, bearer = '', method = 'POST') => {
    const res = await handle(new Request('https://x/functions/v1/roadmap-email', { method, headers: { 'Content-Type': 'application/json', ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) }, ...(method === 'POST' ? { body: JSON.stringify(body) } : {}) }))
    return { status: res.status, ...(await res.json().catch(() => ({}))) }
  }
  return { ask, sent, tables, clock }
}
{
  const s = standIn()
  const first = await ask1(s, { token: TOKEN, pdf: 'JVBERi0xLjQK', to: 'someone.else@evil.example' })
  check('THE FORM COMES IN: the roadmap is emailed to the address on their form, with the PDF attached', [first.sent, first.to, s.sent.length, s.sent[0].to, s.sent[0].from, s.sent[0].subject, s.sent[0].attachments[0].filename, s.sent[0].url, s.sent[0].auth], [true, 'owner@northside.example', 1, ['owner@northside.example'], 'Agency <reports@agency.example>', 'Your 90-day roadmap, Northside Heating & Air', 'Northside-Heating-Air-90-Day-Roadmap.pdf', 'https://api.resend.com/emails', 'Bearer re_key'])
  const pdfBytes = Buffer.from(s.sent[0].attachments[0].content, 'base64')
  check('what is attached is a real PDF drawn here, seven pages, never what the caller sent', [pdfBytes.subarray(0, 5).toString(), pages(pdfBytes), pdfBytes.length > 40000, s.sent[0].attachments.length, s.sent[0].attachments[0].content.startsWith('JVBERi0xLjQK')], ['%PDF-', 7, true, 1, false])
  check('and it is written down: sent, to whom, the score, the mail service\'s id', s.tables.roadmap_emails.map((r) => [r.auto, r.status, r.to_email, r.score, r.detail]), [[true, 'sent', 'owner@northside.example', 22, 're_123']])
  const again = await ask1(s, { token: TOKEN })
  check('IT IS SENT ONCE: the form sent in again does not email them again', [again.sent, again.reason, s.sent.length, s.tables.roadmap_emails.length], [false, 'Already emailed when their form came in.', 1, 1])
  const noAuth = await s.ask({ client_id: CLIENT })
  const byHand = await s.ask({ client_id: CLIENT }, 'staff-jwt')
  check('somebody on the team can send it again, signed in, and it says who did', [[noAuth.status, noAuth.error], byHand.sent, s.sent.length, s.tables.roadmap_emails.at(-1).auto, s.tables.roadmap_emails.at(-1).sent_by, s.tables.roadmap_emails.at(-1).status], [[401, 'Sign in to the CRM to send a roadmap.'], true, 2, false, 'ethan@agency.example', 'sent'])
}
async function ask1(s, body) {
  return s.ask(body)
}
check('a token that is not a sent-in form gets nothing, and nothing is written', await (async () => { const s = standIn({ submitted: false }); const a = await s.ask({ token: TOKEN }); const b = await s.ask({ token: 'b'.repeat(36) }); const c = await s.ask({ token: 'short' }); return [a.reason, b.reason, c.error, s.sent.length, s.tables.roadmap_emails.length] })(), ['That is not a form that has been sent in.', 'That is not a form that has been sent in.', 'Say which client.', 0, 0])
{
  const s = standIn({ intake: { owner_name: 'Dale', contact_email: 'o@n.example', checkup: { gbp: 'no', lsa: 'none' } } })
  const short = await s.ask({ token: TOKEN })
  check('too few answers: nothing is sent, and the reason is written down for the team', [short.sent, short.status, short.reason, s.sent.length, s.tables.roadmap_emails[0].status], [false, 'skipped', 'Not enough checkup answers yet: 2 of the 16 key answers are in.', 0, 'skipped'])
  Object.assign(s.tables.onboarding_intake[0], WEAK, { contact_email: 'o@n.example' })
  const later = await s.ask({ token: TOKEN })
  check('and when the form is sent in again complete, it goes, on the same row', [later.sent, s.sent.length, s.tables.roadmap_emails.length, s.tables.roadmap_emails[0].status], [true, 1, 1, 'sent'])
}
check('no email on the form, an archived client: skipped, with the reason', [await (async () => { const s = standIn({ intake: { ...WEAK, contact_email: 'not an email' } }); return [(await s.ask({ token: TOKEN })).reason, s.sent.length] })(), await (async () => { const s = standIn({ archived: true }); return [(await s.ask({ token: TOKEN })).reason, s.sent.length] })()], [['There is no email address on their form.', 0], ['The client is archived.', 0]])
{
  const off = standIn({ env: { RESEND_API_KEY: '' } })
  const a = await off.ask({ token: TOKEN })
  const bad = standIn({ mailFails: true })
  const b = await bad.ask({ token: TOKEN })
  check('mail not set up, or the mail service says no: failed, with what it said, and it can be tried again', [[a.status, a.reason], [b.status, b.reason, bad.tables.roadmap_emails[0].status, bad.tables.roadmap_emails[0].detail], (await bad.ask({ token: TOKEN })).status, bad.sent.length], [['failed', 'Email is not set up: add RESEND_API_KEY and REPORT_FROM in Supabase.'], ['failed', 'The domain is not verified.', 'failed', 'The domain is not verified.'], 'failed', 2])
}
{
  const s = standIn()
  s.tables.roadmap_emails.push({ id: 'stuck', client_id: CLIENT, auto: true, status: 'sending', updated_at: new Date(s.clock.at - 60000).toISOString() })
  const busy = await s.ask({ token: TOKEN })
  s.clock.at += STUCK_AFTER_MS
  const retried = await s.ask({ token: TOKEN })
  check('two calls at once send one email; a send that died part way is tried again after five minutes', [busy.reason, s.sent.length === 1 && retried.sent, s.tables.roadmap_emails.length], ['Already being sent.', true, 1])
}
{
  const s = standIn({ env: { REPORT_REPLY_TO: 'hello@agency.example', REPORT_BCC: 'team@agency.example' } })
  await s.ask({ token: TOKEN })
  const probeNo = await s.ask({ action: 'probe' }, 'wrong')
  const probe = await s.ask({ action: 'probe' }, 'anon')
  const probeNew = await s.ask({ action: 'probe' }, 'new-style-key')
  check('replies and a copy go where the weekly reports\' do', [s.sent[0].reply_to, s.sent[0].bcc], ['hello@agency.example', ['team@agency.example']])
  check('the probe draws a made-up business and sends nothing; it needs a key the project accepts', [probeNo.status, [probe.ok, probe.starts, probe.steps, probe.bytes > 40000, probe.can_email], probeNew.ok, s.sent.length, s.tables.roadmap_emails.length], [401, [true, '%PDF-', [6, 6, 6], true, true], true, 1, 1])
  check('only POST', [(await s.ask({}, '', 'GET')).status, (await s.ask({})).error], [405, 'Say which client.'])
}
// The function loads model.js, built from handler.js and the app's own
// files. It has to be the build of what is in the repo now.
{
  const bundle = await rolldown({ input: at('supabase/functions/roadmap-email/model.entry.js'), platform: 'neutral', logLevel: 'silent' })
  const { output } = await bundle.generate({ format: 'esm', minify: true })
  check('model.js is the build of the source as it stands (npm run roadmap-model)', output[0].code === read('supabase/functions/roadmap-email/model.js'), true)
  const model = read('supabase/functions/roadmap-email/model.js')
  check('and it has no imports of its own, so it loads from one address', /(^|[;\n])\s*import[\s{"'(]/.test(model), false)
}

// The hand-over, the database side, and the card.
{
  const index = read('supabase/functions/roadmap-email/index.ts')
  const handler = read('supabase/functions/roadmap-email/handler.js')
  const pins = [...index.matchAll(/cdn\.jsdelivr\.net\/gh\/mikecesaroni\/Marketing-Agency-Dashboard@([0-9a-f]{40})\/(supabase\/functions\/roadmap-email\/model\.js|public)'/g)].map((m) => m[1])
  check('the function loads its code, its fonts and the mark from one pinned commit of this repo', [pins.length, new Set(pins).size, /@COMMIT/.test(index)], [2, 1, false])
  check('index.ts is only the hand-over: the libraries, and the handler', [[...index.matchAll(/^import .* from '([^']+)'/gm)].map((m) => m[1].replace(/@[0-9a-f]{40}.*/, '@pinned')), /Deno\.serve\(\s*createRoadmapEmailHandler\(\{/.test(index)], [['npm:@supabase/supabase-js@2', 'npm:react@19.2.7', 'npm:@react-pdf/renderer@4.9.2', 'https://cdn.jsdelivr.net/gh/mikecesaroni/Marketing-Agency-Dashboard@pinned'], true])
  // Not a failure, because a change is always two pushes (the bundle, then
  // the pin): but say so when the deployed function is behind the repo.
  try {
    const pinned = execFileSync('git', ['show', `${pins[0]}:supabase/functions/roadmap-email/model.js`], { cwd: at('.'), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 4e6 })
    if (pinned !== read('supabase/functions/roadmap-email/model.js')) console.log('NOTE  index.ts pins an older model.js than the one in the repo: push, put the new commit id in index.ts, and deploy roadmap-email')
  } catch {
    // No git here, or the commit is not fetched: nothing to compare.
  }
  check('NOTHING A CALLER SENDS IS ATTACHED: the function reads who to send to and nothing else from the request', [[...new Set([...handler.matchAll(/\bbody\.([a-z_]+)/g)].map((m) => m[1]))].sort(), handler.includes('attachments: [{ filename: roadmapFileName(roadmap.name), content: base64 }]'), handler.includes('to: [to]') && handler.includes('const to = emailAddress(intake?.contact_email)')], [['action', 'client_id', 'token'], true, true])
  const sql = read('supabase/roadmap-email.sql')
  const sqlCode = sql.replace(/^\s*--.*$/gm, '')
  check('every attempt is logged in a table only the function writes and the team reads', [/create table if not exists public\.roadmap_emails \(/.test(sqlCode), /alter table public\.roadmap_emails enable row level security/.test(sqlCode), /create policy roadmap_emails_read on public\.roadmap_emails for select to authenticated using \(true\)/.test(sqlCode), /on public\.roadmap_emails for (insert|update|all)/.test(sqlCode)], [true, true, true, false])
  check('one automatic send per client, held by the database', /create unique index if not exists roadmap_emails_one_auto on public\.roadmap_emails \(client_id\) where auto/.test(sqlCode), true)
  check('the form being sent in is what asks for the email: the token and nothing else, to this project\'s own function', [/after update of intake_submitted_at on public\.onboarding_links/.test(sqlCode), /new\.intake_submitted_at is distinct from old\.intake_submitted_at/.test(sqlCode), /url := base \|\| '\/roadmap-email'/.test(sqlCode), /body := jsonb_build_object\('token', new\.token::text\)/.test(sqlCode)], [true, true, true, true])
  check('IT CAN NEVER FAIL A FORM: both triggers swallow any error', (sqlCode.match(/exception when others then\s+null;/g) || []).length >= 2, true)
  check('the team\'s channel hears it went, or that it could not and why', [sqlCode.includes(":world_map: *Roadmap sent*"), sqlCode.includes(":warning: *Roadmap not sent*"), /after insert or update of status on public\.roadmap_emails/.test(sqlCode)], [true, true, true])
  check('the project\'s address is in settings, not in the repo', [/select nullif\(rtrim\(btrim\(value\), '\/'\), ''\) from public\.app_settings where key = 'functions_url'/.test(sqlCode), [sql, index, handler].some((t) => /https:\/\/[a-z0-9]{16,}\.supabase\.co/.test(t))], [true, false])
}
check('where the email stands, said on the card', [emailStatus(null).text, emailStatus({ status: 'sent', auto: true, to_email: 'o@n.example', updated_at: '2026-12-04T15:00:00Z' }).text, emailStatus({ status: 'sent', auto: false, sent_by: 'ethan@agency.example', to_email: 'o@n.example', updated_at: '2026-12-04T15:00:00Z' }).text, emailStatus({ status: 'skipped', detail: 'There is no email address on their form.' }), emailStatus({ status: 'sending' }).tone], ['Not emailed to them yet. It goes by itself when their form comes in.', 'Emailed to o@n.example on Dec 4, when their form came in.', 'Emailed to o@n.example on Dec 4, by ethan@agency.example.', { tone: 'bad', text: 'Not emailed to them: There is no email address on their form.' }, 'dim'])
{
  const panel = read('src/components/RoadmapPanel.jsx')
  const store = read('src/lib/roadmapStore.js')
  check('the card says whether they were emailed, and can send it again, asking first', [panel.includes('data-roadmap-emailed'), panel.includes('data-roadmap-email'), /window\.confirm\(`Email the roadmap to \$\{to\} now\?/.test(panel), /disabled=\{sending \|\| !to\}/.test(panel)], [true, true, true, true])
  check('a send from the card names the client and nothing else: the function builds what goes out', /supabase\.functions\.invoke\('roadmap-email', \{ body: \{ client_id: clientId \} \}\)/.test(store), true)
}

{
  const full = buildRoadmap({ client: { name: 'Northside Heating & Air', tier: 1, monthly_fee: 9999 }, intake: WEAK, start: START })
  const shared = buildClientRoadmap({ client: { name: 'Northside Heating & Air', tier: 1, monthly_fee: 9999 }, intake: { ...WEAK, checkup: { ...WEAK.checkup, hiring: 'now', signup_notes: 'secret' } }, start: START })
  const idsOf = (r) => r.phases.map((p) => p.steps.map((s) => s.id))
  check('the client link is the PDF: same score, same steps, same win, with the team-only answers left out', [shared.score, idsOf(shared), shared.win, shared.math?.text, shared.ready], [full.score, idsOf(full), full.win, full.math?.text, full.ready])
  check('team-only checkup keys are not ones the plan needs before it is ready', CHECKUP_KEYS.filter((k) => CHECKUP[k].required && TEAM_ONLY_CHECKUP_KEYS.includes(k)), [])
  check('day one matches the emailed PDF: the sent email, else the form, else today, in Eastern time', [roadmapPdfStart({ emailedAt: '2026-12-05T03:30:00Z', submittedAt: '2026-11-01T15:00:00Z', now: new Date('2026-12-20T15:00:00Z') }), roadmapPdfStart({ submittedAt: '2026-12-05T03:30:00Z', now: new Date('2026-12-20T15:00:00Z') }), easternDay('2026-12-04T18:00:00Z')], ['2026-12-04', '2026-12-04', '2026-12-04'])
  const page = read('src/pages/ClientRoadmapPage.jsx')
  const sql = read('supabase/client-roadmap-link.sql')
  const allow = sql.slice(sql.indexOf('e.key = any'), sql.indexOf(']::text[]'))
  check('the public page reads through the token function and does not print openings, the fee, or a table', [page.includes("portalRead('roadmap'"), page.includes('client_roadmap_load') || read('src/lib/portalData.js').includes("rpc('client_roadmap_load'"), /openings|monthly_fee|\.from\(/.test(page)], [true, true, false])
  check('the public read allows exactly the checkup keys the PDF uses', [PUBLIC_CHECKUP_KEYS.filter((k) => !allow.includes(`'${k}'`)), TEAM_ONLY_CHECKUP_KEYS.filter((k) => allow.includes(`'${k}'`)), /'monthly_fee'/.test(sql), /signup_notes/.test(sql), /create policy/.test(sql), /revoke all on function public\.client_roadmap_load\(text\) from public/.test(sql), /grant execute on function public\.client_roadmap_load\(text\) to anon, authenticated/.test(sql), /dashboard_token = p_token and length\(p_token\) >= 20 and archived = false/.test(sql), /paused_at/.test(sql.replace(/^\s*--.*$/gm, ''))], [[], [], false, false, false, true, true, true, false])
  check('the link name learns the roadmap kind and keeps report and signup', [/p_kind in \('dashboard', 'scripts', 'videos', 'pay', 'revenue', 'roadmap'\)/.test(sql), /when p_kind = 'report'/.test(sql), /when p_kind = 'join'/.test(sql)], [true, true, true])
}

console.log(failures === 0 ? '\nAll roadmap checks pass' : `\n${failures} FAILED`)
process.exit(failures ? 1 : 0)
