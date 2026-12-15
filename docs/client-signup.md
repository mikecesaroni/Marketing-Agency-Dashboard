# Signup links

Added 2026-11-27: "make a way so I can have the option to do this: get a
link where the client can pay the setup and monthly subscription based on
the tier I click, then when that is paid they fill out the onboarding form,
then they show up as a new client in the CRM."

One link per new client, `/join/<token>`. They pay through it, then fill in
the onboarding form, and they are in the CRM without anybody adding them.
The add form (Clients, New Client) is still there for everything else.

## Making one

Clients page, **Signup link** (beside New Client):

- **Business name** (required: it names the link and the client it makes)
  and their email (optional: typed into Stripe's checkout for them).
- **Plan**: $1,500 plan, Meta and Google, $3,500 plan. The plan is the
  monthly price.
- **Setup fee**: the amount the standard setup link charges ($2,500
  today), **$1,500** or **$500** (each its own Stripe link, added
  2026-12-04 and 2026-12-02), or **No setup fee**. One that has no Stripe
  link saved is greyed out.
- **Get the link**, then Copy link or Copy message.

Under it, **Links out**: every link and where it stands: Not opened yet,
Opened not paid yet, one payment in, Paid waiting on their form, Signed up.
Copy the link again, or Cancel one nobody has paid on (it then opens as "not
valid").

A link can only be made for what Stripe can charge. It uses the same saved
Payment Links as the client Billing tab (Payments, Stripe): the setup fee
links (the standard one, the $1,500 one and the $500 one) and one subscription link per
price. A plan with no subscription link
saved gets an amber line saying so instead of a link; today that is the
$3,500 plan. Odd deals (a $1,750 plan, a split setup fee) still go through
New Client and the custom links on the client's Payments card.

## What the client sees

Dark, with the Working Class mark, like their other pages:

1. **Your plan**: the package, the price a month, the setup fee, what it
   includes.
2. Numbered steps: **Pay the setup fee** (not shown when waived), **Start
   your monthly plan**, **Tell us about your business**.
3. They pay without leaving the page (see below). The page asks again every
   five seconds while it is in front, every two while a checkout is open,
   and the moment they come back to it, so a step ticks itself once the
   payment lands. "Check again" does it by hand.
4. The form step is locked until the payments are in. When the money lands
   while the page is open, the page says "Your payment is in. Opening your
   form" and opens their onboarding form (`/onboarding/<token>`, the same
   form as always) in the same tab by itself. Opened later, already paid,
   it is one button.
5. With the form in: "You are all set."

### Paying without leaving the page (2026-12-02)

"Can we make it so they stay on same page when they pay the fees and it
does not open a new window to pay each fee then they have to come back to
fill out the form."

Stripe does not let its checkout be drawn inside another page, so it cannot
sit in the middle of ours. What the page does instead:

- A pay button opens the checkout in **one small window over the page**,
  not a new tab. The signup page stays where it is behind it.
- The page runs that window. When the setup fee lands it **sends the same
  window on to the monthly plan**, so both payments are one sitting. When
  nothing is left to pay it **closes the window**.
- Then the **form opens by itself**.
- While a checkout is open, the button is replaced by a line saying so, with
  "Close the window".

Where a browser will not open the small window (most phones open a tab
instead), the button is the plain link it always was. They pay in the tab
and come back, and the page still opens the form by itself.

**One setting in Stripe makes phones seamless too.** On each Payment Link
(both setup fee links and every subscription link): After payment, choose
"Don't show confirmation page", and redirect customers to
`https://<the address client links go out on>/join/back`. That address
closes the checkout window, or on a phone takes them straight back to their
signup. It works without this setting; with it nobody is left looking at
Stripe's thank-you page.

Not checked against the real Stripe from here: whether Stripe's checkout
lets the page that opened it keep hold of the window. If it does not, the
window stays open on Stripe's thank-you page until they close it, and
everything after that is the same.

It never offers a button that charges a different amount than the signup
owes; without a matching link it says the payment link is on its way.

## What the team's channel hears (2026-12-02)

"Make sure there is a CRM update message when a client pays through the
onboarding link and when they finish the form."

A signup posts to the Slack channel at every step, each one once:

| When | The post |
|---|---|
| The first payment lands and makes the client | "New client added to the agency", with the plan and the fees |
| Each payment through the link | "Payment in": who paid the setup fee or started the monthly plan, and what is still to come (the other payment, or the form) |
| The onboarding form is sent | "Form in" |

The payment post is made by the database itself
(`supabase/signup-payment-note.sql`): a trigger on the payments table posts
the line the instant a payment for a client who came through a signup link
becomes paid. It does not depend on anybody's page being open, it is not
held back by quiet hours, and it can never fail a payment: anything that
goes wrong inside it is swallowed and the payment is booked as usual. A
setup fee paid in two parts is announced when the whole of it is in.

The form post is sent by the form page the moment the form is submitted,
and the quarter-hour alert run sweeps for any the page did not get to send.

Every post is logged in `team_digests`, so nothing is posted twice.

## The Slack invite (2026-12-04)

"Add Slack link into copy message or have it in the form. And say this will
be our primary form of communication going forward so join now."

One invite link, saved on the Clients page under Signup link, in the **Slack
invite link** box. It goes out in three places, each with the line "This
will be our primary form of communication going forward, so join now.":

| Where | What the client sees |
|---|---|
| **Copy message** on a new signup link | The message ends "Also join our Slack here:", the link, and the line |
| Their signup page (`/join/...`) | A "Join our Slack" card under the steps, at every stage |
| Their onboarding form | "One last thing: join our Slack" on the thank-you screen, for every client who sends the form, whichever way they were added |

With no invite saved, all three leave it out and nothing else changes.

The link is in settings (`app_settings.client_slack_invite`), never in the
code: the repo is public and the link lets whoever holds it into the
workspace. Only signed-in staff can read that table. The client's pages get
it through the token functions they already read with (`client_signup_load`
and `onboarding_link_load`, `supabase/client-slack-invite.sql`). Only an
https address on slack.com is ever shown.

Two things to know about Slack's side:

- An invite link from Slack can run out (it has an end date and a number of
  uses, set when it is made). When a client says it does not work, make a
  new one in Slack and paste it into the box.
- Whoever joins with it is a full member of the workspace and can open any
  public channel. Keep the CRM updates channel and anything else that is
  the team's own private.

## How a signup becomes a client

**Nobody is a client until money arrives.** A signup is a row in
`client_signups`, not in `clients`, so nothing shows on the Clients list,
the tiers, the brief or the books for a link nobody paid.

1. The page's Stripe buttons carry the **signup's** id as
   `client_reference_id` (`payLink`).
2. Stripe tells the webhook (`supabase/functions/stripe-webhook`). It finds
   no client with that id and asks `client_signup_claim(id)`.
3. The claim makes the client: name, plan, monthly fee, setup fee, an
   onboarding form link, and the billing schedule (the setup fee when there
   is one, and twelve months from today, the rows Billing Setup writes). It
   locks the signup first, so two payments arriving together make one
   client. Every later payment on the link gets the same client back.
4. The webhook books the payment to them exactly as it does for any client
   (the Stripe customer is linked, the scheduled row is ticked) and tells
   the Slack channel "New client added to the agency" through team-digest.
5. The next time anybody has the CRM open, `finishSignups`
   (`src/lib/clientSignupStore.js`, run from `Layout`) makes Ken's
   onboarding tasks for them and tells the channel if the webhook could not.
   Each signup is claimed first with a write only one browser can win, so
   two people online make one set of tasks.

So the client is on the Clients list the moment the first payment lands,
with the form still to come (the list and the brief show "form not in" the
way they do for any new client). If the claim cannot be reached, the
payment is parked in the unmatched queue on the Payments page like any
payment the CRM cannot place: visible, never lost.

A subscription's first invoice can reach the webhook before its checkout
does. It is parked for a moment and booked to the new client when the
checkout lands (the same rescue an ordinary client's first month gets).

## The pieces

| Piece | Where |
|---|---|
| Table, the token read, the claim, the list, the link preview name | `supabase/client-signups.sql` (applied live 2026-11-27) |
| What a link charges, what the page says, where a link stands | `src/lib/clientSignup.js` |
| Reads, writes, finishing a signup | `src/lib/clientSignupStore.js` |
| The client's page | `src/pages/ClientJoinPage.jsx` |
| The maker and the list | `src/components/SignupLinkPanel.jsx`, on `src/pages/ClientsPage.jsx` |
| The Slack invite | `src/lib/slackInvite.js`, `src/lib/slackInviteStore.js`, `supabase/client-slack-invite.sql` |
| The webhook's signup path | `claimSignup` in `supabase/functions/stripe-webhook/index.ts` (v31) |
| Link preview | `netlify/lib/preview.js` (`join`), `public/og-get-started.png` |

`client_signup_load(token)` is the only thing the anon key can call: it
returns the plan, what is paid, the Stripe links, the Slack invite and, once
any payment is in (both, before 2026-12-15), the onboarding form's token. `client_signup_claim` is the service key's
alone. The table is the team's (RLS).

Pinned by `scripts/check-client-signup.mjs`, the signup section of
`scripts/check-payments.mjs` (the webhook against a stand-in database), and
the public-site, link-preview and home-screen checks.

## To make it complete in Stripe

- A **$3,500 a month** Payment Link pasted into Payments, Stripe, so the
  $3,500 plan can get a signup link.
- Nothing else. No redirect needs setting on the Payment Links: the
  client's own tab updates by itself when they come back to it.

## The form opens on the first payment (2026-12-15)

"Make so they can also start filling out onboarding form even if monthly is
not paid yet." The form used to stay locked until both the setup fee and the
monthly plan were in. Now it opens as soon as either one is: the first
payment makes the client and its onboarding link, and `client_signup_load`
hands the link back from then on (`supabase/client-signups.sql`, applied).

- The page still shows the monthly button, and the form step says what is
  still owed: "You can start this now. Your monthly plan still needs to
  start before we get to work, and its button is above." (or the setup fee,
  when the plan came first).
- The page only jumps to the form by itself once everything is paid, so a
  checkout window moving from the setup fee to the monthly plan is never
  interrupted.
- The locked step reads "It opens here as soon as your first payment is in."
- The CRM's signup list adds ", form in" to "Setup fee paid, monthly not
  started" when the form came first. The channel hears the form as it always
  did (team-digest reads the onboarding link), and the payment lines say
  what is still owed.

`signupPlan` in `src/lib/clientSignup.js`, pinned by
`scripts/check-client-signup.mjs`.
