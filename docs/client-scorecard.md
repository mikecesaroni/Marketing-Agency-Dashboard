# The Foundation and its monthly scorecard

The Foundation is the plan with no ads: $600 a month for the website, local
SEO, the Google Business Profile, review replies, the customer list in
GoHighLevel and the Local Services Ads kit. A client on it has no ad numbers,
so the first tab of their link (`/dashboard/<token>`) shows a monthly
scorecard in their place.

Only a client on that plan gets a scorecard. Nobody else sees one, on their
link or in the CRM.

## Putting a client on the plan

- **A new client:** the add form has a fourth plan under the three ad
  packages, "The Foundation". It sets the fee to $600 and makes none of the
  ad setup tasks.
- **A client we already have:** Client tiers, click their name, "Change
  plan", "The Foundation (no ads)". They move to a strip of their own under
  the three columns.

The plan is a column of its own, `clients.foundation`. It is not a tier
number, because every tier means ads. A client is on a tier or on The
Foundation, never both, and each write clears the other
(`setClientTier` in `src/lib/clientStatusData.js`). Everything that reads a
tier sees a Foundation client as having none (`tierOf`).

## Logging a month

On a Foundation client's page there is a Scorecard card above Weekly KPI
History. Pick the month (it opens on last month, the one that is due), type
the numbers, add a line about what we did, and save. Saving a month again
replaces it. It is on the client's link at once.

| Group | Numbers | Where to read them off |
|---|---|---|
| Their website | Calls, Form fills | GoHighLevel, for the month |
| Google profile | Profile views, Calls, Website clicks, Direction requests | Google Business Profile, Performance |
| Reviews | New reviews, Total reviews, Star rating | Google Business Profile, Reviews |
| Email | Emails sent, Replies | GoHighLevel, the email campaign statistics |

Leave blank what we do not track for that client. A blank number is not
stored and has no box on their page; it is never shown as a zero.

Reports, "Client dashboards", shows for each Foundation client whether last
month is in.

## What the client sees

- The newest month logged, in four cards. Each number is set against the
  last finished month that has it, by name ("Up 7 on October 2026"), with
  the last six months as small columns.
- The line we wrote about the month, above the cards.
- The months before, in a list they can open.
- A month still running is shown as "so far" and is never compared with a
  full month, because a part month reads as a fall.
- No ad sections, no date range and no glossary of ad terms. If the client
  ran ads with us before and there are still ad numbers, those sections
  stay, under the scorecard.

Until a first month is logged the page says the first scorecard is on its
way.

## The pieces

| What | Where |
|---|---|
| The rules and every calculation | `src/lib/scorecard.js` |
| The client's view | `src/components/reports/Scorecard.jsx`, on `src/pages/ClientDashboardPage.jsx` |
| The team's card | `src/components/ScorecardPanel.jsx`, on the client page |
| The plan | `FOUNDATION`, `onFoundation` in `src/lib/clientTiers.js` |
| The table and its two functions | `supabase/client-scorecard.sql` |
| The checks | `scripts/check-scorecard.mjs` |

`client_scorecard_load(token)` is what the client's page reads. It answers
whether the client is on the plan, and hands back months only when they are.
`client_scorecard_save` is the only way the CRM writes a month: it runs as
the person signed in, takes only the numbers named above, and refuses a
month that has not started.

## Not built yet

- The numbers are typed in by hand. Pulling them from GoHighLevel needs an
  API token for it saved as a function secret; pulling them from Google
  needs Google to approve us for the Business Profile API.
- Search rankings are not on the scorecard. That needs a rank tracking tool.
- A signup link for the plan needs a $600 subscription link in Stripe.
- The other tabs of a Foundation client's link (Content, the lead revenue
  tracker) still speak about ads.
