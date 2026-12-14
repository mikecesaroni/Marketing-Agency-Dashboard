import Anthropic from "npm:@anthropic-ai/sdk";
//#region supabase/functions/_shared/scriptStudio.js
const TOPICS = [
	{
		key: "season",
		label: "This month’s offer",
		hint: "the deal you are running right now, or the one the season calls for",
		recipe: "HOOK (a deadline, a local call-out or the offer itself) > OFFER with the company name in it > WHY NOW (the weather, the date, what breaks this month) > PROOF > WHO + ASK"
	},
	{
		key: "problem",
		label: "A problem I fix every week",
		hint: "the call you get most this time of year, and what you do about it",
		recipe: "HOOK (the symptom they have right now) > OFFER (the free or fixed-price visit that finds it) > WHY (what causes it, what it costs if it is left) > PROOF > WHO + ASK"
	},
	{
		key: "owner",
		label: "Meet the owner",
		hint: "who you are, how long you have done this, what you refuse to do",
		recipe: "HOOK (owner plain, or the thing you refuse to do) > OFFER (what calling you gets them this month) > WHY (how you work: you show up, no upsell, the guarantee) > WHO + ASK. Trust alone does not bring leads; it still ends on the offer."
	},
	{
		key: "review",
		label: "A happy customer",
		hint: "a real review or a real job, told like a story",
		recipe: "HOOK (the story first: the job in one line) > OFFER > WHY (what was wrong, what you did, what changed for them) > WHO + ASK. Only a job or a review that is on file or that the owner adds."
	},
	{
		key: "before_after",
		label: "Before and after",
		hint: "the old unit out, the new one in, what changed for the family",
		recipe: "HOOK (the result) > OFFER (on a replacement: the monthly number when financing is on file) > WHY (what was wrong before, what you did) > PROOF > WHO + ASK"
	},
	{
		key: "tip",
		label: "A quick tip",
		hint: "one thing a homeowner can check or do this month",
		recipe: "HOOK (educate first: \"three noises a furnace makes\") > a short tease of the offer (\"and if you hear one, my check this month is free\") > the tip, as steps > OFFER in full > WHO + ASK"
	},
	{
		key: "faq",
		label: "A question I always get",
		hint: "answer it once, on camera, the way you do on the phone",
		recipe: "HOOK (the question, the way they ask it) > the straight answer, with the offer inside it > WHY > WHO + ASK"
	},
	{
		key: "emergency",
		label: "When it breaks",
		hint: "no heat, no AC, a leak: how fast you come and what happens on the visit",
		recipe: "HOOK (the symptom and the clock: no heat tonight) > OFFER (how fast you come, what the visit costs or that it comes off the repair) > WHY (what happens on the visit) > PROOF > WHO + ASK. No discount on an emergency: speed is the offer."
	},
	{
		key: "plan",
		label: "Tune-up or plan",
		hint: "what is included, what it costs, what it prevents",
		recipe: "HOOK (offer first: the tune-up price, or what it prevents) > what is included, in plain words > WHY NOW (the season) > PROOF > WHO + ASK"
	},
	{
		key: "objection",
		label: "Why we cost what we cost",
		hint: "meet the price worry head on and answer it",
		recipe: "HOOK (contrarian: \"I am not the cheapest, and here is why\") > the answer > OFFER (the monthly number or the guarantee that makes the price easy) > WHO + ASK"
	}
];
const LENGTHS = [
	{
		key: "15",
		label: "15 seconds",
		hint: "one point, fast",
		seconds: 15
	},
	{
		key: "30",
		label: "30 seconds",
		hint: "the sweet spot",
		seconds: 30
	},
	{
		key: "60",
		label: "60 seconds",
		hint: "room for a story",
		seconds: 60
	}
];
const SPEAKERS = [
	{
		key: "owner",
		label: "Just me, talking to the camera"
	},
	{
		key: "tech",
		label: "Me and a tech, on a job"
	},
	{
		key: "voiceover",
		label: "My voice over clips of the work"
	}
];
const SETTINGS = [
	{
		key: "truck",
		label: "In the truck"
	},
	{
		key: "job",
		label: "At a job"
	},
	{
		key: "shop",
		label: "In the shop or office"
	},
	{
		key: "home",
		label: "At a customer’s home"
	}
];
const TONES = [
	{
		key: "straight",
		label: "Straight talk"
	},
	{
		key: "friendly",
		label: "Friendly neighbour"
	},
	{
		key: "funny",
		label: "A little funny"
	}
];
/** One-tap changes to a script that is already written. */
const CHANGES = [
	{
		key: "shorter",
		label: "Shorter",
		ask: "Make it shorter: cut it to about two thirds of the words, keep the hook and the call to action, lose the weakest line."
	},
	{
		key: "punchier",
		label: "Punchier",
		ask: "Make it punchier: shorter sentences, a sharper first line, one strong verb per line, no throat-clearing."
	},
	{
		key: "casual",
		label: "More casual",
		ask: "Make it more casual: the way the owner would say it to a neighbour over the fence. Contractions, plain words, no sales voice."
	},
	{
		key: "like_me",
		label: "More like how I talk",
		ask: "Rewrite it in the owner’s own voice, matching HOW THEY TALK below as closely as the facts allow: their words, their rhythm, their sign-off."
	},
	{
		key: "angle",
		label: "Different angle",
		ask: "Same topic, a different angle: open on a different hook and build the script around a different reason to call. Do not reuse the first line."
	},
	{
		key: "offer",
		label: "Lead with the offer",
		ask: "Put the offer in the first line and make the whole script about why it is on now and what it is worth. Real prices only."
	}
];
const STATUSES = [
	"new",
	"saved",
	"filmed",
	"archived"
];
const lengthOf = (key) => LENGTHS.find((l) => l.key === String(key)) || LENGTHS[1];
const labelOf = (list, key, fallback = "") => list.find((x) => x.key === key)?.label || fallback;
function wordCount(text) {
	return String(text || "").trim().split(/\s+/).filter(Boolean).length;
}
/** About how long the spoken lines take, in seconds. */
function secondsFor(lines) {
	const words = (Array.isArray(lines) ? lines : []).reduce((n, l) => n + wordCount(l?.say), 0);
	return Math.max(3, Math.round(words / 3));
}
/** The hook in a WC ad name: "WC_Fall | 2026-09-20 | Furnace tune-up" is "Furnace tune-up". */
function hookFromAdName(name) {
	const parts = String(name || "").split("|").map((s) => s.trim()).filter(Boolean);
	const last = parts[parts.length - 1] || "";
	if (parts.length >= 2 && last) return last;
	return String(name || "").replace(/^WC_/, "").trim();
}
/** ad_daily rows into one row per ad, most leads first. */
function aggregateAds(rows) {
	const by = /* @__PURE__ */ new Map();
	for (const r of rows || []) {
		const key = r.ad_id || r.ad_name;
		if (!key) continue;
		const b = by.get(key) || {
			ad_id: r.ad_id || "",
			name: r.ad_name || "",
			leads: 0,
			spend: 0
		};
		b.leads += Number(r.leads) || 0;
		b.spend += Number(r.spend) || 0;
		if (!b.name && r.ad_name) b.name = r.ad_name;
		by.set(key, b);
	}
	return [...by.values()].sort((a, b) => b.leads - a.leads || a.spend - b.spend);
}
const money = (n) => `$${Math.round(Number(n) || 0).toLocaleString("en-US")}`;
/**
* Up to four plain lines a client can read about their own ads: the ads
* that brought leads (with the hook from the ad name), and the jobs they
* told us were booked. `ads` is aggregateAds() output; `weeks` is the
* weekly reports with their answers.
*/
function workingLines({ ads = [], weeks = [], days = 90 } = {}) {
	const out = [];
	const withLeads = ads.filter((a) => a.leads > 0).slice(0, 3);
	for (const a of withLeads) {
		const hook = hookFromAdName(a.name) || "that";
		const cpl = a.leads > 0 && a.spend > 0 ? `, about ${money(a.spend / a.leads)} each` : "";
		out.push({
			kind: "ad",
			hook,
			text: `Your “${hook}” ad brought ${Math.round(a.leads)} lead${Math.round(a.leads) === 1 ? "" : "s"} in the last ${days} days${cpl}.`
		});
	}
	const booked = (weeks || []).filter((w) => Number(w.jobs_booked) > 0);
	if (booked.length) {
		const jobs = booked.reduce((n, w) => n + Number(w.jobs_booked), 0);
		const revenue = booked.reduce((n, w) => n + (Number(w.revenue) || 0), 0);
		out.push({
			kind: "jobs",
			text: `You told us ${jobs} job${jobs === 1 ? " was" : "s were"} booked from the ads over ${booked.length} week${booked.length === 1 ? "" : "s"}${revenue > 0 ? `, worth about ${money(revenue)}` : ""}.`
		});
	}
	if (out.length === 0 && ads.length > 0) out.push({
		kind: "none",
		text: "Your ads are running. The first leads will show up here, and the scripts will lean on whatever brings them."
	});
	return out.slice(0, 4);
}
const val = (v) => {
	return String(v ?? "").trim() || "not on file";
};
const yesNo = (v) => v === true ? "yes" : v === false ? "no" : "not on file";
/** How the owner talks, as one block: the voice sheet and excerpts of their own videos. */
function voiceBlock(voice, transcripts = []) {
	const v = voice || {};
	const lines = [];
	if (v.goes_by) lines.push(`The owner goes by ${v.goes_by}.`);
	lines.push(`Speaks as ${v.person === "we" ? "\"we\" (the company)" : v.person === "i" ? "\"I\" (the owner)" : "\"I\" for the owner and \"we\" for the crew"}.`);
	lines.push(`Tone: ${labelOf(TONES, v.tone, "straight talk, friendly").toLowerCase()}.`);
	if (v.avoid) lines.push(`Words they never say: ${v.avoid}.`);
	if (v.sign_off) lines.push(`How they sign off: "${v.sign_off}".`);
	if (v.notes) lines.push(`Notes: ${v.notes}`);
	const samples = (transcripts || []).map((t) => String(t || "").trim()).filter(Boolean);
	if (samples.length) {
		lines.push("", "How they actually sound, from videos they have made (match the rhythm and the words, not the content):");
		for (const s of samples.slice(0, 4)) lines.push(`“${s.slice(0, 600)}${s.length > 600 ? "…" : ""}”`);
	}
	return lines.join("\n");
}
/**
* THE SCRIPT FRAMEWORK: every script writer in the CRM builds on it (the
* client's Script Studio and the chat's Refill and angle buttons). The five
* beats, the lengths, the offer every script carries, the three openers,
* then the hook playbook and our own results.
*/
const SCRIPT_FRAMEWORK = `=== THE SCRIPT FRAMEWORK: FIVE BEATS ===
Every script is built on these beats, in this order. The beat names are for you; the owner only says the words.
1. HOOK (0 to 3 seconds, one line, 14 words at most): stops the thumb. One of the hook patterns below. No greeting, no name, no company first.
2. OFFER (by second 10: the next line, or the one after): the reason to call now, in the owner's words, with the company name riding in it ("Right now at Express Home Services we're taking $1,000 off any new furnace"). The offer is the deal on file, a free visit, inspection or estimate, the monthly payment on a big job, or a rebate the company handles. A tip or a question script teases it here and says it in full before the ask.
3. WHY (the middle, one to three lines): why now and why it matters in their house: the weather, the date, the symptom, what it costs if it is left. Name the season or the weather.
4. PROOF (one line): the one fact that makes the owner believable: the years, the guarantee, that the owner shows up, a real job. A review count is a phrase inside a line, never the point of the script.
5. WHO + ASK (the last five seconds): the owner's own name in one breath if it has not come yet ("I'm Donat, I own Don Air Co"), then exactly what to do: tap the button under the video, or call the number on file. One ask, said once.

LENGTH, at about 3 spoken words a second:
- 15 seconds, about 45 words: HOOK, OFFER, ASK. Drop the proof before the offer.
- 30 seconds, about 90 words: all five beats. The default.
- 60 seconds, about 180 words: a story or steps in WHY, the offer by second 10 and again before the ask.

EVERY SCRIPT CARRIES AN OFFER. A trust, tip or story script still gives a reason to call now. If nothing is on file, the offer is what calling gets them (a straight answer on the phone, a written price before any work) and nothing more.

PRICE THE SMALL STUFF, FINANCE THE BIG STUFF: a tune-up, a drain or an inspection says its price or "free"; a replacement or an install says the monthly payment (financing on file), never the total; repairs with no fixed price say what the visit costs or that it comes off the repair. Emergencies sell speed, never a discount.

THREE OPENERS: the hook plus two other first lines, each on a different hook pattern and each able to run straight into line two. The owner films all three in one go, we cut three versions, and Meta tests them; the opener with the cheapest leads is next month's starting point.

=== THE HOOK: THE FIRST THREE SECONDS ===
Nearly half of what a video ad earns is decided in its first three seconds, and three quarters by second ten. A face on screen in the first two seconds and the point said out loud by second three is what stops the thumb. The score is hook rate (people who watch three seconds over people who saw it): under 30% means the hook is the problem, not the offer.

The rules:
1. The first line IS the hook. No greeting, no "hey guys", no company name first, no music before words. The owner is already mid-thought when the clip starts.
2. The company name rides in the offer line, inside the first ten seconds ("Right now at Don Air Co we are taking..."), and the owner's own name comes with the ask at the end ("I'm Donat, I own Don Air Co"). Who is talking matters; it never goes first, and it never pushes the offer back.
3. Name the viewer and the moment: their town, the time of year, the thing in their house right now. "Fort Myers, your AC has not had a day off since May" beats "Is your AC struggling?".
4. One idea per hook. Specific beats clever: a number, a date, a symptom, a dollar figure from real jobs, a street or a neighbourhood.
5. Face to the lens, standing by the truck or the system, the first word with energy. We burn captions in, so the line has to read as text too: short enough to read in three seconds.
6. Never manufacture fear or a number. A cost-of-waiting hook needs a real figure from real jobs; "licensed and insured" is as far as credentials go.
7. SAY THE MONTHLY PAYMENT. When the company offers financing, every script that sells a replacement, an install or any big job says it out loud, in the owner's words: "low monthly payments", "nothing down" when that is true, and the real monthly figure when one is on file ("a new AC from \$89 a month"). The monthly payment IS the offer on a big job, never the total: it takes the price objection away before it forms, and it is the line a homeowner repeats to their spouse. Put it in the hook or in the offer line, not buried at the end. Never invent a monthly figure; with none on file, "low monthly payments" is the line. Never promise financing a company does not offer.

The patterns (one per script; a batch of three uses three different patterns, not one pattern three ways):
- LOCAL CALL-OUT: "Austin homeowners, the first cold front lands Thursday."
- SYMPTOM: "If the AC runs all day and the house still feels sticky, that is not your thermostat."
- THE QUESTION THEY ARE ALREADY ASKING: "Fix it a third time, or replace it?"
- COST OF WAITING (real numbers only): "The \$300 repair in June became a \$7,800 system in August. Here is how to tell which one you have."
- THE MISTAKE: "The biggest mistake I see in Naples is running the AC on a clogged filter into November."
- BOLD OR CONTRARIAN: "Most tune-ups are a waste of money. Here is the one part of one that is not."
- OWNER, PLAIN: "I am the guy who shows up. Not a call center, not a salesman in a company shirt."
- DEADLINE: "Three weeks to Thanksgiving. That is the week the furnace quits."
- PROOF FIRST: "Forty-one five-star reviews in Burnet, and every one of them is a repair we did not oversell."
- OFFER FIRST (price the small stuff): "\$79 gets me to your door, and it comes off the bill if we do the work."
- THE MONTHLY NUMBER (finance the big stuff; financing on file): "A new furnace for less than your phone bill. Eighty-nine a month, nothing down, and it is in before the first freeze."
- STORY: "Last Tuesday a lady in Plano had been told she needed a new system. She needed a \$40 capacitor."
- EDUCATE FIRST: "Three noises a furnace makes before it dies."

What kills a hook: "Hi, I'm ... from ...", "Are you looking for a reliable company?", anything a renter would scroll past, a slow walk-up, the logo, a question with an obvious yes.

=== WHAT OUR OWN VIDEOS SAY (38 owner videos we ran, \$6,237, 91 leads, read December 2026) ===
These are this agency's own numbers, cost per lead, and they outrank general advice:
- The offer said inside the first 30 words: \$52 a lead. Later or never: \$81.
- Financing or a monthly payment said: \$49. Not said: \$84.
- "Free" said (a free estimate, inspection or visit): \$59. Not said: \$91.
- The season or the weather named: \$59. Not named: \$78.
- Opening on a greeting ("Hey guys, Evan here"): \$152 a lead. Never open on one.
- The owner's name in the first breath did not help (\$106 against \$64), so the company name rides in the offer line and the owner's name comes with the ask.
- Reviews mentioned: more clicks (4.7% against 2.9%) but dearer leads (\$97 against \$57). Clicks are not the score; cost per lead is. Proof supports the offer, it never replaces it.
- Opening on a question did no better or worse than a statement, and 80 or 130 words for 30 seconds made no difference either. What moved the cost was the offer, the money and the moment, said early.`;
/** Words that make a line an offer: a deal, a price, free, the monthly payment, a rebate. */
const OFFER_RE = /\b(free|no charge|financ\w*|a month|per month|monthly|payments?|nothing down|zero down|no money down|rebates?|discount)\b|\$\s?\d|\b\d+\s?(%|percent)\s?off\b|\b(dollars?|hundred|thousand) off\b|\boff (any|a|your|every|the|all)\b/i;
const FINANCE_RE = /\b(financ\w*|a month|per month|monthly|payments?|nothing down|zero down|no money down)\b/i;
const BIG_JOB_RE = /\b(replace\w*|new (system|unit|furnace|ac|a\/c|air conditioner|heat pump|boiler|water heater|roof|tankless)|install\w*)\b/i;
const GREETING_RE = /^\W*(hey|hi|hello|howdy|what'?s up|good (morning|afternoon|evening)|welcome|my name is)\b/i;
const MARKETING_RE = /\b(unlock|elevate|seamless|premier|hassle[- ]free|top[- ]notch|state[- ]of[- ]the[- ]art|one[- ]stop)\b/i;
const ID_RE = /\b(licen[cs]e|registration|policy|lic\.?)\s*(number|no\.?|#)\s*[\w-]*\d|#\s?\d{4,}/i;
const digitsOnly = (s) => String(s).replace(/[,\s]/g, "").replace(/\.0+$/, "");
const SMALL_NUMBERS = {
	one: 1,
	two: 2,
	three: 3,
	four: 4,
	five: 5,
	six: 6,
	seven: 7,
	eight: 8,
	nine: 9,
	ten: 10,
	eleven: 11,
	twelve: 12,
	thirteen: 13,
	fourteen: 14,
	fifteen: 15,
	sixteen: 16,
	seventeen: 17,
	eighteen: 18,
	nineteen: 19
};
const TENS = {
	twenty: 20,
	thirty: 30,
	forty: 40,
	fifty: 50,
	sixty: 60,
	seventy: 70,
	eighty: 80,
	ninety: 90
};
const NUMBER_WORD = `(?:${[
	...Object.keys(SMALL_NUMBERS),
	...Object.keys(TENS),
	"hundred",
	"thousand"
].join("|")})`;
/** "a hundred and forty nine" is 149, "fifteen hundred" 1500, "two thousand five hundred" 2500; null when it is not a number. */
function spelledNumber(phrase) {
	let total = 0;
	let cur = 0;
	let any = false;
	for (const w of String(phrase || "").toLowerCase().split(/[\s-]+/).filter(Boolean)) {
		if (w === "and") continue;
		if (w === "a" && !any) {
			cur = 1;
			continue;
		}
		if (w in SMALL_NUMBERS) {
			cur += SMALL_NUMBERS[w];
			any = true;
		} else if (w in TENS) {
			cur += TENS[w];
			any = true;
		} else if (w === "hundred") {
			cur = (cur || 1) * 100;
			any = true;
		} else if (w === "thousand") {
			total += (cur || 1) * 1e3;
			cur = 0;
			any = true;
		} else return null;
	}
	return any ? total + cur : null;
}
const SPELLED_MONEY_RE = new RegExp(`\\b((?:a\\s+)?${NUMBER_WORD}(?:[\\s-]+(?:and\\s+)?${NUMBER_WORD})*)\\s+(dollars|bucks|a month|off)\\b`, "gi");
const TENURE_RE = new RegExp(`\\b(\\d+|${NUMBER_WORD}(?:[\\s-]+${NUMBER_WORD})*)\\+?\\s+years?\\s+(in business|of experience|experience|serving|across|doing this|in the trade)`, "gi");
/**
* A script against the framework, before the owner sees it. Returns
* [{ code, text, hard }]; a hard one makes the Studio ask for one repair.
*
* opts: { intake, website, extra, offers, offerOnFile, financing, topic, seconds, only }
*   offers / offerOnFile / financing: the form's offer answers as the
*     offer facts read them (../_shared/offerFacts.js): their text counts as
*     on file, and financing is the team's confirmed answer when there is one.
*   intake / website / extra: the facts a number may come from (what the
*     owner typed counts as a fact; the season notes do not).
*   seconds: the length asked for. only: a list of codes to run (a
*     one-tap change runs only the safety checks, so an owner who asked
*     for no price is not argued with).
*/
function checkScript(script, opts = {}) {
	const s = stripScript(script);
	const i = opts.intake || {};
	const said = s.lines.map((l) => l.say);
	const all = said.join(" ");
	const words = all.split(/\s+/).filter(Boolean);
	const first = said[0] || "";
	const out = [];
	const want = (code) => !opts.only || opts.only.includes(code);
	const add = (code, text, hard = true) => want(code) && out.push({
		code,
		text,
		hard
	});
	if (GREETING_RE.test(first)) add("greeting", "The first line opens on a greeting or a name. Open mid-thought on the hook; a greeting first ran $152 a lead in our videos.");
	const owner = String(i.owner_name || "").trim().split(/\s+/)[0].toLowerCase().replace(/[^a-z'-]/g, "");
	const company = String(i.business_name || "").trim().toLowerCase().slice(0, 12);
	const head = first.split(/\s+/).slice(0, 6).join(" ").toLowerCase();
	if (owner && new RegExp(`\\b(i'?m|i am|this is)\\s+${owner}\\b`).test(head) || company.length >= 4 && head.includes(company)) add("name_first", "The first line leads with the owner or the company. The company name goes in the offer line and the owner's name with the ask.");
	if (wordCount(first) > 14) add("long_hook", `The hook is ${wordCount(first)} words. Keep it to 14 at most so it reads in three seconds.`);
	const financed = opts.financing === true || opts.financing === false ? opts.financing : i.financing_available === true;
	if (Boolean(opts.offerOnFile || i.cta_offering || i.current_offers_guarantees || i.offer_headline || financed === true || OFFER_RE.test(String(opts.website || "")))) if (!OFFER_RE.test(all)) add("no_offer", "There is no offer in it. Every script carries one: the deal on file, a free visit, the monthly payment or the rebate.");
	else {
		const window = Math.max(30, Math.ceil(words.length * .35));
		if (!OFFER_RE.test(words.slice(0, window).join(" "))) add("late_offer", `The offer comes after the first ${window} words. Say it by second ten, in line two or three: offers said in the first 30 words ran $52 a lead against $81.`);
	}
	if (financed === true && (BIG_JOB_RE.test(all) || ["before_after", "objection"].includes(opts.topic)) && !FINANCE_RE.test(all)) add("no_financing", "It sells a replacement or an install and never says the monthly payment. Financing is on file: say low monthly payments (and the real monthly number when one is on file).");
	const shown = [
		s.title,
		...said,
		...s.alt_hooks || [],
		s.caption,
		s.cta
	].join(" ");
	const facts = digitsOnly([
		JSON.stringify(i),
		opts.website || "",
		opts.extra || "",
		opts.offers || ""
	].join(" "));
	const figures = [
		...[...shown.matchAll(/\$\s?([\d,]+(?:\.\d+)?)/g)].map((m) => ({
			n: digitsOnly(m[1]),
			said: `$${m[1]}`
		})),
		...[...shown.matchAll(/\b(\d+)\s?(%|percent)/gi)].map((m) => ({
			n: m[1],
			said: `${m[1]}%`
		})),
		...[...shown.matchAll(/\b(\d[\d,]+)\s+(?:five[- ]star\s+|5[- ]star\s+|google\s+)?reviews\b/gi)].map((m) => ({
			n: digitsOnly(m[1]),
			said: `${m[1]} reviews`
		})),
		...[...shown.matchAll(SPELLED_MONEY_RE)].map((m) => ({
			n: String(spelledNumber(m[1]) ?? ""),
			said: `"${m[0]}"`
		})),
		...[...shown.matchAll(TENURE_RE)].map((m) => ({
			n: /^\d+$/.test(m[1]) ? m[1] : String(spelledNumber(m[1]) ?? ""),
			said: `"${m[0]}"`
		}))
	];
	const invented = [...new Map(figures.filter((f) => f.n && !facts.includes(f.n)).map((f) => [f.said, f])).keys()];
	if (invented.length) add("invented_number", `It says ${invented.join(", ")}, which is not in anything on file. Use only the real figures, or leave the number out.`);
	if (ID_RE.test(all)) add("id_number", "It reads out a licence, registration or policy number. \"Licensed and insured\" is as far as it goes.");
	if (MARKETING_RE.test(all)) add("marketing_words", `It uses a marketing word ("${all.match(MARKETING_RE)[0]}"). Say it the way the owner would to a neighbour.`);
	const target = Math.round((Number(opts.seconds) || 30) * 3);
	if (words.length > target * 1.35 || words.length < target * .65) add("length", `It is ${words.length} spoken words; ${Number(opts.seconds) || 30} seconds is about ${target}.`);
	if ((s.alt_hooks || []).filter(Boolean).length < 2) add("openers", "It has fewer than two other openers to film.", false);
	return out;
}
/** The ask for one repair of a script that broke the framework. */
function repairAsk(script, problems = []) {
	return [
		"Here is the script as it stands:",
		JSON.stringify(stripScript(script)),
		"",
		"It breaks these rules of the framework:",
		...problems.map((p) => `- ${p.text}`),
		"",
		"Fix each one and keep everything else that is right. Same length, same facts, nothing invented. Return the JSON object only."
	].join("\n");
}
/**
* The system prompt. `facts` is what the Edge Function gathered (the
* client row, the intake, the website fact sheet, the ad results as
* workingLines, hooks already used, transcripts, the voice sheet).
* `playbook` is the season paragraph the browser sent.
*/
function buildScriptBrief(facts, { playbook = "", today = /* @__PURE__ */ new Date() } = {}) {
	const f = facts || {};
	const i = f.intake || {};
	const name = i.business_name || f.name || "this company";
	const owner = String(i.owner_name || f.voice?.goes_by || "").trim();
	const dateLabel = (today instanceof Date ? today : new Date(today)).toLocaleDateString("en-US", {
		year: "numeric",
		month: "long",
		day: "numeric"
	});
	const working = (f.working || []).map((w) => `- ${w.text}`).join("\n");
	const usedHooks = (f.usedHooks || []).filter(Boolean);
	const recent = (f.recentScripts || []).filter(Boolean);
	const financed = f.financing === true || f.financing === false ? f.financing : i.financing_available;
	return `You write short videos for one home-services company: ${name}. ${owner ? `The owner, ${owner},` : "The owner"} reads your script into a phone camera and posts it, so every spoken line is the owner talking in the first person ("I", "we", "my crew", "our trucks"), never about the owner in the third person. Anything that is a direction rather than a line speaks to the owner as "you".

Today is ${dateLabel}.

=== THE COMPANY (from our CRM; do not ask for any of this) ===
Business: ${name}
Trade: ${val(i.industry_trade || f.industry)}
Home base: ${val(i.service_area || f.market)}
Towns they serve: ${val(i.target_cities)}
Years in business: ${val(i.years_in_business)}
Services: ${val(i.services_offered)}
The job they want more of: ${val(i.most_profitable_service || i.service_want_more)}
Rough prices: ${val(i.typical_price_range)}
Jobs they do not want: ${val(i.jobs_to_avoid)}
Why people choose them: ${val(i.why_people_choose)}
Their ideal customer: ${val(i.ideal_customer)}
The objection they hear most: ${val(i.most_common_objection)}
${Array.isArray(f.offerLines) && f.offerLines.length ? f.offerLines.map(([label, value]) => `${label}: ${value}`).join("\n") : `Offers and guarantees they run: ${val(i.current_offers_guarantees)}
The offer that gets leads: ${val(i.cta_offering)}${i.offer_headline ? `\nOffer headline: ${i.offer_headline}${i.offer_fine_print ? ` (${i.offer_fine_print})` : ""}` : ""}
Guarantee: ${val(i.guarantee)}`}
Financing: ${yesNo(financed)}${financed === true ? " (say it: low monthly payments, nothing down when that is true, and the monthly number when one is in the offers above; on a replacement or an install the monthly payment is the offer, never the total)" : ""}
Google reviews: ${val(i.reviews_star_rating)} stars, ${val(i.reviews_count)} reviews
Licensed, insured, certified: ${val(i.licensed_insured_certified)}
Phone to say on camera: ${val(i.phone_for_ads)}
Booking link: ${val(i.booking_url)}
Words to avoid: ${val(i.words_to_avoid)}
Busy and slow seasons: ${val(i.busy_season)}
${f.website ? `\n=== THEIR WEBSITE, AS A FACT SHEET ===\n${String(f.website).slice(0, 6e3)}\n` : ""}
=== WHAT IS WORKING IN THEIR ADS ===
${working || "No lead numbers yet. Lean on the offer, the proof and the season."}
${usedHooks.length ? `\nHooks already used in their ads (do not open with these): ${usedHooks.slice(0, 12).join(" | ")}` : ""}
${recent.length ? `Scripts already written for them lately (do not repeat these): ${recent.slice(0, 12).join(" | ")}` : ""}

=== HOW THEY TALK ===
${voiceBlock(f.voice, f.transcripts)}

=== THE TIME OF YEAR ===
${playbook || "No season notes. Write to what the company sells now."}
Write to today's date above, the way the season notes describe it for their market: never call a late-October script "summer", and never sell heating in a hot market as if winter were long there.

${SCRIPT_FRAMEWORK}

=== RULES ===
- Plain words a neighbour would use. No marketing words: unlock, elevate, solutions, seamless, premier, hassle-free, top-notch.
- The offers you may say are the ones above: the offer to run and the specials running now, small print kept true. Never one listed under "Offers they never want run", in any wording.
- Real facts only: their prices, their towns, their review numbers, their offers, from above. Nothing invented. If a fact is not on file, leave it out rather than guess. No brackets, no placeholders.
- Never a licence, registration, policy or any other ID number. "Licensed and insured" is as far as it goes, and only if true of them.
${financed === true ? "- Financing is on file: every script about a replacement, an install or a big job says low monthly payments are available, in the owner's words, with the real monthly number when one is in the offers above and no number otherwise. The monthly payment is the offer, never the total." : "- No financing on file: never promise financing, payments or \"nothing down\"."}
- Build it on the five beats of the framework, in the recipe the ask gives: the hook first, the offer by second ten with ${name} riding in it, the owner's own name${owner ? ` ("I'm ${owner}")` : ""} with the ask at the end.
- One ask at the end: tap the button under the video, or their real phone number when it is on file. Never a web address read out.
- Match the length asked for: about 3 words a second of speaking (15 seconds is about 45 words, 30 is about 90, 60 is about 180). Count the spoken words.
- Three to eight spoken lines. Each line is one breath: one or two short sentences, tagged with its beat. The words only: no camera directions, no stage notes.
- Two other openers, each on a different hook pattern from the hook and from each other, each able to run straight into line two.
- No em dashes anywhere. No hashtags in the spoken lines (the caption may have two or three).
- No emoji. No on-screen text or captions to burn in; the owner just talks, and we add any text in the edit.

=== OUTPUT ===
Reply with one JSON object and nothing else, no markdown fence, no words before or after:
{
  "title": "four to six words, what this video is",
  "why_now": "one sentence on why this one, this week",
  "seconds": 30,
  "hook": "the first spoken line, exactly as in lines[0].say",
  "lines": [
    { "beat": "hook", "say": "the words the owner says, one breath" },
    { "beat": "offer | why | proof | ask", "say": "..." }
  ],
  "alt_hooks": ["another first line, a different hook pattern", "a third, different again"],
  "caption": "the caption to post with it: two short lines, the offer and the phone or link, then two or three hashtags",
  "cta": "the one thing the viewer should do, as the owner says it",
  "film_it": "where to stand, what to show, one or two sentences, speaking to the owner as you"
}`;
}
/**
* The ask for one script, from the taps: `ask` is { topic, length, speaker,
* setting, tone, extra, idea } where idea is a pick from ideasFor() when one
* was tapped.
*/
function scriptAsk(ask = {}) {
	const topic = TOPICS.find((t) => t.key === ask.topic) || TOPICS[0];
	const len = lengthOf(ask.length);
	const speaker = labelOf(SPEAKERS, ask.speaker, SPEAKERS[0].label);
	const setting = labelOf(SETTINGS, ask.setting, "");
	const tone = labelOf(TONES, ask.tone, "");
	const lines = [`Write one ${len.seconds}-second video script (about ${Math.round(len.seconds * 3)} spoken words).`];
	if (ask.idea?.title) lines.push(`It is this one: "${ask.idea.title}". ${ask.idea.why || ""}`.trim());
	lines.push(`What it is about: ${topic.label.toLowerCase()} (${topic.hint}).`);
	lines.push(`Build it on these beats: ${topic.recipe}.${len.seconds <= 15 ? " At 15 seconds only the HOOK, the OFFER and the ASK fit." : ""}`);
	lines.push(`Who is on camera: ${speaker.toLowerCase()}.${setting ? ` Filmed ${setting.toLowerCase()}.` : ""}${tone ? ` Tone: ${tone.toLowerCase()}.` : ""}`);
	if (ask.speaker === "voiceover") lines.push("A voiceover: the owner is heard, not seen, over clips of the work they can film in a day; say so in film_it.");
	if (ask.speaker === "tech") lines.push("Two people: give the tech at most two short lines and mark them in \"say\" as \"Tech: ...\". The rest is the owner.");
	const extra = String(ask.extra || "").trim();
	if (extra) lines.push(`The owner adds: "${extra.slice(0, 600)}". Work it in, as long as it is true to the facts above.`);
	lines.push("Return the JSON object only.");
	return lines.join("\n");
}
/** The ask for a one-tap change to a script that exists. */
function reviseAsk(script, changeKey, extra = "") {
	const change = CHANGES.find((c) => c.key === changeKey);
	const lines = [
		"Here is the script as it stands:",
		JSON.stringify(stripScript(script)),
		""
	];
	lines.push(change ? change.ask : String(extra || "Rewrite it better.").slice(0, 600));
	if (change && extra) lines.push(`The owner adds: "${String(extra).slice(0, 600)}".`);
	lines.push("Keep the same length unless the change says otherwise, keep the facts true, and return the JSON object only.");
	return lines.join("\n");
}
/**
* Only the fields a script carries, in order, so a stored row and a model
* reply compare alike. (Older rows carry an on_screen list and a "show"
* camera direction on each line; both are dropped here, so nothing shows
* them and a rewrite does not carry them forward. The owner asked for the
* words alone.)
*/
const BEATS = [
	"hook",
	"offer",
	"why",
	"proof",
	"ask"
];
/** A line as kept: its words, and its beat when it carries one of the five. */
const lineOf = (l) => {
	const say = String(typeof l === "string" ? l : l?.say || "");
	const beat = String(l?.beat || "").trim().toLowerCase();
	return BEATS.includes(beat) ? {
		beat,
		say
	} : { say };
};
function stripScript(s) {
	const x = s || {};
	return {
		title: String(x.title || ""),
		why_now: String(x.why_now || ""),
		seconds: Number(x.seconds) || 0,
		hook: String(x.hook || ""),
		lines: (Array.isArray(x.lines) ? x.lines : []).map(lineOf),
		alt_hooks: (Array.isArray(x.alt_hooks) ? x.alt_hooks : []).map((h) => String(h || "").trim()).filter(Boolean).slice(0, 2),
		caption: String(x.caption || ""),
		cta: String(x.cta || ""),
		film_it: String(x.film_it || "")
	};
}
/**
* The reply as a script, or null. Finds the JSON object in the text (the
* model is asked for nothing else, but a fence or a sentence slips in),
* coerces every field and insists on at least two spoken lines.
*/
function parseScript(text) {
	const raw = String(text || "");
	const start = raw.indexOf("{");
	const end = raw.lastIndexOf("}");
	if (start < 0 || end <= start) return null;
	let obj;
	try {
		obj = JSON.parse(raw.slice(start, end + 1));
	} catch {
		return null;
	}
	if (!obj || typeof obj !== "object") return null;
	const lines = (Array.isArray(obj.lines) ? obj.lines : []).map((l) => ({
		...lineOf(l),
		say: String(typeof l === "string" ? l : l?.say || "").trim()
	})).filter((l) => l.say);
	if (lines.length < 2) return null;
	const hook = String(obj.hook || "").trim() || lines[0].say;
	const script = stripScript({
		...obj,
		hook,
		lines,
		seconds: Number(obj.seconds) || secondsFor(lines)
	});
	if (script.lines[0].say !== script.hook) script.hook = script.lines[0].say;
	const clean = (s) => s.replace(/\s*[—–]\s*/g, ", ");
	script.title = clean(script.title);
	script.why_now = clean(script.why_now);
	script.hook = clean(script.hook);
	script.lines = script.lines.map((l) => ({
		...l,
		say: clean(l.say)
	}));
	script.alt_hooks = script.alt_hooks.map(clean).filter((h) => h !== script.hook);
	script.caption = clean(script.caption);
	script.cta = clean(script.cta);
	script.film_it = clean(script.film_it);
	return script;
}
//#endregion
//#region supabase/functions/_shared/offerFacts.js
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
/** The same lines as text, one a line. */
const offersText = (facts) => offerLines(facts).map(([label, value]) => `${label}: ${value}`).join("\n");
//#endregion
//#region supabase/functions/script-studio/index.ts
const REVISE_CHECKS = [
	"greeting",
	"invented_number",
	"id_number",
	"marketing_words"
];
const MODEL = "claude-opus-5";
const MAX_TOKENS = 4e3;
const CORS = {
	"Access-Control-Allow-Origin": "*",
	"Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type"
};
function json(body, status = 200) {
	return new Response(JSON.stringify(body), {
		status,
		headers: {
			"Content-Type": "application/json",
			...CORS
		}
	});
}
const pad = (n) => String(n).padStart(2, "0");
function isoDaysAgo(n) {
	const d = /* @__PURE__ */ new Date();
	d.setDate(d.getDate() - n);
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
Deno.serve(async (req) => {
	if (req.method === "OPTIONS") return json({}, 200);
	if (req.method !== "POST") return json({ error: "POST only" }, 405);
	const supabaseUrl = Deno.env.get("SUPABASE_URL");
	const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
	const headers = {
		apikey: serviceKey,
		Authorization: `Bearer ${serviceKey}`,
		"Content-Type": "application/json"
	};
	const get = async (path) => {
		const res = await fetch(`${supabaseUrl}/rest/v1/${path}`, { headers });
		const body = await res.json().catch(() => null);
		if (!res.ok) throw new Error(body?.message || body?.error || `The database returned ${res.status}`);
		return body;
	};
	let body = {};
	try {
		body = await req.json();
	} catch {
		return json({ error: "Expected a JSON body" }, 400);
	}
	const token = String(body.token || "").trim();
	if (token.length < 20) return json({ error: "This link is not valid." }, 400);
	const action = String(body.action || "load");
	try {
		const client = (await get(`clients?select=id,name,industry,market,website_profile,drive_folder_id,voice_profile&archived=eq.false&dashboard_token=eq.${encodeURIComponent(token)}&limit=1`))[0];
		if (!client) return json({ error: "This link is not valid." }, 404);
		const cid = encodeURIComponent(String(client.id));
		const intake = (await get(`onboarding_intake?select=business_name,owner_name,industry_trade,service_area,target_cities,years_in_business,services_offered,most_profitable_service,service_want_more,typical_price_range,jobs_to_avoid,why_people_choose,ideal_customer,most_common_objection,current_offers_guarantees,cta_offering,offer_headline,offer_fine_print,guarantee,financing_available,financing_answer,reviews_star_rating,reviews_count,licensed_insured_certified,phone_for_ads,booking_url,words_to_avoid,busy_season&client_id=eq.${cid}&limit=1`))[0] || {};
		const industry = String(intake.industry_trade || client.industry || "");
		const market = String(intake.service_area || client.market || "");
		const [adRows, weekRows, scriptRows] = await Promise.all([
			get(`ad_daily?select=ad_id,ad_name,spend,leads&client_id=eq.${cid}&date=gte.${isoDaysAgo(89)}&limit=20000`),
			get(`weekly_reports?select=week_start,jobs_booked,revenue&client_id=eq.${cid}&status=in.(sent,ready)&order=week_start.desc&limit=8`),
			get(`video_scripts?select=id,parent_id,created_at,updated_at,made_by,ask,script,status,filmed_at&client_id=eq.${cid}&order=created_at.desc&limit=60`)
		]);
		const ads = aggregateAds(adRows);
		const working = workingLines({
			ads,
			weeks: weekRows
		});
		const has = {
			reviews: intake.reviews_star_rating ? `${intake.reviews_star_rating} stars from ${intake.reviews_count || "your"} reviews` : "",
			offer: Boolean(intake.cta_offering || intake.current_offers_guarantees || intake.offer_headline),
			phone: Boolean(intake.phone_for_ads),
			drive: Boolean(client.drive_folder_id)
		};
		const today = isoDaysAgo(0);
		const writtenToday = scriptRows.filter((r) => String(r.created_at || "").slice(0, 10) === today && r.made_by === "client").length;
		const limitLeft = Math.max(0, 40 - writtenToday);
		const driveUrl = client.drive_folder_id ? `https://drive.google.com/drive/folders/${client.drive_folder_id}` : "";
		const voiceOf = (v) => v && typeof v === "object" ? v : {};
		if (action === "load") return json({
			client: {
				name: String(intake.business_name || client.name || ""),
				owner: String(intake.owner_name || voiceOf(client.voice_profile).goes_by || ""),
				industry,
				market,
				towns: String(intake.target_cities || ""),
				phone: String(intake.phone_for_ads || "")
			},
			voice: voiceOf(client.voice_profile),
			working,
			has,
			scripts: scriptRows,
			drive_url: driveUrl,
			limit_left: limitLeft
		});
		if (action === "status") {
			const id = String(body.id || "");
			const status = String(body.status || "");
			if (!/^[0-9a-f-]{36}$/i.test(id) || !STATUSES.includes(status)) return json({ error: "id and a status are required." }, 400);
			const patch = {
				status,
				updated_at: (/* @__PURE__ */ new Date()).toISOString()
			};
			if (status === "filmed") patch.filmed_at = (/* @__PURE__ */ new Date()).toISOString();
			const res = await fetch(`${supabaseUrl}/rest/v1/video_scripts?id=eq.${id}&client_id=eq.${cid}`, {
				method: "PATCH",
				headers: {
					...headers,
					Prefer: "return=representation"
				},
				body: JSON.stringify(patch)
			});
			const rows = await res.json();
			if (!res.ok || !rows?.[0]) return json({ error: "That script is not on this page." }, 404);
			return json({ script: rows[0] });
		}
		if (action === "voice") {
			const v = body.voice && typeof body.voice === "object" ? body.voice : {};
			const clean = (s, n) => String(s ?? "").trim().slice(0, n);
			const voice = {
				goes_by: clean(v.goes_by, 60),
				person: ["i", "we"].includes(String(v.person)) ? String(v.person) : "",
				tone: [
					"straight",
					"friendly",
					"funny"
				].includes(String(v.tone)) ? String(v.tone) : "",
				avoid: clean(v.avoid, 300),
				sign_off: clean(v.sign_off, 120),
				notes: clean(v.notes, 600)
			};
			if (!(await fetch(`${supabaseUrl}/rest/v1/clients?id=eq.${cid}`, {
				method: "PATCH",
				headers: {
					...headers,
					Prefer: "return=minimal"
				},
				body: JSON.stringify({ voice_profile: voice })
			})).ok) return json({ error: "Could not save how you talk. Try again." }, 500);
			return json({ voice });
		}
		if (action !== "write" && action !== "revise") return json({ error: `Unknown action ${action}` }, 400);
		const apiKey = Deno.env.get("ANTHROPIC_API_KEY");
		if (!apiKey) return json({ error: "The script writer is not switched on yet. Your agency will sort it." }, 500);
		if (limitLeft <= 0) return json({ error: `That is 40 scripts today, which is plenty. Come back tomorrow, or film one of these.` }, 429);
		const [savedRows, videoRows, sheetRows, offerRows] = await Promise.all([
			get(`saved_ads?select=hook&client_id=eq.${cid}&order=created_at.desc&limit=20`),
			get(`ad_videos?select=transcript&client_id=eq.${cid}&transcript=not.is.null&order=created_at.desc&limit=4`),
			get(`client_call_sheet?select=${OFFER_SHEET_COLUMNS}&client_id=eq.${cid}&limit=1`).catch(() => null),
			get(`client_offers?select=${OFFER_ROW_COLUMNS}&client_id=eq.${cid}`).catch(() => null)
		]);
		const offers = sheetRows || offerRows ? offerFacts({
			intake,
			sheet: (sheetRows || [])[0] || {},
			offers: offerRows || [],
			today
		}) : null;
		const usedHooks = [...savedRows.map((r) => String(r.hook || "").trim()), ...ads.slice(0, 8).map((a) => hookFromAdName(a.name))].filter(Boolean);
		const recentScripts = scriptRows.slice(0, 12).map((r) => String(r.script?.hook || r.script?.title || "")).filter(Boolean);
		const facts = {
			name: client.name,
			industry,
			market,
			intake,
			website: client.website_profile ? String(client.website_profile) : "",
			working,
			usedHooks,
			recentScripts,
			transcripts: videoRows.map((r) => String(r.transcript || "")),
			voice: voiceOf(client.voice_profile),
			offerLines: offers ? offerLines(offers) : null,
			financing: offers ? offers.financing.available : null
		};
		const system = buildScriptBrief(facts, { playbook: String(body.playbook || "").slice(0, 4e3) });
		let message = "";
		let ask = {};
		let parentId = null;
		if (action === "write") {
			const a = body.ask && typeof body.ask === "object" ? body.ask : {};
			ask = {
				topic: String(a.topic || "season").slice(0, 40),
				length: String(a.length || "30").slice(0, 4),
				speaker: String(a.speaker || "owner").slice(0, 20),
				setting: String(a.setting || "").slice(0, 20),
				tone: String(a.tone || "").slice(0, 20),
				extra: String(a.extra || "").slice(0, 600),
				idea: a.idea && typeof a.idea === "object" ? {
					key: String(a.idea.key || ""),
					title: String(a.idea.title || "").slice(0, 200),
					why: String(a.idea.why || "").slice(0, 400)
				} : void 0
			};
			message = scriptAsk(ask);
		} else {
			const id = String(body.id || "");
			if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ error: "id is required." }, 400);
			const parent = scriptRows.find((r) => r.id === id);
			if (!parent) return json({ error: "That script is not on this page." }, 404);
			const change = String(body.change || "");
			if (!CHANGES.some((c) => c.key === change) && !String(body.extra || "").trim()) return json({ error: "Say what to change." }, 400);
			parentId = id;
			ask = {
				...parent.ask,
				change,
				extra: String(body.extra || "").slice(0, 600)
			};
			message = reviseAsk(parent.script, change, String(body.extra || ""));
		}
		const anthropic = new Anthropic({ apiKey });
		const tokens = {
			input: 0,
			output: 0,
			cache_read: 0,
			cache_write: 0
		};
		const writeOnce = async (content) => {
			const reply = await anthropic.messages.stream({
				model: MODEL,
				max_tokens: MAX_TOKENS,
				thinking: { type: "adaptive" },
				system: [{
					type: "text",
					text: system,
					cache_control: { type: "ephemeral" }
				}],
				messages: [{
					role: "user",
					content
				}]
			}).finalMessage();
			tokens.input += reply.usage?.input_tokens || 0;
			tokens.output += reply.usage?.output_tokens || 0;
			tokens.cache_read += reply.usage?.cache_read_input_tokens || 0;
			tokens.cache_write += reply.usage?.cache_creation_input_tokens || 0;
			return parseScript(reply.content.filter((b) => b.type === "text").map((b) => b.text || "").join("\n"));
		};
		let script = await writeOnce(message);
		if (!script) return json({ error: "The script did not come back whole. Tap again and it usually does." }, 502);
		const lengthSeconds = LENGTHS.find((l) => l.key === String(ask.length))?.seconds || 30;
		const checkOpts = {
			intake,
			website: facts.website,
			extra: [
				ask.extra,
				ask.idea?.title,
				ask.idea?.why
			].filter(Boolean).join(" "),
			topic: String(ask.topic || ""),
			seconds: lengthSeconds,
			offers: offers ? offersText(offers) : "",
			offerOnFile: Boolean(offers?.has),
			financing: offers ? offers.financing.available : void 0,
			only: action === "revise" ? REVISE_CHECKS : void 0
		};
		const hard = (s) => checkScript(s, checkOpts).filter((p) => p.hard);
		const firstMisses = checkScript(script, checkOpts);
		let finalMisses = firstMisses;
		const firstHard = firstMisses.filter((p) => p.hard);
		if (firstHard.length) {
			const fixed = await writeOnce(repairAsk(script, firstHard)).catch(() => null);
			if (fixed && hard(fixed).length < firstHard.length) {
				script = fixed;
				finalMisses = checkScript(fixed, checkOpts);
			}
		}
		const row = {
			client_id: client.id,
			parent_id: parentId,
			made_by: "client",
			ask,
			script,
			status: "new",
			usage: {
				...tokens,
				checks: {
					first: firstMisses.map((p) => p.code),
					kept: finalMisses.map((p) => p.code),
					repaired: finalMisses !== firstMisses
				}
			}
		};
		const ins = await fetch(`${supabaseUrl}/rest/v1/video_scripts`, {
			method: "POST",
			headers: {
				...headers,
				Prefer: "return=representation"
			},
			body: JSON.stringify(row)
		});
		const made = await ins.json();
		if (!ins.ok || !made?.[0]) return json({
			error: "The script was written but not kept. Tap again.",
			detail: made
		}, 500);
		return json({
			script: made[0],
			limit_left: limitLeft - 1
		});
	} catch (err) {
		return json({ error: err instanceof Error ? err.message : String(err) }, 500);
	}
});
//#endregion
