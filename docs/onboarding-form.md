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
