-- Bot door: full Meta reins, per client, and the key switch that uses it.
--
-- A Bot may take a Meta static from the drop board through publish, make a
-- paused lead ad set, and pause or turn on an ad or an ad set, only when
-- BOTH of these are on:
--
--   clients.bot_full_meta     this client. On for every new client
--                             (2026-12-18: "make so all new clients also
--                             get full reins"). An admin can turn it off
--                             later. The Bot door cannot.
--   bot_keys.act_limits       run_meta_ads. Off until an admin ticks
--                             "Run Meta ads" on the Team page, including
--                             on a key that already has full access.
--
-- Full access turns every other you_may switch on except read_full_ein.
-- run_meta_ads is the second exception. handsPowers leaves it out of that
-- expansion, the same way it leaves read_full_ein out. Turning hands off
-- already replaces act_limits with the budget limits only, so this tick
-- goes with the others.
--
-- The column is guarded by a trigger. A new client row is accepted with
-- the column left off, so it keeps the default, true, whoever inserts it:
-- the app, a signup, onboarding, an edge function, or the service role.
-- An insert is not a change to a client who already exists, so the
-- permission check is not applied on the way in. Changing the flag on an
-- existing row is different. A signed-in admin can change it through
-- bot_full_meta_set. The database owner can change it from the SQL
-- editor, because that runs as postgres and the trigger allows it.
-- Anyone else, including the Bot door's service role, is refused. An
-- update that does not change the value is left alone, so a client form
-- that writes the row back still saves.
--
-- This file does not change the flag on any client who already exists,
-- and it does not tick the switch on any key. Existing rows were turned
-- on separately. Run this whole file in the SQL editor. Safe to run more
-- than once: the default is set to true again, and it is not put back
-- to false. Setting the default does not rewrite existing rows.
--
-- After it is in, an admin turns a client off with:
--   select public.bot_full_meta_set('<client uuid>', false);
-- and ticks a key with:
--   select public.bot_run_meta_ads_set('<key uuid>', true);

alter table public.clients
  add column if not exists bot_full_meta boolean not null default true;

-- add column does nothing once the column exists, including a default it
-- was given earlier. This is what a second run changes. It does not
-- rewrite the table and it does not change rows that are already there.
alter table public.clients
  alter column bot_full_meta set default true;

comment on column public.clients.bot_full_meta is
  'When true, a Bot key ticked for run_meta_ads may approve a static it dropped, publish it, create a paused lead ad set, and pause or turn on an ad or ad set. On for a new client. An admin can turn it off. The Bot door cannot change it.';

create or replace function public.clients_bot_full_meta_guard()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  -- A new row keeps whatever it was inserted with. Left off, the column
  -- default has already filled true, and that insert has to succeed for
  -- every role that creates a client today. Turning the flag on or off
  -- for a client who already exists is the check below.
  if tg_op = 'INSERT' then
    return new;
  end if;
  if new.bot_full_meta is not distinct from old.bot_full_meta then
    return new;
  end if;
  if public.is_admin() then
    return new;
  end if;
  -- The SQL editor and a security-definer setter run as the owner.
  -- The Bot door's service role does not.
  if current_user in ('postgres', 'supabase_admin') then
    return new;
  end if;
  raise exception 'Only an admin can turn full Meta reins on or off for a client.';
end $$;

drop trigger if exists clients_bot_full_meta_guard on public.clients;
create trigger clients_bot_full_meta_guard
  before insert or update of bot_full_meta on public.clients
  for each row execute function public.clients_bot_full_meta_guard();

create or replace function public.bot_full_meta_set(
  p_client_id uuid,
  p_on boolean
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Only an admin can change what a Bot may do.';
  end if;
  update public.clients
     set bot_full_meta = coalesce(p_on, false)
   where id = p_client_id
     and archived = false;
  if not found then
    raise exception 'That client is not active.';
  end if;
  return coalesce(p_on, false);
end $$;

revoke all on function public.bot_full_meta_set(uuid, boolean) from public, anon, service_role;
grant execute on function public.bot_full_meta_set(uuid, boolean) to authenticated;

create or replace function public.bot_run_meta_ads_set(
  p_id uuid,
  p_on boolean
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  k record;
  v_limits jsonb;
begin
  if not public.is_admin() then
    raise exception 'Only an admin can change what a Bot may do.';
  end if;
  select b.id, b.act_limits, b.revoked_at, b.can_act into k from public.bot_keys b where b.id = p_id;
  if k.id is null or k.revoked_at is not null then
    raise exception 'That Bot key is not open.';
  end if;
  if not k.can_act then
    raise exception 'Let this Bot act on its own first. Running Meta ads is an extra on top of that.';
  end if;
  v_limits := coalesce(k.act_limits, '{}'::jsonb) || jsonb_build_object('run_meta_ads', coalesce(p_on, false));
  update public.bot_keys
     set act_limits = v_limits,
         can_act_by = nullif(coalesce(auth.jwt()->>'email', ''), ''),
         can_act_at = now()
   where id = p_id;
  return v_limits;
end $$;

revoke all on function public.bot_run_meta_ads_set(uuid, boolean) from public, anon, service_role;
grant execute on function public.bot_run_meta_ads_set(uuid, boolean) to authenticated;
