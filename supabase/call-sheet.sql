-- Onboarding call sheet (phase 1).
--
-- The live call fills one master question list. Gate facts that ads are
-- allowed to depend on are real columns (and a contacts table, and an offers
-- table) so a trigger can refuse "ready for ads" when one is blank. Every
-- other new answer lives in client_call_sheet.answers, keyed by the master
-- question number, so adding a question does not need another column.
--
-- Additive and safe to re-run. Nothing is dropped, renamed or deleted.
-- Passwords and 2FA codes are not columns. A check rejects notes that look
-- like a secret was pasted; the note to store is where the credential lives
-- ("credential is in the password manager"), never the secret.
--
-- Client token links (onboarding_link_load and the other security-definer
-- doors) do not read these tables. RLS lets a signed-in teammate read and
-- write them, and the anon key cannot.
--
-- HOW TO RUN: Supabase SQL editor, this whole file, once. The site itself
-- deploys on merge. No edge function changes in this file.

-- 1. The flag the dashboard already means by "ready to build ads".
--    Nothing set it before; the list was computed in the browser. The
--    trigger below is what refuses to turn it on.
alter table public.clients add column if not exists ready_for_ads boolean not null default false;
comment on column public.clients.ready_for_ads is
  'True only after the launch gate is filled (financing, verified advertised phone, offers, claims, 24/7, a landing page, a named 2FA contact). The trigger rejects setting it true while anything is missing, and later edits clear it again.';

-- 2. One row per client: the structured blocks, plus the rest of the list.
create table if not exists public.client_call_sheet (
  client_id uuid primary key references public.clients(id) on delete cascade,

  -- Financing. Null means the call has not answered yet (not the same as no).
  financing_available boolean,
  financing_provider text,
  financing_terms text,
  financing_min_job text,
  financing_apply_url text,
  financing_disclaimer text,

  -- The number that may appear on ads. The owner's cell stays on
  -- onboarding_intake.contact_phone and is never written here.
  advertised_phone text,
  advertised_phone_source_url text,
  advertised_phone_verified boolean not null default false,
  advertised_phone_verified_on date,

  offers_247 boolean,
  service_call_fee text,
  service_call_fee_waived boolean,

  offers_ok_to_advertise text,
  offers_never_run text,
  approved_claims text,
  banned_claims text,

  hours_office text,
  hours_field text,

  membership_offered boolean,
  membership_name text,
  membership_price text,
  membership_includes text,

  -- { "<question number>": { "value": <scalar or flat object of scalars>, "confirmed": <bool> } }
  answers jsonb not null default '{}'::jsonb,

  updated_at timestamptz not null default now()
);

comment on table public.client_call_sheet is
  'Scribe answers from the onboarding call. Gate fields are columns; other master-list answers are in answers, keyed by question number. Never a password or a 2FA code.';
comment on column public.client_call_sheet.advertised_phone is
  'The number on the client website, trucks and Google profile. Not the owner personal cell.';
comment on column public.client_call_sheet.answers is
  'Master questions that are not their own column, keyed by question number 1-162. value is text, a number, a boolean, or a flat object of those. confirmed means a person accepted a prefilled answer.';

-- 3. One contact per role. 2FA rows store a name and a phone, never a code.
create table if not exists public.client_contacts (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  role text not null check (role in (
    'owner', 'day_to_day', 'approver', 'billing', 'dispatcher',
    'web_person', 'meta_2fa', 'google_2fa', 'backup_2fa'
  )),
  name text,
  title text,
  cell text,
  email text,
  best_method text,
  best_time text,
  turnaround_hours numeric,
  reach_method text,
  notes text,
  updated_at timestamptz not null default now(),
  unique (client_id, role)
);

create index if not exists client_contacts_client_idx on public.client_contacts (client_id);

comment on table public.client_contacts is
  'Who to call, by role. meta_2fa, google_2fa and backup_2fa name the person who receives codes. Do not store the code, a password, or a PIN here; notes may say where the credential lives.';

-- 4. Specials, discounts and memberships the ads may name.
create table if not exists public.client_offers (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  kind text not null default 'special' check (kind in ('special', 'discount', 'membership')),
  name text not null default '',
  terms text not null default '',
  starts_on date,
  ends_on date,
  ok_to_advertise boolean,
  price text not null default '',
  includes text not null default '',
  updated_at timestamptz not null default now()
);

create index if not exists client_offers_client_idx on public.client_offers (client_id, kind);

comment on table public.client_offers is
  'Offers captured on the call. ok_to_advertise is what statics and landing pages are allowed to repeat. A blank name does not count toward the launch gate.';

-- 5. Shape of answers, and a hard no on pasted secrets.
create or replace function public.call_sheet_rejects_secret(p text)
returns boolean
language sql
immutable
as $$
  select p is not null and (
    p ~* '\y(password|passcode|passwd|pin|2fa)\y\s*[:=]'
    or p ~* '\y(password|passcode|pin)\y\s+is\s+\S'
  );
$$;

comment on function public.call_sheet_rejects_secret(text) is
  'True when text looks like a pasted password, PIN or 2FA code. "credential is in the password manager" and "1Password share sent" are allowed.';

create or replace function public.call_sheet_answers_ok(p jsonb)
returns boolean
language plpgsql
immutable
as $$
declare
  e record;
  k text;
  child jsonb;
begin
  if p is null or jsonb_typeof(p) <> 'object' then
    return false;
  end if;
  for e in select * from jsonb_each(p)
  loop
    if e.key !~ '^[0-9]{1,3}$' or (e.key)::int < 1 or (e.key)::int > 162 then
      return false;
    end if;
    if jsonb_typeof(e.value) <> 'object' then
      return false;
    end if;
    if exists (
      select 1 from jsonb_object_keys(e.value) key
      where key not in ('value', 'confirmed')
    ) then
      return false;
    end if;
    if e.value ? 'confirmed' and jsonb_typeof(e.value->'confirmed') <> 'boolean' then
      return false;
    end if;
    if e.value ? 'value' then
      child := e.value->'value';
      if jsonb_typeof(child) in ('string', 'number', 'boolean', 'null') then
        if public.call_sheet_rejects_secret(e.value->>'value') then
          return false;
        end if;
      elsif jsonb_typeof(child) = 'object' then
        for k in select jsonb_object_keys(child)
        loop
          if k !~ '^[a-z][a-z0-9_]{0,40}$' or k in ('password', 'secret', 'code', 'pin', 'passcode') then
            return false;
          end if;
          if jsonb_typeof(child->k) not in ('string', 'number', 'boolean', 'null') then
            return false;
          end if;
          if public.call_sheet_rejects_secret(child->>k) then
            return false;
          end if;
        end loop;
      else
        return false;
      end if;
    end if;
  end loop;
  return true;
end;
$$;

alter table public.client_call_sheet drop constraint if exists client_call_sheet_answers_shape;
alter table public.client_call_sheet
  add constraint client_call_sheet_answers_shape
  check (public.call_sheet_answers_ok(answers));

alter table public.client_contacts drop constraint if exists client_contacts_no_secret;
alter table public.client_contacts
  add constraint client_contacts_no_secret
  check (
    not public.call_sheet_rejects_secret(notes)
    and not public.call_sheet_rejects_secret(reach_method)
    and not public.call_sheet_rejects_secret(best_method)
  );

-- 6. What is still missing before ads can be marked ready.
--    Kept in the database so the trigger and the app cannot drift into
--    two different lists. The same strings are asserted from
--    src/lib/callSheet.js by scripts/check-call-sheet.mjs.
--    Append text with array_append. Concatenating a bare string throws 22P02
--    because Postgres reads that string as an array literal.
--    supabase/access-tracker.sql replaces this function and adds access.
create or replace function public.client_launch_gate_missing(p_client_id uuid)
returns text[]
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  s public.client_call_sheet%rowtype;
  missing text[] := '{}';
  offers_ok boolean;
  has_page boolean;
  has_2fa boolean;
begin
  select * into s from public.client_call_sheet where client_id = p_client_id;

  if s.client_id is null or s.financing_available is null then
    -- array_append, not ||: an untyped string on the right is read as an
    -- array literal and throws 22P02 (malformed array literal).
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

  return missing;
end;
$$;

comment on function public.client_launch_gate_missing(uuid) is
  'Launch-gate gaps for one client, in plain words. Empty means ads may be marked ready.';

create or replace function public.clients_ready_for_ads_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  missing text[];
begin
  -- Always re-check a true, including a row that was already true. A later
  -- edit that clears a fact turns the flag off on its own; this stops anyone
  -- turning it back on, or leaving it on, while something is still missing.
  if new.ready_for_ads is true then
    missing := public.client_launch_gate_missing(new.id);
    if coalesce(array_length(missing, 1), 0) > 0 then
      raise exception 'not ready for ads: %', array_to_string(missing, ', ')
        using errcode = 'check_violation';
    end if;
  end if;
  return new;
end;
$$;

create or replace function public.clients_ready_for_ads_recheck()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  cid uuid;
  missing text[];
begin
  cid := coalesce(new.client_id, old.client_id);
  if cid is null then
    return coalesce(new, old);
  end if;
  if not exists (select 1 from public.clients where id = cid and ready_for_ads is true) then
    return coalesce(new, old);
  end if;
  missing := public.client_launch_gate_missing(cid);
  if coalesce(array_length(missing, 1), 0) > 0 then
    update public.clients set ready_for_ads = false where id = cid and ready_for_ads is true;
  end if;
  return coalesce(new, old);
end;
$$;

drop trigger if exists clients_ready_for_ads_guard on public.clients;
create trigger clients_ready_for_ads_guard
  before insert or update of ready_for_ads on public.clients
  for each row execute function public.clients_ready_for_ads_guard();

drop trigger if exists client_call_sheet_recheck_ready on public.client_call_sheet;
create trigger client_call_sheet_recheck_ready
  after insert or update or delete on public.client_call_sheet
  for each row execute function public.clients_ready_for_ads_recheck();

drop trigger if exists client_contacts_recheck_ready on public.client_contacts;
create trigger client_contacts_recheck_ready
  after insert or update or delete on public.client_contacts
  for each row execute function public.clients_ready_for_ads_recheck();

drop trigger if exists client_offers_recheck_ready on public.client_offers;
create trigger client_offers_recheck_ready
  after insert or update or delete on public.client_offers
  for each row execute function public.clients_ready_for_ads_recheck();

drop trigger if exists landing_pages_recheck_ready on public.landing_pages;
create trigger landing_pages_recheck_ready
  after insert or update or delete on public.landing_pages
  for each row execute function public.clients_ready_for_ads_recheck();

-- 7. Signed-in team only. Same staff policy as the other working tables
--    (logins-on.sql): any authenticated user, no anon policy, and the
--    grants the anon key would use are taken back. service_role (edge
--    functions) is not touched.
alter table public.client_call_sheet enable row level security;
alter table public.client_contacts enable row level security;
alter table public.client_offers enable row level security;

revoke all on table public.client_call_sheet from public, anon;
revoke all on table public.client_contacts from public, anon;
revoke all on table public.client_offers from public, anon;

grant select, insert, update, delete on table public.client_call_sheet to authenticated;
grant select, insert, update, delete on table public.client_contacts to authenticated;
grant select, insert, update, delete on table public.client_offers to authenticated;

drop policy if exists staff_all on public.client_call_sheet;
create policy staff_all on public.client_call_sheet
  for all to authenticated using (true) with check (true);

drop policy if exists staff_all on public.client_contacts;
create policy staff_all on public.client_contacts
  for all to authenticated using (true) with check (true);

drop policy if exists staff_all on public.client_offers;
create policy staff_all on public.client_offers
  for all to authenticated using (true) with check (true);

-- Trigger helpers have to be executable by the signed-in person who writes
-- the row. They are not for the anon key, and not a client-token door.
revoke execute on function public.call_sheet_rejects_secret(text) from public, anon;
revoke execute on function public.call_sheet_answers_ok(jsonb) from public, anon;
revoke execute on function public.client_launch_gate_missing(uuid) from public, anon;
revoke execute on function public.clients_ready_for_ads_guard() from public, anon;
revoke execute on function public.clients_ready_for_ads_recheck() from public, anon;

grant execute on function public.call_sheet_rejects_secret(text) to authenticated;
grant execute on function public.call_sheet_answers_ok(jsonb) to authenticated;
grant execute on function public.client_launch_gate_missing(uuid) to authenticated;
grant execute on function public.clients_ready_for_ads_guard() to authenticated;
grant execute on function public.clients_ready_for_ads_recheck() to authenticated;
