# Bots and the CRM: the Bot door

"How can I connect the CRM to Grok Bots and have it do work like optimize
ads." (2026-12-03)

An AI agent (a Grok Bot from xAI, or any other that can call a web address)
works with the CRM through one door. Through it a Bot can:

- **Read** what the CRM knows: the clients, their last two weeks, and the Ad
  Doctor's verdict on every live ad, with the reasons.
- **Propose** a change: pause this ad, and why. Or a recommendation in words.
- **Report** what it did on a run.

It cannot change anything. A proposal waits on the Team page. A person says
yes, and the CRM makes the change the way it always has.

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

## What the door answers

`POST <project>/functions/v1/bot-door` with `Authorization: Bearer <key>`
and a JSON body.

| Action | What comes back |
|---|---|
| `guide` | The rules and the list of actions. A Bot reads this first. |
| `clients` | Every active client: plan, channels, the last 7 days against the 7 before (spend, leads, cost per lead), and whether they are under the standard of 5 leads a week. |
| `ads` with `client_id` | Every live Meta ad over 30 days with its verdict (kill, watch, scale, learning, ok), the reasons, the signals and the next move. |
| `propose` with `client_id`, `proposals` | Saves up to 20. `pause_ad` needs an `ad_id` that is one of that client's running ads, and only one pause can wait per ad. `note` is words. The channel is told. |
| `report` with `job`, `summary`, `numbers` | Saves the run. It shows under "What they did". |

Anything else is refused. So is a call with no key, a wrong key or a key
that has been shut.

## The pieces

| What | Where |
|---|---|
| The tables, the two key functions, the reasons | `supabase/bot-door.sql` |
| The door | `supabase/functions/bot-door/index.ts` |
| The words: the job text, how a proposal is said | `src/lib/bots.js` |
| The reads and writes, approving a pause | `src/lib/botsStore.js` |
| The screen | `src/components/BotsPanel.jsx`, on the Team page |
| The checks | `scripts/check-bot-door.mjs` |

Deploying the door: JWT verification **off** (the key is the credential).
It loads the Ad Doctor's rules from this repo at a pinned commit, so after
changing `src/lib/adDoctorRules.js`, push, put the new commit id in the
import line, and deploy again.

## Other ways a Bot can reach us

- **Slack.** A Bot connected to the workspace can read the CRM updates
  channel, where the CRM already posts alerts, new clients, payments and
  forms, and can post back.
- **A webhook that wakes it.** A Grok Bot routine can be started by a call
  to an address it gives you, with a key. The CRM could call that the moment
  an ad account goes quiet or a client pays. Not built yet.
- **Its own browser.** It can sign in to the CRM with a login of its own.
  That works today with nothing built, and `/llms.txt` describes every
  page for it, but it is slow and it gives the Bot everything that login
  can see. The door is the better way.

## What else it could do

Jobs worth adding to the door, roughly in the order they would pay off:

1. **Fill the Foundation scorecards.** Read each no-ads client's numbers
   off GoHighLevel and their Google profile once a month and log them. This
   is typed by hand today.
2. **Search terms to negatives.** Read last week's Google search terms and
   propose the ones to block.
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
