// Which calls count as leads, and that the SQL keeps a token unreadable.
// Run: node scripts/check-call-leads.mjs

import { readFileSync } from 'node:fs'
import { callAdCallsFrom, contactsFrom } from '../supabase/functions/sync-meta-kpis/contacts.js'
import {
  META_CALL_NOTE,
  callWindow,
  contactBlocksCall,
  googleLoginHeaders,
  leadSplit,
  permissionRecord,
  qualifyGhlCall,
  qualifyGoogleCall,
  toE164,
} from '../src/lib/callLeads.js'
import { pickGhlLocation } from '../supabase/functions/sync-call-leads/rules.js'
import { sumDays } from '../src/lib/clientDashboard.js'
import { buildWeeklyStatus } from '../src/lib/weeklyStatus.js'
import { briefSections, buildBrief } from '../src/lib/teamBrief.js'

let failures = 0
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failures++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`)
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`)
}

const at = '2026-12-01T15:00:00.000Z'
const fresh = { dateAdded: '2026-12-01T14:58:00.000Z', source: 'call' }
const old = { dateAdded: '2026-11-01T14:58:00.000Z', source: 'organic' }
const form = { dateAdded: '2026-12-01T14:58:00.000Z', source: 'Facebook lead form' }

check('a US number becomes E.164, and a short one does not', [toE164('(205) 555-0100'), toE164('12055550100'), toE164('+447911123456'), toE164('555'), toE164('')], ['+12055550100', '+12055550100', '+447911123456', '', ''])

const seen = new Set()
const counted = qualifyGhlCall({ phone: '2055550100', duration_sec: 75, status: 'completed', direction: 'inbound', occurred_at: at, contact: fresh }, { seenPhones: seen })
check('an answered HighLevel call of 60 seconds from a new contact counts once', [counted.counts_as_lead, counted.caller_phone_e164, counted.skip_reason], [true, '+12055550100', ''])
check('the same number again does not count', qualifyGhlCall({ phone: '+1 205-555-0100', duration_sec: 90, status: 'answered', direction: 'inbound', occurred_at: at, contact: fresh }, { seenPhones: seen }).skip_reason, 'duplicate_phone')
check('a contact that already existed does not count', qualifyGhlCall({ phone: '2055550199', duration_sec: 90, status: 'answered', direction: 'inbound', occurred_at: at, contact: old }).skip_reason, 'existing_contact')
check('a form or lead-form contact does not count, even when the contact is new', qualifyGhlCall({ phone: '2055550188', duration_sec: 90, status: 'answered', direction: 'inbound', occurred_at: at, contact: form }).skip_reason, 'form_contact')
check('a contact we could not read does not count', [contactBlocksCall(null, at).reason, qualifyGhlCall({ phone: '2055550177', duration_sec: 90, status: 'answered', direction: 'inbound', occurred_at: at, contact: null }).skip_reason], ['contact_unknown', 'contact_unknown'])
check('a contact with no date does not count', contactBlocksCall({ source: 'call' }, at).reason, 'contact_unknown')
check('missed, short, outbound and unknown duration do not count', [
  qualifyGhlCall({ phone: '2055550166', duration_sec: 90, status: 'no-answer', direction: 'inbound', occurred_at: at, contact: fresh }).skip_reason,
  qualifyGhlCall({ phone: '2055550155', duration_sec: 59, status: 'answered', direction: 'inbound', occurred_at: at, contact: fresh }).skip_reason,
  qualifyGhlCall({ phone: '2055550144', duration_sec: 90, status: 'answered', direction: 'outbound', occurred_at: at, contact: fresh }).skip_reason,
  qualifyGhlCall({ phone: '2055550133', duration_sec: null, status: 'answered', direction: 'inbound', occurred_at: at, contact: fresh }).skip_reason,
], ['not_answered', 'under_60s', 'not_inbound', 'duration_unknown'])

const google = qualifyGoogleCall({ duration_sec: 75, status: 'RECEIVED', caller_area_code: '205' })
check('a received Google call of 60 seconds counts, with no phone number', [google.counts_as_lead, google.caller_phone_e164, google.label], [true, null, 'Google call, no caller number (area code 205)'])
check('a missed or short Google call does not count', [qualifyGoogleCall({ duration_sec: 90, status: 'MISSED' }).skip_reason, qualifyGoogleCall({ duration_sec: 20, status: 'RECEIVED' }).counts_as_lead], ['not_answered', false])

const both = [{ action_type: 'offsite_conversion.fb_pixel_contact', value: '4' }, { action_type: 'contact_website', value: '4' }]
check('pixel Contact wins, and the website Contact is not added on top', contactsFrom(both), 4)
check('no contact action is zero, not a form lead', contactsFrom([{ action_type: 'lead', value: '3' }]), 0)
const nested = [
  { action_type: 'click_to_call_call_confirm', value: '5' },
  { action_type: 'click_to_call_native_call_placed', value: '2' },
  { action_type: 'click_to_call_native_20s_call_connect', value: '2' },
  { action_type: 'click_to_call_native_60s_call_connect', value: '1' },
]
check('a placed call wins, and the longer connects inside it are not added', callAdCallsFrom(nested), 2)
check('a confirmation click is used only when no placed call came back', callAdCallsFrom([{ action_type: 'click_to_call_call_confirm', value: '3' }]), 3)
check('none of the call-ad actions is zero', callAdCallsFrom([{ action_type: 'lead', value: '3' }]), 0)

const split = leadSplit({ formLeads: 10, forms: { meta: 6, google: 4 }, google: 7, highlevel: 1, meta: 4 })
check('the split names forms by source, then calls by source', [split.total, split.callLeads, split.formMeta, split.formGoogle, split.text], [22, 12, 6, 4, 'Forms 10 (Meta 6 · Google 4) · Calls 12 (Google 7 · HighLevel 1 · Meta 4)'])
const withTaps = leadSplit({ formLeads: 10, forms: { meta: 10 }, google: 7, highlevel: 1, meta: 4, taps: 9 })
check('call taps are labeled and left out of the total', [withTaps.total, withTaps.callLeads, withTaps.taps, withTaps.text], [22, 12, 9, 'Forms 10 (Meta 10) · Calls 12 (Google 7 · HighLevel 1 · Meta 4) · Call taps 9 (not leads)'])
const zeros = leadSplit({ formLeads: 8, forms: { google: 8 }, google: 7, highlevel: 0, meta: 0 })
check('a source that is 0 in a breakdown is left out, and one source still gets brackets', zeros.text, 'Forms 8 (Google 8) · Calls 7 (Google 7)')
const gap = leadSplit({ formLeads: 10, forms: { meta: 7, google: 1 }, google: 1, highlevel: 0, meta: 0 })
check('form leads with no known source are Other, and the parts add up', [gap.formOther, gap.formMeta + gap.formGoogle + gap.formOther, gap.text], [2, 10, 'Forms 10 (Meta 7 · Google 1 · Other 2) · Calls 1 (Google 1)'])
const unknown = leadSplit({ formLeads: 4, google: 0, highlevel: 0, meta: 0 })
check('a form total with no source breakdown is all Other', unknown.text, 'Forms 4 (Other 4) · Calls 0')
check('the Meta note says a tap is not a lead, and a call-ad call can be counted in both', /not leads/.test(META_CALL_NOTE) && /can be counted in both/.test(META_CALL_NOTE), true)

const window = callWindow({
  calls: [{ source: 'google_ads', occurred_at: '2026-12-10T16:00:00.000Z', tally: 1, counts_as_lead: true }],
  metaDays: [{ date: '2026-12-10', contacts: 0, call_ad_calls: 18 }, { date: '2026-12-09', contacts: null, call_ad_calls: null }],
  from: '2026-12-04',
  to: '2026-12-10',
})
check('a window adds stored Meta columns, and a zero day stays zero', window, { google: 1, highlevel: 0, metaTaps: 0, metaCallAds: 18, meta: 18, leads: 19 })
const tapped = callWindow({
  calls: [{ source: 'google_ads', occurred_at: '2026-12-10T16:00:00.000Z', tally: 1, counts_as_lead: true }],
  metaDays: [{ date: '2026-12-10', contacts: 6, call_ad_calls: 2 }],
  from: '2026-12-04',
  to: '2026-12-10',
})
check('call taps stay out of the lead total and call-ad calls stay in', tapped, { google: 1, highlevel: 0, metaTaps: 6, metaCallAds: 2, meta: 2, leads: 3 })
const days = sumDays([{ date: '2026-12-10', meta_spend: 40, meta_leads: 2, meta_contacts: 8, call_ad_calls: 3, call_google: 1, call_ghl: 1, google_spend: 10, google_leads: 1 }])
check('the dashboard total counts call-ad calls and not call taps', [days.leads, days.callLeads, days.metaTaps, days.metaCallAds], [3, 5, 8, 3])
const week = buildWeeklyStatus({
  statusRows: [{ client: { id: 'c', name: 'Tap Co', archived: false, paused_at: null, meta_ads_active: true }, flags: [], result: { launched: true }, drop: null, tier: 1 }],
  metaRows: [{ client_id: 'c', date: '2026-12-10', leads: 2, spend: 40 }],
  metaCallRows: [{ client_id: 'c', date: '2026-12-10', contacts: 9, call_ad_calls: 3 }],
  day: '2026-12-11',
})
const weekRow = week.rows[0]
check('weekly status counts call-ad calls and labels taps', [weekRow.now.leads, weekRow.calls.callLeads, weekRow.calls.meta, weekRow.calls.metaTaps, weekRow.calls.text.includes('Call taps 9 (not leads)')], [5, 3, 3, 9, true])
const brief = buildBrief({
  statusRows: [{
    client: { id: 'c', name: 'Tap Co', meta_ads_active: true, paused_at: null, archived: false, is_internal: false },
    flags: [],
    result: { launched: true, next: null },
    drop: { hasMeta: true, state: 'done', behind: false, daysSince: 3, waiting: [] },
    leads: { leads7: 5, leads14: 5, spend7: 40, spend14: 40, formLeads7: 2, forms7: { meta: 2, google: 0, other: 0 }, callLeads7: 3, calls7: { google: 0, highlevel: 0, meta: 3, metaTaps: 9 } },
    needsContact: false,
    tier: 1,
  }],
  day: '2026-12-11',
})
const green = briefSections(brief).find((s) => s.key === 'green').lines[0].text
check('the morning brief keeps taps out of the lead count and labels them', [brief.green[0].leads7, green.includes('Tap Co 5'), green.includes('Forms 2 (Meta 2)'), green.includes('Calls 3 (Meta 3)'), green.includes('Call taps 9 (not leads)'), green.includes('Meta 0'), green.includes('HighLevel 0')], [5, true, true, true, true, false, false])
check('the call report tries the manager login, then the customer itself, and strips dashes', [googleLoginHeaders('123-456-7890', '999-000-1111'), googleLoginHeaders('9990001111', '999-000-1111'), googleLoginHeaders('1234567890', '')], [['9990001111', '1234567890'], ['9990001111'], ['', '1234567890']])
const refused = permissionRecord({ customerId: '123-456-7890', loginCustomerIds: ['999-000-1111', '1234567890'] })
check('a permission refusal names the customer and every login-customer-id that was sent', [refused.customer_id, refused.login_customer_id, refused.error], ['1234567890', '9990001111, 1234567890', 'The caller does not have permission. customer_id=1234567890 login-customer-id=9990001111, 1234567890'])

const sql = readFileSync(new URL('../supabase/call-leads.sql', import.meta.url), 'utf8')
const sync = readFileSync(new URL('../supabase/functions/sync-call-leads/index.ts', import.meta.url), 'utf8')
const meta = readFileSync(new URL('../supabase/functions/sync-meta-kpis/index.ts', import.meta.url), 'utf8')
check('the table turns row security on and does not hand the token table to the browser', [/alter table public\.call_leads enable row level security/.test(sql), /alter table public\.ghl_location_tokens enable row level security/.test(sql), /revoke all on public\.ghl_location_tokens from public, anon, authenticated/.test(sql), /create policy \w+ on public\.ghl_location_tokens/i.test(sql), /pit-|eyJ/.test(sql)], [true, true, true, false, false])
check('this file reads the columns the other change added, and does not add them again', [/add column if not exists contacts/.test(sql), /add column if not exists call_ad_calls/.test(sql), /meta_calls/.test(sql), sql.includes('call_ad_calls'), sql.includes('sum(leads)') && sql.includes('meta_contacts')], [false, false, false, true, true])
check('the token save checks the admin and does not return the token', [/if not public\.is_admin\(\)/.test(sql), /'saved', true/.test(sql), /return[^;]*v_token/.test(sql)], [true, true, false])
const statusFn = sql.slice(sql.indexOf('function public.ghl_location_token_status'), sql.indexOf('revoke all on function public.ghl_location_token_status'))
check('the status read is admin only and does not return the token', [/if not public\.is_admin\(\)/.test(statusFn), /select location_id, updated_at/.test(statusFn), /select[^;]*\btoken\b/.test(statusFn), /'token'/.test(statusFn)], [true, true, false, false])
check('the month tracker counts call-ad calls as leads and call taps on their own', [/coalesce\(contacts, 0\) \+ coalesce\(call_ad_calls/.test(sql), /coalesce\(call_ad_calls, 0\)::numeric, 0::numeric/.test(sql), /0::numeric, coalesce\(contacts, 0\)::numeric/.test(sql)], [false, true, true])
check('the call sync matches the campaign sync login fallback and records the ids', [sync.includes('googleLoginHeaders'), sync.includes('permissionRecord'), sync.includes("headers['login-customer-id'] = login"), sync.includes('customer_id: rec.customer_id'), sync.includes('login_customer_id: rec.login_customer_id')], [true, true, true, true, true])
const campaign = readFileSync(new URL('../supabase/functions/google-daily-sync/index.ts', import.meta.url), 'utf8')
check('customer ids are digits only in both the call report and the campaign sync', [sync.includes("replace(/\\D/g, '')"), campaign.includes("replace(/\\D/g, '')")], [true, true])
const panel = readFileSync(new URL('../src/components/GhlLocationTokenPanel.jsx', import.meta.url), 'utf8')
const detail = readFileSync(new URL('../src/pages/ClientDetailPage.jsx', import.meta.url), 'utf8')
check('the token screen is admin only, saves through the existing function, and does not put a saved token back in the box', [detail.includes('{admin && <GhlLocationTokenPanel'), panel.includes("rpc('ghl_location_token_set'"), panel.includes("rpc('ghl_location_token_status'"), panel.includes('type="password"'), panel.includes('value={draft}'), /setDraft\([^)]*token/.test(panel), panel.includes('data.token'), panel.includes('status.token')], [true, true, true, true, true, false, false, false])
check('no_phone is a result, not a failure', [/calls_source: 'no_phone'/.test(sync), /not a failure/i.test(sql)], [true, true])
check('the nightly Meta sync writes the two columns, and the call sync only reads them', [meta.includes('contacts: contactsFrom(actions)'), meta.includes('call_ad_calls: callAdCallsFrom(actions)'), meta.includes('leads: leadsFrom({ actions })'), sync.includes('select=contacts,call_ad_calls'), /ad_daily\?on_conflict/.test(sync)], [true, true, true, true, false])
check('the call sync takes the build job location, then the link, then the token row', [
  pickGhlLocation({ buildJob: 'jobLoc12', link: 'linkLoc12', token: 'tokLoc12' }),
  pickGhlLocation({ buildJob: '', link: 'linkLoc12', token: 'tokLoc12' }),
  pickGhlLocation({ buildJob: '', link: '', token: 'tokLoc12' }),
  pickGhlLocation({}),
  sync.includes('ghl_location_links?select=client_id,location_id'),
  sync.includes('pickGhlLocation'),
  /A sub-account private integration token must be saved for this client/.test(sync),
], [
  { location_id: 'jobLoc12', from: 'build_job' },
  { location_id: 'linkLoc12', from: 'link' },
  { location_id: 'tokLoc12', from: 'token' },
  { location_id: '', from: null },
  true,
  true,
  true,
])
const linksSql = readFileSync(new URL('../supabase/ghl-location-links.sql', import.meta.url), 'utf8')
check('the location-link table holds no secret, staff can read it, and anon cannot', [
  /create table if not exists public\.ghl_location_links/.test(linksSql),
  /client_id uuid primary key references public\.clients\(id\) on delete cascade/.test(linksSql),
  /location_id text unique not null/.test(linksSql),
  /location_id ~ '\^\[A-Za-z0-9\]\{8,40\}\$'/.test(linksSql),
  /alter table public\.ghl_location_links enable row level security/.test(linksSql),
  /for select to authenticated/.test(linksSql),
  /grant select on public\.ghl_location_links to authenticated/.test(linksSql),
  /revoke all on public\.ghl_location_links from public, anon/.test(linksSql),
  /token text/.test(linksSql),
  /drop table/.test(linksSql),
], [true, true, true, true, true, true, true, true, false, false])

console.log(failures === 0 ? '\nAll call-lead checks pass' : `\n${failures} FAILED`)
process.exit(failures ? 1 : 0)
