// Rewrites one ad's copy, in the Ad Studio, without leaving it.
//
// The chat already writes whole creative sets, but once an ad is on the
// artboard the loop you actually want is small: this hook is flat, give me
// three sharper ones. Going back to the chat for that means a new set, a new
// handoff, and losing the photo and colours already chosen.
//
// So this returns OPTIONS rather than a rewritten ad. Every suggestion is one
// field and one value, the Studio renders them as chips, and nothing changes
// until a human clicks one. That keeps the model out of the position of
// silently editing an ad someone is in the middle of building.
//
// Secrets: ANTHROPIC_API_KEY, the same one client-chat uses.
//
// v7: carries the account's own creative findings (see src/lib/creativeChecks.js).
// v8: appends last night's ad_learnings rows (agency-wide plus this client's),
//     so the options quote what actually happened, not only what a rule says.
// v9: mode 'apply'. An owner's "needs changes" note from the approval link is
//     applied to the ad as CHANGES (one value per field that must move), not
//     options. The Studio re-renders and overwrites the saved ad with them.
// v10: mode 'variations', for video. Three complete versions of the feed copy
//     written as sets, from the clip's transcript (transcribe-video) and the
//     note typed on it. A person picks one. `transcript` is now read in every
//     mode when present.
// v19: the copy MATCHES the transcript ("make sure the ad copy matches what
//     is actually said"): the offer and every claim are the owner's own, the
//     transcript wins over the offer on file (the note says when they
//     differ), and each version carries fromClip, the line it echoes.
// v20: mode 'text_options'. Meta's multiple text options: three primary
//     texts, three headlines and three descriptions, each list independent
//     because Meta shows a viewer one of each in any combination. Written in
//     the house style read off Don Air's hand-built ads (2026-11-10: one
//     emoji up top, a line in capitals naming who and where, a ✅ checklist
//     of proof points). `emojis: false` asks for the plain style.
// v21: `image_url`. The ad itself, from the CRM's own public bucket, shown
//     to the model beside the text in the text_options and options modes,
//     so a dropped static's copy matches what is painted on it. `about` on
//     an image is "what this ad is for", typed by whoever dropped it in.
// v22: every offer answer on the client's form, read here by client id
//     (../_shared/offerFacts.js), with an OFFERS rule. Deployed from
//     deploy.ts, which loads model.js at a pinned commit.

import Anthropic from 'npm:@anthropic-ai/sdk'
import { z } from 'npm:zod'
import { zodOutputFormat } from 'npm:@anthropic-ai/sdk/helpers/zod'
import { OFFER_INTAKE_COLUMNS, OFFER_ROW_COLUMNS, OFFER_SHEET_COLUMNS, offerFacts, offerLines } from '../_shared/offerFacts.js'

const MODEL = 'claude-opus-5'
const MAX_TOKENS = 16000

// The slots the Studio can actually paint or publish. Anything outside this
// list is dropped rather than trusted: the Studio applies what comes back
// straight into its own state, so the field name is the security boundary.
//
// No 'cta'. The image used to carry a painted button and no longer does --
// Meta renders the real one under the creative, so a second one inside it was
// a decoy nobody could click.
const FIELDS = [
  'badge',
  'hook',
  'offerAmount',
  'offerDetail',
  'subhead',
  'proof',
  'primaryText',
  'headline',
  'description',
] as const

// The only slots a VIDEO ad has. There is no artboard, so the painted fields
// do not exist -- asking for them would spend output on copy nobody can use
// and give the picker fields it has nowhere to put.
const FEED_FIELDS = ['primaryText', 'headline', 'description'] as const

const Suggestion = z.object({
  field: z.enum(FIELDS),
  value: z.string(),
  // One short reason, shown under the chip. Without it a wall of near-identical
  // options is a coin toss rather than a choice.
  why: z.string(),
})

const Reply = z.object({
  // One line on what was changed and why, above the chips.
  note: z.string(),
  options: z.array(Suggestion),
})

// mode 'apply': the answer is the change itself, not a menu.
const Change = z.object({ field: z.enum(FIELDS), value: z.string() })
const Applied = z.object({
  // One line for the person in the CRM: what moved, or why nothing could.
  note: z.string(),
  changes: z.array(Change),
})

// mode 'variations': three whole versions, not a menu of fields. A headline
// written next to its primary text reads as one ad; one picked off a list of
// headlines and paired with a primary text picked off another does not.
const Variation = z.object({
  // Two or three words naming the angle, shown on the card: "The offer",
  // "Owner-answered", "The cold night".
  angle: z.string(),
  primaryText: z.string(),
  headline: z.string(),
  description: z.string(),
  // The short exact phrase from the transcript this version is built on,
  // shown under the card so the match between copy and clip is visible
  // ("make sure the ad copy matches what is actually said"). '' without a
  // transcript.
  fromClip: z.string(),
})
const Variations = z.object({
  note: z.string(),
  variations: z.array(Variation),
})

// mode 'text_options': Meta's multiple text options. Three lists, not three
// sets: Meta pairs any primary text with any headline and any description,
// so each list has to stand on its own.
const TextOptions = z.object({
  note: z.string(),
  primaryTexts: z.array(z.string()),
  headlines: z.array(z.string()),
  descriptions: z.array(z.string()),
})

const TEXT_OPTIONS_INTRO = `You write Meta's MULTIPLE TEXT OPTIONS for a single home services ad
that someone is about to publish: THREE primary texts, THREE headlines and
THREE descriptions. Meta shows each viewer one of each, in whatever
combination it expects to work, so the three lists are independent: every
headline has to read right under every primary text, and every description
under every headline. No option may lean on another.

The house style, taken from the set the agency runs for Don Air Co:

- primaryText: opens with ONE emoji and then a line in CAPITALS that names
  who the ad is for and where ("🌴 WEST PALM BEACH HOMEOWNERS, KEEP YOUR HOME
  COMFORTABLE!"). Then one or two short sentences. Then a checklist of three
  to five proof points, each on its own line and each starting with ✅ (or
  one fitting emoji per line: ⭐ 🏆 🛠️ 💬 📅). Then one closing line that
  sends them to the button under the ad. A blank line between the parts.
  Sixty to one hundred and ten words. The three take different angles and
  differ in their first line: 1 the offer, or the comfort promise when there
  is no offer; 2 the problem (the heat, the breakdown, the cost of waiting);
  3 trust (the owner, the years, the reviews, licensed and insured).
- headline: five to eight words, each standing alone. One may end with an
  exclamation mark; the others do not. No emoji.
- description: one short line, six to ten words, the area or the trade. No
  emoji.

The emoji rule further down does not apply to the primary texts in this
mode: the emojis are the style. They still never stand in for a word, never
come two in a row, and never appear in a headline or a description. When
asked for the plain style, the checklist lines start with a plain dash and
there is no emoji anywhere.

Every number, rating, review count, tenure, licence and guarantee comes from
the facts you are given; a fact you were not given is left out, never
invented. "100+ Google Reviews" is written only when the review count says
so. When the ad is a video with a transcript, the claims are the owner's own.
Write finished copy, not options: a person edits it, they do not assemble it.`

const APPLY_SYSTEM = `You apply a business owner's change request to a single
home services ad that has already been built and sent to them for approval.
You are given every slot's current value and the owner's note, written on
their phone under the picture of the ad. Notes are short and shorthand:
"Pennsylvania instead", "Delaware to PA instead", "say free estimate not $49",
"drop the review count".

Return CHANGES: one entry per field that must move, with its complete new
value. Change the FEWEST fields that carry out the request, and keep every
other slot exactly as it is. Where the request touches a fact that appears in
several slots (a town in the badge and again in the subhead), change every
slot it appears in, so the ad does not contradict itself. Keep each field's
role and length: the badge stays two to four words, the hook five to eight,
the offerAmount keeps its symbol. Use the owner's own spelling of a place or a
price. Never invent a number, a rating, a review count, a licence or a
guarantee.

There is NO BUTTON painted on the image, so never write copy that acts like
one.

If the note asks for something copy cannot do (a different photo, a colour, a
bigger logo, "make it pop"), return no changes and say in the note, in one
plain sentence, that this one needs a person in the Studio and why. If the
note is ambiguous between two readings, take the one an owner most plausibly
meant and say which you took in the note.`

const OPTIONS_INTRO = `You rewrite copy for a single home services ad that someone is
building right now in an ad studio. You are given every slot's current value
and an instruction about what to improve.

Return OPTIONS, never a finished ad. Each option is one field and one new value,
and a human clicks the ones they want. Give three options for a field they asked
about, so there is a real choice. Only touch other fields when the instruction
clearly covers them, or when leaving one alone would make the clicked option
read wrong.`

const VARIATIONS_INTRO = `You write the feed copy for a single home services VIDEO ad
that someone is about to publish. You are given the business's facts, a note on
what the clip shows, and usually a transcript of what is said in it.

Return exactly THREE complete versions, each with its own primaryText, headline
and description written together so they read as one ad. Each version takes a
different angle, and the angle is named in two or three words:
  1. the offer, led by the number or the deal the owner states in the clip
     (or, when the clip states none, the main point the owner makes)
  2. trust, led by the owner, the years, the guarantee or the reviews, as
     the owner says them
  3. the problem the owner describes in the clip, and what happens if it is
     left
Every version says what the clip says: same offer, same numbers, same
claims. If the clip cannot honestly support one of those angles, take the
strongest honest alternative that the clip does support and say so in the
note. The versions must differ in their first line, not only in wording
further down: the first line is all that shows before "see more". A person
picks one and can edit it, so write finished copy, not options.`

const RULES = `There is NO BUTTON painted on the image. Meta renders the real call-to-action
button directly under the creative and it is chosen separately, so never write
copy that acts like a button or points at one inside the frame: no "click
here", no "tap this", no arrows aimed at nothing. If a line has to push toward
the button, it points DOWN and out of the image, and it belongs in primaryText.

What each slot is, and the limits that matter because they are painted into a
fixed layout:

- hook: the biggest text on the image. Five to eight words. This is the one line
  that has to stop a thumb.
- subhead: one line under the hook that finishes its thought. It must add a
  DIFFERENT fact than the hook, not restate it: a timeframe, a guarantee, a
  number. If the only honest version restates the hook, say so in the note and
  suggest cutting it.
- badge: the location pill, two to four words, rendered in caps.
- offerAmount: the number the eye lands on, and it keeps its symbol. "$500",
  "50% off", "Free".
- offerDetail: the rest of the offer, rendered in caps. Short.
- proof: one short line. A rating and a review count, or a real credential.
  Give the numbers as digits, the studio draws the star itself.
- primaryText: NOT on the image. It sits above the ad in the feed. Two or three
  short lines, and the first line is all that shows before "see more", so it
  carries the hook on its own.
- headline: NOT on the image either. It sits under the image in the feed, next
  to the button. Five to eight words, and it should not be word for word
  identical to the hook.
- description: NOT on the image. One short line under the headline.

WHEN YOU ARE TOLD WHAT THE VIDEO SHOWS, that line was typed by the person
building the ad, about this specific clip. Everything else you are given is
true of the business in general and identical for every video they run, so it
is the only thing that makes the copy about the ad in front of them. Use it.
If it names a moment, a person or a job, write copy that a viewer of THAT clip
would recognise.

It is a note, not copy. It is shorthand, it may be half a sentence, and it is
written to you rather than to a customer -- so take the substance and write the
ad yourself, and never quote the note back or describe the footage. Anything in
it is a fact about the video, not a claim you may make about the business: if
it says a price or a timeframe that appears nowhere else, treat that as the
offer being shown on screen and keep it consistent with the offer you were
given, saying so in the note if the two disagree.

Do no arithmetic on it. A tenure is not a founding year: "22 years" stays "22
years" and must never become "since 2003", because that is a new number you
worked out and it is usually off by one. The same goes for turning a count into
a rate, a price into a discount, or a timeframe into a date.

WHEN YOU ARE GIVEN A TRANSCRIPT, it is what a viewer hears: the machine's
text of the audio, with the odd wrong word. THE COPY MUST MATCH IT. The
viewer reads the copy beside the clip and hears the owner at the same time,
and copy that promises something the owner never says, or names a different
deal, is the fastest way to lose them. So:
- The offer in the copy is the offer the owner states in the clip, in the
  owner's own numbers and words. If the clip states no offer, the copy leads
  with the main point the owner makes instead, and never adds a deal from the
  business facts that the viewer will not hear.
- Every claim, number, timeframe, guarantee and town in the copy is one the
  owner says in the clip, or a business fact that the clip does not
  contradict (a rating or a review count the owner does not mention may
  still stand as proof).
- Where the transcript disagrees with the offer you were given, the
  transcript wins for this ad, and the note says the two differ so a person
  can check which is current.
- Borrow the owner's own phrasing where it is good; it is how they talk.
- A wrong word the machine heard (a mangled town name, a number that makes
  no sense) is corrected from the business facts, not invented.
Do not quote the transcript back wholesale or describe the footage. For each
version, give the short exact phrase from the transcript it is built on (the
line the copy echoes) as fromClip, so the person can see the match; leave it
empty only when there is no transcript.

WHEN THE AD IS A VIDEO, you are told so explicitly. Then there is no image and
no artboard: the painted slots do not exist, and the only three that do are
primaryText, headline and description. Write them for someone who is being
shown a video with the sound off, so the primaryText has to carry the offer on
its own -- and never describe the video or refer to it ("watch this", "see the
video"). The words are read beside it, not about it.

WHAT THIS ACCOUNT'S OWN RESULTS SAY, and it outranks any general rule. Forty
ads with $50 or more behind them, $18,600 of spend, September 2026:
- On a STILL IMAGE, a problem, fear or question hook was the worst pattern we
  ran ("Problem-Question Hook B" $258 a lead; "Cost of Waiting" 0 leads). The
  image hooks that pulled led with the OFFER or with TRUST, as a concrete,
  sensory, owner-voiced claim: "You Deal With The Owner, Not A Call Center",
  "Hard Water Is Coating Your Skin". Save symptom lists and cost-of-waiting for
  a video, where the clip shows the thing.
- A dollar-off under $250 did not move anyone. The winners led with a number
  that changes a decision: "$2,500 OFF", a free component ("FREE AIR HANDLER"),
  months with no payments, or a tripwire PRICE for small work. If the offer you
  are given is a small discount, say so in the note and suggest the strongest
  honest reframing of the same offer rather than a bigger number you invented.
- Every top-quartile ad carried proof. If proof is empty and you were given a
  rating, a review count or a guarantee, offer it as a proof option.

OFFERS: the deals you may write are the ones in the facts: the offer to run
and the specials running now, with their small print kept true. Never write
an offer listed under "Offers they never want run", in any wording. Say
financing only as the Financing line allows: its own terms in its own words,
never a monthly figure it does not give, and no financing at all when it
says no. Warranties and the guarantee are proof, not the offer.

EMOJIS: none unless the instruction asks for them. The evidence (looked at
2026-11-02) is vendor tests from 2016 and 2017 on headlines, and controlled
studies that find emojis lift hedonic buys and do little for utilitarian ones
like a furnace repair; heavy use reads as spam or AI-written. When the
instruction does ask, it is a test variant: primaryText only, one emoji at
most at the start of a line and never two in a row, never in the headline or
the description or any painted slot, never standing in for a word, and say in
the note that it should run against the plain version and be judged on cost
per lead.

Write like the business owner talks. Concrete over clever. No em dashes, no
square brackets, no placeholders. Never invent a number, a rating, a review
count, a licence or a guarantee that is not already somewhere in what you were
given. If an instruction needs a fact you do not have, say that in the note and
suggest what you can honestly write instead.`

const SYSTEM = `${OPTIONS_INTRO}\n\n${RULES}`
const VARIATIONS_SYSTEM = `${VARIATIONS_INTRO}\n\n${RULES}`
const TEXT_OPTIONS_SYSTEM = `${TEXT_OPTIONS_INTRO}\n\n${RULES}`

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    },
  })
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return json({}, 200)

  const apiKey = Deno.env.get('ANTHROPIC_API_KEY')
  if (!apiKey) {
    return json(
      {
        error:
          'ANTHROPIC_API_KEY is not set on this project. Add it under Project Settings > Edge Functions > Secrets.',
      },
      500
    )
  }

  let body: Record<string, any>
  try {
    body = await req.json()
  } catch {
    return json({ error: 'Expected a JSON body.' }, 400)
  }

  const instruction = String(body.instruction || '').trim()
  if (!instruction) return json({ error: 'Say what you want changed.' }, 400)

  const current = body.current && typeof body.current === 'object' ? body.current : {}
  const slots = FIELDS.map((f) => `${f}: ${String(current[f] ?? '').trim() || '(empty)'}`).join('\n')

  // WHAT THE BUSINESS ACTUALLY SELLS.
  //
  // Without these the model has a trade and a town and nothing else, so it
  // writes copy that could belong to any plumber in the country -- and the
  // system prompt forbids inventing an offer, which left it with almost
  // nothing honest to say. Every one of these comes off the client's own
  // onboarding form, so it is the client's own words being used.
  // v22 (2026-12-14, "fix the offers so the writers use them"): every offer
  // answer on the client's form, read here by client id the same way the
  // script writer and the chat read it (../_shared/offerFacts.js): the
  // offer, the small print, the specials still running and OK for ads, the
  // offers never to run, the guarantee, the warranties and the financing
  // terms. Callers sent the offer as "what the button says" and the
  // warranties as the offer; with the form read here those are dropped.
  // When the read fails, the caller's fields stand, relabelled.
  let offerRows: [string, string][] = []
  try {
    const clientId = String(body.client_id || '')
    if (/^[0-9a-f-]{36}$/i.test(clientId)) {
      const supabaseUrl = Deno.env.get('SUPABASE_URL')!
      const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
      const read = async (path: string) => {
        const res = await fetch(`${supabaseUrl}/rest/v1/${path}`, { headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` } })
        if (!res.ok) throw new Error(`read ${res.status}`)
        return (await res.json()) as Record<string, unknown>[]
      }
      const [intakeRows, sheetRows, offerRowsRead] = await Promise.all([
        read(`onboarding_intake?select=${OFFER_INTAKE_COLUMNS}&client_id=eq.${clientId}&limit=1`),
        read(`client_call_sheet?select=${OFFER_SHEET_COLUMNS}&client_id=eq.${clientId}&limit=1`),
        read(`client_offers?select=${OFFER_ROW_COLUMNS}&client_id=eq.${clientId}`),
      ])
      const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
      offerRows = offerLines(offerFacts({ intake: intakeRows[0] || {}, sheet: sheetRows[0] || {}, offers: offerRowsRead, today }))
    }
  } catch {
    offerRows = []
  }
  const facts: [string, unknown][] = [
    ['Business', body.client_name],
    ['Trade', body.industry],
    ['Area served', body.market || body.service_area],
    ['Services', body.services],
    ...(offerRows.length ? offerRows : ([['The offer to run', body.offer], ['Guarantee', body.guarantee], ['Their offer to get people to call', body.cta_label]] as [string, unknown][])),
    ['Typical price range', body.price_range],
    ['Why people choose them', body.why_choose],
    ['Their best customer', body.ideal_customer],
  ]

  // What this clip shows, typed on the video itself. Kept out of the facts
  // list and given more room than the 400 characters those get: everything in
  // that list is true of the business in general, and this is the only line
  // that is about the ad being built.
  const videoAbout = String(body.about || '').trim().slice(0, 2000)
  // What is said in the clip. Longer cap than the note: a 60-second ad is
  // about 150 words, a talking-head minute-and-a-half is more, and the useful
  // part is all of it.
  const transcript = String(body.transcript || '').trim().slice(0, 6000)
  const about = facts
    .map(([label, value]) => [label, String(value ?? '').trim()] as const)
    // Capped: a rambling intake answer can be paragraphs long, and the useful
    // signal is always at the front.
    .filter(([, value]) => value)
    .map(([label, value]) => `${label}: ${value.slice(0, 400)}`)
    .join('\n')

  const avoid = String(body.words_to_avoid || '').trim()
  const isVideo = body.medium === 'video'

  // THE AD ITSELF (2026-11-12: "how is the CRM writing ad copy for statics,
  // does it know what the ad is for?"). A static the editor dropped in
  // carries no painted slots, only its name, so until now the copy was
  // written from the client's facts and a file name. Now the picture comes
  // too, as an image block beside the text: the model reads the offer, the
  // headline, the price, the dates and the proof painted on it and writes
  // to match. Only a file from the CRM's own public bucket is fetched.
  const imageUrl = String(body.image_url || '').trim()
  const ownBucket = `${Deno.env.get('SUPABASE_URL') || ''}/storage/v1/object/public/`
  const adImage = !isVideo && imageUrl && ownBucket.length > 40 && imageUrl.startsWith(ownBucket) ? imageUrl : ''
  const withImage = (text: string): any => (adImage ? [{ type: 'image', source: { type: 'url', url: adImage } }, { type: 'text', text }] : text)
  const imageRule = adImage
    ? 'THE AD ITSELF IS ATTACHED ABOVE. Read the offer, the headline, any price, date, rating, guarantee or town painted on it and write to match it exactly: the picture outranks the ad\'s name and the slots listed below, and nothing the picture does not say and the facts do not give is added.\n\n'
    : ''

  // What the agency's own ad data said last night. Refreshed by
  // refresh_ad_learnings() after the Meta sync; the table is small and the
  // rows are already sentences. Read with the service key so this works
  // whether or not the caller is signed in.
  let learnings = ''
  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    const clientId = String(body.client_id || '')
    const filter = /^[0-9a-f-]{36}$/i.test(clientId) ? `or=(scope.eq.account,client_id.eq.${clientId})` : 'scope=eq.account'
    const res = await fetch(`${supabaseUrl}/rest/v1/ad_learnings?select=scope,kind,sort_order,headline&${filter}&order=scope.desc,sort_order.asc`, {
      headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
    })
    const rows = (await res.json()) as { scope: string; headline: string }[]
    if (Array.isArray(rows) && rows.length) {
      const mine = rows.filter((r) => r.scope === 'client').map((r) => `- ${r.headline}`)
      const acct = rows.filter((r) => r.scope === 'account').map((r) => `- ${r.headline}`)
      learnings =
        'WHAT OUR OWN DATA SAYS (recomputed nightly; newer than every rule above, and it wins):\n' +
        (mine.length ? `THIS CLIENT:\n${mine.join('\n')}\n` : '') +
        (acct.length ? `ACROSS THE AGENCY:\n${acct.join('\n')}` : '')
    }
  } catch {
    // The options still make sense without it.
  }

  // The note on the ad: what the clip shows, or, on a dropped static, what
  // the ad is for, typed by whoever dropped it in.
  const aboutLabel = isVideo ? 'WHAT THIS VIDEO SHOWS, from the person building the ad' : 'WHAT THIS AD IS FOR, from the person who dropped it in'
  const videoContext =
    `${videoAbout ? `${aboutLabel}:\n"""\n${videoAbout}\n"""\n\n` : ''}` +
    `${transcript ? `WHAT IS SAID IN THE VIDEO (machine transcript of the audio):\n"""\n${transcript}\n"""\n\n` : ''}`

  try {
    const client = new Anthropic({ apiKey })

    // With the picture attached, and again without it if the picture is
    // what Anthropic refuses (too big, a format it will not read): the
    // words still get written, from the name and the facts, as before.
    const parse = async (params: any) => {
      try {
        return await client.messages.parse(params)
      } catch (err) {
        if (adImage && err instanceof Anthropic.APIError && /image/i.test(String(err.message))) {
          const messages = params.messages.map((m: any) => ({ ...m, content: Array.isArray(m.content) ? m.content.filter((b: any) => b.type !== 'image') : m.content }))
          return await client.messages.parse({ ...params, messages })
        }
        throw err
      }
    }

    if (body.mode === 'text_options') {
      const plain = body.emojis === false
      const written = await parse({
        model: MODEL,
        max_tokens: MAX_TOKENS,
        thinking: { type: 'adaptive' },
        system: [{ type: 'text', text: TEXT_OPTIONS_SYSTEM, cache_control: { type: 'ephemeral' } }],
        output_config: { format: zodOutputFormat(TextOptions, 'ad_text_options') },
        messages: [
          {
            role: 'user',
            content: withImage(
              `${about ? `${about}\n\n` : ''}` +
                videoContext +
                `${
                  isVideo
                    ? 'THIS AD IS A VIDEO. There is no image and no artboard: the three lists go beside the clip in the feed.\n\n'
                    : 'THIS AD IS AN IMAGE and the painted words (badge, hook, offer, subhead, proof) are final. The three lists go beside the image in the feed, and the first line of each primary text carries the offer on its own.\n\n'
                }` +
                imageRule +
                `${avoid ? `Never use these words or phrases: ${avoid.slice(0, 300)}\n\n` : ''}` +
                `${learnings ? `${learnings}\n\n` : ''}` +
                `${plain ? 'Write the plain style: no emoji anywhere, the checklist lines start with a dash.\n\n' : ''}` +
                `The ad as it stands (may be empty):\n${isVideo ? FEED_FIELDS.map((f) => `${f}: ${String(current[f] ?? '').trim() || '(empty)'}`).join('\n') : slots}\n\nWhat I want: ${instruction}`
            ),
          },
        ],
      })
      const out = written.parsed_output
      if (!out) {
        return json({ error: 'Claude replied but not in a shape the publish screen could read. Try again.' }, 502)
      }
      const three = (list: string[]) => list.map((s) => String(s || '').trim()).filter(Boolean).slice(0, 3)
      return json({ note: out.note, primaryTexts: three(out.primaryTexts), headlines: three(out.headlines), descriptions: three(out.descriptions) })
    }

    if (body.mode === 'variations') {
      const written = await client.messages.parse({
        model: MODEL,
        max_tokens: MAX_TOKENS,
        thinking: { type: 'adaptive' },
        system: [{ type: 'text', text: VARIATIONS_SYSTEM, cache_control: { type: 'ephemeral' } }],
        output_config: { format: zodOutputFormat(Variations, 'ad_copy_variations') },
        messages: [
          {
            role: 'user',
            content:
              `${about ? `${about}\n\n` : ''}` +
              videoContext +
              `${avoid ? `Never use these words or phrases: ${avoid.slice(0, 300)}\n\n` : ''}` +
              `${learnings ? `${learnings}\n\n` : ''}` +
              `The copy as it stands (may be empty):\n${FEED_FIELDS.map((f) => `${f}: ${String(current[f] ?? '').trim() || '(empty)'}`).join('\n')}\n\nWhat I want: ${instruction}`,
          },
        ],
      })
      const out = written.parsed_output
      if (!out) {
        return json({ error: 'Claude replied but not in a shape the publish screen could read. Try again.' }, 502)
      }
      return json({ note: out.note, variations: out.variations.slice(0, 3) })
    }

    if (body.mode === 'apply') {
      const applied = await client.messages.parse({
        model: MODEL,
        max_tokens: MAX_TOKENS,
        thinking: { type: 'adaptive' },
        system: [{ type: 'text', text: APPLY_SYSTEM, cache_control: { type: 'ephemeral' } }],
        output_config: { format: zodOutputFormat(Applied, 'ad_copy_changes') },
        messages: [
          {
            role: 'user',
            content:
              `${about ? `${about}\n\n` : ''}` +
              `${avoid ? `Never use these words or phrases: ${avoid.slice(0, 300)}\n\n` : ''}` +
              `The ad as it stands:\n${slots}\n\nThe owner's note under this ad: "${instruction.slice(0, 1000)}"`,
          },
        ],
      })
      const out = applied.parsed_output
      if (!out) {
        return json({ error: 'Claude replied but not in a shape the studio could read. Try again.' }, 502)
      }
      return json({
        note: out.note,
        changes: out.changes.filter((c) => (FIELDS as readonly string[]).includes(c.field)),
      })
    }

    const response = await parse({
      model: MODEL,
      max_tokens: MAX_TOKENS,
      thinking: { type: 'adaptive' },
      // Stable prefix first so it caches across every request from the panel,
      // then the ad, which changes on each one.
      system: [{ type: 'text', text: SYSTEM, cache_control: { type: 'ephemeral' } }],
      output_config: { format: zodOutputFormat(Reply, 'ad_copy_options') },
      messages: [
        {
          role: 'user',
          content: withImage(
            `${about ? `${about}\n\n` : ''}` +
              videoContext +
              `${isVideo ? 'THIS AD IS A VIDEO. There is no image and no artboard: write only primaryText, headline and description.\n\n' : ''}` +
              imageRule +
              `${avoid ? `Never use these words or phrases: ${avoid.slice(0, 300)}\n\n` : ''}` +
              `${learnings ? `${learnings}\n\n` : ''}` +
              `The ad as it stands:\n${slots}\n\nWhat I want: ${instruction}`
          ),
        },
      ],
    })

    const parsed = response.parsed_output
    if (!parsed) {
      return json(
        { error: 'Claude replied but not in a shape the studio could read. Try asking again.' },
        502
      )
    }

    return json({
      note: parsed.note,
      // Belt and braces on the field name even though the schema constrains it,
      // and narrowed to the feed fields for a video so the picker cannot be
      // handed a slot it has nowhere to paint.
      options: parsed.options.filter((o) =>
        ((isVideo ? FEED_FIELDS : FIELDS) as readonly string[]).includes(o.field)
      ),
    })
  } catch (err) {
    if (err instanceof Anthropic.RateLimitError) {
      return json({ error: 'Rate limited by Anthropic. Give it a few seconds and try again.' }, 429)
    }
    if (err instanceof Anthropic.AuthenticationError) {
      return json({ error: 'Anthropic rejected the API key on this project.' }, 401)
    }
    if (err instanceof Anthropic.APIError) {
      return json({ error: `Anthropic returned ${err.status}: ${err.message}` }, 502)
    }
    return json({ error: String(err instanceof Error ? err.message : err) }, 500)
  }
})
