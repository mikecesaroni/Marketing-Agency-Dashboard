-- Call taps and Meta call-ad calls, per ad per day.
-- Run once in the Supabase SQL Editor. Safe to run again.
--
-- contacts
--   Pixel Contact events: a tap on a tel: button on a landing page.
--   The sync prefers offsite_conversion.fb_pixel_contact, then
--   contact_website, then contact or onsite_web_contact when only one of
--   those is present. The names overlap, so they are not added.
--   This is not a lead. Cost per lead stays spend / leads.
--
-- call_ad_calls
--   Meta call ads. click_to_call_native_call_placed when Meta reports it,
--   otherwise click_to_call_call_confirm. Those two are not added.
--   Not a call tap and not a lead.
--
-- Both are nullable integers, default 0. A row the sync has not rewritten
-- yet reads as 0. Row level security on ad_daily is left as it is.

alter table public.ad_daily add column if not exists contacts integer default 0;
alter table public.ad_daily add column if not exists call_ad_calls integer default 0;

comment on column public.ad_daily.contacts is
  'Pixel Contact events per ad per day (call taps). Not leads.';

comment on column public.ad_daily.call_ad_calls is
  'Meta call-ad calls per ad per day. Not call taps and not leads.';
