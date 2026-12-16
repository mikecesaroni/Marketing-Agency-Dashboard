-- No GHL build job has been created.
--
-- public.ghl_build_labels did `ready := ready || 'legal name'` (and the
-- same for every other label). Postgres reads that bare string as an array
-- literal and throws 22P02, malformed array literal. public.ghl_build_on_submit
-- caught every error and did nothing, so the job insert rolled back and the
-- form save still succeeded.
--
-- This replaces those two functions. It does not write any rows, and it does
-- not change who can run them or row level security. Running it again is safe.
-- Create or replace keeps the privileges already on the functions.
--
-- Run this whole file in the SQL editor. The next form submit queues a job.
-- Forms that were already submitted are left as they are.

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
