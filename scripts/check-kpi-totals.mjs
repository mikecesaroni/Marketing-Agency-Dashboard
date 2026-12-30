// Dashboard and clients-list weekly totals: Meta, plus one LSA line.
// Run: node scripts/check-kpi-totals.mjs
//
// The nightly Google sync writes channel 'LSA Synced'. A hand-logged week
// stays on channel 'LSA'. Live KPIs already keeps one of those per
// client-week (the synced spend, from the campaign days, wins). The home
// card and the clients list use weeklyKpiTotals, which applies that same
// choice to the weekly rows: a client-week with both is counted once.

import { readFileSync } from 'node:fs'
import { pickLsaWeeks, weeklyKpiTotals } from '../src/lib/lsaWeeks.js'

let failures = 0
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failures++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`)
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`)
}
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')

const week = '2026-12-07'
const prev = '2026-11-30'
const row = (client_id, week_of, channel, ad_spend, leads) => ({ client_id, week_of, channel, ad_spend, leads })

check('Meta plus a hand-logged LSA week', weeklyKpiTotals([
  row('a', week, 'Meta', 100, 4),
  row('a', week, 'LSA', 40, 2),
]), { metaSpend: 100, metaLeads: 4, lsaSpend: 40, lsaLeads: 2, spend: 140, leads: 6 })

check('Meta plus an LSA Synced week, and no hand row', weeklyKpiTotals([
  row('a', week, 'Meta', 100, 4),
  row('a', week, 'LSA Synced', 25, 1),
]), { metaSpend: 100, metaLeads: 4, lsaSpend: 25, lsaLeads: 1, spend: 125, leads: 5 })

check('a client-week with both LSA rows counts the synced one, not both and not the hand row', weeklyKpiTotals([
  row('a', week, 'Meta', 10, 1),
  row('a', week, 'LSA', 99, 9),
  row('a', week, 'LSA Synced', 23, 1),
]), { metaSpend: 10, metaLeads: 1, lsaSpend: 23, lsaLeads: 1, spend: 33, leads: 2 })

check('the synced row still wins when it is listed first', weeklyKpiTotals([
  row('a', week, 'LSA Synced', 23, 1),
  row('a', week, 'LSA', 99, 9),
]).lsaSpend, 23)

check('two Meta rows both count, and Google Search stays out', weeklyKpiTotals([
  row('a', week, 'Meta', 10, 1),
  row('a', week, 'Meta', 3, 1),
  row('a', week, 'Google Search', 500, 20),
]), { metaSpend: 13, metaLeads: 2, lsaSpend: 0, lsaLeads: 0, spend: 13, leads: 2 })

check('clients and weeks stay separate, and a different week keeps its own row', weeklyKpiTotals([
  row('a', week, 'Meta', 10, 1),
  row('a', week, 'LSA Synced', 20, 2),
  row('a', prev, 'LSA', 5, 1),
  row('b', week, 'LSA', 7, 3),
  row('b', prev, 'Meta', 8, 1),
  row('b', prev, 'LSA', 50, 5),
  row('b', prev, 'LSA Synced', 15, 2),
  row('c', week, 'Google Search', 1000, 100),
]), { metaSpend: 18, metaLeads: 2, lsaSpend: 47, lsaLeads: 8, spend: 65, leads: 10 })

check('two clients in the same week do not collapse into one LSA row', pickLsaWeeks([
  row('a', week, 'LSA', 5, 1),
  row('b', week, 'LSA Synced', 8, 2),
]).map((r) => [r.client_id, r.spend, r.leads]), [['a', 5, 1], ['b', 8, 2]])

check('a single client history with no client id still keeps one row per week, synced winning', pickLsaWeeks([
  { week_of: week, channel: 'LSA', spend: 5, leads: 1 },
  { week_of: week, source: 'synced', spend: 8, leads: 2 },
]).map((r) => [r.spend, r.leads]), [[8, 2]])

const queries = read('src/lib/queries.js')
const home = read('src/pages/HomePage.jsx')
const reports = read('src/pages/ReportsPage.jsx')
check('the clients list and the home card call the shared total', [
  queries.includes('weeklyKpiTotals('),
  home.includes('weeklyKpiTotals('),
  queries.includes("sum('LSA'"),
], [true, true, false])
check('Live KPIs still adds a hand week only when that week has no synced Local Services, and does not read the weekly LSA Synced channel', [
  reports.includes('handWeeksWithoutSync('),
  reports.includes(".eq('channel', 'LSA')"),
  reports.includes('weeklyKpiTotals('),
], [true, true, false])

if (failures) {
  console.log(`\n${failures} FAILED`)
  process.exit(1)
}
console.log('\nAll KPI total checks passed.')
