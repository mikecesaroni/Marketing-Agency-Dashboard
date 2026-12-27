-- HighLevel location ids for clients with no GHL build job (2026-12-27).
--
-- The nightly call sync finds a location from ghl_build_jobs.location_id,
-- then this table, then ghl_location_tokens.location_id. The tokens table
-- cannot hold a link on its own: that secret column is NOT NULL. This table
-- holds no secret. The Bot door writes it. Signed-in team members may read
-- it. anon has no access.
--
-- Run this whole file in the SQL editor after supabase/call-leads.sql and
-- supabase/ghl-build-queue.sql. Safe to run more than once. It does not
-- delete a row.

create table if not exists public.ghl_location_links (
  client_id uuid primary key references public.clients(id) on delete cascade,
  location_id text unique not null,
  linked_by text,
  linked_at timestamptz default now(),
  constraint ghl_location_links_location check (location_id ~ '^[A-Za-z0-9]{8,40}$')
);

alter table public.ghl_location_links enable row level security;
do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'ghl_location_links' and policyname = 'ghl_location_links_read') then
    create policy ghl_location_links_read on public.ghl_location_links for select to authenticated using (true);
  end if;
end $$;
revoke all on public.ghl_location_links from public, anon;
grant select on public.ghl_location_links to authenticated;
revoke insert, update, delete on public.ghl_location_links from authenticated;

-- Put a Bot's link back. The Team page sends the previous location id, or
-- an empty string when there was none (the row is deleted). The location
-- itself in HighLevel is not touched.
create or replace function public.ghl_location_restore(
  p_client_id uuid,
  p_location_id text default null,
  p_expect_location_id text default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now text;
  v_want text := nullif(btrim(coalesce(p_location_id, '')), '');
  v_expect text := nullif(btrim(coalesce(p_expect_location_id, '')), '');
  v_other uuid;
  v_name text;
begin
  if auth.uid() is null then
    raise exception 'Sign in to put a HighLevel location link back.';
  end if;
  if p_client_id is null or not exists (select 1 from public.clients where id = p_client_id) then
    raise exception 'That client was not found.';
  end if;
  if v_want is not null and v_want !~ '^[A-Za-z0-9]{8,40}$' then
    raise exception 'location_id should be the sub-account id from HighLevel, 8 to 40 letters and numbers.';
  end if;

  select location_id into v_now from public.ghl_location_links where client_id = p_client_id;
  if v_expect is not null and v_now is distinct from v_expect then
    raise exception 'That link has moved on. Put back the latest change instead.';
  end if;
  if v_expect is null and v_now is not null then
    raise exception 'That link has moved on. Put back the latest change instead.';
  end if;

  if v_want is null then
    delete from public.ghl_location_links where client_id = p_client_id;
    return jsonb_build_object('location_id', null, 'client_id', p_client_id);
  end if;

  select l.client_id into v_other
  from public.ghl_location_links l
  where l.location_id = v_want and l.client_id is distinct from p_client_id
  limit 1;
  if v_other is null then
    select j.client_id into v_other
    from public.ghl_build_jobs j
    where j.location_id = v_want and j.client_id is distinct from p_client_id
    limit 1;
  end if;
  if v_other is null then
    select t.client_id into v_other
    from public.ghl_location_tokens t
    where t.location_id = v_want and t.client_id is distinct from p_client_id
    limit 1;
  end if;
  if v_other is not null then
    select name into v_name from public.clients where id = v_other;
    raise exception 'That location id is already linked to %.', coalesce(v_name, 'another client');
  end if;

  insert into public.ghl_location_links as t (client_id, location_id, linked_by, linked_at)
  values (p_client_id, v_want, nullif(btrim(coalesce(auth.jwt()->>'email', '')), ''), now())
  on conflict (client_id) do update
    set location_id = excluded.location_id, linked_by = excluded.linked_by, linked_at = now();
  return jsonb_build_object('location_id', v_want, 'client_id', p_client_id);
end;
$$;

revoke all on function public.ghl_location_restore(uuid, text, text) from public, anon;
grant execute on function public.ghl_location_restore(uuid, text, text) to authenticated;
