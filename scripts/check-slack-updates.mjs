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
const fix = code(read('supabase/slack-landing-page-preview-fix.sql'))
const door = read('supabase/functions/bot-door/handler.js')
const pages = read('supabase/functions/bot-door/landingPageActions.js')
const store = read('src/lib/landingPagesStore.js')
const panel = read('src/components/LandingPagesPanel.jsx')

check('the webhook is read from the vault at that moment, never written down', [/hook := public\.slack_webhook\(\);/.test(src), /hooks\.slack\.com/.test(sql)], [true, false])
check('the optimization line is text only, and a link in the line cannot preview', [(src.match(/jsonb_build_object\('text', v_line, 'unfurl_links', false, 'unfurl_media', false\)/g) || []).length], [1])
check('the digest may record a page and an optimization, and the old kinds stay', [/check \(kind in \('brief', 'alerts', 'test', 'client', 'account', 'form', 'task', 'note', 'publish', 'drive', 'ghl', 'page', 'optimize'\)\)/.test(src)], [true])

check('A LANDING PAGE POSTS WHEN IT IS ADDED OR THE LINK OR PRIMARY FLAG CHANGES', [
  /after insert or update of url, is_primary on public\.landing_pages\s*for each row execute function public\.landing_page_channel_note\(\)/.test(src),
  /if public\.channel_url_key\(old\.url\) = v_key\s*and not \(new\.is_primary is true and old\.is_primary is not true\) then\s*return new;/.test(src),
  /v_posted := public\.channel_url_key\(new\.slack_posted_url\);/.test(src),
  /if v_posted <> '' and v_posted = v_key then\s*return new;/.test(src),
  /v_subj := 'page:' \|\| new\.id::text \|\| ':' \|\| md5\(v_key\);/.test(src),
  /if exists \(select 1 from public\.team_digests d where d\.kind = 'page' and d\.subject = v_subj\) then\s*return new;/.test(src),
  /when tg_op = 'INSERT' then 'added' else 'published'/.test(src),
  /':page_facing_up: \*' \|\| v_who \|\| '\* ' \|\| v_verb \|\| ' \*' \|\| v_page \|\| '\* for \*' \|\| v_client \|\| '\*'/.test(src),
  /'\|View page>'/.test(src),
  /channel_words\(new\.added_by\)/.test(src),
  /'Someone'/.test(src),
], [true, true, true, true, true, true, true, true, true, true, true])
check('THE POST IS ONE LINE AND A PHONE PICTURE, through the same webhook, with no key in the picture address', [
  /jsonb_build_object\('text', v_text, 'blocks', v_blocks, 'unfurl_links', false, 'unfurl_media', false\)/.test(src),
  /'type', 'image'/.test(src),
  /'text', 'Desktop'/.test(src),
  /'text', 'Phone'/.test(src),
  /https:\/\/api\.microlink\.io\/\?url=/.test(src),
  /screenshot=true&meta=false&embed=screenshot\.url/.test(src),
  /viewport\.width=1280&viewport\.height=800/.test(src),
  /viewport\.width=390&viewport\.height=844&viewport\.isMobile=true/.test(src),
  /waitUntil=load&waitForTimeout=8000/.test(src),
  /length\(shot\) > 2000/.test(src),
  /api\.microlink\.io\/[^'"\n]*\b(?:key|apikey|token)=/i.test(sql),
  /set slack_posted_url = v_url/.test(src),
], [true, true, false, true, true, true, true, true, true, true, false, true])
check('the preview fix posts the same phone picture, and still cannot be called by hand', [
  /waitUntil=load&waitForTimeout=8000/.test(fix),
  /length\(shot\) > 2000/.test(fix),
  /'text', 'Phone'/.test(fix),
  /'text', 'Desktop'/.test(fix),
  /language plpgsql immutable set search_path = ''/.test(fix),
  /language plpgsql security definer set search_path = ''/.test(fix),
  /revoke all on function public\.landing_page_shot\(text, boolean\) from public, anon, authenticated;/.test(fix),
  /revoke all on function public\.landing_page_channel_note\(\) from public, anon, authenticated;/.test(fix),
  /set slack_posted_url = v_url/.test(fix),
  /insert into public\.team_digests/.test(fix),
  /api\.microlink\.io\/[^'"\n]*\b(?:key|apikey|token)=/i.test(fix),
], [true, true, true, false, true, true, true, true, true, true, false])
check('THE OFFER IS THE ONE THAT WAS TYPED, OR THE FIRST HEADLINE ON THE PAGE', [
  /add column if not exists offer text/.test(src),
  /add column if not exists slack_posted_url text/.test(src),
  /v_offer_raw := public\.channel_offer\(new\.offer\);/.test(src),
  /landing_page_offer_from_html\(public\.landing_page_read_html\(v_url\)\)/.test(src),
  /regexp_match\(s, '<h1\\y\[\^>\]\*>', 'i'\)/.test(src),
  /og:title/.test(src),
  /description/.test(src),
  /when nullif\(btrim\(offer\), ''\) is null and v_offer_raw is not null then v_offer_raw/.test(src),
], [true, true, true, true, true, true, true, true])
check('A FAILED SLACK POST OR A FAILED PICTURE STILL SAVES THE PAGE', [
  /exception when others then\s*null;\s*end;\s*return new;/.test(src),
  /exception when others then\s*v_offer_raw := null;/.test(src),
  /create extension if not exists http with schema extensions/.test(src),
  /exception when others then\s*null;\s*end \$\$;/.test(src),
  /http\.timeout_msec/.test(src),
  /revoke all on function public\.landing_page_read_html\(text\) from public, anon, authenticated;/.test(src),
  /set slack_posted_url = d\.url/.test(src),
], [true, true, true, true, true, true, true])
check('nobody can call the landing-page poster by hand', /revoke all on function public\.landing_page_channel_note\(\) from public, anon, authenticated;/.test(src), true)
check('the form and the Bot door only write the table, so they cannot post a second time', [/slack_webhook|hooks\.slack/.test(pages), /slack_webhook|hooks\.slack/.test(store), /slack_webhook|hooks\.slack/.test(panel), /\bfetch\(/.test(pages)], [false, false, false, false])
check('the form can type an offer and names who added the page', [/offer/.test(store), /readMe\(\)/.test(panel), /aria-label="Offer"/.test(panel), /offer\?/.test(pages)], [true, true, true, true])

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
check('an optimization line that cannot be posted still saves the work log', /exception when others then\s*null;\s*end;\s*return null;/.test(src), true)

const report = door.slice(door.indexOf("if (action === 'report')"), door.indexOf("if (action === 'team'"))
check('the door logs the category and does not post the line itself', [
  door.includes("const category = String(body.category || '').trim().toLowerCase()"),
  door.includes("rows = fresh.map((summary) => ({ bot, job, summary, numbers, client_id: client.id, category }))"),
  /slack_webhook|hooks\.slack/.test(report),
  door.includes('{"action":"guide","topic":"optimize"}'),
], [true, true, false, true])

console.log(failures === 0 ? '\nAll checks passed' : `\n${failures} FAILED`)
process.exit(failures ? 1 : 0)
