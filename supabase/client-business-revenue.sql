-- Whole-business revenue, month by month, logged by the client on their
-- Revenue tab.
--
-- 2026-11-30: "I also want them to be able to track entire business revenue
-- so we can see they are growing. We can have a graph too to see monthly
-- growth, because we are going to be doing a lot to bring in more revenue
-- organically."
--
-- The tracker beside it (client-revenue-months.sql) asks what the jobs from
-- our ads were worth. This asks the other number: everything the business
-- brought in that month, from every source. Ads are only part of what we do
-- for a client now (their content, their profiles, their reviews), and the
-- one figure that shows all of it working is the whole business growing.
--
--   client_business_revenue        one row per client per month. A month
--                                  with no row has not been logged; $0 is an
--                                  answer, not a blank.
--   client_business_revenue_load   what the Revenue tab reads: the months,
--                                  and the monthly revenue the client gave on
--                                  the onboarding form as the starting line
--                                  (onboarding_intake.revenue_at_start).
--   client_business_revenue_save   the only way the page writes.
--
-- Only a FINISHED month can be logged. A month still running is always a
-- part month, and on a growth graph a part month reads as a fall.
--
-- Token-gated like the rest of the client's link: the token is the
-- credential, the functions run as definer, and the anon key cannot touch
-- the table. The team reads the table in the CRM (Reports, Client dashboards).
--
-- Run this whole file in the SQL editor. Safe to run more than once.

create table if not exists public.client_business_revenue (
  client_id uuid not null references public.clients(id) on delete cascade,
  -- The first day of the month.
  month date not null,
  revenue numeric not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (client_id, month),
  constraint client_business_revenue_first_day check (month = date_trunc('month', month)::date),
  constraint client_business_revenue_sane check (revenue >= 0)
);

alter table public.client_business_revenue enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'client_business_revenue' and policyname = 'staff_all'
  ) then
    create policy staff_all on public.client_business_revenue
      for all to authenticated using (true) with check (true);
  end if;
end $$;

-- What the Revenue tab reads. null when the link is not a live client's.
create or replace function public.client_business_revenue_load(p_token text)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with c as (
    select id from clients
    where dashboard_token = p_token and length(p_token) >= 20 and archived = false
    limit 1
  )
  select case when (select id from c) is null then null else jsonb_build_object(
    'months', coalesce((
      select jsonb_agg(jsonb_build_object('month', b.month, 'revenue', b.revenue) order by b.month desc)
      from client_business_revenue b
      where b.client_id = (select id from c)
    ), '[]'::jsonb),
    'start', (
      select case when i.revenue_at_start is null then null
        else jsonb_build_object('revenue', i.revenue_at_start, 'on', i.revenue_at_start_on) end
      from onboarding_intake i
      where i.client_id = (select id from c)
      limit 1
    )
  ) end;
$$;

revoke all on function public.client_business_revenue_load(text) from public;
grant execute on function public.client_business_revenue_load(text) to anon, authenticated;

-- Saves one finished month for the client whose link this is. Returns the
-- saved month, or null when the link is not a live client's.
create or replace function public.client_business_revenue_save(p_token text, p_month date, p_revenue numeric)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  cid uuid;
  m date;
begin
  select id into cid from clients
  where dashboard_token = p_token and length(p_token) >= 20 and archived = false
  limit 1;
  if cid is null then
    return null;
  end if;

  m := date_trunc('month', p_month)::date;
  -- A finished month only, and nothing older than three years.
  if m is null or m >= date_trunc('month', current_date)::date or m < (date_trunc('month', current_date) - interval '36 months')::date then
    raise exception 'That month cannot be logged yet.';
  end if;
  if p_revenue is null or p_revenue < 0 or p_revenue > 1000000000 then
    raise exception 'That number does not look right.';
  end if;

  insert into client_business_revenue (client_id, month, revenue)
  values (cid, m, round(p_revenue, 2))
  on conflict (client_id, month) do update
    set revenue = excluded.revenue, updated_at = now();

  return jsonb_build_object('month', m, 'revenue', round(p_revenue, 2));
end $$;

revoke all on function public.client_business_revenue_save(text, date, numeric) from public;
grant execute on function public.client_business_revenue_save(text, date, numeric) to anon, authenticated;
