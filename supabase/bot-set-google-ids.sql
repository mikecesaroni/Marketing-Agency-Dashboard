-- Bot door: a tick for saving a Google Ads or Local Services customer id.
--
-- set_google_customer_id writes the same client columns a person saves
-- (google_ads_customer_id, google_ads_extra_customer_ids, or
-- lsa_customer_id). It needs this tick, or Full access (which turns every
-- you_may on except the full EIN). The tick lives in act_limits, the same
-- place as the other switches. This does not add a column.
--
-- Kept as its own function so a page that has not run this file can still
-- save the other ticks. Run this whole file in the SQL editor. Safe to run
-- more than once.

create or replace function public.bot_set_google_ids_set(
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
    raise exception 'Let this Bot act on its own first. Saving a Google customer id is an extra on top of that.';
  end if;
  v_limits := coalesce(k.act_limits, '{}'::jsonb) || jsonb_build_object('set_google_ids', coalesce(p_on, false));
  update public.bot_keys
     set act_limits = v_limits,
         can_act_by = nullif(coalesce(auth.jwt()->>'email', ''), ''),
         can_act_at = now()
   where id = p_id;
  return v_limits;
end $$;

revoke all on function public.bot_set_google_ids_set(uuid, boolean) from public, anon;
grant execute on function public.bot_set_google_ids_set(uuid, boolean) to authenticated;
