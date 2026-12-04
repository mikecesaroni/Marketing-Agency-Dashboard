// Self-check for the lock on the functions that change a client's ad
// account or hand over what is private: meta-publish, meta-manage,
// meta-funnel, client-chat, meta-access-check, drive-assets, meta-ad-leads,
// drive-video-register and lead-forms.
// Run: node scripts/check-ad-function-lock.mjs
//
// 2026-12-04: "Right now anyone with its address and a client ID can publish
// ads into your clients' accounts." Checked that day and true: meta-publish
// answered with a client's campaigns to a call carrying no key at all, and
// meta-manage did the same for the site's public key. meta-funnel, with no
// key and no client, listed every Facebook Page the agency's token holds.
//
// The rule: THE CRM ITSELF, OR SOMEBODY ON THE TEAM WHO IS SIGNED IN. NOBODY
// ELSE, AND THE CHECK COMES BEFORE ANYTHING IS READ OR DONE.
import { readFileSync } from 'node:fs'
import { register } from 'node:module'
import { buildFunction, builtName } from './build-function-model.mjs'
import { createCallerGuard } from '../supabase/functions/_shared/callerGuard.js'

let failures = 0
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failures += 1
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`)
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`)
}
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
const code = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

const URL_ = 'https://x.supabase.co'
const SERVICE = 'service-key-0123456789abcdef'
const PUBLIC = 'the-public-key-anyone-can-read'
const MEMBER = 'a-team-members-session'
const OUTSIDER = 'a-signed-up-strangers-session'
const MEMBER_ID = '11111111-2222-4333-8444-555555555555'
const OUTSIDER_ID = '99999999-2222-4333-8444-555555555555'
const JOBS_KEY = 'the-scheduled-jobs-own-key-0123456789abcdef'
const env = (name) => ({ SUPABASE_URL: URL_, SUPABASE_SERVICE_ROLE_KEY: SERVICE, META_ACCESS_TOKEN: 'meta-token' })[name] || ''
// What the lock says when it refuses. A function's own answer may carry a
// "reason" of its own, so being refused by the lock means one of these.
const LOCK_SAYS = new Set(['no_key', 'not_a_session', 'not_on_the_team', 'wrong_job_key', 'check_failed', 'not_set_up'])
const refused = (body) => LOCK_SAYS.has(body?.reason)
const answer = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })

// Supabase's auth and tables, and Meta, stood in for. What was asked is kept.
function world({ authDown = false, throws = false } = {}) {
  const calls = []
  const fetch = async (url, init = {}) => {
    const u = String(url)
    const headers = init.headers || {}
    calls.push({ url: u, apikey: headers.apikey || '', auth: headers.Authorization || '' })
    if (throws) throw new Error('network is down')
    if (u.startsWith(`${URL_}/auth/v1/user`)) {
      if (authDown) return answer({ message: 'upstream' }, 502)
      const token = String(headers.Authorization || '').replace('Bearer ', '')
      if (token === MEMBER) return answer({ id: MEMBER_ID, email: 'someone@example.com' })
      if (token === OUTSIDER) return answer({ id: OUTSIDER_ID, email: 'stranger@example.com' })
      return answer({ code: 403, error_code: 'bad_jwt', msg: 'invalid claim: missing sub claim' }, 403)
    }
    if (u.startsWith(`${URL_}/rest/v1/profiles`)) return answer(u.includes(MEMBER_ID) ? [{ user_id: MEMBER_ID }] : [])
    if (u.startsWith(`${URL_}/rest/v1/rpc/cron_key`)) return headers.Authorization === `Bearer ${SERVICE}` ? answer(JOBS_KEY) : answer({ message: 'permission denied' }, 401)
    if (u.startsWith(`${URL_}/rest/v1/clients`)) return answer([{ id: 'c1', name: 'Northside Heating & Air', meta_ad_account_id: '123456', meta_page_id: '1', meta_pixel_id: null }])
    if (u.startsWith('https://graph.facebook.com/')) return answer({ data: [] })
    return answer({}, 404)
  }
  return { fetch, calls }
}
const ask = (key, body = { action: 'overview', client_id: 'c1' }, method = 'POST', extra = {}) => new Request('https://x.supabase.co/functions/v1/fn', { method, headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), 'content-type': 'application/json', ...extra }, ...(method === 'POST' ? { body: JSON.stringify(body) } : {}) })

// ------------------------------------------------------------- the check
{
  const w = world()
  const guard = createCallerGuard({ env, fetch: w.fetch })
  check('NO KEY, NO ENTRY: a call with nothing is turned away, and nobody is asked anything', [await guard(ask('')), w.calls.length], [{ ok: false, status: 401, reason: 'no_key', error: 'Sign in to the CRM first. This can only be done by somebody on the team who is signed in.' }, 0])
  check('THE CRM ITSELF: the service key is let in without a question', [await guard(ask(SERVICE)), w.calls.length], [{ ok: true, who: 'the CRM' }, 0])

  const pub = world()
  const out = await createCallerGuard({ env, fetch: pub.fetch })(ask(PUBLIC))
  check('THE SITE\'S PUBLIC KEY IS NOT A PERSON: auth is asked whose it is, says nobody\'s, and the team list is never read', [out, pub.calls.map((c) => c.url)], [{ ok: false, status: 401, reason: 'not_a_session', auth_status: 403, error: 'Sign in to the CRM first. This can only be done by somebody on the team who is signed in.' }, [`${URL_}/auth/v1/user`]])
  const near = world()
  const almost = await createCallerGuard({ env, fetch: near.fetch })(ask(`${SERVICE.slice(0, -1)}X`))
  check('a key one character off the service key is nobody', [almost.ok, almost.reason], [false, 'not_a_session'])

  const m = world()
  const member = await createCallerGuard({ env, fetch: m.fetch })(ask(MEMBER))
  check('SOMEBODY ON THE TEAM, SIGNED IN: auth says who, and they are on the team list', [member, m.calls], [{ ok: true, who: MEMBER_ID }, [{ url: `${URL_}/auth/v1/user`, apikey: SERVICE, auth: `Bearer ${MEMBER}` }, { url: `${URL_}/rest/v1/profiles?select=user_id&user_id=eq.${MEMBER_ID}&limit=1`, apikey: SERVICE, auth: `Bearer ${SERVICE}` }]])
  const s = world()
  check('signed in but not on the team (an account nobody added) gets nothing', await createCallerGuard({ env, fetch: s.fetch })(ask(OUTSIDER)), { ok: false, status: 403, reason: 'not_on_the_team', error: 'Only somebody on the team can do this.' })

  const down = await createCallerGuard({ env, fetch: world({ authDown: true }).fetch })(ask(MEMBER))
  const dead = await createCallerGuard({ env, fetch: world({ throws: true }).fetch })(ask(MEMBER))
  const unset = await createCallerGuard({ env: () => '', fetch: world().fetch })(ask(MEMBER))
  check('IT FAILS SHUT: when the check cannot be made, the call is refused, and said to be worth trying again', [[down.ok, down.status, down.reason], [dead.ok, dead.status, dead.reason], [unset.ok, unset.status, unset.reason], down.error], [[false, 503, 'check_failed'], [false, 503, 'check_failed'], [false, 503, 'not_set_up'], 'Could not check who is signed in just now. Try again in a moment.'])
  // A scheduled job sends the public key, as it always did, and the jobs' own key beside it.
  const job = (key) => ask(PUBLIC, {}, 'POST', key ? { 'x-cron-key': key } : {})
  const c1 = world()
  const forJobs = createCallerGuard({ env, fetch: c1.fetch, cron: true })
  check('A SCHEDULED JOB, with the jobs\' own key, is let in where a function says a schedule calls it', [await forJobs(job(JOBS_KEY)), c1.calls.map((c) => [c.url, c.apikey === SERVICE])], [{ ok: true, who: 'a scheduled job' }, [[`${URL_}/rest/v1/rpc/cron_key`, true]]])
  await forJobs(job(JOBS_KEY))
  check('the database is asked for the key once, not on every run', c1.calls.length, 1)
  check('a wrong key, or the public key alone as the jobs used to send, is refused there too', [(await forJobs(job('not-the-key'))).reason, (await forJobs(job(''))).reason, (await forJobs(ask('', {}, 'POST', { 'x-cron-key': 'not-the-key' }))).reason], ['wrong_job_key', 'not_a_session', 'wrong_job_key'])
  const c2 = world()
  const notForJobs = await createCallerGuard({ env, fetch: c2.fetch })(job(JOBS_KEY))
  check('and it opens nothing on a function no schedule calls: the key is not even looked up', [notForJobs.ok, notForJobs.reason, c2.calls.some((c) => c.url.includes('cron_key'))], [false, 'not_a_session', false])
  const noDb = await createCallerGuard({ env, fetch: world({ throws: true }).fetch, cron: true })(job(JOBS_KEY))
  check('if the key cannot be read, the job is refused this time and runs again', [noDb.ok, noDb.status, noDb.reason], [false, 503, 'check_failed'])
  const src = code(read('supabase/functions/_shared/callerGuard.js'))
  check('the public key is never a way in, and nothing about the caller is kept or written', [/ANON|anon/.test(src), /\.(insert|update|upsert|delete)\(/.test(src), [...src.matchAll(/method: 'POST'/g)].length], [false, false, 1])
}

// ------------------------------------- the two functions, as they are deployed
// What runs is model.js, so that is what is called here: the real function,
// with Supabase and Meta stood in for.
const served = []
const reached = { calls: [] }
globalThis.Deno = { env: { get: (name) => env(name) || undefined }, serve: (handler) => served.push(handler) }
const realFetch = globalThis.fetch
globalThis.fetch = async (url, init) => {
  const w = world()
  const res = await w.fetch(url, init)
  reached.calls.push(...w.calls)
  return res
}
await import('../supabase/functions/meta-publish/model.js')
await import('../supabase/functions/meta-manage/model.js')
await import('../supabase/functions/meta-funnel/model.js')
const FUNCTIONS = [
  { name: 'meta-publish', handler: served[0], body: { action: 'list_campaigns', client_id: 'c1' } },
  { name: 'meta-manage', handler: served[1], body: { action: 'overview', client_id: 'c1' } },
  { name: 'meta-funnel', handler: served[2], body: { action: 'list_audiences', client_id: 'c1' } },
]
check('all three functions are there to call', served.length, 3)
for (const f of FUNCTIONS) {
  const call = async (key, body = f.body, method = 'POST') => {
    reached.calls = []
    const res = await f.handler(ask(key, body, method))
    return { status: res.status, body: await res.json().catch(() => null), cors: res.headers.get('access-control-allow-origin'), meta: reached.calls.filter((c) => c.url.startsWith('https://graph.facebook.com/')).length, clients: reached.calls.filter((c) => c.url.includes('/rest/v1/clients')).length }
  }
  const none = await call('')
  const pub = await call(PUBLIC)
  const stranger = await call(OUTSIDER)
  check(`${f.name}: NOBODY ELSE GETS IN. No key, the public key and a stranger's login are each refused, and nothing reaches Meta or the client list`, [[none.status, none.body.reason, none.meta, none.clients], [pub.status, pub.body.reason, pub.meta, pub.clients], [stranger.status, stranger.body.reason, stranger.meta, stranger.clients]], [[401, 'no_key', 0, 0], [401, 'not_a_session', 0, 0], [403, 'not_on_the_team', 0, 0]])
  check(`${f.name}: the refusal says what to do, and the browser can read it`, [none.body.error, none.cors], ['Sign in to the CRM first. This can only be done by somebody on the team who is signed in.', '*'])
  const crm = await call(SERVICE)
  const person = await call(MEMBER)
  check(`${f.name}: THE CRM AND THE TEAM STILL WORK. The Bot door's key and a signed-in team member are let through to Meta`, [[crm.status, crm.meta > 0, crm.clients], [person.status, person.meta > 0, person.clients]], [[200, true, 1], [200, true, 1]])
  const pre = await call('', undefined, 'OPTIONS')
  check(`${f.name}: the browser's own preflight is still answered`, [pre.status, pre.meta], [200, 0])
  const write = { 'meta-manage': { action: 'update', client_id: 'c1', level: 'ad', object_id: '1', status: 'ACTIVE' }, 'meta-publish': { action: 'pause_ad', client_id: 'c1', ad_id: '1' }, 'meta-funnel': { action: 'create_funnel', client_id: 'c1', adsets: [{ name: 'x' }], locations: [{ type: 'city', key: '1' }] } }[f.name]
  const tried = await call(PUBLIC, write)
  check(`${f.name}: a change asked for with the public key never happens`, [tried.status, tried.meta], [401, 0])
  if (f.name === 'meta-funnel') {
    // The one call that needs no client: what the agency's own token can see.
    const peek = await call('', { action: 'connection_check' })
    const peekPublic = await call(PUBLIC, { action: 'connection_check' })
    const own = await call(SERVICE, { action: 'connection_check' })
    check('meta-funnel: WHAT THE TOKEN HOLDS IS NOT FOR OUTSIDERS. With no key or the public key it says nothing; the CRM still gets its answer', [[peek.status, peek.meta], [peekPublic.status, peekPublic.meta], [own.status, own.meta > 0, Object.keys(own.body).sort()]], [[401, 0], [401, 0], [200, true, ['declined', 'granted', 'missing_recommended', 'pages_in_token', 'verdict']]])
  }
}

// ------------------------------------------------ the rest, the same rule
// The whole audit of 2026-12-04 found these open too. The worst was the
// chat on a client's page: it hands Claude tools that change an ad account
// and calls them with the CRM's own key, so anyone with the public key and a
// client's id could go round the lock above. Checked live that day with the
// public key: meta-access-check answered with every client's ad account and
// Page, drive-assets with a client's files, lead-forms with their forms.
//
// A function may import an npm package (the chat imports Anthropic's). Node
// cannot fetch `npm:` addresses, so they are stood in for: nothing here gets
// as far as using one. And a build that loads another file of this repo
// from its pinned commit (team-digest's brief logic) gets this checkout's
// copy of that file.
const REPO = new URL('../', import.meta.url).href
register(`data:text/javascript,${encodeURIComponent(`
  const PINNED = /^https:\\/\\/cdn\\.jsdelivr\\.net\\/gh\\/mikecesaroni\\/Marketing-Agency-Dashboard@[0-9a-f]{40}\\/(.+)$/
  export async function resolve(specifier, context, next) {
    const pinned = specifier.match(PINNED)
    if (pinned) return { url: ${JSON.stringify('REPO_HERE')} + pinned[1], shortCircuit: true }
    return specifier.startsWith('npm:') ? { url: 'npmstub:' + specifier, shortCircuit: true } : next(specifier, context)
  }
  export async function load(url, context, next) {
    return url.startsWith('npmstub:') ? { format: 'module', shortCircuit: true, source: 'export default class Stub {}; export const createClient = () => ({}); export const z = {}; export const zodOutputFormat = () => ({})' } : next(url, context)
  }
`).replace(encodeURIComponent('REPO_HERE'), encodeURIComponent(REPO))}`)
const ALSO_LOCKED = [
  { name: 'client-chat', body: { client_id: 'c1', message: 'pause every ad' }, harm: 'Claude is never asked, so no tool can change an ad account' },
  { name: 'meta-access-check', body: {}, harm: 'the list of every client is not given' },
  { name: 'drive-assets', body: { action: 'list', client_id: 'c1' }, harm: 'no Drive folder is listed' },
  { name: 'meta-ad-leads', body: { client_id: 'c1', ad_id: '1' }, harm: 'no lead is read' },
  { name: 'drive-video-register', body: { client_id: 'c1', file_id: 'f1', file_name: 'a.mp4' }, harm: 'nothing is uploaded' },
  { name: 'lead-forms', body: { action: 'list', client_id: 'c1' }, harm: 'no form is read, made or archived' },
  // New on 2026-12-04, and locked from its first day: it changes clients' Google Ads accounts.
  { name: 'google-manage', body: { action: 'overview', client_id: 'c1' }, harm: 'Google Ads is never asked' },
]
for (const f of ALSO_LOCKED) {
  await import(`../supabase/functions/${f.name}/model.js`)
  const handler = served.at(-1)
  const call = async (key, method = 'POST') => {
    reached.calls = []
    const res = await handler(ask(key, f.body, method))
    // What the function itself went on to do: anything beyond asking who is calling.
    const went = reached.calls.filter((c) => !c.url.startsWith(`${URL_}/auth/v1/user`) && !c.url.startsWith(`${URL_}/rest/v1/profiles`)).length
    return { status: res.status, body: await res.json().catch(() => null), cors: res.headers.get('access-control-allow-origin'), went }
  }
  const none = await call('')
  const pub = await call(PUBLIC)
  const stranger = await call(OUTSIDER)
  check(`${f.name}: NOBODY ELSE GETS IN. No key, the public key and a stranger's login are refused, and ${f.harm}`, [[none.status, none.body.reason, none.went], [pub.status, pub.body.reason, pub.went], [stranger.status, stranger.body.reason, stranger.went], none.cors], [[401, 'no_key', 0], [401, 'not_a_session', 0], [403, 'not_on_the_team', 0], '*'])
  const crm = await call(SERVICE)
  const person = await call(MEMBER)
  check(`${f.name}: the CRM's own key and a signed-in team member are let through to the function`, [refused(crm.body), refused(person.body), crm.went > 0 || crm.status === 500, person.went > 0 || person.status === 500], [false, false, true, true])
  check(`${f.name}: the browser's own preflight is still answered`, (await call('', 'OPTIONS')).status, 200)
}

// ------------------------------------------- the two a schedule also calls
// weekly-report emailed every client for anyone who asked (and again with
// resend), and gave out each client's private dashboard link. team-digest
// posted to the team's channel and emailed the team for anyone. A schedule
// calls both, so they let in the jobs' own key as well.
const ON_A_SCHEDULE = [
  { name: 'weekly-report', body: { action: 'preview', client_id: 'c1' }, cronBody: {}, harm: 'no client is read or emailed' },
  { name: 'team-digest', body: { action: 'status' }, cronBody: { action: 'alerts' }, harm: 'nothing is posted or sent' },
  { name: 'monthly-report', body: { dry_run: true }, cronBody: {}, harm: 'no client is read or emailed' },
]
const handlers = new Map()
for (const f of ON_A_SCHEDULE) {
  await import(`../supabase/functions/${f.name}/${builtName(f.name)}`)
  const handler = served.at(-1)
  handlers.set(f.name, handler)
  const call = async (key, body = f.body, extra = {}) => {
    reached.calls = []
    const res = await handler(ask(key, body, 'POST', extra))
    const went = reached.calls.filter((c) => !c.url.startsWith(`${URL_}/auth/v1/user`) && !c.url.startsWith(`${URL_}/rest/v1/profiles`) && !c.url.includes('/rpc/cron_key')).length
    return { status: res.status, body: await res.json().catch(() => null), went }
  }
  const none = await call('')
  const pub = await call(PUBLIC)
  const bare = await call(PUBLIC, f.cronBody)
  const wrong = await call(PUBLIC, f.cronBody, { 'x-cron-key': 'a-guess' })
  check(`${f.name}: NOBODY ELSE GETS IN. No key, the public key, the bare call a job used to make and a guessed job key are refused, and ${f.harm}`, [[none.status, none.body.reason, none.went], [pub.status, pub.body.reason, pub.went], [bare.status, bare.body.reason, bare.went], [wrong.status, wrong.body.reason, wrong.went]], [[401, 'no_key', 0], [401, 'not_a_session', 0], [401, 'not_a_session', 0], [401, 'wrong_job_key', 0]])
  const job = await call(PUBLIC, f.body, { 'x-cron-key': JOBS_KEY })
  const crm = await call(SERVICE)
  const person = await call(MEMBER)
  check(`${f.name}: THE SCHEDULE, THE CRM AND THE TEAM STILL WORK: the jobs' key, the service key and a signed-in team member get through`, [refused(job.body), refused(crm.body), refused(person.body), job.went > 0 || job.status === 500], [false, false, false, true])
}
{
  // The one thing a stranger's browser may ask team-digest for: a client's
  // own onboarding page saying their form is in. It is checked against that
  // client's link by the function itself, not by this lock.
  reached.calls = []
  const res = await handlers.get('team-digest')(ask(PUBLIC, { action: 'form_submitted', token: 'not-a-real-link' }))
  const body = await res.json().catch(() => null)
  check('team-digest: a client\'s own onboarding page can still say its form is in, with only the public key', [refused(body), res.status !== 401], [false, true])
}
globalThis.fetch = realFetch

// ------------------------------------------------------------ the source
const ALL = [['meta-publish', 'publish-model'], ['meta-manage', 'manage-model'], ['meta-funnel', 'funnel-model'], ...[...ALSO_LOCKED, ...ON_A_SCHEDULE].map((f) => [f.name, 'function-model'])]
for (const [fn, script] of ALL) {
  const src = read(`supabase/functions/${fn}/index.ts`)
  const c = code(src)
  const at = (needle) => c.indexOf(needle)
  const guard = at('const caller = await callerCheck(req)')
  // The first thing the function does with the request, or with a secret.
  // team-digest has to read which action is asked for first (one of them is a
  // client's own page), so there the check comes before anything is done with it.
  const firsts = (fn === 'team-digest' ? ['await slackUrl()', "if (action === 'status')", "supabase.from("] : ['await req.json()', "get('META_ACCESS_TOKEN')", "env('META_ACCESS_TOKEN')", "get('ANTHROPIC_API_KEY')", "get('SUPABASE_SERVICE_ROLE_KEY')", "env('SUPABASE_SERVICE_ROLE_KEY')"]).map((needle) => c.indexOf(needle, at("if (req.method === 'OPTIONS') return json({}, 200)"))).filter((n) => n > 0)
  check(`${fn}: the check is the first thing done, before a secret, the body or any action is read`, [guard > at("if (req.method === 'OPTIONS') return json({}, 200)"), firsts.length > 0 && firsts.every((n) => guard < n), at('if (!caller.ok) return json(') > guard, src.includes("import { createCallerGuard } from '../_shared/callerGuard.js'")], [true, true, true, true])
  const built = read(`supabase/functions/${fn}/${builtName(fn)}`)
  check(`${fn}: ${builtName(fn)} is the build of the source as it stands (npm run ${script}), and imports nothing by a path in this repo`, [(await buildFunction(fn)) === built, /from ["']\.{1,2}\//.test(built)], [true, false])
  const deploy = read(`supabase/functions/${fn}/deploy.ts`)
  check(`${fn}: what is deployed is only that build, from one pinned commit of this repo`, [new RegExp(`^import 'https://cdn\\.jsdelivr\\.net/gh/mikecesaroni/Marketing-Agency-Dashboard@[0-9a-f]{40}/supabase/functions/${fn}/${builtName(fn).replace('.', '\\.')}'$`, 'm').test(deploy), code(deploy).trim().split('\n').filter(Boolean).length], [true, 1])
}
check('the three first builds are still what their own npm scripts make', (await Promise.all(['publish-model', 'manage-model', 'funnel-model'].map(async (name) => JSON.parse(read('package.json')).scripts[name].includes('-f esm -p neutral')))).every(Boolean), true)

{
  const sql = read('supabase/cron-key.sql')
  const c = sql.replace(/^\s*--.*$/gm, '')
  check('THE JOBS\' KEY is made at random, kept in the vault, and only the service role (and the jobs) can read it', [/vault\.create_secret\(encode\(extensions\.gen_random_bytes\(32\), 'hex'\), 'cron_key'/.test(c), /revoke all on function public\.cron_key\(\) from public, anon, authenticated/.test(c), /grant execute on function public\.cron_key\(\) to service_role/.test(c), /to (anon|authenticated)/.test(c)], [true, true, true, false])
  check('it is read from the vault each time a job runs, never written into the job, and a job is only changed once', [c.includes("jsonb_build_object(''x-cron-key'', public.cron_key())"), c.includes("command not like '%x-cron-key%'"), /\bdrop\b/i.test(sql)], [true, true, false])
}

console.log(failures === 0 ? '\nAll ad function lock checks pass' : `\n${failures} FAILED`)
process.exit(failures === 0 ? 0 : 1)
