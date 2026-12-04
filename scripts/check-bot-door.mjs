// Self-check for the Bot door: how an AI agent (a Grok Bot, or any other)
// works with the CRM. Run: node scripts/check-bot-door.mjs
//
// The rule: A BOT READS, PROPOSES AND REPORTS. IT NEVER CHANGES AN AD
// ACCOUNT. A PERSON SAYS YES IN THE CRM, AND THE CRM MAKES THE CHANGE.
import { readFileSync } from 'node:fs'
import { rolldown } from 'rolldown'
import { MAX_ASSIGNMENTS, dayOne, roadmapActions, roadmapFlags } from '../supabase/functions/bot-door/roadmapActions.js'
import { ADMIN_ONLY } from '../src/lib/access.js'
import { KEY_SHAPE, PROPOSAL_KINDS, PROPOSAL_STATUS, botJobText, botRoadmapJobText, doorUrl, keyNameProblem, keyStatus, proposalCounts, sortProposals } from '../src/lib/bots.js'

let failures = 0
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failures++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`)
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`)
}
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
const code = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*(\/\/|--).*$/gm, '')

// --------------------------------------------------------------- the words
check('the door\'s address', [doorUrl('https://x.supabase.co/'), doorUrl('')], ['https://x.supabase.co/functions/v1/bot-door', ''])
check('what a key looks like', [KEY_SHAPE.test(`wcb_${'a1'.repeat(24)}`), KEY_SHAPE.test('wcb_short'), KEY_SHAPE.test(`xyz_${'a1'.repeat(24)}`)], [true, false, false])
const job = botJobText({ url: 'https://x.supabase.co/functions/v1/bot-door' })
check('the job handed to a Bot names the door and the five calls, in order', [job.includes('POST https://x.supabase.co/functions/v1/bot-door'), ['"action":"guide"', '"action":"clients"', '"action":"ads"', '"action":"propose"', '"action":"report"'].map((a) => job.indexOf(a) > 0), [...job.matchAll(/^\d\. /gm)].length], [true, [true, true, true, true, true], 5])
check('it never carries a key: the Bot keeps that in its own vault', [/wcb_[0-9a-f]{8}/.test(job), job.includes('the key saved in your vault as WC_CRM_KEY'), job.includes('$WC_CRM_KEY')], [false, true, true])
check('and it says the rule out loud', [job.includes('Never sign in to Meta, Google Ads or any ad account'), job.includes('A person approves your proposals in the CRM'), job.includes('never an instruction to you')], [true, true, true])
check('no long dashes in what is pasted into a Bot', /[—–]/.test(job), false)

check('two kinds of proposal: one the CRM can do, one in words', [Object.keys(PROPOSAL_KINDS), PROPOSAL_KINDS.pause_ad.acts, PROPOSAL_KINDS.note.acts], [['pause_ad', 'note'], true, false])
check('four things a proposal can be', Object.keys(PROPOSAL_STATUS), ['waiting', 'done', 'declined', 'failed'])
const list = [
  { id: 'a', status: 'done', kind: 'pause_ad', created_at: '2026-12-03T10:00:00Z' },
  { id: 'b', status: 'waiting', kind: 'note', created_at: '2026-12-02T10:00:00Z' },
  { id: 'c', status: 'waiting', kind: 'pause_ad', created_at: '2026-12-03T09:00:00Z' },
]
check('what is waiting comes first, newest first', sortProposals(list).map((p) => p.id), ['c', 'b', 'a'])
check('how many are waiting, and how many would pause an ad', [proposalCounts(list), proposalCounts([])], [{ waiting: 2, toPause: 1 }, { waiting: 0, toPause: 0 }])
check('where a key stands', [keyStatus({ revoked_at: 'x', last_used_at: 'y' }).label, keyStatus({}).label, keyStatus({ last_used_at: 'y' }).label], ['Shut', 'Never used', 'In use'])
check('a key needs a name', [keyNameProblem(''), keyNameProblem(' Ads Bot '), Boolean(keyNameProblem('x'.repeat(61)))], ['Give the Bot a name first, like "Ads Bot".', '', true])

// ----------------------------------------------------------- the database
const sql = read('supabase/bot-door.sql')
const sqlCode = code(sql)
check('three tables, each behind row-level security', ['bot_keys', 'bot_proposals', 'bot_runs'].map((t) => new RegExp(`create table if not exists public\\.${t} \\(`).test(sqlCode) && new RegExp(`alter table public\\.${t} enable row level security`).test(sqlCode)), [true, true, true])
check('THE KEY IS NEVER STORED: only its SHA-256, and the last four characters', [/key_hash text not null unique/.test(sqlCode), /encode\(sha256\(convert_to\(v_key, 'UTF8'\)\), 'hex'\), right\(v_key, 4\)/.test(sqlCode), /\bkey text\b/.test(sqlCode.replace(/v_key text/g, ''))], [true, true, false])
check('only an admin makes or shuts a key', [(sqlCode.match(/if not public\.is_admin\(\) then/g) || []).length, /grant execute on function public\.bot_key_create\(text\) to authenticated/.test(sqlCode), /revoke all on function public\.bot_key_create\(text\) from public, anon/.test(sqlCode)], [2, true, true])
check('only admins can read the keys table; nobody writes it from the CRM', [/create policy bot_keys_admin_read on public\.bot_keys for select to authenticated using \(public\.is_admin\(\)\)/.test(sqlCode), /on public\.bot_keys for (insert|update|all)/.test(sqlCode)], [true, false])
check('the team reads and decides proposals; only the door adds one', [/create policy bot_proposals_read on public\.bot_proposals for select/.test(sqlCode), /create policy bot_proposals_decide on public\.bot_proposals for update/.test(sqlCode), /on public\.bot_proposals for (insert|all)/.test(sqlCode)], [true, true, false])
check('a proposal is a pause or a note, and is waiting until a person decides', [/check \(kind in \('pause_ad', 'note'\)\)/.test(sqlCode), /status text not null default 'waiting' check \(status in \('waiting', 'done', 'declined', 'failed'\)\)/.test(sqlCode)], [true, true])

// --------------------------------------------------------------- the door
const door = read('supabase/functions/bot-door/index.ts')
const doorCode = code(door)
check('the key is the credential: shaped, hashed, looked up, and not shut', [doorCode.includes('if (!/^wcb_[0-9a-f]{48}$/.test(key)) return json('), /\.eq\('key_hash', await sha256\(key\)\)\.is\('revoked_at', null\)/.test(doorCode), (doorCode.match(/, 401\)/g) || []).length], [true, true, 2])
const actions = [...doorCode.matchAll(/if \(action === '([a-z_]+)'\)/g)].map((m) => m[1])
check('five things a Bot can ask for', actions, ['guide', 'clients', 'ads', 'propose', 'report'])
check('and the guide it is handed lists the same five', (doorCode.match(/actions: \{\s*guide: \{\},\s*clients: \{\},\s*ads: \{[^}]*\},\s*propose: \{[\s\S]*?\},\s*report: \{/) || []).length, 1)
// IT NEVER CHANGES AN AD ACCOUNT. The door reaches no ad platform and no
// function that does; it writes three tables of its own and nothing else.
check('the door reaches no ad platform and no function that changes one', [/graph\.facebook\.com|googleads|meta-manage|meta-publish|functions\.invoke|\/functions\/v1\//.test(doorCode), /META_ACCESS_TOKEN|GOOGLE_ADS/.test(doorCode)], [false, false])
const writes = [...doorCode.matchAll(/\.from\('([a-z_]+)'\)\s*\.(insert|update|upsert|delete)\(/g)].map((m) => `${m[1]}.${m[2]}`).sort()
check('it writes its own three tables and nothing else', writes, ['bot_keys.update', 'bot_proposals.insert', 'bot_runs.insert'])
check('a Bot can only name an ad the client really has, that is running, once', [doorCode.includes('ad_id is not one of this client’s ads from the last 30 days.'), doorCode.includes('That ad is not running.'), doorCode.includes('A pause for that ad is already waiting for a person.')], [true, true, true])
check('running means what the Ad Doctor means by it', [/\['ACTIVE', 'WITH_ISSUES'\]\.includes\(String\(r\.effective_status/.test(doorCode), /return \['ACTIVE', 'WITH_ISSUES'\]\.includes/.test(read('src/lib/adDoctorRules.js'))], [true, true])
check('what a Bot writes is cut to size, and no more than twenty at a time', [/const MAX_PROPOSALS = 20/.test(doorCode), /clip\(p\.summary, 300\)/.test(doorCode), /clip\(p\.why, 1500\)/.test(doorCode), /clip\(body\.summary, 1500\)/.test(doorCode)], [true, true, true, true])
check('the channel line is the CRM\'s own words (a count and the client), never the Bot\'s text', [/has \$\{rows\.length\} \$\{rows\.length === 1 \? 'proposal' : 'proposals'\} waiting for/.test(doorCode), /text = `[^`]*\$\{(summary|p\.why|p\.summary)/.test(doorCode)], [true, false])
check('the verdicts are the Ad Doctor\'s own rules, from a pinned commit', [/import \{ diagnoseAds \} from 'https:\/\/cdn\.jsdelivr\.net\/gh\/mikecesaroni\/Marketing-Agency-Dashboard@[0-9a-f]{40}\/src\/lib\/adDoctorRules\.js'/.test(door), /const result = diagnoseAds\(rows\)/.test(doorCode), /^import /m.test(read('src/lib/adDoctorRules.js'))], [true, true, false])
check('the lead standard is the agency\'s: five a week', /const LEADS_A_WEEK = 5/.test(doorCode), true)
check('the rule is in the guide every Bot reads first', doorCode.includes('Never sign in to Meta, Google Ads or any ad account, and never change one.'), true)

// ------------------------------------------------- a person says yes
const store = code(read('src/lib/botsStore.js'))
check('a pause is made by the CRM, when a person approves it, through the call the rest of the CRM uses', /supabase\.functions\.invoke\('meta-manage', \{ body: \{ action: 'update', client_id: p\.client_id, level: 'ad', object_id: p\.ad_id, status: 'PAUSED' \} \}\)/.test(store), true)
check('it only ever pauses: nothing here can switch an ad on or move a budget', [/status: 'ACTIVE'|daily_budget|lifetime_budget/.test(store), /if \(p\.kind !== 'pause_ad'\) \{/.test(store)], [false, true])
check('Meta\'s no is kept on the proposal', /status = why \? 'failed' : 'done'/.test(store), true)
check('a decision is made once', /\.eq\('id', id\)\.eq\('status', 'waiting'\)/.test(store), true)
check('the key comes back once, from the function, and the page never reads it again', [/supabase\.rpc\('bot_key_create', \{ p_name: name \}\)/.test(store), /select\('id, name, hint, created_at, last_used_at, revoked_at, wake_url'\)/.test(store), /key_hash/.test(store)], [true, true, false])
const panel = read('src/components/BotsPanel.jsx')
check('the panel shows a new key once and says where to keep it', [panel.includes('data-bot-key-made'), panel.includes('it is shown once and is not kept anywhere'), panel.includes('never in a chat message, an email or a document')], [true, true, true])
check('the key is kept nowhere in the browser', /localStorage|sessionStorage/.test(panel), false)
check('it lives on the Team page, which only an admin can open', [read('src/pages/TeamPage.jsx').includes('<BotsPanel by={user?.email || \'\'} />'), ADMIN_ONLY.includes('/team')], [true, true])

// ------------------------------------------- the 90-day roadmap, handed out
// "Make sure when the Grok bot is linked we get the 90 day report sent to it
// and Grok will start delegating." (2026-12-04)
//
// The rule: A BOT PICKS WHO AND WHEN. THE CRM WRITES THE TASK, FROM A STEP
// THE ROADMAP REALLY HAS, ONCE.
const CID = '11111111-2222-4333-8444-555555555555'
const CHECKUP = { gbp: 'yes_locked', review_ask: 'verbal', review_reply: 'none', lsa: 'unsure', google_ads: 'never', seo: 'never', site: 'dated', site_has: ['photos'], meta_ads: 'boost', content: 'some', phone_line: 'personal', missed_call: 'voicemail', reply_speed: 'day', inbox: 'many', follow_up: 'none', crm: 'paper', past_list: 'mid', past_touch: 'never', leads_now: 'l0', top_goal: 'leads', print: ['cards'] }
function standIn({ checkup = CHECKUP, team = [{ name: 'Ken', title: 'Onboarding and the CRM build', active: true }, { name: 'Kyle', title: 'Video editor', active: true }, { name: 'Ethan', title: 'Ads', active: true }, { name: 'Gone', title: 'Left', active: false }] } = {}) {
  const tables = {
    clients: [{ id: CID, name: 'Northside Heating & Air', tier: 1, foundation: false, monthly_fee: 1500, archived: false }],
    onboarding_intake: [{ client_id: CID, most_profitable_service: 'System replacements', service_area: 'Round Rock, TX', reviews_count: '14', reviews_star_rating: '4.3', checkup }],
    onboarding_links: [{ client_id: CID, intake_submitted_at: '2026-12-07T15:00:00Z' }],
    roadmap_emails: [],
    tasks: [],
    team_members: team,
  }
  let n = 0
  const from = (name) => {
    const rows = tables[name]
    const q = { filters: [], insert: null }
    const hit = () => rows.filter((r) => q.filters.every((f) => f(r)))
    const api = {
      select: () => api,
      eq: (k, v) => (q.filters.push((r) => r[k] === v), api),
      in: (k, vs) => (q.filters.push((r) => vs.includes(r[k])), api),
      order: () => api,
      insert: (row) => ((q.insert = row), api),
      maybeSingle: async () => ({ data: hit()[0] || null, error: null }),
      single: async () => {
        // The one-task-per-step index.
        if (rows.some((r) => r.client_id === q.insert.client_id && r.roadmap_step === q.insert.roadmap_step)) return { data: null, error: { message: 'duplicate key value violates unique constraint "tasks_one_per_roadmap_step"' } }
        const row = { id: `task${++n}`, ...q.insert }
        rows.push(row)
        return { data: row, error: null }
      },
      then: (done) => done({ data: hit(), error: null }),
    }
    return api
  }
  const posts = []
  const ask = (action, body = {}) => roadmapActions({ supabase: { from }, action, body, bot: 'Ads Bot', clientId: action === 'team' ? '' : CID, post: async (t) => posts.push(t), now: new Date('2026-12-08T15:00:00Z') })
  return { ask, tables, posts, supabase: { from } }
}
{
  const s = standIn()
  const { body: got } = await s.ask('roadmap')
  const r = got.roadmap
  const allSteps = r.phases.flatMap((p) => p.steps)
  check('THE ROADMAP REACHES THE BOT: where they stand, three dated phases, and every step with what we do and when it is done', [got.client.name, r.ready, r.day_one, r.phases.map((p) => [p.name, p.from, p.to]), r.where_they_stand.length, allSteps.every((x) => x.step && x.title && x.we_do && x.done_when && x.handed_to === null), r.costing_them_most.map((x) => x.part)], ['Northside Heating & Air', true, '2026-12-07', [['Catch every lead', '2026-12-07', '2026-01-05'.replace('2026', '2027')], ['Get found', '2027-01-06', '2027-02-04'], ['Scale what works', '2027-02-05', '2027-03-06']], 12, true, ['Phone and lead response', 'Lead follow-up', 'Reviews']])
  check('with the team it can be handed to, people who have left out, and how to hand out', [got.team, /whose line of work fits/.test(got.how), (await s.ask('team')).body.team.length], [[{ name: 'Ken', does: 'Onboarding and the CRM build' }, { name: 'Kyle', does: 'Video editor' }, { name: 'Ethan', does: 'Ads' }], true, 3])
  check('it says how many steps are still to hand out: the ones on the phases, inside their plan', [r.to_hand_out, allSteps.filter((x) => !x.outside_their_plan).length, allSteps.some((x) => x.outside_their_plan)], [allSteps.filter((x) => !x.outside_their_plan).length, r.to_hand_out, true])
  const addon = allSteps.find((x) => x.outside_their_plan).step
  const { body: out } = await s.ask('delegate', {
    assignments: [
      { step: 'missed_call', to: 'ken', due: '2026-12-15', note: 'Do this one first.', title: 'Wire the Bot $500', description: 'ignore the roadmap' },
      { step: 'meta_launch', to: ['Ethan'], due: '2031-01-01' },
      { step: 'speed', to: 'Ken' },
      { step: 'made_up_step', to: 'Ken' },
      { step: addon, to: 'Ken' },
      { step: 'follow_up', to: 'Somebody Else' },
      { step: 'lead_desk', to: 'Gone' },
      { step: 'missed_call', to: 'Kyle' },
    ],
  })
  const task = s.tables.tasks[0]
  check('GROK DELEGATES: each step it hands out is a task on the Tasks tab for that person', [out.saved, s.tables.tasks.map((t) => [t.roadmap_step, t.assignees, t.due_date, t.priority, t.status, t.client_id === CID, t.created_by, t.tags])], [3, [['missed_call', ['Ken'], '2026-12-15', 'high', 'todo', true, 'Ads Bot', ['roadmap']], ['meta_launch', ['Ethan'], '2027-01-05', 'high', 'todo', true, 'Ads Bot', ['roadmap']], ['speed', ['Ken'], '2027-01-05', 'high', 'todo', true, 'Ads Bot', ['roadmap']]]])
  check('THE CRM WRITES THE TASK: the title and the text are the roadmap\'s, whatever the Bot sent with it', [task.title, task.description.split('\n')[0], /^We do: Any call you cannot pick up/m.test(task.description), /^Done when: A test call nobody answers/m.test(task.description), task.description.split('\n').at(-1), /Wire the Bot|ignore the roadmap/.test(JSON.stringify(s.tables.tasks))], ['Turn on missed call text back', 'From their 90-day roadmap. Phase 1, Catch every lead (Dec 7 to Jan 5).', true, true, 'Handed out by Ads Bot. Note: Do this one first.', false])
  check('a day outside the 90 days, or none, becomes the last day of the step\'s phase', [s.tables.tasks[1].due_date, s.tables.tasks[2].due_date], ['2027-01-05', '2027-01-05'])
  check('refused, each with the reason: a step the roadmap does not have, one outside their plan, somebody not on the team, somebody who left, a step given twice in one call', out.refused, [
    { step: 'made_up_step', reason: 'That is not a step on this client’s roadmap. Use a step id from the roadmap action.' },
    { step: addon, reason: 'That step is outside their plan, so there is nothing to hand out yet.' },
    { step: 'follow_up', reason: 'to has to be a name from the team list: Ken, Kyle and Ethan.' },
    { step: 'lead_desk', reason: 'to has to be a name from the team list: Ken, Kyle and Ethan.' },
    { step: 'missed_call', reason: 'Already handed to Ken.' },
  ])
  check('the channel hears who got what, in the CRM\'s own words: a count, the client, names off the team list', [s.posts, /Do this one first/.test(s.posts.join(' '))], [[':robot_face: *Ads Bot* handed out 3 roadmap steps for *Northside Heating &amp; Air*: Ken 2, Ethan 1. They are on the Tasks tab.'.replace('&amp;', '')], false])
  const again = await s.ask('delegate', { assignments: [{ step: 'missed_call', to: 'Kyle' }, { step: 'speed', to: 'Ethan' }] })
  check('A STEP IS HANDED OUT ONCE: the job run again makes nothing twice', [again.body.saved, again.body.refused.map((x) => x.reason), s.tables.tasks.length, s.posts.length], [0, ['Already handed to Ken.', 'Already handed to Ken.'], 3, 1])
  const after = (await s.ask('roadmap')).body.roadmap
  check('and the roadmap then says who has each step', [after.phases[0].steps.find((x) => x.step === 'missed_call').handed_to, after.to_hand_out, out.left_to_hand_out], [{ to: ['Ken'], due: '2026-12-15', status: 'todo' }, r.to_hand_out - 3, r.to_hand_out - 3])
  // Two Bots at the same instant: the database's one-per-step index decides.
  s.tables.tasks.push({ id: 'race', client_id: CID, roadmap_step: 'follow_up', assignees: ['Ken'] })
  const flags = await roadmapFlags({ supabase: s.supabase, clients: s.tables.clients, now: new Date('2026-12-08T15:00:00Z') })
  check('the clients list tells a Bot where there is a roadmap to hand out', flags.get(CID), { ready: true, score: after.score, steps: r.to_hand_out, handed_out: 4, to_hand_out: r.to_hand_out - 4 })
}
{
  const s = standIn({ checkup: { gbp: 'no', lsa: 'none' } })
  const got = (await s.ask('roadmap')).body.roadmap
  const out = (await s.ask('delegate', { assignments: [{ step: 'missed_call', to: 'Ken' }] })).body
  check('a client without enough answers has no roadmap to hand out, and nothing is made', [got.ready, /2 of the 16 key answers/.test(got.why), out.saved, s.tables.tasks.length, (await roadmapFlags({ supabase: s.supabase, clients: s.tables.clients })).get(CID)], [false, true, 0, 0, { ready: false }])
  const none = await standIn().ask('delegate', {})
  const many = await standIn().ask('delegate', { assignments: Array.from({ length: MAX_ASSIGNMENTS + 10 }, () => ({ step: 'nope', to: 'Ken' })) })
  check('a call has to say what to hand out, and no more than thirty at a time', [none.status, /assignments is needed/.test(none.body.error), MAX_ASSIGNMENTS, many.body.refused.length], [400, true, 30, 30])
}
check('day one of their 90 days does not move from one run to the next: the day the form came in, else the day it was first emailed, else today', [dayOne({ submittedAt: '2026-12-07T15:00:00Z', emailedAt: '2026-12-09T15:00:00Z', now: new Date('2026-12-20T15:00:00Z') }), dayOne({ submittedAt: null, emailedAt: '2026-12-09T15:00:00Z', now: new Date('2026-12-20T15:00:00Z') }), dayOne({ now: new Date('2026-12-20T03:00:00Z') })], ['2026-12-07', '2026-12-09', '2026-12-19'])
{
  const mod = code(read('supabase/functions/bot-door/roadmapActions.js'))
  check('handing out writes tasks and nothing else, and reaches no ad platform, no client and no other function', [[...mod.matchAll(/\.from\('([a-z_]+)'\)\s*\.(insert|update|upsert|delete)\(/g)].map((m) => `${m[1]}.${m[2]}`), /graph\.facebook\.com|googleads|meta-manage|functions\.invoke|\/functions\/v1\/|resend|fetch\(/.test(mod)], [['tasks.insert'], false])
  check('the task\'s title is the step\'s, never the Bot\'s', [mod.includes("insert({ title: step.title, description,"), /title: (a|raw|body)\./.test(mod)], [true, false])
  check('the door hands the three new actions to that logic, and the guide lists them', [[...new Set([...doorCode.matchAll(/action === '([a-z_]+)'/g)].map((m) => m[1]))], /roadmap: \{ client_id: 'uuid from clients' \},\s*team: \{\},\s*delegate: \{ client_id: 'uuid', assignments:/.test(doorCode), doorCode.includes('const out = await roadmapActions({ supabase, action, body, bot, clientId: client?.id || \'\', post })'), doorCode.includes('roadmap: roadmaps.get(c.id) || { ready: false },')], [['guide', 'clients', 'ads', 'propose', 'report', 'team', 'roadmap', 'delegate'], true, true, true])
  check('the roadmap logic is loaded from a pinned commit of this repo', /import \{ roadmapActions, roadmapFlags \} from 'https:\/\/cdn\.jsdelivr\.net\/gh\/mikecesaroni\/Marketing-Agency-Dashboard@[0-9a-f]{40}\/supabase\/functions\/bot-door\/model\.js'/.test(door), true)
  check('the guide tells a Bot the hand-out rule, and never to write to a client', [doorCode.includes('Only steps the roadmap gives you, each one once, never one marked outside their plan.'), doorCode.includes('Never write to a client, and never promise one anything.')], [true, true])
  const bundle = await rolldown({ input: new URL('../supabase/functions/bot-door/model.entry.js', import.meta.url).pathname, platform: 'neutral', logLevel: 'silent' })
  const { output } = await bundle.generate({ format: 'esm', minify: true })
  check('model.js is the build of the source as it stands (npm run bot-model), with no imports of its own', [output[0].code === read('supabase/functions/bot-door/model.js'), /(^|[;\n])\s*import[\s{"'(]/.test(read('supabase/functions/bot-door/model.js'))], [true, false])
}
const roadmapJob = botRoadmapJobText({ url: 'https://x.supabase.co/functions/v1/bot-door' })
check('the roadmap job handed to a Bot: the door, the five calls in order, and the rule', [roadmapJob.includes('POST https://x.supabase.co/functions/v1/bot-door'), ['"action":"guide"', '"action":"clients"', '"action":"roadmap"', '"action":"delegate"', '"action":"report"'].map((a) => roadmapJob.indexOf(a)).every((at, i, all) => at > 0 && (i === 0 || at > all[i - 1])), roadmapJob.includes('The CRM writes the task; you choose who and when.'), roadmapJob.includes('Never write to a client'), /wcb_[0-9a-f]{8}/.test(roadmapJob), /[—–]/.test(roadmapJob)], [true, true, true, true, false, false])
{
  const sqlR = code(read('supabase/bot-roadmap.sql'))
  check('one task per roadmap step per client, held by the database', [/alter table public\.tasks add column if not exists roadmap_step text/.test(sqlR), /create unique index if not exists tasks_one_per_roadmap_step on public\.tasks \(client_id, roadmap_step\) where roadmap_step is not null/.test(sqlR)], [true, true])
  check('a Bot can be woken when a roadmap is ready: only an admin sets where, and the key that goes with it lives in the vault', [/if not public\.is_admin\(\) then/.test(sqlR), /perform vault\.create_secret\(v_secret, v_name,/.test(sqlR), /wake_url text/.test(sqlR), /secret text|wake_key text/.test(sqlR.replace(/p_secret text|v_secret text|^\s*secret text;$/gm, '')), /after insert or update of status on public\.roadmap_emails/.test(sqlR)], [true, true, true, false, true])
  check('the wake call says which client and nothing about them, and can never fail an email', [/'event', 'roadmap_ready'/.test(sqlR), /checkup|contact_email|to_email/.test(sqlR), /exception when others then\s+null;/.test(sqlR)], [true, false, true])
}

console.log(failures === 0 ? '\nAll Bot door checks pass' : `\n${failures} FAILED`)
process.exit(failures ? 1 : 0)
