-- The 90-day roadmap, emailed to the client by itself (2026-12-04). Applied
-- live as the migration roadmap_email.
--
-- "Make it so it automatically emails it to the client after it's made."
--
-- The moment a client's onboarding form is sent in, the database calls the
-- roadmap-email function (supabase/functions/roadmap-email) with the form's
-- own token. The function builds the roadmap from their answers, draws the
-- PDF and emails it to the address on their form. Somebody on the team can
-- send it again from the roadmap card on the client's page.
--
-- 1. roadmap_emails: every attempt and how it ended. The card reads it, and
--    the team's channel is told from it (4).
-- 2. functions_url(): where this project's functions live, kept in settings
--    so the address is not written in this file.
-- 3. The trigger on onboarding_links that makes the call.
-- 4. The trigger on roadmap_emails that tells the team's channel.
--
-- IT CAN NEVER FAIL A FORM. Everything a trigger does here is inside a block
-- that swallows any error: the client's answers are saved whatever happens
-- to the email.

-- 1. Every attempt, and how it ended.
create table if not exists public.roadmap_emails (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  -- true: sent by itself when their form came in. false: a person pressed the button.
  auto boolean not null default false,
  status text not null default 'sending' check (status in ('sending', 'sent', 'skipped', 'failed')),
  -- The mail service's id for a sent one; else why it was skipped or failed.
  detail text,
  to_email text,
  score integer,
  -- Who pressed the button, for a send that was not automatic.
  sent_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- THE FORM'S OWN SEND HAPPENS ONCE: one automatic row per client, tried
-- again in place until it has been sent.
create unique index if not exists roadmap_emails_one_auto on public.roadmap_emails (client_id) where auto;
create index if not exists roadmap_emails_client on public.roadmap_emails (client_id, created_at desc);

alter table public.roadmap_emails enable row level security;
-- The team reads it. Only the function writes it (the service key).
do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'roadmap_emails' and policyname = 'roadmap_emails_read') then
    create policy roadmap_emails_read on public.roadmap_emails for select to authenticated using (true);
  end if;
end $$;

-- 2. Where the functions live: app_settings.functions_url, something like
--    https://<PROJECT_REF>.supabase.co/functions/v1 (set once, by hand).
create or replace function public.functions_url() returns text
language sql stable security definer set search_path = '' as $$
  select nullif(rtrim(btrim(value), '/'), '') from public.app_settings where key = 'functions_url'
$$;
revoke all on function public.functions_url() from public, anon, authenticated;

-- 3. A form has been sent in: ask the function to email the roadmap. It is
--    asked on every send-in and answers "already emailed" after the first,
--    so a form that came in short of answers is picked up when it is sent
--    in again complete.
create or replace function public.roadmap_email_on_form() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  base text;
begin
  begin
    if new.intake_submitted_at is not null
       and new.intake_submitted_at is distinct from old.intake_submitted_at
       and coalesce(new.revoked, false) = false then
      base := public.functions_url();
      if base is not null then
        perform net.http_post(
          url := base || '/roadmap-email',
          headers := '{"Content-Type":"application/json"}'::jsonb,
          body := jsonb_build_object('token', new.token::text),
          timeout_milliseconds := 60000
        );
      end if;
    end if;
  exception when others then
    -- The form is saved either way.
    null;
  end;
  return new;
end $$;
revoke all on function public.roadmap_email_on_form() from public, anon, authenticated;

do $$
begin
  if not exists (
    select 1 from pg_trigger
    where tgname = 'roadmap_email_on_form' and tgrelid = 'public.onboarding_links'::regclass and not tgisinternal
  ) then
    create trigger roadmap_email_on_form
      after update of intake_submitted_at on public.onboarding_links
      for each row execute function public.roadmap_email_on_form();
  end if;
end $$;

-- 4. The team's channel hears how it went: sent (and to whom it was not
--    their doing, by whom), or that the automatic one could not go and why,
--    so somebody can send it from the client's page. Each outcome once.
create or replace function public.roadmap_email_note() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  cname text;
  subj text;
  line text;
  hook text;
  posted boolean := false;
  why text;
  rid bigint;
begin
  begin
    if new.status not in ('sent', 'skipped', 'failed') then
      return new;
    end if;
    if tg_op = 'UPDATE' and old.status is not distinct from new.status then
      return new;
    end if;
    -- A person who pressed the button saw what happened on their own screen.
    if new.status <> 'sent' and not new.auto then
      return new;
    end if;
    subj := 'roadmap-email:' || new.id::text || ':' || new.status;
    if exists (select 1 from public.team_digests d where d.kind = 'client' and d.subject = subj) then
      return new;
    end if;

    select c.name into cname from public.clients c where c.id = new.client_id;
    cname := replace(replace(replace(coalesce(nullif(btrim(cname), ''), 'A client'), '&', '&amp;'), '<', '&lt;'), '>', '&gt;');

    if new.status = 'sent' then
      line := ':world_map: *Roadmap sent*' || chr(10) || '*' || cname || '* was emailed their 90-day roadmap'
        || case when new.auto then ' when their form came in' when nullif(btrim(coalesce(new.sent_by, '')), '') is not null then ' by ' || new.sent_by else '' end
        || case when new.score is not null then ' · ' || new.score::text || ' out of 100' else '' end;
    else
      line := ':warning: *Roadmap not sent*' || chr(10) || '*' || cname || '* sent in their form, but their roadmap was not emailed: '
        || replace(replace(replace(left(coalesce(new.detail, 'no reason given'), 300), '&', '&amp;'), '<', '&lt;'), '>', '&gt;')
        || ' Send it from their page, under 90-day roadmap.';
    end if;

    hook := public.slack_webhook();
    if hook is null or btrim(hook) = '' then
      why := 'Slack is not connected';
    else
      begin
        select net.http_post(
          url := hook,
          headers := '{"Content-Type":"application/json"}'::jsonb,
          body := jsonb_build_object('text', line),
          timeout_milliseconds := 30000
        ) into rid;
        posted := true;
      exception when others then
        why := sqlerrm;
      end;
    end if;

    insert into public.team_digests (day, kind, status, reason, slack_status, subject, model)
    values (
      (now() at time zone 'America/New_York')::date,
      'client',
      case when posted then 'sent' when why = 'Slack is not connected' then 'ready' else 'failed' end,
      why,
      case when posted then 'sent' when why = 'Slack is not connected' then 'off' else 'failed' end,
      subj,
      jsonb_build_object('text', line, 'client', jsonb_build_object('id', new.client_id, 'name', cname), 'roadmap_email', new.status, 'auto', new.auto)
    );
  exception when others then
    -- The email went, or did not, either way.
    null;
  end;
  return new;
end $$;
revoke all on function public.roadmap_email_note() from public, anon, authenticated;

do $$
begin
  if not exists (
    select 1 from pg_trigger
    where tgname = 'roadmap_email_note' and tgrelid = 'public.roadmap_emails'::regclass and not tgisinternal
  ) then
    create trigger roadmap_email_note
      after insert or update of status on public.roadmap_emails
      for each row execute function public.roadmap_email_note();
  end if;
end $$;
