-- GoHighLevel build queue.
--
-- The CRM is not connected to GoHighLevel. When a client's intake form or
-- the GHL registration section (?form=ghl) is submitted, one job is queued
-- for the GoHighLevel Specialist. A second submit reuses that job. The
-- answers stay in ghl_setup. This table is the status, the owner, and the
-- sub-account location id.
--
-- Marking it built is what the onboarding stage reads (src/lib/onboardingStage.js).
-- Claiming it is "in progress", which is the Building stage. Nothing here
-- emails or texts a client. The only message is the internal Slack channel
-- the CRM already uses (public.slack_webhook), and that message is labels
-- plus a CRM link. No answer, token, EIN or login is posted.
--
-- Additive. Safe to run again. Does not walk existing clients: a job starts
-- the next time a form is submitted. Run the whole file in the SQL editor.
-- The site deploys on merge. The Bot door pin is a separate deploy after
-- this commit is on the branch (docs/bot-door.md).

create extension if not exists pg_net;

-- The contact title is part of the packet. intake-v2 adds it too; this
-- keeps the labels function safe if this file is run on its own.
alter table public.ghl_setup add column if not exists authorized_rep_title text;

-- 1. One job per client.
create table if not exists public.ghl_build_jobs (
  client_id uuid primary key references public.clients(id) on delete cascade,
  status text not null default 'queued',
  blocked_reason text,
  owner text,
  location_id text,
  snapshot_name text not null default 'WC Master Home Service v1 (Dec 2026)',
  source text not null,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  built_at timestamptz,
  blocked_at timestamptz,
  updated_at timestamptz not null default now(),
  slack_posted_at timestamptz,
  constraint ghl_build_jobs_status check (status in ('queued', 'in_progress', 'built', 'blocked')),
  constraint ghl_build_jobs_source check (source in ('intake', 'ghl')),
  constraint ghl_build_jobs_reason check (
    status <> 'blocked'
    or (blocked_reason is not null and char_length(btrim(blocked_reason)) between 3 and 500)
  ),
  constraint ghl_build_jobs_location check (
    location_id is null or location_id ~ '^[A-Za-z0-9]{8,40}$'
  ),
  constraint ghl_build_jobs_no_secret check (
    not public.call_sheet_rejects_secret(blocked_reason)
    and not public.call_sheet_rejects_secret(owner)
    and not public.call_sheet_rejects_secret(location_id)
  )
);

comment on table public.ghl_build_jobs is
  'One GoHighLevel sub-account build per client. Queued when the intake or the GHL registration form is submitted. Answers stay in ghl_setup.';

-- 2. Every change. The enqueue, a person, a Bot, and a put-back each write one row.
create table if not exists public.ghl_build_events (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  from_status text,
  to_status text not null,
  reason text,
  actor text,
  location_id text,
  source text not null,
  at timestamptz not null default now(),
  constraint ghl_build_events_status check (
    (from_status is null or from_status in ('queued', 'in_progress', 'built', 'blocked'))
    and to_status in ('queued', 'in_progress', 'built', 'blocked')
  ),
  constraint ghl_build_events_source check (source in ('intake', 'ghl', 'staff', 'bot', 'restore')),
  constraint ghl_build_events_no_secret check (
    not public.call_sheet_rejects_secret(reason)
    and not public.call_sheet_rejects_secret(actor)
    and not public.call_sheet_rejects_secret(location_id)
  )
);

comment on table public.ghl_build_events is
  'When a GHL build job changed status. Nothing here is sent to the client.';

create index if not exists ghl_build_events_client_idx
  on public.ghl_build_events (client_id, at desc);

alter table public.ghl_build_jobs enable row level security;
alter table public.ghl_build_events enable row level security;

revoke all on table public.ghl_build_jobs from public, anon;
revoke all on table public.ghl_build_events from public, anon;

grant select on table public.ghl_build_jobs to authenticated;
grant select on table public.ghl_build_events to authenticated;

drop policy if exists ghl_build_jobs_read on public.ghl_build_jobs;
create policy ghl_build_jobs_read on public.ghl_build_jobs
  for select to authenticated using (true);

drop policy if exists ghl_build_events_read on public.ghl_build_events;
create policy ghl_build_events_read on public.ghl_build_events
  for select to authenticated using (true);

revoke truncate, references, trigger on table public.ghl_build_jobs from authenticated, anon;
revoke truncate, references, trigger on table public.ghl_build_events from authenticated, anon;

-- The digest kind list gains one value so this post is not mixed into "Form in".
alter table public.team_digests drop constraint if exists team_digests_kind_check;
alter table public.team_digests add constraint team_digests_kind_check
  check (kind in ('brief', 'alerts', 'test', 'client', 'account', 'form', 'task', 'note', 'publish', 'drive', 'ghl'));

-- Labels only. A filled EIN becomes the words "tax id". The digits are not returned.
create or replace function public.ghl_build_labels(p_client_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  s public.ghl_setup%rowtype;
  ready text[] := array[]::text[];
  missing text[] := array[]::text[];
begin
  select * into s from public.ghl_setup where client_id = p_client_id;
  -- array_append, not ||. `ready || 'legal name'` is read as an array
  -- literal and throws 22P02 (malformed array literal). The submit trigger
  -- used to swallow that, so the form saved and no job was queued.
  if nullif(btrim(s.legal_business_name), '') is not null then ready := array_append(ready, 'legal name'); else missing := array_append(missing, 'legal name'); end if;
  if nullif(btrim(s.business_address), '') is not null then ready := array_append(ready, 'street'); else missing := array_append(missing, 'street'); end if;
  if nullif(btrim(s.business_city), '') is not null then ready := array_append(ready, 'city'); else missing := array_append(missing, 'city'); end if;
  if nullif(btrim(s.business_state), '') is not null then ready := array_append(ready, 'state'); else missing := array_append(missing, 'state'); end if;
  if nullif(btrim(s.business_postal_code), '') is not null then ready := array_append(ready, 'ZIP'); else missing := array_append(missing, 'ZIP'); end if;
  if nullif(btrim(s.timezone), '') is not null then ready := array_append(ready, 'time zone'); else missing := array_append(missing, 'time zone'); end if;
  if nullif(btrim(s.main_phone), '') is not null then ready := array_append(ready, 'main phone'); else missing := array_append(missing, 'main phone'); end if;
  if nullif(btrim(s.support_email), '') is not null then ready := array_append(ready, 'email'); else missing := array_append(missing, 'email'); end if;
  if nullif(btrim(s.ein), '') is not null then ready := array_append(ready, 'tax id'); else missing := array_append(missing, 'tax id'); end if;
  if nullif(btrim(s.business_entity_type), '') is not null then ready := array_append(ready, 'business type'); else missing := array_append(missing, 'business type'); end if;
  if nullif(btrim(s.website_url), '') is not null then ready := array_append(ready, 'website'); else missing := array_append(missing, 'website'); end if;
  if nullif(btrim(s.privacy_policy_url), '') is not null then ready := array_append(ready, 'privacy page'); else missing := array_append(missing, 'privacy page'); end if;
  if nullif(btrim(s.terms_url), '') is not null then ready := array_append(ready, 'terms page'); else missing := array_append(missing, 'terms page'); end if;
  if nullif(btrim(s.authorized_rep_name), '') is not null then ready := array_append(ready, 'authorized contact'); else missing := array_append(missing, 'authorized contact'); end if;
  if nullif(btrim(s.authorized_rep_title), '') is not null then ready := array_append(ready, 'contact title'); else missing := array_append(missing, 'contact title'); end if;
  if nullif(btrim(s.authorized_rep_email), '') is not null then ready := array_append(ready, 'contact email'); else missing := array_append(missing, 'contact email'); end if;
  if nullif(btrim(s.authorized_rep_phone), '') is not null then ready := array_append(ready, 'contact phone'); else missing := array_append(missing, 'contact phone'); end if;
  if nullif(btrim(s.preferred_area_code), '') is not null then ready := array_append(ready, 'area code'); else missing := array_append(missing, 'area code'); end if;
  if nullif(btrim(s.booking_url), '') is not null then ready := array_append(ready, 'booking link'); else missing := array_append(missing, 'booking link'); end if;
  if nullif(btrim(s.review_link), '') is not null then ready := array_append(ready, 'review link'); else missing := array_append(missing, 'review link'); end if;
  if nullif(btrim(s.service_area), '') is not null then ready := array_append(ready, 'service area'); else missing := array_append(missing, 'service area'); end if;
  if nullif(btrim(s.sms_opt_in_method), '') is not null then ready := array_append(ready, 'opt-in method'); else missing := array_append(missing, 'opt-in method'); end if;
  return jsonb_build_object('ready', array_to_string(ready, ', '), 'missing', array_to_string(missing, ', '));
end $$;

revoke all on function public.ghl_build_labels(uuid) from public, anon, authenticated;

-- Staff (and the service role) move a job. A Bot uses the door, which writes
-- bot_actions itself and follows the same statuses. This does not send to a client.
create or replace function public.ghl_build_apply(
  p_client_id uuid,
  p_do text,
  p_reason text default null,
  p_location_id text default null,
  p_actor text default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  j public.ghl_build_jobs%rowtype;
  v_actor text;
  v_status text;
  v_owner text;
  v_reason text;
  v_location text;
  v_step text;
  v_now timestamptz := now();
begin
  if coalesce(auth.role(), '') <> 'service_role' and auth.uid() is null then
    raise exception 'Sign in to update a GHL job.';
  end if;
  if public.call_sheet_rejects_secret(p_reason)
     or public.call_sheet_rejects_secret(p_actor)
     or public.call_sheet_rejects_secret(p_location_id) then
    raise exception 'That looks like a password or code. Leave it out.';
  end if;
  if exists (select 1 from public.clients c where c.id = p_client_id and c.archived is true) then
    raise exception 'That client is archived.';
  end if;
  select * into j from public.ghl_build_jobs where client_id = p_client_id;
  if j.client_id is null then
    raise exception 'No GHL build job for that client.';
  end if;

  v_actor := nullif(btrim(coalesce(p_actor, auth.jwt()->>'email', '')), '');
  v_actor := nullif(regexp_replace(coalesce(v_actor, ''), '\m\d{2}-?\d{7}\M', '', 'g'), '');
  v_location := nullif(btrim(coalesce(p_location_id, '')), '');
  if v_location is not null and v_location !~ '^[A-Za-z0-9]{8,40}$' then
    raise exception 'The location id should be the GoHighLevel location id, letters and numbers only.';
  end if;
  v_reason := nullif(btrim(regexp_replace(coalesce(p_reason, ''), '\m\d{2}-?\d{7}\M', '', 'g')), '');

  if p_do = 'claim' then
    if j.status = 'in_progress' and j.owner is not distinct from coalesce(v_actor, 'GoHighLevel Specialist') then
      return jsonb_build_object('already', true, 'status', j.status, 'owner', j.owner, 'location_id', j.location_id);
    end if;
    v_status := 'in_progress';
    v_owner := coalesce(v_actor, 'GoHighLevel Specialist');
    v_reason := null;
    v_location := j.location_id;
    v_step := 'in_progress';
  elsif p_do = 'built' then
    v_location := coalesce(v_location, j.location_id);
    if j.status = 'built' and j.location_id is not distinct from v_location then
      return jsonb_build_object('already', true, 'status', j.status, 'location_id', j.location_id);
    end if;
    v_status := 'built';
    v_owner := coalesce(j.owner, v_actor);
    v_reason := null;
    v_step := 'done';
  elsif p_do = 'blocked' then
    if v_reason is null or char_length(v_reason) < 3 or char_length(v_reason) > 500 then
      raise exception 'Say why it is blocked, in a few words.';
    end if;
    if j.status = 'blocked' and btrim(j.blocked_reason) = v_reason then
      return jsonb_build_object('already', true, 'status', j.status, 'blocked_reason', j.blocked_reason);
    end if;
    v_status := 'blocked';
    v_owner := coalesce(j.owner, v_actor);
    v_location := j.location_id;
    v_step := 'todo';
  elsif p_do = 'location' then
    if v_location is null then
      raise exception 'A location id is needed.';
    end if;
    if j.location_id is not distinct from v_location then
      return jsonb_build_object('already', true, 'status', j.status, 'location_id', j.location_id);
    end if;
    v_status := j.status;
    v_owner := j.owner;
    v_reason := case when j.status = 'blocked' then j.blocked_reason else null end;
    v_step := null;
  else
    raise exception 'do has to be claim, built, blocked or location.';
  end if;

  update public.ghl_build_jobs set
    status = v_status,
    owner = v_owner,
    blocked_reason = v_reason,
    location_id = v_location,
    started_at = case when v_status = 'in_progress' then coalesce(started_at, v_now) else started_at end,
    built_at = case when v_status = 'built' then coalesce(built_at, v_now) else built_at end,
    blocked_at = case when v_status = 'blocked' then v_now else blocked_at end,
    updated_at = v_now
  where client_id = p_client_id;

  insert into public.ghl_build_events (client_id, from_status, to_status, reason, actor, location_id, source)
  values (p_client_id, j.status, v_status, v_reason, v_actor, v_location, 'staff');

  if v_step is not null then
    update public.client_onboarding_steps
       set status = v_step
     where client_id = p_client_id
       and step_key = 'ghl'
       and status is distinct from v_step;
  end if;

  return jsonb_build_object(
    'status', v_status,
    'owner', v_owner,
    'blocked_reason', v_reason,
    'location_id', v_location,
    'step', v_step
  );
end $$;

revoke all on function public.ghl_build_apply(uuid, text, text, text, text) from public, anon;
grant execute on function public.ghl_build_apply(uuid, text, text, text, text) to authenticated, service_role;

-- Put a Bot's change back. The Team page sends the previous status.
create or replace function public.ghl_build_restore(
  p_client_id uuid,
  p_status text,
  p_owner text default null,
  p_reason text default null,
  p_location_id text default null,
  p_step_status text default null,
  p_expect_status text default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  j public.ghl_build_jobs%rowtype;
  v_actor text;
  v_reason text;
  v_location text;
  v_now timestamptz := now();
begin
  if auth.uid() is null then
    raise exception 'Sign in to put a GHL job back.';
  end if;
  if p_status is null or p_status not in ('queued', 'in_progress', 'built', 'blocked') then
    raise exception 'That status cannot be restored.';
  end if;
  if public.call_sheet_rejects_secret(p_reason)
     or public.call_sheet_rejects_secret(p_owner)
     or public.call_sheet_rejects_secret(p_location_id) then
    raise exception 'That looks like a password or code. Leave it out.';
  end if;
  select * into j from public.ghl_build_jobs where client_id = p_client_id;
  if j.client_id is null then
    raise exception 'No GHL build job for that client.';
  end if;
  if p_expect_status is not null and j.status is distinct from p_expect_status then
    raise exception 'That job has moved on. Put back the latest change instead.';
  end if;
  v_actor := nullif(btrim(coalesce(auth.jwt()->>'email', '')), '');
  v_reason := nullif(btrim(coalesce(p_reason, '')), '');
  v_location := nullif(btrim(coalesce(p_location_id, '')), '');
  if p_status = 'blocked' and (v_reason is null or char_length(v_reason) < 3) then
    raise exception 'Say why it is blocked, in a few words.';
  end if;
  if p_status <> 'blocked' then
    v_reason := null;
  end if;
  if v_location is not null and v_location !~ '^[A-Za-z0-9]{8,40}$' then
    v_location := null;
  end if;

  update public.ghl_build_jobs set
    status = p_status,
    owner = nullif(btrim(coalesce(p_owner, '')), ''),
    blocked_reason = v_reason,
    location_id = v_location,
    updated_at = v_now
  where client_id = p_client_id;

  insert into public.ghl_build_events (client_id, from_status, to_status, reason, actor, location_id, source)
  values (p_client_id, j.status, p_status, v_reason, v_actor, v_location, 'restore');

  if p_step_status in ('todo', 'in_progress', 'review', 'done') then
    update public.client_onboarding_steps
       set status = p_step_status
     where client_id = p_client_id
       and step_key = 'ghl'
       and status is distinct from p_step_status;
  end if;

  return jsonb_build_object('status', p_status);
end $$;

revoke all on function public.ghl_build_restore(uuid, text, text, text, text, text, text) from public, anon;
grant execute on function public.ghl_build_restore(uuid, text, text, text, text, text, text) to authenticated;

-- The Team page tick. Full access turns the switch on without this row.
-- Kept as its own function so the other ticks still save if this file is new.
create or replace function public.bot_ghl_job_set(p_id uuid, p_on boolean)
returns jsonb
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
    raise exception 'Let this Bot act on its own first. The GHL queue is an extra on top of that.';
  end if;
  v_limits := coalesce(k.act_limits, '{}'::jsonb) || jsonb_build_object('ghl_job', coalesce(p_on, false));
  update public.bot_keys
     set act_limits = v_limits,
         can_act_by = nullif(coalesce(auth.jwt()->>'email', ''), ''),
         can_act_at = now()
   where id = p_id;
  return v_limits;
end $$;

revoke all on function public.bot_ghl_job_set(uuid, boolean) from public, anon;
grant execute on function public.bot_ghl_job_set(uuid, boolean) to authenticated;

-- First time the intake or the GHL registration form is submitted: queue one
-- job and tell the internal channel. A later save does not queue again and
-- does not post again. A failure here does not undo the form.
create or replace function public.ghl_build_on_submit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_source text;
  v_name text;
  v_plan text;
  v_archived boolean;
  v_labels jsonb;
  v_line text;
  v_hook text;
  v_rid bigint;
  v_why text;
  v_posted boolean := false;
  v_client uuid;
begin
  begin
    if new.client_id is null or coalesce(new.revoked, false) then
      return new;
    end if;
    if tg_op = 'INSERT' then
      if new.intake_submitted_at is not null then
        v_source := 'intake';
      elsif new.ghl_submitted_at is not null then
        v_source := 'ghl';
      end if;
    else
      if old.intake_submitted_at is null and new.intake_submitted_at is not null then
        v_source := 'intake';
      elsif old.ghl_submitted_at is null and new.ghl_submitted_at is not null then
        v_source := 'ghl';
      end if;
    end if;
    if v_source is null then
      return new;
    end if;

    select c.name, c.archived,
      case
        when c.foundation is true then 'The Foundation'
        when c.tier = 1 then '$1,500 plan'
        when c.tier = 2 then 'Meta and Google'
        when c.tier = 3 then '$3,500 plan'
        else 'No plan yet'
      end
      into v_name, v_archived, v_plan
    from public.clients c
    where c.id = new.client_id;

    if v_name is null or v_archived is true then
      return new;
    end if;

    insert into public.ghl_build_jobs (client_id, status, source, snapshot_name)
    values (new.client_id, 'queued', v_source, 'WC Master Home Service v1 (Dec 2026)')
    on conflict (client_id) do nothing
    returning client_id into v_client;

    if v_client is null then
      return new;
    end if;

    insert into public.ghl_build_events (client_id, from_status, to_status, actor, source)
    values (v_client, null, 'queued', 'CRM', v_source);

    v_name := replace(replace(replace(coalesce(v_name, 'A client'), '&', '&amp;'), '<', '&lt;'), '>', '&gt;');
    v_name := regexp_replace(v_name, '\m\d{2}-?\d{7}\M', '', 'g');
    v_labels := public.ghl_build_labels(v_client);
    v_line := ':hammer_and_wrench: *GHL build packet ready*' || chr(10)
      || '*' || v_name || '* · ' || coalesce(v_plan, 'No plan yet') || chr(10)
      || 'From the ' || case when v_source = 'ghl' then 'GHL registration' else 'intake form' end
      || '. Snapshot: WC Master Home Service v1 (Dec 2026)' || chr(10)
      || 'Ready: ' || coalesce(nullif(v_labels->>'ready', ''), 'nothing yet') || chr(10)
      || 'Missing: ' || coalesce(nullif(v_labels->>'missing', ''), 'nothing') || chr(10)
      || '<https://crm.workingclassgroup.com/client/' || v_client::text || '|Open in the CRM>';

    v_hook := public.slack_webhook();
    if v_hook is null or btrim(v_hook) = '' then
      v_why := 'Slack is not connected';
    else
      begin
        select net.http_post(
          url := v_hook,
          headers := '{"Content-Type":"application/json"}'::jsonb,
          body := jsonb_build_object('text', v_line),
          timeout_milliseconds := 30000
        ) into v_rid;
        v_posted := true;
        update public.ghl_build_jobs set slack_posted_at = now() where client_id = v_client;
      exception when others then
        v_why := sqlerrm;
      end;
    end if;

    insert into public.team_digests (day, kind, status, reason, slack_status, subject, model)
    values (
      (now() at time zone 'America/New_York')::date,
      'ghl',
      case when v_posted then 'sent' when v_why = 'Slack is not connected' then 'ready' else 'failed' end,
      v_why,
      case when v_posted then 'sent' when v_why = 'Slack is not connected' then 'off' else 'failed' end,
      'ghl-build:' || v_client::text,
      jsonb_build_object(
        'text', v_line,
        'client', jsonb_build_object('id', v_client, 'name', v_name),
        'source', v_source,
        'ready', v_labels->'ready',
        'missing', v_labels->'missing'
      )
    );
  exception when others then
    raise warning 'ghl_build_on_submit failed: %', sqlerrm;
  end;
  return new;
end $$;

revoke all on function public.ghl_build_on_submit() from public, anon;
grant execute on function public.ghl_build_on_submit() to authenticated, service_role;

do $$
begin
  if not exists (
    select 1 from pg_trigger
    where tgname = 'ghl_build_on_submit'
      and tgrelid = 'public.onboarding_links'::regclass
      and not tgisinternal
  ) then
    create trigger ghl_build_on_submit
      after insert or update of intake_submitted_at, ghl_submitted_at
      on public.onboarding_links
      for each row execute function public.ghl_build_on_submit();
  end if;
end $$;
