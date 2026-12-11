-- One line in the CRM updates channel for a new landing page, and one line
-- when GBP or LSA optimization work is logged.
--
-- Both go out through the webhook the rest of the CRM already uses
-- (public.slack_webhook, the vault secret slack_webhook_url). Text only.
-- unfurl_links and unfurl_media are false, so a link in the line cannot
-- preview a picture. A failure here never undoes the row that was saved.
--
-- LANDING PAGES. The single hook is this trigger on landing_pages. The
-- form, the Bot door and any other insert all write that table, and none
-- of them post on their own, so the channel hears each page once. The url
-- column is filled in by the form and by add_landing_page, so the live
-- link is known at insert and that is when the line goes out. A row saved
-- from SQL with no usable link posts when a link is first written. A later
-- edit, including a new link on a page that already had one, does not post
-- again. The phrase is the page name (label). There is no offer or
-- headline column. When the name is blank, the note is used. The line is
-- logged in team_digests as kind 'page', subject page:<id>, and a subject
-- already there is never posted again.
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

create or replace function public.landing_page_channel_note() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_url text;
  v_name text;
  v_phrase text;
  v_line text;
  v_subj text;
  hook text;
  posted boolean := false;
  why text;
  rid bigint;
begin
  v_url := public.channel_live_url(new.url);
  if v_url is null then
    return new;
  end if;
  -- A page that already had a live link is an edit. Say nothing.
  if tg_op = 'UPDATE' and public.channel_live_url(old.url) is not null then
    return new;
  end if;

  begin
    v_subj := 'page:' || new.id::text;
    if exists (select 1 from public.team_digests d where d.kind = 'page' and d.subject = v_subj) then
      return new;
    end if;

    select c.name into v_name from public.clients c where c.id = new.client_id;
    v_name := left(public.channel_plain(coalesce(nullif(btrim(v_name), ''), 'A client')), 120);
    -- The name is the headline. The note stands in only when the name is blank.
    v_phrase := public.channel_phrase(coalesce(nullif(btrim(new.label), ''), new.notes));

    v_line := ':page_facing_up: New landing page for *' || v_name || '*'
      || case when v_phrase is null then '' else ': ' || v_phrase end
      || '. <' || v_url || '|View page>';

    hook := public.slack_webhook();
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

    begin
      insert into public.team_digests (day, kind, status, reason, slack_status, subject, model)
      values (
        (now() at time zone 'America/New_York')::date,
        'page',
        case when posted then 'sent' when why = 'Slack is not connected' then 'ready' else 'failed' end,
        why,
        case when posted then 'sent' when why = 'Slack is not connected' then 'off' else 'failed' end,
        v_subj,
        jsonb_build_object('text', v_line, 'client_id', new.client_id, 'page_id', new.id, 'url', v_url)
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
  after insert or update of url on public.landing_pages
  for each row execute function public.landing_page_channel_note();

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
