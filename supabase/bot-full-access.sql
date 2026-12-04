-- Bot full access: one tick that turns every permission on.
--
-- 2026-12-04: "lets get full access to the crm. i dont wanna have to keep
-- checking new stuff. just give it full access."
--
-- The tick lives in the key's act_limits, the same place as the Google Ads,
-- trial ad set and lead form ticks (supabase/bot-hands.sql,
-- supabase/bot-lead-forms.sql). This does not add a column.
--
-- Full access means the key may act on its own. The you_may switches only
-- work with acting on, so turning this on sets can_act as well. Turning it
-- off clears only this tick and leaves acting, and the other ticks, as they
-- were. The limits (budget ceiling, raise percent, changes a day, trial ad
-- set and lead form caps) are not touched.
--
-- Turning hands off already replaces act_limits with the budget limits only
-- (bot_hands_set, the branch that does not keep the old jsonb), so this tick
-- goes with the others. Run that file first if it is not already in.
--
-- The door reads the tick in one place (handsPowers in
-- supabase/functions/bot-door/handsActions.js). A permission added later is
-- covered there, with no change to this function.
--
-- Who turned it on or off is kept the same way as the other ticks: can_act_by
-- and can_act_at, shown on the Team page under the key.
--
-- Run this whole file in the SQL editor. Safe to run more than once.

create or replace function public.bot_full_access_set(
  p_id uuid,
  p_on boolean
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  k record;
  v_on boolean;
  v_act boolean;
  v_limits jsonb;
begin
  if not public.is_admin() then
    raise exception 'Only an admin can change what a Bot may do.';
  end if;
  select b.id, b.act_limits, b.revoked_at, b.can_act into k from public.bot_keys b where b.id = p_id;
  if k.id is null or k.revoked_at is not null then
    raise exception 'That Bot key is not open.';
  end if;
  v_on := coalesce(p_on, false);
  -- On: the key may act, because the permissions only work then.
  -- Off: acting stays as it was. Back to proposing only is the hands switch.
  v_act := v_on or coalesce(k.can_act, false);
  v_limits := coalesce(k.act_limits, '{}'::jsonb) || jsonb_build_object('full_access', v_on);
  update public.bot_keys
     set can_act = v_act,
         act_limits = v_limits,
         can_act_by = nullif(coalesce(auth.jwt()->>'email', ''), ''),
         can_act_at = now()
   where id = p_id;
  return jsonb_build_object('can_act', v_act, 'full_access', v_on, 'limits', v_limits);
end $$;
revoke all on function public.bot_full_access_set(uuid, boolean) from public, anon;
grant execute on function public.bot_full_access_set(uuid, boolean) to authenticated;
