// Self-check for the monthly scorecard: what a client on The Foundation (the
// plan with no ads) sees on the first tab of their link, and how the team
// logs it. Run: node scripts/check-scorecard.mjs
import { readFileSync } from 'node:fs'
import { FOUNDATION, TIERS, onFoundation, tierOf } from '../src/lib/clientTiers.js'
import {
  SCORECARD_GROUPS,
  SCORECARD_KEYS,
  cleanScore,
  formatScore,
  scoreChangeWords,
  scorecardEntryProblem,
  scorecardLine,
  scorecardMonthChoices,
  scorecardNumbers,
  scorecardRows,
  scorecardStatus,
  scorecardView,
} from '../src/lib/scorecard.js'

let failures = 0
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failures++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`)
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`)
}
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
const TODAY = '2026-12-02'

// ------------------------------------------------------------ the numbers
check('four groups: the website, the Google profile, reviews, email', SCORECARD_GROUPS.map((g) => g.key), ['site', 'gbp', 'reviews', 'email'])
check('eleven numbers, each named once', [SCORECARD_KEYS.length, new Set(SCORECARD_KEYS).size], [11, 11])
const sql = read('supabase/client-scorecard.sql')
const known = (sql.match(/known constant text\[\] := array\[([\s\S]*?)\];/)?.[1].match(/'([a-z_]+)'/g) || []).map((s) => s.replace(/'/g, ''))
check('the database accepts exactly the numbers the page knows', [...known].sort(), [...SCORECARD_KEYS].sort())
check('every group tells the team where to read its numbers off', SCORECARD_GROUPS.every((g) => g.where && g.where.length > 10), true)

// ------------------------------------------------------- one typed value
check('a count is a whole number; commas and spaces are fine', [cleanScore('gbp_views', '2,140'), cleanScore('site_calls', ' 31 '), cleanScore('site_calls', 12.6), cleanScore('site_calls', 0)], [2140, 31, 13, 0])
check('a blank is null: not tracked, never a zero', [cleanScore('site_calls', ''), cleanScore('site_calls', null), cleanScore('site_calls', undefined), cleanScore('site_calls', '  ')], [null, null, null, null])
check('words, a minus and a silly size are refused', [cleanScore('site_calls', 'ten'), cleanScore('site_calls', '-3'), cleanScore('site_calls', '1e9'), cleanScore('site_calls', 100000001)], [undefined, undefined, undefined, undefined])
check('a star rating is 1 to 5, kept to one decimal', [cleanScore('rating', '4.84'), cleanScore('rating', 5), cleanScore('rating', 0.9), cleanScore('rating', 6)], [4.8, 5, undefined, undefined])
check('a name the page does not know is refused', cleanScore('hacks', 1), undefined)
check('the form says what is wrong in words', [scorecardEntryProblem({ rating: '7' }), scorecardEntryProblem({ gbp_calls: 'lots' }), scorecardEntryProblem({ site_calls: '4', rating: '' })], ['The star rating is a number from 1 to 5, like 4.8.', 'Calls (Google profile) needs a whole number, or leave it blank.', ''])
check('only what was filled in is stored', scorecardNumbers({ site_calls: '31', site_forms: '', rating: '4.84', nonsense: 9 }), { site_calls: 31, rating: 4.8 })
check('how a number is shown', [formatScore('gbp_views', 2140), formatScore('rating', 5), formatScore('site_calls', 0), formatScore('site_calls', null)], ['2,140', '5.0', '0', ''])

// ------------------------------------------------------------ the months
const months = [
  { month: '2026-11-01', numbers: { site_calls: 31, site_forms: 12, gbp_views: 2140, rating: 4.8 }, note: ' Rebuilt the home page. ' },
  { month: '2026-10-01', numbers: { site_calls: 24, site_forms: 12, rating: 4.7 }, note: '' },
  { month: '2026-08-01', numbers: { site_calls: 11, gbp_views: 1320, rating: 4.9 }, note: null },
  { month: '2026-09-01', numbers: {}, note: '' }, // saved empty: not a month
  { month: '2027-01-01', numbers: { site_calls: 99 } }, // not yet
  { month: '2024-01-01', numbers: { site_calls: 5 } }, // too long ago
]
const rows = scorecardRows(months, TODAY)
check('newest first; nothing in the future, nothing past two years, nothing empty', rows.map((r) => r.month), ['2026-11-01', '2026-10-01', '2026-08-01'])
check('a row carries its label, its note trimmed, and whether the month is still running', [rows[0].label, rows[0].note, rows[0].running], ['November 2026', 'Rebuilt the home page.', false])

const view = scorecardView(months, TODAY)
check('the page opens on the newest month logged', [view.month, view.label, view.running, view.note], ['2026-11-01', 'November 2026', false, 'Rebuilt the home page.'])
check('only the groups and numbers that were logged are drawn', view.groups.map((g) => [g.key, g.metrics.map((m) => m.key)]), [['site', ['site_calls', 'site_forms']], ['gbp', ['gbp_views']], ['reviews', ['rating']]])
const metric = (v, key) => v.groups.flatMap((g) => g.metrics).find((m) => m.key === key)
check('a change is against the month before, by name', [metric(view, 'site_calls').change, metric(view, 'site_calls').words, metric(view, 'site_calls').shortWords], [{ amount: 7, from: 'October 2026' }, 'Up 7 on October 2026', 'Up 7 on Oct'])
check('level is said, not left blank', metric(view, 'site_forms').words, 'Level with October 2026')
check('a number the month before did not have is set against the last month that did', [metric(view, 'gbp_views').change, metric(view, 'gbp_views').words], [{ amount: 820, from: 'August 2026' }, 'Up 820 on August 2026'])
check('a star rating moves by a tenth', [metric(view, 'rating').text, metric(view, 'rating').words, metric(view, 'rating').kind], ['4.8', 'Up 0.1 on October 2026', 'rating'])
check('the last six months as columns, a gap where nothing was logged', metric(view, 'site_calls').series.map((s) => [s.short, s.value]), [['Jun', null], ['Jul', null], ['Aug', 11], ['Sep', null], ['Oct', 24], ['Nov', 31]])
check('the months before are listed in a line each', view.earlier.map((r) => [r.label, r.line]), [['October 2026', 'Website calls 24 · Form fills 12 · Star rating 4.7'], ['August 2026', 'Website calls 11 · Profile views 1,320 · Star rating 4.9']])
check('"Calls" is on the website and on the profile, so the line says which', scorecardLine({ site_calls: 3, gbp_calls: 9 }), 'Website calls 3 · Google profile calls 9')
check('a fall is said as a fall', scoreChangeWords('gbp_calls', { amount: -2, from: 'October 2026' }), 'Down 2 on October 2026')
check('across a new year the short form keeps the year', metric(scorecardView([{ month: '2027-01-01', numbers: { site_calls: 9 } }, { month: '2026-12-01', numbers: { site_calls: 4 } }], '2027-02-10'), 'site_calls').shortWords, 'Up 5 on Dec 2026')

// A MONTH STILL RUNNING IS "SO FAR", and is never compared with a full one.
const running = scorecardView([{ month: '2026-12-01', numbers: { site_calls: 2 } }, ...months], TODAY)
check('this month is shown as running, with no change beside it', [running.month, running.running, metric(running, 'site_calls').change, metric(running, 'site_calls').words], ['2026-12-01', true, null, ''])
check('once that month has ended it is compared like any other', metric(scorecardView([{ month: '2026-12-01', numbers: { site_calls: 40 } }, ...months.filter((m) => m.month < '2026-12-01')], '2027-01-05'), 'site_calls').words, 'Up 9 on November 2026')

check('nothing logged is no scorecard, not a row of zeros', [scorecardView([], TODAY), scorecardView(null, TODAY), scorecardView([{ month: '2026-11-01', numbers: {}, note: 'Only words.' }], TODAY)], [null, null, null])

// ------------------------------------------------------------- the team
const choices = scorecardMonthChoices(TODAY)
check('the team can log this month so far and the eleven before it', [choices.length, choices[0], choices[1].label, choices[11].month], [12, { month: '2026-12-01', label: 'December 2026 (so far)', running: true }, 'November 2026', '2026-01-01'])
check('where a client stands: last month is the one that is due', scorecardStatus(months, TODAY), { months: 3, lastMonth: '2026-11-01', lastMonthLabel: 'November 2026', lastMonthLogged: true, latestLabel: 'November 2026' })
check('and a client with last month missing reads as not logged', [scorecardStatus(months.slice(1), TODAY).lastMonthLogged, scorecardStatus([], TODAY).months], [false, 0])

// ------------------------------------------------- ONLY ON THE FOUNDATION
check('The Foundation is $600 with no setup fee, and is not one of the ad packages', [FOUNDATION.price, FOUNDATION.setup, TIERS.some((t) => t.key === FOUNDATION.key || t.price === FOUNDATION.price)], [600, 0, false])
check('a client is on it when the column says so, and only then', [onFoundation({ foundation: true }), onFoundation({ foundation: false }), onFoundation({ monthly_fee: 600 }), onFoundation(null)], [true, false, false, false])
check('a client on it has no tier, whatever they pay', [tierOf({ foundation: true, tier: 2, monthly_fee: 2500 }), tierOf({ foundation: false, tier: 2 })], [{ tier: 0, guessed: false }, { tier: 2, guessed: false }])
check('the database hands the months to a client on the plan and to nobody else', [/'on', \(select foundation from c\)/.test(sql), /'months', case when \(select foundation from c\) then coalesce\(/.test(sql), /else '\[\]'::jsonb end/.test(sql)], [true, true, true])
check('the link is the credential for the read; the write is for the team alone', [/grant execute on function public\.client_scorecard_load\(text\) to anon, authenticated/.test(sql), /revoke all on function public\.client_scorecard_save\(uuid, date, jsonb, text\) from public, anon/.test(sql), /language plpgsql\s+security invoker/.test(sql), /if auth\.uid\(\) is null then/.test(sql)], [true, true, true, true])
check('the table is behind row-level security', /alter table public\.client_scorecard enable row level security/.test(sql), true)

const page = read('src/pages/ClientDashboardPage.jsx')
check('the first tab reads it through the cache and waits for it', [page.includes("portalRead('scorecard', token)"), /if \(data === undefined \|\| \(data !== null && score === undefined\)\) return <div data-portal-page/.test(page)], [true, true])
check('the scorecard is drawn for a client on the plan and nobody else', [/const onFoundation = Boolean\(score\?\.on\)/.test(page), /\{onFoundation && <Scorecard months=\{score\.months\} \/>\}/.test(page), (page.match(/<Scorecard /g) || []).length], [true, true, 1])
check('the ad sections stay away unless there are ad numbers', [/const adsOff = onFoundation && !hasData/.test(page), /\{!adsOff && \(\s*<>/.test(page), /\{!adsOff && \(\s*<section data-glossary>/.test(page), /\{!adsOff && <Segmented options=\{RANGES\}/.test(page)], [true, true, true, true])
const data = read('src/lib/portalData.js')
check('the read is by the token, through the one function', /scorecard: \(token\) => rpc\('client_scorecard_load', token\)/.test(data), true)

const panel = read('src/components/ScorecardPanel.jsx')
check('the team\'s card is on a Foundation client\'s page and nowhere else', [/const on = onFoundation\(client\)/.test(panel), /if \(!on\) return null/.test(panel), read('src/pages/ClientDetailPage.jsx').includes('<ScorecardPanel client={client} />')], [true, true, true])
check('it writes through the checked function, never the table', [/supabase\.rpc\('client_scorecard_save'/.test(panel), /\.from\('client_scorecard'\)\s*\.select\(/.test(panel), /\.(insert|upsert|update)\(/.test(panel)], [true, true, false])
check('it opens on last month, the one that is due', /useState\(choices\[1\]\.month\)/.test(panel), true)
const store = read('src/lib/clientStatusData.js')
check('a client is on a tier or on The Foundation, never both: each write clears the other', /tier === 'foundation' \? \{ tier: null, foundation: true \} : \{ tier: tier \|\| null, foundation: false \}/.test(store), true)
const add = read('src/components/AddClientForm.jsx')
check('the add form offers the plan, and makes no ad setup tasks for it', [add.includes('data-tier-option={FOUNDATION.key}'), /\.\.\.\(foundation \? \{ foundation: true \} : \{\}\)/.test(add), /if \(foundation\) \{\s*notices\.push/.test(add)], [true, true, true])
check('Client tiers can put a client on it and lists who is', [read('src/pages/ClientStatusPage.jsx').includes('<option value="foundation">'), read('src/pages/ClientStatusPage.jsx').includes('data-tier="foundation"')], [true, true])

// The client reads this page: no long dashes in anything it says.
const said = [read('src/components/reports/Scorecard.jsx'), read('src/lib/scorecard.js')].join('\n').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')
check('no long dashes in what the client reads', /[—–]/.test(said), false)

console.log(failures === 0 ? '\nAll scorecard checks pass' : `\n${failures} FAILED`)
process.exit(failures ? 1 : 0)
