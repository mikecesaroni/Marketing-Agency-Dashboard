// Self-check for reading who submitted one instant form.
// Run: node scripts/check-form-leads.mjs
//
// The door asks lead-forms. lead-forms calls Meta with the client's token,
// and only after the form is on that client's Page or ad account. The answers
// are personal: they go back to the key, and they are not stored or logged.

import { readFileSync } from 'node:fs'
import { leadFormActions } from '../supabase/functions/bot-door/leadFormActions.js'
import { readFormLeads } from '../supabase/functions/lead-forms/formLeads.js'
import { fieldDataOf, judgeOwnership, leadForBot, limitOf, timeFilters } from '../supabase/functions/lead-forms/formLeadQuery.js'

let failures = 0
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failures += 1
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`)
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`)
}
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')

const PAGE = '111222333'
const ACCOUNT = '1234567890'
const FORM = '555666777888'
const OTHER_PAGE = '999000111'
const PHONE = '512-555-0199'
const TOKEN = 'user-token'
const PAGE_TOKEN = 'page-token'

const rawLead = (id, extra = {}) => ({
  id,
  created_time: '2026-12-02T15:04:00+0000',
  field_data: [
    { name: 'full_name', values: ['Dana Reyes'] },
    { name: 'phone_number', values: [PHONE] },
    { name: 'empty', values: [] },
  ],
  ad_id: 'ad1',
  ad_name: 'Winter tune-up',
  adset_id: 'set1',
  adset_name: 'Homeowners',
  campaign_id: 'camp1',
  is_organic: false,
  platform: 'fb',
  ...extra,
})

check('answers come back as the question name to its values', fieldDataOf(rawLead('1')), { full_name: ['Dana Reyes'], phone_number: [PHONE], empty: [] })
check('a lead keeps the time, the ad, the ad set and whether it was organic', leadForBot(rawLead('1', { is_organic: 'true', ad_id: null })), {
  id: '1',
  created_time: '2026-12-02T15:04:00+0000',
  field_data: { full_name: ['Dana Reyes'], phone_number: [PHONE], empty: [] },
  ad_id: null,
  ad_name: 'Winter tune-up',
  adset_id: 'set1',
  adset_name: 'Homeowners',
  campaign_id: 'camp1',
  is_organic: true,
})
check('a missing organic flag stays unknown, and a lead with no answers is empty', [leadForBot({ id: '2' }).is_organic, leadForBot({ id: '2' }).field_data, leadForBot({ id: '2', is_organic: false }).is_organic], [null, {}, false])
check('limit defaults to 100 and stops at 500', [limitOf(undefined), limitOf(''), limitOf(1), limitOf(500), limitOf(501).error, limitOf(0).error, limitOf(1.5).error], [{ n: 100 }, { n: 100 }, { n: 1 }, { n: 500 }, 'limit is a whole number from 1 to 500. Leave it off for 100.', 'limit is a whole number from 1 to 500. Leave it off for 100.', 'limit is a whole number from 1 to 500. Leave it off for 100.'])

{
  const range = timeFilters('2026-12-01', '2026-12-02')
  const start = Math.floor(Date.parse('2026-12-01T00:00:00Z') / 1000)
  const end = Math.floor(Date.parse('2026-12-03T00:00:00Z') / 1000)
  check('since and until filter on time_created, and a date covers that whole day', range, {
    filtering: [
      { field: 'time_created', operator: 'GREATER_THAN_OR_EQUAL', value: start },
      { field: 'time_created', operator: 'LESS_THAN', value: end },
    ],
  })
  const at = timeFilters('2026-12-01T15:00:00Z', '2026-12-01T16:00:00Z')
  check('a time is inclusive of that second', at.filtering.map((f) => f.operator), ['GREATER_THAN_OR_EQUAL', 'LESS_THAN_OR_EQUAL'])
  check('a backwards range and a bad date are refused', [timeFilters('2026-12-03', '2026-12-01').error, timeFilters('yesterday', null).error, timeFilters(null, null).filtering], ['since is after until. Use dates like 2026-12-01, or leave them off.', 'since is not a date. Use 2026-12-01, or a time like 2026-12-01T00:00:00Z.', null])
}

check('on their Page, or on their ad account, is allowed; anywhere else is refused when we could see it', [
  judgeOwnership({ pageId: PAGE, formPageId: PAGE, inAccount: false, formRead: true, accountChecked: false, accountTruncated: false }).ok,
  judgeOwnership({ pageId: PAGE, formPageId: OTHER_PAGE, inAccount: true, formRead: true, accountChecked: true, accountTruncated: false }).ok,
  judgeOwnership({ pageId: PAGE, formPageId: OTHER_PAGE, inAccount: false, formRead: true, accountChecked: true, accountTruncated: false }).refuse,
  judgeOwnership({ pageId: PAGE, formPageId: OTHER_PAGE, inAccount: false, formRead: true, accountChecked: false, accountTruncated: false }).refuse,
  judgeOwnership({ pageId: '', formPageId: '', inAccount: false, formRead: false, accountChecked: true, accountTruncated: false }).refuse,
  judgeOwnership({ pageId: PAGE, formPageId: '', inAccount: false, formRead: false, accountChecked: true, accountTruncated: true }).blocked,
], [true, true, true, true, true, true])

function world(script) {
  const seen = []
  const fetchImpl = async (url) => {
    const u = new URL(url)
    const path = u.pathname.replace(/.*\/v[\d.]+\//, '')
    const params = Object.fromEntries(u.searchParams.entries())
    seen.push({ path, params })
    const hit = script(path, params) || { status: 500, body: { error: { message: 'no stand-in', code: 1 } } }
    return { ok: (hit.status || 200) < 400, status: hit.status || 200, json: async () => hit.body }
  }
  return { fetchImpl, seen }
}

const client = { id: 'c1', name: 'Lakeside Heating & Air', meta_page_id: PAGE, meta_ad_account_id: `act_${ACCOUNT}` }
const quiet = async (run) => {
  const logs = []
  const keep = { log: console.log, error: console.error, info: console.info, warn: console.warn }
  for (const key of Object.keys(keep)) console[key] = (...args) => logs.push(args.map(String).join(' '))
  try {
    return { result: await run(), logs }
  } finally {
    Object.assign(console, keep)
  }
}

{
  const leads = [rawLead('l1'), rawLead('l2', { ad_id: null, ad_name: null, adset_id: null, adset_name: null, campaign_id: null, is_organic: true })]
  const graph = world((path, params) => {
    if (path === FORM && params.fields === 'id,page') return { body: { id: FORM, page: { id: PAGE } } }
    if (path === 'me/permissions') return { body: { data: [{ permission: 'leads_retrieval', status: 'granted' }, { permission: 'pages_show_list', status: 'granted' }] } }
    if (path === `${PAGE}/leadgen_whitelisted_users`) return { body: { data: [{ id: '42', name: 'CRM System User' }] } }
    if (path === `${FORM}/leads`) {
      if (!params.after) {
        return { body: { data: [leads[0]], paging: { next: 'https://graph.facebook.com/v21.0/NEXT_SECRET?access_token=should-not-be-fetched', cursors: { after: 'cursor-1' } } } }
      }
      return { body: { data: [leads[1]] } }
    }
    return null
  })
  const { result, logs } = await quiet(() => readFormLeads({ client, formId: FORM, since: '2026-12-01', until: '2026-12-02', limit: 10, userToken: TOKEN, pageToken: PAGE_TOKEN, fetchImpl: graph.fetchImpl }))
  const leadCall = graph.seen.filter((c) => c.path === `${FORM}/leads`)
  const logged = logs.join('\n')
  check('two pages are followed by cursor, the secret next url is never fetched, and the filter is time_created', [
    result.status,
    result.body.leads.map((l) => l.id),
    result.body.count,
    result.body.more,
    leadCall.map((c) => c.params.after || ''),
    leadCall.every((c) => c.params.fields === 'id,created_time,field_data,ad_id,ad_name,adset_id,adset_name,campaign_id,form_id,is_organic,platform'),
    leadCall[0].params.filtering,
    JSON.stringify(timeFilters('2026-12-01', '2026-12-02').filtering),
    graph.seen.some((c) => c.path.includes('NEXT_SECRET')),
    graph.seen.filter((c) => c.path === FORM).every((c) => c.params.access_token === PAGE_TOKEN),
    graph.seen.some((c) => c.path.startsWith('act_')),
  ], [200, ['l1', 'l2'], 2, false, ['', 'cursor-1'], true, leadCall[0].params.filtering, JSON.stringify(timeFilters('2026-12-01', '2026-12-02').filtering), false, true, false])
  check('the answer names the ad and the organic lead, and says the token can retrieve leads', [
    result.body.leads[0].ad_id,
    result.body.leads[0].adset_name,
    result.body.leads[0].field_data.phone_number,
    result.body.leads[1].is_organic,
    result.body.leads[1].ad_id,
    result.body.lead_access.leads_retrieval,
    result.body.lead_access.lead_access_manager.users,
  ], ['ad1', 'Homeowners', [PHONE], true, null, { checked: true, granted: true, status: 'granted' }, [{ id: '42', name: 'CRM System User' }]])
  check('the phone number is not logged', [logged.includes(PHONE), logged.includes('Dana'), result.body.leads[0].field_data.full_name], [false, false, ['Dana Reyes']])
}

{
  const graph = world((path) => {
    if (path === FORM) return { body: { id: FORM, page: { id: OTHER_PAGE } } }
    if (path === `act_${ACCOUNT}/leadgen_forms`) return { body: { data: [{ id: 'not-this-form' }] } }
    if (path === `${FORM}/leads`) return { body: { data: [rawLead('nope')] } }
    return { body: { data: [] } }
  })
  const result = await readFormLeads({ client, formId: FORM, userToken: TOKEN, pageToken: PAGE_TOKEN, fetchImpl: graph.fetchImpl })
  check('a form on someone else’s Page, and not in this ad account, is refused before any lead is read', [
    result.status,
    result.body.error,
    result.body.leads,
    graph.seen.some((c) => c.path === `${FORM}/leads`),
    graph.seen.some((c) => c.path === `act_${ACCOUNT}/leadgen_forms` && c.params.access_token === TOKEN),
  ], [400, "That form is not on Lakeside Heating & Air's Page or ad account. Nothing was read.", undefined, false, true])
}

{
  const graph = world((path) => {
    if (path === FORM) return { body: { id: FORM, page: { id: OTHER_PAGE } } }
    if (path === `act_${ACCOUNT}/leadgen_forms`) return { body: { data: [{ id: FORM }] } }
    if (path === 'me/permissions') return { body: { data: [] } }
    if (path === `${PAGE}/leadgen_whitelisted_users`) return { status: 400, body: { error: { message: '(#100) Tried accessing nonexisting field (leadgen_whitelisted_users)', code: 100 } } }
    if (path === `${PAGE}/assigned_users`) return { body: { data: [{ id: '7', name: 'Page admin' }] } }
    if (path === `${FORM}/leads`) return { body: { data: [rawLead('from-ad')] } }
    return null
  })
  const result = await readFormLeads({ client, formId: FORM, limit: 5, userToken: TOKEN, pageToken: PAGE_TOKEN, fetchImpl: graph.fetchImpl })
  check('a form used by this ad account is read even when it is not on the Page, and a missing Lead Access edge falls back', [
    result.status,
    result.body.leads[0].id,
    result.body.lead_access.leads_retrieval,
    result.body.lead_access.lead_access_manager.via,
    result.body.lead_access.lead_access_manager.checked,
  ], [200, 'from-ad', { checked: true, granted: false, status: 'not_listed' }, 'assigned_users', true])
}

{
  let leadTokens = []
  const graph = world((path, params) => {
    if (path === FORM) return { body: { id: FORM, page: { id: PAGE } } }
    if (path === 'me/permissions') return { body: { data: [{ permission: 'leads_retrieval', status: 'granted' }] } }
    if (path === `${PAGE}/leadgen_whitelisted_users`) return { body: { data: [] } }
    if (path === `${FORM}/leads`) {
      leadTokens.push(params.access_token)
      if (params.access_token === PAGE_TOKEN) return { status: 403, body: { error: { message: '(#200) Requires leads_retrieval permission', code: 200 } } }
      return { body: { data: [rawLead('via-user')] } }
    }
    return null
  })
  const result = await readFormLeads({ client, formId: FORM, userToken: TOKEN, pageToken: PAGE_TOKEN, fetchImpl: graph.fetchImpl })
  check('a Page token Meta refuses for access is tried once more with the system user token', [result.status, result.body.leads[0].id, leadTokens], [200, 'via-user', [PAGE_TOKEN, TOKEN]])
}

{
  const graph = world((path) => {
    if (path === FORM) return { status: 403, body: { error: { message: '(#200) Requires leads_retrieval permission to read this form.', code: 200 } } }
    return { body: { data: [rawLead('hidden')] } }
  })
  const noAccount = { ...client, meta_ad_account_id: '' }
  const result = await readFormLeads({ client: noAccount, formId: FORM, userToken: TOKEN, pageToken: PAGE_TOKEN, fetchImpl: graph.fetchImpl })
  check('when Meta refuses the form, its message is returned with what to grant, and no lead is', [
    result.status,
    result.body.error,
    result.body.leads,
    graph.seen.some((c) => String(c.path).endsWith('/leads')),
  ], [403, "(#200) Requires leads_retrieval permission to read this form. Grant the token leads_retrieval, and in Business Settings > Integrations > Leads Access (Lead Access Manager) give it access to this Page's leads.", undefined, false])
}

{
  const graph = world((path) => {
    if (path === FORM) return { body: { id: FORM, page: { id: PAGE } } }
    if (path === 'me/permissions') return { status: 400, body: { error: { message: 'permissions are not available on this token', code: 100 } } }
    if (path === 'debug_token') return { body: { data: { scopes: ['pages_show_list', 'leads_retrieval'], granular_scopes: [] } } }
    if (path === `${PAGE}/leadgen_whitelisted_users`) return { status: 400, body: { error: { message: '(#10) Application does not have permission for this action', code: 10 } } }
    if (path === `${PAGE}/assigned_users`) return { status: 400, body: { error: { message: '(#100) The parameter business is required', code: 100 } } }
    if (path === `${FORM}/leads`) return { status: 403, body: { error: { message: '(#200) You do not have permission to retrieve leads.', code: 200 } } }
    return null
  })
  const { result, logs } = await quiet(() => readFormLeads({ client, formId: FORM, userToken: TOKEN, pageToken: PAGE_TOKEN, fetchImpl: graph.fetchImpl }))
  check('a refused lead read keeps Meta’s words and the hint, and still says what access it could see', [
    result.status,
    result.body.error.startsWith('(#200) You do not have permission to retrieve leads.'),
    result.body.error.includes("Grant the token leads_retrieval"),
    result.body.leads,
    result.body.lead_access.leads_retrieval,
    result.body.lead_access.lead_access_manager,
    logs.join('\n').includes(PHONE),
    JSON.stringify(result.body).includes(TOKEN),
    JSON.stringify(result.body).includes(PAGE_TOKEN),
  ], [403, true, true, undefined, { checked: true, granted: true, status: 'granted', via: 'debug_token' }, { checked: false, note: '(#10) Application does not have permission for this action' }, false, false, false])
}

{
  const calls = []
  const writes = []
  const ask = async (fn, body) => {
    calls.push({ fn, body: JSON.parse(JSON.stringify(body)) })
    if (body.form_id === '111110000000000') return { ok: false, error: "That form is not on Lakeside Heating & Air's Page or ad account. Nothing was read.", data: { error: 'That form is not on Lakeside Heating & Air\'s Page or ad account. Nothing was read.' } }
    if (body.form_id === '222220000000000') {
      return {
        ok: false,
        error: "(#200) Requires leads_retrieval permission. Grant the token leads_retrieval, and in Business Settings > Integrations > Leads Access (Lead Access Manager) give it access to this Page's leads.",
        data: {
          error: "(#200) Requires leads_retrieval permission. Grant the token leads_retrieval, and in Business Settings > Integrations > Leads Access (Lead Access Manager) give it access to this Page's leads.",
          lead_access: { leads_retrieval: { checked: true, granted: false, status: 'declined' }, lead_access_manager: { checked: false, note: 'not readable' } },
          leads: [{ field_data: { phone_number: [PHONE] } }],
        },
      }
    }
    return {
      ok: true,
      data: {
        form_id: body.form_id,
        leads: [leadForBot(rawLead('door1'))],
        count: 1,
        more: false,
        lead_access: { leads_retrieval: { checked: true, granted: true, status: 'granted' }, lead_access_manager: { checked: true, users: [] } },
      },
    }
  }
  const supabase = { from() { return { insert(row) { writes.push(row); return { error: null } } } } }
  const base = { supabase, bot: 'Grok Bot 2.0', key: { can_act: false, act_limits: {} }, ask, post: async () => { throw new Error('posted') } }
  const lakeside = { id: 'c1', name: 'Lakeside Heating & Air', paused_at: '2026-12-01', meta_page_id: PAGE, meta_ad_account_id: ACCOUNT }
  const { result, logs } = await quiet(() => leadFormActions({ ...base, action: 'form_leads', body: { form_id: FORM, since: '2026-12-01' }, client: lakeside }))
  check('any open key gets the leads, a paused client included, and the door asks lead-forms rather than Meta', [
    result.status,
    result.body.leads[0].field_data.phone_number,
    result.body.client.paused,
    result.body.limit,
    result.body.since,
    calls[0].fn,
    calls[0].body,
    writes.length,
  ], [200, [PHONE], true, 100, '2026-12-01', 'lead-forms', { action: 'leads', client_id: 'c1', form_id: FORM, limit: 100, since: '2026-12-01' }, 0])
  const refused = await leadFormActions({ ...base, action: 'form_leads', body: { form_id: '111110000000000' }, client: lakeside })
  const denied = await leadFormActions({ ...base, action: 'form_leads', body: { form_id: '222220000000000' }, client: lakeside })
  const badId = await leadFormActions({ ...base, action: 'form_leads', body: { form_id: 'nope' }, client: lakeside })
  const tooMany = await leadFormActions({ ...base, action: 'form_leads', body: { form_id: FORM, limit: 501 }, client: lakeside })
  const nowhere = await leadFormActions({ ...base, action: 'form_leads', body: { form_id: FORM }, client: { ...lakeside, meta_page_id: '', meta_ad_account_id: '' } })
  check('a form that is not theirs is refused, and a Meta refusal keeps the hint without the answers', [
    refused.status,
    /not on/.test(refused.body.error),
    refused.body.leads,
    denied.status,
    denied.body.error.includes('(#200) Requires leads_retrieval permission'),
    denied.body.error.includes('Grant the token leads_retrieval'),
    denied.body.lead_access.leads_retrieval.granted,
    denied.body.leads,
    JSON.stringify(denied.body).includes(PHONE),
  ], [400, true, undefined, 403, true, true, false, undefined, false])
  check('a bad id, a limit over 500, or a client with no Meta is refused before lead-forms is asked', [
    badId.status,
    /form_id is needed/.test(badId.body.error),
    tooMany.status,
    nowhere.status,
    calls.filter((c) => c.body.form_id === 'nope' || c.body.limit === 501).length,
    calls.filter((c) => !c.body.form_id).length,
    logs.join('\n').includes(PHONE),
  ], [400, true, 400, 400, 0, 0, false])
}

{
  const door = read('supabase/functions/bot-door/leadFormActions.js')
  const handler = read('supabase/functions/bot-door/handler.js')
  const docs = read('docs/bot-door.md')
  const features = read('public/crm-features.md')
  const fn = read('supabase/functions/lead-forms/index.ts')
  const graph = read('supabase/functions/lead-forms/formLeads.js')
  const part = door.split("if (action === 'form_leads')")[1].split('// make_lead_form')[0]
  check('the door routes form_leads with lead_forms, asks lead-forms, and does not log or store the answers', [
    handler.includes("'lead_forms', 'form_leads'"),
    handler.includes("'lead_forms', 'form_leads', 'make_lead_form'"),
    part.includes("ask('lead-forms'"),
    part.includes("action: 'leads'"),
    /console\./.test(part),
    /\.insert\(/.test(part),
    /META_ACCESS_TOKEN|\bfetch\(/.test(part),
  ], [true, true, true, true, false, false, false])
  check('the guide, the docs and the feature list name the read, and the log line has no answers', [
    handler.includes('form_leads reads who submitted one form'),
    handler.includes('form_leads:'),
    docs.includes('`form_leads`'),
    docs.includes('never written to `bot_actions`'),
    features.includes('`form_leads`'),
    fn.includes("console.error('lead-forms leads refused'"),
    /field_data/.test(fn.split("console.error('lead-forms leads refused'")[1].split('\n')[0]),
    /console\./.test(graph),
  ], [true, true, true, true, true, true, false, false])
}

console.log(failures === 0 ? '\nAll form lead checks passed' : `\n${failures} FAILED`)
process.exit(failures ? 1 : 0)
