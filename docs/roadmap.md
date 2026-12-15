# The 90-day roadmap

"Make a plan on what areas we need to optimise based on if they do or do not
have the basic stuff set up... so we can get a 90 day roadmap for each client
that is beautifully designed into a PDF." (2026-12-04)

Every client page has a **90-day roadmap** card (jump pill: Roadmap). It
shows where the client stands across twelve parts of their marketing, the
three phases of what we do about it, and a **Download PDF** button that
hands over the whole thing as a designed document to send them.

It is built from the marketing checkup: the tap-to-answer questions about
what the client already has in place. Those used to be on the onboarding
form. The client link no longer asks them. The team fills them on this card
during the call (`docs/onboarding-form.md`).

## Using it

- **A client who filled in the form**: open their page, read the card,
  download the PDF.
- **A client who has not**: **Fill in the checkup** opens the same questions
  on the card. Answer what you know from a call and save. It writes to the
  same place their form does, so the two never disagree.
- **Day one** is today unless you pick another date; the phases are dated
  from it.
- **Copy answers** copies their checkup as plain text, to paste into a note
  or a message.
- A roadmap needs 8 of the 16 key answers. Until then the card says how many
  are in.
- **Openings** (amber, only we see it) lists where a new offer fits this
  client: steps outside their plan, hiring, after-hours calls, no
  maintenance plan, no financing, Spanish, lead sites. It is never in the
  PDF.

A roadmap is never saved. It is rebuilt from the answers every time, so it
cannot go stale: change an answer and the plan changes.

## It emails itself to the client

"Make it so it automatically emails it to the client after it's made."
(2026-12-04)

The moment a client sends in their onboarding form, they are emailed their
roadmap: a short note (what is attached, the three phases in order, what is
costing them most) with the PDF attached. It goes to the email on their
form, from the same sender as the weekly reports, and replies and the copy
go where the weekly reports' do.

- **Once.** The form sent in again does not email them again. If the form
  came in short of answers, it goes when it is sent in again complete.
- **The card says what happened**: "Emailed to ... on Dec 4, when their form
  came in", or why it was not (no email on the form, not enough answers,
  mail not set up, what the mail service said).
- **Email to client** on the card sends it again, any time: for a client
  you answered for on the card, or after their answers changed. It asks
  first, and what goes out is built from the answers as saved.
- **The team's channel is told**: "Roadmap sent", or "Roadmap not sent" with
  the reason, so it can be sent from their page.

How it works: a trigger on the form being sent in calls the `roadmap-email`
function with the form's own token. The function builds the roadmap from
the answers in the database and draws the PDF itself. Nothing a browser
sends is ever attached, so nobody holding a form link can have the agency
email a document of their own making. Every attempt is written to
`roadmap_emails`. A trigger can never fail a form: anything that goes wrong
in it is swallowed and the answers are saved as usual.

**Changing what is emailed.** The function runs the app's own files (the
roadmap, the drawing, the email wording, and its own logic in
`handler.js`), bundled into `model.js` and loaded from this repo at a
pinned commit. After changing any of them: `npm run roadmap-model`, commit
and push, put the new commit id in the two addresses in
`supabase/functions/roadmap-email/index.ts`, and deploy that file (JWT
verification off). `scripts/check-roadmap.mjs` fails when `model.js` is
behind the source, and says so when the pin is behind `model.js`. Until it
is redeployed, the email keeps sending the older roadmap while Download PDF
on the card already makes the new one.

## How it decides

1. **Twelve areas are scored 0 to 100** from the answers: phone and lead
   response, lead follow-up, reviews, Google Business Profile, website, local
   SEO, Local Services Ads, Google Search ads, Facebook and Instagram ads,
   photos and video, past customers, offline and print. An area nobody
   answered has no score and is left out of the total. It is never guessed.
   The overall score weights them; catching a lead counts for more than any
   one way of finding one.
2. **Every gap becomes a step**, saying what we do, what the client does,
   and how anybody can tell it is done.
3. **The order is the argument.**
   - *Catch every lead* (days 1 to 30): the phone, the missed call, the
     five-minute reply, the follow-up. Every dollar spent bringing people in
     is wasted on a call nobody answers.
   - *Get found* (days 31 to 60): Google profile, reviews, Local Services
     Ads, the website, search, and finding the winning ads.
   - *Scale what works* (days 61 to 90): budget behind the winners, past
     customers, the next towns over, offline, and the day-90 review.

   Inside a phase the bigger, cheaper step is picked first, and what the
   client said they want most is pulled forward. A phase holds six steps;
   the rest move on, and what 90 days cannot hold is listed as "after day
   90".
4. **A step outside their plan is marked "Add-on"**, never quietly promised.
   No more than two add-ons sit in a phase, so the work they pay for is never
   crowded out; the rest are listed on the last page under "Also worth
   doing". A client whose plan is not set gets no marks.

| Plan | Covers |
|---|---|
| Every plan | The CRM build: number, inbox, missed call text back, instant reply, follow-up, review requests, tracking |
| $1,500 plan | plus Meta ads and creative |
| Meta and Google, $3,500 plan | plus Google Search ads, Local Services Ads, Google Business Profile, reviews, past customers |
| The Foundation | The CRM build, website, local SEO, Google Business Profile, reviews, past customers, Local Services Ads |

## What it will not do

- **It never gates reviews.** Every customer is asked for a review. The
  roadmap never promises to send only the happy ones to Google: Google's
  rules and the FTC's forbid it, and a profile can lose its reviews over it.
- **It makes no guarantees.** The day-90 numbers are printed as targets,
  with a line saying so. The lead target is the agency's standard, 5 to 7 a
  week or better.
- **"What a lead is worth"** is worked from the client's own two answers
  (average job, estimates won) and is printed as rough math, not a promise.
  Without both answers it is left off.

## The numbers it quotes

A step can carry one line of evidence, footnoted to its source on the last
page of the PDF. They are in `EVIDENCE` in `src/lib/roadmap.js`, each with
its link: Google's own help pages (profile completeness, how local ranking
works, how Local Services Ads rank, mobile speed), the BrightLocal Local
Consumer Review Survey 2026, Harvard Business Review on lead response time,
and Bain on retention.

They were read from search results on 2026-12-04, not from the opened pages
(the pages could not be reached from where this was built). **Check a number
against its link before leaning on it.** A step never needs its number: take
the line out of `EVIDENCE` and the step still reads.

## The client link

The same plan is a tab on the client's private link: `/roadmap/<token>`, the
dashboard token they already have. `/dashboard/<token>?tab=roadmap` opens
that tab. It is read only, and it is drawn from `buildRoadmap()` through
`client_roadmap_load`, which returns only the inputs the PDF prints. The
Bot door's `roadmap_link` returns that URL. Making a missing token is still
a write (New link); the read does not make one.

## The PDF

Seven Letter pages in the agency's look (the dark slate and gold, Anton and
DM Sans): cover, where you stand, the plan at a glance with the day-90
targets, a page for each phase, and what we need from them, how we keep
score and the sources. A phase always fits its page: when its cards say a
lot they are drawn a little smaller, never under 86 percent.

It is made in the browser when the button is pressed. The PDF library is
heavy, so it loads on that click and stays out of every other page.

## The onboarding roadmap

Separate from the 90-day plan above. The 90-day plan is rebuilt from the
checkup and is never stored. The onboarding roadmap is the setup work, one
step per team, and it is stored.

It is created once, in the database, the first time the signup form is
submitted. That covers the client token link and a teammate marking the form
in. Sending the form again does not make a second copy. A client who already
has one is left as they are: this does not rewrite anyone's existing
roadmap. On the client page, **Create onboarding roadmap** does the same
thing for a client who does not have one.

Each step has an owner (the role, stored the way a task stores who has it),
a status (To do, In progress, Review, Done) and a milestone. The milestone
is the line a client update can use when the step is done, for example
"GoHighLevel connected".

Which steps. If the CRM has no package and no channel clue, every step is
included. If it does, Google Business Profile, Google LSA, Google Ads and
Meta are included only when the access tracker requires that platform for
this client. Static ads and video follow Meta, and are left off The
Foundation. GoHighLevel, the business phone, missed-call text, the inbox,
the review funnel, the landing page and booking the onboarding call are on
every package. The set is chosen once. Changing the package later does not
add or remove steps.

The Bot door's `roadmap` answer includes `onboarding` when one exists, with
`milestone_label` on each step. Those steps are already owned. They are not
handed out with `delegate`.

## The pieces

| What | Where |
|---|---|
| The checkup questions and their answer keys | `src/lib/marketingCheckup.js` |
| Where the form asks them | `src/lib/clientForm.js`, `src/pages/ClientOnboardingPage.jsx` |
| The column the answers are kept in | `supabase/onboarding-checkup.sql` |
| Scoring, the steps, the order, the plans, the evidence | `src/lib/roadmap.js` |
| The PDF | `src/lib/roadmapPdfCore.js` (the drawing), `src/lib/roadmapPdf.js`, `src/lib/roadmapPdfDownload.js`, `public/fonts/` |
| The card on the client page | `src/components/RoadmapPanel.jsx`, `src/lib/roadmapStore.js` |
| The client's own tab | `src/pages/ClientRoadmapPage.jsx`, `src/lib/clientRoadmap.js`, `supabase/client-roadmap-link.sql` |
| The email: wording, the function, its bundle | `src/lib/roadmapEmail.js`, `supabase/functions/roadmap-email/` (`handler.js`, `index.ts`, `model.js`) |
| The send log and the two triggers | `supabase/roadmap-email.sql` |
| The checks (a real PDF is rendered) | `scripts/check-roadmap.mjs`, `scripts/check-client-form.mjs` |
| The onboarding roadmap (stored setup steps) | `src/lib/onboardingRoadmap.js`, `src/components/OnboardingRoadmapPanel.jsx`, `supabase/onboarding-roadmap.sql` |

A new step is a block in `stepsFor` in `roadmap.js`. A new question is a line
in `marketingCheckup.js` and its place in a step in `clientForm.js`.
