// Self-check for merging HighLevel form submissions into form_leads.
// Run: node scripts/check-form-leads-ghl.mjs
//
// Meta stays the source of a lead it already returned. HighLevel fills a
// Facebook lead Meta left out, and website forms are labeled. A client with
// no location token is unchanged. A HighLevel miss still returns Meta. The
// token never appears in the answer or the logs.
//
// Fixtures use made-up ids and names. No live token, and no real lead.

import { readFileSync } from 'node:fs'
import { leadFormActions } from '../supabase/functions/bot-door/leadFormActions.js'
import { readFormLeads } from '../supabase/functions/lead-forms/formLeads.js'
import { leadForBot } from '../supabase/functions/lead-forms/formLeadQuery.js'
import {
  facebookIdsOf,
  loadGhlAccess,
  mergeFormLeads,
  mergeGhlIntoFormLeads,
  submissionForBot,
} from '../supabase/functions/lead-forms/ghlFormLeads.js'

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
const TOKEN = 'user-token'
const PAGE_TOKEN = 'page-token'
const GHL_TOKEN = 'pit-test-location-token-must-not-leak-0123456789'
const AGENCY = 'pit-test-agency-token-must-not-leak-0123456789'
const LOCATION = 'locTest12ab'
const CLIENT = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'
const PHONE = '512-555-0100'

const rawLead = (id, extra = {}) => ({
  id,
  created_time: '2026-12-02T15:04:00+0000',
  field_data: [
    { name: 'full_name', values: ['Pat Lee'] },
    { name: 'phone_number', values: [PHONE] },
  ],
  ad_id: 'ad1',
  ad_name: 'Winter tune-up',
  adset_id: 'set1',
  adset_name: 'Homeowners',
  campaign_id: 'camp1',
  is_organic: false,
  ...extra,
})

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

function world(script) {
  const seen = []
  const fetchImpl = async (url, init = {}) => {
    const href = String(url)
    seen.push({ href, headers: init.headers || {} })
    const hit = script(href, init) || { status: 500, body: { error: { message: 'no stand-in' } } }
    return {
      ok: (hit.status || 200) < 400,
      status: hit.status || 200,
      headers: { get: (name) => (hit.headers || {})[String(name).toLowerCase()] || null },
      json: async () => hit.body,
    }
  }
  return { fetchImpl, seen }
}

const client = { id: CLIENT, name: 'Lakeside Heating & Air', meta_page_id: PAGE, meta_ad_account_id: `act_${ACCOUNT}` }

function metaGraph(leads) {
  return (href) => {
    const u = new URL(href)
    if (!u.hostname.includes('facebook.com')) return null
    const path = u.pathname.replace(/.*\/v[\d.]+\//, '')
    if (path === FORM) return { body: { id: FORM, page: { id: PAGE } } }
    if (path === 'me/permissions') return { body: { data: [{ permission: 'leads_retrieval', status: 'granted' }] } }
    if (path === `${PAGE}/leadgen_whitelisted_users`) return { body: { data: [] } }
    if (path === `${FORM}/leads`) return { body: { data: leads } }
    return { body: { data: [] } }
  }
}

check('a Facebook submission is recognized from facebookLeadId or facebookFormId', [
  facebookIdsOf({ facebookLeadId: 'lead-1' }).leadId,
  facebookIdsOf({ others: { facebookFormId: FORM } }).formId,
  facebookIdsOf({ name: 'Contact Us' }).leadId,
], ['lead-1', FORM, ''])

{
  const website = submissionForBot({
    id: 'sub-web-1',
    formId: 'ghl-form-contact',
    createdAt: '2026-12-02T16:00:00.000Z',
    name: 'Pat Lee',
    email: 'pat@example.test',
    others: { phone: PHONE },
  }, { formName: 'Contact Us' })
  check('a website submission is labeled website and keeps the form name, with answers in field_data', [
    website.source,
    website.channel,
    website.form_name,
    website.form_id,
    website.field_data.full_name,
    website.field_data.email,
    website.id,
  ], ['ghl', 'website', 'Contact Us', 'ghl-form-contact', ['Pat Lee'], ['pat@example.test'], 'sub-web-1'])
}

{
  const meta = [leadForBot(rawLead('lead-kept'))]
  const merged = mergeFormLeads({
    metaLeads: meta,
    formId: FORM,
    submissions: [
      { id: 'sub-kept', facebookLeadId: 'lead-kept', facebookFormId: FORM, createdAt: '2026-12-02T15:04:00.000Z', name: 'Pat Lee' },
      { id: 'sub-missed', facebookLeadId: 'lead-missed', facebookFormId: FORM, createdAt: '2026-12-02T16:00:00.000Z', name: 'Riley Chen', others: { ad_id: 'ad9', campaign_id: 'camp9' } },
      { id: 'sub-web-1', formId: 'ghl-form-contact', createdAt: '2026-12-02T17:00:00.000Z', name: 'Pat Lee' },
      { id: 'sub-web-1', formId: 'ghl-form-contact', createdAt: '2026-12-02T17:00:00.000Z', name: 'Pat Lee' },
    ],
    formNames: { 'ghl-form-contact': 'Contact Us' },
  })
  check('Meta keeps its row, a missed Facebook lead is added once, and a website lead is labeled', [
    merged.leads.map((lead) => [lead.id, lead.source, lead.channel, Boolean(lead.also_in_ghl)]),
    merged.counts,
    merged.leads.filter((lead) => lead.id === 'sub-web-1').length,
    merged.leads.find((lead) => lead.id === 'lead-missed').ad_id,
  ], [
    [
      ['lead-kept', 'meta', 'meta_form', true],
      ['lead-missed', 'ghl', 'meta_form', false],
      ['sub-web-1', 'ghl', 'website', false],
    ],
    { meta_form_meta: 1, meta_form_ghl_only: 1, website: 1 },
    1,
    'ad9',
  ])
}

{
  const graph = world((href) => metaGraph([rawLead('lead-kept')])(href))
  const { result, logs } = await quiet(() => readFormLeads({
    client,
    formId: FORM,
    userToken: TOKEN,
    pageToken: PAGE_TOKEN,
    fetchImpl: graph.fetchImpl,
  }))
  check('META-ONLY: with no HighLevel token the Meta rows stay, tagged, and the merge is off', [
    result.status,
    result.body.leads.map((lead) => lead.id),
    result.body.leads[0].source,
    result.body.leads[0].channel,
    result.body.ghl_merge,
    result.body.counts,
    graph.seen.some((call) => call.href.includes('leadconnectorhq.com')),
    JSON.stringify(result.body).includes(GHL_TOKEN),
    logs.join('\n').includes(GHL_TOKEN),
  ], [200, ['lead-kept'], 'meta', 'meta_form', { enabled: false, reason: 'no_location_token' }, { meta_form_meta: 1, meta_form_ghl_only: 0, website: 0 }, false, false, false])
}

{
  const fetchImpl = world((href, init) => {
    const meta = metaGraph([rawLead('lead-kept')])(href)
    if (meta) return meta
    const u = new URL(href)
    if (u.pathname === '/forms/submissions') {
      const auth = init.headers?.Authorization || ''
      if (!auth.includes(GHL_TOKEN) && !auth.includes(AGENCY)) return { status: 401, body: { message: 'no token' } }
      return {
        body: {
          submissions: [
            { id: 'sub-kept', facebookLeadId: 'lead-kept', facebookFormId: FORM, createdAt: '2026-12-02T15:04:00.000Z', name: 'Pat Lee' },
            { id: 'sub-missed', facebookLeadId: 'lead-missed', facebookFormId: FORM, createdAt: '2026-12-02T16:00:00.000Z', name: 'Riley Chen' },
            { id: 'sub-web-1', formId: 'ghl-form-contact', createdAt: '2026-12-02T17:00:00.000Z', name: 'Pat Lee' },
          ],
          meta: { nextPage: null },
        },
      }
    }
    if (u.pathname === '/forms/' || u.pathname === '/forms') return { body: { forms: [{ id: 'ghl-form-contact', name: 'Contact Us' }] } }
    if (u.pathname.startsWith('/contacts/')) return { body: { contact: { id: 'c-web' } } }
    return null
  }).fetchImpl
  const { result, logs } = await quiet(() => readFormLeads({
    client,
    formId: FORM,
    since: '2026-12-01',
    until: '2026-12-03',
    limit: 10,
    userToken: TOKEN,
    pageToken: PAGE_TOKEN,
    ghlAccess: { enabled: true, locationId: LOCATION, tokens: [GHL_TOKEN] },
    fetchImpl,
  }))
  const bodyText = JSON.stringify(result.body)
  const logged = logs.join('\n')
  check('BOTH SOURCES: a HighLevel-only Facebook lead is added, the shared lead is not counted twice, website leads are labeled', [
    result.status,
    result.body.leads.map((lead) => lead.id),
    result.body.leads.find((lead) => lead.id === 'lead-kept').also_in_ghl,
    result.body.leads.find((lead) => lead.id === 'lead-missed').source,
    result.body.leads.find((lead) => lead.channel === 'website').form_name,
    result.body.counts,
    result.body.ghl_merge,
  ], [200, ['lead-kept', 'lead-missed', 'sub-web-1'], true, 'ghl', 'Contact Us', { meta_form_meta: 1, meta_form_ghl_only: 1, website: 1 }, { enabled: true }])
  check('THE TOKEN IS NEVER IN THE ANSWER OR THE LOGS', [
    bodyText.includes(GHL_TOKEN),
    bodyText.includes(AGENCY),
    logged.includes(GHL_TOKEN),
    logged.includes(PHONE),
    logged.includes('Pat Lee'),
  ], [false, false, false, false, false])
}

{
  const fetchImpl = world((href) => {
    const meta = metaGraph([rawLead('lead-kept')])(href)
    if (meta) return meta
    if (String(href).includes('leadconnectorhq.com')) return { status: 502, body: { message: 'HighLevel is down' } }
    return null
  }).fetchImpl
  const { result, logs } = await quiet(() => readFormLeads({
    client,
    formId: FORM,
    userToken: TOKEN,
    pageToken: PAGE_TOKEN,
    ghlAccess: { enabled: true, locationId: LOCATION, tokens: [GHL_TOKEN] },
    fetchImpl,
  }))
  check('A HIGHLEVEL FAILURE STILL RETURNS THE META ROWS', [
    result.status,
    result.body.leads.map((lead) => lead.id),
    result.body.ghl_merge.enabled,
    Boolean(result.body.ghl_merge.error),
    JSON.stringify(result.body).includes(GHL_TOKEN),
    logs.join('\n').includes(GHL_TOKEN),
  ], [200, ['lead-kept'], true, true, false, false])
}

{
  const fetchImpl = world((href) => {
    const u = new URL(href)
    if (u.pathname.includes('/rest/v1/ghl_build_jobs')) return { body: [{ client_id: CLIENT, location_id: LOCATION }] }
    if (u.pathname.includes('/rest/v1/ghl_location_links')) return { body: [] }
    if (u.pathname.includes('/rest/v1/ghl_location_tokens')) return { body: [{ client_id: CLIENT, location_id: LOCATION, token: GHL_TOKEN }] }
    return { body: [] }
  }).fetchImpl
  const access = await loadGhlAccess({
    supabaseUrl: 'https://example.supabase.co',
    serviceHeaders: { apikey: 'service', Authorization: 'Bearer service' },
    clientId: CLIENT,
    fetchImpl,
  })
  const none = await loadGhlAccess({
    supabaseUrl: 'https://example.supabase.co',
    serviceHeaders: { apikey: 'service', Authorization: 'Bearer service' },
    clientId: CLIENT,
    fetchImpl: world(() => ({ body: [] })).fetchImpl,
  })
  check('the location token is loaded for the HighLevel call, and a client with none has the merge off', [
    access.enabled,
    access.locationId,
    access.tokens,
    none,
  ], [true, LOCATION, [GHL_TOKEN], { enabled: false, reason: 'no_location_token' }])
}

{
  const calls = []
  const ask = async (fn, body) => {
    calls.push({ fn, body: JSON.parse(JSON.stringify(body)) })
    return {
      ok: true,
      data: {
        form_id: body.form_id,
        leads: [{ ...leadForBot(rawLead('door1')), source: 'meta', channel: 'meta_form' }],
        count: 1,
        more: false,
        counts: { meta_form_meta: 1, meta_form_ghl_only: 0, website: 0 },
        ghl_merge: { enabled: false, reason: 'no_location_token' },
        lead_access: { leads_retrieval: { checked: true, granted: true, status: 'granted' }, lead_access_manager: { checked: true, users: [] } },
      },
    }
  }
  const lakeside = { id: CLIENT, name: 'Lakeside Heating & Air', meta_page_id: PAGE, meta_ad_account_id: ACCOUNT }
  const base = { supabase: { from() { return { insert() { return { error: null } } } } }, bot: 'Grok Bot 2.0', key: { can_act: false, act_limits: {} }, ask, post: async () => {} }
  const result = await leadFormActions({ ...base, action: 'form_leads', body: { form_id: FORM, channel: 'website', include_website: true }, client: lakeside })
  const bad = await leadFormActions({ ...base, action: 'form_leads', body: { form_id: FORM, channel: 'phone' }, client: lakeside })
  check('the door passes channel and include_website, returns the merge fields, and refuses a bad channel before lead-forms', [
    result.status,
    result.body.ghl_merge,
    result.body.counts,
    calls[0].body.channel,
    calls[0].body.include_website,
    bad.status,
    calls.length,
  ], [200, { enabled: false, reason: 'no_location_token' }, { meta_form_meta: 1, meta_form_ghl_only: 0, website: 0 }, 'website', true, 400, 1])
}

{
  const onlyMeta = await mergeGhlIntoFormLeads({
    body: { leads: [leadForBot(rawLead('lead-kept'))], more: false },
    formId: FORM,
    limit: 10,
    access: { enabled: false, reason: 'no_location_token' },
  })
  check('NO-TOKEN CLIENTS stay Meta-only, with the merge disabled', [
    onlyMeta.leads.map((lead) => lead.id),
    onlyMeta.ghl_merge,
    onlyMeta.counts.meta_form_ghl_only,
  ], [['lead-kept'], { enabled: false, reason: 'no_location_token' }, 0])
}

{
  const src = read('supabase/functions/lead-forms/ghlFormLeads.js')
  const index = read('supabase/functions/lead-forms/index.ts')
  const door = read('supabase/functions/bot-door/leadFormActions.js')
  const docs = read('docs/bot-door.md')
  check('the token is read with the service role, never selected by the door, and never written into a log line', [
    index.includes('loadGhlAccess'),
    index.includes('ghl_location_tokens'),
    /console\.(log|error|info|warn)\([^)]*token/.test(index),
    door.includes('ghl_location_tokens'),
    /select\([^)]*\btoken\b/.test(door),
    src.includes('pickGhlLocation'),
    docs.includes('no_location_token'),
    docs.includes('never written to `bot_actions`'),
  ], [true, false, false, false, false, true, true, true])
}

console.log(failures === 0 ? '\nAll form lead HighLevel checks passed' : `\n${failures} FAILED`)
process.exit(failures ? 1 : 0)
