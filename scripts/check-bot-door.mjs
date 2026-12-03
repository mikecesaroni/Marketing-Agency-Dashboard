// Self-check for the Bot door: how an AI agent (a Grok Bot, or any other)
// works with the CRM. Run: node scripts/check-bot-door.mjs
//
// The rule: A BOT READS, PROPOSES AND REPORTS. IT NEVER CHANGES AN AD
// ACCOUNT. A PERSON SAYS YES IN THE CRM, AND THE CRM MAKES THE CHANGE.
import { readFileSync } from 'node:fs'
import { ADMIN_ONLY } from '../src/lib/access.js'
import { KEY_SHAPE, PROPOSAL_KINDS, PROPOSAL_STATUS, botJobText, doorUrl, keyNameProblem, keyStatus, proposalCounts, sortProposals } from '../src/lib/bots.js'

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
check('the key comes back once, from the function, and the page never reads it again', [/supabase\.rpc\('bot_key_create', \{ p_name: name \}\)/.test(store), /select\('id, name, hint, created_at, last_used_at, revoked_at'\)/.test(store), /key_hash/.test(store)], [true, true, false])
const panel = read('src/components/BotsPanel.jsx')
check('the panel shows a new key once and says where to keep it', [panel.includes('data-bot-key-made'), panel.includes('it is shown once and is not kept anywhere'), panel.includes('never in a chat message, an email or a document')], [true, true, true])
check('the key is kept nowhere in the browser', /localStorage|sessionStorage/.test(panel), false)
check('it lives on the Team page, which only an admin can open', [read('src/pages/TeamPage.jsx').includes('<BotsPanel by={user?.email || \'\'} />'), ADMIN_ONLY.includes('/team')], [true, true])

console.log(failures === 0 ? '\nAll Bot door checks pass' : `\n${failures} FAILED`)
process.exit(failures ? 1 : 0)
