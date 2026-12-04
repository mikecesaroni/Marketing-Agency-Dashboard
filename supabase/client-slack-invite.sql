-- The Slack invite a new client is sent (2026-12-04).
--
-- "Add Slack link into copy message or have it in the form. And say this
-- will be our primary form of communication going forward so join now."
--
-- The invite is one row in app_settings, key client_slack_invite, typed on
-- the Clients page under Signup link. Only signed-in staff can read that
-- table. The client's two pages get the invite through the token functions
-- they already read with:
--
--   client_signup_load   the signup page. The key joins the list of settings
--                        it hands over (supabase/client-signups.sql has the
--                        whole function, with the key in the list).
--   onboarding_link_load the form. It gains slack_invite, shown on the
--                        thank-you screen. The whole function is below, and
--                        this copy is the current one: it replaces the copies
--                        in ghl-setup.sql and drive-folder-link.sql.
--
-- Nothing is saved here. The invite itself is typed in the CRM, never
-- written in this file: the repo is public.

create or replace function onboarding_link_load(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_client_id uuid;
  v_result jsonb;
begin
  v_client_id := onboarding_link_client(p_token);

  select jsonb_build_object(
    'client_name', c.name,
    'intake', coalesce(to_jsonb(i.*) - 'id' - 'client_id', '{}'::jsonb),
    'ghl', coalesce(to_jsonb(g.*) - 'id' - 'client_id', '{}'::jsonb),
    'intake_submitted_at', l.intake_submitted_at,
    'ghl_submitted_at', l.ghl_submitted_at,
    'drive_connected', c.drive_folder_id is not null,
    'slack_invite', (select a.value from app_settings a where a.key = 'client_slack_invite'),
    -- The folder is theirs: we make it, share it with them and link it here,
    -- and the form hands them the link so their photos land in the right place.
    'drive_folder_url', case when c.drive_folder_id is not null
      then 'https://drive.google.com/drive/folders/' || c.drive_folder_id || '?usp=sharing' end
  )
  into v_result
  from clients c
  join onboarding_links l on l.client_id = c.id and l.token = p_token
  left join onboarding_intake i on i.client_id = c.id
  left join ghl_setup g on g.client_id = c.id
  where c.id = v_client_id;

  return v_result;
end;
$$;
grant execute on function onboarding_link_load(text) to anon, authenticated;
