-- Intake drafts a Bot files for a person to accept.
--
-- propose_intake (the Bot door) writes a row here and never the call sheet.
-- A person on the client page Accepts (the CRM copies it in as confirmed)
-- or Rejects. The dashboard counts the ones still waiting.
--
-- Staff may read and decide. They do not insert: the door uses the service
-- role. There is no anon policy and no delete.
--
-- The project's default privileges hand authenticated TRUNCATE, REFERENCES
-- and TRIGGER on a new table. TRUNCATE bypasses row-level security, so a
-- signed-in user could empty these tables. This file takes those three
-- privileges back, on this table and on the staff tables from the call
-- sheet, the access tracker and the onboarding roadmap. No other table.
--
-- Run this whole file in the SQL editor. Safe to run more than once.

create table if not exists public.intake_proposals (
  id uuid primary key,
  client_id uuid not null references public.clients(id) on delete cascade,
  bot text not null,
  status text not null default 'waiting' check (status in ('waiting', 'accepted', 'rejected')),
  question_number integer check (question_number is null or question_number between 1 and 162),
  field text,
  value jsonb not null,
  source text,
  note text,
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by text,
  check (question_number is not null or nullif(btrim(field), '') is not null),
  check (not public.call_sheet_rejects_secret(source)),
  check (not public.call_sheet_rejects_secret(note)),
  check (not public.call_sheet_rejects_secret(value::text))
);

comment on table public.intake_proposals is
  'A draft a Bot filed against the call sheet. Waiting until a person accepts or rejects it. Accept copies it in as confirmed. The Bot never writes the call sheet itself.';

create index if not exists intake_proposals_waiting_idx
  on public.intake_proposals (client_id)
  where status = 'waiting';

alter table public.intake_proposals enable row level security;

revoke all on table public.intake_proposals from public, anon, authenticated;
grant select, update on table public.intake_proposals to authenticated;

drop policy if exists intake_proposals_staff_read on public.intake_proposals;
create policy intake_proposals_staff_read on public.intake_proposals
  for select to authenticated using (true);

drop policy if exists intake_proposals_staff_decide on public.intake_proposals;
create policy intake_proposals_staff_decide on public.intake_proposals
  for update to authenticated using (true) with check (true);

-- A tick on a key whose hands are already on. Full access turns the switch
-- on without this tick being stored (handsPowers reads the one list). The
-- other bot_powers functions are left as they are, so a page that does not
-- know about this tick can still save the others.

create or replace function public.bot_propose_intake_set(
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
    raise exception 'Let this Bot act on its own first. Filing intake drafts is an extra on top of that.';
  end if;
  v_limits := coalesce(k.act_limits, '{}'::jsonb) || jsonb_build_object('propose_intake', coalesce(p_on, false));
  update public.bot_keys
     set act_limits = v_limits,
         can_act_by = nullif(coalesce(auth.jwt()->>'email', ''), ''),
         can_act_at = now()
   where id = p_id;
  return v_limits;
end $$;
revoke all on function public.bot_propose_intake_set(uuid, boolean) from public, anon;
grant execute on function public.bot_propose_intake_set(uuid, boolean) to authenticated;

-- TRUNCATE bypasses row-level security. Take it, and REFERENCES and TRIGGER,
-- back from authenticated and anon. Revoking a privilege that was never
-- granted does nothing, so this is safe to run again. These seven tables
-- only.
revoke truncate, references, trigger on table public.client_call_sheet from authenticated, anon;
revoke truncate, references, trigger on table public.client_contacts from authenticated, anon;
revoke truncate, references, trigger on table public.client_offers from authenticated, anon;
revoke truncate, references, trigger on table public.client_access from authenticated, anon;
revoke truncate, references, trigger on table public.client_onboarding_roadmaps from authenticated, anon;
revoke truncate, references, trigger on table public.client_onboarding_steps from authenticated, anon;
revoke truncate, references, trigger on table public.intake_proposals from authenticated, anon;
