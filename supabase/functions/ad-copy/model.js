import Anthropic from "npm:@anthropic-ai/sdk";
import { z } from "npm:zod";
import { zodOutputFormat } from "npm:@anthropic-ai/sdk/helpers/zod";
//#region supabase/functions/_shared/offerFacts.js
/** The columns this reads, for the select in each loader. */
const OFFER_INTAKE_COLUMNS = "cta_offering,offer_headline,offer_fine_print,guarantee,current_offers_guarantees,financing_available,financing_answer";
const OFFER_SHEET_COLUMNS = "offers_ok_to_advertise,offers_never_run,financing_available,financing_provider,financing_terms,financing_min_job,financing_disclaimer,answers";
const OFFER_ROW_COLUMNS = "kind,name,terms,price,starts_on,ends_on,ok_to_advertise,client_ok";
const N = {
	okInAds: 59,
	neverRun: 60,
	provider: 68,
	terms: 69,
	minJob: 70,
	disclaimer: 72
};
const WARRANTY_ONLY = /^(parts|labor|labour|manufacturer|satisfaction|none)(\s*,\s*(parts|labor|labour|manufacturer|satisfaction|none))*\.?$/i;
/** Any answer as one line of text: a string, a list of chips, or a small group. */
function textOf(v) {
	if (v === null || v === void 0) return "";
	if (Array.isArray(v)) return v.map(textOf).filter(Boolean).join(", ");
	if (typeof v === "object") return Object.values(v).map(textOf).filter(Boolean).join(", ");
	return String(v);
}
const clean = (v) => textOf(v).replace(/\s+/g, " ").trim();
/** A call-sheet answer: the team's confirmed column first, else what the client wrote on the form. */
function sheetAnswer(sheet, column, n) {
	const confirmed = clean(sheet?.[column]);
	if (confirmed) return confirmed;
	const raw = sheet?.answers?.[String(n)];
	return clean(raw && typeof raw === "object" && !Array.isArray(raw) && "value" in raw ? raw.value : raw);
}
/** "ok", "not_in_ads", "none" or "" from question 3.5, in whichever words it was saved. */
function okInAdsOf(words) {
	const w = String(words || "").toLowerCase();
	if (!w) return "";
	if (/do not|don't|not on ads|not in ads/.test(w)) return "not_in_ads";
	if (/^none\b|none right now|no offers/.test(w)) return "none";
	return "ok";
}
const specialWords = (s) => `${[s.name, s.terms].filter(Boolean).join(": ")}${s.ends_on ? ` (ends ${s.ends_on})` : ""}`;
/**
* The offers on file for one client.
*
* intake: the onboarding_intake row. sheet: the client_call_sheet row (with
* answers). offers: client_offers rows. today: 'YYYY-MM-DD', so a special
* past its end date is left out.
*/
function offerFacts({ intake = {}, sheet = {}, offers = [], today = "" } = {}) {
	const i = intake || {};
	const day = String(today || "").slice(0, 10);
	const main = clean(i.cta_offering);
	const headline = clean(i.offer_headline);
	const okInAds = okInAdsOf(sheetAnswer(sheet, "offers_ok_to_advertise", N.okInAds));
	const specials = (Array.isArray(offers) ? offers : []).filter((r) => r && (r.kind || "special") !== "membership").map((r) => ({
		name: clean(r.name),
		terms: clean(r.terms) || clean(r.price),
		ends_on: r.ends_on ? String(r.ends_on).slice(0, 10) : "",
		ok: r.ok_to_advertise,
		client_ok: r.client_ok
	})).filter((r) => r.name || r.terms).filter((r) => !r.ends_on || !day || r.ends_on >= day).filter((r) => r.ok === true || r.ok !== false && r.client_ok !== false && okInAds !== "not_in_ads" && okInAds !== "none").map(({ name, terms, ends_on }) => ({
		name,
		terms,
		ends_on
	}));
	const legacy = clean(i.current_offers_guarantees);
	const legacyIsOffer = legacy && !WARRANTY_ONLY.test(legacy);
	const offer = (headline && main ? main.toLowerCase().includes(headline.toLowerCase()) ? main : `${headline} (in their words: ${main})` : headline || main) || (specials[0] ? specialWords(specials[0]) : "") || (legacyIsOffer ? legacy : "");
	const answer = clean(i.financing_answer).toLowerCase();
	const confirmedFinancing = typeof sheet?.financing_available === "boolean" ? sheet.financing_available : null;
	const available = confirmedFinancing !== null ? confirmedFinancing : i.financing_available === true || answer === "yes" ? true : i.financing_available === false || answer === "no" ? false : null;
	return {
		offer,
		smallPrint: clean(i.offer_fine_print),
		specials,
		okInAds,
		neverRun: sheetAnswer(sheet, "offers_never_run", N.neverRun),
		guarantee: clean(i.guarantee),
		warranties: legacy && legacy !== offer ? legacy : "",
		financing: {
			available,
			provider: sheetAnswer(sheet, "financing_provider", N.provider),
			terms: sheetAnswer(sheet, "financing_terms", N.terms),
			minJob: sheetAnswer(sheet, "financing_min_job", N.minJob),
			disclaimer: sheetAnswer(sheet, "financing_disclaimer", N.disclaimer)
		},
		has: Boolean(offer || specials.length)
	};
}
/** Financing as one line a writer can act on. */
function financingWords(f) {
	if (!f || f.available === null || f.available === void 0) return "";
	if (f.available === false) return "No. Never mention financing, payments or nothing down.";
	return [
		`Yes. ${f.terms ? `Advertise it as: ${f.terms}` : "Say low monthly payments (no monthly figure is on file, so never give one)"}`,
		f.provider ? `through ${f.provider}` : "",
		f.minJob ? `minimum job ${f.minJob}` : ""
	].filter(Boolean).join(", ").concat(f.disclaimer ? `. Required disclaimer: ${f.disclaimer}` : "");
}
/** The offers as labelled lines, [label, value], empty ones left out. */
function offerLines(facts) {
	const f = facts || {};
	return [
		["The offer to run", f.offer],
		["Small print on the offer", f.smallPrint],
		["Specials running now (OK to advertise)", (f.specials || []).map(specialWords).join("; ")],
		["Offers they never want run (never write these)", f.neverRun],
		["Guarantee", f.guarantee],
		["Warranties", f.warranties],
		["Financing", financingWords(f.financing)]
	].filter(([, v]) => String(v || "").trim());
}
//#endregion
//#region supabase/functions/ad-copy/index.ts
const MODEL = "claude-opus-5";
const MAX_TOKENS = 16e3;
const FIELDS = [
	"badge",
	"hook",
	"offerAmount",
	"offerDetail",
	"subhead",
	"proof",
	"primaryText",
	"headline",
	"description"
];
const FEED_FIELDS = [
	"primaryText",
	"headline",
	"description"
];
const Suggestion = z.object({
	field: z.enum(FIELDS),
	value: z.string(),
	why: z.string()
});
const Reply = z.object({
	note: z.string(),
	options: z.array(Suggestion)
});
const Change = z.object({
	field: z.enum(FIELDS),
	value: z.string()
});
const Applied = z.object({
	note: z.string(),
	changes: z.array(Change)
});
const Variation = z.object({
	angle: z.string(),
	primaryText: z.string(),
	headline: z.string(),
	description: z.string(),
	fromClip: z.string()
});
const Variations = z.object({
	note: z.string(),
	variations: z.array(Variation)
});
const TextOptions = z.object({
	note: z.string(),
	primaryTexts: z.array(z.string()),
	headlines: z.array(z.string()),
	descriptions: z.array(z.string())
});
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
Write finished copy, not options: a person edits it, they do not assemble it.`;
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
meant and say which you took in the note.`;
const OPTIONS_INTRO = `You rewrite copy for a single home services ad that someone is
building right now in an ad studio. You are given every slot's current value
and an instruction about what to improve.

Return OPTIONS, never a finished ad. Each option is one field and one new value,
and a human clicks the ones they want. Give three options for a field they asked
about, so there is a real choice. Only touch other fields when the instruction
clearly covers them, or when leaving one alone would make the clicked option
read wrong.`;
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
picks one and can edit it, so write finished copy, not options.`;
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
suggest what you can honestly write instead.`;
const SYSTEM = `${OPTIONS_INTRO}\n\n${RULES}`;
const VARIATIONS_SYSTEM = `${VARIATIONS_INTRO}\n\n${RULES}`;
const TEXT_OPTIONS_SYSTEM = `${TEXT_OPTIONS_INTRO}\n\n${RULES}`;
function json(body, status = 200) {
	return new Response(JSON.stringify(body), {
		status,
		headers: {
			"Content-Type": "application/json",
			"Access-Control-Allow-Origin": "*",
			"Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type"
		}
	});
}
Deno.serve(async (req) => {
	if (req.method === "OPTIONS") return json({}, 200);
	const apiKey = Deno.env.get("ANTHROPIC_API_KEY");
	if (!apiKey) return json({ error: "ANTHROPIC_API_KEY is not set on this project. Add it under Project Settings > Edge Functions > Secrets." }, 500);
	let body;
	try {
		body = await req.json();
	} catch {
		return json({ error: "Expected a JSON body." }, 400);
	}
	const instruction = String(body.instruction || "").trim();
	if (!instruction) return json({ error: "Say what you want changed." }, 400);
	const current = body.current && typeof body.current === "object" ? body.current : {};
	const slots = FIELDS.map((f) => `${f}: ${String(current[f] ?? "").trim() || "(empty)"}`).join("\n");
	let offerRows = [];
	try {
		const clientId = String(body.client_id || "");
		if (/^[0-9a-f-]{36}$/i.test(clientId)) {
			const supabaseUrl = Deno.env.get("SUPABASE_URL");
			const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
			const read = async (path) => {
				const res = await fetch(`${supabaseUrl}/rest/v1/${path}`, { headers: {
					apikey: serviceKey,
					Authorization: `Bearer ${serviceKey}`
				} });
				if (!res.ok) throw new Error(`read ${res.status}`);
				return await res.json();
			};
			const [intakeRows, sheetRows, offerRowsRead] = await Promise.all([
				read(`onboarding_intake?select=${OFFER_INTAKE_COLUMNS}&client_id=eq.${clientId}&limit=1`),
				read(`client_call_sheet?select=${OFFER_SHEET_COLUMNS}&client_id=eq.${clientId}&limit=1`),
				read(`client_offers?select=${OFFER_ROW_COLUMNS}&client_id=eq.${clientId}`)
			]);
			const today = (/* @__PURE__ */ new Date()).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
			offerRows = offerLines(offerFacts({
				intake: intakeRows[0] || {},
				sheet: sheetRows[0] || {},
				offers: offerRowsRead,
				today
			}));
		}
	} catch {
		offerRows = [];
	}
	const facts = [
		["Business", body.client_name],
		["Trade", body.industry],
		["Area served", body.market || body.service_area],
		["Services", body.services],
		...offerRows.length ? offerRows : [
			["The offer to run", body.offer],
			["Guarantee", body.guarantee],
			["Their offer to get people to call", body.cta_label]
		],
		["Typical price range", body.price_range],
		["Why people choose them", body.why_choose],
		["Their best customer", body.ideal_customer]
	];
	const videoAbout = String(body.about || "").trim().slice(0, 2e3);
	const transcript = String(body.transcript || "").trim().slice(0, 6e3);
	const about = facts.map(([label, value]) => [label, String(value ?? "").trim()]).filter(([, value]) => value).map(([label, value]) => `${label}: ${value.slice(0, 400)}`).join("\n");
	const avoid = String(body.words_to_avoid || "").trim();
	const isVideo = body.medium === "video";
	const imageUrl = String(body.image_url || "").trim();
	const ownBucket = `${Deno.env.get("SUPABASE_URL") || ""}/storage/v1/object/public/`;
	const adImage = !isVideo && imageUrl && ownBucket.length > 40 && imageUrl.startsWith(ownBucket) ? imageUrl : "";
	const withImage = (text) => adImage ? [{
		type: "image",
		source: {
			type: "url",
			url: adImage
		}
	}, {
		type: "text",
		text
	}] : text;
	const imageRule = adImage ? "THE AD ITSELF IS ATTACHED ABOVE. Read the offer, the headline, any price, date, rating, guarantee or town painted on it and write to match it exactly: the picture outranks the ad's name and the slots listed below, and nothing the picture does not say and the facts do not give is added.\n\n" : "";
	let learnings = "";
	try {
		const supabaseUrl = Deno.env.get("SUPABASE_URL");
		const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
		const clientId = String(body.client_id || "");
		const filter = /^[0-9a-f-]{36}$/i.test(clientId) ? `or=(scope.eq.account,client_id.eq.${clientId})` : "scope=eq.account";
		const rows = await (await fetch(`${supabaseUrl}/rest/v1/ad_learnings?select=scope,kind,sort_order,headline&${filter}&order=scope.desc,sort_order.asc`, { headers: {
			apikey: serviceKey,
			Authorization: `Bearer ${serviceKey}`
		} })).json();
		if (Array.isArray(rows) && rows.length) {
			const mine = rows.filter((r) => r.scope === "client").map((r) => `- ${r.headline}`);
			const acct = rows.filter((r) => r.scope === "account").map((r) => `- ${r.headline}`);
			learnings = "WHAT OUR OWN DATA SAYS (recomputed nightly; newer than every rule above, and it wins):\n" + (mine.length ? `THIS CLIENT:\n${mine.join("\n")}\n` : "") + (acct.length ? `ACROSS THE AGENCY:\n${acct.join("\n")}` : "");
		}
	} catch {}
	const videoContext = `${videoAbout ? `${isVideo ? "WHAT THIS VIDEO SHOWS, from the person building the ad" : "WHAT THIS AD IS FOR, from the person who dropped it in"}:\n"""\n${videoAbout}\n"""\n\n` : ""}${transcript ? `WHAT IS SAID IN THE VIDEO (machine transcript of the audio):\n"""\n${transcript}\n"""\n\n` : ""}`;
	try {
		const client = new Anthropic({ apiKey });
		const parse = async (params) => {
			try {
				return await client.messages.parse(params);
			} catch (err) {
				if (adImage && err instanceof Anthropic.APIError && /image/i.test(String(err.message))) {
					const messages = params.messages.map((m) => ({
						...m,
						content: Array.isArray(m.content) ? m.content.filter((b) => b.type !== "image") : m.content
					}));
					return await client.messages.parse({
						...params,
						messages
					});
				}
				throw err;
			}
		};
		if (body.mode === "text_options") {
			const plain = body.emojis === false;
			const out = (await parse({
				model: MODEL,
				max_tokens: MAX_TOKENS,
				thinking: { type: "adaptive" },
				system: [{
					type: "text",
					text: TEXT_OPTIONS_SYSTEM,
					cache_control: { type: "ephemeral" }
				}],
				output_config: { format: zodOutputFormat(TextOptions, "ad_text_options") },
				messages: [{
					role: "user",
					content: withImage(`${about ? `${about}\n\n` : ""}` + videoContext + `${isVideo ? "THIS AD IS A VIDEO. There is no image and no artboard: the three lists go beside the clip in the feed.\n\n" : "THIS AD IS AN IMAGE and the painted words (badge, hook, offer, subhead, proof) are final. The three lists go beside the image in the feed, and the first line of each primary text carries the offer on its own.\n\n"}` + imageRule + `${avoid ? `Never use these words or phrases: ${avoid.slice(0, 300)}\n\n` : ""}${learnings ? `${learnings}\n\n` : ""}${plain ? "Write the plain style: no emoji anywhere, the checklist lines start with a dash.\n\n" : ""}The ad as it stands (may be empty):\n${isVideo ? FEED_FIELDS.map((f) => `${f}: ${String(current[f] ?? "").trim() || "(empty)"}`).join("\n") : slots}\n\nWhat I want: ${instruction}`)
				}]
			})).parsed_output;
			if (!out) return json({ error: "Claude replied but not in a shape the publish screen could read. Try again." }, 502);
			const three = (list) => list.map((s) => String(s || "").trim()).filter(Boolean).slice(0, 3);
			return json({
				note: out.note,
				primaryTexts: three(out.primaryTexts),
				headlines: three(out.headlines),
				descriptions: three(out.descriptions)
			});
		}
		if (body.mode === "variations") {
			const out = (await client.messages.parse({
				model: MODEL,
				max_tokens: MAX_TOKENS,
				thinking: { type: "adaptive" },
				system: [{
					type: "text",
					text: VARIATIONS_SYSTEM,
					cache_control: { type: "ephemeral" }
				}],
				output_config: { format: zodOutputFormat(Variations, "ad_copy_variations") },
				messages: [{
					role: "user",
					content: `${about ? `${about}\n\n` : ""}` + videoContext + `${avoid ? `Never use these words or phrases: ${avoid.slice(0, 300)}\n\n` : ""}${learnings ? `${learnings}\n\n` : ""}The copy as it stands (may be empty):\n${FEED_FIELDS.map((f) => `${f}: ${String(current[f] ?? "").trim() || "(empty)"}`).join("\n")}\n\nWhat I want: ${instruction}`
				}]
			})).parsed_output;
			if (!out) return json({ error: "Claude replied but not in a shape the publish screen could read. Try again." }, 502);
			return json({
				note: out.note,
				variations: out.variations.slice(0, 3)
			});
		}
		if (body.mode === "apply") {
			const out = (await client.messages.parse({
				model: MODEL,
				max_tokens: MAX_TOKENS,
				thinking: { type: "adaptive" },
				system: [{
					type: "text",
					text: APPLY_SYSTEM,
					cache_control: { type: "ephemeral" }
				}],
				output_config: { format: zodOutputFormat(Applied, "ad_copy_changes") },
				messages: [{
					role: "user",
					content: `${about ? `${about}\n\n` : ""}${avoid ? `Never use these words or phrases: ${avoid.slice(0, 300)}\n\n` : ""}The ad as it stands:\n${slots}\n\nThe owner's note under this ad: "${instruction.slice(0, 1e3)}"`
				}]
			})).parsed_output;
			if (!out) return json({ error: "Claude replied but not in a shape the studio could read. Try again." }, 502);
			return json({
				note: out.note,
				changes: out.changes.filter((c) => FIELDS.includes(c.field))
			});
		}
		const parsed = (await parse({
			model: MODEL,
			max_tokens: MAX_TOKENS,
			thinking: { type: "adaptive" },
			system: [{
				type: "text",
				text: SYSTEM,
				cache_control: { type: "ephemeral" }
			}],
			output_config: { format: zodOutputFormat(Reply, "ad_copy_options") },
			messages: [{
				role: "user",
				content: withImage(`${about ? `${about}\n\n` : ""}` + videoContext + `${isVideo ? "THIS AD IS A VIDEO. There is no image and no artboard: write only primaryText, headline and description.\n\n" : ""}` + imageRule + `${avoid ? `Never use these words or phrases: ${avoid.slice(0, 300)}\n\n` : ""}${learnings ? `${learnings}\n\n` : ""}The ad as it stands:\n${slots}\n\nWhat I want: ${instruction}`)
			}]
		})).parsed_output;
		if (!parsed) return json({ error: "Claude replied but not in a shape the studio could read. Try asking again." }, 502);
		return json({
			note: parsed.note,
			options: parsed.options.filter((o) => (isVideo ? FEED_FIELDS : FIELDS).includes(o.field))
		});
	} catch (err) {
		if (err instanceof Anthropic.RateLimitError) return json({ error: "Rate limited by Anthropic. Give it a few seconds and try again." }, 429);
		if (err instanceof Anthropic.AuthenticationError) return json({ error: "Anthropic rejected the API key on this project." }, 401);
		if (err instanceof Anthropic.APIError) return json({ error: `Anthropic returned ${err.status}: ${err.message}` }, 502);
		return json({ error: String(err instanceof Error ? err.message : err) }, 500);
	}
});
//#endregion
