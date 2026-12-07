-- Rich client intake (the 10-section form).
--
-- Additive and safe to run again. Nothing is dropped. Existing answers stay.
--
-- HOW TO RUN: Supabase SQL editor, this whole file, after the earlier
-- onboarding SQL. Then deploy the onboarding-upload and onboarding-beacon
-- functions with JWT verification off. The site itself deploys on merge.
--
-- What a client can write is still only the three token functions. The new
-- tables are staff-only. Uploads go to a private bucket; the anon key has
-- no policy on it. A token is checked inside the save function, and the
-- upload function checks the same token before it signs one path.

-- 1. Columns the form remembers between visits.
alter table public.onboarding_links add column if not exists last_section text;
alter table public.onboarding_links add column if not exists intake_started_at timestamptz;
alter table public.onboarding_links add column if not exists access_call_source text;
alter table public.onboarding_links add column if not exists access_call_at timestamptz;
alter table public.onboarding_links add column if not exists access_call_booking_id text;

comment on column public.onboarding_links.intake_started_at is
  'Set on the first save of the rich form. intake_submitted_at is still the stamp that sends the roadmap: a submit sets it to now(), the same as before, so a form that was sent in short and skipped is asked again when they send the full one. The email itself still goes once.';
comment on column public.onboarding_links.access_call_source is
  'link when they used the booking page, callback when they asked us to call. access_call_at stays empty until a real booking exists.';

alter table public.onboarding_intake add column if not exists financing_answer text;
comment on column public.onboarding_intake.financing_answer is
  'yes, no, or not sure, in their words. Not sure is not written as a boolean, so it cannot look like No and cannot pass the launch gate.';

alter table public.ghl_setup add column if not exists authorized_rep_title text;
comment on column public.ghl_setup.authorized_rep_title is
  'Job title of the person named on the texting registration. The EIN itself stays in ghl_setup.ein.';

alter table public.client_call_sheet add column if not exists home_base_city text;
alter table public.client_call_sheet add column if not exists hours_grid jsonb;
comment on column public.client_call_sheet.home_base_city is
  'Filled when a person confirms the form prefill. The form itself does not write this column.';
comment on column public.client_call_sheet.hours_grid is
  'The day-by-day grid from the form, so a resume can redraw it. The readable line is an unconfirmed answer on question 50 until someone confirms it.';

alter table public.client_offers add column if not exists from_form boolean not null default false;
alter table public.client_offers add column if not exists client_ok boolean not null default false;
comment on column public.client_offers.from_form is
  'True for a row the client typed. A form save replaces those rows and leaves staff rows. ok_to_advertise is never set true from the form.';
comment on column public.client_offers.client_ok is
  'The client ticked this offer as OK to advertise. It does not pass the launch gate. A person still ticks ok_to_advertise.';

-- 2. Membership rows the form owns, and the file list.
create table if not exists public.client_membership_plans (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  name text not null default '',
  price text not null default '',
  includes text not null default '',
  updated_at timestamptz not null default now()
);
create index if not exists client_membership_plans_client_idx on public.client_membership_plans (client_id);

create table if not exists public.intake_uploads (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  kind text not null check (kind in ('logo', 'photo', 'video', 'coi')),
  storage_path text not null,
  file_name text not null,
  content_type text not null default '',
  byte_size bigint not null default 0 check (byte_size >= 0 and byte_size <= 524288000),
  uploaded_at timestamptz not null default now()
);
create index if not exists intake_uploads_client_idx on public.intake_uploads (client_id, kind);

comment on table public.intake_uploads is
  'Files from the client form. The bytes live in the private intake-files bucket. This row is the name and the size, not a public URL.';

alter table public.client_membership_plans enable row level security;
alter table public.intake_uploads enable row level security;

revoke all on table public.client_membership_plans from public, anon;
revoke all on table public.intake_uploads from public, anon;
grant select, insert, update, delete on table public.client_membership_plans to authenticated;
grant select, insert, update, delete on table public.intake_uploads to authenticated;

drop policy if exists staff_all on public.client_membership_plans;
create policy staff_all on public.client_membership_plans
  for all to authenticated using (true) with check (true);

drop policy if exists staff_all on public.intake_uploads;
create policy staff_all on public.intake_uploads
  for all to authenticated using (true) with check (true);

revoke truncate, references, trigger on table public.client_membership_plans from authenticated, anon;
revoke truncate, references, trigger on table public.intake_uploads from authenticated, anon;

-- 3. Private bucket. No anon policy, no public listing, no insert for the
--    logged-in staff key. The upload function signs one path with the
--    service role after the token checks out.
insert into storage.buckets (id, name, public)
values ('intake-files', 'intake-files', false)
on conflict (id) do update set public = false;

drop policy if exists "intake files staff read" on storage.objects;
create policy "intake files staff read"
  on storage.objects for select
  to authenticated
  using (bucket_id = 'intake-files');

-- 4. The form the client sees. EIN comes back as the last 4 only.
create or replace function onboarding_link_load(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_client_id uuid;
  v_intake jsonb;
  v_ghl jsonb;
  v_ein text;
  v_last4 text;
  v_email text;
  v_prefills jsonb;
  v_result jsonb;
begin
  v_client_id := onboarding_link_client(p_token);

  select coalesce(to_jsonb(i.*) - 'id' - 'client_id' - 'ein', '{}'::jsonb),
         coalesce(to_jsonb(g.*) - 'id' - 'client_id', '{}'::jsonb)
    into v_intake, v_ghl
  from clients c
  join onboarding_links l on l.client_id = c.id and l.token = p_token
  left join onboarding_intake i on i.client_id = c.id
  left join ghl_setup g on g.client_id = c.id
  where c.id = v_client_id;

  v_ein := coalesce(v_ghl->>'ein', '');
  v_last4 := right(regexp_replace(v_ein, '\D', '', 'g'), 4);
  v_ghl := v_ghl - 'ein';
  if length(regexp_replace(v_ein, '\D', '', 'g')) >= 4 then
    v_ghl := v_ghl || jsonb_build_object('ein_last4', v_last4);
  end if;

  if nullif(v_intake->>'contact_email', '') is null then
    select s.contact_email into v_email
      from client_signups s
     where s.client_id = v_client_id
       and nullif(s.contact_email, '') is not null
     order by s.created_at desc
     limit 1;
    if v_email is not null then
      v_intake := v_intake || jsonb_build_object('contact_email', v_email);
    end if;
  end if;

  select coalesce(jsonb_object_agg(e.key, e.value->'value'), '{}'::jsonb)
    into v_prefills
  from client_call_sheet s
  cross join lateral jsonb_each(s.answers) e
  where s.client_id = v_client_id
    and coalesce(e.value->>'confirmed', '') = 'false';

  select jsonb_build_object(
    'client_name', c.name,
    'intake', v_intake,
    'ghl', v_ghl,
    'intake_submitted_at', l.intake_submitted_at,
    'ghl_submitted_at', l.ghl_submitted_at,
    'intake_started_at', l.intake_started_at,
    'last_section', l.last_section,
    'access_call_source', l.access_call_source,
    'access_call_at', l.access_call_at,
    'drive_connected', c.drive_folder_id is not null,
    'slack_invite', (select a.value from app_settings a where a.key = 'client_slack_invite'),
    'drive_folder_url', case when c.drive_folder_id is not null
      then 'https://drive.google.com/drive/folders/' || c.drive_folder_id || '?usp=sharing' end,
    'booking_url', (
      select case when a.value ~* '^https://' then a.value else null end
        from app_settings a where a.key = 'access_call_booking_url'
    ),
    'hours_grid', (select s.hours_grid from client_call_sheet s where s.client_id = c.id),
    'home_base_city', (select s.home_base_city from client_call_sheet s where s.client_id = c.id),
    'prefills', coalesce(v_prefills, '{}'::jsonb),
    'offers', coalesce((
      select jsonb_agg(jsonb_build_object('name', o.name, 'terms', o.terms, 'ends_on', o.ends_on, 'client_ok', o.client_ok))
        from client_offers o
       where o.client_id = c.id and o.from_form is true
    ), '[]'::jsonb),
    'memberships', coalesce((
      select jsonb_agg(jsonb_build_object('name', m.name, 'price', m.price, 'includes', m.includes))
        from client_membership_plans m where m.client_id = c.id
    ), '[]'::jsonb),
    'uploads', coalesce((
      select jsonb_agg(jsonb_build_object('id', u.id, 'kind', u.kind, 'file_name', u.file_name, 'byte_size', u.byte_size))
        from intake_uploads u where u.client_id = c.id
    ), '[]'::jsonb)
  )
  into v_result
  from clients c
  join onboarding_links l on l.client_id = c.id and l.token = p_token
  where c.id = v_client_id;

  return v_result;
end;
$$;

-- 5. Save. Peel _extra off before the column write. Prefills never confirm
--    themselves, and a confirmed answer is left as the person saved it.
create or replace function onboarding_link_save_intake(p_token text, p_data jsonb, p_submit boolean default false)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_client_id uuid;
  v_extra jsonb := coalesce(p_data->'_extra', '{}'::jsonb);
  v_body jsonb := p_data - '_extra';
  v_answers jsonb;
  v_owned int[] := array[5,6,8,9,10,16,23,27,35,36,42,44,46,48,50,51,52,54,55,58,59,60,68,69,70,71,72,78,85,98,100,101,104,107,108,144,153];
  v_item record;
  v_offer jsonb;
  v_plan jsonb;
  v_names text[];
begin
  v_client_id := onboarding_link_client(p_token);
  perform onboarding_apply('onboarding_intake', v_client_id, v_body);

  insert into client_call_sheet (client_id) values (v_client_id)
  on conflict (client_id) do nothing;

  select answers into v_answers from client_call_sheet where client_id = v_client_id;
  v_answers := coalesce(v_answers, '{}'::jsonb);

  for v_item in select * from jsonb_each(coalesce(v_extra->'prefills', '{}'::jsonb))
  loop
    if v_item.key !~ '^[0-9]{1,3}$' or v_item.key::int <> all (v_owned) then
      continue;
    end if;
    if coalesce(v_answers->v_item.key->>'confirmed', '') = 'true' then
      continue;
    end if;
    if v_item.value = 'null'::jsonb or v_item.value is null then
      v_answers := v_answers - v_item.key;
    else
      v_answers := v_answers || jsonb_build_object(
        v_item.key,
        jsonb_build_object('value', v_item.value, 'confirmed', false)
      );
    end if;
  end loop;

  if not public.call_sheet_answers_ok(v_answers) then
    raise exception 'secret_refused';
  end if;

  update client_call_sheet
     set answers = v_answers,
         hours_grid = case when v_extra ? 'hours_grid' and v_extra->'hours_grid' <> 'null'::jsonb then v_extra->'hours_grid' else hours_grid end,
         updated_at = now()
   where client_id = v_client_id;

  select coalesce(array_agg(o.value->>'name'), array[]::text[])
    into v_names
  from jsonb_array_elements(coalesce(v_extra->'offers', '[]'::jsonb)) o;

  delete from client_offers
   where client_id = v_client_id
     and from_form is true
     and ok_to_advertise is not true
     and name <> all (v_names);

  for v_offer in select value from jsonb_array_elements(coalesce(v_extra->'offers', '[]'::jsonb))
  loop
    if nullif(btrim(v_offer->>'name'), '') is null and nullif(btrim(v_offer->>'terms'), '') is null then
      continue;
    end if;
    update client_offers
       set terms = coalesce(v_offer->>'terms', ''),
           ends_on = case when v_offer->>'ends_on' ~ '^\d{4}-\d{2}-\d{2}$' then (v_offer->>'ends_on')::date else null end,
           client_ok = coalesce((v_offer->>'client_ok')::boolean, false),
           updated_at = now()
     where client_id = v_client_id
       and from_form is true
       and name = v_offer->>'name';
    if not found then
      insert into client_offers (client_id, kind, name, terms, ends_on, ok_to_advertise, from_form, client_ok)
      values (
        v_client_id,
        'special',
        coalesce(v_offer->>'name', ''),
        coalesce(v_offer->>'terms', ''),
        case when v_offer->>'ends_on' ~ '^\d{4}-\d{2}-\d{2}$' then (v_offer->>'ends_on')::date else null end,
        null,
        true,
        coalesce((v_offer->>'client_ok')::boolean, false)
      );
    end if;
  end loop;

  delete from client_membership_plans where client_id = v_client_id;
  for v_plan in select value from jsonb_array_elements(coalesce(v_extra->'memberships', '[]'::jsonb))
  loop
    if nullif(btrim(v_plan->>'name'), '') is null then
      continue;
    end if;
    insert into client_membership_plans (client_id, name, price, includes)
    values (v_client_id, v_plan->>'name', coalesce(v_plan->>'price', ''), coalesce(v_plan->>'includes', ''));
  end loop;

  update onboarding_links
     set intake_started_at = coalesce(intake_started_at, now()),
         last_section = coalesce(nullif(v_extra->>'last_section', ''), last_section),
         access_call_source = case
           when nullif(v_extra->>'access_call_source', '') is null then access_call_source
           else v_extra->>'access_call_source'
         end
   where token = p_token;

  -- now(), not coalesce. The roadmap trigger fires when this value changes.
  -- A short form that was already sent in (and skipped, because it had too
  -- few checkup answers) is asked again when they send this one. The email
  -- function still sends only once after a real send.
  if p_submit then
    update onboarding_links
       set intake_submitted_at = now()
     where token = p_token;
  end if;
end;
$$;

create or replace function onboarding_link_save_ghl(p_token text, p_data jsonb, p_submit boolean default false)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_client_id uuid;
begin
  v_client_id := onboarding_link_client(p_token);
  perform onboarding_apply('ghl_setup', v_client_id, (p_data - 'ein' - '_extra') || jsonb_build_object('updated_at', now()));

  -- A full 9-digit EIN replaces what is stored. A masked last-4, or a blank,
  -- is not sent, so a save cannot wipe the number.
  if regexp_replace(coalesce(p_data->>'ein', ''), '\D', '', 'g') ~ '^[0-9]{9}$' then
    update ghl_setup
       set ein = substr(regexp_replace(p_data->>'ein', '\D', '', 'g'), 1, 2) || '-' || substr(regexp_replace(p_data->>'ein', '\D', '', 'g'), 3, 7)
     where client_id = v_client_id;
  end if;

  if p_submit then
    update ghl_setup set completed_at = coalesce(completed_at, now()) where client_id = v_client_id;
    update onboarding_links set ghl_submitted_at = coalesce(ghl_submitted_at, now()) where token = p_token;
  end if;
end;
$$;

grant execute on function onboarding_link_load(text) to anon, authenticated;
grant execute on function onboarding_link_save_intake(text, jsonb, boolean) to anon, authenticated;
grant execute on function onboarding_link_save_ghl(text, jsonb, boolean) to anon, authenticated;

revoke execute on function onboarding_link_client(text) from public, anon, authenticated;
revoke execute on function onboarding_apply(text, uuid, jsonb) from public, anon, authenticated;
