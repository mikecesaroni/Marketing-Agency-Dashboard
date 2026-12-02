-- The Foundation plan, and the monthly scorecard its clients see.
--
-- 2026-12-02: a plan with no ads ($600 a month): the website, local SEO,
-- the Google Business Profile, review replies, the customer list in
-- GoHighLevel and the Local Services Ads kit. A client on it has no ad
-- numbers, so the first tab of their link shows a scorecard in their place:
-- what the website, the Google profile, the reviews and the emails did each
-- month. "Only make that for clients who are on that plan."
--
--   clients.foundation      true for a client on the plan. The three ad
--                           packages stay in clients.tier (client-tiers.sql);
--                           a client is on one or the other, never both.
--   client_scorecard        one row per client per month: the numbers the
--                           team logs, by name (numbers), and a line for the
--                           client about the month (note).
--   client_scorecard_load   what the client's page reads, by the token in
--                           their link. It says whether they are on the
--                           plan; the months come back only when they are.
--   client_scorecard_save   the only way the CRM writes a month. Staff only.
--
-- The names of the numbers are fixed here and in src/lib/scorecard.js;
-- scripts/check-scorecard.mjs holds the two lists to each other. A number
-- left blank is not stored: blank means "not tracked", and the page shows
-- only what is there.
--
-- Run this whole file in the SQL editor. Safe to run more than once.

alter table public.clients
  add column if not exists foundation boolean not null default false;

comment on column public.clients.foundation is
  'On The Foundation: the $600 plan with no ads. Their link opens on a scorecard.';

create table if not exists public.client_scorecard (
  client_id uuid not null references public.clients(id) on delete cascade,
  -- The first day of the month.
  month date not null,
  -- { site_calls: 12, gbp_views: 1840, rating: 4.8, ... }
  numbers jsonb not null default '{}'::jsonb,
  note text,
  updated_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (client_id, month),
  constraint client_scorecard_first_day check (month = date_trunc('month', month)::date),
  constraint client_scorecard_object check (jsonb_typeof(numbers) = 'object')
);

alter table public.client_scorecard enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'client_scorecard' and policyname = 'staff_all'
  ) then
    create policy staff_all on public.client_scorecard
      for all to authenticated using (true) with check (true);
  end if;
end $$;

-- What the client's page reads. null when the link is not a live client's.
-- `on` is whether they are on the plan; a client who is not gets no months.
create or replace function public.client_scorecard_load(p_token text)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with c as (
    select id, foundation from clients
    where dashboard_token = p_token and length(p_token) >= 20 and archived = false
    limit 1
  )
  select case when (select id from c) is null then null else jsonb_build_object(
    'on', (select foundation from c),
    'months', case when (select foundation from c) then coalesce((
      select jsonb_agg(jsonb_build_object('month', s.month, 'numbers', s.numbers, 'note', s.note) order by s.month desc)
      from client_scorecard s
      where s.client_id = (select id from c)
        and s.month >= (date_trunc('month', current_date) - interval '24 months')::date
        and s.month <= date_trunc('month', current_date)::date
    ), '[]'::jsonb) else '[]'::jsonb end
  ) end;
$$;

revoke all on function public.client_scorecard_load(text) from public;
grant execute on function public.client_scorecard_load(text) to anon, authenticated;

-- Saves one month for a client, from the CRM. Runs as the person signed in,
-- so row-level security decides who may write. Returns what was stored.
create or replace function public.client_scorecard_save(p_client uuid, p_month date, p_numbers jsonb, p_note text default null)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  m date;
  k text;
  v jsonb;
  n numeric;
  clean jsonb := '{}'::jsonb;
  line text;
  known constant text[] := array[
    'site_calls', 'site_forms',
    'gbp_views', 'gbp_calls', 'gbp_directions', 'gbp_clicks',
    'reviews_new', 'reviews_total', 'rating',
    'emails_sent', 'email_replies'
  ];
begin
  if auth.uid() is null then
    raise exception 'Sign in first.';
  end if;

  m := date_trunc('month', p_month)::date;
  -- This month or an earlier one, and nothing older than three years.
  if m is null or m > date_trunc('month', current_date)::date or m < (date_trunc('month', current_date) - interval '36 months')::date then
    raise exception 'That month cannot be logged.';
  end if;
  if p_numbers is not null and jsonb_typeof(p_numbers) <> 'object' then
    raise exception 'The numbers did not arrive as a list.';
  end if;

  for k, v in select key, value from jsonb_each(coalesce(p_numbers, '{}'::jsonb)) loop
    if not (k = any(known)) then
      raise exception 'Not a scorecard number: %', k;
    end if;
    if jsonb_typeof(v) = 'null' then
      continue;
    end if;
    if jsonb_typeof(v) <> 'number' then
      raise exception 'That number does not look right: %', k;
    end if;
    n := (v #>> '{}')::numeric;
    if k = 'rating' then
      if n < 1 or n > 5 then
        raise exception 'A star rating is between 1 and 5.';
      end if;
      clean := clean || jsonb_build_object(k, round(n, 1));
    else
      if n < 0 or n > 100000000 then
        raise exception 'That number does not look right: %', k;
      end if;
      clean := clean || jsonb_build_object(k, round(n));
    end if;
  end loop;

  line := nullif(btrim(left(coalesce(p_note, ''), 600)), '');

  insert into client_scorecard (client_id, month, numbers, note, updated_by)
  values (p_client, m, clean, line, auth.uid())
  on conflict (client_id, month) do update
    set numbers = excluded.numbers, note = excluded.note, updated_by = excluded.updated_by, updated_at = now();

  return jsonb_build_object('month', m, 'numbers', clean, 'note', line);
end $$;

revoke all on function public.client_scorecard_save(uuid, date, jsonb, text) from public, anon;
grant execute on function public.client_scorecard_save(uuid, date, jsonb, text) to authenticated;
