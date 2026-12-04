-- Bot lead forms: a third tick, on a key whose hands are already on.
--
-- 2026-12-04: bots need to build Meta instant forms. Reading forms and intake
-- answers, and a dry run of a new form, work with any open key. Creating one
-- does not, until an admin ticks "Make lead forms" on the Team page.
--
-- The tick lives in the key's act_limits, the same place as the Google Ads
-- and trial ad set ticks (supabase/bot-hands.sql). This does not add a
-- column. Turning hands off already replaces act_limits with the budget
-- limits only, so this tick goes with them.
--
-- The five-argument bot_powers_set is left as it is, so a page that does not
-- know about this tick can still save the other two. Run this whole file in
-- the SQL editor. Safe to run more than once.

create or replace function public.bot_lead_forms_set(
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
    raise exception 'Let this Bot act on its own first. Making lead forms is an extra on top of that.';
  end if;
  v_limits := coalesce(k.act_limits, '{}'::jsonb) || jsonb_build_object('lead_forms', coalesce(p_on, false));
  update public.bot_keys
     set act_limits = v_limits,
         can_act_by = nullif(coalesce(auth.jwt()->>'email', ''), ''),
         can_act_at = now()
   where id = p_id;
  return v_limits;
end $$;
revoke all on function public.bot_lead_forms_set(uuid, boolean) from public, anon;
grant execute on function public.bot_lead_forms_set(uuid, boolean) to authenticated;
