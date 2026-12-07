-- Onboarding roadmap (one setup step per team).
--
-- When a client's signup form is submitted, create that client's onboarding
-- roadmap once. A second submit, or a roadmap that is already there, does
-- nothing: no second copy, and no edit of the steps that exist. This file
-- does not walk existing clients. A client who already submitted keeps
-- whatever roadmap they have (including none). Staff create one from the
-- client page with create_onboarding_roadmap.
--
-- The form is submitted two ways, and both stamp
-- onboarding_links.intake_submitted_at:
--   the client token link, through onboarding_link_save_intake
--   a teammate, by marking the form in or by saving a link with the stamp
-- The trigger watches that stamp. It does not give anon a new way to write.
-- Anon still cannot call the creator, and cannot insert into these tables.
-- The trigger runs as its owner, the same way the video-scripts task does.
--
-- Each step has an owner (a role name, stored the way a task stores
-- assignees), a status (the task board's four), and a milestone_label: the
-- client-facing line for when the step is done.
--
-- Which steps, the same package rule as the access tracker
-- (src/lib/accessTracker.js requiredAccessPlatforms, and
-- client_launch_gate_missing in supabase/access-tracker.sql):
--
--   No package and no channel clue: every step. Unknown is the whole setup,
--   not the access tracker's shorter no-data list.
--   When the CRM knows the package, Google Business Profile, Google LSA,
--   Google Ads and Meta are included only when that platform is required.
--   Static ads and video follow Meta, and are left off The Foundation.
--   GoHighLevel, the business phone, missed-call text, the inbox, the review
--   funnel, the landing page and the onboarding call are on every package.
--   The business phone is not the LC Phone access row. That row is required
--   only when call-sheet question 113 is a HighLevel number.
--
-- The set is fixed at creation. A later package change does not add or
-- remove steps. Nothing here writes tasks or the 90-day roadmap.
--
-- Additive and safe to re-run. Nothing is dropped, renamed or deleted.
-- Run after supabase/call-sheet.sql (it reads client_call_sheet). The site
-- itself deploys on merge. This file is the schema change: run it in the
-- Supabase SQL editor.
--
-- The Bot door's roadmap action reads milestone_label. Deploy the Bot door
-- and grok-hand-out after the commit that contains this build (see the pins
-- in their index.ts files).

-- 1. One roadmap per client. Existing clients are not inserted here.
create table if not exists public.client_onboarding_roadmaps (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  source text not null default 'form',
  created_by text,
  created_at timestamptz not null default now()
);

comment on table public.client_onboarding_roadmaps is
  'One onboarding roadmap per client, created when the signup form is first submitted or when staff press the button. Never rewritten.';

alter table public.client_onboarding_roadmaps drop constraint if exists client_onboarding_roadmaps_source_known;
alter table public.client_onboarding_roadmaps
  add constraint client_onboarding_roadmaps_source_known
  check (source in ('form', 'staff'));

alter table public.client_onboarding_roadmaps drop constraint if exists client_onboarding_roadmaps_client_id_key;
alter table public.client_onboarding_roadmaps drop constraint if exists client_onboarding_roadmaps_one_client;
alter table public.client_onboarding_roadmaps
  add constraint client_onboarding_roadmaps_one_client unique (client_id);

-- 2. One step per team. Owner is a role name. Status matches the task board.
create table if not exists public.client_onboarding_steps (
  id uuid primary key default gen_random_uuid(),
  roadmap_id uuid not null references public.client_onboarding_roadmaps(id) on delete cascade,
  client_id uuid not null references public.clients(id) on delete cascade,
  step_key text not null,
  title text not null,
  owners text[] not null,
  status text not null default 'todo',
  milestone_label text not null,
  sort_order integer not null,
  completed_at timestamptz,
  created_at timestamptz not null default now()
);

comment on table public.client_onboarding_steps is
  'Setup steps for one client. owners are role names. milestone_label is the client-facing line used when the step is done.';
comment on column public.client_onboarding_steps.owners is
  'Who owns the step, as role names, the same shape as tasks.assignees.';
comment on column public.client_onboarding_steps.milestone_label is
  'The client-facing line for a client update when this step is done.';
comment on column public.client_onboarding_steps.status is
  'todo, in_progress, review or done, the same four as tasks.';

alter table public.client_onboarding_steps drop constraint if exists client_onboarding_steps_status_known;
alter table public.client_onboarding_steps
  add constraint client_onboarding_steps_status_known
  check (status in ('todo', 'in_progress', 'review', 'done'));

alter table public.client_onboarding_steps drop constraint if exists client_onboarding_steps_owners_known;
alter table public.client_onboarding_steps
  add constraint client_onboarding_steps_owners_known
  check (cardinality(owners) > 0);

alter table public.client_onboarding_steps drop constraint if exists client_onboarding_steps_milestone_known;
alter table public.client_onboarding_steps
  add constraint client_onboarding_steps_milestone_known
  check (length(btrim(milestone_label)) > 0);

alter table public.client_onboarding_steps drop constraint if exists client_onboarding_steps_client_id_step_key_key;
alter table public.client_onboarding_steps drop constraint if exists client_onboarding_steps_one_step;
alter table public.client_onboarding_steps
  add constraint client_onboarding_steps_one_step unique (client_id, step_key);

create index if not exists client_onboarding_steps_client_idx
  on public.client_onboarding_steps (client_id, sort_order);

-- Done stamps completed_at. Reopening clears it. A note-less status change
-- is what lets a client update go out: the milestone is already on the row.
create or replace function public.client_onboarding_steps_touch()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.status = 'done' and (tg_op = 'INSERT' or old.status is distinct from 'done') then
    new.completed_at := now();
  elsif new.status is distinct from 'done' then
    new.completed_at := null;
  end if;
  return new;
end;
$$;

drop trigger if exists client_onboarding_steps_touch on public.client_onboarding_steps;
create trigger client_onboarding_steps_touch
  before insert or update of status on public.client_onboarding_steps
  for each row execute function public.client_onboarding_steps_touch();

-- 3. The steps this client's package includes. Same signals as the access
--    tracker. Returns nothing for a client id that is not in the CRM.
create or replace function public.onboarding_roadmap_steps(p_client_id uuid)
returns table (
  sort_order integer,
  step_key text,
  title text,
  owners text[],
  milestone_label text
)
language plpgsql
stable
set search_path = public
as $$
declare
  s public.client_call_sheet%rowtype;
  c public.clients%rowtype;
  v_tier int := 0;
  v_google_id text := '';
  v_meta_account boolean := false;
  v_meta_live boolean := false;
  v_lsa_live boolean := false;
  v_lsa_id boolean := false;
  v_lsa_budget boolean := false;
  v_gbp boolean := false;
  v_foundation boolean := false;
  v_intake_lsa text := null;
  v_intake_lsa_budget numeric := null;
  v_lsa_clues boolean := false;
  v_google_only boolean := false;
  v_has_channel boolean := false;
  v_lsa_applies boolean := false;
  v_google_applies boolean := false;
  v_plan text := '';
  v_required text[] := '{}';
begin
  select * into c from public.clients where id = p_client_id;
  if c.id is null then
    return;
  end if;

  v_foundation := c.foundation is true;
  if v_foundation then
    v_tier := 0;
  elsif c.tier in (1, 2, 3) then
    v_tier := c.tier;
  elsif c.monthly_fee is not null and abs(c.monthly_fee - 1500) <= 100 then
    v_tier := 1;
  elsif c.monthly_fee is not null and abs(c.monthly_fee - 2500) <= 100 then
    v_tier := 2;
  elsif c.monthly_fee is not null and abs(c.monthly_fee - 3500) <= 100 then
    v_tier := 3;
  else
    v_tier := 0;
  end if;

  v_google_id := regexp_replace(coalesce(c.google_ads_customer_id, ''), '\D', '', 'g');
  v_meta_account := nullif(btrim(coalesce(c.meta_ad_account_id, '')), '') is not null;
  v_meta_live := c.meta_ads_active is true;
  v_lsa_live := c.lsa_active is true;
  v_lsa_id := nullif(btrim(coalesce(c.lsa_customer_id, '')), '') is not null;
  v_lsa_budget := coalesce(c.lsa_budget_per_day, 0) > 0;
  v_gbp := c.gbp_optimized is true;

  select i.lsa_status, i.lsa_ad_budget_per_day
    into v_intake_lsa, v_intake_lsa_budget
  from public.onboarding_intake i
  where i.client_id = p_client_id
  limit 1;

  v_lsa_clues := v_lsa_live or v_lsa_id or v_lsa_budget
    or nullif(btrim(coalesce(v_intake_lsa, '')), '') is not null
    or coalesce(v_intake_lsa_budget, 0) > 0;
  v_google_only := v_tier = 1 and not v_meta_account and not v_meta_live and (v_google_id <> '' or v_lsa_live);
  v_has_channel := v_foundation or v_tier > 0 or v_meta_account or v_meta_live or v_google_id <> '' or v_lsa_clues or v_gbp;
  v_lsa_applies := v_tier >= 2 or v_foundation or (v_tier = 0 and v_lsa_clues) or (v_google_only and v_lsa_live);
  v_google_applies := v_tier >= 2 or v_google_only or (v_tier <> 1 and v_google_id <> '') or (v_tier = 0 and not v_foundation and v_lsa_applies);

  v_required := array_append(v_required, 'gohighlevel');
  v_required := array_append(v_required, 'website_dns');
  if not v_has_channel then
    v_required := array_append(v_required, 'meta');
    v_required := array_append(v_required, 'gbp');
  else
    if not v_google_only then
      v_required := array_append(v_required, 'meta');
    end if;
    if v_google_applies then
      v_required := array_append(v_required, 'google_ads');
    end if;
    if v_lsa_applies then
      v_required := array_append(v_required, 'google_lsa');
    end if;
    if v_tier >= 2 or v_foundation or v_gbp then
      v_required := array_append(v_required, 'gbp');
    end if;
  end if;

  select * into s from public.client_call_sheet where client_id = p_client_id;
  if s.client_id is not null and s.answers is not null and jsonb_typeof(s.answers) = 'object' and s.answers ? '113' then
    if jsonb_typeof(s.answers->'113'->'value') = 'string' then
      v_plan := btrim(s.answers->'113'->>'value');
    elsif jsonb_typeof(s.answers->'113'->'value') = 'object' then
      v_plan := btrim(coalesce(s.answers->'113'->'value'->>'phone_plan', ''));
    end if;
  end if;
  if v_plan in ('Port the advertised number into HighLevel', 'New tracking number that forwards') then
    v_required := array_append(v_required, 'lc_phone');
  end if;

  return query
  select srt.sort_order, srt.step_key, srt.title, string_to_array(srt.owners_text, '|'), srt.milestone_label
  from (values
    (10, 'ghl', 'GoHighLevel sub-account from the master snapshot and A2P registration', 'GoHighLevel Specialist', 'GoHighLevel connected', 'always', ''),
    (20, 'phone', 'Business phone', 'Business Phone Specialist', 'Business phone connected', 'always', ''),
    (30, 'missed_call', 'Missed call text back', 'Missed Call Text Back Specialist', 'Missed call text back connected', 'always', ''),
    (40, 'inbox', 'All-in-one inbox', 'Inbox Manager', 'Inbox connected', 'always', ''),
    (50, 'reviews', 'Review funnel', 'Reviews Manager', 'Review funnel connected', 'always', ''),
    (60, 'gbp', 'Google Business Profile', 'GBP Optimizer', 'Google Business Profile connected', 'platform', 'gbp'),
    (70, 'lsa', 'Google LSA', 'Google LSA Manager', 'Google LSA connected', 'platform', 'google_lsa'),
    (80, 'google_ads', 'Google Ads', 'Google Ads Manager', 'Google Ads connected', 'platform', 'google_ads'),
    (90, 'meta', 'Meta business portfolio, page and lead forms', 'Meta Ads Manager', 'Meta connected', 'platform', 'meta'),
    (100, 'landing', 'Landing page', 'Website Builder', 'Landing page connected', 'always', ''),
    (110, 'creative', 'Static ads and video', 'Static Ads Designer|Video Editor', 'Static ads and video connected', 'creative', 'meta'),
    (120, 'call', 'Onboarding call booking', 'Client Success Manager', 'Onboarding call booked', 'always', '')
  ) as srt(sort_order, step_key, title, owners_text, milestone_label, rule, platform)
  where not v_has_channel
     or srt.rule = 'always'
     or (srt.rule = 'platform' and srt.platform = any (v_required))
     or (srt.rule = 'creative' and 'meta' = any (v_required) and not v_foundation)
  order by srt.sort_order;
end;
$$;

comment on function public.onboarding_roadmap_steps(uuid) is
  'The onboarding steps this client would get, from the package on file now. Every step when the package is unknown.';

-- 4. Create the roadmap once. A roadmap already there is left completely
--    alone, including its steps. Safe to call twice.
create or replace function public.create_onboarding_roadmap(
  p_client_id uuid,
  p_source text default 'form',
  p_by text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_existing uuid;
  v_id uuid;
  v_steps int := 0;
begin
  if p_client_id is null then
    return jsonb_build_object('created', false, 'reason', 'no client');
  end if;

  select id into v_existing
  from public.client_onboarding_roadmaps
  where client_id = p_client_id;
  if v_existing is not null then
    return jsonb_build_object('created', false, 'reason', 'already exists', 'roadmap_id', v_existing);
  end if;

  insert into public.client_onboarding_roadmaps (client_id, source, created_by)
  values (
    p_client_id,
    case when p_source = 'staff' then 'staff' else 'form' end,
    nullif(btrim(coalesce(p_by, '')), '')
  )
  on conflict (client_id) do nothing
  returning id into v_id;

  if v_id is null then
    select id into v_existing
    from public.client_onboarding_roadmaps
    where client_id = p_client_id;
    return jsonb_build_object('created', false, 'reason', 'already exists', 'roadmap_id', v_existing);
  end if;

  insert into public.client_onboarding_steps (
    roadmap_id, client_id, step_key, title, owners, status, milestone_label, sort_order
  )
  select v_id, p_client_id, s.step_key, s.title, s.owners, 'todo', s.milestone_label, s.sort_order
  from public.onboarding_roadmap_steps(p_client_id) s
  on conflict (client_id, step_key) do nothing;

  select count(*) into v_steps
  from public.client_onboarding_steps
  where client_id = p_client_id;

  return jsonb_build_object('created', true, 'roadmap_id', v_id, 'steps', v_steps);
end;
$$;

comment on function public.create_onboarding_roadmap(uuid, text, text) is
  'Create the onboarding roadmap once. Does nothing when one already exists. Staff call it from the client page; the form trigger calls it with source form.';

-- 5. First time the signup form is submitted. A resubmit (the stamp was
--    already set) does not run. An insert of a blank link, the one staff
--    send, does not run. A failure here cannot roll back the form.
create or replace function public.onboarding_roadmap_on_form()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    if new.intake_submitted_at is null then
      return new;
    end if;
  elsif new.intake_submitted_at is null or old.intake_submitted_at is not null then
    return new;
  end if;

  begin
    perform public.create_onboarding_roadmap(new.client_id, 'form', null);
  exception when others then
    raise warning 'onboarding roadmap was not created for %: %', new.client_id, sqlerrm;
  end;
  return new;
end;
$$;

drop trigger if exists onboarding_roadmap_on_form on public.onboarding_links;
create trigger onboarding_roadmap_on_form
  after update of intake_submitted_at on public.onboarding_links
  for each row execute function public.onboarding_roadmap_on_form();

drop trigger if exists onboarding_roadmap_on_form_insert on public.onboarding_links;
create trigger onboarding_roadmap_on_form_insert
  after insert on public.onboarding_links
  for each row execute function public.onboarding_roadmap_on_form();

-- 6. Signed-in team can read, and can move a status. They cannot insert or
--    delete steps except through the creator, so a second press cannot add
--    a step by hand. Anon has no policy and no grant. The form path is the
--    trigger, which is the same submit that already existed.
alter table public.client_onboarding_roadmaps enable row level security;
alter table public.client_onboarding_steps enable row level security;

revoke all on table public.client_onboarding_roadmaps from public, anon;
revoke all on table public.client_onboarding_steps from public, anon;
grant select on table public.client_onboarding_roadmaps to authenticated;
grant select, update on table public.client_onboarding_steps to authenticated;

drop policy if exists staff_read on public.client_onboarding_roadmaps;
create policy staff_read on public.client_onboarding_roadmaps
  for select to authenticated using (true);

drop policy if exists staff_read on public.client_onboarding_steps;
create policy staff_read on public.client_onboarding_steps
  for select to authenticated using (true);

drop policy if exists staff_status on public.client_onboarding_steps;
create policy staff_status on public.client_onboarding_steps
  for update to authenticated using (true) with check (true);

revoke all on function public.client_onboarding_steps_touch() from public, anon, authenticated;
revoke all on function public.onboarding_roadmap_steps(uuid) from public, anon;
revoke all on function public.create_onboarding_roadmap(uuid, text, text) from public, anon, authenticated;
revoke all on function public.onboarding_roadmap_on_form() from public, anon, authenticated;

grant execute on function public.onboarding_roadmap_steps(uuid) to authenticated;
grant execute on function public.create_onboarding_roadmap(uuid, text, text) to authenticated;
