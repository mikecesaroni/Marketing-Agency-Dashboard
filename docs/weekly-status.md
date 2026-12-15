# Weekly status, the team brief and the Slack channel

Added 2026-10-21, after "I want a weekly report for us to see how all clients are doing ... for our weekly executive status, not too in depth but big key points", "set up emails so we can get morning reports ... with things that need our attention and what is looking green", "a Slack channel where the CRM will send us alerts/flags for accounts, morning summaries, new edit from Kyle dropped in, no ads for 10+ days", and "we don't want to be bombarded".

## The questions, and the answers built in

- **What should ping the moment it happens?** Only what costs money or a day if it waits for morning: an ad account disabled, ads gone quiet (two full days without spend on a live account; Meta restates the last day or two, so one quiet day is not trusted, and a second sync at 1pm Eastern corrects the morning's numbers), a new edit dropped in (so it is published the same day; the line says where the clip is with Meta, "in Meta, ready to publish", and since 2026-11-05 waits up to ten minutes for the sweep that sends every drop to Meta on its own to get it there, so the one line it gets is not "not in Meta yet" for ever; see `docs/video-machine.md`), a client crossing ten days without a new ad, a card failing. A finished static dropped in is not one of these (since 2026-12-15): handing one in, from the Content page or from a Bot, does not post. It still shows on the Content page and still counts under To publish in the morning brief. A new video drop still posts. Once per client per episode, never repeated. One line when the ads are delivering again, and only then (for an ad account problem it reads "Meta ad account paid up and active again, ads can deliver"; since 2026-11-17 the account status is re-read every 15 minutes by `meta-account-health` `{"status_only": true}`, job `meta-account-status`, so a bill paid at 9am is in the channel within the quarter hour, not the next morning, and the brief and the client page stop saying it is unpaid): an alert that vanishes because the client was paused or archived closes in the log without a word (pausing Tito's once read as "ads delivering again"). "Meta ads stopped" is only for a client whose "Meta ads live" switch is on, and the switch stays off once somebody turns it off: the Meta sync used to turn it back on for any spend in the last two weeks, so MCL (Google only now) was marked live again twice a day by the $56 of its last Meta week, and the alert came back each time. The sync now only turns the switch on for spend after the day it went off (`clients.meta_ads_off_at`, stamped by a trigger, `supabase/meta-off.sql`).
- **A new client?** One post the moment they are added in the CRM ("new client added to agency for x dollars tier"): the name, the package picked on the add form, the price and who added them, by first name (the login's profile name, else the first part of the email, capitalised; never the address itself). The add form now requires the package, which also sets the monthly and setup fees.
- **An ad account connected?** One post the moment a Meta ad account or a Google Ads account is attached to a client, from the client page or the add form: the client, the account (the Meta account's name when the CRM knows it), who did it. Once per account; reconnecting the same one says nothing.
- **A form filled in?** One line the moment a client submits the onboarding form or sends back their GHL account details ("make so CRM updates sends message when client fills out onboarding form"): the client, linked to their page where the answers are. The form page tells the function as the client submits; the quarter-hour alert run also sweeps the last three days of submissions, so one the page failed to send (or one marked done by hand) still gets its line, once. Since 2026-11-05 the onboarding form's line also names the task the database made for Ethan the moment it came in ("· task for Ethan: send the video scripts"; `supabase/scripts-task.sql`, see `docs/tasks.md`).
- **A Drive folder linked?** One line the moment a client's photo folder is linked from the client page, the Content board or the Ad Studio picker ("send CRM update when Google Drive is linked"): "📁 Acme · by Ethan · open the folder". Once per client and folder; a second folder beside the first says nothing, and saving the same link again says nothing. The row carries when and by whom (`clients.drive_linked_at`, stamped by a trigger, and `drive_linked_by`; `supabase/drive-linked.sql`); the page tells the function as it saves and the quarter-hour alert run sweeps the last three days, so a page that failed to send still gets its line.
- **A task given to someone?** One line when a task is made for, or handed to, somebody other than the person at the keyboard ("when someone adds a task in Tasks for someone else, it sends a message on Slack"): "📋 Ethan gave Mike a task: Chase the photos · Acme · Onboarding · due Nov 3". A task for yourself says nothing; each person is told once per task, so re-saving the same assignees is silent; a task already done says nothing.
- **A new client's onboarding tasks?** One post the moment a client is added, right after the "new client" line ("when we add a new client, automatically add tasks for Ken... make sure it messages CRM updates about Ken's new tasks"): "📋 Ethan gave Ken 4 onboarding tasks for Paradise Home Services:" then each task on its own line (the GHL landing page with the tracking the package calls for, the GHL account and user, A2P, letting them know how to access their account with the how-to video). One post for the four, not four; each task is marked told the way a handed-over task is, so a later re-save says nothing. See `docs/tasks.md`.
- **Ads published?** One line the moment ads go out to Meta from the publish page ("did you make so when we publish videos it sends a CRM update"): "🚀 Kyle published 4 video ads to Meta for Don Air Co: Don Air Co 11-02-2026 1-1, ... · campaign WC_Fall · paused until switched on in Ads Manager", the client linked to their Meta panel. Who is the "You" name the Tasks page keeps, else the login's profile name. Once per ad (`published:<ad id>`), so a retry or a second publish into another ad set only names the new ones. The clip's "new edit dropped in" alert closes quietly as before; this is the line that says it went out.
- **Statics put in a client's Meta library?** One line the moment pictures or videos land in a client's Meta ad library, from the client page's Library panel or from a Bot ("make sure message is being sent to crm updates channel when statics are added to meta library"): "🖼️ Belk · 6 statics from Grok Bot 3.0 (a Bot): Furnace check 4:5, ..." with the client linked to their Library panel, the first eight names and a count of the rest, and that no ad was made. A person is named by first name, a Bot whole and marked as one. meta-publish asks for it once an upload call lands, so a Bot and the page are told alike; each upload is posted once, by its `media_uploads` row, and the quarter-hour alert run sweeps the last three days for any the call missed. Recorded in `team_digests` under kind `publish` with the subject `media:<row id>`.
- **A task ticked done?** One line the moment a task is ticked done on the Tasks page, the drawer or a client page ("whenever a user completes a task it sends a message saying what was completed and by who"): "✅ Mike finished: Build the GHL template · Acme · Onboarding". Signed with the "You" name the Tasks page keeps (the person at the keyboard, even on the shared login), else the login's profile name. Once per completion; a task reopened and finished again is news again.
- **What waits for the morning?** No leads while spending, a Google sync failing, who is onboarding. One line each. Money is not in the brief at all ("just tell us when a card fails, and don't keep showing it"): a card failing is one alert when it happens, an overdue invoice is the Payments page's business. A chase (waiting on the client) is not a flag in the brief either: it is a day count on the onboarding line, because the first real brief had twelve "waiting on them N days" lines for clients whose ads were running fine. Housekeeping (KPIs not logged, a package not set) stays on the Client tiers board.
- **How many messages a day?** One brief every morning at 7am Eastern, weekends included (since 2026-10-29: "can you also send morning briefs on weekends"). Alerts only when something is new, and never between 9pm and 7am. A quiet day is one message.
- **How long is the brief?** One line per thing, no explanations: the flag names the problem, the link goes to the place to fix it. The clients running clean are one line with their leads for the week ("Acme 8↑, Belk 5, ..."). Onboarding clients are one line each: the move, what is still missing, what is live.
- **Where is each onboarding client at?** ("We want to know what we need to do, and if everything is connected then we need to get videos made or publish them"; before that, 2026-10-29: "see where we are at with clients: if their ad accounts are connected, live yet, the form submitted or sent, knowing the tiers, but not too long.") Two lists: "Onboarding, our move (7)" and "Onboarding, waiting on the client (2)". One line per client, headed with the package and the day of onboarding they are on, then the move in plain words, then only what is still missing, then what is live: "Don Air (Meta and Google, day 4): do the onboarding call · connected · still need: GHL details · no videos yet: get them made", "Hometown Roofing (Meta and Google, day 4): send the onboarding form · still need: GHL details, Drive folder", "Active Air ($3,500 plan, day 76): Google Ads access, 58 days · still need: GHL details (69 days) · Meta live". "Connected" means the form is in, the ad accounts the package needs are connected and the Drive folder we make for their photos is linked (`setupLine` in `src/lib/teamBrief.js`); the gaps carry the days once a chase is a week old. Once a client is connected the line ends with where the videos are, from the video board's row: "no videos yet: get them made", "3 videos in, none published yet", "2 clips waiting to publish"; when the ads are the move and there are no videos it reads "get videos made (send the script link), then build the ads", and when clips are waiting and nothing blocks the publish, "publish the 2 clips waiting" is the move whatever else is open. The steps are the same pipeline the Client tiers board shows (`src/lib/nextSteps.js`), so the line follows the package: the Whole Chain and up need Meta and Google (and Local Services) connected and live, Maintenance is one channel, so a Maintenance client on Google never mentions Meta or videos. A client stays on the list until the ad channels the package owes are live (Meta, and Google on the Whole Chain and up), so a Whole Chain client live on Meta with Google still to connect reads "Google Ads access, 20 days · Meta live" under "waiting on the client" while also counting as running clean. "Do the onboarding call" is our move until the call sheet has a tick: "✓ Mark the call done" on the client page's Live onboarding call (or the tick on the Client tiers board) writes one, with who and when, and the line moves on (2026-11-08: "make so I can click if the onboarding call has been done yet so it does not say it is on us"). Local Services is not a gate (since 2026-11-04: "Dynamic Flow is already onboarded", while the line read "get Local Services live" on day 60): a client live on Meta and Google is onboarded, and LSA stays a step on the Client tiers board. Our moves sort with the connected clients at the top (they are the ones a video or a publish gets live), then the clients still to launch, then the longest wait.
- **Whose ads count?** Ours. When an ad account is connected the sync pulls its history, and that can carry campaigns the client was already running: Coelho Paiva's Google account came with a search campaign spending since October 6, was connected on November 2, and the next brief said "No leads in 8 days of ads" ("we haven't had any live ads yet"). A campaign that was spending before the day the account was connected is the client's own: left out of the flags, out of "live on Google", and out of the weekly status for as long as it runs (`legacy_ad_campaigns` view, `src/lib/ourAds.js`; the connection day is `clients.meta_connected_at` / `google_ads_connected_at`, stamped by a trigger, `supabase/accounts-connected.sql`). A campaign that first spends after the connection is ours. A client with no stamp (connected before 2026-10-28) has no legacy campaigns. If we take over a client's own campaign instead of building new ones, clear the stamp on the client and everything counts.
- **What is green?** A live client whose ads have no flag (account, ads stopped, no leads, low leads, no new ad, Google sync), with their leads this week and whether that is up or down on the week before. Money does not take a client off that line; it has its own.
- **Low leads?** The standard is five to seven leads a week at least (2026-11-19, "our standard is 5-7 leads per week at least so let's keep that in mind for the brief"; the line was two or fewer before). Fewer than five on a full week of spend (five or more days with spend in the last seven) is "Only 3 leads this week (standard is 5 to 7)" under Needs attention, amber, with the spend and the cost per lead ("the clients that are only getting 1 or 2 leads a week in the running clean, we need to flag those as needs attention; that is where we identify delivering value"). Not on a week the ads only ran a day or two, and not when the stronger "no leads" flag is already up. It waits for the morning; it is not an alert. When our ads started inside the last fourteen days the line adds ", still in learning phase (ads started N days ago)" (2026-11-11: "when you show clients that only have 1-2 leads but we just started their ads, make sure to add that it's still in learning phase"); the start comes from the `client_ad_start` view, `supabase/ad-start.sql`. The channels come first in the why: "Only 1 lead this week: only Google live, Meta not yet; still in learning phase (...)" when the plan still owes a channel that is not live (2026-11-12, "we want to know why the leads are so low; typically it is new, or not fully live on both platforms, or still learning"); the red no-leads line says it the same way.
- **Email or Slack?** Slack is the channel. Email is opt in (addresses on the Weekly status page) and needs the same two secrets the client reports use, `RESEND_API_KEY` and `REPORT_FROM`. Nothing is sent twice: the brief is once a day unless "Send now" is pressed.
- **Paused clients?** One line at the foot of the brief, "On pause (1): MBD Pressure Washing (since Oct 3, 25 days)", so nobody forgets them ("can we show paused clients in the morning brief"). Nothing else: a paused client carries only the "On pause" flag on the board, so no alert, their invoices fail by design while paused, and no ads are expected.
- **Client revenue?** (2026-12-09: "lets have morning brief show clients revenue from revenue tracker".) A section, "Client revenue, from the revenue tracker (2)", with one line per client who logged anything on the Revenue Tracking tab of their dashboard in the last three finished months, their newest month: the whole business's total and its change on the month before, then what their leads brought in, "💰 Acme: Nov $80,100 total (up 10% on Oct) · $10,300 from leads (5 jobs)". Either half is left out when it was not logged. The month in progress is never shown. The last line counts the clients running ads (not paused, not ours) with nothing logged for last month, "📝 November not logged yet (12)", so somebody chases them. No client has logged anything in three months, no section. The lines go to Reports, where the Client dashboards cards show every month. Read by team-digest from `client_business_revenue` and `client_revenue_months` (`revenueSince`), built by `revenueFromRows` and worded by `revenueWords` in `src/lib/teamBrief.js`, pinned by `scripts/check-team-brief.mjs`. A failed read leaves the section out and the brief still goes.
- **What about the weekly?** Monday's brief carries the week's totals and the clients that need a decision, in full, plus who is trending up. The whole table is the Weekly status page.

## The Weekly status page (`/weekly`)

`src/pages/WeeklyStatusPage.jsx`, logic in `src/lib/weeklyStatus.js` (pinned by `scripts/check-weekly-status.mjs`), data from `src/lib/weeklyStatusData.js`.

The last 7 days up to and including today against the 7 before ("make this last 7 days, not week by week dates", then "up to present"): rolling windows, not calendar weeks. Today is still filling in and that is accepted. Four windows back to back make the trend. From the same ad days the client reports use (`ad_daily` for Meta, `google_campaign_daily` for Google, `weekly_kpis` rows with channel LSA for the leads logged by hand; an LSA week lands in the window holding its Monday). The arrows move 7 days back.

| Column | What |
|---|---|
| Ads | Running · Ads stopped · Account disabled · No spend last week · Onboarding · Not running · Paused |
| Spent, Leads, Per lead | the week, with the change on the week before |
| Trend, 4 weeks | four bars of leads per week and Up, Down, Steady or New: leads up or down a fifth on the week, three weeks in one direction, or cost per lead moving a fifth; two weeks of spend with no lead is Down; a first week of spend after none is New, neither up nor down (Active air quality's Search campaign was three days old when the Monday brief read "No leads two weeks running", 2026-11-02), and sits under "Just started" after the decisions; nothing spent for two weeks is no trend |
| New ad? | New ad needed: N days (ten or more since any ad), No ad yet, N clips waiting to publish (red when also behind), New ad Nd ago |
| Key points | up to three, in plain words: the ads-off alert, no leads with the money spent, the trend's reason, the stale ad or the waiting clip, a payment, a chase, the next onboarding step. A clean week says "Running clean". |

Worst first: ads off, then a down trend, then a new ad needed, then no spend, then onboarding and not running, then steady, then the wins. Inside a rank, bigger spend first.

**Copy report** copies the whole thing as plain text: the totals line, the counts, then the clients under Needs a decision, Not running yet, Steady, Trending up, one line each (`weeklyText`).

## The team brief (`supabase/functions/team-digest`)

The function runs the CRM's own code: `src/lib/statusRows.js` (the same queries and the same `clientStatus()` the Client tiers board uses), `src/lib/weeklyStatus.js` and `src/lib/teamBrief.js`, bundled into `model.js` by `npm run brief` (rolldown). **Edit the modules, rebuild, redeploy.** `scripts/check-team-brief.mjs` pins the brief, the three renderings and the alert rules.

Actions: `brief` (the morning run; once a day unless `force`), `alerts` (the quarter-hour run; skipped in quiet hours unless forced), `preview` (today's brief: subject, text, html, the Slack message), `status`, `test_slack`. The Weekly status page has a button for each.

The log is `team_digests` (every brief, alert post and test, with where it went). The channel's memory is `team_alerts`: one row per client per thing (`<client>:ads-off`, `<client>:clip:<path>`, ...), open until it clears. An alert run posts only keys not open in the table and closes the ones that are gone; the brief marks everything it carried as posted, so the first alert run of the day does not repeat it.

Schedule (pg_cron, `supabase/team-brief.sql`): `team-morning-brief` every day at 11:00 and 12:00 UTC, and the function sends on whichever is 7am Eastern (it holds the brief before 7am and sends once a day, so the clocks changing never moves it); `team-alerts` every 15 minutes. Both call the function the way the client reports' job does, with the project's anon key.

## Slack

An incoming webhook, one channel. In Slack: api.slack.com/apps, create an app (or open ours), Incoming Webhooks, switch it on, Add New Webhook to Workspace, pick the channel, copy the URL. Paste it on the Weekly status page (admins only). The URL is a secret, so it lives in the database vault: `set_slack_webhook(url)` writes it (admin check inside), `slack_webhook()` reads it and is callable only with the service key, `slack_connected()` tells the CRM whether one is set and never the URL. "Send a test" posts a hello.

Messages are Block Kit: a header, one section per group (chunked under Slack's 3000-character cap), client names linking to their page and flags to the place to fix them, a footer with Client tiers, the video board and Tasks.

## Reminders on a day (2026-11-11)

"Can you send a reminder in the CRM updates chat on November 29 reminding us to send a new 2500 subscription payment link to Don Air Co." A reminder weeks out cannot depend on a browser being open, and the function has no "post this text" action, so a reminder is a one-shot pg_cron job (`supabase/team-reminders.sql`): `schedule_team_reminder(slug, when, text)` makes the job and a row in `team_reminders`; at that minute the job posts the line to the channel (the webhook read from the vault then, never kept in the job), logs it in `team_digests` as a `note`, marks the row sent and unschedules itself. A cron line has no year, so the job carries the day it was made for and posts only within a day of it. `cancel_team_reminder(slug)` pulls one before it posts. Both run only from SQL or with the service key; the CRM can read `team_reminders` to show what is pending.

## What is needed once

- Slack: the webhook, pasted on the page.
- Email (optional): `RESEND_API_KEY` and `REPORT_FROM` in Edge Function secrets, plus the addresses on the page.
- `APP_URL` only if the CRM moves off https://crm.workingclassgroup.com. With the secret unset, links use that address.

## Google pay per lead in the numbers (2026-11-19)

"So is the CRM able to track leads from Google LSA / pay per lead? and
include that in numbers from the morning brief." It is: the nightly Google
sync writes every call, message and booking Google reports into `lsa_leads`
(no caller details kept), with whether Google charged for it.

- **Counted from the lead records.** The board, the brief and the Monday
  status took a Google campaign's `conversions` as its leads, pay-per-lead
  campaigns included. For a pay-per-lead campaign the spend is still the
  campaign's, and the leads are now the lead records
  (`src/lib/pplDays.js`, `googleAdDays`), the way the Performance page and
  the pay-per-lead report count them. A client whose leads could not be
  read keeps the conversions. A client's own campaign from before we
  connected stays out, leads and all (`ourLeadRows`).
- **A section of its own in the brief.** "Google pay per lead (LSA), last 7
  days": one line a business with a lead or spend that week, "5 leads (4
  charged) · $312 spent · $78 per charged lead", linking to
  `/reports/lsa`. Every business in the brief, our own included. No
  business on pay per lead, no section. Built by `payPerLeadFromRows`
  (`src/lib/statusRows.js`) and passed to `buildBrief`. Pinned by
  `scripts/check-ppl-days.mjs`.

## Our own businesses in the brief and the KPIs (2026-11-19)

"Can we include both Horizons in the morning brief and also on the live KPIs
make it part of the total numbers."

- **The brief, its Slack alerts and the weekly status** put our own
  businesses (`is_internal`) on the roster: `fetchStatusRows(supabase, {
  ours: true })`, which `team-digest` and `weeklyStatusData.js` pass. Each is
  a line like a client's: needs attention on an ad flag (the ad account, ads
  off, no leads, under the standard, no new ad, the Google sync), running
  clean with its leads otherwise, its clips under To publish, its pay per
  lead in that section. Never onboarding, never a payment, a chase, KPIs to
  log or a package to pick (`clientFlags` and `buildBrief` skip those for
  `is_internal`). The Client tiers board and the launch pipeline stay
  clients only: a package checklist says nothing about a business that is
  ours.
- **The "client's own campaigns" rule does not apply to them.** Everything
  in our own account is ours, whenever it started: the
  `legacy_ad_campaigns` view leaves `is_internal` out
  (`supabase/accounts-connected.sql`) and `clientsLegacy()` in
  `src/lib/ourAds.js` says the same of rows already read. Without this our
  own pay per lead never showed, every campaign in the account having spent
  before it was connected to the CRM.
- **The KPI pages** (`/reports`, `/reports/meta`, `/reports/google-search`,
  `/reports/lsa`) count them in every tile, chart, table and connection
  list. `/reports` keeps its My businesses rows for the Google Ads connect
  box, now saying the numbers are already in the totals above; the
  pay-per-lead report's separate My businesses table is gone, the rows being
  in the main table. Billing, payments, onboarding and client dashboards
  still leave them out: they pay nobody.
- Pinned by `scripts/check-ppl-days.mjs`, `check-client-status.mjs`,
  `check-team-brief.mjs`, `check-ad-health.mjs` and the three report checks.
