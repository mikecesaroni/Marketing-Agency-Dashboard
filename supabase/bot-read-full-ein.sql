-- Bot door: a tick for reading a client's full EIN.
--
-- 2026-12-07: ghl_setup hands a Bot the GoHighLevel setup form. The EIN
-- comes back as the last 4 digits unless the call also passes a2p_prep and
-- this tick is on.
--
-- The tick lives in the key's act_limits, the same place as the other
-- you_may switches (supabase/bot-hands.sql). This does not add a column.
-- It is off until an admin ticks "See full EIN (A2P prep)" on the Team
-- page, and only on a key that may already act.
--
-- Full access turns every other you_may switch on. This one it does not.
-- The shared Bots' key has Full access, so the full EIN stays off until
-- this tick is stored on the key (handsPowers leaves read_full_ein out of
-- that expansion). Turning hands off already replaces act_limits with the
-- budget limits only, so this tick goes with them.
--
-- The other bot_powers functions are left as they are, so a page that does
-- not know about this tick can still save the others. Run this whole file
-- in the SQL editor. Safe to run more than once.

create or replace function public.bot_read_full_ein_set(
  p_id uuid,
  p_on boolean
) returns jsonb
language plpgsql security definer set search_path = '' as $$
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
    raise exception 'Let this Bot act on its own first. Seeing the full EIN is an extra on top of that.';
  end if;
  v_limits := coalesce(k.act_limits, '{}'::jsonb) || jsonb_build_object('read_full_ein', coalesce(p_on, false));
  update public.bot_keys
     set act_limits = v_limits,
         can_act_by = nullif(coalesce(auth.jwt()->>'email', ''), ''),
         can_act_at = now()
   where id = p_id;
  return v_limits;
end $$;
revoke all on function public.bot_read_full_ein_set(uuid, boolean) from public, anon;
grant execute on function public.bot_read_full_ein_set(uuid, boolean) to authenticated;
