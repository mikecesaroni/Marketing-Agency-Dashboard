// Call taps: how Meta action types become one count, and where that count is
// stored and shown. Run: node scripts/check-meta-contacts.mjs

import { readFileSync } from 'node:fs'
import { callAdCallsFrom, contactsFrom } from '../supabase/functions/sync-meta-kpis/contacts.js'
import { callTapWindows, callTapsByClient, tallyContacts } from '../src/lib/metaContacts.js'

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8')

let failures = 0
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failures++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`)
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`)
}

const row = (type, value) => ({ action_type: type, value: String(value) })

check('pixel Contact wins, and the other names of the same event are not added',
  contactsFrom([
    row('offsite_conversion.fb_pixel_contact', 3),
    row('contact_website', 3),
    row('contact', 9),
    row('onsite_web_contact', 3),
    row('contact_total', 12),
  ]),
  3)
check('contact_website is the website count when the pixel name is absent',
  contactsFrom([row('contact_website', 2), row('contact', 8), row('contact_total', 8)]),
  2)
check('a lone contact, or a lone onsite web contact, is the count',
  [contactsFrom([row('contact', 5)]), contactsFrom([row('onsite_web_contact', 1.6)])],
  [5, 2])
check('contact and onsite web contact together take the larger, never the sum',
  contactsFrom([row('contact', 4), row('onsite_web_contact', 7)]),
  7)
check('the same type is added when Meta repeats it, and a missing list is zero',
  [contactsFrom([row('offsite_conversion.fb_pixel_contact', 1.2), row('offsite_conversion.fb_pixel_contact', 0.4)]), contactsFrom(null)],
  [2, 0])
check('contact_total on its own is ignored: it is the rollup',
  contactsFrom([row('contact_total', 40)]),
  0)

check('a placed call wins over the confirmation estimate, and the two are not added',
  callAdCallsFrom([
    row('click_to_call_native_call_placed', 2),
    row('click_to_call_call_confirm', 6),
    row('click_to_call_native_20s_call_connect', 1),
    row('click_to_call_native_60s_call_connect', 1),
  ]),
  2)
check('a confirmation is the count only when Meta reported no placed call',
  [callAdCallsFrom([row('click_to_call_call_confirm', 4)]), callAdCallsFrom([row('click_to_call_native_call_placed', 1.4), row('click_to_call_native_call_placed', 0.4)]), callAdCallsFrom([])],
  [4, 2, 0])

const rows = [
  { client_id: 'a', date: '2026-12-05', spend: 10, contacts: 2, leads: 9 },
  { client_id: 'a', date: '2026-12-11', spend: 30, contacts: 1, leads: 9 },
  { client_id: 'a', date: '2026-11-01', spend: 100, contacts: 4, leads: 9 },
  { client_id: 'b', date: '2026-12-11', spend: 8, contacts: 0, leads: 3 },
]
check('last 7 days is today and the six days before it, and all time is every row',
  callTapWindows(rows.filter((r) => r.client_id === 'a'), '2026-12-11'),
  { last7: { contacts: 3, spend: 40, cost: 13.33 }, allTime: { contacts: 7, spend: 140, cost: 20 } })
check('a day outside the window is left out, and zero taps means no cost',
  [tallyContacts(rows.filter((r) => r.client_id === 'a'), '2026-12-11', '2026-12-11'), tallyContacts([{ date: '2026-12-11', spend: 8, contacts: 0 }])],
  [{ contacts: 1, spend: 30, cost: 30 }, { contacts: 0, spend: 8, cost: 0 }])
check('clients are split, and leads on the row are not part of the tap count',
  [callTapsByClient(rows, '2026-12-11').get('a').last7.contacts, callTapsByClient(rows, '2026-12-11').get('b').allTime],
  [3, { contacts: 0, spend: 8, cost: 0 }])

const sync = read('supabase/functions/sync-meta-kpis/index.ts')
const weekly = sync.slice(sync.indexOf("channel: 'Meta'"), sync.indexOf("channel: 'Meta'") + 180)
const platform = sync.slice(sync.indexOf('platformRows.push'), sync.indexOf('platformRows.push') + 400)
check('ad_daily stores both counts, and leads stay the lead action types',
  [sync.includes('contacts: contactsFrom(actions)'), sync.includes('call_ad_calls: callAdCallsFrom(actions)'), sync.includes("leads: leadsFrom({ actions })"), sync.includes("'lead'"), sync.includes("'offsite_conversion.fb_pixel_lead'")],
  [true, true, true, true, true])
check('weekly KPIs and the platform rows do not get call taps',
  [weekly.includes('contacts'), platform.includes('contacts'), platform.includes('call_ad_calls')],
  [false, false, false])
check('a missing column retries the upsert without the two counts, so spend and leads still save',
  sync.includes('ad_daily is missing contacts or call_ad_calls'),
  true)

const sql = read('supabase/ad-daily-contacts.sql')
check('both columns are added only if missing, nullable, default 0, and RLS is left alone',
  [/add column if not exists contacts integer default 0/.test(sql), /add column if not exists call_ad_calls integer default 0/.test(sql), /not null/i.test(sql), /enable row level security/i.test(sql)],
  [true, true, false, false])

const page = read('src/pages/ReportsPage.jsx')
const snapshot = read('src/components/ClientSnapshot.jsx')
const ads = read('src/components/AdPerformanceSection.jsx')
check('the KPI page and the client view show Call taps beside leads',
  [page.includes('Call taps · 7d') && page.includes('Call taps · all'), snapshot.includes('Call taps · 7 days'), ads.includes('label="Call taps"')],
  [true, true, true])
check('those screens do not add call taps into the lead total or the cost per lead',
  [page.includes('cpl: r.leads > 0 ? spend / r.leads : 0'), snapshot.includes('label="Leads · 30 days"'), ads.includes('totals.cpl')],
  [true, true, true])

const door = read('supabase/functions/bot-door/handler.js')
const week = read('src/lib/clientWeekSummary.js')
const guide = read('docs/bot-door.md')
check('the door reads contacts, puts meta_contacts on both client windows, and the guide says so',
  [door.includes("action === 'contacts'"), week.includes('meta_contacts: Math.round(side.contacts || 0)'), week.includes('cost_per_lead: total > 0 ? round(side.spend / total) : null'), door.includes('The contacts action reads the same taps by ad'), guide.includes('meta_contacts'), guide.includes('`contacts`')],
  [true, true, true, true, true, true])

if (failures) {
  console.log(`\n${failures} failed`)
  process.exit(1)
}
console.log('\ncall taps ok')
