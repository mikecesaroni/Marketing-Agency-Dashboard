-- The marketing checkup (2026-12-04). Applied live as the migration
-- onboarding_marketing_checkup.
--
-- "Revamp the questions on the onboarding form so you can make a plan on
-- what areas we need to optimise based on if they do or do not have the
-- basic stuff set up... so we can get a 90 day roadmap for each client."
--
-- The onboarding form now asks what a client already has in place (Google
-- Business Profile, reviews, Local Services Ads, SEO, the website, Meta ads,
-- how a lead is answered and followed up, past customers, print) as
-- tap-to-answer questions. The answers are kept together in one column, as
-- { question key: answer }: a string for a one-answer question, a list for a
-- tap-all-that-apply one. The questions and their answer keys are in
-- src/lib/marketingCheckup.js, and the 90-day roadmap is built from them
-- (src/lib/roadmap.js).
--
-- One column, so a new question never needs a change here.
--
-- Nothing else changes. onboarding_apply() already writes any column of
-- onboarding_intake the form sends, casting it to the column's type, so the
-- client's form saves the checkup through the same token function as the
-- rest of its answers (onboarding_link_save_intake). The team writes it
-- from the client page under the table's own staff policy.

alter table public.onboarding_intake add column if not exists checkup jsonb;
comment on column public.onboarding_intake.checkup is 'The marketing checkup answers, { question key: answer } (src/lib/marketingCheckup.js). The 90-day roadmap is built from them.';
