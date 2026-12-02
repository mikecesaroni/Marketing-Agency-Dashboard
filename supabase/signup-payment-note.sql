-- A line in the CRM updates channel the moment a client pays through their
-- signup link.
--
-- 2026-12-02: "Make sure there is a CRM update message when a client pays
-- through the onboarding link and when they finish the form." The new
-- client already had a post (the Stripe webhook asks team-digest for it on
-- the first payment) and so did the finished form (the form page asks, and
-- the quarter-hour alert run sweeps). The money itself did not: the second
-- payment landed without a word.
--
-- This is done in the database, on the payments table, so it does not
-- depend on anybody's browser being open or on the next sweep: the instant
-- a payment for a client who came through a signup link becomes paid, the
-- channel gets one line.
--
--   :dollar: Payment in
--   Northside Heating paid the $500 setup fee through their signup link · Monthly plan not started yet
--   Northside Heating started the $1,500/mo plan through their signup link · All paid. Waiting on their onboarding form
--
-- One line per payment, once: each is logged in team_digests under kind
-- 'client' (the rest of a new client's story; the log's kinds are a fixed
-- list) with the subject signup-pay:<signup id>:<setup|monthly>, and a
-- subject already there is never posted again. What is paid is read the way
-- the signup page reads it (client_signup_state), so a setup fee paid in
-- two parts is announced when the whole of it is in.
--
-- IT CAN NEVER FAIL A PAYMENT. Everything it does is inside a block that
-- swallows any error: a quiet channel, a missing webhook or a bug here
-- leaves the payment booked exactly as it would have been.
--
-- The post goes out through pg_net with the webhook read from the vault at
-- that moment (public.slack_webhook()), the way team reminders do
-- (team-reminders.sql). Only signups that became a client in the last sixty
-- days are looked at, so month thirteen's payment costs nothing.
--
-- Run this whole file in the SQL editor. Safe to run more than once.

create or replace function public.signup_payment_note() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  s record;
  st jsonb;
  setup_in boolean;
  started boolean;
  left_to_do text;
  k text;
  subj text;
  line text;
  hook text;
  cname text;
  amount numeric;
  posted boolean;
  why text;
  rid bigint;
begin
  -- Only a payment that has just become paid.
  if new.status is distinct from 'paid' or new.client_id is null then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.status = 'paid' then
    return new;
  end if;

  begin
    for s in
      select g.id, g.setup_fee, g.monthly_fee
      from public.client_signups g
      where g.client_id = new.client_id and g.claimed_at > now() - interval '60 days'
    loop
      st := public.client_signup_state(s.id);
      setup_in := s.setup_fee <= 0 or coalesce((st->>'setup_paid')::boolean, false);
      started := coalesce((st->>'monthly_started')::boolean, false);
      left_to_do := case
        when setup_in and started and (st->>'form_submitted_at') is not null then 'All paid, and their form is in'
        when setup_in and started then 'All paid. Waiting on their onboarding form'
        when started then 'Setup fee not paid yet'
        else 'Monthly plan not started yet'
      end;
      select c.name into cname from public.clients c where c.id = new.client_id;
      cname := replace(replace(replace(coalesce(nullif(btrim(cname), ''), 'A client'), '&', '&amp;'), '<', '&lt;'), '>', '&gt;');

      foreach k in array array['setup', 'monthly']::text[] loop
        if k = 'setup' and not (s.setup_fee > 0 and coalesce((st->>'setup_paid')::boolean, false)) then
          continue;
        end if;
        if k = 'monthly' and not started then
          continue;
        end if;
        subj := 'signup-pay:' || s.id::text || ':' || k;
        if exists (select 1 from public.team_digests d where d.kind = 'client' and d.subject = subj) then
          continue;
        end if;

        amount := case when k = 'setup' then s.setup_fee else s.monthly_fee end;
        line := ':dollar: *Payment in*' || chr(10) || '*' || cname || '* '
          || case when k = 'setup'
               then 'paid the $' || to_char(amount, 'FM999,999,990') || ' setup fee'
               else 'started the $' || to_char(amount, 'FM999,999,990') || '/mo plan'
             end
          || ' through their signup link · ' || left_to_do;

        hook := public.slack_webhook();
        posted := false;
        why := null;
        if hook is null or btrim(hook) = '' then
          why := 'Slack is not connected';
        else
          begin
            select net.http_post(
              url := hook,
              headers := '{"Content-Type":"application/json"}'::jsonb,
              body := jsonb_build_object('text', line),
              timeout_milliseconds := 30000
            ) into rid;
            posted := true;
          exception when others then
            why := sqlerrm;
          end;
        end if;

        insert into public.team_digests (day, kind, status, reason, slack_status, subject, model)
        values (
          (now() at time zone 'America/New_York')::date,
          'client',
          case when posted then 'sent' when why = 'Slack is not connected' then 'ready' else 'failed' end,
          why,
          case when posted then 'sent' when why = 'Slack is not connected' then 'off' else 'failed' end,
          subj,
          jsonb_build_object('text', line, 'client', jsonb_build_object('id', new.client_id, 'name', cname), 'payment', k, 'amount', amount, 'next', left_to_do)
        );
      end loop;
    end loop;
  exception when others then
    -- The payment is booked either way.
    null;
  end;

  return new;
end $$;

revoke all on function public.signup_payment_note() from public, anon, authenticated;

-- Made once: a trigger cannot be replaced in place, so it is only created
-- when it is not there yet.
do $$
begin
  if not exists (
    select 1 from pg_trigger
    where tgname = 'signup_payment_note' and tgrelid = 'public.payments'::regclass and not tgisinternal
  ) then
    create trigger signup_payment_note
      after insert or update of status on public.payments
      for each row execute function public.signup_payment_note();
  end if;
end $$;
