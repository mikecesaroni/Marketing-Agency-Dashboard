# Connecting the CRM to the Meta ad accounts

Everything below produces one credential: a **System User access token**. It is
what the weekly KPI sync reads, and what the Ad Studio's Publish button uses to
create ads.

> **Where this landed.** The original plan was to give the chat write access via
> Meta's hosted MCP server. That did not work — see Part 4 — so writes happen
> through a **Publish** button in the Ad Studio instead, calling the Graph API
> directly. The chat still writes copy and emits creative sets; it just has no
> tools that touch an ad account. Parts 1 and 2 are still needed either way.

---

## Part 1 — Get the token (Meta Business Manager)

### 1. Make sure a Meta App exists and belongs to the business

This is the step people miss, and without it the Generate Token dialog has
nothing to offer.

- Go to <https://developers.facebook.com/apps> and create an app if there is
  none. Type: **Business**. Add the **Marketing API** product to it.
- In **Business Settings → Accounts → Apps**, click **Add** and connect that
  app to the business that owns the ad accounts.

### 2. Create the system user

**Business Settings → Users → System Users → Add**

- Name it something obvious: `CRM Automation`
- Role: **Admin**

A system user is a non-human account. Its token is meant for server-to-server
work and does not expire the way a personal login token does, which is the
whole point: nobody has to re-authorise this every 60 days.

### 3. Give it the ad accounts

Select the system user → **Assign Assets** → **Ad Accounts** → tick every client
account the CRM manages → enable **Manage campaigns** (full control).

Then do the same for **Pages**: tick each client's Facebook Page and enable
**Manage Page**. Skipping this is fine for syncing KPIs, but an ad creative is
a Page post and an instant form is a Page resource, so publishing needs it.

A token can only reach assets assigned here. Adding a client later means coming
back and assigning both their ad account and their Page, or the CRM will report
that account as unreachable.

### 4. Generate the token

Select the system user → **Generate new token**

- App: the one from step 1
- Expiry: leave it as **never expires** (do not tick the 60-day option)
- Permissions:

| Scope | Why |
| --- | --- |
| `ads_management` | create campaigns, ad sets and ads |
| `ads_read` | the weekly KPI sync |
| `business_management` | see the business's assets at all |
| `pages_show_list` | find the Page an ad posts as |
| `pages_manage_ads` | create instant forms, which live on the Page |
| `pages_manage_posts` | put a cover photo on an instant form (the photo is uploaded to the Page) |

Checked live 2026-11-16 ("could not make instant form for Active Air
Quality: (#200) Permissions error"): the token carried every scope above
except `pages_manage_posts` and `leads_retrieval`. On Active Air Quality's
Page the same form was created without a cover photo and refused with one,
Meta answering a bare "(#200) Permissions error". So every form with a cover
failed, for every client. The token was regenerated with
`pages_manage_posts` and `leads_retrieval` the same day, and a cover sent
as a file on the create call was still refused, on Horizon HVAC's own Page
too. What works (lead-forms v19, tested on Horizon HVAC and Active Air
Quality): the photo goes onto the Page first, unpublished (it never shows
on the Page), and the form points at it with `cover_photo_id`. A refusal
now comes from the photo upload, in Meta's own words. The photo id has to
go INSIDE the `context_card` JSON as `cover_photo_id` (2026-11-17): sent
only top-level, Meta created the form and silently dropped the photo
("the instant form did not carry over with the photo I selected"). Read
back with lead-forms `{"action":"inspect","form_id":...}`: the card now
carries `cover_photo`. After every create the function reads the cover
back and only then says "cover photo and all"; if Meta dropped it, the
Studio says so.
`meta-funnel` `{"action":"connection_check"}` lists what the token holds.

The two `pages_*` scopes are easy to miss because ad-account access does not
imply Page access. Without them, instant form creation fails even when the
Page is correctly assigned to the system user — the scopes and the asset
assignment are two separate gates, and you need both.

`leads_retrieval` **is needed now** (added 2026-10-01): the ad preview on a
client's Meta page and on the client page has a "Show who filled in the form"
button that reads one ad's instant-form leads back from Meta (function
`meta-ad-leads`). Nothing is stored; every open asks Meta again. Two gates,
both agency-side: the token must carry `leads_retrieval` (regenerate the
System User token with it ticked and update `META_ACCESS_TOKEN`), and the
system user needs Leads Access on each Page (Business Settings > Integrations
> Leads Access). Until both are done the button explains this instead of
listing leads. Checked live 2026-10-01: Meta answered "(#100) Requires
pages_manage_ads or leads_retrieval permission" on Reliable's ad, so the
current token lacks it.

The token is shown **once**. Copy it immediately. If the dialog closes, revoke
it and generate another.

**Treat this like a password.** It can create and edit ads, and therefore spend
money, across every account assigned in step 3. It must never be committed to
the repository, pasted into a chat, or emailed. It belongs only in the Supabase
secrets box.

---

## Part 2 — Wire it up (Supabase)

**Project Settings → Edge Functions → Secrets**, add:

| Name | Value | Used by |
| --- | --- | --- |
| `META_ACCESS_TOKEN` | the `EAAG...` token from part 1 | `sync-meta-kpis`, `meta-publish`, `meta-manage`, `meta-account-health`, `meta-adset-check`, `video-sweep` |

No redeploy needed; the functions read it on the next invocation.

The two MCP secrets below were for the chat-tools route, which did not work out
(Part 4). Setting them does no harm, but nothing depends on them:

| Name | Value |
| --- | --- |
| `META_MCP_URL` | `https://mcp.facebook.com/ads` |
| `META_MCP_TOKEN` | the same token |

---

## Part 3 — Test before trusting it

Easiest check: open any client and hit **Sync Now** on the Meta Ads Sync card.

- **It reports spend and leads** — the token works and the account is assigned.
- **It reports that account failed** — the system user was never assigned that
  ad account (Part 1, step 3), or the token was mistyped.

Once that passes, the token is good for publishing too. Publishing additionally
needs **Manage campaigns** on the account, not just read access.

---

## Why the chat has no ad tools

`mcp.facebook.com/ads` is built around an interactive OAuth browser login. An
Edge Function cannot do a browser flow, so it sent the System User token as a
bearer token instead, and Meta would not accept it.

Nothing was wasted: the same token drives the fallback, which is now built. See
**Part 4**.

---

## Part 4 — Publishing (the route that is actually built)

`mcp.facebook.com/ads` expects an interactive OAuth browser login. An Edge
Function cannot do a browser flow, so it sent the System User token as a bearer
token instead, and Meta would not take it. The chat therefore has no write
tools.

What exists instead is the **Publish** tab in the Ad Studio, backed by the
`meta-publish` Edge Function, which calls the Graph API directly. That route is
arguably the better one anyway:

- The Graph API is stable and documented, with no dependency on how a hosted
  MCP server handles auth. It is the same engine Ads Manager itself drives.
- Publishing is a deliberate button press on one specific creative, rather than
  something a conversation might decide to do on its own.
- Everything is created **PAUSED**, so the last step stays a human clicking
  "make it live" in Ads Manager.

That matches the sanctioned design. Meta's own guidance for automated tooling is
a human approval gate on writes, and rapid unattended ad creation is one of the
patterns that gets accounts flagged.

### The secret it reads

`meta-publish` uses **`META_ACCESS_TOKEN`**, the same secret the KPI sync reads
— not `META_MCP_TOKEN`. Both hold the same System User token from Part 1; the
MCP pair above is only used by the chat function, and can be left unset now that
the MCP route is a dead end.

| Name | Value |
| --- | --- |
| `META_ACCESS_TOKEN` | the `EAAG...` token from Part 1 |

### Setting it up

1. Run `supabase/meta-publish.sql` in the SQL Editor. It adds `meta_page_id`,
   `meta_pixel_id` and `website_url` to `clients`, three copy columns to
   `saved_ads`, and the `published_ads` table that records what was created.
2. Deploy the `meta-publish` Edge Function.
3. On each client's **Meta Ads Sync** card, hit Change and fill in:
   - **Facebook Page ID** — required. An ad creative is a Page post, so Meta
     rejects a creative without one. It is under the Page's About → Page
     transparency, and it is *not* the ad account ID.
   - **Landing page URL** — required. Where the ad's button sends people.
   - **Pixel ID** — only needed to optimise for leads rather than traffic.

   The Publish screen does not send anyone back here for the Page ID or the
   pixel. Its "Not ready to publish yet" box has the two fields and a
   "Detect from Meta" button (the Page and pixel the account's existing ads
   already use, as chips); "Save and carry on" writes them to the client and
   the screen continues. Only the ad account itself is still chosen on this
   card, from the list.

The system user also needs **Manage campaigns** on the ad account (Part 1, step
3). Read-only access is enough to sync KPIs but not to create anything.

### Publishing an ad

Ad Studio → **Publish**. It publishes from a *saved* ad, not the live artboards,
because Meta fetches the image bytes over HTTP and the public bucket URL only
exists once the ad has been saved.

The form walks through the image, the feed copy, the objective, the campaign and
the ad set (budget, age, locations). Then one button creates, in order:

    campaign  ->  ad set  ->  creative  ->  ad          all PAUSED

**The budget sits on the campaign** (2026-11-12: "when we are publishing new
campaigns and ad sets for new clients, can we make it so the spend is at the
campaign level instead of the ad set level"). A new campaign is created
holding the daily budget (Meta's Advantage campaign budget) with the bid
strategy, as the funnel builder's campaigns and every live campaign in the
accounts already do, and its ad set brings none. Publishing a new ad set
into an existing campaign reads the campaign first: one that holds a budget
takes the ad set without one (the form shows the campaign's figure and asks
for none; Meta refuses the pair), and one built the old way, with the
budget on its ad sets, gets the ad set budget as before. An existing ad set
settles it by itself. `published_ads.daily_budget_cents` records whichever
figure applies. Until then the campaign was created with
`is_adset_budget_sharing_enabled: false` and the budget went on the ad set,
and a campaign holding its own budget could not take a new ad set from the
form at all.

Locations are searched against Meta's own geo endpoint rather than typed —
Meta only targets keys it issued itself, so "Rochester" means nothing to the API
and the key it returns for Rochester does. Cities carry a radius; states and
postcodes do not.

On success the panel links straight to the new ad set in Ads Manager, which is
where the human approval step happens. Nothing spends until somebody switches it
on there.

### Publishing into ad sets that already exist: the ad sets decide

Added 2026-10-21, after "it's making me click lead form when it's a website ad set". The objective buttons on the publish screen only count for a new ad set. Once ad sets are picked ("Add to all live ad sets", or a hand pick), `src/lib/publishDestination.js` reads them the way `meta-publish` always has: an ad set optimising for `LEAD_GENERATION` (or with `destination_type` `ON_AD`) opens an instant form, anything else sends people to a link. So:

- Website ad sets: no "The instant form" section, no "no instant form picked" blocker. The Objective section says so in a sentence.
- Form ad sets: the form is **picked for you**. `meta-adset-check` now returns `uses`, read off the newest delivering ad already in the ad set (`supabase/functions/_shared/adsetUses.js`: the `lead_gen_form_id` on the creative's button, or the link it carries, in the single-image, video and per-placement shapes), with the form's name. The screen puts that form in the picker and says where it came from. A form picked by hand stays. An ad set with no ads yet has nothing to copy, so the picker asks as before.
- The link the ad set's ads already use goes in the landing page box the same way, over a link the CRM filled in itself. A typed link is never replaced.
- A mixed pick (one form ad set, one website) needs both the form and the link; each ad is built against its own ad set, which the function has always done.

Pinned by `scripts/check-publish-destination.mjs` and checked in the browser (website, form, mixed, and an empty form ad set).

### When it fails partway

The chain is four API calls. If, say, the creative is rejected after the
campaign and ad set were created, those two are left in place and named in the
error. Nothing is rolled back on purpose: deleting objects is itself a
destructive write on a failure path, and a paused half-campaign costs nothing.
Delete it in Ads Manager, or pick that campaign under "Add to an existing one"
on the next attempt.

### What is not built yet

- **Call ads.** Objective, destination and creative all differ from a website
  ad, and call ads have their own eligibility rules.
- **Editing what already exists.** This creates; it never modifies. Changing an
  existing ad set's locations or budget is a separate, and more dangerous,
  feature — it can alter something that is live and spending.

## Who may call meta-publish, meta-manage and meta-funnel

All three act with the system user token, which reaches every client's ad
account. Until 2026-12-04 none of them looked at who was asking. Checked
that day: `meta-publish` answered a call carrying no key at all with a
client's campaigns, `meta-manage` did the same for the site's public key,
which anybody can read out of the site, and `meta-funnel`, with no key and
no client, listed every Facebook Page the token holds. A client's id is not a secret either (it
is in the address of every picture they have in the public bucket). So
anyone with a function's address and a client id could list an account,
publish into it, switch ads on or move a budget.

Now each function checks the caller first, before it reads the Meta token,
the request or the action (`supabase/functions/_shared/callerGuard.js`). A
call is let through from two places and nowhere else:

- **The CRM itself**, with the project's service key: the Bot door, the
  chat on a client's page, the scheduled jobs.
- **Somebody on the team, signed in.** The browser sends that person's
  session; auth is asked whose it is, and they have to be on the Team page
  (a row in `profiles`).

No key, the public key, a made-up token, or a login nobody added to the
team gets "Sign in to the CRM first" and nothing reaches Meta. If the check
itself cannot be made, the call is refused.

The same check is on six more functions that were open the same way, each
before it reads anything: `client-chat` (it hands Claude tools that change
an ad account and calls them with the service key, so open it was a way
round the lock), `meta-access-check`, `drive-assets`, `meta-ad-leads`,
`drive-video-register` and `lead-forms`. They are built and deployed the
same way (`npm run function-model -- <name>`, then `deploy.ts`); the build
without the check, to go back to, is commit
`44fa10394454642774d44e06e839d3ed6d82ce1c`.

`weekly-report`, `monthly-report` and `team-digest` have it too. A schedule calls those, and
the scheduled jobs used to send only the public key, so they now send a key
of their own as well (`x-cron-key`, made at random and kept in the vault:
`supabase/cron-key.sql`). Those three functions let that key in; the others
do not look at it. `team-digest` still takes `form_submitted` from a
client's own onboarding page, which it checks against that client's link.
The builds without the check are in commit
`d0d0e6db7d9f63ea6e53e39939e75422611d4c29` (`team-digest`'s is
`function.js`, because that folder already keeps a `model.js` of its own);
`monthly-report`'s is in `083aef1a8d76ae0d1975b12ec75d985019423d4e`.

If somebody on the team sees that message while signed in: sign out and in
again (a session that has gone stale), then look at the function's logs.

### Deploying these three functions

Each is too long to deploy by pasting its source. `index.ts` is still the
function; `npm run publish-model` / `manage-model` / `funnel-model` builds it into
`model.js` beside it, and `deploy.ts` is the few lines that are actually
deployed: they load that build from this repo at a pinned commit. So a
change is: edit `index.ts`, rebuild, push, put the new commit id in
`deploy.ts`, and deploy `deploy.ts` as the function's `index.ts`
(`meta-publish` and `meta-funnel` with JWT verification off, `meta-manage`
with it on).
`scripts/check-ad-function-lock.mjs` calls the built functions and fails
when a `model.js` is behind its source.

To go back to how a function was before the lock: deploy its `deploy.ts`
pinned to the build without the check. For `meta-publish` and `meta-manage`
that is commit `fc379020e5522805be9511d9a75bcbf89b14e93f`; for `meta-funnel`,
`0a8a9a6bc37d3e2067a74ec28649a16019d0b597`.

## Naming: everything we create starts WC_

Every campaign, ad set and ad the CRM creates in a client's account is named
`WC_...`. Inside an account that also holds what the client or a previous
agency built, the prefix is what makes "ours" a filter in Ads Manager.

It is applied at the last moment before the name goes to Meta, once, and never
stacked, in each of the three paths that create things:

- Publish (Ad Studio): campaign, ad set and every ad. The fields show the
  prefix; typing over it is fine, it comes back on send.
- Funnel builder (client page and inside publish): both campaigns and every
  ad set.
- Chat (meta-manage): create campaign, create ad set, duplicate ad. The model
  picks the rest of the name; the function puts the prefix on.

The chat can also read the words on a client's live ads (meta-manage, action
`ad_copy`): every primary text, headline and description as lists, whether
the ad was built with one of each or with Meta's text options. That is how
Don Air's hand-built text options were read (docs/video-copy.md, "Three of
each").

Renaming an existing object through the chat is left alone on purpose. The
rule is `src/lib/adNaming.js`; the two edge functions carry a copy, and
`scripts/check-ad-naming.mjs` fails if any of the three drifts.

## Instant forms from the Studio: the live preview and the cover photo

The Form tab of Make Static Ads (`src/components/LeadFormStudio.jsx`) builds
an instant form on the client's Page through the `lead-forms` function:
the forms already there (click one to see what it asks), the questions
(Recommend the questions reads the intake and the chat), the thank-you line,
Higher Intent, the privacy URL, and the form id big with a copy button once
it exists. Since 2026-11-09 ("is there a way to see a preview of the instant
form live, add a background photo on the form, and pull it from Drive"):

- **The live preview.** Meta has no preview to embed before a form exists,
  so the Studio draws its own beside the builder, a phone that redraws on
  every keystroke: the intro card with the cover photo, the questions with
  the answers Meta would prefill already in (a sample person, the city from
  the client's market), the review screen when Higher Intent is on, and the
  thank-you page. The page names above the phone and the button on each
  page walk through it. `previewPages` in `src/lib/leadFormPreview.js`
  (pinned by `scripts/check-lead-form-preview.mjs`) decides the pages;
  `src/components/InstantFormPreview.jsx` draws them in Meta's shapes.
- **How it opens.** A new box above the questions: the cover photo, picked
  the way an ad's background is (the client's uploads or their Drive
  folder, `AdImagePicker`), an intro title (the offer in a line), intro
  lines (one per line, a list on the form), the intro button, and a
  headline over the questions. All optional; with none of it the form
  opens on the questions as before. Recommend the questions writes the
  intro card and the headline too (`form-questions`), and "Start a new
  form from this one" carries an existing form's intro and headline across
  (Meta does not hand the cover back, so that is picked again).
- **What goes to Meta.** The intro is `context_card` (title, content lines,
  LIST_STYLE with more than one line, button_text), the headline is
  `question_page_custom_headline`, and the cover is uploaded to the Page
  unpublished (`/{page}/photos`, `published=false`) and attached by
  `cover_photo_id` (since 2026-11-16; a `cover_photo` file on the create
  call was refused with "(#200)"): the Studio turns whatever was picked
  into one JPEG no wider than 1200 pixels (`src/lib/coverImage.js`) and the
  function forwards the bytes. Meta shows the cover at about 1.91 to 1, so
  a tall photo gets a note that only its middle band shows.
- **A cover Meta refuses.** Uploading a photo to the Page needs the
  `pages_manage_posts` permission on the token, which the scopes table
  above does not list; if Meta refuses, the function answers
  `cover_refused` and the form is not created, and the Studio shows Meta's
  words with "Create it without the photo" one click away. Add the scope
  to the system user token and the cover goes through.

## The funnel on instant forms

The funnel builder works the same for a client running instant forms as for
one running a website form. The audiences are the difference:

| Website leads (pixel)      | Instant forms (Page)        | Role in the funnel |
|----------------------------|-----------------------------|--------------------|
| PageView_180D              | FormOpen_90D                | warm, retargeted   |
| Lead_180D                  | FormSubmit_90D              | leads, excluded    |
| FB_Engagers_365D, IG_Engagers_365D | same                | engagers, retargeted |

"Create the standard audiences" makes all six it can. A client with no pixel
gets the four Page-based ones and a plain reason for the two it cannot have.
Meta caps lead-form audiences at 90 days, hence the shorter window.

The builder asks where the lead lands: a website form (ad sets optimise for
the pixel's Lead event) or an instant form (ad sets promote the Page and the
form is picked when creatives are published into them). That choice is fixed
once the ad sets exist. Default is the pixel when the client has one.

## "(#10) User has insufficient privileges on the page"

Seen 2026-11-22 on the publish page's instant form step ("Why do I not have privilege to see form"). It is not a CRM fault and not a token scope: the system user is simply **not on that client's Facebook Page**. In the case that raised it, the client's ad account was shared with our business (four tasks, full control) and their Page was not among the Pages shared with us at all.

Why it looks like a bug:

- The ad account and the Page are shared separately. With only the ad account, the campaigns and ad sets show, the CRM can even name the form the ad set's other ads use (it reads that off the ads), and then every request to the Page itself is refused.
- Whoever is looking can open the same forms in Ads Manager, because that is their own login. The CRM uses the system user (section 3 above), which only reaches Pages assigned to it.

To fix it: on the client's page run "What did they actually grant?" ("Check access") to see whether the Page is missing or only partly shared; have the client share the Page with full control and Leads ticked (the Meta access message asks for exactly that); then assign the Page to the system user under Business Settings, System Users, Assign Assets, Pages, with Manage Page. Publishing needs the Page as well, so hold off until the check comes back clean.

The CRM now says this in place of Meta's sentence (`pageAccessProblem` in `src/lib/metaAccess.js`, used by `callLeadForms`), and the form picker no longer says "No instant forms on this Page yet" after a read that failed.

