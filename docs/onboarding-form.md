# The client onboarding form

One link, ten sections, filled in by the client before the access call.
`/onboarding/<token>`. The questions live in `src/lib/intakeQuestions.js`.
The save rules live in `src/lib/clientForm.js` and are pinned by
`scripts/check-client-form.mjs`.

A save writes only the columns and unconfirmed call-sheet answers this form
owns. Revenue, the team's call notes, and any checkup answer the form does
not ask are left as they were. Gate facts (financing, 24/7, claims, offers,
the 2FA contacts) show up on the call sheet with Confirm. They do not pass
the launch gate until a person ticks them.

Sending the form in sets `onboarding_links.intake_submitted_at` to now, the
same as before. That stamp is what starts the 90-day roadmap email. The email
goes out once; a later submit asks again only if the first one was skipped.
The email needs 8 of the 16 key checkup answers, and those 16 are on the form.

`?form=ghl` still opens only the registration section. `?form=intake` is the
full form.

Files (logo, photos, video, insurance certificate) go to the private
`intake-files` bucket. The link shows a booking page when one is saved under
Signup link, and otherwise asks us to call.

Run `supabase/intake-v2.sql` in the SQL editor before the new form is used.
Deploy `onboarding-upload` and `onboarding-beacon` with JWT verification off.

## The offers reach every writer (2026-12-14)

"Does the onboarding form ask for offers they run" and then "fix the offers so the writers use them". Section 3 asks a dozen offer questions, saved in three places: the intake row (3.1 the offer, 3.2 the headline, 3.3 the small print, 3.7 the guarantee, 3.8 the warranties, 3.9 financing yes or no), the call sheet (3.5 which offers are OK in ads, 3.6 offers never to run, 3.10 to 3.12 the financing provider, terms, minimum job and disclaimer; the client's answer sits in `client_call_sheet.answers` until the team confirms it into a column) and `client_offers` (3.4 the specials, each with an end date and the client's OK).

Before this the writers read some of it under the wrong names. The ad copy writer got the offer (3.1) as "What the button says" and, when the headline was blank, the warranties (3.8) as "The offer to run"; the specials, the never-run list and the financing terms reached no writer.

Now one reader, `supabase/functions/_shared/offerFacts.js`, turns all of it into labelled lines, and every writer gets the same ones:

- **The offer to run:** the headline with the client's own words ("Free tune-up (in their words: $50 off any repair)"), else whichever is filled, else the first running special, else an older client's typed offers. Warranty chips alone are never the offer.
- **Small print on the offer.**
- **Specials running now (OK to advertise):** from the specials list, dropped once their end date passes, kept only when the team ticked them OK or the client did and did not say "do not put these on ads" or "none right now". Memberships are not specials.
- **Offers they never want run (never write these):** a hard rule in every writer's prompt.
- **Guarantee** and **Warranties** (as proof, not the offer).
- **Financing:** "Yes. Advertise it as: As low as $99/mo, through GreenSky, minimum job $1,500. Required disclaimer: ..." or "No. Never mention financing, payments or nothing down." With yes and no terms on file: low monthly payments and never a figure. The team's confirmed answer wins over the client's.

Who reads them:

- **ad-copy** (every ad copy writer: the Studio, the publish page, copy-ahead, the Bot door's write_copy) reads the three places itself by client id, so no caller had to change, and has an OFFERS rule. The offer-as-button line is gone. Deployed from `deploy.ts` now, which loads `model.js` at a pinned commit.
- **script-studio** (the client's video scripts): the brief carries the lines and the rule, financing follows the team's answer, and the script check counts a special's price as on file and an offer that is only on the specials list as an offer.
- **The chat and Make 3 ads** (`clientBrief.js`, read through `src/lib/offerFactsStore.js`): the lines replace the old "Offer to get leads" and "Current offers", with the rule.

Pinned by `scripts/check-offer-facts.mjs` and `scripts/check-script-studio.mjs`.
