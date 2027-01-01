# Bots and the CRM: the Bot door

"How can I connect the CRM to Grok Bots and have it do work like optimize
ads." (2026-12-03)

An AI agent (a Grok Bot from xAI, or any other that can call a web address)
works with the CRM through one door. Through it a Bot can:

- **Read** what the CRM knows: the clients, their last two weeks, the Ad
  Doctor's verdict on every live Meta ad with the reasons, and for a client
  on Google the verdict on every keyword and the search terms to block.
- **Propose** a change: pause this ad, and why. Or a recommendation in words.
- **Report** what it did on a run.

- **Hand out** the steps of a client's 90-day roadmap to the team, as tasks.

- **Act on its own**, once an admin lets it (below): pause, turn on, move a
  budget, publish what is waiting on the drop boards.

Out of the box it cannot change an ad account: a proposal waits on the Team
page, a person says yes, and the CRM makes the change the way it always
has. It can never write to a client. A handed-out step is a task on the
Tasks tab, for the person the Bot picked.

## Why it is built this way

- **The Bot never signs in to Meta or Google.** The CRM already holds those
  connections and the Ad Doctor's rules. A browser Bot clicking around Ads
  Manager is slow, breaks on a login check, and is the kind of automated
  access that gets an ad account flagged.
- **The CRM does the arithmetic.** Kill, watch and scale are rules, and the
  Bot is handed the same answer the client page shows. It does not work the
  numbers out again.
- **A Bot can be fooled by what it reads.** An ad name, a web page or an
  email can carry text written to steer it. So the door has no action that
  spends, pauses or publishes. The worst a fooled Bot can do is propose
  something a person then declines.
- **One key per Bot, shut in one click.** The key is shown once to the admin
  who made it. Only its SHA-256 is stored.

## Setting one up

In the CRM (an admin):

1. Team, Bots, type a name ("Ads Bot"), **Make a key**. Copy it. It is
   shown once.
2. Open **Connect a Bot** and copy the job.

In the Bot (Grok Bot wording; other agents have the same pieces under other
names):

3. Save the key in the Bot's vault or saved secrets as `WC_CRM_KEY`. Never
   paste it into a chat message.
4. Paste the job into a new skill and run it once while you watch. The
   first time, the Bot asks before it runs a terminal command: allow it for
   the door's address.
5. Put the skill on a schedule (a routine), for example every morning at
   7:30.

Every morning after that:

6. The channel says "Ads Bot has 3 proposals waiting for (client)". Open
   Team, Bots, and say **Pause this ad** or **Leave it running**. A
   recommendation is ticked **Done** or dismissed.

Run it on our own businesses first. Give it a week of proposals before
trusting any of them without reading the reason.

## The 90-day roadmap: sent to the Bot, and handed out

"Make sure when the Grok bot is linked we get the 90 day report sent to it
and Grok will start delegating." (2026-12-04)

A client sends in their form, the roadmap is made and emailed to them
(`docs/roadmap.md`), and the Bot takes it from there:

1. **The roadmap reaches the Bot.** The `clients` list carries a `roadmap`
   line for every client: ready or not, and how many steps are still to hand
   out. `roadmap` gives the whole thing for one client: where they stand,
   the three dated phases, and every step with what we do, what the client
   does and how anybody can tell it is done, plus the team.
2. **The Bot hands the steps out** with `delegate`: for each step, who and
   by when.
3. **Each one is a task on the Tasks tab** for that person, due that day,
   tagged `roadmap`, with the step written out. The channel hears "Grok Bot
   handed out 6 roadmap steps for (client): Ken 4, Kyle 2." The roadmap card
   on the client's page shows who has each step.

The same `roadmap` answer may include `onboarding`: the setup steps made
when the signup form came in. Each one already has an owner (a role), a
status, and `milestone_label`, the client-facing line for when that step is
done. Those steps are not handed out with `delegate`, and a Bot still never
writes to the client.

**What the Bot decides, and what it does not.** It picks who gets a step and
the day it is due, and may add one line. Everything else is the CRM's: the
task's title and text come from the roadmap; the step has to be one that
client's roadmap really has, inside their plan, and not handed out already;
the person has to be on the team. So a Bot fooled by something it read can
hand a real step to the wrong teammate, and that is the worst of it. It
cannot invent work. A step is handed out once (the database holds that), so
running the job twice makes nothing twice.

**Setting it up** (Team, Bots, Connect a Bot):

1. Give the Bot the second job there, "The roadmap job", as its own skill,
   on a schedule (every morning is fine). That alone is enough: each run it
   picks up any roadmap with steps still to hand out.
2. To have it start the moment a roadmap is ready, not at its next run: in
   the Bot, make that routine startable by a web call. On the Bot's key
   here, **Add a wake address**, and paste the address and key the Bot gives
   you. The CRM calls it when a roadmap has been emailed. The call says which
   client and nothing about them; the Bot reads the roadmap through the door
   with its own key. The key is kept in the vault and cannot be read back.
3. **Say what each person does.** The Bot matches a step to a person by the
   line under their name on the Tasks tab (their title). Somebody with no
   title gives it nothing to go on.

Steps outside a client's plan are never handed out. A client with too few
checkup answers has no roadmap, and the door says so.

## The Grok API: the CRM asks Grok itself

"How do I link the Grok API to the CRM. I have the Grok API key."
(2026-12-04)

A Grok Bot and the Grok API are opposite ways round, and they use different
keys:

| | Who calls who | Which key | Set up in |
|---|---|---|---|
| **Grok Bot** (the agent in the Grok app) | The Bot calls the CRM, through the door | A key the CRM makes (Team, Bots, "Make a key") | The Grok app: a skill and a routine |
| **Grok API** (an xAI API key) | The CRM calls Grok | Your xAI key | Supabase, as a secret |

With the API there is no Bot, no skill and no schedule. To link it:

1. In Supabase: Edge Functions, Secrets, add **`XAI_API_KEY`** with the key
   as its value. Never paste the key into the CRM, a chat or a document.
2. In the CRM: Team, Bots, **Grok API**, **Check the connection**. It says
   "Connected. Using (model)", or what xAI said was wrong.

From then on, the moment a client's roadmap has been emailed, the CRM asks
Grok who should do each open step and by when, and puts the tasks on the
Tasks tab. **Hand out the steps** on a client's roadmap card does the same
on demand, for a client whose roadmap is already made.

Grok is asked that one thing and given nothing to act with: no tool, no
address, no login. Its answer goes through the same hand-out a Bot's does,
so every rule above holds (a real step, inside their plan, once, to
somebody on the team; the task written by the CRM). What it gets wrong is
refused and shows in the answer. Each run is logged under "What they did"
as Grok, and the channel hears who got what.

It uses the first fast chat model on the key's own list; to pick one, add
the secret `XAI_MODEL`. Each hand-out is one short request, so the cost is
small, and it is billed by xAI to the key's account.

The function is `supabase/functions/grok-hand-out` (`handler.js` is the
logic, `index.ts` the hand-over, `model.js` the bundle: `npm run
grok-model`), set off by `supabase/grok-hand-out.sql`. Both ways can be on
at once: a step is handed out once, whoever gets there first.

## What the door answers

`POST <project>/functions/v1/bot-door` with `Authorization: Bearer <key>`
and a JSON body.

| Action | What comes back |
|---|---|
| `guide` | The rules and the list of actions. A Bot reads this first. The default page stays under 10,000 characters. `{"action":"guide","topic":"media"}` is the media-library page, `topic` `"lead_form"` is the instant-form field list, `topic` `"ghl_setup"` is the GoHighLevel setup form, `topic` `"ghl"` is the build queue, `topic` `"intake"` is the call sheet, the launch gate and filing a draft, `topic` `"onboarding"` is the Onboarding board, and `topic` `"proposals"` is listing and withdrawing this key's own proposals. |
| `clients` | Every active client: plan, channels, the last 7 days against the 7 before. `spend` is Meta and Google together. `meta_spend` and `google_spend` are that same window, split, on `last_7_days` and `the_7_days_before`. `google_spend` includes Local Services campaign spend. `lsa_spend` is that Local Services part. `leads` is forms plus calls plus charged Local Services leads, and cost per lead uses that total. `form_leads` and `form_cost_per_lead` are forms only. `call_leads` and `calls.meta` are Google, HighLevel and Meta call-ad calls (`meta_call_ads` from `ad_daily.call_ad_calls`). `lsa_leads` is charged Local Services leads from `lsa_leads`. `lsa_leads_all` is every Local Services lead, charged or not. `meta_taps` (from `ad_daily.contacts`) and `meta_contacts` are call taps and are not in `leads` or `call_leads`. A zero is a real zero. The 5-leads-a-week standard uses the total. `landing_pages` (name, url, purpose, and `primary` on the page publish uses) and `ghl_setup_form` (`submitted`, `submitted_at` only). `submitted` is true only when a `ghl_setup` row is saved and a stamp is set. A submit time on the onboarding link with no saved row is not submitted. |
| `contacts` | **Any open key.** Meta call taps by client and by ad. `client_id`, `since` and `until` are optional. Leave the dates off for the same last 7 days the clients list uses (`daysAgo(7)` through today). A client is included when it has call taps or Meta call-ad calls, or when `client_id` was asked for. Each client and ad has `contacts`, `spend`, `cost_per_call_tap` and `call_ad_calls`. `call_ad_calls` is a Meta call ad (calls placed, or a confirmation click when Meta did not report a placed call). This read does not add them into a lead total. Read only. |
| `calls` | Call leads. Optional `client_id`, `since` and `until` (`YYYY-MM-DD`; the last 30 days when left off). Google and HighLevel rows (time, duration, status, whether it counted, and why not), Meta taps and call-ad calls by day from `ad_daily.contacts` and `ad_daily.call_ad_calls`, and `calls_source` per client (`connected`, `no_phone`, `no_location`, `no_account`, `not_connected`, `error`). `no_phone` means LC Phone is off or has no number, and it is not an error. No phone number is returned. Meta sends none, and a HighLevel number stays in `call_leads` for the team. A landing-page tap is not a lead. A Meta call-ad call and a long Google call from the same person can both count: Meta gives nothing to match them on. A day with zero taps is left off the day list, and the total stays 0. |
| `ads` with `client_id` | Meta ads over the last 30 days with a verdict (kill, watch, scale, learning, ok, or paused), the reasons, the signals and the next move. A paused ad or ad set is included when it had spend, leads or impressions, with `status` and `delivering`. `not_delivering_because` on an ad set says why it is not delivering, for example `all ads paused`. An ad with none of those results that is not live is left off. For a client on Google, a `google` part too (below). |
| `propose` with `client_id`, `proposals` | Saves up to 20. `pause_ad` needs an `ad_id` that is one of that client's running ads, and only one pause can wait per ad. `note` is words. The channel is told. |
| `my_proposals` | **Any open key.** This key's own proposals: `id`, `created_at`, `kind`, `client`, `title`. `status` defaults to `waiting`. 100 at most, newest first. Read only. |
| `withdraw_proposal` with `ids` or `all_waiting: true` | **Needs `you_may.withdraw_proposals`.** Full access turns that on. Declines this key's own waiting proposals (1 to 50 ids, or every waiting one). Sets the status to declined and keeps `why` on the proposal. Skips anything that is not yours, not waiting, or not found. Does not apply a proposal and does not touch another Bot. One `bot_actions` row records the ids. `{"action":"guide","topic":"proposals"}` has the fields. |
| `report` with `job`, `summary`, `numbers` | Saves the run. It shows under "What they did". |
| `roadmap` with `client_id` | That client's 90-day roadmap, step by step, with who has each step, and the team. |
| `roadmap_link` with `client_id` | **Any open key. Read only.** The client's private Roadmap tab: `url` (`/roadmap/<token>` on the saved client-link address, else the CRM), `client_name`, `has_roadmap`, `step_count`, and `generated_at` when a roadmap email was sent. A paused client is included. An archived client is refused, the same as other client reads. If there is no private link yet, `url` is null and the answer says making one is a write (New link). This read does not make a token, is not logged as a change, and does not count toward the day's limits. |
| `team` | Who a step can be given to, and what each person does. |
| `delegate` with `client_id`, `assignments` | Hands out up to 30 steps: `step` (an id from `roadmap`), `to` (a name from the team), `due`, and an optional one-line `note`. Each becomes a task. Says what was refused and why. |
| `meta_ad_account` with `client_id` | **Any open key. Read only.** The Meta ad account id stored for that client, as `act_…`, and where it came from. `clients.meta_ad_account_id` wins over the account catalog (`meta_ad_accounts`), an unmapped account, the account on a published ad, and the call-sheet answer. `pixels` is read live from that ad account (id, name, last_fired_time, creation_time, is_unavailable), including a pixel a Business shared onto the account. `create_ad_set` and `duplicate_ad` accept a `pixel_id` only when it is on this same list. The same read returns `account_status` and `account_status_label` (`ACTIVE`, `DISABLED`, `UNSETTLED`, `PENDING_RISK_REVIEW`, `IN_GRACE_PERIOD`, `CLOSED`, and the other Meta numbers), `disable_reason` and `disable_reason_label`, `funding_source_details` (`type` and Meta’s already masked `display_string` only), `amount_spent`, `spend_cap`, `balance`, `currency`, and `can_run` with `cannot_run_reasons`. A disabled or unsettled account has `can_run` false. It also returns `business` (`id` and `name` of the Meta business portfolio that owns the ad account), `owner` (Meta’s owner id), and `owned_by_agency` (`true` when that business id is the agency portfolio `1191797372977574`). If Meta will not say, those fields are null and `business_note` says so. That miss does not hide the status or the pixels. No account on file: `ad_account_id` is null and `message` says so. No pixels: `pixels` is `[]`. Meta’s refusal is in `error`, and the call is not a 500. Nothing is written, and it does not count toward the day’s limit. A paused client can still be read. The client must own the account. `{"action":"guide","topic":"meta_full_reins"}` lists the call, with `client_id`. |
| `meta_page` with `client_id`, and optionally `page_id` | **Any open key. Read only.** The Facebook Page for that client and whether it has accepted Meta’s Lead Ads terms. `saved_page_id` is `clients.meta_page_id` (null when none is saved). `page_id` is the Page that was checked: the one passed in, else the saved Page, else the only Page on the ad account’s `promote_pages`. `promote_pages` is that list (`id`, `name`). `leadgen_tos_accepted` is `true`, `false`, or `null` when Meta will not say. `tos_url` is `https://www.facebook.com/ads/leadgen/tos?page_id=<id>` when a Page id is known, otherwise null. It works when `clients.meta_page_id` is null. Nothing is written, and it does not count toward the day’s limit. A paused client can still be read. `{"action":"guide","topic":"meta_full_reins"}` lists the call next to `meta_ad_account`. |
| `set_meta_page` with `client_id`, and optionally `page_id`, `dry_run`, `why` | **Save a Facebook Page id on the client.** Does not need `clients.bot_full_meta`. A paused or archived client is refused. If `clients.meta_page_id` is already set, the answer is `{ ok: true, status: "already_set", page_id, tos_url }` and nothing is changed. Otherwise the Pages are read from `promote_pages` and the Pages the token manages. `page_id`, when passed, has to be a numeric id in that list or the call is 400 and `pages` lists the candidates. If it is omitted and `promote_pages` has exactly one Page, that Page is saved. If it is omitted and a clear name match is found (the client name, or the ad account name or business name when the client name does not match), that Page is saved. Otherwise the call is 400 and `pages` lists them so the caller can pass `page_id`. A Page already saved on another client who is not archived is 409 and nothing is written. `dry_run: true` returns `{ ok: true, dry_run: true, status: "would_set", page_id, page_name, leadgen_tos_accepted, tos_url }` and does not require `why`, does not need `you_may.set_meta_page`, does not count toward the day, and does not write `clients` or `bot_actions`. A real run needs the key allowed to act, `you_may.set_meta_page` (`act_limits.meta_page`, and full access turns it on the same way as pixels and lead forms), `why` (a non-empty string, up to 500 characters), and a change left today. It then saves the id on `clients.meta_page_id` and writes one `bot_actions` row (`kind` `page`, `level` `account`, `platform` `meta`, `object_id` the Page id, status `done` or `failed`). The answer is `{ ok: true, status: "set", page_id, page_name, leadgen_tos_accepted, tos_url }`. `{"action":"guide","topic":"meta_full_reins"}` lists the call next to `create_pixel`. |
| `create_pixel` with `client_id`, and optionally `name`, `pixel_id`, `dry_run`, `why` | **Save a Meta pixel id on the client.** Does not need `clients.bot_full_meta`, because creating a pixel spends nothing. The ad account is `clients.meta_ad_account_id` (the same column `meta_ad_account` uses). No account, or a value that is not an id: 400, and Meta is not asked. A paused or archived client is refused. If `clients.meta_pixel_id` is already set, the answer is `{ ok: true, status: "already_set", pixel_id, ad_account_id }` and nothing is changed. Otherwise the pixels on that ad account are read. Unavailable pixels are skipped. `pixel_id`, when passed, has to be one of the available pixels or the call is 400. If it is omitted and exactly one available pixel exists, that pixel is adopted and a second one is not created. If more than one is available, the call is 400 and `pixels` lists them so the caller can pass `pixel_id`. If none are available, a pixel is created. `name` is optional then; left off, it is the client name plus ` Pixel`, trimmed, 120 characters at most. A passed name has to be non-empty and 120 characters or fewer. `dry_run: true` returns `would_adopt` or `would_create` and does not require `why`, does not need `you_may.make_pixels`, does not count toward the day, does not call Meta to create, and does not write `clients` or `bot_actions`. A real run needs the key allowed to act, `you_may.make_pixels` (`act_limits.pixels`, and full access turns it on the same way as lead forms), `why` (up to 500 characters), and a change left today. It then saves the id on `clients.meta_pixel_id` and writes one `bot_actions` row (`kind` `pixel`, `level` `account`, `platform` `meta`, status `done` or `failed`). `{"action":"guide","topic":"meta_full_reins"}` lists the call next to `meta_ad_account`. |
| `custom_audiences` with `client_id` | **Any open key.** The custom audiences on `clients.meta_ad_account_id`. Each row has `id`, `name`, `subtype`, `approximate_count_lower_bound`, `approximate_count_upper_bound`, `delivery_status`, `operation_status`, `retention_days`, `time_created`, `rule`, and `meets_1000_minimum` (`true` when the lower bound is at least 1,000, `false` when the upper bound is under 1,000, `null` while Meta has not finished filling it). Read only. It does not need full Meta reins or `can_act`, it writes nothing, and it does not count toward the day’s limit. A paused client can still be read. `{"action":"custom_audiences","client_id":"<uuid>"}`. |
| `create_custom_audience` with `client_id`, `name`, `audience_type`, and optionally `retention_days`, `pixel_id`, `url_contains`, `page_id`, `ig_account_id`, `lead_form_id`, `lead_form_ids`, `dry_run`, `why` | **Create one custom audience.** Does not need `clients.bot_full_meta`, because creating an audience spends nothing. A paused or archived client, or a client with no ad account id, is refused. `audience_type` is `website`, `fb_page_engagers`, `ig_engagers`, `lead_form_openers_no_submit` or `lead_form_submitters`. `retention_days` defaults to 30: website allows 1–180, Page and Instagram engagers 1–365, lead forms 1–90. `website` uses a pixel on the ad account (`pixel_id` when more than one) and optional `url_contains` (left off means every PageView). `fb_page_engagers` uses `clients.meta_page_id` or `page_id`. `ig_engagers` uses an Instagram Business account from `act_<id>/instagram_accounts` (`ig_account_id` when more than one). A Page-backed Instagram account cannot be used for an Instagram engagement audience; the error names the client and the ad account. Lead-form types need `lead_form_id` or `lead_form_ids`, and the client’s Facebook Page (`clients.meta_page_id` or `page_id`) as `owner_id` on every lead event source. `lead_form_openers_no_submit` is one inclusion with event `lead_generation_dropoff`. `lead_form_submitters` is one inclusion with event `lead_generation_submitted`. The post to Meta is `{ name, prefill: true, rule }`. `subtype` is not sent: Graph v21 infers it, and sending it fails the create. The dry-run `payload` is that same body. The answer still includes `audience_type`. A name that already exists (trimmed, case-insensitive) returns `{ ok: true, already_exists: true, id, name }` and is not created again. `dry_run: true` checks the inputs, resolves the source, checks the name, and returns `payload` and `rule` without calling Meta to create and without writing `bot_actions`. A real run needs the key allowed to act, `you_may.create_custom_audience` (`act_limits.audiences`, and full access turns it on), `why` (up to 500 characters), and a change left today. It posts the audience and writes one `bot_actions` row (`kind` `audience`). `{"action":"guide","topic":"meta_full_reins"}` lists every type. |
| `account` with `client_id` | Their Meta account as it stands, read off Meta at that moment: every campaign, ad set and ad, on or paused, with its daily budget. `delivering` is false for an ad set when none of its ads is delivering, and for a campaign when none of its ad sets is. `not_delivering_because` says why (`all ads paused`, `paused`, `no ad sets delivering`, and the same kind of short reason). Meta's `effective_status` is used when it says the object itself is off. `landing_pages` on the client is the pages their ads can open. |
| `ready` with `client_id` | What is waiting on the drop boards (dropped, not published, not cleared) with the words the CRM wrote for it, and the ad sets it can go into. Each waiting item also has `copy_error` (the last copy-write error, cut to about 200 characters, or null) and `copy_blocked` (true when that error is a billing, credit or quota failure). When `copy_blocked` is true, `hint` says copy cannot be written automatically and to pass `primary_texts`, `headlines` and `descriptions` on publish. Each waiting static also has `image_urls`: shape (`4:5`, `9:16` or `1:1`), size key, and the public picture URL. |
| `write_copy` with `client_id`, `creative` | The CRM's copy system writes three primary texts, headlines and descriptions for that creative. Changes nothing. 20 a day. |
| `act` with `client_id`, `changes` | **Hands on only.** Up to 10 changes: `do` (`pause`, `turn_on`, `set_budget`), `level`, `id`, `daily_budget`, `why`. |
| `google_account` with `client_id` | Their Google Ads campaigns as they stand, read off Google at that moment: on or paused, daily budget, ad groups. |
| `google_act` with `client_id`, `changes` | **Only a key ticked for Google Ads.** Up to 20 changes: `do` (`pause`, `turn_on`, `set_budget`, `add_negative`), `level`, `id`, `daily_budget`, `keyword`, `why`. `dry_run: true` has Google check them and change nothing. |
| `trial_adset` with `client_id`, `adset_id`, `ad_ids`, `daily_budget` | **Only a key ticked for trial ad sets.** Starts one ad set: a copy of `adset_id` in its own campaign, holding copies of up to 6 ads from that campaign, at `daily_budget` dollars a day. Made paused; `turn_on: true` switches it on. `dry_run: true` has the CRM check it and makes nothing. |
| `drop_static` with `client_id`, `name`, `about`, `images` | **Any open key.** Hands in a static the Bot made: one to three pictures, one per shape (a web address or `{ "data": "<base64>" }`). It lands on the Content page's static board marked as made by that Bot, and **waits for a person**. The same key can approve and publish it only when that client has full Meta reins and the key has `you_may.run_meta_ads`. How many a day is this key's own `max_per_day` (40 when none is set). Six waiting statics per client. Published, cleared, and approved ones do not count. Handing one in does not count as one of the day's changes. |
| `withdraw_static` with `static_id`, `why` | **Any open key.** Takes a static this key dropped off the Content page board. `static_id` is `static:<stamp>` from `drop_static`, the stamp, or the saved ad id. `why` is optional, 500 characters at most. `client_id` is optional, and required only when that stamp is on more than one client. Allowed only while the static has not been published and has not been approved. Sets `drop_dismissed_at` (the same mark as Clear) and writes one `bot_actions` row (`kind` `withdraw_static`, `platform` `crm`). Does not count as one of the day's changes. Nothing is sent to Meta. |
| `prepare_video_drop`, then `confirm_video_drop` | **Drop videos.** A finished MP4 onto the Content page, the same queue row a person creates. The file is not sent in the call. `{"action":"guide","topic":"videos"}`. Needs `you_may.drop_videos`. |
| `landing_pages` with `client_id` | **Any open key.** That client's landing pages, read live: name, url, purpose, and `primary` on the one publish uses. | 
| `create_campaign` with `client_id`, `name`, `objective`, `budget_mode`, `why` | **Needs full Meta reins and `you_may.run_meta_ads`.** One paused website campaign. `objective` is `leads` or `sales`. `budget_mode` `cbo` sets `daily_budget` (dollars) on the campaign and takes that amount from `fund_from` `{ "level": "campaign" or "ad_set", "id" }` first. That source has to have a daily budget, and it keeps at least $5. The campaign is created with `bid_strategy` `LOWEST_COST_WITHOUT_CAP`. If the create fails, the source is put back. If the next `create_ad_set` fails, `return_funding` puts that logged lowering back and deletes the empty paused campaign. `abo` sets no campaign budget: leave `daily_budget` and `fund_from` off. `pixel_id` is the pixel stored on the client, and required when none is stored. Always paused. Both the budget change and the create are written down. `new_daily_budget` (dollars, $1 to $50) instead of `fund_from` makes one paused lead campaign (`objective` `leads`, `budget_mode` `cbo`) on its own budget. `why` or `reason` is required. $50 of new daily budget per client per Eastern calendar day. The 20 percent raise cap does not apply. Pause it from the Team page to undo. A name already in the account is refused. `dry_run: true` (or the string `"true"`) returns the payload, writes nothing to Meta or the CRM, and does not count. `{"action":"guide","topic":"meta_full_reins"}` has the fields and an example. |
| `create_ad_set` with `client_id`, `campaign_id`, `name`, `lead_form_id`, `copy_targeting_from_ad_set_id`, `why` | **Needs full Meta reins and `you_may.run_meta_ads`.** One paused lead ad set. When the ad set holds the budget, `fund_from_ad_set_id` is required and `daily_budget` (dollars) is taken from that ad set first. The source keeps at least $1. If the new ad set is not created, the source budget is put back. When the campaign holds the budget, leave both off. Optional `location` replaces only the places: `{ "include": [{ "city": "Meridian, MS", "radius_miles": 20 }, { "zip": "39301" }], "exclude": [{ "city": "Jackson, MS" }] }`. A city radius is 10 to 50 miles, or 0 or left off for the city itself. A ZIP has no radius. Age, gender and interests still come from `copy_targeting_from_ad_set_id` when a source is named. With no source, or with `from_scratch: true`, the ad set is built from scratch: `geo` (a radius with lat/lng or a city, a ZIP list, a city list, or the intake service area), `age_min`/`age_max` (default 25–65), `optimization` `lead_form` or `website`, `daily_budget` in dollars when the campaign does not hold the budget, optional `location_types` and `advantage_audience`, optional `start_time`, required `why`, and `dry_run`. A city may be `"Austin, TX"`, `"Burnaby, BC"`, `{ "key": "<meta city key>", "radius_miles": 15 }`, or `{ "name": "Burnaby", "region": "BC", "country": "CA", "radius_miles": 15 }`. Canadian province names and codes are accepted. The client’s country is used when it is known, otherwise US. US city and ZIP behavior is unchanged. Postal codes may be a 5-digit US ZIP, a Canadian FSA such as `V5H` (Meta key `CA:V5H`), or a full Canadian postal code when Meta can resolve it. An ambiguous city is refused and the candidates are listed so the caller can pass `key`. The dry run returns each resolved city `key` and `name`. Optional `excluded_geo` is a list of those same city shapes (radius optional), radius pins `{ "lat", "lng", "radius_miles" }`, and/or ZIPs or FSAs, and is written to `targeting.excluded_geo_locations`. An exclusion that fully contains the included cities or ZIPs is refused. Housing, employment, and credit special ad categories still refuse ZIP targeting and location exclusions. A website pixel has to be on this client’s account: the same pixels `meta_ad_account` lists for that account, including a pixel a Business shared onto it. Ids are compared as text. A pixel that list does not include is refused. Always paused. Copy mode is unchanged when a source is named. For a lead form that ad set can be any ad set in this client’s account, including another campaign. `form_id` is the same as `lead_form_id`. On an abo lead ad set, `new_daily_budget` (dollars, $1 to $50, the same Eastern-day cap, `why` or `reason` required) replaces `fund_from_ad_set_id`. A campaign that holds the budget leaves it off. A name already in the account is refused. Pause it from the Team page to undo. For a website ad set it can be any ad set in this client’s account, including one in another campaign, so a campaign that was just created empty can copy a live audience. `copy_targeting` is that same ad set, by id or by its unique name. Bid fields (`bid_strategy`, `bid_amount`, `bid_constraints`, `bid_adjustments`) are not copied. An ad set that holds its own budget is `LOWEST_COST_WITHOUT_CAP` with no bid amount. An ad set in a campaign that holds the budget sends no bid field. `destination: "website"` makes a landing-page ad set. A `lead_form_id` with no destination stays an instant form, including on a sales campaign. `link` is an https page, and an ad set budget uses `fund_from` and keeps $5 on the source. An ambiguous place is refused and the answer lists the candidates. `location_types` is optional: `"home"`, `"recent"`, or both. With `location` and no `location_types`, the door sends `["home"]`. Left off with no `location`, the copied ad set’s `location_types` stay, including `frequently_in` if Meta stored it. `advantage_audience` is optional: `true` or `false` (the numbers `0` and `1` still work), on its own or inside `targeting_automation`. `false` sets `targeting_automation` to `{ "advantage_audience": 0 }`, which turns Advantage+ audience off and keeps `age_min` above 25 as a hard control. `true` sets `{ "advantage_audience": 1 }`. Left off, the copied value stays. When that copy leaves Advantage+ audience on and `age_min` is above 25, `age_min` is lowered to 25 and the answer includes `age_min_clamped`: `{ "from": <previous>, "to": 25 }`. Passing `advantage_audience: false` does not lower it. `travel_in` is refused. `frequently_in` is not a value you send. `{"action":"guide","topic":"meta_full_reins"}` has the fields. |
| `update_ad_set_targeting` with `client_id`, `ad_set_id`, `why` | **Needs full Meta reins and `you_may.run_meta_ads`.** Changes `location`, `location_types`, `advantage_audience` (`true` or `false`, or `0` or `1`), `placements`, `custom_audiences`, or `excluded_custom_audiences` on one ad set in this client’s account. `false` turns Advantage+ audience off and keeps `age_min` above 25. When it stays on and `age_min` is above 25, `age_min` is lowered to 25. At least one. `location` is the same shape as on `create_ad_set` and replaces `geo_locations` (cities, regions, ZIPs and countries). Age, gender and interests stay. Custom audience lists stay unless that field is sent. `[]` clears that list. Each entry is an audience id (`"12345"`) or `{ "id": "12345" }`, and it has to already be on this ad account. The same id in both lists is refused. With `location` and no `location_types`, the door sends `["home"]`. Cities are written without `countries`, because Meta rejects the two together. Optional `exclude` replaces the excluded places; leaving it off clears them. The before targeting is stored on `bot_actions`. The Team page puts it back. `{"action":"update_ad_set_targeting","client_id":"<uuid>","ad_set_id":"<id from account>","location":{"include":[{"city":"Austin, TX","radius_miles":25},{"city":"Bertram, TX","radius_miles":25}]},"targeting_automation":{"advantage_audience":0},"why":"Austin and Bertram, people who live there."}` |
| `ad_set_targeting` with `client_id`, `ad_set_id` | **Any open key.** That ad set’s `geo_locations` and `excluded_geo_locations` (names, radius, distance unit, `location_types`) plus an age and gender summary, `targeting_automation.advantage_audience`, `publisher_platforms`, `facebook_positions`, `instagram_positions`, `messenger_positions`, `audience_network_positions`, `whatsapp_positions`, `flexible_spec`, `custom_audiences` and `excluded_custom_audiences` (each `[{ id, name }]`). The ad set has to be in this client’s ad account. Read only. It does not need full Meta reins, it writes nothing, and it does not count toward the day’s limit. A paused client can still be read. |
| `ad_lead_forms` with `client_id`, and optionally `ad_set_id` or `ad_ids` | **Any open key.** Which lead form and destination each ad uses: `lead_form_id`, `destination` (`instant_form`, `website`, `other` or `unknown`), `link`, `cta_type`, and `lead_form_name` when Meta names the form. Leave both filters off to list up to 100 ads in the account. `ad_ids` is 50 at most. Read only. It does not need full Meta reins, it writes nothing, and it does not count toward the day’s limit. A paused client can still be read. This is which form an ad uses, not a list of people. A lead’s ZIP, city and state are not stored in this CRM (Meta’s form answers are read live by `meta-ad-leads` and not saved, and Local Services leads keep no contact or city). `{"action":"guide","topic":"meta_full_reins"}` has an example. |
| `set_meta_status` with `client_id`, `object_type`, `object_id`, `status`, `why` | **Needs full Meta reins and `you_may.run_meta_ads`.** `object_type` is `ad` or `ad_set`. `status` is `ACTIVE` or `PAUSED`. The before and after are written down. Campaigns and budgets are refused. |
| `ad_copy` with `client_id`, and optionally `ad_id` | **Any open key. Read only.** The words on one ad, or on up to 100 ads in the account when `ad_id` is left off. Each ad has `primary_texts`, `headlines`, `descriptions`, `creative_id`, `call_to_action_types` and `status`. The ad has to be in this client’s ad account. Nothing is written, and it does not count toward the day’s limit. A paused client can still be read. `{"action":"guide","topic":"meta_full_reins"}` lists it. |
| `update_ad_description` with `client_id`, `ad_id` or `ad_ids`, `description`, `why`, and optionally `dry_run` | **Needs full Meta reins and `you_may.run_meta_ads`.** Changes only the description on an existing ad. The ad id stays. Meta does not let a creative’s words be edited, so the CRM reads the creative, creates a new one with the description replaced, and points the same ad at that creative. Images, per-placement rules, videos, primary texts, headlines, the lead form, the button, the link, the Page, Instagram, enhancement settings other than the retired standard-enhancements flag, the ad name and the ad’s on or off status are copied and not sent as changes. One requested description replaces every description option. Labels that placement rules already use stay on that one description, so the rules still find it. A placement ad with no description yet gets one labelled description and each rule points at it. If every current description is already that text, nothing is written and it does not count. `ad_id` is one ad. `ad_ids` is a list, 10 at most. A list on `ad_id` is the same thing. An ad that is not in this client’s ad account is refused and nothing is written. A paused client is refused. `why` is required, 500 characters or fewer. `dry_run: true` returns the plan, writes nothing, does not count, and does not write `bot_actions`. A real change counts once per ad that actually changes, toward the day’s limit. Each one is a `bot_actions` row (`kind` `update_ad_description`, `level` `ad`) with the old and new creative id and the descriptions. The Team page puts it back by pointing the ad at the previous creative. `{"action":"guide","topic":"meta_full_reins"}` lists the call. |
| `update_ad_copy` with `client_id`, `ad_id` or `ad_ids`, `why`, and optionally `primary_texts`, `headlines`, `descriptions`, `dry_run` | **Needs full Meta reins and `you_may.run_meta_ads`.** Replaces the named word lists on an existing ad. At least one of `primary_texts`, `headlines` and `descriptions` is required, each 1 to 3 items. A list left off stays as it is. The ad id stays. Meta does not let a creative’s words be edited, so the CRM reads the creative, creates a new one with those lists replaced, and points the same ad at that creative. Images, the button, the lead form or link, the Page, Instagram, the ad name and the ad’s on or off status are copied. An ad whose creative uses `asset_feed_spec` takes 1 to 3 of each list. An ad with one primary text, one headline and one description in `object_story_spec` (`link_data` or `video_data`) takes one of each; more than one item is refused. Primary texts are 1024 characters or fewer. Headlines and descriptions are 255 characters or fewer. `ad_id` is one ad. `ad_ids` is a list, 10 at most. An ad that is not in this client’s ad account is refused. A paused client is refused. `why` is required, 500 characters or fewer. `dry_run: true` (or the string `"true"`) returns the before and after words, writes nothing, does not count, and does not write `bot_actions`. A real change counts once per ad that actually changes. Each one is a `bot_actions` row (`kind` `update_ad_copy`, `level` `ad`) with the old creative id so the Team page can point the ad back at it. `{"action":"guide","topic":"meta_full_reins"}` lists the call. |
| `update_ad_cta` with `client_id`, `ad_id` or `ad_ids`, `cta_type`, `why`, and optionally `dry_run` | **Needs full Meta reins and `you_may.run_meta_ads`.** Changes only the button on an existing ad. The ad id stays. The CRM rebuilds the creative with the new `cta_type` and points the same ad at it. A lead-form ad accepts a lead-form button (`GET_QUOTE`, `SIGN_UP`, `LEARN_MORE`, `APPLY_NOW`, `CONTACT_US`, `SUBSCRIBE`, `BOOK_NOW` and the other lead types publish already uses). A website ad accepts a website button from that same publish list (`LEARN_MORE`, `SHOP_NOW`, `SIGN_UP`, `GET_QUOTE` and the rest). A type the destination cannot use is refused. `ad_id` is one ad. `ad_ids` is a list, 10 at most. Same gates, `why`, daily limit and undo as `update_ad_description`. `dry_run: true` (or the string `"true"`) returns the before and after button and writes nothing. |
| `swap_ad_lead_form` with `client_id`, `ad_id` or `ad_ids`, `lead_form_id`, `why`, and optionally `dry_run` | **Needs full Meta reins and `you_may.run_meta_ads`.** Changes only the lead form on an existing ad. The ad id stays. Meta does not let a creative be edited, so the CRM reads the creative, creates a new one with only `lead_gen_form_id` replaced (on the button, and in `asset_feed_spec` when the creative uses one), and points the same ad at that creative. Images, videos, primary texts, headlines, the button type, the link, the Page, Instagram, the ad name and the ad’s on or off status are copied. The new form has to exist, belong to the same Facebook Page the creative uses, and be ACTIVE; otherwise the call is refused and nothing is written. An ad whose button is not a lead form is refused. `ad_id` is one ad. `ad_ids` is a list, 10 at most. An ad that is not in this client’s ad account is refused. A paused client is refused. `why` is required, 500 characters or fewer. `dry_run: true` returns the before and after form id and the creative fields it would keep, writes nothing, does not count, and does not write `bot_actions`. A real change counts once per ad that actually changes. Each one is a `bot_actions` row (`kind` `swap_ad_lead_form`, `level` `ad`) with the old creative id so the Team page can point the ad back at it. Meta may review the ad again. Likes and comments stay on the old post. `{"action":"guide","topic":"meta_full_reins"}` lists the call. |
| `duplicate_ad` with `client_id`, `ad_id`, `why`, and optionally `target_ad_set_id`, `lead_form_id`, `link`, `cta_type`, `phone`, `pixel_id`, `status`, `name`, `pause_original`, `dry_run` | **Needs full Meta reins and `you_may.run_meta_ads`.** Makes one new ad from a creative rebuilt from a published ad, so a live video or image ad can be copied without the drop board. The copy goes into the source ad set unless `target_ad_set_id` names another ad set in the same client ad account, in any campaign. `status` is `PAUSED` (the default) or `ACTIVE`. `lead_form_id`, when given on an ad that already uses a lead form, is put on the rebuilt creative after the same Page and ACTIVE checks as `swap_ad_lead_form`. When `lead_form_id` is given and the source button is not a lead form, the creative is rebuilt as a lead ad: the same video or image, every primary text, headline and description stay, the button stays when Meta allows that type on a lead form, otherwise it becomes `GET_QUOTE`, `lead_gen_form_id` is set, and the website destination is dropped. `cta_type` on a lead copy is accepted and has to be a lead-form button. Meta still wants an external https link on a lead creative, so the source link is kept as that placeholder when it is one, the same way publish keeps a landing page. When `link` (https) is given on a lead-form ad, the creative is rebuilt as a website ad: `call_to_action.value.link` and the creative link are set, `lead_gen_form_id` is removed, and the source button stays when it is a website button. If the source button is missing or not a website type, the copy uses `LEARN_MORE`. `cta_type` on a website copy has to be a website button. When that button is `CALL_NOW`, Meta needs `call_to_action.value.link` as `tel:+E164`, not the https page. Pass `phone` (10 digits such as `555-555-0123` or `(555) 555-0123`, or E.164 like `+15555550123`). If it is left off, the CRM uses `onboarding_intake.phone_for_ads`, then `contact_phone`, then `ghl_setup.main_phone`. The https link stays on the creative. A missing or invalid phone fails the dry run, which also shows the masked phone and the `call_to_action` it would send. Pixel tracking stays on the ad set. An optional `pixel_id` has to be on the same pixel list as `meta_ad_account`. The target ad set is refused when it is not in this client’s account, when it is archived or deleted, when a lead-form ad is aimed at an ad set that is not lead generation / `ON_AD`, or when a website ad is aimed at an ad set that is not a website destination (`WEBSITE`, `OFFSITE_CONVERSIONS`, `LINK_CLICKS` and the like). Same destination and same ad set behave as before. `pause_original: true` pauses the original after the new ad is made. One call makes one ad, inside the four-ads publish limit. `why` is required. `dry_run: true` returns the plan, including the destination, button, link or form, media ids, texts and the target ad set, and writes nothing. A real create is a `bot_actions` row (`kind` `duplicate_ad`) whose undo pauses the new ad. Pausing the original is a second row (`kind` `set_meta_status`). The create counts toward the day’s limit, and so does the pause. Meta may review the new ad. Likes and comments stay on the original post. Creative fields Meta returns on read and refuses on create are stripped, including a second thumbnail field. |
| `ad_media` with `client_id` and `ad_id` | **Any open key. Read only.** The pictures and video on one published ad: image hashes and urls, and for video `video_id`, `title`, `length`, a playable `source` URL, a thumbnail, and captions when Meta lists them (locale, file URL). Access tokens are stripped from those URLs. The ad has to be in this client’s ad account. Nothing is written, and it does not count toward the day’s limit. A paused client can still be read. |
| `set_bid_strategy` with `client_id`, `level`, `id`, `bid_strategy`, `why` | **Needs full Meta reins and `you_may.run_meta_ads`.** `level` is `campaign` or `ad_set`. `bid_strategy` is `LOWEST_COST_WITHOUT_CAP` only. No bid amount is sent, so a bid cap or a cost cap on that object is cleared. The id has to be in this client’s ad account. On a campaign that holds the budget, `level` is `campaign`. The strategy from before is written down, and the Team page can put it back when that row still has the amount. |
| `return_funding` with `client_id`, `campaign_id` or `ad_set_id`, `why` | **Needs full Meta reins and `you_may.run_meta_ads`.** Puts a logged `fund_from` lowering back and deletes the empty paused campaign or ad set this door created. Refused when this door did not create it, when it is not still paused, when a child is on, or when it has any ad. The 20 percent raise limit does not apply, because this only restores a logged lowering, and the result cannot go above the budget from before that lowering. If `create_ad_set` fails after `create_campaign`, this is how that budget goes back. Both steps are written down. |
| `publish` with `client_id`, `adset_id`, `ads` | **Hands on only.** Publishes up to 4 waiting creatives into an ad set that exists. Each ad opens the client's landing page (the one `landing_pages` marks primary). Pass `link` (https) on an ad to send that one somewhere else. No landing page and no link is refused. The website on the Meta card is never used. A website ad with `cta` `CALL_NOW` needs a phone: pass `phone` on that ad, or the CRM uses the intake phone for ads, then the contact phone, then the GoHighLevel main phone. The button is sent as `tel:+E164`. The https page stays on the creative. A missing or invalid phone fails the dry run. Other buttons are unchanged. `turn_on: true` switches them on; `status: "ACTIVE"` does the same and `status: "PAUSED"` leaves them paused. `dry_run: true` has Meta check it and saves nothing, and the answer names the link. `approve: true` approves a static this same key dropped, then publishes it, only with full Meta reins and `you_may.run_meta_ads`. When the static has a 9:16 and no Instagram account is linked (including no Page-backed Instagram account), the publish is a plain single-image creative of the 4:5 only, aimed at Facebook placements, with no placement customization rules. The 9:16 is left off. The answer's `note` says it ran Facebook-only, and a dry run reports that single-4:5 plan. Clients with Instagram, including a Page-backed Instagram account, still publish both sizes. If `ready` shows `copy_blocked: true`, the copy system cannot write the words: pass `primary_texts`, `headlines` and `descriptions` on that ad. `{"action":"guide","topic":"publish"}` has the fields. `{"action":"guide","topic":"meta_full_reins"}` has the approve, ad set, and status calls. |
| `static_preview` with `client_id`, `static_id` | **Any open key.** Read only. `static_id` is a saved ad id, a stamp, or `static:<stamp>`, the same forms `ready` and `save_static_copy` accept. Returns each image's shape (`4:5`, `9:16` or `1:1`), `width` and `height` when the file can be read, and a URL. A private bucket gets a signed URL for about an hour. A public bucket gets the existing public URL. Also returns the saved copy, when there is one, and `state`: `waiting`, `approved` or `published`. A paused client is refused. Needs a valid bot key. Does not count toward the daily change limit and is not written to `bot_actions`. |
| `lead_forms` with `client_id` | **Any open key.** The instant forms on that client's Facebook Page: id, name, status, locale, questions, privacy policy link, intro, thank-you page, created time. Read only. |
| `form_leads` with `client_id`, `form_id`, and optionally `since`, `until`, `limit`, `channel`, `include_website` | **Any open key, the same gate as `lead_forms`.** Who submitted that one instant form. The form has to be on this client's Facebook Page or in their ad account; otherwise the call is refused and no one is returned. Each lead has `created_time`, `field_data` (question name to its values), `ad_id`, `ad_name`, `adset_id`, `adset_name`, `campaign_id` and `is_organic`. Meta rows also have `source: "meta"` and `channel: "meta_form"`. `since` and `until` filter Meta on `time_created`. `limit` defaults to 100 and is 500 at most. `lead_access` says whether the token has `leads_retrieval` and what Lead Access Manager returned; if that cannot be read it is `{ checked: false, note }`. If Meta refuses, the error is Meta's own message plus a hint to grant `leads_retrieval` and Lead Access on the Page. Read only. Nothing is stored. The answers are personal and are never written to `bot_actions` or the logs. `{"action":"guide","topic":"lead_form"}` has the fields. When the client has a saved HighLevel location token (`ghl_location_tokens`, read only by the service role inside `lead-forms`), the same date range is also read from HighLevel form submissions and merged in. The location is the same one the nightly call sync uses: the build job, then the Bot-door link, then the token row. The agency token is tried first, then the location token, matching that sync. A Facebook submission is matched by Meta lead id. If Meta already returned it, Meta's row stays and `also_in_ghl` is true. If Meta left it out, the HighLevel row is added with `source: "ghl"` and `channel: "meta_form"`. Website submissions (no Facebook ids) are added with `channel: "website"` and `source: "ghl"`, including the form name. `form_id` filters Meta forms only. Website leads are included by default; `channel: "meta_form"` or `include_website: false` leaves them out, and `channel: "website"` returns only those. `counts` has `meta_form_meta`, `meta_form_ghl_only` and `website`. A client with no token gets the Meta rows unchanged and `ghl_merge: { enabled: false, reason: "no_location_token" }`. If HighLevel fails, the Meta rows are still returned with a `ghl_merge` error note. The token is never returned or logged. Weekly and 7-day lead counts are unchanged. |
| `intake` with `client_id` | **Any open key.** What that client answered on the onboarding form (`onboarding_intake`), including the checkup, plus `call_sheet` (gate columns and answers keyed by master question number), `contacts` and `offers`. Read only. Older answer keys are still returned when the client filled them. A short signup may also leave `signup_call_time` and `signup_notes` inside `checkup`; those are not checkup answers. Their revenue figures and the team's call notes are held back. The EIN is the last 4 digits. A 2FA contact is a name and a role. A paused client is still readable. `{"action":"guide","topic":"intake"}` has the shape. |
| `launch_gate` with `client_id` | **Any open key.** `ready_for_ads`, `missing` from the CRM's `client_launch_gate_missing` (not recomputed), and `access` rows: platform, status, overdue, owner. No account id and no note. Read only. |
| `onboarding_board` | **Any open key.** Who is still being onboarded: stage, percent, what is blocking, owner, days in stage, overdue. `client_id` returns one client. A client stays on the list until they are ready for ads and already live. `include_launched: true` includes those fully live clients. Read only. No form link, signup link, phone or EIN. Client updates stay off until a person turns them on, and this action does not send a message either way. `roadmap` and `intake` may also carry `onboarding_stage` for that client. `{"action":"guide","topic":"onboarding"}` has the shape. |
| `propose_intake` with `client_id`, `answers` | **Needs `you_may.propose_intake`.** Full access turns that on. Files up to 20 drafts on `intake_proposals`. Each saved draft counts as one of the day's changes and is written to `bot_actions`. Never writes the call sheet. A person Accepts or Rejects on the client page. The EIN, question 112 and the checkup are refused. A password, PIN or code is refused and is not repeated. The answer does not echo the values. |
| `ghl_setup` with `client_id` | **Any open key.** The GoHighLevel setup form in this CRM (`ghl_setup`), including the A2P answers. Read only. `submitted` is true only when that row is on file and a stamp is set. A submit time on the onboarding link with no saved answers stays `submitted: false`, and the note names that time. A paused client is still readable. The EIN is the last 4 digits (`ein_last4`). The full EIN is included only when the call passes `a2p_prep: true` and `you_may.read_full_ein` is true. That read is written to `bot_actions` without the number, and there is nothing to put back. Fields the form does not store come back null. `{"action":"guide","topic":"ghl_setup"}` lists them. |
| `ghl_queue` | **Any open key.** The GoHighLevel build jobs. `status` is `open` (the usual: queued, in progress, blocked), `all`, `queued`, `in_progress`, `built` or `blocked`. `ready` and `missing` are labels. No answer, token, EIN or login. |
| `ghl_job` with `client_id` | **Any open key.** One job plus the `ghl_setup` fields and the snapshot custom values. The EIN is the last 4 digits unless `a2p_prep: true` and `you_may.read_full_ein`. A full read is written down and does not count as a change. `owner_name` and `business_hours` come back null. |
| `ghl_location` with `client_id` | **Any open key.** The HighLevel location the nightly call sync would use, `from` (`build_job`, `link` or `token`), `token_saved` true or false, and this client's ghl `call_sync_state` (`calls_source`, `last_synced_at`, `last_error`). The token itself is never returned. Does not count as a change. Works when the client has no build job. |
| `update_ghl_job` with `client_id`, `do` | **Needs `you_may.update_ghl_job`.** Full access turns that on. `do` is `claim`, `built`, `blocked` or `location`. `blocked` needs a `reason`. `location` needs `location_id`. Written to `bot_actions`, put back from the Team page, and it counts toward the day's changes. Claiming moves the onboarding stage to Building. Marking built moves it to GHL ready for the call. Nothing is sent to the client. `{"action":"guide","topic":"ghl"}` has the fields. |
| `link_ghl_location` with `client_id`, `location_id`, `why` | **Needs `you_may.update_ghl_job`.** Full access turns that on. Saves a location id on `ghl_location_links` so the nightly call sync can find a client that has no build job. `why` is required, up to 500 characters. `dry_run: true` writes nothing. `do: "unlink"` or `location_id: null` clears the link. Refuses a bad format, an archived client, a location already held by another client, and a build job whose location is different (`update_ghl_job` `do: "location"`). The same link again returns `already: true` and writes nothing. Written to `bot_actions`, put back from the Team page, and it counts toward the day's changes. Nothing is sent to the client or to HighLevel. Run `supabase/ghl-location-links.sql` first. |
| `make_lead_form` with `client_id`, `why` | **A new instant form.** A full spec, or `copy_from` another client's form with `edits`. `dry_run: true` checks it and creates nothing, even when the tick is off. A real create needs the **Make lead forms** tick. It cannot change or archive a form that is already there. A paused client is refused. |
| `drive_files` with `client_id` | **Any open key.** One folder of the client's linked Google Drive: files and subfolders, with name, type, size, dates, file id and a Drive link. `folder_id` opens a subfolder, `page_token` turns the page, `type` is `video` or `image` (folders stay listed). Read only. A paused client is refused. |
| `drive_file` with `client_id`, `file_id` | **Any open key.** A short-lived download link for one file from `drive_files`, and only if that file sits inside this client's folder. The link is not a Google login. A paused client is refused. |
| `brand` with `client_id` | **Any open key.** The logo the Ad Studio remembers, and the two brand colours from the onboarding form. Read only. A paused client is refused. |
| `upload_media` with `client_id`, `files` | **Upload to the Meta library.** One to six files, each with a `label` (or `name`). A picture is PNG or JPEG, up to 8 MB, each side at least 600 px, as `data` (base64) or an https `url` (a `drive_file` link is fine). A video is an https `url` only, up to 400 MB when the address says how big it is. `dry_run: true` checks and uploads nothing, even when the tick is off. A real upload needs **Upload to the Meta library**. It makes no ad, ad set or campaign. A paused client is refused. |
| `media_uploads` with `client_id` | **Any open key.** The last 50 files sent to that client's Meta library: label, type, Meta image hash or video id, status, who, when. Read only. A paused client is refused. |

### Special ad categories

`create_campaign` accepts `special_ad_categories`. The allowed values are `FINANCIAL_PRODUCTS_SERVICES`, `CREDIT`, `EMPLOYMENT`, `HOUSING`, `ISSUES_ELECTIONS_POLITICS`, `ONLINE_GAMBLING_AND_GAMING`, and `NONE`. Leave the field off and the campaign is created with `special_ad_categories: []`, the same as before. A real category with no `special_ad_category_country` uses `["US"]`. `NONE` does not take a country. The campaign is still created paused, and the category is written on the action log.

Housing, employment, credit, and financial products campaigns can take an ad set place that is a city with a radius of 15 to 50 miles, such as New Britain, CT at 15 miles, with no ZIP codes and no location exclusions. A shorter radius, a ZIP, or an exclusion is refused. Age and gender from the copied ad set are not copied onto that campaign: age is 18 to 65 and gender is everyone. Other campaigns still use a city radius of 10 to 50 miles. `{"action":"guide","topic":"meta_full_reins"}` lists the fields.

### Location types, Advantage audience, and the spend split

`update_ad_set_targeting` (full Meta reins, `you_may.run_meta_ads`, `why` required). `location` uses the same include and exclude as `create_ad_set` and replaces the places. With `location` and no `location_types`, the door sends `["home"]`. Cities are written without `countries`. Age, gender and interests stay. Custom audiences stay unless `custom_audiences` or `excluded_custom_audiences` is sent. `[]` clears that list. The before targeting is logged so it can be put back, including those audience lists.

```json
{"action":"update_ad_set_targeting","client_id":"<uuid>","ad_set_id":"<id from account>","location":{"include":[{"city":"Austin, TX","radius_miles":25},{"city":"Bertram, TX","radius_miles":25}]},"targeting_automation":{"advantage_audience":0},"why":"Austin and Bertram, people who live there."}
```

`location`, `location_types`, `advantage_audience`, `targeting_automation`, `placements`, `custom_audiences` and `excluded_custom_audiences` are each optional. At least one is required. Audience ids are `"12345"` or `{ "id": "12345" }`. They have to be on this ad account. The same id cannot be in both lists. Leave a list off to keep it. `[]` clears it. `location_types` is a non-empty subset of `"home"` and `"recent"` (sent home then recent). `advantage_audience` is `true` or `false` (or the number `0` or `1`). It can sit on its own or inside `targeting_automation`. If both are sent they have to be the same. `false` sets `{ "advantage_audience": 0 }` and keeps `age_min` above 25. `true` sets `{ "advantage_audience": 1 }`. When Advantage+ audience stays on and `age_min` is above 25, `age_min` is lowered to 25 and the answer includes `age_min_clamped`. A targeting field this call does not change, such as `age_min` sent by the caller, is refused rather than ignored. Placements use the same fields as a placement creative.

`create_ad_set`, lead form and website, accepts the same audience fields, including a top-level `advantage_audience` of `true` or `false` (or `0` or `1`), and `custom_audiences` / `excluded_custom_audiences`. With `location` and no `location_types`, the door sends `["home"]`. A copied ad set keeps its own `location_types`, `advantage_audience` and custom audiences when those fields are left off. If that copy leaves Advantage+ audience on and `age_min` is above 25, `age_min` is lowered to 25. `advantage_audience: false` does not lower it. Those writes still need full Meta reins and `you_may.run_meta_ads`.

```json
{"action":"create_ad_set","client_id":"<uuid>","campaign_id":"<id>","name":"Fort Myers","lead_form_id":"<form id>","copy_targeting_from_ad_set_id":"<id>","fund_from_ad_set_id":"<id>","daily_budget":20,"location":{"include":[{"city":"Fort Myers, FL","radius_miles":15}]},"location_types":["home"],"targeting_automation":{"advantage_audience":0},"why":"People who live in Fort Myers."}
```

`ad_set_targeting` is read only. Besides the places, age and gender it already returned, the answer includes `geo_locations.location_types`, `targeting_automation.advantage_audience` (`0`, `1`, or `null`), `publisher_platforms`, `facebook_positions`, `instagram_positions`, `messenger_positions`, `audience_network_positions`, `whatsapp_positions`, `flexible_spec`, `custom_audiences` and `excluded_custom_audiences`.

`clients` still returns `last_7_days.spend` and `the_7_days_before.spend` as Meta plus Google. Each window also has `meta_spend` and `google_spend`. The combined total is unchanged. Each window also has `meta_contacts`, Meta call taps, which are not added into leads. Each window also has `lsa_spend`, `lsa_leads` (charged) and `lsa_leads_all`. `leads` and `cost_per_lead` include the charged Local Services leads.

Anything else is refused. So is a call with no key, a wrong key or a key
that has been shut.

## Letting a Bot act on its own

"I want Grok to have full access to do anything possible in the CRM and ad
accounts." (2026-12-04)

On the Team page, under Keys, each open key has **Let it act on its own**.
It is off until an admin turns it on, and it asks first. With it on, that
key's `act` and `publish` calls are carried out there and then, without
waiting for a person. With it off they are refused and the Bot proposes.

The change is still made by the CRM. The door hands it to `meta-manage` and
`meta-publish`, the functions a person's click uses, so a Bot never signs
in to Meta and never holds its key.

What holds it:

- **Only that client's own account.** Each id is checked against the
  account as Meta shows it at that moment.
- **Pausing and lowering a budget are never limited.** They only spend less.
- **Raising a budget** is held to three numbers the admin sets on the key:
  the highest daily budget it may set or switch on (usual: $100), the most
  one change can raise it (usual: 20%), and the same budget once every 3
  days. The 20% and the 3 days are the CRM's own rule for a person
  (`src/lib/metaKnowledge.js`): more and Meta starts learning again.
  `return_funding` is the one exception: it only puts back a lowering this
  door already logged, and it cannot go above that earlier budget.
- **Turning on** an ad set or campaign whose budget is over the ceiling is
  refused.
- **So many changes a day** (usual: 40), which stops a Bot stuck in a loop. Any whole number up to 100,000; **No daily limit** under the box (2026-12-11, "can u allow bot to make unlimited changes") saves 100,000, which every action reads as its cap like any other number, so the count is lifted and nothing else is. The line under the key then reads "no daily limit on changes". Budgets, the raise and the once-every-3-days rule still hold, and one call still carries at most 10 changes. A refused save now says why beside the button that was clicked; it used to show at the top of the panel, off screen, and the click looked like it did nothing.
- **Publishing never adds a budget.** A Bot publishes only what the team
  already made and dropped, into an ad set that already exists. The video
  or picture, its name and the lead form come from the CRM's records. The
  link is the client's landing page, read at that moment, unless the ad
  passes `link` (an https address). The website on the Meta card is never
  used. It is created paused and turned on only when the Bot asks.
- **Everything is written down** in `bot_actions` with what it was before.
  "What they did on their own" on the Team page lists each change with a
  button that puts it back, and the channel is told in the CRM's words.

Still a person's job, so a Bot proposes it: building a new campaign,
anything over a limit, and, unless they are ticked for that key (next),
changes in Google Ads, new ad sets and new lead forms.

### Two extras, each its own tick

"Two more things we need opened up, with the same kind of limits and undo
log." (2026-12-04) When an admin turned a key's hands on, the screen said
Google Ads and new ad sets stayed with a person. So each is a separate tick
on the key, under its limits, off until an admin puts it on, and gone again
if the key's hands are turned off.

**Change Google Ads** (`google_account`, `google_act`). The CRM's own
function `google-manage` makes the change, so a Bot never signs in to
Google Ads:

- pause or turn on a campaign or an ad group;
- change a campaign's daily budget: down any time, up by the same rules as
  Meta (the ceiling, the percent, once every 3 days). A budget shared by
  several campaigns is left to a person;
- block a search term (a negative keyword). **Only a search term the CRM
  itself lists to block for that client**, on a campaign that term showed
  in, exact match unless it asks for phrase. A made-up negative, the word
  the business sells, would quietly switch a campaign off.

The changes a day are one count, Meta and Google together. Each is written
to `bot_actions` marked `google`, and the Team page puts it back through
`google-manage` (a block is taken off again).

**Start trial ad sets on Meta** (`trial_adset`). "Duplicating an existing
ad set (same audience, form and placements) with a new daily budget, and
choosing which existing ads go in it. We'd use this for trial ad sets when
one ad hogs the budget." This is the only way a Bot starts an ad set, and
it is a copy:

- Meta copies an ad set the client already runs, inside the campaign it is
  in, so the audience, the placements, what it optimises for and the form's
  Page are the source's. There is no field for a Bot to write any of them,
  and no way to make a campaign or an audience.
- The ads that go in are copies of ads the client already has in that
  campaign, by the creative they already carry. Six at most.
- **The budget is small**: never over the key's limit for a new ad set
  (usual: $30 a day), nor over its ceiling for any budget.
- **Where the campaign holds the budget**, as most of ours do, the copy
  gets no budget of its own and adds no spend. It takes a share of the
  campaign's: a daily cap so it never takes more, and the same figure held
  for it (Meta's minimum spend target) so the ad set with the history does
  not take it all. Half the campaign's budget at most, so the trial cannot
  starve the ad set it came from. If Meta will not hold the share, the cap
  still stands and the answer says so.
- **So many a week for one client** (usual: 2), counted over seven days
  across every Bot. One a person switched off again still counts.
- It counts as one of the key's changes for the day.
- It is made paused, with its ads on inside it, and switched on only when
  the Bot asks (`turn_on`, or `act` on the ad set later). The copy is
  paused until its budget is set and an ad is in it, so a step failing
  halfway leaves a paused ad set, which the answer names.
- It is written to `bot_actions` as `new_adset` with what it was copied
  from. On the Team page, one that is on has **Pause this ad set**.
  Nothing is ever deleted: Meta keeps the paused copy.

`meta-manage`'s `duplicate_adset` makes it
(`scripts/check-meta-adset-copy.mjs`).

To take it back: **Back to proposing only** on the key, or **Shut** it.

### Make lead forms

A person already builds instant forms in the CRM: the client page, Create
lead form. That screen is the easier way for somebody on the team. These
three calls are for a Bot, and they use the same `lead-forms` function that
screen uses, so a Bot never holds the Meta token.

- `lead_forms` lists the forms on the client's Page.
- `form_leads` reads who submitted one of those forms. Any open key, the same as `lead_forms`. The form has to be on that client's Page or ad account. The answers are personal, so they are returned to the key and nowhere else: not stored, and not written to the log. If Meta will not hand them over, the error is Meta's own message and names the access to grant (`leads_retrieval`, and Lead Access on the Page). When the client has a saved HighLevel location token, HighLevel form submissions in the same date range are merged in, including website forms, and a lead Meta left out is added once. The token stays inside `lead-forms` and is never returned.
- `intake` returns that client's onboarding answers, from `onboarding_intake`.
  Four things on that row are held back, because what a Bot is handed
  leaves the CRM: what the business takes in a month, where that stood when
  they started (the figure and its date), and the team's own call notes.
- `make_lead_form` creates a **new** form. Two ways: a full spec (`name`,
  `questions`, privacy policy URL and link text, `intro`, `thank_you`,
  `locale`, ...), or `copy_from: { client_id, form_id }` with `edits` applied
  on top. The original form is only read. A copy does not bring the cover
  photo, because that photo lives on the other Page.

`dry_run: true` validates and returns `would_send`, the exact fields that
would be posted, with no access token in them, and creates nothing. It works
while the tick is off. A real create needs **Make lead forms**, which is off
until an admin ticks it (Team, the key, Its limits, once hands are on). It
counts as one of the key's changes for the day. A paused client is refused.

Every real create is a row in `bot_actions` (`kind` `lead_form`). Meta's API
does not delete an instant form. **Put back** on the Team page archives the
form this row just created (`lead-forms` archive): it leaves the list and
cannot be used on a new ad, and its leads stay downloadable in Meta. The
button only sends the id written on that row. Nothing in the door can
archive or edit a form the Bot did not just create.

The questions should match what is being set up in the client's GoHighLevel,
one for one. `key` on a custom question is the name that mapping uses.

### Full access

"lets get full access to the crm. i dont wanna have to keep checking new
stuff. just give it full access." (2026-12-04)

On the Team page, under a key's limits, next to the other ticks, is
**Full access**. It is off until an admin turns it on, and it asks first.

With it on, every `you_may` permission is on for that key, including ones
added later, except `read_full_ein`. The door decides that in one place
(`handsPowers` in `handsActions.js`), from the list of switches, so a new
switch does not need its own full-access case. Today's switches are
changing Google Ads, starting trial ad sets, making lead forms, and
uploading to the Meta library. Seeing a client's full EIN is the one
switch Full access leaves off: it has to be ticked on that key.

It also means the key may act on its own (`you_can_act` is true). Those
switches only work with acting on. The guide for that key says
`full_access: true` and shows the effective `you_may` values. Those are
true, except `read_full_ein`, which stays false until that tick is stored.

What it does not do:

- The limits stay: the budget ceiling, how far one change may raise a
  budget, the once-every-3-days rule, changes a day, and the caps on trial
  ad sets and lead forms.
- A paused client is still refused.
- A static the Bot hands in still waits for a person before any Bot can
  publish it. Publishing rules are unchanged.
- Every change is still written down. The Team page can put a change back,
  except a file put in the Meta library: that row has no Put back, because
  deleting the file could break an ad that uses it later.
- The key is still checked the same way: the shape, the hash, and a shut
  key is still refused. Full access does not skip any of that.

**Back to proposing only** clears Full access along with the other ticks.
The tick is stored in the key's existing limits (`act_limits.full_access`),
saved by `bot_full_access_set` in `supabase/bot-full-access.sql`. Who turned
it on or off is kept the same way as the other ticks (`can_act_by`,
`can_act_at`).

## Linking a Drive folder

`link_drive_folder` saves a `https://drive.google.com` folder link onto the client. It needs `you_may.link_drive` (the Team page tick **Link a Drive folder**, or Full access). A bare id is refused. A folder already linked is left as it is unless `replace` is true. The same folder again only sets who can use the link. The change is written down and can be put back. Fields are on `{"action":"guide","topic":"drive"}`.

Reading stays `drive_files` and `drive_file`. A folder the CRM created is readable, because the same service account made it. Those calls do not write.

## A client's Drive folder, read only

The Video Editor bot needs the footage that already sits in the client's
Google Drive folder. The folder is linked on the client
(`clients.drive_folder_id`, and any extras in `extra_drive_folder_ids`).
The Studio already reads it through `drive-assets`, with the service
account in the `GOOGLE_SERVICE_ACCOUNT_JSON` secret, scoped to
`drive.readonly`. The door had no action for it, so `{"action":"drive"}`
was an unknown action and `clients` carried no folder.

Three calls, any open key, no extra tick (they only read, the way `ads`
does):

- `drive_files` lists **one folder**. Leave `folder_id` off and it opens
  the linked folder. Pass a folder's id to open that subfolder, after the
  CRM has checked the subfolder sits inside this client's folders. `type`
  `video` or `image` keeps those files; folders stay in the list so the
  next one can be opened. `page_token` is the `next_page_token` from the
  page before. A page is 100 files.
- `drive_file` checks the file sits inside this client's folder (a linked
  folder, or a folder inside one, up to 12 levels) and returns a download
  link that works for about two hours. The link is a grant on `drive-video`,
  the same stream Meta uses for a Drive video. It is not a Google login,
  and the Google token never leaves `drive-assets` and `drive-video`. A
  file in another client's folder is refused. A folder, a shortcut or a
  Google Doc is refused: there is nothing to download.
- `brand` returns the logo the Ad Studio remembers (`clients.logo_path`,
  either a `drive:<file id>` or a file in the `client-files` bucket) and
  the two colours on the onboarding form (`brand_color_primary` and
  `brand_color_secondary`). A colour that is a hex is also given as a hex.
  Words ("navy blue") are given as words. There is no separate logo
  library: other logos, if any, are files in the Drive folder.

A paused client is refused on all three. Nothing in these calls creates,
renames, moves, shares or deletes a file.

## A static a Bot made

From the Bot that publishes: "I don't see a way to put a static on the drop
board from my side. Is the Static Ads Designer able to upload there, or
does someone on the team do that?" The answer: yes, with one click from a
person before a Bot can launch it. (2026-12-04)

`drop_static` takes a name, a line on what the ad is for, and one to three
pictures. The CRM stores them the way it stores an editor's drop, so the
static shows on the Content page's board, in the client's saved ads and on
the publish page, and the CRM writes its three text options within a couple
of minutes like any other drop. Handing one in does not post to Slack. The
quarter-hour alert used to say "New static dropped in" for a Bot hand-in
and for a person's upload alike; that post is off. The static still counts
in the morning brief's To publish number. A video drop still posts.

What holds it:

- **It waits for a person.** Its files are marked with the Bot's name and
  carry no approval. The board shows "made by <Bot>" with **Approve for
  Bots**. Until somebody presses it, `ready` leaves the static out of what
  can be published and lists it under `waiting_for_a_person`, and `publish`
  and `write_copy` refuse it, hands on or off.
- **Nothing in the door can approve.** The approval is written from a
  signed-in browser, with who gave it. No call through the door writes it,
  and a Bot holds nothing but its door key
  (`supabase/bot-static-drops.sql`).
- **A person can publish it themselves without approving it.** That click
  is a person deciding. **Clear** takes it off the board.
- **A picture is checked as a picture**: a real PNG, JPEG or WebP by its
  own bytes, 8 MB at most, 600 pixels across at least, in one of the three
  shapes an ad is made in (4:5, 9:16, 1:1), one per shape.
- **A web address is fetched carefully**: https, a named public host,
  redirects followed by hand with each step checked.
- **As many a day as this key's daily limit, and 6 waiting for one client.**
  The daily cap is that key's own `max_per_day` (the same number the other
  actions use; 40 when the key has none). Six Bot-made statics may wait for
  one client, across every Bot, so a Bot stuck in a loop cannot fill the
  board. Handing one in does not count as one of the day's changes.

It changes no ad account and spends nothing, which is why it needs no hands:
like a proposal, it is something for a person to look at.

### Google, in the `ads` answer

Grok's first real run said it: "Your CRM's ads data only returned Meta, so
none of the 11 clients with Google turned on got Google verdicts."
(2026-12-04) So a client with a Google Ads id gets a `google` part in the
same answer, over the same 30 days:

- the account's spend, clicks, conversions and cost per conversion, and each
  campaign (Search, Performance Max, Local Services) with whether it is
  running;
- a **flag** on a running campaign that spent $75 or more with no
  conversions, or costs over $200 a conversion. Performance Max and Local
  Services have no keywords, and a Search campaign can spend real money
  across keywords that are each too small to judge, so the keyword rules
  alone miss these. If nothing is running at all, it says so;
- every keyword marked **waste**, **expensive** or **winner**, with the
  reason and the dollars, worst first (up to 40; the rest are counted);
- the **search terms to block**, the sure ones first (somebody looking for a
  job, a course, parts, a how-to), then the ones that spent with nothing to
  show.

The verdicts are the ones the Google section of the client's page shows
(`src/lib/googleSearchRules.js`). Only what is still running is listed: a
keyword somebody already paused, or one in a campaign that is switched off,
is counted and left out of the totals.

**The CRM cannot change Google Ads**, so there is nothing here for a person
to approve into a change the way a Meta pause is. The Bot proposes one
`note` per client naming what to block and what to pause, and a person does
it in Google Ads.

## A client's Meta media library

"put creatives into a client's Meta ad account media library without
creating any ads, ad sets or campaigns." (2026-12-07)

`upload_media` sends pictures, and a video by address, into the ad account
that is already connected on the client. The door does not talk to Meta. It
asks `meta-publish`, the same function a person's click uses, and that
function uses the token it already holds.

- Up to **6 files** a call. A 7th is refused, not quietly dropped.
- A picture is **PNG or JPEG**, up to **8 MB**, each side at least **600
  px**. 1080×1350 and 1080×1920 are the usual sizes. WebP is refused.
  Bytes (`data`, plain base64 or a data URL) or an https address (`url`),
  including the download link `drive_file` already gives.
- A video is an **https address only** (Meta's `file_url`). Up to **400 MB**
  when the address says the size. A `drive_file` link, or an address that
  says it is a video and does not say a size, is still accepted, and Meta's
  own limit applies. Base64 video is refused, so a large file is never
  pulled through the door.
- `dry_run: true` checks every file and uploads nothing. It works while the
  tick is off, and it does not count toward the day's changes.
- A real upload needs **Upload to the Meta library** (`you_may.upload_media`),
  off on every existing key until an admin ticks it (Team, the key, Its
  limits, once hands are on) or turns on Full access, which includes it.
  The upload happens then. There is no approval step.
- Each file that is actually sent counts as one of the key's changes for
  the day (usual: 40). A file Meta refuses is written down and does not
  count. A file the check refuses is not written down.
- A paused client is refused, and so is a client with no Meta ad account.
- Each file comes back with its `label`, `status` (`uploaded` or `error`;
  `ready` on a dry run), the image `image_hash` or the `video_id`, or the
  `error`.

The team's channel is told once per upload, by meta-publish whoever sent
it (the same line an upload from the client page gets), so the door does not
post a line of its own.

Every real upload is a row in `bot_actions` (`kind` `upload_media`). **Put
back does nothing for it.** Removing the file from Meta is not clean: an ad
built from that hash later would break, and this row is the record that it
went in. The result on the row says so.

The same uploads are listed in `media_uploads` (client, who, label, type,
Meta id, status, time). `media_uploads` on the door reads the last 50 for
one client. Any open key can read it. The client page has the same list,
and a drop zone that says **Upload to Meta library**, for a signed-in team
member. A video dropped there is kept to 50 MB by the file bucket; a larger
video is pasted as a link.

The long field list is `{"action":"guide","topic":"media"}`. The default
guide only points at it, so the page a Bot reads first stays under 10,000
characters. The instant-form fields moved the same way, to `topic`
`lead_form`.

To turn it on: run `supabase/media-uploads.sql`, then
`supabase/bot-upload-media.sql` (both safe to re-run). Deploy `bot-door`
and `meta-publish` with JWT verification **off** on both (each checks its
own caller). Deploy the site so the client page and the Team tick ship.

## Dropping a finished video

"Have the CRM Developer add video uploads, and the Video Editor can drop
videos into the CRM without asking me each time, starting with Coelho."

This is not `upload_media`. That one puts a file in the Meta library and
makes no ad. This one is the Content page drop: the same bucket object and
the same `client_files` row a person creates in `uploadVideo`
(`src/lib/adVideoStore.js`). `video-sweep` sends that row to Meta (and does
not send it again once a Meta video id is stored). `copy-ahead` transcribes
it and writes the words. Publish is the existing publish call. The door
does not call any of those. It only creates the object and the row.

Two calls, because a 50 MB file must not travel through the door as base64.
The signed upload is the same idea as onboarding-upload.

1. `prepare_video_drop` with `client_id`, `file_name` (an `.mp4` name),
   `content_type` `video/mp4`, `size_bytes` (50 MB at most), `width` and
   `height`. The shape has to be 9:16 (1080 × 1920) or 4:5 (1080 × 1350).
   `note` is optional, 300 characters. The answer has `upload_id`, `path`,
   `signed_url` and `expires_at` (about 15 minutes). Nothing is on the board
   yet, and this call does not count as a change.
2. PUT the raw MP4 bytes to `signed_url`. Header `Content-Type: video/mp4`.
   Do not send an Authorization header. The token is in the URL.
3. `confirm_video_drop` with the same `client_id` and that `upload_id`. The
   door checks the object is there, the size matches, the type is
   `video/mp4`, and the MP4 header is 9:16 or 4:5 and not longer than 90
   seconds. Only then does it write the `client_files` row (`description`
   `Ad video`, `file_type` `video/mp4`, `uploaded_by` and `made_by_bot` set
   to this key's name, the same mark a static hand-in uses). One
   `bot_actions` row (`kind` `drop_video`, `platform` `crm`, `level`
   `video`). That row counts as one of the day's changes.

A paused client is refused. An archived client is not a client for this
door. Three uploads may be waiting at once. Confirming twice does not write
a second row. A file that fails the check is removed so it can be PUT again
before the address expires. An expired address, or a confirm after the
day's limit, removes the file and closes the upload.

Undo is on the Team page, on that `bot_actions` row: **Take this clip off
the board**. It removes the queue row and the file, and an unpublished
`ad_videos` row the sweep may already have written. Once a published ad
points at the clip, the button refuses and the clip stays.

The long field list is `{"action":"guide","topic":"videos"}`. The default
guide only points at it.

To turn it on for the Video Editor's key, do not change code. The key must
already have **Let it act on its own**. Then either:

- Team, Bots, that key, **Its limits**, tick **Drop videos**, **Save these**.
- Or, as an admin, after the SQL below: `select public.bot_drop_videos_set('<bot_keys id>', true);`

Full access turns **Drop videos** on. An explicit off on the key
(`drop_videos` set to false) overrides full access and keeps drops off.
It does not turn on the full EIN or running Meta ads. This change does not
tick the switch for any existing key.
Coelho is the first client to use it. The door takes any active client.

Run `supabase/bot-video-drops.sql` in the SQL editor (safe to re-run). It
adds `bot_video_uploads` (the handshake only; the queue is still
`client_files`) and `bot_drop_videos_set`. No storage policy change: the
door signs one path with the service role. The `client-files` bucket stays
as it is.

Deploy `bot-door` with JWT verification **off**, after the pin in
`supabase/functions/bot-door/index.ts` moves to the commit that contains
this bundle. No other function changes.

## The pieces

| What | Where |
|---|---|
| The tables, the two key functions, the reasons | `supabase/bot-door.sql` |
| The door | `supabase/functions/bot-door/handler.js` (what it does), `index.ts` (the hand-over), `model.js` (the bundle: `npm run bot-model`) |
| Google, in the `ads` answer | `supabase/functions/bot-door/googleActions.js`, on the rules in `src/lib/googleSearchRules.js` |
| Google Ads changes | `supabase/functions/google-manage` (the CRM's function: status, budget, negatives; `scripts/check-google-manage.mjs`), `supabase/functions/bot-door/googleHands.js` (what a Bot may do with it) |
| Acting on its own: the switch, the limits, the record | `supabase/bot-hands.sql`; `supabase/functions/bot-door/handsActions.js` (`account`, `act`) and `publishActions.js` (`ready`, `write_copy`, `publish`) |
| Full access: every permission, including later ones | `supabase/bot-full-access.sql`; resolved in `handsPowers` (`handsActions.js`) |
| The roadmap and handing out | `supabase/functions/bot-door/roadmapActions.js`; `supabase/bot-roadmap.sql` |
| The words: the job text, how a proposal is said | `src/lib/bots.js` |
| The reads and writes, approving a pause | `src/lib/botsStore.js` |
| The screen | `src/components/BotsPanel.jsx`, on the Team page |
| The Meta media library | `supabase/functions/_shared/mediaLibrary.js` (the checks), `supabase/functions/bot-door/mediaActions.js` (`upload_media`, `media_uploads`), `supabase/functions/meta-publish` (the upload), `supabase/media-uploads.sql`, `supabase/bot-upload-media.sql`, `src/components/MetaLibraryPanel.jsx` |
| A finished video on the Content page | `supabase/functions/bot-door/videoDropActions.js` (`prepare_video_drop`, `confirm_video_drop`), `supabase/bot-video-drops.sql` (the handshake table and the tick). The queue row is `client_files`, the same one `src/lib/adVideoStore.js` writes. The sweep and the words are unchanged. |
| GoHighLevel setup form | `supabase/functions/bot-door/ghlSetupActions.js` (`ghl_setup`). Answers live in `ghl_setup`. The full-EIN tick is `supabase/bot-read-full-ein.sql`, "See full EIN (A2P prep)" on the Team page. Full access does not turn that tick on. |
| GoHighLevel build queue | `supabase/ghl-build-queue.sql` (the job, the log, the Slack post, the staff function, the tick). `supabase/ghl-location-links.sql` (a location id for a client with no build job; no secret). `supabase/functions/bot-door/ghlQueueActions.js` (`ghl_queue`, `ghl_job`, `ghl_location`, `update_ghl_job`, `link_ghl_location`). The stage read is `src/lib/onboardingStage.js`. The staff section is `src/components/GhlQueuePanel.jsx` on the Onboarding board. The tick is "Update the GHL build queue". Full access turns it on. |
| The Onboarding board | `supabase/functions/bot-door/onboardingBoardActions.js` (`onboarding_board`, read only). The stage is `src/lib/onboardingStage.js`. The tables are `supabase/onboarding-board.sql`. |
| The checks | `scripts/check-bot-door.mjs` |

The full EIN is a separate tick, **See full EIN (A2P prep)**, run from `supabase/bot-read-full-ein.sql` before the Team page that shows it. Full access turns every other `you_may` switch on and leaves this one off, so a key with full access still gets only the last 4 digits until an admin ticks it on that key. The call also has to pass `a2p_prep: true`.

Deploying the door: JWT verification **off** (the key is the credential).
The whole door, with the CRM's rules it hands a Bot (the Ad Doctor, the
Google Search rules, the roadmap), is one bundle, `model.js`, loaded from
this repo at a pinned commit. So after changing `handler.js`, anything
beside it, or one of those rule files: `npm run bot-model`, push, put the
new commit id in the import line of `index.ts`, and deploy that file.
`scripts/check-bot-door.mjs` calls the real door on a stand-in database and
fails when `model.js` is behind the source.

## Other ways a Bot can reach us

- **Slack.** A Bot connected to the workspace can read the CRM updates
  channel, where the CRM already posts alerts, new clients, payments and
  forms, and can post back.
- **A webhook that wakes it.** A Grok Bot routine can be started by a call
  to an address it gives you, with a key. Built for roadmaps (above): the
  CRM calls it when one is ready. It could call the same way the moment an
  ad account goes quiet or a client pays. Those are not built.
- **Its own browser.** It can sign in to the CRM with a login of its own.
  That works today with nothing built, and `/llms.txt` describes every
  page for it, but it is slow and it gives the Bot everything that login
  can see. The door is the better way.

## What else it could do

Jobs worth adding to the door, roughly in the order they would pay off:

1. **Fill the Foundation scorecards.** Read each no-ads client's numbers
   off GoHighLevel and their Google profile once a month and log them. This
   is typed by hand today.
2. **Search terms to negatives, made by the CRM.** The door now hands a Bot
   the search terms to block and it proposes them as a note. The next step
   is the CRM adding the negatives itself when a person approves, which
   needs a function that writes to Google Ads (there is none today).
3. **Creative refresh.** When an ad is marked fatigued, draft three new
   hooks from that client's winners and queue them for approval.
4. **Lead speed audit.** Find leads in GoHighLevel nobody answered within
   five minutes and tell the owner.
5. **Landing page test.** Send a test lead through each client's form every
   morning and confirm it arrived.
6. **Under-standard plan.** For a client under 5 leads a week, write the
   save plan for their next call.
7. **Weekly note.** Draft the two lines for each client's Monday report.
8. **Failed payment follow-up.** Draft the note to a client whose card
   declined.
9. **Competitor watch.** Check the Meta Ad Library for what their
   competitors started running.

Each new job is an action on the door plus a line in the job text. Anything
that changes something outside the CRM stays a proposal a person approves.

## What is not known yet

xAI's own documentation could not be read from where this was built, so the
Bot-side steps above come from search results about it, not from the pages
themselves. The door was tested against the live database with a throwaway
key, and not with a real Grok Bot. If the Bot's terminal cannot reach the
door, the next thing to try is adding the door as a custom connector.

The wake call is a plain web call: a POST with `Authorization: Bearer (the
key)` and a small JSON body (`event`, `client_id`, `client`, `text`). That is
how a web-started routine is described in what could be read about Grok
Bots; whether a real one accepts exactly that has not been tried. If it
does not, the scheduled job still picks every roadmap up at its next run.
