-- Access tracker (phase 3).
--
-- One row per client per platform. Status moves not started, requested,
-- invite sent, accepted, verified. Each step keeps its own timestamp, set
-- by the trigger when the status changes, so a 48-hour overdue flag can be
-- computed from the clock and never stored.
--
-- Passwords and codes are not columns. The same check as the call sheet
-- rejects a note, account id or owner that looks like one was pasted. The
-- note to store is where the credential lives ("credential is in the
-- password manager"), never the secret.
--
-- client_launch_gate_missing is replaced here (create or replace). The
-- wording of the original gaps is unchanged. Access gaps are appended, in
-- the same words the page uses. A client cannot be marked ready for ads
-- until every platform they need is accepted or verified.
--
-- Which platforms are required, the same rule as src/lib/accessTracker.js:
--
--   No channel data at all: Meta, Google Business Profile, GoHighLevel,
--   Website/DNS.
--   GoHighLevel and Website/DNS are required for every client.
--   Meta is required unless the client is Maintenance (tier 1) with no Meta
--   ad account, Meta ads off, and a Google Ads id or Local Services live.
--   Google Ads is required on tier 2 and 3 (or a monthly fee within $100 of
--   $2,500 or $3,500), on that Google-only Maintenance client, when a Google
--   Ads id is saved on any plan other than Maintenance-on-Meta, or when
--   there is no package yet and Local Services is already indicated.
--   Google LSA is required on tier 2 and 3, on The Foundation, when there is
--   no package yet and an LSA clue is on the client or the intake, or when
--   a Google-only Maintenance client already has Local Services live.
--   Google Business Profile is required on tier 2 and 3, on The Foundation,
--   when gbp_optimized is on, and in the no-data default.
--   LC Phone is required only when call-sheet question 113 is a HighLevel
--   phone plan. "Keep as-is" and a blank plan do not block.
--
-- Package comes from clients.tier, else the monthly fee, and The Foundation
-- (clients.foundation) counts as no tier. That is tierOf() in
-- src/lib/clientTiers.js.
--
-- Additive and safe to re-run. Nothing is dropped, renamed or deleted.
-- Run supabase/call-sheet.sql first: this file uses its secret check and
-- replaces its launch-gate function.
--
-- Client token links do not read this table. RLS lets a signed-in teammate
-- read and write it, and the anon key cannot. The Bot door is not changed
-- by this file.
--
-- HOW TO RUN: Supabase SQL editor, this whole file, once, after
-- call-sheet.sql. The site itself deploys on merge.

-- 1. One row per platform.
create table if not exists public.client_access (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  platform text not null,
  status text not null default 'not_started',
  requested_at timestamptz,
  invite_sent_at timestamptz,
  accepted_at timestamptz,
  verified_at timestamptz,
  owner_name text,
  account_ref text,
  note text,
  updated_at timestamptz not null default now()
);

comment on table public.client_access is
  'Who has access to each platform, and where that request stands. Never a password, PIN or 2FA code. account_ref is an id such as an ad account id. note may say where the credential lives.';
comment on column public.client_access.owner_name is
  'Who on our side owns this request.';
comment on column public.client_access.account_ref is
  'A non-secret reference: ad account id, customer id, domain, sub-account id. Not a password.';
comment on column public.client_access.note is
  'A status note, or where a credential lives ("credential is in the password manager"). Not the secret.';

alter table public.client_access drop constraint if exists client_access_platform_known;
alter table public.client_access
  add constraint client_access_platform_known
  check (platform in ('meta', 'google_ads', 'google_lsa', 'gbp', 'website_dns', 'gohighlevel', 'lc_phone'));

alter table public.client_access drop constraint if exists client_access_status_known;
alter table public.client_access
  add constraint client_access_status_known
  check (status in ('not_started', 'requested', 'invite_sent', 'accepted', 'verified'));

alter table public.client_access drop constraint if exists client_access_client_platform;
alter table public.client_access
  add constraint client_access_client_platform unique (client_id, platform);

alter table public.client_access drop constraint if exists client_access_no_secret;
alter table public.client_access
  add constraint client_access_no_secret
  check (
    not public.call_sheet_rejects_secret(note)
    and not public.call_sheet_rejects_secret(account_ref)
    and not public.call_sheet_rejects_secret(owner_name)
  );

create index if not exists client_access_open_idx
  on public.client_access (client_id)
  where status in ('requested', 'invite_sent');

-- 2. Stamp the step we just landed on, and clear any step after it.
--    Moving back to requested starts that clock again. A note edit does not.
create or replace function public.client_access_stamp()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  steps text[] := array['not_started', 'requested', 'invite_sent', 'accepted', 'verified'];
  idx int;
  at_requested int := 2;
  at_invite int := 3;
  at_accepted int := 4;
begin
  if tg_op = 'UPDATE' and new.status is not distinct from old.status then
    new.updated_at := now();
    return new;
  end if;

  idx := coalesce(array_position(steps, new.status), 1);

  if new.status = 'requested' then
    new.requested_at := now();
  elsif idx < at_requested then
    new.requested_at := null;
  end if;

  if new.status = 'invite_sent' then
    new.invite_sent_at := now();
  elsif idx < at_invite then
    new.invite_sent_at := null;
  end if;

  if new.status = 'accepted' then
    new.accepted_at := now();
  elsif idx < at_accepted then
    new.accepted_at := null;
  end if;

  if new.status = 'verified' then
    new.verified_at := now();
  else
    new.verified_at := null;
  end if;

  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists client_access_stamp on public.client_access;
create trigger client_access_stamp
  before insert or update on public.client_access
  for each row execute function public.client_access_stamp();

-- 3. Overdue is computed. A stored flag would go stale overnight.
create or replace function public.client_access_overdue(
  p_status text,
  p_requested_at timestamptz,
  p_invite_sent_at timestamptz,
  p_updated_at timestamptz,
  p_now timestamptz
)
returns boolean
language sql
stable
as $$
  select p_status in ('requested', 'invite_sent')
    and coalesce(
      case p_status
        when 'requested' then p_requested_at
        when 'invite_sent' then p_invite_sent_at
      end,
      p_updated_at
    ) < p_now - interval '48 hours';
$$;

comment on function public.client_access_overdue(text, timestamptz, timestamptz, timestamptz, timestamptz) is
  'True when a requested or invite-sent step has not moved for more than 48 hours. Pass now() as p_now.';

-- 4. The launch gate, with access added. Original gaps keep their words.
--    array_append, not || with a bare string: Postgres reads that string as
--    an array literal and throws 22P02.
create or replace function public.client_launch_gate_missing(p_client_id uuid)
returns text[]
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  s public.client_call_sheet%rowtype;
  c public.clients%rowtype;
  missing text[] := '{}';
  offers_ok boolean;
  has_page boolean;
  has_2fa boolean;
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
  v_accepted text[] := '{}';
  v_platform text;
begin
  select * into s from public.client_call_sheet where client_id = p_client_id;

  if s.client_id is null or s.financing_available is null then
    missing := array_append(missing, 'financing yes/no');
  elsif s.financing_available
    and (nullif(btrim(s.financing_provider), '') is null or nullif(btrim(s.financing_terms), '') is null) then
    missing := array_append(missing, 'financing provider and terms');
  end if;

  if s.client_id is null
     or nullif(btrim(s.advertised_phone), '') is null
     or nullif(btrim(s.advertised_phone_source_url), '') is null
     or s.advertised_phone_verified is not true
     or s.advertised_phone_verified_on is null then
    missing := array_append(missing, 'advertised phone verified against the website');
  end if;

  select exists (
    select 1 from public.client_offers o
    where o.client_id = p_client_id
      and o.ok_to_advertise is true
      and nullif(btrim(o.name), '') is not null
  ) into offers_ok;

  if not offers_ok and (s.client_id is null or nullif(btrim(s.offers_ok_to_advertise), '') is null) then
    missing := array_append(missing, 'offers ok to advertise');
  end if;

  if s.client_id is null
     or nullif(btrim(s.approved_claims), '') is null
     or nullif(btrim(s.banned_claims), '') is null then
    missing := array_append(missing, 'approved and banned claims');
  end if;

  if s.client_id is null or s.offers_247 is null then
    missing := array_append(missing, '24/7 yes/no');
  end if;

  select exists (
    select 1 from public.landing_pages lp
    where lp.client_id = p_client_id
      and nullif(btrim(lp.url), '') is not null
  ) into has_page;
  if not has_page then
    missing := array_append(missing, 'a landing page');
  end if;

  select exists (
    select 1 from public.client_contacts cc
    where cc.client_id = p_client_id
      and cc.role in ('meta_2fa', 'google_2fa')
      and nullif(btrim(cc.name), '') is not null
  ) into has_2fa;
  if not has_2fa then
    missing := array_append(missing, 'a named 2FA contact');
  end if;

  select * into c from public.clients where id = p_client_id;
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

  select coalesce(array_agg(a.platform), '{}')
    into v_accepted
  from public.client_access a
  where a.client_id = p_client_id
    and a.status in ('accepted', 'verified');

  foreach v_platform in array ARRAY['meta', 'google_ads', 'google_lsa', 'gbp', 'website_dns', 'gohighlevel', 'lc_phone']
  loop
    if v_platform = any (v_required) and not (v_platform = any (coalesce(v_accepted, '{}'))) then
      missing := array_append(missing, case v_platform
        when 'meta' then 'Meta access accepted'
        when 'google_ads' then 'Google Ads access accepted'
        when 'google_lsa' then 'Google LSA access accepted'
        when 'gbp' then 'Google Business Profile access accepted'
        when 'website_dns' then 'website and DNS access accepted'
        when 'gohighlevel' then 'GoHighLevel access accepted'
        when 'lc_phone' then 'LC Phone access accepted'
        else 'access accepted'
      end);
    end if;
  end loop;

  return missing;
end;
$$;

comment on function public.client_launch_gate_missing(uuid) is
  'Launch-gate gaps for one client, in plain words, including access that is not yet accepted. Empty means ads may be marked ready.';

comment on column public.clients.ready_for_ads is
  'True only after the launch gate is filled, including accepted access on the platforms this client needs. The trigger rejects setting it true while anything is missing, and later edits clear it again.';

-- Changing the package or an account id can add a platform that is not
-- accepted yet. This runs after the row is stored, so the launch-gate
-- function reads the new package. Setting the flag false does not raise:
-- the guard only raises when the new value is true.
create or replace function public.clients_ready_for_ads_recheck_self()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  missing text[];
begin
  if tg_op <> 'UPDATE' or new.ready_for_ads is not true then
    return new;
  end if;
  if new.tier is not distinct from old.tier
     and new.foundation is not distinct from old.foundation
     and new.monthly_fee is not distinct from old.monthly_fee
     and new.meta_ad_account_id is not distinct from old.meta_ad_account_id
     and new.meta_ads_active is not distinct from old.meta_ads_active
     and new.google_ads_customer_id is not distinct from old.google_ads_customer_id
     and new.lsa_active is not distinct from old.lsa_active
     and new.lsa_customer_id is not distinct from old.lsa_customer_id
     and new.lsa_budget_per_day is not distinct from old.lsa_budget_per_day
     and new.gbp_optimized is not distinct from old.gbp_optimized then
    return new;
  end if;
  missing := public.client_launch_gate_missing(new.id);
  if coalesce(array_length(missing, 1), 0) > 0 then
    update public.clients set ready_for_ads = false where id = new.id and ready_for_ads is true;
  end if;
  return new;
end;
$$;

drop trigger if exists clients_ready_for_ads_recheck_self on public.clients;
create trigger clients_ready_for_ads_recheck_self
  after update of tier, foundation, monthly_fee, meta_ad_account_id, meta_ads_active, google_ads_customer_id, lsa_active, lsa_customer_id, lsa_budget_per_day, gbp_optimized
  on public.clients
  for each row execute function public.clients_ready_for_ads_recheck_self();

drop trigger if exists client_access_recheck_ready on public.client_access;
create trigger client_access_recheck_ready
  after insert or update or delete on public.client_access
  for each row execute function public.clients_ready_for_ads_recheck();

drop trigger if exists onboarding_intake_recheck_ready on public.onboarding_intake;
create trigger onboarding_intake_recheck_ready
  after insert or update or delete on public.onboarding_intake
  for each row execute function public.clients_ready_for_ads_recheck();

-- 5. Signed-in team only. Same staff policy as the call sheet tables.
alter table public.client_access enable row level security;

revoke all on table public.client_access from public, anon;
grant select, insert, update, delete on table public.client_access to authenticated;

drop policy if exists staff_all on public.client_access;
create policy staff_all on public.client_access
  for all to authenticated using (true) with check (true);

revoke execute on function public.client_access_stamp() from public, anon;
revoke execute on function public.client_access_overdue(text, timestamptz, timestamptz, timestamptz, timestamptz) from public, anon;
revoke execute on function public.clients_ready_for_ads_recheck_self() from public, anon;
revoke execute on function public.client_launch_gate_missing(uuid) from public, anon;

grant execute on function public.client_access_stamp() to authenticated;
grant execute on function public.client_access_overdue(text, timestamptz, timestamptz, timestamptz, timestamptz) to authenticated;
grant execute on function public.clients_ready_for_ads_recheck_self() to authenticated;
grant execute on function public.client_launch_gate_missing(uuid) to authenticated;
