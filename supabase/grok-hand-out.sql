-- Grok hands out a roadmap the moment it has been emailed (2026-12-04).
-- Applied live as the migration grok_hand_out.
--
-- "How do I link the Grok API to the CRM. I have the Grok API key."
--
-- With the agency's xAI key saved in Supabase (the secret XAI_API_KEY), the
-- grok-hand-out function asks Grok who should do each step of a roadmap and
-- hands the steps out as tasks (supabase/functions/grok-hand-out). This is
-- what calls it: a roadmap has just been emailed, so it exists and is ready.
--
-- The call carries the id of that send and nothing else. The function checks
-- it is a send that went, in the last day, before it does anything. With no
-- key saved the function does nothing and says so; nothing is posted.
--
-- A trigger can never fail an email: anything that goes wrong in it is
-- swallowed.

create or replace function public.grok_hand_out_on_roadmap() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  base text;
begin
  begin
    if new.status <> 'sent' then
      return new;
    end if;
    if tg_op = 'UPDATE' and old.status is not distinct from new.status then
      return new;
    end if;
    base := public.functions_url();
    if base is not null then
      perform net.http_post(
        url := base || '/grok-hand-out',
        headers := '{"Content-Type":"application/json"}'::jsonb,
        body := jsonb_build_object('email_id', new.id::text),
        timeout_milliseconds := 150000
      );
    end if;
  exception when others then
    -- The email went either way.
    null;
  end;
  return new;
end $$;
revoke all on function public.grok_hand_out_on_roadmap() from public, anon, authenticated;

do $$
begin
  if not exists (
    select 1 from pg_trigger
    where tgname = 'grok_hand_out_on_roadmap' and tgrelid = 'public.roadmap_emails'::regclass and not tgisinternal
  ) then
    create trigger grok_hand_out_on_roadmap
      after insert or update of status on public.roadmap_emails
      for each row execute function public.grok_hand_out_on_roadmap();
  end if;
end $$;
