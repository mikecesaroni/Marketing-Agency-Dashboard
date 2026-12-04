-- The scheduled jobs' own key.
--
-- 2026-12-04. The jobs that call the CRM's functions on a schedule (the
-- weekly reports, the team brief and alerts, the syncs) sent only the
-- site's public key, which anybody can read out of the site. So a function
-- could not tell its own schedule from a stranger, and the ones a schedule
-- calls had to act for everyone.
--
-- Now each job also sends a key of its own in the header x-cron-key. The key
-- is made here, at random, and kept in the vault: nobody has seen it and
-- nothing prints it. A function that a schedule calls asks the database for
-- it (cron_key(), which only the service role may call) and lets the job in
-- when the two match (supabase/functions/_shared/callerGuard.js).
--
-- Run this whole file in the SQL editor. Safe to run more than once: the key
-- is made once and kept, and a job that already sends it is left alone.

do $$
begin
  if not exists (select 1 from vault.secrets where name = 'cron_key') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'cron_key', 'The key the scheduled jobs send to the CRM''s functions');
  end if;
end $$;

-- The key, for the jobs (which run as the database owner) and for the
-- functions (the service role). Nobody signed in, and nobody anonymous.
create or replace function public.cron_key() returns text
language sql security definer set search_path = '' stable as $$
  select s.decrypted_secret from vault.decrypted_secrets s where s.name = 'cron_key' limit 1
$$;
revoke all on function public.cron_key() from public, anon, authenticated;
grant execute on function public.cron_key() to service_role;

-- Every job that calls a function sends the key from now on. The job's own
-- text is only added to: the header is read from the vault each time it
-- runs, so the key is never written into the job.
do $$
declare
  j record;
begin
  for j in
    select jobid, command from cron.job
    where command like '%/functions/v1/%' and command not like '%x-cron-key%' and command ~ 'headers\s*:=\s*''\{[^'']*\}''::jsonb'
  loop
    perform cron.alter_job(
      job_id := j.jobid,
      command := regexp_replace(j.command, '(headers\s*:=\s*''\{[^'']*\}''::jsonb)', '\1 || jsonb_build_object(''x-cron-key'', public.cron_key())')
    );
  end loop;
end $$;
