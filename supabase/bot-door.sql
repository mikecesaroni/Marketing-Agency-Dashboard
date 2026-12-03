-- The Bot door: how an AI agent (a Grok Bot, or any other that can call a
-- web address) works with the CRM.
--
-- 2026-12-03: "How can I connect the CRM to Grok Bots and have it do work
-- like optimize ads."
--
-- A Bot never signs in to Meta or Google. The CRM already holds those
-- connections and the Ad Doctor's rules, so the Bot comes through one door
-- (the bot-door function) with a key, and through it can do three things:
-- READ what the CRM knows (the clients, their numbers, the Ad Doctor's
-- verdict on every ad), PROPOSE a change (pause this ad, here is why), and
-- REPORT what it did. A proposal changes nothing. A person approves it in
-- the CRM, and the CRM makes the change the way it always has. So the door
-- cannot spend, pause or publish anything by itself, whatever a Bot was
-- told or tricked into asking for.
--
--   bot_keys        one row per key. The key itself is shown once, to the
--                   admin who made it, and never stored: only its SHA-256.
--                   Revoking a key shuts the door for that Bot at once.
--   bot_proposals   what a Bot proposed, and what became of it.
--   bot_runs        what a Bot says it did on each run.
--   bot_key_create  an admin makes a key and sees it once.
--   bot_key_revoke  an admin shuts one.
--
-- With no key made, the door is shut to everyone.
--
-- Run this whole file in the SQL editor. Safe to run more than once.

create table if not exists public.bot_keys (
  id uuid primary key default gen_random_uuid(),
  -- What the Bot is called in the CRM and in the channel: "Ads Bot".
  name text not null,
  key_hash text not null unique,
  -- The last four characters of the key, to tell two keys apart.
  hint text not null,
  created_by uuid,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);

create table if not exists public.bot_proposals (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  -- The name on the key that proposed it.
  bot text not null,
  -- pause_ad: the CRM can do it on approval. note: a recommendation in
  -- words, for a person to act on.
  kind text not null check (kind in ('pause_ad', 'note')),
  ad_id text,
  ad_name text,
  summary text not null,
  why text,
  status text not null default 'waiting' check (status in ('waiting', 'done', 'declined', 'failed')),
  -- What happened on approval, in words (Meta's answer when it refused).
  result text,
  decided_by text,
  decided_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists bot_proposals_status_idx on public.bot_proposals (status, created_at desc);

create table if not exists public.bot_runs (
  id uuid primary key default gen_random_uuid(),
  bot text not null,
  job text not null,
  summary text not null,
  numbers jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists bot_runs_created_idx on public.bot_runs (created_at desc);

alter table public.bot_keys enable row level security;
alter table public.bot_proposals enable row level security;
alter table public.bot_runs enable row level security;

do $$
begin
  -- Keys: admins may look (there is only a hash to see). Nobody writes the
  -- table from the CRM; the two functions below do.
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'bot_keys' and policyname = 'bot_keys_admin_read') then
    create policy bot_keys_admin_read on public.bot_keys for select to authenticated using (public.is_admin());
  end if;
  -- Proposals: the team reads them and decides them. Only the door adds one.
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'bot_proposals' and policyname = 'bot_proposals_read') then
    create policy bot_proposals_read on public.bot_proposals for select to authenticated using (true);
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'bot_proposals' and policyname = 'bot_proposals_decide') then
    create policy bot_proposals_decide on public.bot_proposals for update to authenticated using (true) with check (true);
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'bot_runs' and policyname = 'bot_runs_read') then
    create policy bot_runs_read on public.bot_runs for select to authenticated using (true);
  end if;
end $$;

-- Makes a key. The answer carries the key itself, once: it is not stored,
-- and nothing can show it again.
create or replace function public.bot_key_create(p_name text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_name text := nullif(btrim(left(coalesce(p_name, ''), 60)), '');
  v_key text;
  v_id uuid;
begin
  if not public.is_admin() then
    raise exception 'Only an admin can make a Bot key.';
  end if;
  if v_name is null then
    raise exception 'Give the Bot a name first.';
  end if;
  v_key := 'wcb_' || encode(gen_random_bytes(24), 'hex');
  insert into public.bot_keys (name, key_hash, hint, created_by)
  values (v_name, encode(sha256(convert_to(v_key, 'UTF8')), 'hex'), right(v_key, 4), auth.uid())
  returning id into v_id;
  return jsonb_build_object('id', v_id, 'name', v_name, 'key', v_key);
end $$;

revoke all on function public.bot_key_create(text) from public, anon;
grant execute on function public.bot_key_create(text) to authenticated;

-- Shuts a key. The Bot holding it is refused from the next call on.
create or replace function public.bot_key_revoke(p_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Only an admin can shut a Bot key.';
  end if;
  update public.bot_keys set revoked_at = now() where id = p_id and revoked_at is null;
  return found;
end $$;

revoke all on function public.bot_key_revoke(uuid) from public, anon;
grant execute on function public.bot_key_revoke(uuid) to authenticated;
