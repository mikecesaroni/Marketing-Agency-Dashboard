// The Bot door 7-day client summary counts charged Local Services leads.
// Run: node scripts/check-lsa-7day.mjs
//
// Spend already included Local Services campaign days. The lead count did
// not read lsa_leads, so cost per lead used LSA spend and left those leads
// out. Charged leads go into the total and into cost per lead. Every LSA
// lead, charged or not, is lsa_leads_all. A client with no LSA is unchanged
// apart from the new zero fields.

import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { addGoogleDay, addLsaLead, emptyClientWeek, finishClientWeek } from '../src/lib/clientWeekSummary.js'
import { createBotDoorHandler } from '../supabase/functions/bot-door/handler.js'

let failures = 0
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failures++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`)
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`)
}
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
const round = (n, places = 2) => Math.round(n * 10 ** places) / 10 ** places

const week = emptyClientWeek()
week.leads = 7
week.spend = 152.6
week.google_spend = 152.6
addGoogleDay(week, { cost: 0, conversions: 0, campaign_type: 'SEARCH', campaign_name: 'Brand' })
addLsaLead(week, { lead_charged: true })
const charged = finishClientWeek(week, { fromLeadRows: true, round })
check('7 form leads, 0 call leads, $152.60 of LSA spend and 1 charged LSA lead: total 8, CPL uses that total', [charged.form_leads, charged.call_leads, charged.lsa_leads, charged.lsa_leads_all, charged.leads, charged.spend, charged.cost_per_lead, charged.lsa_spend], [7, 0, 1, 1, 8, 152.6, 19.08, 0])

const mixed = emptyClientWeek()
mixed.leads = 7
mixed.spend = 152.6
mixed.google_spend = 152.6
mixed.lsa_spend = 152.6
addLsaLead(mixed, { lead_charged: true })
addLsaLead(mixed, { lead_charged: false })
addLsaLead(mixed, { lead_charged: false })
const split = finishClientWeek(mixed, { fromLeadRows: true, round })
check('charged LSA leads go into the total and CPL; all LSA leads stay on their own field', [split.lsa_leads, split.lsa_leads_all, split.leads, split.cost_per_lead], [1, 3, 8, 19.08])

const withCall = emptyClientWeek()
withCall.leads = 7
withCall.spend = 152.6
withCall.calls.google = 1
addLsaLead(withCall, { lead_charged: true })
const both = finishClientWeek(withCall, { fromLeadRows: true, round })
check('an LSA lead and a Google call lead both count: they are different records, and the LSA lead is not subtracted from calls', [both.form_leads, both.call_leads, both.lsa_leads, both.leads], [7, 1, 1, 9])

const conversions = emptyClientWeek()
addGoogleDay(conversions, { cost: 80, conversions: 2, campaign_type: 'SEARCH', campaign_name: 'Search' })
addGoogleDay(conversions, { cost: 40, conversions: 3, campaign_type: 'LOCAL_SERVICES', campaign_name: 'Local Services' })
const noRows = finishClientWeek(conversions, { fromLeadRows: false, round })
const withRows = emptyClientWeek()
addGoogleDay(withRows, { cost: 80, conversions: 2, campaign_type: 'SEARCH', campaign_name: 'Search' })
addGoogleDay(withRows, { cost: 40, conversions: 3, campaign_type: 'LOCAL_SERVICES', campaign_name: 'Local Services' })
addLsaLead(withRows, { lead_charged: true })
const rowLead = finishClientWeek(withRows, { fromLeadRows: true, round })
check('Search conversions stay form leads; LSA conversions are not form leads, and lead rows replace those conversions', [
  [noRows.form_leads, noRows.lsa_leads, noRows.lsa_leads_all, noRows.leads, noRows.google_spend, noRows.lsa_spend],
  [rowLead.form_leads, rowLead.lsa_leads, rowLead.lsa_leads_all, rowLead.leads],
], [
  [2, 3, 3, 5, 120, 40],
  [2, 1, 1, 3],
])

const plain = emptyClientWeek()
plain.leads = 4
plain.spend = 100
plain.meta_spend = 100
const none = finishClientWeek(plain, { fromLeadRows: false, round })
check('a client with no LSA keeps the same leads and CPL, and the new fields are zero', [none.leads, none.form_leads, none.call_leads, none.lsa_leads, none.lsa_leads_all, none.lsa_spend, none.cost_per_lead], [4, 4, 0, 0, 0, 0, 25])

// The real door, on a stand-in database.
const BOT_KEY = `wcb_${'ab12cd34'.repeat(6)}`
const sha = (t) => createHash('sha256').update(t).digest('hex')
const GID = '22222222-3333-4444-8555-666666666666'
const NID = '44444444-5555-4666-8777-888888888888'
const ago = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10)

function doorDb(tables) {
  const from = (name) => {
    const rows = tables[name] || (tables[name] = [])
    const q = { filters: [], range: null }
    const hit = () => rows.filter((r) => q.filters.every((f) => f(r)))
    const api = {
      select: () => api,
      eq: (k, v) => (q.filters.push((r) => r[k] === v), api),
      is: (k, v) => (q.filters.push((r) => (r[k] ?? null) === v), api),
      in: (k, vs) => (q.filters.push((r) => vs.includes(r[k])), api),
      gte: (k, v) => (q.filters.push((r) => String(r[k]) >= String(v)), api),
      order: () => api,
      range: (a, b) => ((q.range = [a, b]), api),
      update: () => api,
      maybeSingle: async () => ({ data: hit()[0] || null, error: null }),
      then: (done) => done({ data: q.range ? hit().slice(q.range[0], q.range[1] + 1) : hit(), error: null }),
    }
    return api
  }
  return { from, rpc: async () => ({ data: null, error: null }) }
}

async function ask(tables) {
  const handler = createBotDoorHandler({
    createClient: () => doorDb(tables),
    env: (name) => ({ SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'the-service-key' })[name] || '',
  })
  const res = await handler(new Request('https://x.supabase.co/functions/v1/bot-door', {
    method: 'POST',
    headers: { authorization: `Bearer ${BOT_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'clients' }),
  }))
  return { status: res.status, body: await res.json() }
}

const tables = {
  bot_keys: [{ id: 'k1', name: 'Grok Bot 2.0', key_hash: sha(BOT_KEY), revoked_at: null }],
  clients: [
    { id: GID, name: 'LSA Heating', archived: false, paused_at: null, meta_ad_account_id: 'act_1', google_ads_customer_id: '1234567890', lsa_customer_id: '1234567890' },
    { id: NID, name: 'No LSA Plumbing', archived: false, paused_at: null, meta_ad_account_id: 'act_2', google_ads_customer_id: null },
  ],
  ad_daily: [
    { id: 'm1', client_id: GID, date: ago(1), spend: 0, leads: 7, contacts: 0, call_ad_calls: 0 },
    { id: 'm2', client_id: NID, date: ago(1), spend: 80, leads: 4, contacts: 0, call_ad_calls: 0 },
  ],
  google_campaign_daily: [
    { id: 'g1', client_id: GID, date: ago(2), cost: 152.6, conversions: 4, campaign_type: 'LOCAL_SERVICES', campaign_name: 'Local Services' },
    { id: 'g2', client_id: GID, date: ago(2), cost: 20, conversions: 1, campaign_type: 'SEARCH', campaign_name: 'Brand' },
  ],
  lsa_leads: [
    { id: 'l1', client_id: GID, created_date: ago(2), lead_charged: true },
    { id: 'l2', client_id: GID, created_date: ago(3), lead_charged: false },
  ],
  call_leads: [
    { id: 'c1', client_id: GID, source: 'google_ads', occurred_at: `${ago(1)}T16:00:00Z`, tally: 1, counts_as_lead: true },
  ],
}

const listed = await ask(tables)
if (!listed.body?.clients) {
  console.log('door clients failed', listed.status, listed.body)
  process.exit(1)
}
const lsaRow = listed.body.clients.find((c) => c.id === GID)
const plainRow = listed.body.clients.find((c) => c.id === NID)
check('the door adds the charged LSA lead to the total and uses it in cost per lead', [
  listed.status,
  lsaRow.last_7_days.form_leads,
  lsaRow.last_7_days.call_leads,
  lsaRow.last_7_days.lsa_leads,
  lsaRow.last_7_days.lsa_leads_all,
  lsaRow.last_7_days.leads,
  lsaRow.last_7_days.spend,
  lsaRow.last_7_days.lsa_spend,
  lsaRow.last_7_days.cost_per_lead,
], [200, 8, 1, 1, 2, 10, 172.6, 152.6, 17.26])
check('LSA campaign conversions are not also counted as form leads', lsaRow.last_7_days.form_leads, 8)
check('a client with no LSA is unchanged: 4 form leads, CPL from that spend, LSA fields zero', [
  plainRow.last_7_days.form_leads,
  plainRow.last_7_days.call_leads,
  plainRow.last_7_days.leads,
  plainRow.last_7_days.lsa_leads,
  plainRow.last_7_days.lsa_leads_all,
  plainRow.last_7_days.lsa_spend,
  plainRow.last_7_days.cost_per_lead,
  plainRow.last_7_days.spend,
], [4, 0, 4, 0, 0, 0, 20, 80])

const handlerSrc = read('supabase/functions/bot-door/handler.js')
const weeklySrc = read('src/lib/weeklyStatus.js')
const dashSrc = read('src/pages/ClientDashboardPage.jsx')
check('the door reads lsa_leads and the campaign type, and the weekly status and client dashboard already count Local Services leads', [
  handlerSrc.includes(".from('lsa_leads')"),
  handlerSrc.includes('campaign_type, campaign_name'),
  weeklySrc.includes('googleAdDays(googleRows, leadRows)'),
  dashSrc.includes('lsa.leads'),
], [true, true, true, true])

if (failures) {
  console.log(`\n${failures} FAILED`)
  process.exit(1)
}
console.log('\nAll LSA 7-day summary checks passed.')
