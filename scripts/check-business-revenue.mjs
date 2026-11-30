// Self-check for whole-business revenue: what a client logs for the month as
// a whole, and the growth drawn from it.
// Run: node scripts/check-business-revenue.mjs
import { readFileSync } from 'node:fs'
import {
  BUSINESS_BACK,
  CHART_MONTHS,
  addMonths,
  axisScale,
  businessBook,
  businessChart,
  businessEntryProblem,
  businessLogSummary,
  businessMonths,
  businessSummary,
  businessToLog,
  compactMoney,
  growthPct,
  growthWords,
  mergeBusinessMonth,
} from '../src/lib/businessRevenue.js'

let failures = 0
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failures++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`)
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`)
}
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')

// ------------------------------------------------------------ months
check('a month from a month', [addMonths('2026-10-01', -1), addMonths('2026-01-01', -1), addMonths('2026-12-01', 1), addMonths('2026-11-01', -12), addMonths('2026-03-01', -24)], ['2026-09-01', '2025-12-01', '2027-01-01', '2025-11-01', '2024-03-01'])
check('growth as a whole percent', [growthPct(100, 112), growthPct(100, 91.6), growthPct(80000, 80200), growthPct(50, 150)], [12, -8, 0, 200])
check('nothing to grow from is no figure, never a divide by zero', [growthPct(0, 500), growthPct(null, 500), growthPct(100, NaN)], [null, null, null])
check('growth in words names the month it is against', [growthWords({ pct: 12, from: 'September 2026' }), growthWords({ pct: -8, from: 'September 2026' }), growthWords({ pct: 0, from: 'September 2026' }), growthWords(null), growthWords({ pct: null, from: 'x' })], ['Up 12% on September 2026', 'Down 8% on September 2026', 'Level with September 2026', '', ''])

// The rules: ONLY A FINISHED MONTH COUNTS, A MONTH IS LOGGED OR IT IS NOT,
// AND GROWTH IS ALWAYS AGAINST A NAMED MONTH.
const RAW = [
  { month: '2026-11-01', revenue: 30000 }, // this month: still running
  { month: '2026-10-01', revenue: 84200 },
  { month: '2026-09-01', revenue: 75000 },
  { month: '2026-07-01', revenue: 0 },
  { month: '2026-06-01', revenue: 60000 },
  { month: '2025-10-01', revenue: 69000.004 },
  { month: '2026-08-01', revenue: null },
  { month: '2026-05-01', revenue: -5 },
]
const LEADS = [
  { month: '2026-10-01', logged: true, revenue: 12500 },
  { month: '2026-09-01', logged: true, revenue: 90000 }, // more than the whole business: a typo somewhere
  { month: '2026-06-01', logged: false, revenue: null },
  { month: '2026-07-01', logged: true, revenue: 0 },
]
const R = businessMonths(RAW, '2026-11-21', LEADS)
check('the list is the last 24 finished months, newest first', [R.length, R[0].month, R[23].month, BUSINESS_BACK], [24, '2026-10-01', '2024-11-01', 24])
check('this month is not on it, logged or not', R.some((r) => r.month === '2026-11-01'), false)
check('a month is logged or it is not', R.slice(0, 6).map((r) => r.logged), [true, true, false, true, true, false])
check('zero is an answer; a blank or a negative is not', [R[3].revenue, R[3].logged, R[2].revenue, R[5].logged], [0, true, null, false])
check('money is kept to the cent', R[12].revenue, 69000)
check('a month is named for an owner', [R[0].label, R[0].short, R[0].year], ['October 2026', 'Oct', '2026'])
check('growth is against the logged month before it', R[0].change, { pct: 12, from: 'September 2026', amount: 9200 })
check('across a gap it is against the last month that was logged, by name', R[1].change, { pct: null, from: 'July 2026', amount: 75000 })
check('a fall to nothing is a fall', R[3].change, { pct: -100, from: 'June 2026', amount: -60000 })
check('the oldest logged month has nothing to grow from', R[12].change, null)
check('an unlogged month has no figures', [R[2].change, R[2].yoy, R[2].fromAds], [null, null, null])
check('the same month last year, when it is logged', [R[0].yoy, R[1].yoy], [{ pct: 22, from: 'October 2025', amount: 15200 }, null])
check('what came from the ads, when both numbers are in and they agree', [R[0].fromAds, R[1].fromAds, R[3].fromAds, R[4].fromAds], [12500, null, null, null])
check('on the first of a month, the month that just ended is the newest', businessMonths([], '2026-12-01')[0].month, '2026-11-01')
check('January reaches back into last year', businessMonths([], '2027-01-15')[0].month, '2026-12-01')

// ------------------------------------------------------------ summary
const S = businessSummary(R, { revenue: 50000, on: '2026-05-02' })
check('logged months only: the count, the total and the average month', [S.months, S.total, S.average], [5, 288200, 57640])
check('the newest and the best', [S.latest.month, S.best.month], ['2026-10-01', '2026-10-01'])
check('the last three logged months against where they started', S.sinceStart, { pct: 6, start: 50000, recent: 53066.67, over: 3 })
check('no starting figure, no comparison', [businessSummary(R).sinceStart, businessSummary(R, { revenue: 0 }).sinceStart, businessSummary(R, { revenue: null }).sinceStart], [null, null, null])
check('nothing logged is nothing, not zeros', businessSummary(businessMonths([], '2026-11-21')), { months: 0, latest: null, total: 0, average: null, best: null, recent: null, sinceStart: null })
check('one month is its own average', [businessSummary(businessMonths([{ month: '2026-10-01', revenue: 40000 }], '2026-11-21'), { revenue: 32000 }).sinceStart], [{ pct: 25, start: 32000, recent: 40000, over: 1 }])
check('the month to ask about is last month, until it is in', [businessToLog(businessMonths([], '2026-11-21')).month, businessToLog(R), businessToLog(businessMonths([{ month: '2026-09-01', revenue: 5 }], '2026-11-21')).label], ['2026-10-01', null, 'October 2026'])

// -------------------------------------------------------------- graph
check('a round scale with round steps', [axisScale(84200), axisScale(9300), axisScale(1250000), axisScale(100000), axisScale(0)], [{ top: 100000, ticks: [0, 25000, 50000, 75000, 100000] }, { top: 10000, ticks: [0, 2500, 5000, 7500, 10000] }, { top: 1500000, ticks: [0, 500000, 1000000, 1500000] }, { top: 100000, ticks: [0, 25000, 50000, 75000, 100000] }, { top: 0, ticks: [0] }])
check('the scale never ends under the tallest month', [41000, 59999, 60001, 187000, 730, 12].every((v) => axisScale(v).top >= v && axisScale(v).ticks.length <= 6), true)
check('short money for a label', [compactMoney(84200), compactMoney(125000), compactMoney(1250000), compactMoney(9300), compactMoney(10000), compactMoney(0)], ['$84.2K', '$125K', '$1.3M', '$9,300', '$10K', '$0'])
const C = businessChart(R, { revenue: 50000 })
check('twelve months, oldest first, ending on last month', [C.bars.length, C.bars[0].month, C.bars[11].month, CHART_MONTHS], [12, '2025-11-01', '2026-10-01', 12])
check('heights on the one scale; a gap draws nothing', [C.top, C.bars[11].pct, C.bars[10].pct, C.bars[9].pct, C.bars[8].pct, C.bars[7].pct], [100000, 84.2, 75, 0, 0, 60])
check('the axis is labelled in round short money', C.ticks.map((t) => t.label), ['$0', '$25K', '$50K', '$75K', '$100K'])
check('a small business gets whole dollars on the axis', businessChart(businessMonths([{ month: '2026-10-01', revenue: 4200 }, { month: '2026-09-01', revenue: 3100 }], '2026-11-21')).ticks.map((t) => t.label), ['$0', '$2,000', '$4,000', '$6,000'])
check('only the newest and the best carry a figure', C.bars.filter((b) => b.labelled).map((b) => b.month), ['2026-10-01'])
check('two when they differ', businessChart(businessMonths([{ month: '2026-10-01', revenue: 50 }, { month: '2026-08-01', revenue: 90 }, { month: '2026-07-01', revenue: 20 }], '2026-11-21')).bars.filter((b) => b.labelled).map((b) => b.month), ['2026-08-01', '2026-10-01'])
check('the count is the months logged inside the graph', [C.count, C.newest.month], [4, '2026-10-01'])
check('the starting line sits on the same scale', C.startPct, 50)
check('a starting figure off the scale is left to the tile, not drawn', [businessChart(R, { revenue: 900000 }).startPct, businessChart(R, null).startPct, businessChart(businessMonths([], '2026-11-21'), { revenue: 50000 }).startPct], [null, null, null])
check('nothing logged: no scale, no bars standing', [businessChart(businessMonths([], '2026-11-21')).top, businessChart(businessMonths([], '2026-11-21')).count], [0, 0])

// ------------------------------------------------------------- saving
check('money as an owner types it', [businessEntryProblem('$84,200'), businessEntryProblem('84.2k'), businessEntryProblem('0')], ['', '', ''])
check('an empty or odd box is never saved', [businessEntryProblem('') !== '', businessEntryProblem('lots') !== '', businessEntryProblem('-5') !== '', businessEntryProblem('99999999999') !== ''], [true, true, true, true])
check('a saved month is folded into the list, newest first', mergeBusinessMonth([{ month: '2026-09-01', revenue: 1 }, { month: '2026-10-01', revenue: 2 }], { month: '2026-10-01', revenue: 3 }), [{ month: '2026-10-01', revenue: 3 }, { month: '2026-09-01', revenue: 1 }])
check('and a new one is added', mergeBusinessMonth([], { month: '2026-10-15', revenue: 3 }), [{ month: '2026-10-01', revenue: 3 }])

// ------------------------------------------------------- the team's view
const T = businessLogSummary(RAW, '2026-11-21')
check('the team card: months, the newest, whether last month is in', [T.months, T.latest.label, T.latest.change.pct, T.lastMonthLabel, T.lastMonthLogged], [5, 'October 2026', 12, 'October 2026', true])
check('and the last twelve months as a series, gaps left as gaps', T.series, [null, null, null, null, null, null, null, 60000, 0, null, 75000, 84200])
check('a client who has logged nothing', [businessLogSummary([], '2026-11-21').months, businessLogSummary(undefined, '2026-11-21').lastMonthLogged], [0, false])
check('across the book: who logs it and which way they went', businessBook([T, businessLogSummary([], '2026-11-21'), businessLogSummary([{ month: '2026-10-01', revenue: 5 }, { month: '2026-09-01', revenue: 9 }], '2026-11-21'), businessLogSummary([{ month: '2026-10-01', revenue: 5 }], '2026-11-21')]), { logging: 3, up: 1, down: 1, level: 0 })

// ------------------------------------------------------------ the pieces
const sql = read('supabase/client-business-revenue.sql')
check('the functions check the link the way the dashboard does', sql.split('dashboard_token = p_token and length(p_token) >= 20 and archived = false').length - 1, 2)
check('only a finished month can be saved', /m >= date_trunc\('month', current_date\)::date/.test(sql), true)
check('a blank or a negative is refused', /p_revenue is null or p_revenue < 0/.test(sql), true)
check('only the team can read the table directly', [/for all to authenticated/.test(sql), /to anon/.test(sql.split('create or replace function')[0])], [true, false])
check('the page reads the starting figure from the onboarding form', /revenue_at_start/.test(sql), true)
const part = read('src/components/reports/BusinessRevenue.jsx')
check('the section writes through its one function and touches no table', part.includes("rpc('client_business_revenue_save'") && !part.includes(".from('"), true)
check('the graph is one series in one colour, with a readout and a list under it', [part.includes('data-business-chart'), part.includes('data-business-readout'), part.includes('data-business-list'), (part.match(/#0ea5e9/g) || []).length >= 1], [true, true, true, true])
check('no em dashes in what a client reads', /[—–]/.test(part.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')), false)
const page = read('src/pages/ClientRevenuePage.jsx')
check('the Revenue Tracking page shows it, read through its own function', [page.includes('<BusinessRevenue'), page.includes("portalRead('business', token)"), read('src/lib/portalData.js').includes("business: (token) => rpc('client_business_revenue_load', token)"), page.includes(".from('")], [true, true, true, false])
const panel = read('src/components/ClientDashboardsPanel.jsx')
check('the team sees it on each client card', [panel.includes("from('client_business_revenue')"), panel.includes('data-business-logged'), panel.includes('data-business-book')], [true, true, true])

console.log(failures === 0 ? '\nAll business revenue checks pass' : `\n${failures} FAILED`)
process.exit(failures ? 1 : 0)
