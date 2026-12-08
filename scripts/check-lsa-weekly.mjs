// Weekly Local Services line, and the split that keeps it out of Google Search.
// Run: node scripts/check-lsa-weekly.mjs
//
// The sync used to roll every campaign, Local Services included, into the
// weekly_kpis row channel 'Google Search', and it never wrote a weekly LSA
// line. Hand-logged weeks stay on channel 'LSA'. The sync writes 'LSA Synced'
// so a typed week is not overwritten, and readers show one LSA line per week.

import { readFileSync } from 'node:fs'
import { rollWeeklyKpis, syncedWeeksToZero, LSA_SYNCED_CHANNEL, SYNCED_KPI_NOTES } from '../supabase/functions/google-daily-sync/index.ts'
import { splitCampaignTotals } from '../src/lib/googleSplit.js'
import { handWeeksWithoutSync, pickLsaWeeks, weeklyKpiLines, LSA_HAND_CHANNEL } from '../src/lib/lsaWeeks.js'

let failures = 0
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failures++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`)
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`)
}
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')

const campaigns = [
  { date: '2026-11-10', cost: 40, conversions: 2, campaign_type: 'SEARCH', campaign_name: 'Brand' },
  { date: '2026-11-11', cost: 10, conversions: 1, campaign_type: 'SEARCH', campaign_name: 'Brand' },
  { date: '2026-11-12', cost: 25, conversions: 4, campaign_type: 'LOCAL_SERVICES', campaign_name: 'LocalServicesCampaign:SystemGenerated' },
  { date: '2026-11-18', cost: 15, conversions: 3, campaign_type: 'PAY_PER_LEAD', campaign_name: 'Anything' },
  { date: '2026-11-18', cost: 8, conversions: 1, campaign_type: 'PERFORMANCE_MAX', campaign_name: 'Pay-per-lead-PMax-Hometown' },
  { date: '2026-11-18', cost: 30, conversions: 2, campaign_type: 'PERFORMANCE_MAX', campaign_name: 'Campaign #1' },
  { date: '2026-11-19', cost: 0, conversions: 0, campaign_type: 'LOCAL_SERVICES', campaign_name: 'Quiet' },
]

const withLeads = rollWeeklyKpis(campaigns, [
  { created_date: '2026-11-12' },
  { created_date: '2026-11-13' },
  { created_date: '2026-11-18' },
])
check('channel name the sync writes, so a hand-logged LSA week is not overwritten', [LSA_SYNCED_CHANNEL, SYNCED_KPI_NOTES], ['LSA Synced', 'Synced from Google Ads'])
check('Google Search weekly spend is the non-LSA campaigns only', withLeads.google, [
  { week_of: '2026-11-09', ad_spend: 50, leads: 3 },
  { week_of: '2026-11-16', ad_spend: 30, leads: 2 },
])
check('LSA weekly leads are the lead rows, not the campaign conversions, and a zero week is left out', withLeads.lsa, [
  { week_of: '2026-11-09', ad_spend: 25, leads: 2 },
  { week_of: '2026-11-16', ad_spend: 23, leads: 1 },
])
const searchSpend = withLeads.google.reduce((s, r) => s + r.ad_spend, 0)
const lsaSpend = withLeads.lsa.reduce((s, r) => s + r.ad_spend, 0)
const allSpend = campaigns.reduce((s, r) => s + r.cost, 0)
check('adding the two weekly spends back together is the whole account', Math.round((searchSpend + lsaSpend) * 100) / 100, allSpend)

const fromConversions = rollWeeklyKpis(campaigns, null)
check('when every lead read failed, LSA leads fall back to the campaign conversions and the zero week is still left out', fromConversions.lsa, [
  { week_of: '2026-11-09', ad_spend: 25, leads: 4 },
  { week_of: '2026-11-16', ad_spend: 23, leads: 4 },
])
check('an empty lead read is a real zero, not the conversions', rollWeeklyKpis(
  [{ date: '2026-11-12', cost: 25, conversions: 4, campaign_type: 'LOCAL_SERVICES', campaign_name: 'LSA' }],
  [],
).lsa, [{ week_of: '2026-11-09', ad_spend: 25, leads: 0 }])
check('a lead with no campaign spend still makes an LSA week', rollWeeklyKpis([], [{ created_date: '2026-11-12' }]).lsa, [
  { week_of: '2026-11-09', ad_spend: 0, leads: 1 },
])

// Window opens Wednesday 2026-11-11. Monday the 9th is only partly in the
// read, so it is not a week the sync may zero. The 16th was written. The 23rd was not.
check('stale weeks skip the partial first week and the weeks that were written', syncedWeeksToZero(new Date(2026, 10, 11), '2026-11-24', ['2026-11-16']), ['2026-11-23'])
check('a window that starts on Monday may zero that Monday', syncedWeeksToZero(new Date(2026, 10, 9), '2026-11-16', []), ['2026-11-09', '2026-11-16'])

const days = [
  { campaign_type: 'SEARCH', campaign_name: 'Brand', cost: 40.005, conversions: 2 },
  { campaign_type: 'LOCAL_SERVICES', campaign_name: 'LSA', cost: 25, conversions: 4 },
  { campaign_type: 'PERFORMANCE_MAX', campaign_name: 'Pay-per-lead-PMax-Hometown', cost: 8, conversions: 1 },
  { campaign_type: 'PERFORMANCE_MAX', campaign_name: 'Campaign #1', cost: 30, conversions: 2 },
]
const split = splitCampaignTotals(days)
check('the split puts Local Services and a pay-per-lead PMax only in LSA, and Search plus plain PMax only in Search', split, {
  search: { spend: 70.01, conversions: 4 },
  lsa: { spend: 33, conversions: 5 },
})
check('the two sides add back to every campaign, to the cent', Math.round((split.search.spend + split.lsa.spend) * 100) / 100, Math.round(days.reduce((s, r) => s + r.cost, 0) * 100) / 100)

const lines = weeklyKpiLines([
  { id: 'g', week_of: '2026-11-16', channel: 'Google Search', ad_spend: 30, leads: 2 },
  { id: 'h', week_of: '2026-11-16', channel: 'LSA', ad_spend: 99, leads: 9, notes: 'typed' },
  { id: 's', week_of: '2026-11-16', channel: 'LSA Synced', ad_spend: 23, leads: 1, notes: 'Synced from Google Ads' },
  { id: 'old', week_of: '2026-11-02', channel: 'LSA', ad_spend: 40, leads: 3, notes: 'typed' },
  { id: 'm', week_of: '2026-11-16', channel: 'Meta', ad_spend: 12, leads: 1 },
])
check('one LSA line per week, labelled LSA: the synced week wins, a week with no sync keeps the hand row, and the other channels stay', lines.map((r) => [r.week_of, r.channel, r.ad_spend, r.leads, r.notes || null]), [
  ['2026-11-16', 'Google Search', 30, 2, null],
  ['2026-11-16', 'LSA', 23, 1, 'Synced from Google Ads'],
  ['2026-11-16', 'Meta', 12, 1, null],
  ['2026-11-02', 'LSA', 40, 3, 'typed'],
])
check('the displayed LSA channel is the hand channel name, and the portal source flag also counts as synced', [lines.find((r) => r.id === 's').channel, pickLsaWeeks([{ week_of: '2026-11-09', channel: 'LSA', spend: 5, leads: 1 }, { week_of: '2026-11-09', source: 'synced', spend: 8, leads: 2 }])[0].spend], [LSA_HAND_CHANNEL, 8])

const hand = [
  { client_id: 'a', week_of: '2026-11-09', ad_spend: 99, leads: 9 },
  { client_id: 'a', week_of: '2026-11-02', ad_spend: 40, leads: 3 },
  { client_id: 'b', week_of: '2026-11-09', ad_spend: 10, leads: 1 },
]
const kept = handWeeksWithoutSync(
  hand,
  [
    { client_id: 'a', date: '2026-11-12', cost: 25, conversions: 4, campaign_type: 'LOCAL_SERVICES', campaign_name: 'LSA' },
    { client_id: 'a', date: '2026-11-03', cost: 0, conversions: 0, campaign_type: 'LOCAL_SERVICES', campaign_name: 'Quiet' },
    { client_id: 'b', date: '2026-11-12', cost: 0, conversions: 2, campaign_type: 'SEARCH', campaign_name: 'Brand' },
  ],
  [{ client_id: 'a', created_date: '2026-11-20' }],
)
check('a hand week is dropped only when that same client-week has Local Services spend or a lead; a zero LSA day and a Search day do not drop it', kept.map((r) => [r.client_id, r.week_of]), [['a', '2026-11-02'], ['b', '2026-11-09']])
check('conversions on an LSA day count as synced only when that client has no lead records', handWeeksWithoutSync(
  [{ client_id: 'c', week_of: '2026-11-09', ad_spend: 10, leads: 1 }],
  [{ client_id: 'c', date: '2026-11-12', cost: 0, conversions: 2, campaign_type: 'LOCAL_SERVICES', campaign_name: 'LSA' }],
  [],
).length, 0)

const sync = read('supabase/functions/google-daily-sync/index.ts')
check('the sync includes a client who has only a Local Services id, and writes the LSA line with the same notes filter', [
  sync.includes('&or=(google_ads_customer_id.not.is.null,lsa_customer_id.not.is.null)'),
  sync.includes('LSA_SYNCED_CHANNEL'),
  sync.includes('rollWeeklyKpis'),
  sync.includes("notes=eq.${encodeURIComponent('Synced from Google Ads')}"),
], [true, true, true, true])

const sql = read('supabase/lsa-weekly-kpis.sql')
check('the SQL is rerunnable, locks the function search path, keeps LSA out of Google, and deletes nothing', [
  sql.includes("set search_path = ''"),
  sql.includes('public.is_lsa_campaign'),
  sql.includes("channel in ('Meta', 'LSA', 'LSA Synced', 'Google Search')"),
  sql.includes('grant execute on function public.client_dashboard_load(text) to anon, authenticated'),
  /delete\s+from/i.test(sql),
  /drop\s+table/i.test(sql),
], [true, true, true, true, false, false])

const page = read('src/pages/ClientDetailPage.jsx')
check('the client page weekly history shows one LSA line', page.includes('weeklyKpiLines(weeklyKPIs)'), true)
check('the Google Search report leaves pay per lead out of its totals and says so', [
  read('src/pages/GoogleSearchReportPage.jsx').includes('Pay per lead is not in these totals'),
  read('src/pages/GoogleSearchReportPage.jsx').includes('!isLsaCampaign(r.campaign_type, r.campaign_name)'),
], [true, true])
check('the Performance page adds a hand week only when that week has no synced Local Services', read('src/pages/ReportsPage.jsx').includes('handWeeksWithoutSync('), true)

if (failures) {
  console.log(`\n${failures} FAILED`)
  process.exit(1)
}
console.log('\nAll weekly LSA checks passed.')
