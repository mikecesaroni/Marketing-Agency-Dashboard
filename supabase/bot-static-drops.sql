-- Statics a Bot makes: handed in through the Bot door, and held until a
-- person says yes.
--
-- 2026-12-04, from the Bot that publishes: "I don't see a way to put a
-- static on the drop board from my side. Is the Static Ads Designer able to
-- upload there, or does someone on the team do that?" And the answer:
-- "yes allow this", with a one-click human approval before a Bot can launch
-- them.
--
-- A Bot-made static is stored the way an editor's is (supabase/static-drops.sql):
-- the files under ads/<client>/<stamp>-<size>, one saved_ads row. Three
-- columns on its files tell it apart and hold the gate:
--
--   made_by_bot      the name on the key that handed it in. Null on
--                    everything a person put in.
--   bot_approved_at  when a person approved it. Until then no Bot can
--                    publish it or ask for words for it: the door's ready,
--                    write_copy and publish all leave it out.
--   bot_approved_by  who.
--
-- THE GATE IS A PERSON'S. The approval is written from a signed-in browser
-- (the Content page's "Approve for Bots"), under the same policy that lets
-- the team clear a static off the board. The Bot door has no call that
-- writes it, and a Bot holds nothing but its door key.
--
-- A person publishing it themselves needs no approval first: that click is
-- a person deciding.
--
-- Run this whole file in the SQL editor. Safe to run more than once.

alter table public.client_files add column if not exists made_by_bot text;
alter table public.client_files add column if not exists bot_approved_at timestamptz;
alter table public.client_files add column if not exists bot_approved_by text;

comment on column public.client_files.made_by_bot is 'The name on the Bot key that handed this static in through the Bot door. Null on everything a person put in.';
comment on column public.client_files.bot_approved_at is 'When a person approved a Bot-made static. Until then no Bot can publish it. Only the CRM in a signed-in browser writes this, never the Bot door.';
comment on column public.client_files.bot_approved_by is 'Who approved it.';
