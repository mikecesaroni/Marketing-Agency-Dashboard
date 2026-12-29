// Self-check for the Bot door's meta_ad_account read.
// Run: node scripts/check-meta-ad-account.mjs
//
// The rule: READ THE ACCOUNT THE CRM STORES, AND THE PIXELS ON IT. WRITE
// NOTHING. THE META TOKEN STAYS IN META-MANAGE AND NEVER COMES BACK.
import { readFileSync } from 'node:fs'
import { actAccount, hideSecrets, metaAccountActions } from '../supabase/functions/bot-door/metaAccountActions.js'

let failures = 0
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failures++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`)
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`)
}
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
const code = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*(\/\/|--).*$/gm, '')

const CLIENT = { id: '11111111-2222-4333-8444-555555555555', name: 'Northside Heating & Air' }
const PIXEL = {
  id: '111222333',
  name: 'Northside pixel',
  last_fired_time: '2026-12-01T00:00:00+0000',
  creation_time: '2024-01-02T00:00:00+0000',
  is_unavailable: false,
}

check('the stored id is returned as act_, and an act_ prefix is not doubled', [actAccount('1234567890'), actAccount('act_1234567890'), actAccount('ACT_1234567890')], [
  { stored: '1234567890', ad_account_id: 'act_1234567890', ok: true },
  { stored: 'act_1234567890', ad_account_id: 'act_1234567890', ok: true },
  { stored: 'ACT_1234567890', ad_account_id: 'act_1234567890', ok: true },
])
check('an empty column and a free-text value are not ids', [actAccount(''), actAccount('   '), actAccount('see Business Settings')], [
  { stored: null, ad_account_id: null, ok: false, reason: 'empty' },
  { stored: null, ad_account_id: null, ok: false, reason: 'empty' },
  { stored: 'see Business Settings', ad_account_id: null, ok: false, reason: 'not_an_id' },
])

const asked = []
const ask = async (fn, body) => {
  asked.push({ fn, body })
  if (body.action === 'ad_account_status') {
    return { ok: true, data: { account_status: 1, account_status_label: 'ACTIVE', disable_reason: 0, disable_reason_label: 'NONE', funding_source_details: { type: 1, display_string: 'Visa *1234' }, amount_spent: '0', spend_cap: '10000', balance: '0', currency: 'USD', can_run: true, cannot_run_reasons: [], business: { id: '1191797372977574', name: 'The Working Class' }, owner: '1191797372977574', owned_by_agency: true } }
  }
  return { ok: true, data: { pixels: [PIXEL, { id: 'nope' }, { name: 'missing id' }] } }
}
const found = await metaAccountActions({ client: { ...CLIENT, meta_ad_account_id: '1234567890' }, ask })
check('A CLIENT WITH AN ACCOUNT GETS THE ID, WHERE IT CAME FROM, AND THE PIXELS', [found.status, found.body.ad_account_id, found.body.stored, found.body.source.table, found.body.source.column, /This column wins/.test(found.body.source.wins), found.body.pixels, asked.map((row) => row.body.action).sort()], [200, 'act_1234567890', '1234567890', 'clients', 'meta_ad_account_id', true, [PIXEL], ['ad_account_status', 'ad_pixels']])
check('THE SAME READ RETURNS STATUS, MASKED FUNDING, AND WHETHER THE ACCOUNT CAN RUN', [found.body.account_status, found.body.account_status_label, found.body.can_run, found.body.funding_source_details, found.body.currency, found.body.spend_cap], [1, 'ACTIVE', true, { type: 1, display_string: 'Visa *1234' }, 'USD', '10000'])
check('THE SAME READ RETURNS THE BUSINESS PORTFOLIO, THE OWNER, AND WHETHER THE AGENCY OWNS IT', [found.body.business, found.body.owner, found.body.owned_by_agency, found.body.business_note], [{ id: '1191797372977574', name: 'The Working Class' }, '1191797372977574', true, undefined])

const otherBiz = await metaAccountActions({
  client: { ...CLIENT, meta_ad_account_id: '1234567890' },
  ask: async (_fn, body) => {
    if (body.action === 'ad_account_status') {
      return { ok: true, data: { account_status: 1, account_status_label: 'ACTIVE', can_run: true, cannot_run_reasons: [], business: { id: '555000111', name: 'Client portfolio' }, owner: '555000111', owned_by_agency: false } }
    }
    return { ok: true, data: { pixels: [PIXEL] } }
  },
})
check('A CLIENT PORTFOLIO IS RETURNED AND owned_by_agency IS FALSE', [otherBiz.body.business, otherBiz.body.owner, otherBiz.body.owned_by_agency], [{ id: '555000111', name: 'Client portfolio' }, '555000111', false])

const unread = await metaAccountActions({
  client: { ...CLIENT, meta_ad_account_id: '1234567890' },
  ask: async (_fn, body) => {
    if (body.action === 'ad_account_status') {
      return { ok: true, data: { account_status: 1, account_status_label: 'ACTIVE', disable_reason: 0, disable_reason_label: 'NONE', funding_source_details: { type: 1, display_string: 'Visa *1234' }, amount_spent: '0', spend_cap: '10000', balance: '0', currency: 'USD', can_run: true, cannot_run_reasons: [], business: null, owner: null, owned_by_agency: null, business_note: 'Meta could not read which business owns this ad account.' } }
    }
    return { ok: true, data: { pixels: [PIXEL] } }
  },
})
check('A FAILED OWNERSHIP READ LEAVES STATUS AND PIXELS, AND RETURNS NULL PLUS A NOTE', [unread.status, unread.body.account_status, unread.body.can_run, unread.body.pixels, unread.body.business, unread.body.owner, unread.body.owned_by_agency, /could not read which business/.test(unread.body.business_note), unread.body.error], [200, 1, true, [PIXEL], null, null, null, true, undefined])

asked.length = 0
const none = await metaAccountActions({ client: { ...CLIENT, meta_ad_account_id: null }, ask })
check('NO AD ACCOUNT ON FILE: ad_account_id is null, pixels is empty, and Meta is not asked', [none.status, none.body.ad_account_id, none.body.stored, none.body.pixels, /no Meta ad account on file/.test(none.body.message), asked.length], [200, null, null, [], true, 0])

const junk = await metaAccountActions({ client: { ...CLIENT, meta_ad_account_id: 'the one in Ads Manager' }, ask })
check('A VALUE THAT IS NOT AN ID IS LEFT AS IT IS AND META IS NOT ASKED', [junk.status, junk.body.ad_account_id, junk.body.stored, /not a Meta ad account id/.test(junk.body.message), asked.length], [200, null, 'the one in Ads Manager', true, 0])

const empty = await metaAccountActions({
  client: { ...CLIENT, meta_ad_account_id: 'act_1234567890' },
  ask: async () => ({ ok: true, data: { pixels: [] } }),
})
check('AN ACCOUNT WITH NO PIXELS RETURNS AN EMPTY LIST', [empty.status, empty.body.ad_account_id, empty.body.pixels, /no pixels/.test(empty.body.message), empty.body.error], [200, 'act_1234567890', [], true, undefined])

const broken = await metaAccountActions({
  client: { ...CLIENT, meta_ad_account_id: '1234567890' },
  ask: async () => ({ ok: false, error: 'adspixels: (#190) Invalid OAuth access_token=EAAnotarealtoken123456789012345' }),
})
check('META’S NO IS THE MESSAGE, NOT A 500, AND THE TOKEN IS HIDDEN', [broken.status !== 500, broken.status, broken.body.ad_account_id, broken.body.pixels, /Invalid OAuth/.test(broken.body.error), /access_token=\(hidden\)/.test(broken.body.error), /EAAnotarealtoken/.test(JSON.stringify(broken.body))], [true, 200, 'act_1234567890', [], true, true, false])
check('a pixel name cannot carry a token back', hideSecrets('Pixel access_token=EAAnotarealtoken123456789012345'), 'Pixel access_token=(hidden)')

const door = code(read('supabase/functions/bot-door/metaAccountActions.js'))
const handler = read('supabase/functions/bot-door/handler.js')
check('THE DOOR ACTION WRITES NOTHING AND NEVER HOLDS THE META TOKEN', [/graph\.facebook|META_ACCESS_TOKEN|graphPost/.test(door), /\.(insert|update|upsert|delete)\(/.test(door), handler.includes("action === 'meta_ad_account'"), handler.includes("meta_ad_account: { client_id: 'uuid' }"), handler.includes('meta_ad_account: {')], [false, false, true, true, true])

const manage = read('supabase/functions/meta-manage/index.ts')
const block = manage.slice(manage.indexOf("if (action === 'ad_pixels')"), manage.indexOf("if (action === 'ad_preview')"))
check('META-MANAGE READS PIXELS WITH THE SAME TOKEN, GET ONLY, AND DOES NOT RETURN IT', [
  manage.includes("Deno.env.get('META_ACCESS_TOKEN')"),
  block.includes('readAdPixels(pixelAct, token)'),
  manage.includes("graphGet(`${account}/adspixels`"),
  manage.includes("const PIXEL_FIELDS = 'id,name,last_fired_time,creation_time,is_unavailable'"),
  /graphPost|method: 'POST'/.test(block),
  /access_token/.test(block),
], [true, true, true, true, false, false])

const statusBlock = manage.slice(manage.indexOf("if (action === 'ad_account_status')"), manage.indexOf("if (action === 'custom_audiences')"))
check('META-MANAGE READS THE BUSINESS AND OWNER ON A SECOND GET, AND A MISS DOES NOT FAIL THE STATUS', [
  statusBlock.includes("fields: 'account_status,disable_reason,funding_source_details,amount_spent,spend_cap,balance,currency'"),
  statusBlock.includes("fields: 'business{id,name},owner'"),
  statusBlock.includes('shapeAccountBusiness(owned)'),
  statusBlock.includes('unreadAccountBusiness('),
  /graphPost|method: 'POST'/.test(statusBlock),
  read('supabase/functions/_shared/adAccountStatus.js').includes("export const AGENCY_BUSINESS_ID = '1191797372977574'"),
], [true, true, true, true, false, true])

const guide = read('docs/bot-door.md')
check('the door’s own page names the action and which column wins', [/\| `meta_ad_account` with `client_id` \|/.test(guide), guide.includes('clients.meta_ad_account_id` wins'), guide.includes('owned_by_agency'), guide.includes('1191797372977574')], [true, true, true, true])

console.log(failures === 0 ? '\nAll meta ad account checks pass' : `\n${failures} FAILED`)
process.exit(failures === 0 ? 0 : 1)
