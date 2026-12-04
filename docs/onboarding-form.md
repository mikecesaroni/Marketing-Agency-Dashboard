# The client onboarding form

One link, one form, nine short steps, filled in by the client before the
onboarding call. `/onboarding/<token>`. The question set lives in
`src/lib/clientForm.js` and is pinned by `scripts/check-client-form.mjs`.

| Step | Asks for | Why |
|---|---|---|
| Your business | name, owner, phone, email, trade, years, website, phone for ads, monthly revenue, team size | the ad and the profile |
| Where you work | home base, **mile radius** (required, chips for 15/25/40/60), cities to target or skip | this is exactly where the ads run |
| What you sell | services, the job they want more of, who they work for, average job value, rough prices, jobs to avoid, seasons, maintenance plan, financing, Spanish | what the ads lead with |
| Why you | **what makes you better than competitors** (required), ideal customer, offers and guarantees, licences and certifications, competitors | the ad copy itself |
| You on Google | Google Business Profile, star rating and count, how reviews are asked for and answered, how often the profile is updated, map ranking, Local Services Ads, Search ads, SEO, other listings | the checkup |
| Your website and ads | the website and what is on it, whether its calls are tracked, which logins they hold, social profiles, Meta ads, ad spend, ad budget with us, photos and video, going on camera | the checkup |
| When a lead comes in | where leads come in, who answers, the phone line, missed calls, after hours, how many calls get booked, reply speed, the inbox, follow-up, open estimates, where customers are kept, the past customer list, what to ask a lead | the checkup |
| Where you are headed | where jobs come from, leads a week, room for more work, close rate, offline, hiring, the one thing they want most, a 90-day win, what they tried before | what the plan is aimed at |
| Your account | legal name, entity type, EIN, address, time zone, phone, email, area code, website, authorised rep, opt-in method, review link, booking link, privacy page | the GoHighLevel build and text registration |

## The marketing checkup (2026-12-04)

"Revamp the questions on the onboarding form so you can make a plan on what
areas we need to optimise based on if they do or do not have the basic stuff
set up... totally redo all questions."

The three middle steps, and parts of the others, are the checkup: 43
questions about what the client already has in place. Every one is answered
with a tap (one answer, or all that apply), bar one optional story. The
lesson of the first round, below, was that a typed optional question is a
blank; a plan cannot be built from a blank. Where a client could honestly
not know, "not sure" is an answer.

It covers what they named (Google Business Profile, Local Services Ads, Meta,
the website, SEO), the nine systems in the picture they sent (a working
website, missed call text back, printing, one inbox, a business phone, local
SEO, a review funnel, campaigns to past customers, automatic lead follow-up),
and what research added: who answers after hours, how many calls get booked,
whether open estimates are chased, a maintenance plan, financing, hiring,
Spanish-speaking customers, which logins they hold, and their other
listings.

The questions and their answer keys are in `src/lib/marketingCheckup.js`.
The answers are kept together in one column, `onboarding_intake.checkup`
(`supabase/onboarding-checkup.sql`), so a new question never needs a
database change. The 90-day roadmap is built from them: `docs/roadmap.md`.

The typed questions the ads are written from kept their columns, so every
answer already on file still reads and the ad copy, the scripts and the
reports are fed the way they were.

Every client is on GoHighLevel now, so the account step is part of the one
form rather than a second link; `clients.ghl_plan` defaults to true for new
clients. The account step is pre-filled from the business step (legal name,
phone, email, website, owner as the authorised rep) so the EIN is about the
only thing left to type.

## What was dropped in the first round, and why

Read off the sixteen intakes in the database on 2026-09-25. Questions that
four or fewer clients had ever answered were removed: average job value,
customer age range, brand colours, the three "do you have photos / video /
logo" boxes, leads needed per month, LSA budget, bad experiences with past
marketers, offer headline and fine print, guarantee as a separate line, words
to avoid, booking URL on the intake (it is on the account step), response
time, CRM system (it is GoHighLevel now), main goal and 90-day success merged
into one. On the account side: DBA, terms page, a second service area and a
second pricing box that duplicated the business steps, the sample text
message nobody wrote.

## How it saves

Each Continue writes that step through the token functions
(`onboarding_link_save_intake` / `onboarding_link_save_ghl`), so a client who
stops halfway loses nothing. Required questions block Continue and are marked
in red. "Send it in" on the last step saves both halves with the submitted
flag, which is what the client page and the dashboard read. A returning
client who already sent the business half lands on the account step.

Older links still work: `?form=intake` shows everything but the account step,
`?form=ghl` only the account step. The "Account step only" link is what the
client page sends when a client is on the plan but the details are missing.
