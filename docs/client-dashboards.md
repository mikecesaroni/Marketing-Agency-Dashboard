# Client dashboards

Every client has one private link, `/dashboard/<token>`, that shows every
number we have for them with the reason it matters one click away. It is
the same dark surface as the agency's Reports page, cut down to what an
owner needs, with no login and no agency chrome.

## What a client sees

- **The headline**: leads, ad spend and cost per lead for the last 7, 30
  or 90 days against the same length of time before, and leads and spend
  split by channel.
- **The numbers**: six tiles (spend, leads, cost per lead, impressions,
  clicks, click rate). Clicking one opens four short paragraphs: what it
  is, why it matters, what good looks like, what we do with it.
- **By day**: leads or spend per day, Meta and Google stacked.
- **By channel**: a card each for Meta, Google and LSA (when logged).
- **Your ads**: every ad that ran in the range as a card: the picture, or
  the video's opening frame with a play button; a verdict against the
  client's own average cost per lead (Working, Fair, Costly, No leads yet,
  Too early); leads, spend, cost per lead and click rate. Tapping a card
  opens the picture full size or plays the video. A video ad's card and
  its full-size view carry "Download video" (the clip from the bucket,
  under the ad's name, when the CRM published it) or "Open video file"
  (Meta's copy); "All your videos" above the cards opens the videos tab
  (`docs/client-videos.md`). Pictures and videos come
  from Meta at the moment the page opens, through the `client-dashboard`
  function, and are never stored, because Meta's links expire. Google
  Search ads are words, so they show no picture. Since 2026-11-06 ("add in
  the landing page the ads are using in the KPI dash if the ads are landing
  page ads") a landing page ad's card and its full-size view carry "Goes to
  belknapheating.com/fall-tune-up ↗", the page the ad sends people to, as
  a link in a new tab: read off the creative with the picture (a link ad's
  link, the button on a video ad, a dynamic creative's link_urls), shown as
  host and path with no tracking query (`landingLabel` in
  `src/lib/clientDashboard.js`). An instant-form ad has no page and says
  "Form opens inside Facebook, no landing page"; a Google Search ad says
  nothing. Facebook-internal links (a Message button) are not a landing
  page and are left out.
- **What did your leads turn into?**: what the client has logged so far
  and a button to the Revenue tab, where the revenue tracker lives since
  2026-11-30. See "The revenue tracker" below.
- **A glossary** of every term, each one click to open.

The copy lives in `src/lib/clientDashboard.js` (`METRIC_GUIDE`) and is
fixed text: short sentences, everyday words, no hype, no em dashes.

## A client with no ads (2026-12-02)

A client on The Foundation, the $600 plan with no ads, has no ad numbers.
This tab shows them a monthly scorecard in their place: what their website,
their Google profile, their reviews and their emails did. Only they get one.
The plan, the scorecard and how the team logs it are in
[client-scorecard.md](client-scorecard.md).

## Where the link lives

- Reports page, "Client dashboards": one card per client with Open, Copy
  link and New link. New link replaces the token, so the old link stops
  working.
- The client page header: "Client dashboard".
- The bottom of every weekly report email, and the top of the report's web
  copy.

## The address on the links (2026-11-07)

"Can we change the URL of this CRM when we send out links." Yes, from the
Reports page: under **Client dashboards**, the line **Links go out on**
shows the address every client link starts with (this site's own until one
is saved) and **Use our own domain** takes a domain (clients.yourdomain.com,
however it is typed: https:// is added, the host lowercased, nothing after
it kept) and saves it to `app_settings.public_app_url`. From then on every
link the CRM makes for a client, the dashboard, the weekly report, an ad
approval, the onboarding form, the video scripts and the videos tab, and the
links in the weekly report emails (the `weekly-report` function reads the
same row, then its `APP_URL` secret, then the site) carry that address.
Links already sent keep working on the old one. Clearing the box puts the
links back on the site's own address.

The one thing the box cannot do is make the domain answer: it has to be
added to the site in Netlify (Domain management) with its DNS pointed where
Netlify says. Once the padlock shows, the CRM loads on the new address too
(it is the same site), and the link address can be saved. To make the new
domain serve only the client pages, put its host into the edge rules in
`netlify.toml` and `VITE_PUBLIC_HOST` (the wall below).

`cleanPublicUrl`, `publicBase` and the cache behind `publicLink` are in
`src/lib/publicSite.js` (pinned by `scripts/check-public-site.mjs`); the
reads and writes in `src/lib/publicSiteStore.js`; the CRM reads the setting
once when it opens (`src/App.jsx`).

## Keeping clients out of the CRM

The dashboard page itself has no way in: no agency nav, no link to any
CRM page, and it reads only through token-gated database functions. The
risk is the address. While sign-in is off, anyone who learns the CRM's
address can open it, and a link on the same address hands a client that
address. Two walls, both in the code and ready to switch on:

1. **A client-facing site.** Deploy the same build a second time (a second
   Netlify site from the same branch, or a second domain on this one) with
   `VITE_PUBLIC_ONLY=true`, or with its host named in `VITE_PUBLIC_HOST`.
   That deployment serves only the seven kinds of client page (dashboard,
   report, approval, onboarding, video scripts, videos, billing); every
   other address is "Nothing here".
   The commented rules in `netlify.toml` make Netlify refuse at the edge as
   well, before any JavaScript runs.
2. **Links that never carry the CRM's address.** Set `VITE_PUBLIC_APP_URL`
   on the CRM site to the client-facing address and every link the CRM
   makes for a client (dashboard, report, approval, onboarding) points
   there. Set the weekly-report function's `APP_URL` secret to the same so
   emails do too.

Until the client-facing site exists, client links use the CRM's address.
The CRM itself asks for a sign-in (`LOGIN_REQUIRED` in `src/lib/access.js`,
with `supabase/logins-on.sql` as its database half; see `docs/logins.md`),
and the client pages themselves never ask for one.

3. **A client's tab never sees the sign-in form** (since 2026-11-04: "make
   sure there's no way they can get inside our main CRM from these links,
   or even get prompted to log in"). The moment a client page opens, that
   browser tab is marked a client's (`sessionStorage`, so per tab). From
   then on every CRM address typed into it, the root, `/clients`, `/login`
   itself, shows "Nothing here" instead of the login page, so a client who
   edits their link learns nothing about what else exists. A signed-in
   teammate is never affected: the session wins. A teammate who is not
   signed in and opened a client link in a tab signs in from a fresh tab.
   A client who closes the tab and later types the CRM's address by hand
   meets the login page like any stranger, which says nothing about the
   link. `src/lib/publicSite.js` (`markClientVisitor`, `isClientVisitor`),
   `src/components/RequireAuth.jsx`, the `/login` route in `src/App.jsx`.

`scripts/check-public-site.mjs` checks the walls: the public pages import
no CRM shell and link to no CRM page, the router has the client-facing
mode, the auth gate and the login address are dead ends in a client's tab,
every client link goes through the public base, and search engines are
told to stay out.

## On a phone

Most clients open their link on a phone, so both client pages (the numbers
and the video scripts) are checked at four phone sizes, 360 to 412 pixels
wide: nothing scrolls sideways, nothing is clipped, every button is at
least 40 pixels tall, no type is under 11 pixels, and the teleprompter's
buttons fit on the screen. The pieces that needed changing for that: the
weeks table under "The number that matters most" is a list of cards on a
phone (six columns do not fit) and a table from a tablet up; the time-range
and chart toggles, the "Tell us" link, the lightbox Close and the small
text buttons on the scripts page are all at least 40 pixels tall; the tab
labels never wrap.

What a phone downloads matters as much. The client pages are in the first
file, so a link opens in one trip; every CRM page and the help chat are
separate files that load on first visit (`React.lazy` in `src/App.jsx`),
so a client's phone never downloads the agency's screens. Built files
carry a hash in their name and `public/_headers` tells Netlify to cache
them for a year; a tab left open across a deploy reloads itself once if a
file has gone (`vite:preloadError` in `src/main.jsx`). Before the split
the one file was about 1.9 MB; the client pages now fetch about 0.7 MB
before compression.

## Saving it to the home screen (2026-11-04)

A client who saved their dashboard to their phone got the CRM login
("are you able to send the password? it only shows up on a web link but
I wanna save it to my phone"). No client has a password; the icon was
pointing at the wrong door. The site declares a web app manifest for the
CRM (`public/manifest.webmanifest`) whose start page is `/`, and a home
screen icon opens the manifest's start page, not the page it was saved
from. Now a client page is served from its own shell, `client.html`,
which has no manifest at all: `netlify.toml` routes the six client paths
to it at the edge, before any script runs, so no phone ever sees the
CRM's manifest on a client page (the first fix took the manifest off with
script after the page loaded; a phone that had already read it still
opened the login: "I just tried again and it's the same issue"). The
page's script also names the icon for the page ("KPI Dashboard", "Weekly
Report", "Video Scripts"...) and takes the manifest off should the shell
ever carry one (`src/lib/homeScreen.js`, `scripts/check-home-screen.mjs`).
So "Add to Home Screen" saves the page's own address on iPhone and
Android alike, and still opens full screen on iPhone. A client who saved
the icon before this deletes it and adds it again from their link.

## What a message app shows for the link

A dashboard link pasted into iMessage, WhatsApp, Slack or an email
previews as "KPI Dashboard for <business name>", a one-line description
and a dark card image; a report link as "Weekly ads report for <business
name>". A message app fetches the page without running JavaScript, so the
app's one HTML file would otherwise show the CRM's title. A Netlify edge
function (`netlify/edge-functions/client-preview.ts`, words and rewrite in
`netlify/lib/preview.js`) runs in front of `/dashboard/*` and `/report/*`, looks the
token up through `client_link_name` (returns the business name and
nothing else) and rewrites the head. Anything else, and any error, passes
through untouched. The card images are `public/og-kpi-dashboard.png` and
`public/og-weekly-report.png`. Checked by `scripts/check-link-preview.mjs`.

Message apps cache previews, so a link that was shared before this went
live keeps its old preview in that thread; a fresh paste gets the new one.

## How it is wired

`supabase/client-dashboard.sql` adds `clients.dashboard_token` (every
client gets one by default) and `client_dashboard_load(token)`, a security
definer function that returns everything the page needs in one JSON:
180 days of daily Meta and Google totals (90 days plus the 90 before, for
the comparison), one row per ad per window (7, 30, 90 days), the weekly
reports with the client's answers, and the LSA weeks. The anon key can
call that function and nothing else; the page never reads a table.

The page is `src/pages/ClientDashboardPage.jsx`; the Reports panel is
`src/components/ClientDashboardsPanel.jsx`; the maths and the words are in
`src/lib/clientDashboard.js`, checked by `scripts/check-client-dashboard.mjs`.

## The revenue tracker

**It has a tab of its own since 2026-11-30** ("make revenue tracker its own tab on client facing CRM"). It was the last section of a long numbers page, and it is the one thing a client is asked to do each month. Now it is the whole of `/revenue/<token>` (`src/pages/ClientRevenuePage.jsx`), the "Revenue Tracking" tab between Content and Billing (named that the same day: "make the tab say Revenue Tracking"), on the same token as the rest of the link. Nothing about the tracker or its rules changed. What moved:

- The numbers page keeps its one-line return under the headline and, where the tracker was, a card ("What did your leads turn into?") with what is logged so far and an "Open Revenue Tracking" button.
- The Revenue page reads through `client_dashboard_load`, the same read as the numbers, so the two tabs cannot disagree, and saves through `client_revenue_save` as before.
- Five tabs now share the bar on a phone, so each shows its icon over a short label (KPIs, Scripts, Content, Revenue Tracking, Billing); two words stack, and every label sits in a two-line box so the icons stay level. The sidebar on a computer keeps the full names.
- A `/revenue/<token>` link pasted in a message shows "Revenue tracker for <client>" (`supabase/client-revenue-tab.sql` teaches `client_link_name` the new kind; applied 2026-11-30).

Added 2026-11-21, after "dial in the revenue tracker on client dashboards. I want them to be able to track how much revenue leads are bringing in each month".

What was there before depended on the client answering the weekly report, and nobody ever did: 96 reports, no answers, because the question sat behind an email that was not going out. The question is on the dashboard itself now, once a month, as two numbers: **how many of the leads became jobs, and what those jobs were worth**.

What the client sees (`src/components/reports/RevenueTracker.jsx`, the maths in `src/lib/clientDashboard.js`):

- **The ask**, at the top: the newest *finished* month that had leads or ad spend and has no figure ("How did October 2026 turn out? 28 leads came in from $1,336 in ads..."), with the two boxes and Save. This month is never asked about, because it is not over, but can be logged "so far" from its row.
- **The totals**, once anything is logged: revenue from leads, the ad spend for the same months, and dollars back for every $1 in ads, with the best month named.
- **Month by month**, newest first, from the first month with ads to this one: ad spend, leads, jobs (with the share of leads that became jobs), revenue, back per $1, and two bars to one scale (revenue against ad spend). "Log" or "Change" on every row. Six months show; the rest are behind "Show all".

The rules, pinned in `scripts/check-client-dashboard.mjs`:

- **A month is logged or it is not.** Zero jobs and $0 is an answer ("none of them booked") and counts as logged. A month nobody touched does not.
- **Totals are over logged months only**, against the ad spend for those same months, so a month nobody logged can never drag the return down.
- Money can be typed as `$12,500`, `12500.50` or `12.5k`. An empty box is never saved as zero.
- "Back per $1" is revenue over **ad spend**. Our fee is not in it.

How it is wired (`supabase/client-revenue-months.sql`):

- `client_revenue_months`: one row per client per month (jobs, revenue).
- `client_revenue_save(token, month, jobs, revenue)`: the only way the dashboard writes. The token in the link is the credential, checked the way `client_dashboard_load` checks it. It refuses a month that has not started, negative numbers and blanks. The anon key cannot touch the table.
- `client_dashboard_load` returns `months`: every month over all time with ad spend and leads (Meta, Google, and LSA weeks logged by hand), and the jobs and revenue when logged. A month the client has not logged directly falls back to their weekly-report answers for that month, added up, if they ever gave any.

Where the team sees it: on the Reports page, each card under "Client dashboards" shows what that client has logged and whether last month is in, with a line above the cards for the whole book. To log a month for a client (on a call, say), open their dashboard and type it in: there is one place to enter it, and it is the same place they use.

Not built: asking for it by email or text. (A figure for the business's total revenue was not built either until 2026-11-30; see the next section.)

## Link previews

When a client link is pasted into Slack, iMessage, WhatsApp or an email, the
app shows a title, a sentence and a card picture. Each kind of link has its
own (`netlify/lib/preview.js`): Live KPI Dashboard, Weekly ads report, Video
scripts, Your content, Billing, Revenue Tracking, Get started.

Redrawn 2026-11-30 ("can we update the link previews to match what the link
is for and the new theme"):

- The seven cards wear the website's look: the paper header with the logo
  and the gold rule, navy, Anton capitals with the second line in gold.
  They are drawn by `node scripts/make-link-previews.mjs` (needs Playwright
  and the network for the fonts; not part of `npm run check`).
- **Laid out for a square crop.** Slack and WhatsApp often show only the
  middle square of a card, which used to cut the words in half. Everything
  that matters now sits in the middle; the stripes at the edges are there
  to be cut off.
- The Revenue Tracking sentence says both things the page is for: what the
  business brought in each month, and what the jobs from the ads were worth.
- Each picture's address ends in `?v=2` (`CARD_VERSION`). Apps keep a card
  by its address, so raise the number whenever the cards are redrawn.

A link already sitting in a chat keeps the preview it was given when it was
posted. A link posted again may show the old preview for a while, because
the app remembers the page as well as the picture.

## Whole-business revenue and the growth graph

Added 2026-11-30, after "I also want them to be able to track entire business revenue so we can see they are growing. We can have a graph too to see monthly growth, because we are going to be doing a lot to bring in more revenue organically."

The tracker above asks what the jobs from our ads were worth. This asks the other number: everything the business brought in that month, from every source. Ads are only part of what we do for a client now (content, profiles, reviews), and the one figure that shows all of it working is the whole business growing.

What the client sees, first on the Revenue Tracking tab (`src/components/reports/BusinessRevenue.jsx`, the maths in `src/lib/businessRevenue.js`):

- **The ask**: "What did the business bring in during October 2026?" One box, for last month, until it is in.
- **Three headlines**, once anything is logged: the newest month with its change on the logged month before and on the same month last year; the average month; and "Since we started", the last three logged months against the monthly revenue they gave on the onboarding form (`onboarding_intake.revenue_at_start`), or their best month when they gave none.
- **The growth graph**, once two months are logged: a column a month for the last twelve finished months (the last six on a phone), on a round scale. The newest and the best month carry their figure; pointing at, tabbing to or tapping a month reads it out above the graph. A line across marks where they started, named under the graph. One series, one colour (`#0ea5e9`, checked against the panel for contrast and lightness).
- **Month by month**: the last 24 finished months, each with its total, its change, and "Log" or "Change". Six show; the rest are behind "Show all 24 months". A month whose lead revenue is also logged says how much of the total came from ad leads.

The rules, pinned in `scripts/check-business-revenue.mjs`:

- **Only a finished month counts.** A month still running is a part month, and on a growth graph a part month reads as a fall. The save function refuses it too.
- **A month is logged or it is not.** $0 is an answer. A month nobody touched is a gap on the graph, never a zero, and is never compared with.
- **Growth is always against a named month**: the logged month before it (however far back), or the same month a year earlier. The second matters in a seasonal trade, which is why the page asks for last year's months.
- The starting line is drawn only when it sits inside the scale the months make, so one odd onboarding answer cannot flatten the graph. The "Since we started" headline still says it.

How it is wired (`supabase/client-business-revenue.sql`, applied 2026-11-30):

- `client_business_revenue`: one row per client per month. The team has full access; the anon key has none.
- `client_business_revenue_load(token)`: the months and the starting figure. Its own read, so a problem here leaves the lead tracker working (the section is simply left out).
- `client_business_revenue_save(token, month, revenue)`: the only write. Refuses a month that is not over, anything older than three years, negatives and blanks.

Where the team sees it: Reports, "Client dashboards". Each card shows the client's newest month, its change on the month before, a warning when last month is not in, and the last twelve months as a row of small bars. A line above the cards counts who logs it and who is up or down. To log it for a client, open their link and fill it in with them.

Not built: a team-side chart bigger than the row of bars, a reminder by email or text, and a part-month "so far" figure.

