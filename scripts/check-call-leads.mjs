// Which calls count as leads, and that the SQL keeps a token unreadable.
// Run: node scripts/check-call-leads.mjs

import { readFileSync } from 'node:fs'
import { callAdCallsFrom, contactsFrom } from '../supabase/functions/sync-meta-kpis/contacts.js'
import {
  META_CALL_NOTE,
  callWindow,
  contactBlocksCall,
  leadSplit,
  qualifyGhlCall,
  qualifyGoogleCall,
  toE164,
} from '../src/lib/callLeads.js'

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

const split = leadSplit({ formLeads: 10, google: 7, highlevel: 1, meta: 4 })
check('the split names forms, then calls, then each source', [split.total, split.callLeads, split.text], [22, 12, 'Forms 10 · Calls 12 (Google 7 · HighLevel 1 · Meta 4)'])
const zeros = leadSplit({ formLeads: 8, google: 7, highlevel: 0, meta: 0 })
check('a client with no Meta taps still shows Meta 0', zeros.text, 'Forms 8 · Calls 7 (Google 7 · HighLevel 0 · Meta 0)')
check('the Meta note says a tap is not a confirmed call', /not confirmed phone calls/.test(META_CALL_NOTE) && /can be counted in both/.test(META_CALL_NOTE), true)

const window = callWindow({
  calls: [{ source: 'google_ads', occurred_at: '2026-12-10T16:00:00.000Z', tally: 1, counts_as_lead: true }],
  metaDays: [{ date: '2026-12-10', contacts: 0, call_ad_calls: 18 }, { date: '2026-12-09', contacts: null, call_ad_calls: null }],
  from: '2026-12-04',
  to: '2026-12-10',
})
check('a window adds stored Meta columns, and a zero day stays zero', window, { google: 1, highlevel: 0, metaTaps: 0, metaCallAds: 18, meta: 18, leads: 19 })

const sql = readFileSync(new URL('../supabase/call-leads.sql', import.meta.url), 'utf8')
const sync = readFileSync(new URL('../supabase/functions/sync-call-leads/index.ts', import.meta.url), 'utf8')
const meta = readFileSync(new URL('../supabase/functions/sync-meta-kpis/index.ts', import.meta.url), 'utf8')
check('the table turns row security on and does not hand the token table to the browser', [/alter table public\.call_leads enable row level security/.test(sql), /alter table public\.ghl_location_tokens enable row level security/.test(sql), /revoke all on public\.ghl_location_tokens from public, anon, authenticated/.test(sql), /create policy \w+ on public\.ghl_location_tokens/i.test(sql), /pit-|eyJ/.test(sql)], [true, true, true, false, false])
check('this file reads the columns the other change added, and does not add them again', [/add column if not exists contacts/.test(sql), /add column if not exists call_ad_calls/.test(sql), /meta_calls/.test(sql), sql.includes('call_ad_calls'), sql.includes('sum(leads)') && sql.includes('meta_contacts')], [false, false, false, true, true])
check('the token save checks the admin and does not return the token', [/if not public\.is_admin\(\)/.test(sql), /'saved', true/.test(sql), /return[^;]*v_token/.test(sql)], [true, true, false])
check('no_phone is a result, not a failure', [/calls_source: 'no_phone'/.test(sync), /not a failure/i.test(sql)], [true, true])
check('the nightly Meta sync writes the two columns, and the call sync only reads them', [meta.includes('contacts: contactsFrom(actions)'), meta.includes('call_ad_calls: callAdCallsFrom(actions)'), meta.includes('leads: leadsFrom({ actions })'), sync.includes('select=contacts,call_ad_calls'), /ad_daily\?on_conflict/.test(sync)], [true, true, true, true, false])

console.log(failures === 0 ? '\nAll call-lead checks pass' : `\n${failures} FAILED`)
process.exit(failures ? 1 : 0)
