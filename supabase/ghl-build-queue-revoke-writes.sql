-- GoHighLevel build queue: signed-in users may read, not write.
--
-- ghl_build_jobs and ghl_build_events are read on the Onboarding board.
-- Changes go through the security-definer functions (ghl_build_apply and
-- the rest), which run as the owner. Row level security already blocks a
-- direct write. This takes insert, update and delete off the authenticated
-- role as well, so a write is refused before a policy is considered.
-- The door uses the service role and is not affected.
--
-- Run this whole file in the SQL editor. Safe to run more than once.

revoke insert, update, delete on public.ghl_build_jobs, public.ghl_build_events from authenticated;
