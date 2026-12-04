// Self-check for the lock on the functions that change a client's ad
// account: meta-publish, meta-manage and meta-funnel.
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
import { rolldown } from 'rolldown'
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
const env = (name) => ({ SUPABASE_URL: URL_, SUPABASE_SERVICE_ROLE_KEY: SERVICE, META_ACCESS_TOKEN: 'meta-token' })[name] || ''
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
    if (u.startsWith(`${URL_}/rest/v1/clients`)) return answer([{ id: 'c1', name: 'Northside Heating & Air', meta_ad_account_id: '123456', meta_page_id: '1', meta_pixel_id: null }])
    if (u.startsWith('https://graph.facebook.com/')) return answer({ data: [] })
    return answer({}, 404)
  }
  return { fetch, calls }
}
const ask = (key, body = { action: 'overview', client_id: 'c1' }, method = 'POST') => new Request('https://x.supabase.co/functions/v1/fn', { method, headers: key ? { authorization: `Bearer ${key}`, 'content-type': 'application/json' } : { 'content-type': 'application/json' }, ...(method === 'POST' ? { body: JSON.stringify(body) } : {}) })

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
  const src = code(read('supabase/functions/_shared/callerGuard.js'))
  check('the public key is never a way in, and nothing about the caller is kept or written', [/ANON|anon/.test(src), /\.(insert|update|upsert|delete)\(|method: 'POST'/.test(src)], [false, false])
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
globalThis.fetch = realFetch

// ------------------------------------------------------------ the source
for (const [fn, script] of [['meta-publish', 'publish-model'], ['meta-manage', 'manage-model'], ['meta-funnel', 'funnel-model']]) {
  const src = read(`supabase/functions/${fn}/index.ts`)
  const c = code(src)
  const at = (needle) => c.indexOf(needle)
  check(`${fn}: the check is the first thing done, before the Meta token, the body or any action is read`, [at('const caller = await callerCheck(req)') > at("if (req.method === 'OPTIONS') return json({}, 200)"), at('const caller = await callerCheck(req)') < at("Deno.env.get('META_ACCESS_TOKEN')"), at('const caller = await callerCheck(req)') < at('await req.json()'), at('if (!caller.ok) return json(') > 0, src.includes("import { createCallerGuard } from '../_shared/callerGuard.js'")], [true, true, true, true, true])
  const bundle = await rolldown({ input: new URL(`../supabase/functions/${fn}/index.ts`, import.meta.url).pathname, platform: 'neutral', logLevel: 'silent' })
  const { output } = await bundle.generate({ format: 'esm' })
  const built = read(`supabase/functions/${fn}/model.js`)
  check(`${fn}: model.js is the build of the source as it stands (npm run ${script}), with no imports of its own`, [output[0].code === built, /(^|[;\n])\s*import[\s{"'(]/.test(built), JSON.parse(read('package.json')).scripts[script].includes(`supabase/functions/${fn}/index.ts -o supabase/functions/${fn}/model.js`)], [true, false, true])
  const deploy = read(`supabase/functions/${fn}/deploy.ts`)
  check(`${fn}: what is deployed is only that build, from one pinned commit of this repo`, [new RegExp(`^import 'https://cdn\\.jsdelivr\\.net/gh/mikecesaroni/Marketing-Agency-Dashboard@[0-9a-f]{40}/supabase/functions/${fn}/model\\.js'$`, 'm').test(deploy), code(deploy).trim().split('\n').filter(Boolean).length], [true, 1])
}

console.log(failures === 0 ? '\nAll ad function lock checks pass' : `\n${failures} FAILED`)
process.exit(failures === 0 ? 0 : 1)
