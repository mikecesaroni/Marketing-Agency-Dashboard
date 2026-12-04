-- Bots and the 90-day roadmap (2026-12-04). Applied live as the migration
-- bot_roadmap.
--
-- "Make sure when the Grok bot is linked we get the 90 day report sent to
-- it and Grok will start delegating."
--
-- A Bot reads a client's roadmap through the door and hands its steps out
-- as tasks (supabase/functions/bot-door/roadmapActions.js). Here:
--
-- 1. tasks.roadmap_step: which roadmap step a task is. One task per step per
--    client, held by the database, so a job run twice makes nothing twice.
-- 2. A Bot can be woken the moment a roadmap is ready: its wake address is
--    kept on its key, the key that goes with it in the vault, and a trigger
--    on roadmap_emails makes the call.
--
-- A trigger here can never fail an email or a form: anything that goes
-- wrong inside it is swallowed.

-- 1. Which step of their roadmap a task is.
alter table public.tasks add column if not exists roadmap_step text;
create unique index if not exists tasks_one_per_roadmap_step on public.tasks (client_id, roadmap_step) where roadmap_step is not null;

-- 2. Where to wake a Bot. The address is not a secret; the key that goes
--    with it is, and lives in the vault under bot_wake_<the key's id>.
alter table public.bot_keys add column if not exists wake_url text;

-- Sets, replaces or clears a Bot's wake address and the key sent with it.
-- An empty address clears both. An empty key sends the wake with no key.
create or replace function public.bot_wake_set(p_id uuid, p_url text, p_secret text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_url text := nullif(btrim(coalesce(p_url, '')), '');
  v_secret text := nullif(btrim(coalesce(p_secret, '')), '');
  v_name text := 'bot_wake_' || p_id::text;
  sid uuid;
begin
  if not public.is_admin() then
    raise exception 'Only an admin can change a Bot.';
  end if;
  if not exists (select 1 from public.bot_keys b where b.id = p_id and b.revoked_at is null) then
    raise exception 'That Bot key is not open.';
  end if;
  if v_url is not null and (length(v_url) > 600 or v_url !~* '^https://[a-z0-9.-]+(:[0-9]+)?(/[^[:space:]]*)?$') then
    raise exception 'The wake address has to be a web address that starts with https://';
  end if;
  if v_secret is not null and length(v_secret) > 600 then
    raise exception 'That key is too long.';
  end if;

  update public.bot_keys set wake_url = v_url where id = p_id;
  select s.id into sid from vault.secrets s where s.name = v_name;
  if v_url is null or v_secret is null then
    if sid is not null then
      delete from vault.secrets where id = sid;
    end if;
  elsif sid is null then
    perform vault.create_secret(v_secret, v_name, 'The key sent with the wake call to a Bot when a roadmap is ready');
  else
    perform vault.update_secret(sid, v_secret);
  end if;
end $$;
revoke all on function public.bot_wake_set(uuid, text, text) from public, anon;
grant execute on function public.bot_wake_set(uuid, text, text) to authenticated;

-- A roadmap has just been emailed, so it exists and is ready: wake every
-- open Bot that has a wake address. The call says which client and nothing
-- about them; the Bot reads the roadmap through the door with its own key.
create or replace function public.bot_wake_on_roadmap() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  k record;
  secret text;
  cname text;
begin
  begin
    if new.status <> 'sent' then
      return new;
    end if;
    if tg_op = 'UPDATE' and old.status is not distinct from new.status then
      return new;
    end if;
    select c.name into cname from public.clients c where c.id = new.client_id;
    cname := coalesce(nullif(btrim(cname), ''), 'a client');
    for k in select b.id, b.wake_url from public.bot_keys b where b.revoked_at is null and b.wake_url is not null loop
      secret := null;
      select s.decrypted_secret into secret from vault.decrypted_secrets s where s.name = 'bot_wake_' || k.id::text limit 1;
      perform net.http_post(
        url := k.wake_url,
        headers := jsonb_build_object('Content-Type', 'application/json')
          || case when secret is not null and secret <> '' then jsonb_build_object('Authorization', 'Bearer ' || secret) else '{}'::jsonb end,
        body := jsonb_build_object(
          'event', 'roadmap_ready',
          'client_id', new.client_id,
          'client', cname,
          'text', 'A 90-day roadmap is ready for ' || cname || '. Run the roadmap hand-out job: read it through the CRM Bot door and hand out its steps.'
        ),
        timeout_milliseconds := 30000
      );
    end loop;
  exception when others then
    -- The email went either way.
    null;
  end;
  return new;
end $$;
revoke all on function public.bot_wake_on_roadmap() from public, anon, authenticated;

do $$
begin
  if not exists (
    select 1 from pg_trigger
    where tgname = 'bot_wake_on_roadmap' and tgrelid = 'public.roadmap_emails'::regclass and not tgisinternal
  ) then
    create trigger bot_wake_on_roadmap
      after insert or update of status on public.roadmap_emails
      for each row execute function public.bot_wake_on_roadmap();
  end if;
end $$;
