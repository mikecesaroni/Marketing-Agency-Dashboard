# The Working Class CRM: everything it already does

Written 2026-12-04 for the Grok team and its bots.

Read this before proposing or building anything. If a job is on this page, it is already handled: use it, do not rebuild it. The last section lists what is not built, so nobody assumes it is.

There are two sides:

- **The CRM** is what the agency's own team signs in to.
- **The owner-facing side** is what a client (the business owner) sees. They never sign in. They get private links.

The CRM also publishes its full, page-by-page manual at `/llms.txt` on the same address as this file. This page is the short version of that.

---

## 1. The business it runs

The agency runs paid ads for home-service businesses: HVAC, plumbing, electrical, roofing and similar trades. Each business is a "client".

**The four plans.** The plan decides what a client is owed, and every board in the CRM reads it.

| Plan | Price a month | What it includes |
| --- | --- | --- |
| $1,500 plan (Marketing Maintenance) | $1,500 | Meta ads managed, creative built from their job photos, leads followed up in GoHighLevel, monthly cost-per-lead reporting |
| Meta and Google (The Whole Chain) | $2,500 | Everything above, plus Google Search ads, Local Services Ads, Google Business Profile, and re-engaging their past customer list |
| $3,500 plan (Runs Without You) | $3,500 | Everything above, plus an AI "second brain" built on their business and custom automations |
| The Foundation (no ads) | $600 | Website rebuilt, local SEO, Google Business Profile, review replies, customer list in GoHighLevel with email campaigns, Local Services setup kit |

**The channels it tracks per client:** Meta ads, Google Search ads, Google Local Services (pay per lead), Google Business Profile, and the GoHighLevel build.

**The standard:** at least 5 leads a week per client. The CRM flags any client under it.

---

## 2. The CRM (the team side)

### Signing in and roles

- Email and password, made by an admin. Two roles: **admin** sees everything; **VA** sees everything except Payments, the Team page and any billing data (the database enforces this, not just the screen).
- Bots do not sign in. They use the Bot door (section 6).

### Home

- A tile for every part of the CRM with live counts.
- **Ad delivery alerts** at the top when something is wrong: an ad account disabled or unsettled, or ads gone quiet.
- **Client form submissions** waiting to be looked at (onboarding form, GoHighLevel setup form).
- Counts: clients, open work, weekly KPIs logged.
- **Channels live:** how many clients have each channel running.
- **This week across all clients:** spend, leads, cost per lead, against last week.
- **What to do today:** grouped lists naming each client, led by "Ready to build ads".

### Clients

- The roster: one row per client with plan, channel status, this week's spend, leads and cost per lead, and fees.
- Search, and filters such as Meta live, Google live, Missing a channel, Form not in.
- **New Client** form (the plan sets the fees).
- **Signup link:** a link a new client pays through and fills their form on, which creates them in the CRM with nobody adding them (see section 3).

### One client's page

Everything about one client on a single page.

- **Contact card:** owner, area, phone, email, website, with key numbers pulled from the rest of the CRM.
- **Status switches:** Meta ads, Google LSA, Google Business Profile, GHL build, GHL account. Each saves on click.
- **Next-up bar:** the launch checklist for that client.
- **Pause client** (out of revenue from that day, still listed) and **Archive client** (out of everything, reversible).
- **Client forms:** whether the onboarding form and the GoHighLevel setup form are back, links to send them, a ready-written message to send, and a "Setup Brief" to copy for whoever builds the GoHighLevel account.
- **Live onboarding call sheet** with "Mark the call done".
- **Tasks** for that client (the same list as the Tasks page).
- **90-day roadmap** (see Onboarding below).
- **Scorecard** for Foundation clients: monthly numbers typed in for the client to see.
- **Weekly KPI history:** numbers logged by hand.
- **Meta connection:** which ad account, Facebook Page and pixel they advertise with, plus a check of what access the client actually granted.
- **Google Ads panel:** customer ID (a client can have more than one account), and the keyword plan.
- **Landing pages:** the pages their ads send people to, by purpose.
- **Ad performance** and the **Ad Doctor** (see Reports below).
- **Client files:** upload, download one or all as a zip.
- **Library:** put pictures and videos straight into the client's Meta ad library, with no ad made, and see what has been put there and by whom.
- **Payments & billing:** their ledger and their billing page link.
- **Make Static Ads** opens the ad builder for this client.
- **Ask about this client:** a chat that can read their data and their website, and can read and change their Meta account through the CRM. Meeting notes pasted into it can be turned into tasks.
- **Video scripts:** one click writes scripts for the season or by angle (offer, reviews, emergency and others), on the same framework as the client's Script Studio: hook, offer by second ten, why now, proof, the owner's name and the ask, plus two other openers to film.

### Onboarding

- **The onboarding form** (client fills it from their link, a few questions, saves as they go): business name, owner, cell, advertised phone, website, service area, main services, a time for the call, and anything else. The rest is filled on the call sheet.
- **The GoHighLevel setup form** (legal name and account details) as a second form.
- **Starter tasks:** a new client arrives with the onboarding tasks already on the board.
- **90-day roadmap:** twelve parts of their marketing scored from the checkup, in three phases (Catch every lead, Get found, Scale what works). It downloads as a PDF and is emailed to the client automatically when their form comes in.
- **Handing out roadmap steps:** each step can be given to a team member as a task, by a person, by a bot, or by asking Grok who should take it.

### Content and creative

The Content page has five doors:

1. **Make Static Ads.** The ad builder: templates, the client's logo and brand colours remembered, three sizes per ad (1:1, 4:5, 9:16). "Make 3 ads" builds three for a client in one click. AI can generate the picture, including real equipment photos and a county map of their area. Saved ads are kept in a gallery to download, edit or publish.
2. **Google Drive.** Each client's linked folders, with a photo and video browser.
3. **Landing pages.** Every client's pages in one list.
4. **Create lead form.** The Meta instant form builder: recommended questions, a live preview, a cover photo, and archiving old forms.
5. **Publish.** See the next section.

Also on the page:

- **Dropped videos board.** Editors drop finished clips. Each goes to the client's Meta account, is transcribed, and gets three versions of ad copy written. Clients are ranked by how long since their last new ad.
- **Dropped statics board.** Editors drop finished images in two sizes (4:5 and 9:16) as one ad. A missing size is flagged.
- **Copy written ahead.** Within about two minutes of a drop, three primary texts, three headlines and three descriptions are written, so Publish opens with the words in. The copy is written from the client's own intake answers and never invents a rating, review count or discount.
- **Ad approval links.** A link the client opens to approve an ad or ask for a change before it goes out.

### Publishing to Meta

- **The publish page** for one client, in four steps: Creative, Words, Where, Publish.
  - Tick videos and statics together; they go out as ads in the same ad set.
  - Edit the copy, or ask for another angle.
  - Choose where: add to all live ad sets, pick specific ones, or build a new campaign.
  - Targeting by city and radius, or paste a list of ZIP codes.
  - Pick the instant form or the website destination.
  - "Same place as last time?" repeats the last launch in one click.
  - A preflight catches a missing Page ID or pixel and can detect them from Meta.
- **The funnel builder:** a top-of-funnel and retargeting campaign pair with six audiences, built in Meta in one go.
- **Everything is created paused.** Nothing spends until someone switches it on.
- **Everything the CRM makes in Meta is named with a `WC_` prefix.**

### Reports and ad performance

- **Reports hub:** all channels together, then Meta, Google Search and Google pay per lead each on their own. Leads, spend, cost per lead, by day and by client, for 7, 14, 30 or 90 days.
- **Meta report:** click rate, cost per click, CPM, hook rate, placements, "spending with no leads", and ads to act on across all clients.
- **Google Ads report:** spend, leads, conversion value, keywords not converting, search terms worth blocking, every campaign.
- **Google pay per lead (Local Services) report:** spend, leads, charged leads, cost per charged lead, and the latest leads (no caller details are stored).
- **One client's ads:** laid out like Ads Manager and like Google Ads, with campaigns, ad sets, ads, keywords and search terms. Click an ad to see it as Meta shows it and who filled in its form (read live, never stored).
- **Ad Doctor:** a verdict on every Meta ad (kill, watch, scale, learning, ok) from the last 30 days, with the reasons, whether a cost rise is the creative or the auction, video hook and hold rates, and a next move for each. A full written diagnosis is one click.
- **Google keyword and search-term verdicts:** waste, expensive, winner, and which searches to block.
- **Google keyword plan builder:** builds campaigns, ad groups and keywords for a client from their site and service area, exportable for Google Ads Editor.
- **Client dashboards list:** every client's private link, to open or copy.
- **Unclaimed ad accounts:** ad accounts the sync found that no client is tied to.
- **"Sync Meta" and "Sync Google"** buttons pull fresh numbers on demand.

### Status and operations

- **Client tiers:** who is on which plan, with each client's live status on Meta and Google.
- **Weekly status:** every client's last 7 days against the 7 before, worst first, with a four-week trend and what each needs (new ad, a call, ads off). Copies out as a plain-text report.
- **Morning brief:** one message to Slack every morning (and by email for those who opt in) with what needs attention, what is waiting to publish, who is running clean, the revenue clients logged on their Revenue Tracking tab (with a count of who has not logged last month) and who is onboarding.
- **Alerts to Slack**, most within 15 minutes: an ad account problem, a new clip dropped, a client form in, a new client, an ad account connected, a payment, a task assigned or done, ads published, statics or videos put in a client's Meta library. A static handed in on the Content page is not one of these; it still counts in the morning brief.
- **Reminders:** a one-line post to Slack on a chosen day and time.

### Tasks

- The team's to-do board: status, priority, people, dates, tags, subtasks, checklists, comments.
- Four views: My day, Team (drag a card to hand it over), Clients, All.
- Quick-add that reads people, dates, tags and repeats off the line as typed.
- Repeating tasks make their next one when ticked done.

### Money

- **Payments & Revenue:** monthly recurring revenue, collected, overdue.
- **Client billing sheet:** one row per client with what Stripe is charging.
- **Onboarding money gaps:** "Setup fee not paid" and "Not subscribed yet", naming the clients.
- **Stripe reconciliation:** flags where Stripe charged something different from what the CRM expects. Stripe is treated as the truth.
- **Stripe payment links** for the setup fee and each plan.
- **Unmatched Stripe payments** waiting to be assigned to a client.
- **Partner payouts:** which collected payments have had their split paid on.
- **The payment ledger**, with failed cards and retries shown.
- A client's plan and monthly fee follow what Stripe actually charges.

### Team, SOPs, Training, Help

- **Team page (admins):** add a person, set a role, reset a password, remove a login. The Bots panel lives here.
- **SOPs:** the agency's written procedures, searchable, with pinned ones first.
- **Training:** three courses (Meta, Google, Field Services), each with modules and a quiz. Progress is saved per person and admins can see where each person has got to.
- **Guide:** the CRM's full manual, also at `/llms.txt`.
- **Help chat** on every page: answers "how do I" questions from the manual.

---

## 3. The owner-facing side (what a client sees)

A client never signs in and never sees the CRM. They get private links. Each link opens only that client's own pages.

### One link with five tabs

- **Live KPIs.** Leads, ad spend and cost per lead for 7, 30 or 90 days against the period before, split by channel. Six tiles that each explain what the number means. A chart by day. **Your ads:** every ad that ran, with its picture and a plain verdict (Working, Fair, Costly, No leads yet). A glossary.
- **Video scripts.** Built for an owner on a phone: "here is what to film this week" with three picks. Every script follows one framework: the hook, the offer by second ten with the company name in it, why now, one line of proof, then the owner's name and what to tap. Each comes with two other first lines to film, so three versions can be tested, and is checked before the owner sees it (no greeting first, the offer early, the monthly payment on a big job, no number that is not on file). Each script has the lines to say, what to show, and the caption. A teleprompter, read-it-to-me, copy, share and print. One-tap changes (shorter, punchier, more like how I talk). "How I talk" saves their voice so every script sounds like them. "I filmed this" tracking and where to send the footage.
- **Content.** Every video ad and image ad published for them, to watch, download or share to their own pages, with the caption to copy.
- **Billing.** Their plan and what it includes, whether the setup fee is paid, whether the subscription has started, a button to pay or subscribe through Stripe, and their payment history.
- **Revenue Tracking.** Two things they log each month: what their whole business brought in (with growth since they started), and how many leads became jobs and what those were worth (shown as dollars back per dollar spent).

Foundation clients (no ads) get a **monthly scorecard** in place of the ad numbers: website calls and forms, Google profile views and calls, reviews and rating, emails.

### Links sent on their own

- **Signup link.** A new client pays the setup fee, starts their monthly plan and fills in the onboarding form, in that order, on one page. The payment creates them in the CRM.
- **Onboarding form.** The nine-step form, saving as they go.
- **Weekly report.** An email every Monday with last week's spend, leads and cost per lead in plain sentences, the best ad, and one short question: how many leads became jobs. The same report opens as a web page.
- **90-day roadmap.** Emailed as a PDF when their onboarding form comes in.
- **Ad approval link.** One page to approve an ad or ask for a change.

---

## 4. What runs by itself

| What | When | What it does |
| --- | --- | --- |
| Meta sync | Early morning and early afternoon, Eastern | Copies spend, leads and every ad's numbers from Meta |
| Google sync | Every morning | Copies campaigns, keywords, search terms and Local Services leads from Google Ads, and finds newly linked accounts |
| Meta account check | Every 15 minutes, plus a daily full check | Catches a disabled or unsettled ad account |
| Slack alerts | Every 15 minutes | Posts what is new (see Status and operations) |
| Morning brief | 7am Eastern | The daily team message |
| Weekly client reports | Monday morning | Emails every client their week |
| Copy written ahead | Every 2 minutes | Writes ad copy for anything dropped and not yet published |
| Video sweep | Every 2 minutes | Sends dropped clips to Meta and tracks when each is ready |
| Ad learnings | Nightly | Rolls up what is working across all clients, which the Ad Doctor and the chat read |
| Roadmap email | When a form comes in | Sends the client their roadmap |
| Stripe events | As they happen | Books each payment to its client, or creates the client from a signup link |

Ad numbers are yesterday's. Today is usually still filling in. Money comes from Stripe as it happens.

---

## 5. What it is connected to

- **Meta** (Facebook and Instagram): reads ad accounts, Pages, pixels, ads, forms and form leads. Creates campaigns, ad sets, ads and instant forms. Pauses, turns on and changes budgets.
- **Google Ads**, including Local Services: reads everything nightly. Can pause, turn on, change a campaign's budget and block search terms.
- **Stripe:** payments, subscriptions, payment links, checkout.
- **Slack:** the team channel gets the brief and the alerts.
- **Google Drive:** each client's folders, for photos and footage.
- **Email:** weekly reports, roadmaps and the morning brief.
- **AI inside the CRM:** writes ad copy, video scripts and diagnoses; reads a client's website; transcribes clips; makes ad pictures; answers the help chat. Grok is asked one thing through the API: who should take each roadmap step.
- **GoHighLevel:** tracked, not connected. The CRM knows whether each client's build and account are done and holds the setup details, but it does not talk to GoHighLevel.
- **Google Business Profile:** tracked as a status. For Foundation clients the numbers are typed into the scorecard.

---

## 6. What bots can do (the Bot door)

A bot calls one web address with its key. It never signs in to Meta, Google or Stripe. The CRM makes every change. Ask the door for `guide` to get the exact fields. Two longer field lists are on their own pages of it: `guide` with `topic` `lead_form`, and with `topic` `media`.

**Any key can:**

- Read every client's last two weeks and whether they are under the lead standard (`clients`).
- Read the verdict on every Meta ad, and Google's flagged campaigns, keyword verdicts and search terms to block (`ads`).
- Read a client's Meta account as it stands (`account`) and their Google campaigns (`google_account`).
- Read what is waiting to publish and which ad sets it can go into (`ready`).
- Read a client's 90-day roadmap and the team (`roadmap`, `team`).
- Read what has been put in a client's Meta ad library (`media_uploads`).
- Read a client's instant forms (`lead_forms`) and who submitted one form (`form_leads`; the form has to be on that client's Page or ad account, and the answers are not stored). When that client has a saved HighLevel location token, `form_leads` also merges HighLevel form submissions, including website forms, and never returns the token. Onboarding answers (`intake`; revenue figures and the team's call notes are held back).
- Read a client's linked Google Drive folder, one folder at a time, and get a short-lived download link for a file in it (`drive_files`, `drive_file`). Read their saved logo and brand colours (`brand`). A paused client's Drive is not opened.
- Propose a change for a person to approve (`propose`).
- Hand out roadmap steps as tasks (`delegate`).
- Ask the CRM's copy system to write ad copy (`write_copy`).
- Hand in a static it made (`drop_static`). It waits on the Content page until a person presses "Approve for Bots".
- Dry-run a new lead form (`make_lead_form` with `dry_run`).
- Report what it did (`report`).

**Only when an admin has switched "Let it act on its own" on for that key:**

- Pause or turn on an ad, ad set or campaign, and change a budget (`act`).
- Publish what is waiting into an ad set that exists (`publish`).

**Only with an extra tick on that key:**

- Change Google Ads (`google_act`).
- Start a trial ad set, a copy of one the client already runs (`trial_adset`).
- Create a new instant form (`make_lead_form`).
- Put pictures, or a video by link, into a client's Meta ad library with no ad made (`upload_media`). A file that lands cannot be taken back out from the CRM.
- Link a Google Drive folder the service account can already see (`link_drive_folder`). It will not replace a folder already linked unless it is asked to.

**Full access** is one tick that turns all of the above on for a key, including any permission added later. The limits below still hold, a paused client is still left alone, and a bot-made static still waits for a person. The guide's `full_access` and `you_may` say what a key has.

**The usual limits on a key that acts** (an admin sets them per key):

- Budgets up to $100 a day, raised 20% at most in one change, the same budget once every 3 days. Lowering and pausing are never limited.
- 40 changes a day, Meta and Google together.
- A new ad set: $30 a day at most, 2 per client per week, same campaign, no new audience.
- A Google negative keyword has to be one the CRM itself lists for that client.
- Everything is logged on the Team page, where a person can put it back.

**Always a person's job:** building a new campaign or audience, anything over a limit, approving a bot-made static, and anything said to a client.

---

## 7. Rules already built in

- Everything the CRM creates in Meta is created paused.
- The CRM never deletes anything in Meta or Google. It pauses or archives.
- Ad copy never invents a rating, a review count, a discount or a guarantee the client's own records do not carry.
- A budget goes up 20 to 25% at most, every 3 to 4 days, so Meta does not start learning again.
- Where the CRM and Stripe disagree on money, Stripe is right.
- A client's link opens that client's pages and nothing else.
- Nobody answers a client's form or approves an ad on the client's behalf.
- No client logins or passwords are stored anywhere.

---

## 8. What is not built

So nobody assumes it is there:

- No connection to GoHighLevel. Pipelines, texts, calls and automations live there and are set up by hand.
- No connection to Google Business Profile.
- No CSV or spreadsheet export. The only PDF is the roadmap.
- No deleting in Meta or Google from the CRM.
- No texting or emailing clients other than the weekly report and the roadmap. Bots never contact a client.
- No monthly client report on a schedule. The function exists, but nothing runs it right now.
- AI-generated videos were tried and retired.
- Bots cannot create a campaign or an audience, edit or archive an existing lead form, or change anything in Stripe.
