// Self-check for the updates-channel lines: a new landing page, and GBP or
// LSA work logged through the Bot door. Run: node scripts/check-slack-updates.mjs
import { readFileSync } from 'node:fs'

let failures = 0
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failures++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`)
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`)
}
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
const code = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*--.*$/gm, '')

const sql = read('supabase/slack-page-and-optimize.sql')
const src = code(sql)
const door = read('supabase/functions/bot-door/handler.js')
const pages = read('supabase/functions/bot-door/landingPageActions.js')
const store = read('src/lib/landingPagesStore.js')

check('the webhook is read from the vault at that moment, never written down', [/hook := public\.slack_webhook\(\);/.test(src), /hooks\.slack\.com/.test(sql)], [true, false])
check('text only, and a link in the line cannot preview', [(src.match(/jsonb_build_object\('text', v_line, 'unfurl_links', false, 'unfurl_media', false\)/g) || []).length], [2])
check('the digest may record a page and an optimization, and the old kinds stay', [/check \(kind in \('brief', 'alerts', 'test', 'client', 'account', 'form', 'task', 'note', 'publish', 'drive', 'ghl', 'page', 'optimize'\)\)/.test(src)], [true])

check('A NEW LANDING PAGE POSTS ONCE, when it first has a live link, not when the name is edited', [
  /after insert or update of url on public\.landing_pages\s*for each row execute function public\.landing_page_channel_note\(\)/.test(src),
  /if tg_op = 'UPDATE' and public\.channel_live_url\(old\.url\) is not null then\s*return new;/.test(src),
  /v_subj := 'page:' \|\| new\.id::text;/.test(src),
  /if exists \(select 1 from public\.team_digests d where d\.kind = 'page' and d\.subject = v_subj\) then\s*return new;/.test(src),
  /v_phrase := public\.channel_phrase\(coalesce\(nullif\(btrim\(new\.label\), ''\), new\.notes\)\);/.test(src),
  /':page_facing_up: New landing page for \*' \|\| v_name \|\| '\*'/.test(src),
  /'\|View page>'/.test(src),
], [true, true, true, true, true, true, true])
check('IT CAN NEVER FAIL THE SAVE', [/exception when others then\s*null;\s*end;\s*return new;/.test(src), /exception when others then\s*null;\s*end;\s*return null;/.test(src)], [true, true])
check('nobody can call the landing-page poster by hand', /revoke all on function public\.landing_page_channel_note\(\) from public, anon, authenticated;/.test(src), true)
check('the form and the Bot door only write the table, so they cannot post a second time', [/slack_webhook|hooks\.slack/.test(pages), /slack_webhook|hooks\.slack/.test(store)], [false, false])

check('GBP AND LSA ARE A CATEGORY ON THE RUN LOG, not a new way to post', [
  /check \(category is null or category in \('gbp', 'lsa'\)\)/.test(src),
  /client_id uuid references public\.clients\(id\) on delete cascade/.test(src),
  /after insert on public\.bot_runs\s*referencing new table as new_runs\s*for each statement execute function public\.bot_runs_optimize_note\(\)/.test(src),
], [true, true, true])
check('several new items for one client become one line, and a line already stored is left out', [
  /group by n\.client_id, n\.category/.test(src),
  /string_agg\(s\.phrase, '; ' order by s\.created_at, s\.id\)/.test(src),
  /and \(older\.created_at, older\.id\) < \(n\.created_at, n\.id\)/.test(src),
  /case when grp\.category = 'lsa' then 'LSA' else 'Google Business Profile' end/.test(src),
  /':wrench: \*' \|\| v_bot \|\| '\* optimized the ' \|\| v_where \|\| ' for \*' \|\| v_name \|\| '\*: ' \|\| v_bits/.test(src),
], [true, true, true, true, true])
check('a tax id is not repeated into the channel', /\\m\\d\{2\}-\?\\d\{7\}\\M/.test(src), true)
check('nobody can call the optimization poster by hand', /revoke all on function public\.bot_runs_optimize_note\(\) from public, anon, authenticated;/.test(src), true)

const report = door.slice(door.indexOf("if (action === 'report')"), door.indexOf("if (action === 'team'"))
check('the door logs the category and does not post the line itself', [
  door.includes("const category = String(body.category || '').trim().toLowerCase()"),
  door.includes("rows = fresh.map((summary) => ({ bot, job, summary, numbers, client_id: client.id, category }))"),
  /slack_webhook|hooks\.slack/.test(report),
  door.includes('{"action":"guide","topic":"optimize"}'),
], [true, true, false, true])

console.log(failures === 0 ? '\nAll checks passed' : `\n${failures} FAILED`)
process.exit(failures ? 1 : 0)
