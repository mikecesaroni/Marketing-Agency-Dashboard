# The client onboarding form

One link, one short form, filled in by the client before the onboarding call.
`/onboarding/<token>`. The question set lives in `src/lib/clientForm.js` and
is pinned by `scripts/check-client-form.mjs`.

| Question | Stored as | Call sheet |
|---|---|---|
| Business name | `onboarding_intake.business_name` | question 19, Confirm |
| Owner name | `onboarding_intake.owner_name` | question 1, Confirm |
| Owner personal cell | `onboarding_intake.contact_phone` | question 2, Confirm |
| Advertised business phone | `onboarding_intake.phone_for_ads` | question 111, Confirm |
| Website | `onboarding_intake.website` | question 25, Confirm |
| Service area | `onboarding_intake.service_area` | question 44, Confirm |
| Main services | `onboarding_intake.services_offered` | question 37, Confirm |
| Best time for the onboarding call | `onboarding_intake.checkup.signup_call_time` | shown at the top of the call sheet |
| Anything else we should know? | `onboarding_intake.checkup.signup_notes` | shown at the top of the call sheet |

Business name, owner name, cell, service area and main services are required.
The other four are optional. Save for later writes without sending the form
in. Send it in sets `onboarding_links.intake_submitted_at`, which is what
starts the roadmap email. It does not mark the GoHighLevel account step done.

## What moved to the call

Everything else the old nine-step form asked (the checkup taps, the offer,
the EIN, the budgets, and the rest) is filled by the team on the call sheet,
or on the roadmap card for the checkup. The columns were not dropped. A save
from the short form writes only the keys above, so an answer already stored
is left as it was.

Those older answers still show when a teammate opens the intake on the client
page, and they still pre-fill the call sheet with a Confirm tag.

The two notes live inside the checkup column because that column already
exists. They are not checkup answers. Saving the checkup on the roadmap card
copies them through. A checkup that is only those two notes does not count
as the marketing checkup.

## Older links

`?form=ghl` still opens the account step (legal name, EIN, address). That is
for a link that was already sent that way. `?form=intake` is the same short
form as the plain link.

The Bot door `intake` action still returns every answer key that is filled
in, including keys the short form no longer asks. The two notes come back
inside `checkup` when the client wrote them.
