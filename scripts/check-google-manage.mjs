// Self-check for google-manage, the function that makes the few changes the
// CRM makes in a client's Google Ads account.
// Run: node scripts/check-google-manage.mjs
//
// 2026-12-04: "Right now Google is proposals only, so a campaign burning $300
// with zero conversions sits there until someone gets to it."
//
// What runs is model.js, so that is what is called here: the real function,
// with Google and Supabase stood in for. What it sends Google is kept.
import { readFileSync } from 'node:fs'
import { buildFunction } from './build-function-model.mjs'

let failures = 0
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failures += 1
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`)
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`)
}
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')

const URL_ = 'https://x.supabase.co'
const SERVICE = 'service-key-0123456789abcdef'
const CID = '1234567890'
const OTHER = '5555555555'
const env = { SUPABASE_URL: URL_, SUPABASE_SERVICE_ROLE_KEY: SERVICE, GOOGLE_ADS_CLIENT_ID: 'id', GOOGLE_ADS_CLIENT_SECRET: 'secret', GOOGLE_ADS_REFRESH_TOKEN: 'refresh', GOOGLE_ADS_LOGIN_CUSTOMER_ID: '270-103-8317' }
const answer = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })

const sent = []
let refuseNext = null
let handler
globalThis.Deno = { env: { get: (name) => env[name] }, serve: (h) => (handler = h) }
const realFetch = globalThis.fetch
globalThis.fetch = async (url, init = {}) => {
  const u = String(url)
  const body = init.body && typeof init.body === 'string' && init.body.startsWith('{') ? JSON.parse(init.body) : null
  if (u === 'https://oauth2.googleapis.com/token') return answer({ access_token: 'google-token', expires_in: 3600 })
  // v23 has been retired in this stand-in, so the function has to climb to v24.
  if (u.endsWith('/customers:listAccessibleCustomers')) return u.includes('/v23/') ? answer({ error: { message: 'Version v23 is deprecated.' } }, 400) : answer({ resourceNames: [] })
  if (u.startsWith(`${URL_}/rest/v1/clients`)) return answer([{ id: 'c1', name: 'Northside Heating & Air', google_ads_customer_id: '123-456-7890', google_ads_extra_customer_ids: null }])
  if (u.startsWith('https://googleads.googleapis.com/')) {
    sent.push({ url: u.replace('https://googleads.googleapis.com/', ''), login: init.headers['login-customer-id'], auth: init.headers.Authorization, body })
    // This client added our login as a user on their own account and never
    // linked to the manager: Google refuses the manager's id and takes the
    // account's own. Most clients are like this.
    if (init.headers['login-customer-id'] !== CID) return answer({ error: { message: 'The caller does not have permission', details: [{ errors: [{ message: "User doesn't have permission to access customer.", errorCode: { authorizationError: 'USER_PERMISSION_DENIED' } }] }] } }, 403)
    if (refuseNext && u.includes(':mutate')) {
      const said = refuseNext
      refuseNext = null
      return answer({ error: { message: 'Request contains an invalid argument.', details: [{ errors: [{ message: said, errorCode: { campaignBudgetError: 'MONEY_AMOUNT_TOO_SMALL' } }] }] } }, 400)
    }
    if (u.endsWith('googleAds:search')) {
      const q = body.query
      if (q.includes('FROM ad_group')) return answer({ results: [{ adGroup: { id: '9001', name: 'Repair', status: 'ENABLED' }, campaign: { id: '111' } }, { adGroup: { id: '9002', name: 'Install', status: 'PAUSED' }, campaign: { id: '111' } }] })
      if (q.includes('FROM campaign_criterion')) return answer({ results: q.includes('~77') ? [{ campaignCriterion: { resourceName: `customers/${CID}/campaignCriteria/111~77`, negative: true, type: 'KEYWORD' } }] : q.includes('~88') ? [{ campaignCriterion: { resourceName: `customers/${CID}/campaignCriteria/111~88`, negative: false, type: 'KEYWORD' } }] : [] })
      if (q.includes('WHERE campaign.id = 333')) return answer({ results: [{ campaign: { id: '333', campaignBudget: `customers/${CID}/campaignBudgets/3` }, campaignBudget: { amountMicros: '80000000', explicitlyShared: true, referenceCount: '2' } }] })
      if (q.includes('WHERE campaign.id = 111')) return answer({ results: [{ campaign: { id: '111', campaignBudget: `customers/${CID}/campaignBudgets/1` }, campaignBudget: { amountMicros: '50000000', explicitlyShared: false, referenceCount: '1' } }] })
      if (q.includes('WHERE campaign.id =')) return answer({ results: [] })
      return answer({ results: [
        { campaign: { id: '111', name: 'Search, AC repair', status: 'ENABLED', advertisingChannelType: 'SEARCH', campaignBudget: `customers/${CID}/campaignBudgets/1` }, campaignBudget: { amountMicros: '50000000', explicitlyShared: false, referenceCount: '1' } },
        { campaign: { id: '222', name: 'PMax', status: 'PAUSED', advertisingChannelType: 'PERFORMANCE_MAX', campaignBudget: `customers/${CID}/campaignBudgets/2` }, campaignBudget: { amountMicros: '150500000' } },
        { campaign: { id: '333', name: 'Shared', status: 'ENABLED', advertisingChannelType: 'SEARCH', campaignBudget: `customers/${CID}/campaignBudgets/3` }, campaignBudget: { amountMicros: '80000000', explicitlyShared: true, referenceCount: '2' } },
      ] })
    }
    if (u.endsWith('campaignCriteria:mutate')) return answer(body.validateOnly ? {} : { results: [{ resourceName: `customers/${CID}/campaignCriteria/111~77` }] })
    return answer({ results: [{}] })
  }
  return answer({}, 404)
}
await import('../supabase/functions/google-manage/model.js')
const call = async (body, key = SERVICE) => {
  sent.length = 0
  const res = await handler(new Request('https://x.supabase.co/functions/v1/google-manage', { method: 'POST', headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), 'content-type': 'application/json' }, body: JSON.stringify(body) }))
  return { status: res.status, body: await res.json().catch(() => null), sent: sent.map((s) => ({ ...s })) }
}
const mutates = (r) => r.sent.filter((s) => s.url.includes(':mutate'))

{
  const none = await call({ action: 'overview', client_id: 'c1' }, '')
  check('NOBODY BUT THE CRM OR THE TEAM: with no key it says nothing and Google is never asked', [none.status, none.body.reason, none.sent.length], [401, 'no_key', 0])

  const o = await call({ action: 'overview', client_id: 'c1' })
  check('THE ACCOUNT AS IT STANDS: every campaign, on or paused, its budget in dollars, a shared budget marked, and its ad groups', [o.status, o.body.accounts, o.body.campaigns], [200, [CID], [
    { customer_id: CID, id: '111', name: 'Search, AC repair', kind: 'Search', status: 'on', budget: `customers/${CID}/campaignBudgets/1`, daily_budget: 50, shared_budget: false, ad_groups: [{ id: '9001', name: 'Repair', status: 'on' }, { id: '9002', name: 'Install', status: 'paused' }] },
    { customer_id: CID, id: '222', name: 'PMax', kind: 'Performance Max', status: 'paused', budget: `customers/${CID}/campaignBudgets/2`, daily_budget: 150.5, shared_budget: false, ad_groups: [] },
    { customer_id: CID, id: '333', name: 'Shared', kind: 'Search', status: 'on', budget: `customers/${CID}/campaignBudgets/3`, daily_budget: 80, shared_budget: true, ad_groups: [] },
  ]])
  check('it signs in the way the sync does: the newest version Google still answers, as the manager first and, when that is refused, as the account itself', [[...new Set(o.sent.map((s) => s.url.split('/')[0]))], [...new Set(o.sent.map((s) => s.login))].sort(), o.sent.filter((s) => s.login === CID).length >= 2, [...new Set(o.sent.map((s) => s.auth))], o.sent.every((s) => s.url.startsWith(`v24/customers/${CID}/`))], [['v24'], ['2701038317', CID].sort(), true, ['Bearer google-token'], true])
  const again = await call({ action: 'overview', client_id: 'c1' })
  check('and it remembers which way worked: after that, every request goes as the account itself', [...new Set(again.sent.map((s) => s.login))], [CID])

  const p = await call({ action: 'set_status', client_id: 'c1', level: 'campaign', object_id: '111', status: 'paused' })
  const g = await call({ action: 'set_status', client_id: 'c1', level: 'ad_group', object_id: '9002', status: 'ENABLED' })
  check('TURNING A CAMPAIGN OR AN AD GROUP OFF AND ON: one field changed, nothing else', [p.body, mutates(p).map((s) => [s.url, s.body]), mutates(g).map((s) => [s.url, s.body])], [{ ok: true, customer_id: CID, level: 'campaign', object_id: '111', status: 'PAUSED' }, [[`v24/customers/${CID}/campaigns:mutate`, { operations: [{ update: { resourceName: `customers/${CID}/campaigns/111`, status: 'PAUSED' }, updateMask: 'status' }] }]], [[`v24/customers/${CID}/adGroups:mutate`, { operations: [{ update: { resourceName: `customers/${CID}/adGroups/9002`, status: 'ENABLED' }, updateMask: 'status' }] }]]])

  const b = await call({ action: 'set_budget', client_id: 'c1', campaign_id: '111', daily_budget_cents: 3600 })
  check('A BUDGET is changed on the campaign\'s own budget, in Google\'s millionths, and what it was comes back', [b.body, mutates(b).map((s) => [s.url, s.body])], [{ ok: true, customer_id: CID, campaign_id: '111', budget: `customers/${CID}/campaignBudgets/1`, was_cents: 5000, daily_budget_cents: 3600 }, [[`v24/customers/${CID}/campaignBudgets:mutate`, { operations: [{ update: { resourceName: `customers/${CID}/campaignBudgets/1`, amountMicros: '36000000' }, updateMask: 'amount_micros' }] }]]])
  const shared = await call({ action: 'set_budget', client_id: 'c1', campaign_id: '333', daily_budget_cents: 3600 })
  const gone = await call({ action: 'set_budget', client_id: 'c1', campaign_id: '999', daily_budget_cents: 3600 })
  const tiny = await call({ action: 'set_budget', client_id: 'c1', campaign_id: '111', daily_budget_cents: 50 })
  check('a budget several campaigns share, a campaign that is not theirs, and a budget under a dollar are left alone', [[shared.status, shared.body.error, mutates(shared).length], [gone.status, mutates(gone).length], [tiny.status, tiny.sent.length]], [[400, 'That campaign draws on a budget shared with other campaigns. Change it in Google Ads.', 0], [400, 0], [400, 0]])

  const n = await call({ action: 'add_negative', client_id: 'c1', campaign_id: '111', text: '  HVAC  Jobs near me ' })
  check('A SEARCH TERM IS BLOCKED on one campaign, as a negative keyword, exact match unless asked, and Google\'s name for it comes back', [n.body, mutates(n).map((s) => [s.url, s.body])], [{ ok: true, customer_id: CID, campaign_id: '111', text: 'hvac jobs near me', match: 'EXACT', criterion: `customers/${CID}/campaignCriteria/111~77` }, [[`v24/customers/${CID}/campaignCriteria:mutate`, { operations: [{ create: { campaign: `customers/${CID}/campaigns/111`, negative: true, keyword: { text: 'hvac jobs near me', matchType: 'EXACT' } } }] }]]])
  const bad = await call({ action: 'add_negative', client_id: 'c1', campaign_id: '111', text: 'free ac (cheap!)' })
  const long = await call({ action: 'add_negative', client_id: 'c1', campaign_id: '111', text: 'one two three four five six seven eight nine ten eleven' })
  check('what Google would not take as a keyword is refused here, before it is sent', [[bad.status, bad.sent.length], [long.status, long.sent.length]], [[400, 0], [400, 0]])

  const r = await call({ action: 'remove_negative', client_id: 'c1', criterion: `customers/${CID}/campaignCriteria/111~77` })
  const notNeg = await call({ action: 'remove_negative', client_id: 'c1', criterion: `customers/${CID}/campaignCriteria/111~88` })
  const theirs = await call({ action: 'remove_negative', client_id: 'c1', criterion: `customers/${OTHER}/campaignCriteria/111~77` })
  const any = await call({ action: 'remove_negative', client_id: 'c1', criterion: `customers/${CID}/campaigns/111` })
  check('TAKING A NEGATIVE BACK OFF removes that one negative keyword and nothing else: not a keyword that is not a negative, not another account\'s, not a campaign', [[r.body.removed, mutates(r).map((s) => s.body)], [notNeg.status, mutates(notNeg).length], [theirs.status, theirs.sent.length], [any.status, any.sent.length]], [[true, [{ operations: [{ remove: `customers/${CID}/campaignCriteria/111~77` }] }]], [400, 0], [400, 0], [400, 0]])

  const dry = await call({ action: 'set_status', client_id: 'c1', level: 'campaign', object_id: '111', status: 'PAUSED', validate_only: true })
  const dryNeg = await call({ action: 'add_negative', client_id: 'c1', campaign_id: '111', text: 'hvac jobs', validate_only: true })
  check('A DRY RUN has Google check the change and make nothing', [dry.body.validated_only, mutates(dry)[0].body.validateOnly, dryNeg.body.criterion, mutates(dryNeg)[0].body.validateOnly], [true, true, '', true])

  const other = await call({ action: 'set_status', client_id: 'c1', customer_id: OTHER, level: 'campaign', object_id: '111', status: 'PAUSED' })
  check('THE ACCOUNT COMES FROM THE CRM: a call cannot name somebody else\'s Google Ads account', [other.status, other.body.error, mutates(other).length], [400, "That Google Ads account is not one of Northside Heating & Air's.", 0])

  refuseNext = 'Too low.'
  const no = await call({ action: 'set_budget', client_id: 'c1', campaign_id: '111', daily_budget_cents: 100 })
  check('Google\'s own no is passed on in its words', [no.status, no.body.error], [502, 'Request contains an invalid argument.: Too low. campaignBudgetError: MONEY_AMOUNT_TOO_SMALL'])
  const nope = await call({ action: 'delete_everything', client_id: 'c1' })
  check('anything else is not something this function does', [nope.status, mutates(nope).length], [400, 0])
}
globalThis.fetch = realFetch

{
  const src = read('supabase/functions/google-manage/index.ts')
  const c = src.replace(/^\s*\/\/.*$/gm, '')
  check('it can change a status, a budget and a negative keyword, and it cannot make or remove a campaign, an ad group, an ad or a keyword', [[...new Set([...c.matchAll(/mutate\(customerId, '([A-Za-z]+)'/g)].map((m) => m[1]))].sort(), [...c.matchAll(/\{ (create|remove|update): /g)].map((m) => m[1]).sort(), /adGroupCriteria|adGroupAds|campaigns:mutate.*create|customerNegativeCriteria/.test(c)], [['campaignBudgets', 'campaignCriteria'], ['create', 'remove', 'update', 'update'], false])
  check('the check on who is calling comes first, and the build is the source as it stands', [c.indexOf('const caller = await callerCheck(req)') < c.indexOf('await req.json()'), (await buildFunction('google-manage')) === read('supabase/functions/google-manage/model.js'), /^import 'https:\/\/cdn\.jsdelivr\.net\/gh\/mikecesaroni\/Marketing-Agency-Dashboard@[0-9a-f]{40}\/supabase\/functions\/google-manage\/model\.js'$/m.test(read('supabase/functions/google-manage/deploy.ts'))], [true, true, true])
}

console.log(failures === 0 ? '\nAll Google manage checks pass' : `\n${failures} FAILED`)
process.exit(failures === 0 ? 0 : 1)
