//#region src/lib/landingPages.js
/**
* A pasted address as a real https URL, or '' when it is not one.
* "workingclassgroup.com/dynamic-flow" is accepted; "dynamic flow" is not.
* UTM tags and other query strings are kept as pasted.
*/
function normalizeUrl(input) {
	const raw = String(input || "").trim();
	if (!raw || /\s/.test(raw)) return "";
	const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`;
	try {
		const u = new URL(withScheme);
		if (!/^https?:$/.test(u.protocol)) return "";
		if (!u.hostname.includes(".")) return "";
		return u.toString();
	} catch {
		return "";
	}
}
/** The address without the scheme or a trailing slash, for a tight row. */
function shortUrl(url) {
	return String(url || "").replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/\/$/, "");
}
const ACRONYMS = /* @__PURE__ */ new Set([
	"hvac",
	"ac",
	"nc",
	"ny",
	"tx",
	"fl",
	"ga",
	"sc",
	"va",
	"llc",
	"inc",
	"usa",
	"lsa",
	"seo",
	"ppc",
	"faq",
	"iaq",
	"uv"
]);
/** "https://x.com/dynamic-flow" becomes "Dynamic Flow"; a bare domain becomes the domain. */
function labelFromUrl(url) {
	const clean = normalizeUrl(url);
	if (!clean) return "";
	const u = new URL(clean);
	const last = u.pathname.split("/").filter(Boolean).pop() || "";
	if (!last) return u.hostname.replace(/^www\./i, "");
	return decodeURIComponent(last).replace(/\.(html?|php|aspx?)$/i, "").split(/[-_+\s]+/).filter(Boolean).map((w) => ACRONYMS.has(w.toLowerCase()) ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1)).join(" ");
}
/** What a page is called on screen: its label, or a label made from the address. */
const pageTitle = (p) => p?.label?.trim() || labelFromUrl(p?.url) || shortUrl(p?.url);
/** Said when a publish has no saved page and nobody passed a link. The main website is not a stand-in. */
const NO_LANDING_PAGE = "This client has no landing page yet. Add one under Content > Landing pages, or pass a link.";
const PRIMARY_KEYS = [
	"is_primary",
	"primary",
	"is_default"
];
/** A row marked primary. is_primary is the column (supabase/bot-edit-landing-pages.sql). A row without the flag is not marked. */
const isPrimaryPage = (page) => PRIMARY_KEYS.some((key) => page?.[key] === true);
const byNewest = (rows) => [...rows].sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")) || String(b.id || "").localeCompare(String(a.id || "")));
/**
* The landing page a Meta ad uses when nobody passed a link.
* A page marked primary (or default) wins. Otherwise the newest Meta ads
* page, then website, then other, then Google, then booking. Every saved
* page counts: there is no active flag. null when the client has none.
*/
function pickPublishPage(pages = []) {
	const rows = (Array.isArray(pages) ? pages : []).filter((p) => String(p?.url || "").trim());
	if (!rows.length) return null;
	const marked = rows.filter(isPrimaryPage);
	if (marked.length) return byNewest(marked)[0];
	for (const purpose of [
		"meta",
		"site",
		"other",
		"google",
		"booking"
	]) {
		const group = rows.filter((p) => (p.purpose || "other") === purpose);
		if (group.length) return byNewest(group)[0];
	}
	return byNewest(rows)[0];
}
/** A page the way a Bot and a publish result name it. */
function landingPageInfo(page) {
	if (!page || !String(page.url || "").trim()) return null;
	return {
		name: pageTitle(page),
		url: String(page.url).trim(),
		purpose: page.purpose || "other"
	};
}
/**
* An override link. https only. A bare host is taken as https. http is refused.
* Empty in, empty url out and no error.
*/
function checkPublishLink(raw) {
	const text = String(raw ?? "").trim();
	if (!text) return {
		url: "",
		error: ""
	};
	if (/^http:\/\//i.test(text)) return {
		url: "",
		error: "link has to be an https address, like https://example.com/your-page."
	};
	const url = normalizeUrl(text);
	if (!url || !/^https:\/\//i.test(url)) return {
		url: "",
		error: "link has to be an https address, like https://example.com/your-page."
	};
	return {
		url,
		error: ""
	};
}
const sameAddress = (a, b) => String(a || "").trim().replace(/\/$/, "") === String(b || "").trim().replace(/\/$/, "");
/**
* The link one ad will use. `explicit` is a link the caller passed (empty
* when they did not). `pages` are that client's landing pages, read at
* this moment. A saved page is used as stored. Anything else has to be https.
* Nothing here reads the client's main website.
*/
function resolveAdLink(explicit, pages = []) {
	const rows = Array.isArray(pages) ? pages : [];
	const text = String(explicit ?? "").trim();
	if (text) {
		const saved = rows.find((p) => sameAddress(p?.url, text));
		if (saved) return {
			link: String(saved.url).trim(),
			landing_page: landingPageInfo(saved),
			source: "landing_page"
		};
		const checked = checkPublishLink(text);
		if (!checked.url) return { error: checked.error };
		return {
			link: checked.url,
			landing_page: null,
			source: "link"
		};
	}
	const info = landingPageInfo(pickPublishPage(rows));
	if (!info) return { error: NO_LANDING_PAGE };
	return {
		link: info.url,
		landing_page: info,
		source: "landing_page"
	};
}
//#endregion
//#region supabase/functions/_shared/adPlacement.js
const text = (v) => String(v ?? "").replace(/\s+/g, " ").trim();
const DEFAULT_SIZE_ORDER = [
	"feed",
	"square",
	"story"
];
const STORY_SPEC = {
	publisher_platforms: ["facebook", "instagram"],
	facebook_positions: ["story"],
	instagram_positions: ["story"]
};
const REELS_SPEC = {
	publisher_platforms: ["facebook", "instagram"],
	facebook_positions: ["facebook_reels"],
	instagram_positions: ["reels"]
};
const SQUARE_SPEC = {
	publisher_platforms: ["facebook", "instagram"],
	facebook_positions: [
		"right_hand_column",
		"marketplace",
		"search"
	],
	instagram_positions: ["explore", "explore_home"]
};
const FACEBOOK_FEED_SPEC = {
	publisher_platforms: ["facebook"],
	facebook_positions: [
		"feed",
		"profile_feed",
		"video_feeds"
	]
};
const FACEBOOK_ONLY_NOTE = "Ran on Facebook only because no Instagram account is linked. Only the 4:5 was used. Placements are Facebook feed (publisher_platforms facebook, no Instagram positions). The 9:16 was left off because there is no Instagram account.";
const KNOWN = [
	{
		label: "1:1",
		ratio: 1
	},
	{
		label: "4:5",
		ratio: .8
	},
	{
		label: "9:16",
		ratio: .5625
	},
	{
		label: "1.91:1",
		ratio: 1.91
	}
];
const SIZE_LABEL = {
	square: {
		label: "1:1",
		aspect_ratio: 1
	},
	feed: {
		label: "4:5",
		aspect_ratio: .8
	},
	story: {
		label: "9:16",
		aspect_ratio: .5625
	}
};
/** width/height → { aspect_ratio, label }. Unknown ratios are "other". */
function aspectOf(width, height) {
	const w = Number(width);
	const h = Number(height);
	if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return {
		aspect_ratio: null,
		label: "other"
	};
	const raw = w / h;
	for (const known of KNOWN) if (Math.abs(raw - known.ratio) <= .02) return {
		aspect_ratio: known.ratio,
		label: known.label
	};
	return {
		aspect_ratio: Math.round(raw * 1e4) / 1e4,
		label: "other"
	};
}
/** Measured pixels when they match a known ratio, otherwise the size key. */
function labelFor(sizeKey, width, height) {
	const measured = aspectOf(width, height);
	if (measured.label !== "other") return measured;
	if (SIZE_LABEL[sizeKey]) return { ...SIZE_LABEL[sizeKey] };
	return measured;
}
function uniqueKeys(sizeKeys) {
	const keys = [];
	const seen = /* @__PURE__ */ new Set();
	for (const key of sizeKeys || []) {
		const name = text(key);
		if (!name || seen.has(name)) continue;
		seen.add(name);
		keys.push(name);
	}
	return keys;
}
/**
* The customization rules a multi-size creative sends.
* Specific rules come first, priority 1 highest. The default is last, with
* an empty customization_spec, is_default true, and the highest priority
* number (lowest priority). Meta requires that default, and without a
* priority the empty spec matches every placement, including Stories.
* Returns { defaultSize, rules }. One size still returns a single default
* rule; the publisher does not send that as a feed spec.
*/
function placementRulePlan(sizeKeys) {
	const keys = uniqueKeys(sizeKeys);
	const seen = new Set(keys);
	const defaultSize = DEFAULT_SIZE_ORDER.find((key) => seen.has(key)) || keys[0] || null;
	const specific = [];
	if (seen.has("story") && defaultSize !== "story") {
		specific.push({
			size_key: "story",
			customization_spec: STORY_SPEC
		});
		specific.push({
			size_key: "story",
			customization_spec: REELS_SPEC
		});
	}
	if (seen.has("square") && defaultSize !== "square") specific.push({
		size_key: "square",
		customization_spec: SQUARE_SPEC
	});
	const rules = specific.map((rule, i) => ({
		...rule,
		is_default: false,
		priority: i + 1
	}));
	if (defaultSize) rules.push({
		size_key: defaultSize,
		customization_spec: {},
		is_default: true,
		priority: rules.length + 1
	});
	return {
		defaultSize,
		rules
	};
}
const ONLY_NOTE = {
	feed: "Only the 4:5 image was provided, so that one image serves every placement.",
	story: "Only the 9:16 image was provided, so that one image serves every placement.",
	square: "Only the 1:1 image was provided, so that one image serves every placement."
};
/**
* What a publish should say about the images it actually attached.
* sizeKeys are the sizes on the creative, not the sizes that were dropped.
* images are { size_key, hash, label }.
* fallback is always null here: a single 4:5 is a normal one-image ad, and
* a placement creative that cannot be built is refused before this runs.
*/
function publishPlacementReport(sizeKeys, images) {
	const keys = uniqueKeys(sizeKeys);
	const plan = placementRulePlan(keys);
	const list = Array.isArray(images) ? images : [];
	const byKey = {};
	for (const image of list) byKey[image.size_key] = image;
	const specific = plan.rules.some((rule) => !rule.is_default);
	const perPlacement = keys.length > 1 && specific;
	let placement_note;
	if (!perPlacement) placement_note = ONLY_NOTE[keys[0]] || "One image was provided, so that image serves every placement.";
	else if (keys.includes("feed") && keys.includes("story")) placement_note = "The 9:16 serves Facebook Stories, Instagram Stories, Facebook Reels and Instagram Reels. The 4:5 serves every other placement.";
	else placement_note = "Each image serves the placements it is shaped for. The default image serves every placement that is not named.";
	return {
		per_placement: perPlacement,
		fallback: null,
		placement_note,
		serves: servesFromRules(plan.rules, byKey, list[0] || null)
	};
}
function brief(image) {
	if (!image || !image.hash) return null;
	return {
		hash: image.hash,
		label: image.label || "other",
		size_key: image.size_key || null
	};
}
function servesFromRules(rules, byKey, first) {
	return assignServes(rules, (rule) => brief(byKey[rule.size_key]), brief(first));
}
function namesStory(spec) {
	const fb = spec.facebook_positions || [];
	const ig = spec.instagram_positions || [];
	const ms = spec.messenger_positions || [];
	return fb.includes("story") || ig.includes("story") || ms.includes("story");
}
function namesReels(spec) {
	const fb = spec.facebook_positions || [];
	const ig = spec.instagram_positions || [];
	return fb.includes("facebook_reels") || ig.includes("reels");
}
function namesFeed(spec) {
	const fb = spec.facebook_positions || [];
	const ig = spec.instagram_positions || [];
	return fb.includes("feed") || ig.includes("stream");
}
const PLACEMENT_SPEC_KEYS = [
	"publisher_platforms",
	"facebook_positions",
	"instagram_positions",
	"messenger_positions",
	"audience_network_positions",
	"whatsapp_positions"
];
function hasPlacementKeys(spec) {
	if (!spec || typeof spec !== "object") return false;
	return PLACEMENT_SPEC_KEYS.some((key) => Array.isArray(spec[key]) && spec[key].length > 0);
}
function priorityOf(rule) {
	const n = Number(rule?.priority);
	return Number.isFinite(n) ? n : null;
}
/** is_default, or the rule whose spec names no placement. Lowest priority wins when several do. */
function fallbackRule(rules) {
	const list = rules || [];
	const marked = list.find((rule) => rule.is_default);
	if (marked) return marked;
	const bare = list.filter((rule) => !hasPlacementKeys(rule.customization_spec));
	if (!bare.length) return null;
	return bare.reduce((best, rule) => {
		const bp = priorityOf(best);
		const rp = priorityOf(rule);
		if (bp == null) return rule;
		if (rp == null) return best;
		return rp > bp ? rule : best;
	});
}
/**
* story, reels and feed. A rule that names positions fills only those
* positions. Feed (facebook feed, instagram stream) stays on the rule with
* no placement keys, or on is_default, unless a rule names the feed itself.
* A higher priority (a lower number) wins when two rules name the same group.
*/
function assignServes(rules, imageOf, baseImage) {
	const fallback = fallbackRule(rules);
	const base = fallback && imageOf(fallback) || baseImage || null;
	const serves = {
		story: base,
		reels: base,
		feed: base
	};
	const specific = (rules || []).filter((rule) => rule !== fallback && hasPlacementKeys(rule.customization_spec));
	specific.sort((a, b) => {
		const ap = priorityOf(a);
		const bp = priorityOf(b);
		if (ap == null && bp == null) return 0;
		if (ap == null) return -1;
		if (bp == null) return 1;
		return bp - ap;
	});
	for (const rule of specific) {
		const hit = imageOf(rule);
		if (!hit) continue;
		const spec = rule.customization_spec || {};
		if (namesStory(spec)) serves.story = hit;
		if (namesReels(spec)) serves.reels = hit;
		if (namesFeed(spec)) serves.feed = hit;
	}
	return serves;
}
/**
* Said instead of publishing the 4:5 alone when a static has more than one
* size and the placement creative cannot be created.
*/
function placementRefusalMessage(sizeKeys, reason) {
	const keys = new Set(uniqueKeys(sizeKeys));
	return `${keys.has("feed") && keys.has("story") ? "This static has a 4:5 and a 9:16, so it has to go out as a placement creative." : "This static has more than one image size, so it has to go out as a placement creative."} ${text(reason) || "The placement creative could not be created."} Nothing was published for this ad, and a single image was not used instead.`;
}
//#endregion
//#region supabase/functions/_shared/callerGuard.js
const same = (a, b) => {
	if (a.length !== b.length) return false;
	let diff = 0;
	for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
	return diff === 0;
};
const SIGN_IN = "Sign in to the CRM first. This can only be done by somebody on the team who is signed in.";
/**
* Makes the check. env(name) gives the secret or setting of that name, or
* ''. cron: true also lets in a scheduled job that sends the jobs' own key.
* The check takes the request and answers { ok: true, who } or
* { ok: false, status, error, reason }.
*/
function createCallerGuard({ env, fetch: call = fetch, cron = false }) {
	let jobsKey = "";
	const readJobsKey = async (supabaseUrl, serviceKey) => {
		const res = await call(`${supabaseUrl}/rest/v1/rpc/cron_key`, {
			method: "POST",
			headers: {
				apikey: serviceKey,
				Authorization: `Bearer ${serviceKey}`,
				"Content-Type": "application/json"
			},
			body: "{}"
		});
		if (!res.ok) throw new Error("the jobs key could not be read");
		const key = await res.json().catch(() => "");
		return typeof key === "string" ? key : "";
	};
	return async function callerCheck(req) {
		const supabaseUrl = env("SUPABASE_URL");
		const serviceKey = env("SUPABASE_SERVICE_ROLE_KEY");
		const bearer = String(req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
		const given = cron ? String(req.headers.get("x-cron-key") || "").trim() : "";
		if (!bearer && !given) return {
			ok: false,
			status: 401,
			reason: "no_key",
			error: SIGN_IN
		};
		if (!supabaseUrl || !serviceKey) return {
			ok: false,
			status: 503,
			reason: "not_set_up",
			error: "This function cannot check who is calling, so it will not act. The project secrets are missing."
		};
		if (bearer && same(bearer, serviceKey)) return {
			ok: true,
			who: "the CRM"
		};
		if (given) {
			try {
				if (!jobsKey || !same(given, jobsKey)) jobsKey = await readJobsKey(supabaseUrl, serviceKey);
			} catch {
				return {
					ok: false,
					status: 503,
					reason: "check_failed",
					error: "Could not check the scheduled job just now. It will run again."
				};
			}
			if (jobsKey && same(given, jobsKey)) return {
				ok: true,
				who: "a scheduled job"
			};
			return {
				ok: false,
				status: 401,
				reason: "wrong_job_key",
				error: SIGN_IN
			};
		}
		try {
			const res = await call(`${supabaseUrl}/auth/v1/user`, { headers: {
				apikey: serviceKey,
				Authorization: `Bearer ${bearer}`
			} });
			if (!res.ok) {
				if (res.status >= 500) return {
					ok: false,
					status: 503,
					reason: "check_failed",
					error: "Could not check who is signed in just now. Try again in a moment."
				};
				return {
					ok: false,
					status: 401,
					reason: "not_a_session",
					auth_status: res.status,
					error: SIGN_IN
				};
			}
			const user = await res.json().catch(() => null);
			const id = String(user && user.id || "");
			if (!/^[0-9a-f-]{36}$/i.test(id)) return {
				ok: false,
				status: 401,
				reason: "not_a_session",
				auth_status: res.status,
				error: SIGN_IN
			};
			const team = await call(`${supabaseUrl}/rest/v1/profiles?select=user_id&user_id=eq.${id}&limit=1`, { headers: {
				apikey: serviceKey,
				Authorization: `Bearer ${serviceKey}`
			} });
			if (!team.ok) return {
				ok: false,
				status: 503,
				reason: "check_failed",
				error: "Could not check who is signed in just now. Try again in a moment."
			};
			const rows = await team.json().catch(() => []);
			if (!Array.isArray(rows) || rows.length === 0) return {
				ok: false,
				status: 403,
				reason: "not_on_the_team",
				error: "Only somebody on the team can do this."
			};
			return {
				ok: true,
				who: id
			};
		} catch {
			return {
				ok: false,
				status: 503,
				reason: "check_failed",
				error: "Could not check who is signed in just now. Try again in a moment."
			};
		}
	};
}
/** The most one picture may weigh. Same ceiling as a static a Bot hands in. */
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const DRIVE_VIDEO = /^https:\/\/[^/\s]+\/functions\/v1\/drive-video\?t=[0-9a-f-]{36}$/i;
const clip = (v, n) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);
/** A web address a file may be fetched from: https, a named public host. The URL, or null. */
function safePublicUrl(raw) {
	let u;
	try {
		u = new URL(String(raw || "").trim());
	} catch {
		return null;
	}
	const host = u.hostname.toLowerCase();
	if (u.protocol !== "https:" || u.username || u.password) return null;
	if (!host.includes(".") || /^[0-9.]+$/.test(host) || host.includes(":") || host.startsWith("[")) return null;
	if (/(^|\.)(localhost|local|internal|lan|home|corp|intranet)$/.test(host)) return null;
	return u;
}
/** The short-lived download link drive_file hands a Bot. */
function isDriveVideoLink(raw) {
	return DRIVE_VIDEO.test(String(raw || ""));
}
/** The name the Media Library shows. The label, made safe, plus the type. */
function libraryFileName(label, ext) {
	return `${String(label || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "creative"}.${ext === "jpeg" ? "jpg" : String(ext || "png").replace(/[^a-z0-9]/g, "") || "png"}`;
}
/**
* What a run of bytes is, when it is a PNG or a JPEG: { mime, ext, width, height }.
* Null for anything else, including WebP. The PNG and JPEG walks match
* sniffImage in the Bot door's dropActions.js.
*/
function sniffPngJpeg(bytes) {
	const b = bytes;
	if (!b || b.length < 30) return null;
	const u16 = (i) => b[i] << 8 | b[i + 1];
	const u32 = (i) => (b[i] << 24 | b[i + 1] << 16 | b[i + 2] << 8 | b[i + 3]) >>> 0;
	if (b[0] === 137 && b[1] === 80 && b[2] === 78 && b[3] === 71 && b[4] === 13 && b[5] === 10 && b[6] === 26 && b[7] === 10) return {
		mime: "image/png",
		ext: "png",
		width: u32(16),
		height: u32(20)
	};
	if (b[0] === 255 && b[1] === 216 && b[2] === 255) {
		let i = 2;
		while (i + 9 < b.length) {
			if (b[i] !== 255) {
				i += 1;
				continue;
			}
			const m = b[i + 1];
			if (m === 255) {
				i += 1;
				continue;
			}
			if (m >= 192 && m <= 207 && m !== 196 && m !== 200 && m !== 204) return {
				mime: "image/jpeg",
				ext: "jpg",
				width: u16(i + 7),
				height: u16(i + 5)
			};
			if (m === 216 || m === 1 || m >= 208 && m <= 215) {
				i += 2;
				continue;
			}
			i += 2 + u16(i + 2);
		}
	}
	return null;
}
/** A picture this library will take, or the reason it will not. */
function judgeImage(bytes) {
	if (!bytes || bytes.length > 8388608) return { error: "That picture is over 8 MB. Export it smaller." };
	const tag = (i) => bytes.length >= i + 4 ? String.fromCharCode(bytes[i], bytes[i + 1], bytes[i + 2], bytes[i + 3]) : "";
	if (tag(0) === "RIFF" && tag(8) === "WEBP") return { error: "WebP is not accepted. Export a PNG or a JPEG." };
	const info = sniffPngJpeg(bytes);
	if (!info) return { error: "It has to be a PNG or a JPEG." };
	if (info.width < 600 || info.height < 600) return { error: `It is ${info.width} x ${info.height}. Each side needs 600 pixels at least. 1080 x 1350 and 1080 x 1920 are the usual sizes.` };
	return info;
}
/** The bytes a caller sent as base64 (a data: address is fine). { bytes } or { error }. */
function decodeBase64(raw) {
	const text = String(raw || "").replace(/^data:[^,]*,/, "").replace(/\s+/g, "");
	if (!text) return { error: "A picture needs a url or data." };
	if (text.length > Math.ceil(8388608 / 3) * 4 + 4) return { error: "That picture is over 8 MB. Export it smaller." };
	let bin;
	try {
		bin = atob(text);
	} catch {
		return { error: "data has to be the picture’s bytes in base64." };
	}
	if (bin.length > 8388608) return { error: "That picture is over 8 MB. Export it smaller." };
	const out = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
	return { bytes: out };
}
const cancel = (res) => res?.body?.cancel?.().catch(() => {});
/**
* Fetches a public https address, following redirects by hand so each hop is
* checked. range: true reads only the size and the type, and does not keep
* the body. Otherwise the body is kept, up to maxBytes.
*/
async function fetchChecked(raw, call, { maxBytes = MAX_IMAGE_BYTES, range = false } = {}) {
	let url = safePublicUrl(raw);
	if (!url) return { error: "The address has to be https, on a public site." };
	for (let hop = 0; hop < 4; hop += 1) {
		const stop = new AbortController();
		const timer = setTimeout(() => stop.abort(), 2e4);
		let res;
		try {
			res = await call(url.href, {
				method: "GET",
				redirect: "manual",
				headers: range ? { Range: "bytes=0-0" } : { Accept: "image/*" },
				signal: stop.signal
			});
		} catch {
			return { error: "The file could not be fetched from that address." };
		} finally {
			clearTimeout(timer);
		}
		if (res.status >= 300 && res.status < 400) {
			const next = res.headers.get("location");
			await cancel(res);
			url = next ? safePublicUrl(new URL(next, url).href) : null;
			if (!url) return { error: "That address sends on to somewhere a file cannot be fetched from." };
			continue;
		}
		if (!res.ok && res.status !== 206) {
			await cancel(res);
			return { error: `That address answered ${res.status}.` };
		}
		const type = String(res.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
		const rangeHeader = String(res.headers.get("content-range") || "");
		const lenHeader = res.headers.get("content-length");
		const total = /\/(\d+)\s*$/.exec(rangeHeader);
		const length = total ? Number(total[1]) : lenHeader && /^\d+$/.test(lenHeader) ? Number(lenHeader) : null;
		if (range) {
			await cancel(res);
			return {
				url: url.href,
				type,
				length
			};
		}
		if (length !== null && length > maxBytes) {
			await cancel(res);
			return { error: "That picture is over 8 MB. Export it smaller." };
		}
		const reader = res.body && res.body.getReader ? res.body.getReader() : null;
		if (!reader) {
			const bytes = new Uint8Array(await res.arrayBuffer());
			if (bytes.length > maxBytes) return { error: "That picture is over 8 MB. Export it smaller." };
			return {
				url: url.href,
				type,
				bytes
			};
		}
		const parts = [];
		let size = 0;
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			size += value.length;
			if (size > maxBytes) {
				await reader.cancel().catch(() => {});
				return { error: "That picture is over 8 MB. Export it smaller." };
			}
			parts.push(value);
		}
		const bytes = new Uint8Array(size);
		let at = 0;
		for (const p of parts) {
			bytes.set(p, at);
			at += p.length;
		}
		return {
			url: url.href,
			type,
			bytes
		};
	}
	return { error: "That address sends on too many times." };
}
async function checkVideo(raw, call) {
	const peeked = await fetchChecked(raw, call, { range: true });
	if (peeked.error) return peeked;
	if (peeked.length !== null && peeked.length > 419430400) return { error: "That video is over 400 MB." };
	const drive = isDriveVideoLink(peeked.url);
	const videoType = peeked.type.startsWith("video/");
	if (peeked.length === null && !drive && !videoType) return { error: "That address did not say how big the video is. Use a drive_file download link, or an address that sends the size." };
	if (peeked.type.startsWith("image/") || peeked.type.startsWith("text/") || peeked.type.includes("html")) return { error: "That address is not a video." };
	if (peeked.type && !videoType && peeked.type !== "application/octet-stream" && peeked.type !== "binary/octet-stream" && !drive) return { error: "That address is not a video." };
	return { url: peeked.url };
}
/** image or video, from an explicit type or from a video file name on the address. */
function kindOf(raw) {
	const t = String(raw?.type || "").trim().toLowerCase();
	if (t === "video" || t === "image") return t;
	if (/\.(mp4|mov|m4v|webm)(?:$|\?)/i.test(String(raw?.url || ""))) return "video";
	return "image";
}
/** One file, checked. { label, type, status: 'ready', url?, data?, ... } or status 'error'. */
async function prepareOne(raw, call) {
	const label = clip(raw?.label ?? raw?.name, 80);
	const type = kindOf(raw);
	if (!label) return {
		label: "",
		type,
		status: "error",
		error: "Each file needs a label (or a name), up to 80 characters."
	};
	if (type === "video") {
		if (raw?.data) return {
			label,
			type,
			status: "error",
			error: "A video is sent as an https address (url), not as bytes. A drive_file download link is one."
		};
		const url = String(raw?.url || "").trim();
		if (!url) return {
			label,
			type,
			status: "error",
			error: "A video needs a url: an https address, or a drive_file download link."
		};
		const checked = await checkVideo(url, call);
		if (checked.error) return {
			label,
			type,
			status: "error",
			error: checked.error
		};
		return {
			label,
			type,
			status: "ready",
			url: checked.url
		};
	}
	const data = raw?.data ? String(raw.data) : "";
	const url = String(raw?.url || "").trim();
	if (data && url) return {
		label,
		type,
		status: "error",
		error: "Send a picture as url or as data, not both."
	};
	if (!data && !url) return {
		label,
		type,
		status: "error",
		error: "A picture needs a url (https, including a drive_file link) or data (base64 PNG or JPEG)."
	};
	if (data) {
		const decoded = decodeBase64(data);
		if (decoded.error) return {
			label,
			type,
			status: "error",
			error: decoded.error
		};
		const judged = judgeImage(decoded.bytes);
		if (judged.error) return {
			label,
			type,
			status: "error",
			error: judged.error
		};
		return {
			label,
			type,
			status: "ready",
			data,
			ext: judged.ext,
			mime: judged.mime,
			width: judged.width,
			height: judged.height
		};
	}
	const got = await fetchChecked(url, call, { maxBytes: MAX_IMAGE_BYTES });
	if (got.error) return {
		label,
		type,
		status: "error",
		error: got.error
	};
	const judged = judgeImage(got.bytes);
	if (judged.error) return {
		label,
		type,
		status: "error",
		error: judged.error
	};
	return {
		label,
		type,
		status: "ready",
		url: got.url,
		ext: judged.ext,
		mime: judged.mime,
		width: judged.width,
		height: judged.height
	};
}
/**
* The picture's bytes, after prepareOne has already said it is ready.
* { bytes, ext, mime } or { error }. call is fetch.
*/
async function imageBytes(file, call) {
	if (file?.data) {
		const decoded = decodeBase64(file.data);
		if (decoded.error) return decoded;
		const judged = judgeImage(decoded.bytes);
		if (judged.error) return judged;
		return {
			bytes: decoded.bytes,
			ext: judged.ext,
			mime: judged.mime
		};
	}
	const got = await fetchChecked(file?.url, call, { maxBytes: MAX_IMAGE_BYTES });
	if (got.error) return got;
	const judged = judgeImage(got.bytes);
	if (judged.error) return judged;
	return {
		bytes: got.bytes,
		ext: judged.ext,
		mime: judged.mime
	};
}
/** The whole list, or { error } when the list itself is not one this will take. */
async function prepareFiles(list, call) {
	if (!Array.isArray(list) || list.length === 0) return { error: `files is needed: a list of { label, url or data }, 6 at most.` };
	if (list.length > 6) return { error: `Up to 6 files in one call.` };
	const files = [];
	for (const raw of list) files.push(await prepareOne(raw || {}, call));
	return { files };
}
//#endregion
//#region supabase/functions/_shared/callNowPhone.js
const textOf = (value) => String(value ?? "").trim();
const CALL_NOW_PHONE_NEEDED = "CALL_NOW needs a phone number. Pass phone on the ad, like +15555550123 or (555) 555-0123. If none is passed, the CRM uses the phone for ads on the intake form, then the contact phone, then the main phone on the GoHighLevel setup form.";
const CALL_NOW_PHONE_INVALID = "phone is not a valid number. Use 10 digits, like 555-555-0123 or (555) 555-0123, or E.164 like +15555550123.";
/** Digits only, with a leading + kept as the country-code mark. */
function digitsOf(raw) {
	return textOf(raw).replace(/^tel:/i, "").replace(/\D/g, "");
}
/**
* A US/Canada number as E.164. 10 digits get +1. 11 digits starting with 1
* become +1…. A leading + is kept when the rest is 10 to 15 digits.
* { e164, tel } or { error }.
*/
function normalizeCallPhone(raw) {
	const text = textOf(raw).replace(/^tel:/i, "").trim();
	if (!text) return { error: CALL_NOW_PHONE_NEEDED };
	const digits = digitsOf(text);
	if (!digits) return { error: CALL_NOW_PHONE_INVALID };
	let e164 = "";
	if (digits.length === 10) e164 = `+1${digits}`;
	else if (digits.length === 11 && digits.startsWith("1")) e164 = `+${digits}`;
	else if (text.startsWith("+") && digits.length >= 10 && digits.length <= 15) e164 = `+${digits}`;
	else return { error: CALL_NOW_PHONE_INVALID };
	if (e164.startsWith("+1") && e164.length === 12) {
		const area = e164[2];
		const exchange = e164[5];
		if (area === "0" || area === "1" || exchange === "0" || exchange === "1") return { error: CALL_NOW_PHONE_INVALID };
	}
	return {
		e164,
		tel: `tel:${e164}`
	};
}
/** Last four digits kept, the rest starred. Fine to show on a dry run. */
function maskCallPhone(e164) {
	const digits = digitsOf(e164);
	if (digits.length < 4) return "****";
	return `${textOf(e164).startsWith("+") ? "+" : ""}${"*".repeat(Math.max(0, digits.length - 4))}${digits.slice(-4)}`;
}
/**
* The client's stored phone, in order: intake phone_for_ads (the number
* customers call, shown on ads), intake contact_phone, ghl_setup main_phone.
* Invalid stored values are skipped. '' when none is usable.
*/
function storedClientPhone(intake, ghl) {
	const candidates = [
		intake?.phone_for_ads,
		intake?.contact_phone,
		ghl?.main_phone
	];
	for (const raw of candidates) {
		if (!textOf(raw)) continue;
		const got = normalizeCallPhone(raw);
		if (got.e164) return got.e164;
	}
	return "";
}
/**
* Resolve the phone a CALL_NOW ad will dial. asked wins when it is present.
* Otherwise the stored client phone. { e164, tel, masked, source } or { error }.
*/
function resolveCallPhone(asked, stored) {
	const askedText = textOf(asked);
	if (askedText) {
		const got = normalizeCallPhone(askedText);
		if (got.error) return { error: got.error };
		return {
			e164: got.e164,
			tel: got.tel,
			masked: maskCallPhone(got.e164),
			source: "asked"
		};
	}
	const storedText = textOf(stored);
	if (storedText) {
		const got = normalizeCallPhone(storedText);
		if (got.e164) return {
			e164: got.e164,
			tel: got.tel,
			masked: maskCallPhone(got.e164),
			source: "stored"
		};
	}
	return { error: CALL_NOW_PHONE_NEEDED };
}
function callNowCta(tel) {
	return {
		type: "CALL_NOW",
		value: { link: tel }
	};
}
//#endregion
//#region supabase/functions/meta-publish/index.ts
const GRAPH = `https://graph.facebook.com/v21.0`;
const MIN_DAILY_BUDGET_CENTS = 100;
const MAX_BATCH_ADS = 8;
const MAX_TEXT_OPTIONS = 5;
const listOf = (v) => {
	const out = [];
	for (const x of Array.isArray(v) ? v : []) {
		const s = String(x ?? "").trim();
		if (s && !out.includes(s)) out.push(s);
		if (out.length >= MAX_TEXT_OPTIONS) break;
	}
	return out;
};
const IG_IDENTITY_SUBCODE = 1772103;
const OBJECTIVES = {
	TRAFFIC: {
		campaign_objective: "OUTCOME_TRAFFIC",
		optimization_goal: "LANDING_PAGE_VIEWS",
		billing_event: "IMPRESSIONS",
		needs_pixel: false,
		needs_form: false,
		label: "Traffic"
	},
	LEADS_WEBSITE: {
		campaign_objective: "OUTCOME_LEADS",
		optimization_goal: "OFFSITE_CONVERSIONS",
		billing_event: "IMPRESSIONS",
		destination_type: "WEBSITE",
		needs_pixel: true,
		needs_form: false,
		label: "Leads (website)"
	},
	LEADS_FORM: {
		campaign_objective: "OUTCOME_LEADS",
		optimization_goal: "LEAD_GENERATION",
		billing_event: "IMPRESSIONS",
		destination_type: "ON_AD",
		needs_pixel: false,
		needs_form: true,
		label: "Leads (instant form)"
	}
};
const OBJECTIVE_ALIASES = {
	OUTCOME_TRAFFIC: "TRAFFIC",
	OUTCOME_LEADS: "LEADS_WEBSITE"
};
/**
* Reads an existing ad set back into one of the three objectives above.
*
* When an ad is published into an ad set that already exists, the objective is
* not the caller's to choose — it was fixed when the campaign was created, and
* the ad set's optimisation goal is what actually decides the shape of the
* creative. An instant-form ad set needs a creative whose button carries a
* lead_gen_form_id; a traffic ad set needs one that carries a link. Sending
* the wrong one is a rejected creative, so this reads the truth off the ad set
* rather than trusting what the form was left set to.
*
* LEAD_GENERATION is the goal on an instant-form ad set; ON_AD is the
* destination that says the form opens inside Facebook. Either one alone is
* enough to know a form is required.
*/
function adsetObjective(adset) {
	const goal = String(adset?.optimization_goal || "").toUpperCase();
	const destination = String(adset?.destination_type || "").toUpperCase();
	if (goal === "LEAD_GENERATION" || destination === "ON_AD") return "LEADS_FORM";
	if (goal === "OFFSITE_CONVERSIONS") return "LEADS_WEBSITE";
	return "TRAFFIC";
}
const STANDARD_QUESTIONS = /* @__PURE__ */ new Set([
	"FULL_NAME",
	"FIRST_NAME",
	"LAST_NAME",
	"EMAIL",
	"PHONE",
	"STREET_ADDRESS",
	"CITY",
	"STATE",
	"ZIP",
	"POST_CODE",
	"COUNTRY",
	"COMPANY_NAME",
	"JOB_TITLE"
]);
const CTA_TYPES = /* @__PURE__ */ new Set([
	"BOOK_TRAVEL",
	"BOOK_NOW",
	"CALL_NOW",
	"CONTACT_US",
	"DOWNLOAD",
	"GET_OFFER",
	"GET_QUOTE",
	"LEARN_MORE",
	"MESSAGE_PAGE",
	"NO_BUTTON",
	"SHOP_NOW",
	"SIGN_UP",
	"SUBSCRIBE"
]);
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
var GraphError = class extends Error {
	detail;
	constructor(message, detail) {
		super(message);
		this.detail = detail;
	}
};
function graphError(step, body, status) {
	const err = body?.error || {};
	const parts = [err.error_user_title, err.error_user_msg || err.message].filter(Boolean);
	return new GraphError(`${step}: ${parts.length ? parts.join(" — ") : `Meta returned ${status} on ${step}`}`, {
		step,
		status,
		code: err.code,
		subcode: err.error_subcode,
		type: err.type,
		trace: err.fbtrace_id
	});
}
async function graphGet(path, params, token) {
	const url = new URL(`${GRAPH}/${path}`);
	for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
	url.searchParams.set("access_token", token);
	const res = await fetch(url);
	const body = await res.json();
	if (!res.ok) throw graphError(path, body, res.status);
	return body;
}
/**
* Pages this ad account can promote. Best-effort: a failure is an empty list
* and no sole Page, so discover_assets still returns the creative and
* me/accounts lists. `sole` is set only when the read completed and held
* exactly one Page.
*/
async function promotePages(account, token) {
	const pages = [];
	let after;
	try {
		for (let i = 0; i < 5; i++) {
			const body = await graphGet(`${account}/promote_pages`, {
				fields: "id,name",
				limit: "100",
				...after ? { after } : {}
			}, token);
			for (const row of body?.data || []) {
				const id = String(row?.id || "").trim();
				if (id && !pages.some((p) => p.id === id)) pages.push({
					id,
					name: String(row?.name || "")
				});
			}
			after = body?.paging?.cursors?.after;
			if (!body?.paging?.next || !after) return {
				pages,
				sole: pages.length === 1 ? pages[0].id : null
			};
		}
	} catch {
		return {
			pages: [],
			sole: null
		};
	}
	return {
		pages,
		sole: null
	};
}
async function graphPost(path, params, token, step, method = "POST") {
	const form = new URLSearchParams();
	for (const [k, v] of Object.entries(params)) {
		if (v === void 0 || v === null || v === "") continue;
		form.set(k, typeof v === "object" ? JSON.stringify(v) : String(v));
	}
	form.set("access_token", token);
	const res = await fetch(`${GRAPH}/${path}`, {
		method,
		headers: { "Content-Type": "application/x-www-form-urlencoded" },
		body: form
	});
	const body = await res.json();
	if (!res.ok) throw graphError(step, body, res.status);
	return body;
}
/** PNG IHDR or JPEG SOF, so the publish report can name the aspect. */
function imagePixels(bytes) {
	if (bytes.length >= 24 && bytes[0] === 137 && bytes[1] === 80 && bytes[2] === 78 && bytes[3] === 71) {
		const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
		return {
			width: view.getUint32(16),
			height: view.getUint32(20)
		};
	}
	if (bytes.length > 4 && bytes[0] === 255 && bytes[1] === 216) {
		let i = 2;
		while (i + 9 < bytes.length) {
			if (bytes[i] !== 255) {
				i += 1;
				continue;
			}
			const marker = bytes[i + 1];
			if (marker === 192 || marker === 193 || marker === 194) return {
				width: (bytes[i + 7] << 8) + bytes[i + 8],
				height: (bytes[i + 5] << 8) + bytes[i + 6]
			};
			const len = (bytes[i + 2] << 8) + bytes[i + 3];
			if (len < 2) break;
			i += 2 + len;
		}
	}
	return {
		width: null,
		height: null
	};
}
/**
* Gets the composited PNG into the ad account and returns its image hash
* plus the pixel size of the file that was uploaded.
*
* The bytes are re-uploaded rather than handed over as a URL. Meta can fetch a
* picture URL itself, but then the ad's image is a live dependency on the
* Supabase bucket staying public forever; an image_hash is a copy that lives in
* the ad account and cannot break later.
*/
async function uploadImage(accountId, imageUrl, token, filename = "ad.png") {
	const res = await fetch(imageUrl);
	if (!res.ok) throw new GraphError(`Could not read the ad image from storage (${res.status}). The file may have been deleted from the bucket.`, {
		step: "fetch image",
		status: res.status,
		url: imageUrl
	});
	const bytes = new Uint8Array(await res.arrayBuffer());
	const pixels = imagePixels(bytes);
	const blob = new Blob([bytes], { type: res.headers.get("content-type") || "image/png" });
	const form = new FormData();
	form.append("source", blob, filename);
	form.append("access_token", token);
	const upload = await fetch(`${GRAPH}/${accountId}/adimages`, {
		method: "POST",
		body: form
	});
	const body = await upload.json();
	if (!upload.ok) throw graphError("upload image", body, upload.status);
	const first = Object.values(body?.images || {})[0];
	if (!first?.hash) throw new GraphError("Meta accepted the image but returned no hash.", {
		step: "upload image",
		body
	});
	return {
		hash: first.hash,
		width: pixels.width || (Number(first.width) > 0 ? Number(first.width) : null),
		height: pixels.height || (Number(first.height) > 0 ? Number(first.height) : null)
	};
}
/** The same upload, from bytes the caller already has (a base64 picture). */
async function uploadImageBytes(accountId, bytes, token, filename, mime) {
	const blob = new Blob([bytes], { type: mime || "image/png" });
	const form = new FormData();
	form.append("source", blob, filename);
	form.append("access_token", token);
	const upload = await fetch(`${GRAPH}/${accountId}/adimages`, {
		method: "POST",
		body: form
	});
	const body = await upload.json();
	if (!upload.ok) throw graphError("upload image", body, upload.status);
	const first = Object.values(body?.images || {})[0];
	if (!first?.hash) throw new GraphError("Meta accepted the image but returned no hash.", {
		step: "upload image",
		body
	});
	return first.hash;
}
/**
* The public URL of a file in the client-files bucket.
*
* Built rather than passed in from the browser, so the only thing the caller
* names is a storage path. Each segment is encoded because uploaded filenames
* arrive with spaces and parentheses in them straight off a phone.
*/
function bucketUrl(supabaseUrl, storagePath) {
	return `${supabaseUrl}/storage/v1/object/public/client-files/${String(storagePath).split("/").map((seg) => encodeURIComponent(seg)).join("/")}`;
}
/**
* Hands Meta a video by URL and lets it fetch the bytes itself.
*
* The opposite choice from uploadImage, and deliberately. An image is a few
* hundred kilobytes, so re-uploading the bytes to get a permanent image_hash
* is cheap. A video is tens of megabytes: streaming it through this function
* would mean holding it in memory and would blow the function's wall clock on
* anything phone-sized. file_url makes it Meta's download, and it only has to
* work once -- Meta keeps its own copy against the video id afterwards, so the
* ad does not stay a live dependency on the bucket.
*/
async function uploadVideo(accountId, fileUrl, name, token) {
	const body = await graphPost(`${accountId}/advideos`, {
		file_url: fileUrl,
		name
	}, token, "upload video");
	if (!body?.id) throw new GraphError("Meta accepted the video but returned no id.", {
		step: "upload video",
		body
	});
	return String(body.id);
}
/**
* Where Meta has got to with transcoding, and a thumbnail once there is one.
*
* Both matter before an ad can be built: a creative referencing a video that
* is still processing is refused, and so is one with no thumbnail. Thumbnails
* do not exist until processing has produced frames, which is why this reads
* them in the same call as the status rather than at upload time.
*/
async function videoState(videoId, token) {
	const info = await graphGet(videoId, { fields: "status" }, token);
	const state = String(info?.status?.video_status || "processing");
	let thumbUrl = "";
	if (state === "ready") {
		const list = (await graphGet(videoId, { fields: "thumbnails{uri,is_preferred}" }, token))?.thumbnails?.data || [];
		thumbUrl = String(list.find((t) => t.is_preferred)?.uri || list[0]?.uri || "");
	}
	return {
		status: state,
		thumb_url: thumbUrl,
		error: state === "error" ? String(info?.status?.processing_progress ?? "Meta could not process this video.") : ""
	};
}
function facebookOnlyFailure(err) {
	return new GraphError(`Facebook-only publish did not go through, so nothing was published. ${err instanceof Error ? err.message : String(err)}`, {
		step: "facebook only",
		reason: "facebook_only_failed",
		...err instanceof GraphError ? { detail: err.detail } : {}
	});
}
function actId(raw) {
	return raw.startsWith("act_") ? raw : `act_${raw}`;
}
/**
* Trades the System User token for a Page token.
*
* Lead forms are a Page resource, not an ad account one, and Page endpoints
* will not take a user-level token.
*
* This asks /me/accounts rather than the Page directly, and the difference is
* the whole feature. Reading access_token off /{page-id} needs
* pages_read_engagement; this System User token does not have it, so that call
* fails, the catch below hands back the original token, and Meta then rejects
* the form call with "(#190) This method must be called with a Page Access
* Token" — an error about the wrong thing entirely, at a later step, which is
* exactly how it went unnoticed. /me/accounts needs only pages_show_list, which
* the token does have, and returns the same access_token for every Page the
* system user has a role on.
*
* The direct read stays as a second attempt: on a setup that does carry
* pages_read_engagement it works, and on one where the Page is reachable but
* not enumerable it is the only thing that does.
*/
async function pageToken(pageId, token) {
	try {
		const match = ((await graphGet("me/accounts", {
			fields: "id,access_token",
			limit: "100"
		}, token))?.data || []).find((p) => String(p.id) === String(pageId));
		if (match?.access_token) return match.access_token;
	} catch {}
	try {
		return (await graphGet(pageId, { fields: "access_token" }, token))?.access_token || token;
	} catch {
		return token;
	}
}
/**
* Turns the CRM's question list into the shape Meta's form builder expects.
*
* Standard types are prefilled from the viewer's profile, which is the entire
* reason an instant form converts — most people submit without typing. A
* custom question is a real question and costs completions, so the UI keeps
* them to a minimum.
*/
function buildQuestions(questions) {
	const built = [];
	for (const q of questions || []) {
		const type = String(q?.type || "").toUpperCase();
		if (STANDARD_QUESTIONS.has(type)) built.push({ type });
		else if (type === "CUSTOM" && q?.label) built.push({
			type: "CUSTOM",
			label: String(q.label),
			key: String(q.key || q.label).toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60)
		});
	}
	return built;
}
/**
* The Instagram account this ad account can advertise as, if there is one.
*
* Only the per-placement creative needs it, and a client who has never linked
* an Instagram account is a normal state rather than an error -- that publish
* falls back to the single default image. So this never throws: an empty
* string means "no identity", and the caller decides what that costs.
*/
async function instagramId(account, token, pageId = "") {
	try {
		const found = await graphGet(`${account}/instagram_accounts`, { fields: "id" }, token);
		const id = String((found?.data || [])[0]?.id || "");
		if (id) return {
			id,
			source: "account"
		};
	} catch {}
	const page = String(pageId || "").trim();
	if (!page) return {
		id: "",
		source: ""
	};
	try {
		const backed = await graphGet(`${page}/page_backed_instagram_accounts`, { fields: "id" }, token);
		const id = String((backed?.data || [])[0]?.id || "");
		return id ? {
			id,
			source: "page_backed"
		} : {
			id: "",
			source: ""
		};
	} catch {
		return {
			id: "",
			source: ""
		};
	}
}
/**
* Pulls a radius into the band Meta accepts.
*
* Not a defensive cap. Meta rejects the whole ad set -- "The geographical
* radius you selected isn't within the specified bounds" -- for anything under
* ten miles, verified by sweeping a validate-only ad set from 1 to 51 miles
* against a real city key: 1-9 fail, 10-50 pass, 51 fails. The UI holds the
* same floor, but a radius can also arrive from the chat or from a saved ad set
* built before the floor existed, so it is enforced here too, where every
* request goes through.
*/
const MIN_RADIUS_MILES = 10;
const MAX_RADIUS_MILES = 50;
const DEFAULT_RADIUS_MILES = 25;
function clampRadius(miles) {
	const n = Number(miles);
	if (!Number.isFinite(n) || n <= 0) return DEFAULT_RADIUS_MILES;
	return Math.min(Math.max(Math.round(n), MIN_RADIUS_MILES), MAX_RADIUS_MILES);
}
/**
* Builds the targeting spec.
*
* Locations arrive as the rows Meta's own geo search returned, so the keys are
* already the ones the API expects — the shape below is only about sorting them
* into the right bucket, since cities take a radius and regions and postcodes
* do not.
*/
function buildTargeting(locations, ageMin, ageMax) {
	const geo = {};
	for (const loc of locations || []) if (loc?.type === "city") (geo.cities ||= []).push({
		key: String(loc.key),
		radius: clampRadius(loc.radius),
		distance_unit: "mile"
	});
	else if (loc?.type === "region") (geo.regions ||= []).push({ key: String(loc.key) });
	else if (loc?.type === "zip") (geo.zips ||= []).push({ key: String(loc.key) });
	else if (loc?.type === "country") (geo.countries ||= []).push(String(loc.country_code || loc.key));
	return {
		geo_locations: geo,
		age_min: ageMin ?? 25,
		age_max: ageMax ?? 65,
		targeting_automation: { advantage_audience: 0 }
	};
}
/**
* Opting out of Meta's automatic image and text tweaks.
*
* The whole point of the Studio is a deliberately composited frame with the
* copy placed inside the safe area; letting Meta crop it or rewrite the
* headline undoes that.
*
* This used to be one `standard_enhancements` flag. Meta deprecated it, and the
* deprecation is a hard rejection rather than a warning — every creative sent
* with it comes back "Creative should not include standard enhancements",
* which means publishing was failing outright until this changed. The
* replacement is per-feature, so each tweak we do not want is named.
*/
const NO_ENHANCEMENTS = { creative_features_spec: {
	image_touchups: { enroll_status: "OPT_OUT" },
	text_generation: { enroll_status: "OPT_OUT" },
	image_brightness_and_contrast: { enroll_status: "OPT_OUT" }
} };
/**
* The text lists an input carries, or null when it is one of each (the plain
* shapes below). The single field leads each list so the first option is
* always the one the CRM shows in its own previews.
*/
function textLists(input) {
	const bodies = listOf([input.primaryText, ...input.primaryTexts || []]);
	const titles = listOf([input.headline, ...input.headlines || []]);
	const descs = listOf([input.description, ...input.descriptions || []]);
	if (bodies.length <= 1 && titles.length <= 1 && descs.length <= 1) return null;
	return {
		bodies,
		titles,
		descs
	};
}
/**
* MULTIPLE TEXT OPTIONS.
*
* Don Air's hand-built ads (read off the account 2026-11-10) carry three
* primary texts, three headlines and three descriptions, and Meta shows each
* viewer one of each in the combination it expects to work. The shape, read
* off one of those creatives rather than guessed: the PLAIN creative (the
* Page, the Instagram identity, and video_data or link_data holding the
* media and the call to action, with NO message, title or description in
* it) plus an asset_feed_spec that carries only the three lists and
* optimization_type DEGREES_OF_FREEDOM, Meta's name for "mix these". The
* first shape tried put the media, the link and the button in the feed spec
* the way the placement rules do, and Meta refused it with "The link field
* is required" (subcode 2061015) for a link ad and a form ad alike.
*
* This shape is for a video, and for an image ad with ONE size. An image ad
* with two or three sizes and text options goes through the placement shape
* below instead, which carries the lists too: one creative CAN hold both, and
* the proof is Horizon HVAC's own hand-built ads (read off the account
* 2026-11-12, "allocate the correct sizes to the correct places on fb and
* ig"): optimization_type PLACEMENT, one rule per placement group with an
* image_label, body_label and title_label, and six bodies and three titles
* every one of which carries the labels of every rule. Until then an image
* ad with text options went out as its 4:5 alone.
*/
function textOptionsParams(input, texts, hashes) {
	const { spec, leadFormId, linkUrl, ctaType } = input;
	const as = (list) => list.length ? list.map((text) => ({ text })) : void 0;
	const feed = {
		bodies: as(texts.bodies),
		titles: as(texts.titles),
		descriptions: as(texts.descs),
		optimization_type: "DEGREES_OF_FREEDOM"
	};
	const callToAction = {
		type: ctaType,
		value: spec.needs_form ? { lead_gen_form_id: leadFormId } : { link: buttonLink(input) }
	};
	const story = {
		page_id: input.pageId,
		...input.instagramUserId ? { instagram_user_id: input.instagramUserId } : {}
	};
	if (input.video) return {
		name: input.name,
		object_story_spec: {
			...story,
			video_data: {
				video_id: input.video.id,
				image_url: input.video.thumbUrl || void 0,
				call_to_action: callToAction
			}
		},
		asset_feed_spec: feed,
		degrees_of_freedom_spec: NO_ENHANCEMENTS
	};
	const defaultSize = DEFAULT_SIZE_ORDER.find((k) => hashes[k]) || Object.keys(hashes)[0];
	return {
		name: input.name,
		object_story_spec: {
			...story,
			link_data: {
				link: linkUrl,
				image_hash: hashes[defaultSize],
				call_to_action: callToAction
			}
		},
		asset_feed_spec: feed,
		degrees_of_freedom_spec: NO_ENHANCEMENTS
	};
}
/**
* Builds the POST body for one ad creative.
*
* Two shapes come out of here, and which one depends only on how many sizes
* were saved (a third, the text options, is above):
*
*   * One image — the plain object_story_spec creative. Unchanged from before
*     this function existed, and the fallback whenever there is nothing to
*     customise between placements.
*   * Two or three — asset_feed_spec with one customisation rule per size, so
*     a single ad serves the right crop to each placement. With text options
*     the lists ride in the same spec, every body labelled `body`, every
*     title `title`, every description `desc`, so each rule's one label picks
*     the whole list and Meta mixes them on every placement (the shape read
*     off Horizon HVAC's hand-built ads, see textOptionsParams).
*
* The copy is the same in both, and in the multi-image shape it is declared
* once and referenced by label from every rule rather than repeated per rule.
*/
/**
* One image, the long-proven shape: link_data holds the picture, the words
* and the button. Text options use the same picture with the lists beside
* it (DEGREES_OF_FREEDOM), which is how a one-size image already publishes.
* Neither shape carries placement customization rules.
*/
function singleImageCreative(input, sizeKey) {
	const hashes = { [sizeKey]: input.hashes[sizeKey] };
	const texts = textLists(input);
	if (texts) return textOptionsParams({
		...input,
		hashes
	}, texts, hashes);
	const { spec, leadFormId, linkUrl, primaryText, headline, description, ctaType } = input;
	return {
		name: input.name,
		object_story_spec: {
			page_id: input.pageId,
			link_data: {
				link: linkUrl,
				message: primaryText,
				name: headline || void 0,
				description: description || void 0,
				image_hash: hashes[sizeKey],
				call_to_action: {
					type: ctaType,
					value: spec.needs_form ? { lead_gen_form_id: leadFormId } : { link: buttonLink(input) }
				}
			}
		},
		degrees_of_freedom_spec: NO_ENHANCEMENTS
	};
}
/**
* The 4:5, as a plain single-image creative, for the Facebook-only fallback.
*
* A static that also has a 9:16 cannot be a placement creative without an
* Instagram identity. One customization rule is not enough either: Meta
* refuses the ad with "Placement customized ads require at least 2 target
* rules. This ad has 1 target rules." So this path sends no
* asset_customization_rules. Only the 4:5 is used. The 9:16 is not uploaded
* and Instagram is not named. The result's plan names Facebook feed
* placements (FACEBOOK_FEED_SPEC) and the note says the 9:16 was left off.
*/
function facebookOnlyParams(input) {
	return singleImageCreative({
		...input,
		instagramUserId: void 0
	}, "feed");
}
/** The link on a website button. CALL_NOW dials tel:+E164; every other button keeps the https page. */
function buttonLink(input) {
	if (input.ctaType === "CALL_NOW" && input.callLink) return input.callLink;
	return input.linkUrl;
}
/** Intake phone_for_ads, then contact_phone, then ghl_setup main_phone. Empty when none is usable. */
async function readStoredCallPhone(supabaseUrl, dbHeaders, clientId) {
	let intake = null;
	let ghl = null;
	try {
		const res = await fetch(`${supabaseUrl}/rest/v1/onboarding_intake?select=phone_for_ads,contact_phone&client_id=eq.${encodeURIComponent(clientId)}&limit=1`, { headers: dbHeaders });
		if (res.ok) {
			const rows = await res.json().catch(() => null);
			intake = Array.isArray(rows) ? rows[0] || null : null;
		}
	} catch {
		intake = null;
	}
	try {
		const res = await fetch(`${supabaseUrl}/rest/v1/ghl_setup?select=main_phone&client_id=eq.${encodeURIComponent(clientId)}&limit=1`, { headers: dbHeaders });
		if (res.ok) {
			const rows = await res.json().catch(() => null);
			ghl = Array.isArray(rows) ? rows[0] || null : null;
		}
	} catch {
		ghl = null;
	}
	return storedClientPhone(intake, ghl);
}
/** What a dry run and a publish report when the 9:16 was left off. */
function facebookOnlyPlan() {
	return {
		image: "4:5",
		size_key: "feed",
		placements: FACEBOOK_FEED_SPEC,
		customization_rules: 0,
		left_off: "9:16"
	};
}
function creativeParams(input) {
	if (input.facebookOnly) return facebookOnlyParams(input);
	const { hashes, spec, leadFormId, linkUrl, primaryText, headline, description, ctaType } = input;
	const sizeKeys = Object.keys(hashes);
	const texts = textLists(input);
	if (texts && (input.video || sizeKeys.length <= 1)) return textOptionsParams(input, texts, hashes);
	if (input.video) return {
		name: input.name,
		object_story_spec: {
			page_id: input.pageId,
			...input.instagramUserId ? { instagram_user_id: input.instagramUserId } : {},
			video_data: {
				video_id: input.video.id,
				message: primaryText,
				title: headline || void 0,
				link_description: description || void 0,
				image_url: input.video.thumbUrl || void 0,
				call_to_action: {
					type: ctaType,
					value: spec.needs_form ? { lead_gen_form_id: leadFormId } : { link: buttonLink(input) }
				}
			}
		},
		degrees_of_freedom_spec: NO_ENHANCEMENTS
	};
	if (sizeKeys.length <= 1) return {
		name: input.name,
		object_story_spec: {
			page_id: input.pageId,
			link_data: {
				link: linkUrl,
				message: primaryText,
				name: headline || void 0,
				description: description || void 0,
				image_hash: hashes[sizeKeys[0]],
				call_to_action: {
					type: ctaType,
					value: spec.needs_form ? { lead_gen_form_id: leadFormId } : { link: buttonLink(input) }
				}
			}
		},
		degrees_of_freedom_spec: NO_ENHANCEMENTS
	};
	const images = sizeKeys.map((key) => ({
		hash: hashes[key],
		adlabels: [{ name: `img_${key}` }]
	}));
	const bodies = texts ? texts.bodies : [primaryText];
	const titles = texts ? texts.titles : headline ? [headline] : [];
	const descs = texts ? texts.descs.slice(0, 1) : description ? [description] : [];
	const labelled = (list, name) => list.map((text) => ({
		text,
		adlabels: [{ name }]
	}));
	const rules = placementRulePlan(sizeKeys).rules.map((rule) => ({
		customization_spec: rule.customization_spec,
		...rule.is_default ? { is_default: true } : {},
		priority: rule.priority,
		image_label: { name: `img_${rule.size_key}` },
		body_label: { name: "body" },
		title_label: titles.length ? { name: "title" } : void 0,
		description_label: descs.length ? { name: "desc" } : void 0,
		link_url_label: { name: "link" }
	}));
	if (rules.length < 2) return singleImageCreative(input, DEFAULT_SIZE_ORDER.find((k) => hashes[k]) || sizeKeys[0]);
	return {
		name: input.name,
		object_story_spec: {
			page_id: input.pageId,
			...input.instagramUserId ? { instagram_user_id: input.instagramUserId } : {}
		},
		asset_feed_spec: {
			ad_formats: ["SINGLE_IMAGE"],
			optimization_type: "PLACEMENT",
			images,
			bodies: labelled(bodies, "body"),
			titles: titles.length ? labelled(titles, "title") : void 0,
			descriptions: descs.length ? labelled(descs, "desc") : void 0,
			link_urls: [{
				website_url: linkUrl,
				adlabels: [{ name: "link" }]
			}],
			call_to_action_types: [ctaType],
			call_to_actions: spec.needs_form ? [{
				type: ctaType,
				value: { lead_gen_form_id: leadFormId }
			}] : ctaType === "CALL_NOW" ? [callNowCta(buttonLink(input))] : void 0,
			asset_customization_rules: rules
		},
		degrees_of_freedom_spec: NO_ENHANCEMENTS
	};
}
/**
* Images -> creative -> ad, for one ad.
*
* Pulled out of the publish action because the batch path needs exactly the
* same three steps, once per creative, into the same ad set. Everything it
* touches is passed in: it creates nothing that outlives the ad set it is
* given, and it never decides which ad set that is.
*/
async function buildAd(input) {
	let hashes = {};
	let measured = {};
	const givenKeys = Object.entries(input.images || {}).filter(([, url]) => Boolean(url)).map(([key]) => key);
	const facebookOnly = !input.video && !input.instagramUserId && givenKeys.includes("story") && givenKeys.length > 1;
	if (facebookOnly && !givenKeys.includes("feed")) throw new GraphError("No Instagram account is linked, and there is no 4:5 feed image to publish on Facebook. The 9:16 was not used. Nothing was published.", {
		step: "facebook only",
		reason: "needs_instagram"
	});
	const images = facebookOnly ? { feed: String((input.images || {}).feed || "") } : input.images;
	if (!input.video) {
		const entries = Object.entries(images || {}).filter(([, url]) => Boolean(url));
		if (entries.length === 0) throw new GraphError("No ad image was given to publish.", { step: "upload image" });
		const uploaded = await Promise.all(entries.map(async ([key, url]) => [key, await uploadImage(input.account, url, input.token)]));
		measured = Object.fromEntries(uploaded);
		hashes = Object.fromEntries(uploaded.map(([key, image]) => [key, image.hash]));
		if (input.into) input.into.image_hash = uploaded[0][1].hash;
	} else {
		if (!input.video.thumbUrl) throw new GraphError("That video has no cover frame yet, and Meta will not take a video ad without one. Re-check the video in the publish panel — Meta usually has thumbnails within a minute of finishing the upload.", {
			step: "video thumbnail",
			video_id: input.video.id
		});
		if (input.into) input.into.video_id = input.video.id;
	}
	const texts = textLists(input);
	const params = creativeParams({
		name: `${input.adName || input.client.name} — creative`,
		pageId: input.client.meta_page_id,
		linkUrl: input.linkUrl,
		primaryText: input.primaryText,
		headline: input.headline,
		description: input.description,
		primaryTexts: input.primaryTexts,
		headlines: input.headlines,
		descriptions: input.descriptions,
		ctaType: input.ctaType,
		callLink: input.callLink,
		spec: input.spec,
		leadFormId: input.leadFormId,
		instagramUserId: input.instagramUserId,
		facebookOnly,
		hashes,
		video: input.video
	});
	const facebookNote = facebookOnly ? {
		fallback: "facebook_only",
		needs_instagram: false,
		per_placement: false,
		note: FACEBOOK_ONLY_NOTE,
		placement_note: FACEBOOK_ONLY_NOTE,
		plan: facebookOnlyPlan()
	} : null;
	if (input.dryRun) {
		await graphPost(`${input.account}/adcreatives`, {
			...params,
			execution_options: ["validate_only"]
		}, input.token, "validate creative");
		return {
			creative_id: "",
			ad_id: "",
			image_hashes: hashes,
			sizes: Object.keys(hashes),
			video_id: input.video?.id || "",
			validated: params,
			...facebookNote || {}
		};
	}
	let creative;
	try {
		creative = await graphPost(`${input.account}/adcreatives`, params, input.token, "create creative");
	} catch (err) {
		if (facebookOnly) throw facebookOnlyFailure(err);
		if (!input.video && Object.keys(hashes).length > 1) {
			const why = err instanceof Error ? err.message : String(err);
			throw new GraphError(placementRefusalMessage(Object.keys(hashes), why), {
				step: "create creative",
				reason: "placement_creative_failed",
				...err instanceof GraphError ? { detail: err.detail } : {}
			});
		}
		throw err;
	}
	if (input.into) input.into.creative_id = creative.id;
	const adParams = (creativeId) => ({
		name: input.adName || `${input.client.name} — ${(/* @__PURE__ */ new Date()).toISOString().slice(0, 10)}`,
		adset_id: input.adsetId,
		creative: { creative_id: creativeId },
		status: "PAUSED"
	});
	let ad;
	let fellBack = false;
	try {
		ad = await graphPost(`${input.account}/ads`, adParams(creative.id), input.token, "create ad");
	} catch (err) {
		if (facebookOnly) {
			await graphPost(String(creative.id), {}, input.token, "discard creative", "DELETE").catch(() => {});
			throw facebookOnlyFailure(err);
		}
		const igIdentity = err instanceof GraphError && Number(err.detail?.subcode) === IG_IDENTITY_SUBCODE;
		if (!input.video && Object.keys(hashes).length > 1) {
			await graphPost(String(creative.id), {}, input.token, "discard creative", "DELETE").catch(() => {});
			const why = igIdentity ? "No Instagram account is linked, and Stories and Reels need one before a 9:16 can be assigned." : err instanceof Error ? err.message : String(err);
			throw new GraphError(placementRefusalMessage(Object.keys(hashes), why), {
				step: "create ad",
				reason: igIdentity ? "needs_instagram" : "placement_creative_failed",
				...err instanceof GraphError ? { detail: err.detail } : {}
			});
		}
		if (!igIdentity || !texts) throw err;
		const only = DEFAULT_SIZE_ORDER.find((k) => hashes[k]) || Object.keys(hashes)[0];
		const fallback = creativeParams({
			name: `${input.adName || input.client.name} — creative`,
			pageId: input.client.meta_page_id,
			linkUrl: input.linkUrl,
			primaryText: input.primaryText,
			headline: input.headline,
			description: input.description,
			ctaType: input.ctaType,
			callLink: input.callLink,
			spec: input.spec,
			leadFormId: input.leadFormId,
			instagramUserId: input.instagramUserId,
			hashes: input.video ? {} : { [only]: hashes[only] },
			video: input.video
		});
		const plain = await graphPost(`${input.account}/adcreatives`, fallback, input.token, "create creative");
		ad = await graphPost(`${input.account}/ads`, adParams(plain.id), input.token, "create ad");
		await graphPost(String(creative.id), {}, input.token, "discard creative", "DELETE").catch(() => {});
		creative = plain;
		fellBack = true;
		if (input.into) input.into.creative_id = plain.id;
	}
	if (input.into) input.into.ad_id = ad.id;
	const sizes = (fellBack ? [DEFAULT_SIZE_ORDER.find((k) => hashes[k])] : Object.keys(hashes)).filter(Boolean);
	const imagesAttached = sizes.map((key) => {
		const image = measured[key];
		const labeled = labelFor(key, image?.width, image?.height);
		return {
			hash: hashes[key],
			width: image?.width ?? null,
			height: image?.height ?? null,
			aspect_ratio: labeled.aspect_ratio,
			label: labeled.label,
			size_key: key
		};
	});
	const placement = facebookOnly ? {
		placement_note: FACEBOOK_ONLY_NOTE,
		serves: {
			story: null,
			reels: null,
			feed: imagesAttached[0] ? {
				hash: imagesAttached[0].hash,
				label: imagesAttached[0].label,
				size_key: "feed"
			} : null
		}
	} : imagesAttached.length ? publishPlacementReport(sizes, imagesAttached) : {
		placement_note: null,
		serves: null
	};
	return {
		creative_id: creative.id,
		ad_id: ad.id,
		image_hashes: hashes,
		sizes,
		per_placement: facebookOnly ? false : Object.keys(hashes).length > 1 && !fellBack,
		needs_instagram: facebookOnly ? false : fellBack,
		fallback: facebookOnly ? "facebook_only" : fellBack ? "needs_instagram" : null,
		note: facebookOnly ? FACEBOOK_ONLY_NOTE : null,
		placement_note: facebookOnly ? FACEBOOK_ONLY_NOTE : placement.placement_note,
		plan: facebookOnly ? facebookOnlyPlan() : null,
		images_attached: imagesAttached,
		serves: placement.serves,
		text_options: Boolean(texts) && !fellBack,
		validated: void 0
	};
}
const callerCheck = createCallerGuard({ env: (name) => Deno.env.get(name) || "" });
Deno.serve(async (req) => {
	if (req.method === "OPTIONS") return json({}, 200);
	const caller = await callerCheck(req);
	if (!caller.ok) return json({
		error: caller.error,
		reason: caller.reason,
		...caller.auth_status ? { auth_status: caller.auth_status } : {}
	}, caller.status);
	const token = Deno.env.get("META_ACCESS_TOKEN");
	if (!token) return json({ error: "META_ACCESS_TOKEN is not set on this project. Add it under Project Settings > Edge Functions > Secrets. See docs/meta-connection.md." }, 500);
	const supabaseUrl = Deno.env.get("SUPABASE_URL");
	const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
	const dbHeaders = {
		apikey: serviceKey,
		Authorization: `Bearer ${serviceKey}`,
		"Content-Type": "application/json"
	};
	let body;
	try {
		body = await req.json();
	} catch {
		return json({ error: "Expected a JSON body." }, 400);
	}
	const action = body.action || "publish";
	const created = {};
	try {
		if (action === "search_locations") {
			const query = String(body.query || "").trim();
			if (query.length < 2) return json({ locations: [] });
			return json({ locations: ((await graphGet("search", {
				type: "adgeolocation",
				location_types: JSON.stringify([
					"city",
					"region",
					"zip"
				]),
				q: query,
				limit: "25"
			}, token)).data || []).map((row) => ({
				key: row.key,
				type: row.type,
				name: row.name,
				region: row.region || "",
				country_code: row.country_code || "",
				country_name: row.country_name || "",
				label: [
					row.name,
					row.region,
					row.country_name
				].filter(Boolean).join(", ")
			})) });
		}
		const clientId = body.client_id;
		if (!clientId) return json({ error: "client_id is required." }, 400);
		const client = (await (await fetch(`${supabaseUrl}/rest/v1/clients?select=id,name,paused_at,meta_ad_account_id,meta_page_id,meta_pixel_id,website_url,privacy_policy_url&id=eq.${encodeURIComponent(clientId)}`, { headers: dbHeaders })).json())?.[0];
		if (!client) return json({ error: "That client was not found." }, 404);
		if (!client.meta_ad_account_id) return json({ error: `${client.name} has no Meta ad account connected. Set one on the client page first.` }, 400);
		const account = actId(client.meta_ad_account_id);
		if (action === "register_video" || action === "video_status") {
			const storagePath = String(body.storage_path || "").trim();
			const existing = (await (await fetch(`${supabaseUrl}/rest/v1/ad_videos?select=*&meta_account_id=eq.${encodeURIComponent(account)}` + (body.meta_video_id ? `&meta_video_id=eq.${encodeURIComponent(String(body.meta_video_id))}` : `&storage_path=eq.${encodeURIComponent(storagePath)}`), { headers: dbHeaders })).json())?.[0];
			if (action === "video_status" && !existing) return json({ error: "That video has not been sent to Meta yet." }, 404);
			let videoId = existing?.meta_video_id || "";
			if (!videoId) {
				if (!storagePath) return json({ error: "storage_path is required." }, 400);
				const fileUrl = bucketUrl(supabaseUrl, storagePath);
				const fileName = String(body.file_name || storagePath.split("/").pop() || "video");
				videoId = await uploadVideo(account, fileUrl, `${client.name} — ${fileName}`, token);
				await fetch(`${supabaseUrl}/rest/v1/ad_videos?on_conflict=storage_path,meta_account_id`, {
					method: "POST",
					headers: {
						...dbHeaders,
						Prefer: "resolution=merge-duplicates,return=minimal"
					},
					body: JSON.stringify({
						client_id: client.id,
						storage_path: storagePath,
						file_name: fileName,
						meta_account_id: account,
						meta_video_id: videoId,
						status: "processing",
						error: null
					})
				});
			}
			const state = await videoState(videoId, token);
			await fetch(`${supabaseUrl}/rest/v1/ad_videos?meta_video_id=eq.${encodeURIComponent(videoId)}&meta_account_id=eq.${encodeURIComponent(account)}`, {
				method: "PATCH",
				headers: {
					...dbHeaders,
					Prefer: "return=minimal"
				},
				body: JSON.stringify({
					status: state.status,
					thumb_url: state.thumb_url || null,
					error: state.error || null,
					updated_at: (/* @__PURE__ */ new Date()).toISOString()
				})
			});
			return json({
				meta_video_id: videoId,
				meta_account_id: account,
				storage_path: storagePath || existing?.storage_path || "",
				...state
			});
		}
		if (action === "list_campaigns") return json({ campaigns: ((await graphGet(`${account}/campaigns`, {
			fields: "id,name,objective,status,effective_status,daily_budget,lifetime_budget",
			limit: "50"
		}, token)).data || []).map((c) => ({
			...c,
			campaign_budget: Boolean(c.daily_budget || c.lifetime_budget)
		})) });
		if (action === "list_adsets") {
			const campaignId = String(body.campaign_id || "").trim();
			return json({ adsets: ((await graphGet(campaignId ? `${campaignId}/adsets` : `${account}/adsets`, {
				fields: "id,name,status,effective_status,account_id,campaign_id,daily_budget,lifetime_budget,optimization_goal,destination_type",
				limit: "100"
			}, token)).data || []).filter((a) => actId(String(a.account_id || "")) === account).map((a) => ({
				...a,
				objective: adsetObjective(a),
				live: String(a.effective_status || a.status || "").toUpperCase() === "ACTIVE"
			})) });
		}
		if (action === "discover_assets") {
			const pages = /* @__PURE__ */ new Map();
			try {
				const creatives = await graphGet(`${account}/adcreatives`, {
					fields: "object_story_spec{page_id}",
					limit: "100"
				}, token);
				for (const c of creatives.data || []) {
					const id = c?.object_story_spec?.page_id;
					if (!id) continue;
					const seen = pages.get(id);
					pages.set(id, {
						id,
						name: "",
						ads_using: (seen?.ads_using || 0) + 1
					});
				}
			} catch {}
			let solePromote = null;
			let promoteList = [];
			try {
				const promoted = await promotePages(account, token);
				solePromote = promoted.sole;
				promoteList = promoted.pages;
				for (const p of promoted.pages) {
					const seen = pages.get(p.id);
					if (seen) {
						if (!seen.name && p.name) seen.name = p.name;
					} else pages.set(p.id, {
						id: p.id,
						name: p.name,
						ads_using: 0
					});
				}
			} catch {
				solePromote = null;
			}
			try {
				const owned = await graphGet("me/accounts", {
					fields: "id,name",
					limit: "100"
				}, token);
				for (const p of owned.data || []) if (!pages.has(p.id)) pages.set(p.id, {
					id: p.id,
					name: p.name || "",
					ads_using: 0
				});
			} catch {}
			for (const page of pages.values()) {
				if (page.name) continue;
				try {
					page.name = (await graphGet(page.id, { fields: "name" }, token))?.name || "";
				} catch {}
			}
			let pixels = [];
			try {
				pixels = ((await graphGet(`${account}/adspixels`, {
					fields: "id,name",
					limit: "25"
				}, token)).data || []).map((x) => ({
					id: x.id,
					name: x.name || ""
				}));
			} catch {}
			const ranked = [...pages.values()].sort((a, b) => b.ads_using - a.ads_using);
			const used = ranked.find((p) => p.ads_using > 0);
			return json({
				pages: ranked,
				promote_pages: promoteList,
				pixels,
				suggested_page_id: used?.id || solePromote || null,
				suggested_pixel_id: pixels.length === 1 ? pixels[0].id : null
			});
		}
		if (action === "list_lead_forms" || action === "create_lead_form") {
			if (!client.meta_page_id) return json({ error: `${client.name} has no Facebook Page ID set. Instant forms live on the Page, so there is nowhere to put one yet.` }, 400);
			const pToken = await pageToken(client.meta_page_id, token);
			if (action === "list_lead_forms") return json({ forms: (await graphGet(`${client.meta_page_id}/leadgen_forms`, {
				fields: "id,name,status,leads_count,created_time",
				limit: "50"
			}, pToken)).data || [] });
			const questions = buildQuestions(body.questions);
			if (questions.length === 0) return json({ error: "A form needs at least one question." }, 400);
			const privacyUrl = body.privacy_policy_url || client.privacy_policy_url;
			if (!privacyUrl) return json({ error: `Meta requires a privacy policy URL on every instant form. Add one for ${client.name} on their Meta card, or type one on the form.` }, 400);
			return json({
				ok: true,
				form_id: (await graphPost(`${client.meta_page_id}/leadgen_forms`, {
					name: body.form_name || `${client.name} — enquiries`,
					questions,
					privacy_policy: {
						url: privacyUrl,
						link_text: "Privacy Policy"
					},
					follow_up_action_url: body.follow_up_url || client.website_url || privacyUrl,
					locale: "EN_US",
					block_display_for_non_targeted_viewer: false,
					...body.thank_you_message ? { thank_you_page: (() => {
						const site = String(body.follow_up_url || client.website_url || "").trim();
						return {
							title: "Thanks — we got it",
							body: body.thank_you_message,
							...site ? {
								button_type: "VIEW_WEBSITE",
								button_text: "Visit our website",
								website_url: site
							} : { button_type: "NONE" }
						};
					})() } : {}
				}, pToken, "create instant form")).id,
				name: body.form_name || null
			});
		}
		if (action === "upload_media") {
			if (client.paused_at) return json({ error: `${client.name} is paused, so nothing is uploaded. A paused client is left alone.` }, 400);
			const prepared = await prepareFiles(body.files, fetch);
			if (prepared.error) return json({ error: prepared.error }, 400);
			const dry = body.dry_run === true;
			if (!dry) {
				let accountStatus = null;
				try {
					accountStatus = (await graphGet(account, { fields: "account_status" }, token))?.account_status ?? null;
				} catch {
					accountStatus = null;
				}
				if (accountStatus !== null && Number(accountStatus) !== 1) return json({
					error: `Meta reports ${client.name}'s ad account as not active (status ${accountStatus}). Nothing can be sent to it until it is active again.`,
					code: "account_not_active"
				}, 409);
			}
			const tidy = (v, n) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);
			let who = "A team member";
			let whoKind = "team";
			if (caller.who === "the CRM") {
				who = tidy(body.actor, 80) || "the CRM";
				whoKind = "bot";
			} else if (/^[0-9a-f-]{36}$/i.test(String(caller.who || ""))) try {
				const prof = (await (await fetch(`${supabaseUrl}/rest/v1/profiles?select=name,email&user_id=eq.${caller.who}&limit=1`, { headers: dbHeaders })).json())?.[0];
				who = tidy(prof?.name || prof?.email, 80) || "A team member";
			} catch {
				who = "A team member";
			}
			const logRow = async (row) => {
				return (await fetch(`${supabaseUrl}/rest/v1/media_uploads`, {
					method: "POST",
					headers: {
						...dbHeaders,
						Prefer: "return=minimal"
					},
					body: JSON.stringify(row)
				})).ok;
			};
			const filesOut = [];
			let paced = false;
			for (const file of prepared.files) {
				if (file.status !== "ready") {
					filesOut.push({
						label: file.label,
						type: file.type,
						status: "error",
						error: file.error
					});
					continue;
				}
				if (dry) {
					filesOut.push({
						label: file.label,
						type: file.type,
						status: "ready",
						...file.width ? {
							width: file.width,
							height: file.height
						} : {}
					});
					continue;
				}
				if (paced) await new Promise((r) => setTimeout(r, 1200));
				paced = true;
				try {
					let imageHash = "";
					let videoId = "";
					if (file.type === "video") videoId = await uploadVideo(account, String(file.url), String(file.label), token);
					else {
						const bytes = await imageBytes(file, fetch);
						if (bytes.error || !bytes.bytes) throw new Error(bytes.error || "The picture could not be read.");
						imageHash = await uploadImageBytes(account, bytes.bytes, token, libraryFileName(file.label, bytes.ext), bytes.mime);
					}
					const metaId = imageHash || videoId;
					const logged = await logRow({
						client_id: client.id,
						who,
						who_kind: whoKind,
						label: file.label,
						media_type: file.type,
						meta_id: metaId,
						status: "uploaded",
						error: null
					});
					filesOut.push({
						label: file.label,
						type: file.type,
						status: "uploaded",
						...imageHash ? { image_hash: imageHash } : { video_id: videoId },
						...logged ? {} : { log_error: "The file is in the library, and the upload list could not be written." }
					});
				} catch (err) {
					const message = tidy(err instanceof Error ? err.message : err, 300) || "Meta refused the file.";
					await logRow({
						client_id: client.id,
						who,
						who_kind: whoKind,
						label: file.label || "file",
						media_type: file.type === "video" ? "video" : "image",
						meta_id: null,
						status: "failed",
						error: message
					}).catch(() => {});
					filesOut.push({
						label: file.label,
						type: file.type,
						status: "error",
						error: message
					});
				}
			}
			if (!dry && filesOut.some((f) => f.status === "uploaded")) {
				const stop = new AbortController();
				const timer = setTimeout(() => stop.abort(), 8e3);
				try {
					await (await fetch(`${supabaseUrl}/functions/v1/team-digest`, {
						method: "POST",
						headers: dbHeaders,
						body: JSON.stringify({
							action: "media_uploaded",
							client_id: client.id
						}),
						signal: stop.signal
					})).body?.cancel();
				} catch {} finally {
					clearTimeout(timer);
				}
			}
			return json({
				ok: true,
				...dry ? { dry_run: true } : {},
				files: filesOut,
				note: dry ? "Checked, and nothing was uploaded. No ad, ad set or campaign would be made." : "No ad, ad set or campaign was made. Files that landed are in the ad account media library."
			});
		}
		if (action === "send_to_library") {
			const stamp = String(body.stamp || "").trim();
			const images = body.images && typeof body.images === "object" ? body.images : {};
			const entries = Object.entries(images).filter(([, p]) => typeof p === "string" && p);
			if (!stamp || entries.length === 0) return json({ error: "stamp and at least one image path are required." }, 400);
			let status = null;
			try {
				status = (await graphGet(account, { fields: "account_status" }, token))?.account_status ?? null;
			} catch {
				status = null;
			}
			if (status !== null && Number(status) !== 1) return json({
				error: `Meta reports ${client.name}'s ad account as not active (status ${status}). Nothing can be sent to it until it is active again.`,
				code: "account_not_active"
			}, 409);
			const when = new Date(Number(stamp) || Date.now());
			const day = when.toISOString().slice(0, 10);
			const season = String(body.season || "").replace(/[^a-z]/gi, "").slice(0, 12);
			const slug = String(body.hook || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32).replace(/-+$/g, "");
			const hhmm = `${String(when.getUTCHours()).padStart(2, "0")}${String(when.getUTCMinutes()).padStart(2, "0")}`;
			const stem = [
				season,
				day,
				slug || hhmm
			].filter(Boolean).join("-");
			const hashes = {};
			for (const [key, path] of entries) {
				hashes[key] = (await uploadImage(account, bucketUrl(supabaseUrl, String(path)), token, `${stem}-${key}.png`)).hash;
				await new Promise((r) => setTimeout(r, 1200));
			}
			const sentAt = (/* @__PURE__ */ new Date()).toISOString();
			await fetch(`${supabaseUrl}/rest/v1/saved_ads?client_id=eq.${encodeURIComponent(clientId)}&stamp=eq.${encodeURIComponent(stamp)}`, {
				method: "PATCH",
				headers: {
					...dbHeaders,
					Prefer: "return=minimal"
				},
				body: JSON.stringify({
					meta_image_hashes: hashes,
					meta_library_at: sentAt
				})
			}).catch(() => {});
			return json({
				ok: true,
				hashes,
				sent_at: sentAt,
				ads_manager_url: `https://adsmanager.facebook.com/adsmanager/manage/campaigns?act=${account.replace("act_", "")}`,
				note: "The images are in the ad account now. In Ads Manager, open the left menu, All tools, Media library, and they are there under today's date. No ad was made."
			});
		}
		if (action === "pause_ad") {
			const adId = String(body.ad_id || "").trim();
			if (!adId) return json({ error: "ad_id is required." }, 400);
			await graphPost(adId, { status: "PAUSED" }, token, "pause ad");
			await fetch(`${supabaseUrl}/rest/v1/ad_daily?client_id=eq.${encodeURIComponent(clientId)}&ad_id=eq.${encodeURIComponent(adId)}`, {
				method: "PATCH",
				headers: {
					...dbHeaders,
					Prefer: "return=minimal"
				},
				body: JSON.stringify({ effective_status: "PAUSED" })
			}).catch(() => {});
			return json({
				ok: true,
				ad_id: adId,
				status: "PAUSED"
			});
		}
		if (action !== "publish" && action !== "publish_batch") return json({ error: `Unknown action "${action}".` }, 400);
		const batch = action === "publish_batch";
		const { image_url: imageUrl, images, objective = "OUTCOME_TRAFFIC", campaign_id: existingCampaignId, campaign_name: campaignName, adset_id: targetAdsetId, adset_name: adsetName, ad_name: adName, daily_budget_cents: dailyBudgetCents, locations = [], age_min: ageMin, age_max: ageMax, primary_text: primaryText, headline, description, cta = "LEARN_MORE", link_url: linkUrlIn, lead_form_id: leadFormId, lead_form_name: leadFormName, special_ad_categories: specialAdCategories = [], start_time: startTime, stamp, size_key: sizeKey, published_by: publishedBy } = body;
		const adInputs = batch ? Array.isArray(body.ads) ? body.ads : [] : [{
			stamp,
			size_key: sizeKey,
			images,
			image_url: imageUrl,
			primary_text: primaryText,
			headline,
			description,
			primary_texts: body.primary_texts,
			headlines: body.headlines,
			descriptions: body.descriptions,
			cta,
			ad_name: adName,
			link_url: linkUrlIn,
			lead_form_id: leadFormId,
			lead_form_name: leadFormName,
			video_id: body.video_id,
			video_thumb_url: body.video_thumb_url
		}];
		if (adInputs.length === 0) return json({ error: "No ads to publish — pick at least one saved creative." }, 400);
		if (adInputs.length > MAX_BATCH_ADS) return json({ error: `That is ${adInputs.length} ads in one go; ${MAX_BATCH_ADS} is the most one publish will do. Send the rest as a second batch into the same ad set.` }, 400);
		const reuseAdsetId = String(targetAdsetId || "").trim();
		let existingAdset = null;
		if (reuseAdsetId) {
			existingAdset = await graphGet(reuseAdsetId, { fields: "id,name,status,effective_status,account_id,campaign_id,daily_budget,lifetime_budget,optimization_goal,destination_type" }, token);
			if (actId(String(existingAdset?.account_id || "")) !== account) return json({ error: `That ad set does not belong to ${client.name}'s ad account. Pick one from the list rather than pasting an ID.` }, 400);
		}
		let campaignHoldsBudget = false;
		let campaignBudgetCents = null;
		const campaignIdIn = String(existingCampaignId || "").trim();
		if (!existingAdset && campaignIdIn) {
			const c = await graphGet(campaignIdIn, { fields: "id,account_id,daily_budget,lifetime_budget" }, token);
			if (actId(String(c?.account_id || "")) !== account) return json({ error: `That campaign does not belong to ${client.name}'s ad account. Pick one from the list rather than pasting an ID.` }, 400);
			campaignHoldsBudget = Boolean(Number(c?.daily_budget) || Number(c?.lifetime_budget));
			campaignBudgetCents = Number(c?.daily_budget) || null;
		}
		const objectiveKey = existingAdset ? adsetObjective(existingAdset) : OBJECTIVE_ALIASES[objective] || objective;
		const spec = OBJECTIVES[objectiveKey];
		if (!spec) return json({ error: `Unsupported objective "${objective}".` }, 400);
		if (!client.meta_page_id) return json({ error: `${client.name} has no Facebook Page ID set. An ad creative is a Page post, so Meta will not accept one without it. Add it on the client's Meta card.` }, 400);
		const ads = adInputs.map((a) => ({
			stamp: a.stamp ?? stamp,
			size_key: a.size_key ?? sizeKey,
			images: a.images && typeof a.images === "object" && Object.keys(a.images).length > 0 ? a.images : a.image_url ? { [String(a.size_key || sizeKey || "feed")]: a.image_url } : {},
			primary_text: a.primary_text ?? primaryText ?? listOf(a.primary_texts)[0],
			headline: a.headline ?? headline ?? listOf(a.headlines)[0],
			description: a.description ?? description ?? listOf(a.descriptions)[0],
			primary_texts: listOf(a.primary_texts),
			headlines: listOf(a.headlines),
			descriptions: listOf(a.descriptions),
			cta: String(a.cta || cta).toUpperCase(),
			phone: a.phone ?? body.phone ?? "",
			call_link: "",
			phone_e164: "",
			ad_name: a.ad_name ?? adName,
			lead_form_id: a.lead_form_id ?? leadFormId,
			lead_form_name: a.lead_form_name ?? leadFormName,
			link_url: a.link_url || linkUrlIn || "",
			video_id: a.video_id ?? body.video_id,
			video_thumb_url: a.video_thumb_url ?? body.video_thumb_url
		}));
		const pagesRes = await fetch(`${supabaseUrl}/rest/v1/landing_pages?client_id=eq.${encodeURIComponent(clientId)}&select=id,url,label,purpose,is_primary,created_at`, { headers: dbHeaders });
		if (!pagesRes.ok) return json({ error: "Could not read this client’s landing pages. Nothing was published." }, 502);
		const landingRows = await pagesRes.json().catch(() => null);
		if (!Array.isArray(landingRows)) return json({ error: "Could not read this client’s landing pages. Nothing was published." }, 502);
		const adLinks = [];
		for (const [i, a] of ads.entries()) {
			const which = batch ? `Ad ${i + 1}${a.ad_name ? ` ("${a.ad_name}")` : ""}` : "This ad";
			if (!a.video_id && Object.keys(a.images).length === 0) return json({ error: `${which} has no image or video to publish.` }, 400);
			if (!a.primary_text) return json({ error: `${which} has no primary text — that is the copy above the image.` }, 400);
			if (!CTA_TYPES.has(a.cta)) return json({ error: `"${a.cta}" is not a call-to-action Meta accepts.` }, 400);
			const resolved = resolveAdLink(a.link_url, landingRows);
			if (resolved.error) return json({ error: resolved.error === "This client has no landing page yet. Add one under Content > Landing pages, or pass a link." ? NO_LANDING_PAGE : `${which}: ${resolved.error}` }, 400);
			a.link_url = resolved.link;
			adLinks.push({
				link: resolved.link,
				landing_page: resolved.landing_page,
				source: resolved.source
			});
			if (!spec.needs_form && a.cta === "CALL_NOW") {
				let stored = "";
				if (!String(a.phone || "").trim()) stored = await readStoredCallPhone(supabaseUrl, dbHeaders, clientId);
				const resolved = resolveCallPhone(a.phone, stored);
				if (resolved.error) return json({ error: `${which}: ${resolved.error}` }, 400);
				a.call_link = resolved.tel;
				a.phone_e164 = resolved.e164;
			}
			if (spec.needs_form && !a.lead_form_id) return json({ error: `${which} needs an instant form — pick or create one before publishing.` }, 400);
		}
		if (!existingAdset && !body.dry_run) {
			if (spec.needs_pixel && !client.meta_pixel_id) return json({ error: `Optimising for leads needs a pixel: Meta has to be told which conversion event to chase. Add ${client.name}'s pixel ID, or publish this as a Traffic campaign instead.` }, 400);
			if (!campaignHoldsBudget && Math.round(Number(dailyBudgetCents) || 0) < MIN_DAILY_BUDGET_CENTS) return json({ error: `Daily budget must be at least $${(MIN_DAILY_BUDGET_CENTS / 100).toFixed(2)}.` }, 400);
			if (!Array.isArray(locations) || locations.length === 0) return json({ error: "Pick at least one location to target." }, 400);
		}
		const budget = Math.round(Number(dailyBudgetCents) || 0);
		const wantsPlacements = ads.some((a) => Object.keys(a.images).length > 1);
		const wantsTexts = ads.some((a) => a.primary_texts.length > 1 || a.headlines.length > 1 || a.descriptions.length > 1);
		const ig = wantsPlacements || wantsTexts ? await instagramId(account, token, String(client.meta_page_id || "")) : {
			id: "",
			source: ""
		};
		const igUserId = ig.id;
		if (body.dry_run) {
			const checks = [];
			for (const [i, a] of ads.entries()) try {
				const built = await buildAd({
					account,
					token,
					client,
					spec,
					linkUrl: a.link_url,
					leadFormId: a.lead_form_id,
					ctaType: a.cta,
					callLink: a.call_link || void 0,
					adsetId: "",
					images: a.images,
					video: a.video_id ? {
						id: a.video_id,
						thumbUrl: a.video_thumb_url
					} : void 0,
					primaryText: a.primary_text,
					headline: a.headline,
					description: a.description,
					primaryTexts: a.primary_texts,
					headlines: a.headlines,
					descriptions: a.descriptions,
					adName: a.ad_name,
					instagramUserId: igUserId,
					dryRun: true
				});
				checks.push({
					ok: true,
					ad: i + 1,
					link: a.link_url,
					landing_page: adLinks[i]?.landing_page || null,
					sizes: built.sizes,
					sent: built.validated,
					...a.cta === "CALL_NOW" && a.phone_e164 ? {
						phone: maskCallPhone(a.phone_e164),
						call_to_action: callNowCta(a.call_link)
					} : { call_to_action: built.validated?.object_story_spec?.link_data?.call_to_action || built.validated?.object_story_spec?.video_data?.call_to_action || (built.validated?.asset_feed_spec?.call_to_actions || [])[0] || {
						type: a.cta,
						value: spec.needs_form ? { lead_gen_form_id: a.lead_form_id } : { link: a.link_url }
					} },
					...built.note ? { note: built.note } : {},
					...built.fallback ? { fallback: built.fallback } : {},
					...built.placement_note ? { placement_note: built.placement_note } : {},
					...built.plan ? { plan: built.plan } : {}
				});
			} catch (err) {
				checks.push({
					ok: false,
					ad: i + 1,
					error: err instanceof Error ? err.message : String(err),
					detail: err instanceof GraphError ? err.detail : void 0
				});
			}
			return json({
				ok: checks.every((c) => c.ok),
				dry_run: true,
				objective: objectiveKey,
				checks
			});
		}
		let campaignId = existingAdset ? String(existingAdset.campaign_id) : existingCampaignId;
		if (campaignId) {} else {
			const campaign = await graphPost(`${account}/campaigns`, {
				name: campaignName || `${client.name} — ${spec.label}`,
				objective: spec.campaign_objective,
				status: "PAUSED",
				special_ad_categories: specialAdCategories,
				daily_budget: budget,
				bid_strategy: "LOWEST_COST_WITHOUT_CAP"
			}, token, "create campaign");
			campaignId = campaign.id;
			created.campaign_id = campaign.id;
			campaignHoldsBudget = true;
			campaignBudgetCents = budget;
		}
		let adsetId;
		if (existingAdset) adsetId = String(existingAdset.id);
		else {
			const adset = await graphPost(`${account}/adsets`, {
				name: adsetName || `${client.name} — ${(/* @__PURE__ */ new Date()).toISOString().slice(0, 10)}`,
				campaign_id: campaignId,
				...campaignHoldsBudget ? {} : {
					daily_budget: budget,
					bid_strategy: "LOWEST_COST_WITHOUT_CAP"
				},
				billing_event: spec.billing_event,
				optimization_goal: spec.optimization_goal,
				targeting: buildTargeting(locations, ageMin, ageMax),
				promoted_object: spec.needs_pixel ? {
					pixel_id: client.meta_pixel_id,
					custom_event_type: "LEAD"
				} : spec.needs_form ? { page_id: client.meta_page_id } : void 0,
				destination_type: spec.destination_type,
				start_time: startTime || void 0,
				status: "PAUSED"
			}, token, "create ad set");
			adsetId = adset.id;
			created.adset_id = adset.id;
		}
		const record = async (a, built) => {
			try {
				return (await fetch(`${supabaseUrl}/rest/v1/published_ads`, {
					method: "POST",
					headers: {
						...dbHeaders,
						Prefer: "return=minimal"
					},
					body: JSON.stringify({
						client_id: clientId,
						stamp: a.stamp ? String(a.stamp) : null,
						size_key: built.sizes.join(",") || null,
						ad_account_id: client.meta_ad_account_id,
						campaign_id: campaignId,
						campaign_name: campaignName || null,
						adset_id: adsetId,
						adset_name: existingAdset ? existingAdset.name || null : adsetName || null,
						creative_id: built.creative_id,
						ad_id: built.ad_id,
						ad_name: a.ad_name || null,
						objective: objectiveKey,
						daily_budget_cents: existingAdset ? Number(existingAdset.daily_budget) || null : campaignHoldsBudget ? campaignBudgetCents : budget,
						locations: existingAdset ? null : locations,
						lead_form_id: a.lead_form_id || null,
						lead_form_name: a.lead_form_name || null,
						video_id: a.video_id || null,
						status: "PAUSED",
						published_by: publishedBy || null
					})
				})).ok;
			} catch {
				return false;
			}
		};
		const results = [];
		for (const [i, a] of ads.entries()) {
			const progress = batch ? {} : created;
			try {
				const built = await buildAd({
					account,
					token,
					client,
					spec,
					linkUrl: a.link_url,
					leadFormId: a.lead_form_id,
					ctaType: a.cta,
					callLink: a.call_link || void 0,
					adsetId,
					images: a.images,
					video: a.video_id ? {
						id: a.video_id,
						thumbUrl: a.video_thumb_url
					} : void 0,
					primaryText: a.primary_text,
					headline: a.headline,
					description: a.description,
					primaryTexts: a.primary_texts,
					headlines: a.headlines,
					descriptions: a.descriptions,
					adName: a.ad_name,
					instagramUserId: igUserId,
					into: progress
				});
				results.push({
					ok: true,
					stamp: a.stamp ?? null,
					ad_name: a.ad_name ?? null,
					link: a.link_url,
					landing_page: adLinks[i]?.landing_page || null,
					creative_id: built.creative_id,
					ad_id: built.ad_id,
					sizes: built.sizes,
					per_placement: built.per_placement,
					needs_instagram: built.needs_instagram,
					fallback: built.fallback,
					...built.note ? { note: built.note } : {},
					...built.plan ? { plan: built.plan } : {},
					...ig.source === "page_backed" ? { instagram_source: "page_backed" } : {},
					placement_note: built.placement_note,
					images_attached: built.images_attached,
					serves: built.serves,
					text_options: built.text_options,
					recorded: await record(a, built)
				});
			} catch (err) {
				if (!batch) throw err;
				results.push({
					ok: false,
					stamp: a.stamp ?? null,
					ad_name: a.ad_name ?? `Ad ${i + 1}`,
					error: err instanceof Error ? err.message : String(err),
					detail: err instanceof GraphError ? err.detail : void 0,
					created: Object.keys(progress).length > 0 ? progress : void 0
				});
			}
		}
		const succeeded = results.filter((r) => r.ok);
		const sameLink = adLinks.length > 0 && adLinks.every((d) => d.link === adLinks[0].link);
		const samePage = adLinks.length > 0 && adLinks.every((d) => d.source === "landing_page" && d.landing_page?.url === adLinks[0].landing_page?.url);
		return json({
			ok: succeeded.length > 0,
			status: "PAUSED",
			recorded: succeeded.every((r) => r.recorded !== false),
			needs_instagram: succeeded.some((r) => r.needs_instagram),
			...(() => {
				const notes = [...new Set(succeeded.map((r) => r.fallback === "facebook_only" ? String(r.note || "") : "").filter(Boolean))];
				return notes.length ? { note: notes.join(" ") } : {};
			})(),
			...created,
			campaign_id: campaignId,
			adset_id: adsetId,
			...batch ? {
				results,
				published: succeeded.length,
				failed: results.length - succeeded.length
			} : {
				per_placement: succeeded[0]?.per_placement ?? false,
				fallback: succeeded[0]?.fallback ?? null,
				...succeeded[0]?.note ? { note: succeeded[0].note } : {},
				...succeeded[0]?.instagram_source ? { instagram_source: succeeded[0].instagram_source } : {},
				placement_note: succeeded[0]?.placement_note ?? null,
				images_attached: succeeded[0]?.images_attached ?? [],
				serves: succeeded[0]?.serves ?? null,
				sizes: succeeded[0]?.sizes ?? []
			},
			link: sameLink ? adLinks[0].link : null,
			landing_page: samePage ? adLinks[0].landing_page : null,
			link_source: sameLink ? adLinks[0].source : null,
			reused_adset: Boolean(existingAdset),
			adset_live: String(existingAdset?.effective_status || existingAdset?.status || "").toUpperCase() === "ACTIVE",
			ads_manager_url: `https://adsmanager.facebook.com/adsmanager/manage/ads?act=${client.meta_ad_account_id}&selected_adset_ids=${adsetId}`
		});
	} catch (err) {
		const partial = Object.keys(created).length > 0 ? { created } : {};
		if (err instanceof GraphError) return json({
			error: err.message,
			detail: err.detail,
			...partial
		}, 502);
		return json({
			error: String(err instanceof Error ? err.message : err),
			...partial
		}, 500);
	}
});
//#endregion
