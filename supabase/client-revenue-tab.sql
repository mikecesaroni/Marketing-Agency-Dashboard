-- The Revenue tab of the client's one link (/revenue/<token>).
--
-- "Make revenue tracker its own tab on client facing CRM" (2026-11-30). The
-- tracker moved off the foot of the Live KPIs page onto a page of its own
-- (src/pages/ClientRevenuePage.jsx). It reads through client_dashboard_load
-- and saves through client_revenue_save, both unchanged, so there is nothing
-- new to store. The one thing the database has to learn is the name behind a
-- /revenue/<token> link, for the preview a message app shows.
--
-- This is the whole definition of client_link_name from now on (it was last
-- written in client-signups.sql): the revenue tab joins the tabs that share
-- the client's dashboard token.
--
-- Run this whole file in the SQL editor. Safe to re-run.

create or replace function public.client_link_name(p_kind text, p_token text)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select case
    when p_kind in ('dashboard', 'scripts', 'videos', 'pay', 'revenue') then (select name from clients where dashboard_token = p_token and archived = false and length(p_token) >= 20 limit 1)
    when p_kind = 'report' then (select c.name from weekly_reports w join clients c on c.id = w.client_id where w.token = p_token and length(p_token) >= 20 limit 1)
    when p_kind = 'join' then (select business_name from client_signups where token = p_token and revoked = false and length(p_token) >= 20 limit 1)
    else null
  end;
$$;
revoke all on function public.client_link_name(text, text) from public;
grant execute on function public.client_link_name(text, text) to anon, authenticated;
