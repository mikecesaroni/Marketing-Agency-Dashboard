-- One post in the CRM updates channel for a landing page, and one line
-- when GBP or LSA optimization work is logged.
--
-- Both go out through the webhook the ad publish updates already use
-- (public.slack_webhook, the vault secret slack_webhook_url). There is no
-- bot token. The webhook is aimed at the CRM updates channel. Ad publishes
-- are posted by the team-digest function; this trigger posts the landing
-- page itself, so a save from the form, the Bot door or any other insert
-- is heard once. unfurl_links and unfurl_media are false. The picture is
-- an image block, the same shape as an ad publish. A failure here never
-- undoes the row that was saved.
--
-- LANDING PAGES. The single hook is this trigger on landing_pages. The
-- form, the Bot door and any other insert all write that table, and none
-- of them post on their own. A new page with a live link posts when it is
-- saved. A later edit posts again when the link changes, or when the page
-- is marked primary and that link has not been posted yet. The same page
-- and the same link are not posted twice: slack_posted_url remembers the
-- last one, and team_digests subject page:<id>:<md5 of the link> is the
-- same guard. offer is optional. When it is empty, the trigger reads the
-- live page (first h1, then og:title, then the meta description) and keeps
-- a short line. That read is best-effort and gives up quickly. The
-- picture is a Microlink address Slack fetches: the phone view only.
-- The address asks Microlink to wait until the load event and then
-- 8000 milliseconds (waitUntil=load&waitForTimeout=8000), so an
-- embedded HighLevel form is painted. networkidle never settles on
-- those pages, and a shot taken earlier is a blank white box. No key
-- is put in the address. The line names who added
-- the page (added_by: a bot key or a team member). It is logged as kind
-- 'page'.
--
-- GBP AND LSA. Nothing in the CRM recorded that work with a client, a bot
-- and a summary. clients.gbp_optimized is a yes/no flag. The weekly work
-- log is a free note with no channel. bot_runs was a report with no client.
-- The report action now logs this work as bot_runs rows with category
-- 'gbp' or 'lsa' and a client_id. Bots have to send that category. This
-- trigger is the only poster: one insert of several rows for one client
-- and one category becomes one line, and a summary already stored for
-- that client and category is left out. Marking the GBP checkbox does
-- not post.
--
-- Run this whole file in the SQL editor. Safe to run more than once.
-- Apply it before deploying the Bot door that writes category and client_id.

create extension if not exists pg_net;

alter table public.team_digests drop constraint if exists team_digests_kind_check;
alter table public.team_digests add constraint team_digests_kind_check
  check (kind in ('brief', 'alerts', 'test', 'client', 'account', 'form', 'task', 'note', 'publish', 'drive', 'ghl', 'page', 'optimize'));

alter table public.bot_runs add column if not exists client_id uuid references public.clients(id) on delete cascade;
alter table public.bot_runs add column if not exists category text;
alter table public.bot_runs drop constraint if exists bot_runs_category_check;
alter table public.bot_runs add constraint bot_runs_category_check
  check (category is null or category in ('gbp', 'lsa'));
create index if not exists bot_runs_optimize_idx
  on public.bot_runs (client_id, category)
  where category is not null;

comment on column public.bot_runs.category is
  'gbp or lsa when this row is optimization work the updates channel should hear. Empty on an ordinary report.';
comment on column public.bot_runs.client_id is
  'The client this run was about, when the report named one. Ordinary reports leave it empty.';

-- Slack text: one line, with &, < and > escaped, and * removed so a name
-- cannot close the bold markers around it. A tax id is dropped.
create or replace function public.channel_plain(raw text) returns text
language sql immutable set search_path = '' as $$
  select replace(replace(replace(replace(
    btrim(regexp_replace(regexp_replace(coalesce(raw, ''), '\m\d{2}-?\d{7}\M', '', 'g'), '\s+', ' ', 'g')),
    '&', '&amp;'), '<', '&lt;'), '>', '&gt;'), '*', '')
$$;

-- The offer or the work, kept to one short phrase. Blank becomes null.
create or replace function public.channel_phrase(raw text) returns text
language sql immutable set search_path = '' as $$
  select nullif(left(public.channel_plain(raw), 80), '')
$$;

-- A link Slack can put in <url|View page>. Anything else is not live yet.
create or replace function public.channel_live_url(raw text) returns text
language sql immutable set search_path = '' as $$
  select case
    when btrim(coalesce(raw, '')) ~ '^https?://[^[:space:]<>|]+$'
     and length(btrim(raw)) <= 2000
    then btrim(raw)
    else null
  end
$$;

revoke all on function public.channel_plain(text) from public, anon, authenticated;
revoke all on function public.channel_phrase(text) from public, anon, authenticated;
revoke all on function public.channel_live_url(text) from public, anon, authenticated;

-- The offer column, and the last link this page already told the channel.
-- is_primary is the flag from supabase/bot-edit-landing-pages.sql, created
-- here too so this file stands on its own.
alter table public.landing_pages add column if not exists is_primary boolean not null default false;
alter table public.landing_pages add column if not exists offer text;
alter table public.landing_pages add column if not exists slack_posted_url text;

comment on column public.landing_pages.offer is
  'The headline offer on the page, when somebody typed one. Empty means the channel post reads it from the page.';
comment on column public.landing_pages.slack_posted_url is
  'The last link told to the CRM updates channel for this page. The same link is not posted again.';

-- Words for the plain-text fallback: a tax id and asterisks dropped, no
-- Slack escapes (those belong in the mrkdwn block).
create or replace function public.channel_words(raw text) returns text
language sql immutable set search_path = '' as $$
  select replace(btrim(regexp_replace(regexp_replace(coalesce(raw, ''), '\m\d{2}-?\d{7}\M', '', 'g'), '\s+', ' ', 'g')), '*', '')
$$;

-- The offer, one short line. Blank becomes null. Longer than 140
-- characters is cut with an ellipsis, the same cut the message spec uses.
create or replace function public.channel_offer(raw text) returns text
language sql immutable set search_path = '' as $$
  select case
    when w = '' then null
    when length(w) <= 140 then w
    else rtrim(left(w, 139)) || '…'
  end
  from (select public.channel_words(raw) as w) s
$$;

-- encodeURIComponent, enough for a page address inside a screenshot link.
create or replace function public.channel_url_encode(raw text) returns text
language plpgsql immutable set search_path = '' as $$
declare
  bytes bytea;
  i int;
  c int;
  out text := '';
begin
  bytes := convert_to(coalesce(raw, ''), 'UTF8');
  for i in 0 .. octet_length(bytes) - 1 loop
    c := get_byte(bytes, i);
    if (c between 48 and 57) or (c between 65 and 90) or (c between 97 and 122) or c in (45, 46, 95, 126, 33, 42, 39, 40, 41) then
      out := out || chr(c);
    else
      out := out || '%' || upper(lpad(to_hex(c), 2, '0'));
    end if;
  end loop;
  return out;
end $$;

-- https on the public web. http, localhost and private addresses are not
-- fetched and not sent to the screenshot service.
create or replace function public.channel_public_https(raw text) returns text
language plpgsql immutable set search_path = '' as $$
declare
  u text;
  host text;
  a int;
  b int;
begin
  u := public.channel_live_url(raw);
  if u is null or u !~ '^https://' or position('@' in u) > 0 then
    return null;
  end if;
  host := lower(substring(u from '^https://([^/:]+)'));
  if host is null or host = '' or position('.' in host) = 0 then
    return null;
  end if;
  if host = 'localhost' or host ~ '\.(local|internal|localhost)$' or position(':' in host) > 0 then
    return null;
  end if;
  if host ~ '^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$' then
    a := split_part(host, '.', 1)::int;
    b := split_part(host, '.', 2)::int;
    if a in (0, 10, 127) or a >= 224 or (a = 169 and b = 254) or (a = 192 and b = 168) or (a = 172 and b between 16 and 31) then
      return null;
    end if;
  end if;
  return u;
end $$;

-- A link with the trailing slash dropped, so the same page is one key.
create or replace function public.channel_url_key(raw text) returns text
language sql immutable set search_path = '' as $$
  select regexp_replace(coalesce(public.channel_live_url(raw), ''), '/+$', '')
$$;

-- Microlink returns the picture at this address. Slack fetches it.
-- waitUntil=load&waitForTimeout=8000 lets an embedded HighLevel form
-- paint after the load event. No key. Longer than 2000 characters is
-- not returned.
create or replace function public.landing_page_shot(p_url text, p_mobile boolean) returns text
language plpgsql immutable set search_path = '' as $$
declare
  live text;
  shot text;
begin
  live := public.channel_public_https(p_url);
  if live is null then
    return null;
  end if;
  shot := 'https://api.microlink.io/?url=' || public.channel_url_encode(live)
    || '&screenshot=true&meta=false&embed=screenshot.url&'
    || case when p_mobile
      then 'viewport.width=390&viewport.height=844&viewport.isMobile=true'
      else 'viewport.width=1280&viewport.height=800'
    end
    || '&waitUntil=load&waitForTimeout=8000';
  if length(shot) > 2000 then
    return null;
  end if;
  return shot;
end $$;

-- First h1, then og:title, then the meta description, then og:description.
create or replace function public.landing_page_offer_from_html(html text) returns text
language plpgsql immutable set search_path = '' as $$
declare
  s text;
  h text;
  m text[];
  v_open int;
  v_end int;
  v_from int;
  v_next text;
  i int;
begin
  s := left(coalesce(html, ''), 400000);
  if s = '' then
    return null;
  end if;
  -- One pair at a time. A single greedy replace would eat the heading
  -- that sits between two script tags. Postgres \b is a backspace, so
  -- these look for the tag and a boundary character instead.
  for i in 1..30 loop
    v_open := strpos(lower(s), '<script');
    exit when v_open = 0;
    v_next := substring(lower(s) from v_open + 7 for 1);
    if v_next not in ('>', ' ', '/', chr(9), chr(10), chr(13)) then
      s := overlay(s placing ' ' from v_open for 1);
      continue;
    end if;
    v_end := strpos(lower(substring(s from v_open)), '</script>');
    exit when v_end = 0;
    s := left(s, v_open - 1) || ' ' || substring(s from v_open + v_end + 8);
  end loop;
  for i in 1..30 loop
    v_open := strpos(lower(s), '<style');
    exit when v_open = 0;
    v_next := substring(lower(s) from v_open + 6 for 1);
    if v_next not in ('>', ' ', '/', chr(9), chr(10), chr(13)) then
      s := overlay(s placing ' ' from v_open for 1);
      continue;
    end if;
    v_end := strpos(lower(substring(s from v_open)), '</style>');
    exit when v_end = 0;
    s := left(s, v_open - 1) || ' ' || substring(s from v_open + v_end + 7);
  end loop;
  m := regexp_match(s, '<h1\y[^>]*>', 'i');
  if m is not null then
    v_from := strpos(s, m[1]) + length(m[1]);
    v_end := strpos(lower(substring(s from v_from)), '</h1>');
    if v_end > 0 then
      h := regexp_replace(substring(s from v_from for v_end - 1), '<[^>]+>', ' ', 'g');
    end if;
  end if;
  if nullif(btrim(coalesce(h, '')), '') is null then
    m := regexp_match(s, '<meta\y[^>]*property\s*=\s*["'']og:title["''][^>]*content\s*=\s*["'']([^"'']*)["'']', 'i');
    if m is null then
      m := regexp_match(s, '<meta\y[^>]*content\s*=\s*["'']([^"'']*)["''][^>]*property\s*=\s*["'']og:title["'']', 'i');
    end if;
    if m is not null then
      h := m[1];
    end if;
  end if;
  if nullif(btrim(coalesce(h, '')), '') is null then
    m := regexp_match(s, '<meta\y[^>]*name\s*=\s*["'']description["''][^>]*content\s*=\s*["'']([^"'']*)["'']', 'i');
    if m is null then
      m := regexp_match(s, '<meta\y[^>]*content\s*=\s*["'']([^"'']*)["''][^>]*name\s*=\s*["'']description["'']', 'i');
    end if;
    if m is null then
      m := regexp_match(s, '<meta\y[^>]*property\s*=\s*["'']og:description["''][^>]*content\s*=\s*["'']([^"'']*)["'']', 'i');
    end if;
    if m is null then
      m := regexp_match(s, '<meta\y[^>]*content\s*=\s*["'']([^"'']*)["''][^>]*property\s*=\s*["'']og:description["'']', 'i');
    end if;
    if m is not null then
      h := m[1];
    end if;
  end if;
  h := replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(coalesce(h, ''),
    '&amp;', '&'), '&lt;', '<'), '&gt;', '>'), '&quot;', '"'), '&#39;', ''''), '&apos;', ''''),
    '&nbsp;', ' '), '&rsquo;', ''''), '&lsquo;', ''''), '&ndash;', '-'), '&mdash;', '-');
  return public.channel_offer(h);
end $$;

-- The live page, best-effort. The http extension is synchronous and gives
-- up after a short wait. Missing, slow or refused: null, and the post
-- still goes out. Not granted to the browser.
create or replace function public.landing_page_read_html(p_url text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  live text;
  v_status int;
  v_body text;
begin
  live := public.channel_public_https(p_url);
  if live is null then
    return null;
  end if;
  if to_regprocedure('extensions.http_get(character varying)') is null
     and to_regprocedure('extensions.http_get(text)') is null then
    return null;
  end if;
  begin
    perform set_config('http.timeout_msec', '2500', true);
  exception when others then
    null;
  end;
  select r.status, left(r.content, 400000) into v_status, v_body
  from extensions.http_get(live) as r;
  if v_status is null or v_status < 200 or v_status >= 300 or v_body is null then
    return null;
  end if;
  return v_body;
exception when others then
  return null;
end $$;

revoke all on function public.channel_words(text) from public, anon, authenticated;
revoke all on function public.channel_offer(text) from public, anon, authenticated;
revoke all on function public.channel_url_encode(text) from public, anon, authenticated;
revoke all on function public.channel_public_https(text) from public, anon, authenticated;
revoke all on function public.channel_url_key(text) from public, anon, authenticated;
revoke all on function public.landing_page_shot(text, boolean) from public, anon, authenticated;
revoke all on function public.landing_page_offer_from_html(text) from public, anon, authenticated;
revoke all on function public.landing_page_read_html(text) from public, anon, authenticated;

-- The synchronous fetch, when this database allows it. A project that
-- cannot create it still posts; the offer is whatever was saved on the row.
do $$ begin
  create extension if not exists http with schema extensions;
exception when others then
  null;
end $$;

create or replace function public.landing_page_channel_note() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_url text;
  v_key text;
  v_posted text;
  v_who_raw text;
  v_client_raw text;
  v_page_raw text;
  v_who text;
  v_client text;
  v_page text;
  v_offer text;
  v_offer_raw text;
  v_line text;
  v_text text;
  v_subj text;
  v_desktop text;
  v_phone text;
  v_blocks jsonb;
  v_body jsonb;
  hook text;
  posted boolean := false;
  why text;
  rid bigint;
  v_verb text;
begin
  begin
    v_url := public.channel_live_url(new.url);
    if v_url is null then
      return new;
    end if;
    v_key := public.channel_url_key(v_url);
    if v_key = '' then
      return new;
    end if;

    -- A new page posts. An edit posts when the link changes, or when the
    -- page is marked primary and that link has not been posted yet.
    if tg_op = 'UPDATE' then
      if public.channel_url_key(old.url) = v_key
         and not (new.is_primary is true and old.is_primary is not true) then
        return new;
      end if;
    end if;

    v_posted := public.channel_url_key(new.slack_posted_url);
    if v_posted <> '' and v_posted = v_key then
      return new;
    end if;

    v_subj := 'page:' || new.id::text || ':' || md5(v_key);
    if exists (select 1 from public.team_digests d where d.kind = 'page' and d.subject = v_subj) then
      return new;
    end if;

    select c.name into v_client_raw from public.clients c where c.id = new.client_id;
    v_who_raw := left(coalesce(nullif(public.channel_words(new.added_by), ''), 'Someone'), 80);
    v_client_raw := left(coalesce(nullif(public.channel_words(v_client_raw), ''), 'A client'), 120);
    v_page_raw := left(coalesce(nullif(public.channel_words(new.label), ''), 'Landing page'), 120);
    v_who := public.channel_plain(v_who_raw);
    v_client := public.channel_plain(v_client_raw);
    v_page := public.channel_plain(v_page_raw);
    v_verb := case when tg_op = 'INSERT' then 'added' else 'published' end;

    v_offer_raw := public.channel_offer(new.offer);
    if v_offer_raw is null then
      begin
        v_offer_raw := public.landing_page_offer_from_html(public.landing_page_read_html(v_url));
      exception when others then
        v_offer_raw := null;
      end;
    end if;
    v_offer := case when v_offer_raw is null then null else public.channel_plain(v_offer_raw) end;

    v_line := ':page_facing_up: *' || v_who || '* ' || v_verb || ' *' || v_page || '* for *' || v_client || '*'
      || case when v_offer is null then '' else chr(10) || v_offer end
      || chr(10) || '<' || v_url || '|View page>';
    if length(v_line) > 3000 then
      v_line := left(v_line, 3000);
    end if;
    v_text := v_who_raw || ' ' || v_verb || ' a landing page for ' || v_client_raw || ': ' || v_page_raw
      || case when v_offer_raw is null then '' else '. ' || v_offer_raw end
      || ' ' || v_url;

    -- Phone picture only. The desktop address stays on the digest row.
    -- landing_page_shot appends waitUntil=load&waitForTimeout=8000 so an
    -- embedded HighLevel form is on screen before Microlink takes the picture.
    v_desktop := public.landing_page_shot(v_url, false);
    v_phone := public.landing_page_shot(v_url, true);
    v_blocks := jsonb_build_array(jsonb_build_object(
      'type', 'section',
      'text', jsonb_build_object('type', 'mrkdwn', 'text', v_line)
    ));
    if v_phone is not null then
      v_blocks := v_blocks || jsonb_build_array(jsonb_build_object(
        'type', 'image',
        'image_url', v_phone,
        'alt_text', left(v_page_raw || ' on a phone', 2000),
        'title', jsonb_build_object('type', 'plain_text', 'text', 'Phone', 'emoji', false)
      ));
    end if;
    v_body := jsonb_build_object('text', v_text, 'blocks', v_blocks, 'unfurl_links', false, 'unfurl_media', false);

    hook := public.slack_webhook();
    if hook is null or btrim(hook) = '' then
      why := 'Slack is not connected';
    else
      begin
        select net.http_post(
          url := hook,
          headers := '{"Content-Type":"application/json"}'::jsonb,
          body := v_body,
          timeout_milliseconds := 30000
        ) into rid;
        posted := true;
      exception when others then
        why := sqlerrm;
      end;
    end if;

    begin
      update public.landing_pages
      set slack_posted_url = v_url,
          offer = case
            when nullif(btrim(offer), '') is null and v_offer_raw is not null then v_offer_raw
            else offer
          end
      where id = new.id;
    exception when others then
      null;
    end;

    begin
      insert into public.team_digests (day, kind, status, reason, slack_status, subject, model)
      values (
        (now() at time zone 'America/New_York')::date,
        'page',
        case when posted then 'sent' when why = 'Slack is not connected' then 'ready' else 'failed' end,
        why,
        case when posted then 'sent' when why = 'Slack is not connected' then 'off' else 'failed' end,
        v_subj,
        jsonb_build_object(
          'text', v_text,
          'client_id', new.client_id,
          'page_id', new.id,
          'url', v_url,
          'offer', v_offer_raw,
          'by', nullif(btrim(new.added_by), ''),
          'desktop', v_desktop,
          'phone', v_phone
        )
      );
    exception when others then
      null;
    end;
  exception when others then
    null;
  end;

  return new;
end $$;

revoke all on function public.landing_page_channel_note() from public, anon, authenticated;

drop trigger if exists landing_page_channel_note on public.landing_pages;
create trigger landing_page_channel_note
  after insert or update of url, is_primary on public.landing_pages
  for each row execute function public.landing_page_channel_note();

-- Pages the channel already heard about, so marking one primary does not
-- tell the channel again for the same link.
update public.landing_pages lp
set slack_posted_url = d.url
from (
  select distinct on (d.model->>'page_id')
    d.model->>'page_id' as page_id,
    d.model->>'url' as url
  from public.team_digests d
  where d.kind = 'page'
    and coalesce(d.model->>'url', '') <> ''
  order by d.model->>'page_id', d.created_at desc
) d
where lp.id::text = d.page_id
  and lp.slack_posted_url is null
  and public.channel_live_url(d.url) is not null;

-- One statement, many rows: roll a client's new items into one line.
-- A summary already stored for that client and category is not said again.
create or replace function public.bot_runs_optimize_note() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  grp record;
  v_name text;
  v_bot text;
  v_where text;
  v_bits text;
  v_line text;
  v_subj text;
  hook text;
  posted boolean;
  why text;
  rid bigint;
begin
  begin
    for grp in
      select n.client_id, n.category
      from new_runs n
      where n.category in ('gbp', 'lsa') and n.client_id is not null
      group by n.client_id, n.category
    loop
      begin
        select c.name into v_name from public.clients c where c.id = grp.client_id;
        v_name := left(public.channel_plain(coalesce(nullif(btrim(v_name), ''), 'A client')), 120);

        select (array_agg(s.bot order by s.created_at, s.id))[1],
               string_agg(s.phrase, '; ' order by s.created_at, s.id)
          into v_bot, v_bits
        from (
          select distinct on (lower(regexp_replace(btrim(n.summary), '\s+', ' ', 'g')))
                 n.id, n.created_at, n.bot, public.channel_phrase(n.summary) as phrase
          from new_runs n
          where n.client_id = grp.client_id
            and n.category = grp.category
            and nullif(btrim(n.summary), '') is not null
            and not exists (
              select 1 from public.bot_runs older
              where older.client_id = n.client_id
                and older.category = n.category
                and lower(regexp_replace(btrim(older.summary), '\s+', ' ', 'g'))
                  = lower(regexp_replace(btrim(n.summary), '\s+', ' ', 'g'))
                and (older.created_at, older.id) < (n.created_at, n.id)
            )
          order by lower(regexp_replace(btrim(n.summary), '\s+', ' ', 'g')), n.created_at, n.id
        ) s
        where s.phrase is not null;

        if v_bits is null or btrim(v_bits) = '' then
          continue;
        end if;

        v_bot := public.channel_plain(coalesce(nullif(btrim(v_bot), ''), 'A bot'));
        v_where := case when grp.category = 'lsa' then 'LSA' else 'Google Business Profile' end;
        v_line := ':wrench: *' || v_bot || '* optimized the ' || v_where || ' for *' || v_name || '*: ' || v_bits;

        hook := public.slack_webhook();
        posted := false;
        why := null;
        rid := null;
        if hook is null or btrim(hook) = '' then
          why := 'Slack is not connected';
        else
          begin
            select net.http_post(
              url := hook,
              headers := '{"Content-Type":"application/json"}'::jsonb,
              body := jsonb_build_object('text', v_line, 'unfurl_links', false, 'unfurl_media', false),
              timeout_milliseconds := 30000
            ) into rid;
            posted := true;
          exception when others then
            why := sqlerrm;
          end;
        end if;

        v_subj := 'optimize:' || grp.client_id::text || ':' || grp.category || ':' || md5(v_line);
        begin
          insert into public.team_digests (day, kind, status, reason, slack_status, subject, model)
          values (
            (now() at time zone 'America/New_York')::date,
            'optimize',
            case when posted then 'sent' when why = 'Slack is not connected' then 'ready' else 'failed' end,
            why,
            case when posted then 'sent' when why = 'Slack is not connected' then 'off' else 'failed' end,
            v_subj,
            jsonb_build_object('text', v_line, 'client_id', grp.client_id, 'category', grp.category)
          );
        exception when others then
          null;
        end;
      exception when others then
        null;
      end;
    end loop;
  exception when others then
    null;
  end;
  return null;
end $$;

revoke all on function public.bot_runs_optimize_note() from public, anon, authenticated;

drop trigger if exists bot_runs_optimize_note on public.bot_runs;
create trigger bot_runs_optimize_note
  after insert on public.bot_runs
  referencing new table as new_runs
  for each statement execute function public.bot_runs_optimize_note();
