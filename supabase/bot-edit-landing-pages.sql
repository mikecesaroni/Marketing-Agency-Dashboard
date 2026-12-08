-- Bot door: a tick for adding and editing a client's landing pages,
-- and the primary flag those writes use.
--
-- add_landing_page and update_landing_page write landing_pages, the same
-- table Content > Landing pages writes. primary true sets is_primary and
-- clears it on the other rows for that client. Publish already prefers a
-- marked row. The tick lives in act_limits. Full access turns every you_may
-- on except the full EIN, so it includes this one. This does not grant the
-- door a new way in: the door already uses the service role, and this
-- function only changes a Bot key's ticks.
--
-- Kept as its own function so a page that has not run this file can still
-- save the other ticks. Run this whole file in the SQL editor before
-- deploying the Bot door that reads is_primary. Safe to run more than once.

alter table public.landing_pages
  add column if not exists is_primary boolean not null default false;

create unique index if not exists landing_pages_one_primary
  on public.landing_pages (client_id)
  where is_primary;

create or replace function public.bot_edit_landing_pages_set(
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
    raise exception 'Let this Bot act on its own first. Editing landing pages is an extra on top of that.';
  end if;
  v_limits := coalesce(k.act_limits, '{}'::jsonb) || jsonb_build_object('edit_landing_pages', coalesce(p_on, false));
  update public.bot_keys
     set act_limits = v_limits,
         can_act_by = nullif(coalesce(auth.jwt()->>'email', ''), ''),
         can_act_at = now()
   where id = p_id;
  return v_limits;
end $$;

revoke all on function public.bot_edit_landing_pages_set(uuid, boolean) from public, anon;
grant execute on function public.bot_edit_landing_pages_set(uuid, boolean) to authenticated;
