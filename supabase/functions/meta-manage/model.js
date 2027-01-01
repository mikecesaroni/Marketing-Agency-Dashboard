//#region supabase/functions/_shared/adPlacement.js
const text$1 = (v) => String(v ?? "").replace(/\s+/g, " ").trim();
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
/** Drop access_token from a Meta image URL before it leaves the function. */
function publicImageUrl(url) {
	const raw = text$1(url);
	if (!raw) return null;
	try {
		const parsed = new URL(raw);
		parsed.searchParams.delete("access_token");
		return parsed.toString();
	} catch {
		return raw.replace(/([?&])access_token=[^&]*/g, "$1").replace(/[?&]$/, "").replace(/\?&/, "?") || null;
	}
}
function labelNames(adlabels) {
	const names = [];
	for (const label of Array.isArray(adlabels) ? adlabels : []) {
		const name = text$1(typeof label === "string" ? label : label?.name);
		if (name && !names.includes(name)) names.push(name);
	}
	return names;
}
function pushHash(into, hash, adlabels) {
	const id = text$1(hash);
	if (!id) return;
	const found = into.find((row) => row.hash === id);
	const labels = labelNames(adlabels);
	if (found) {
		for (const name of labels) if (!found.adlabels.includes(name)) found.adlabels.push(name);
		return;
	}
	into.push({
		hash: id,
		adlabels: labels
	});
}
/** Image hashes on a creative, in the order they are trusted. */
function hashesFromCreative(creative) {
	const out = [];
	const spec = creative?.object_story_spec || {};
	const feed = creative?.asset_feed_spec || {};
	const link = spec.link_data || {};
	pushHash(out, link.image_hash, []);
	for (const child of link.child_attachments || []) pushHash(out, child?.image_hash, []);
	pushHash(out, spec.video_data?.image_hash, []);
	for (const image of feed.images || []) pushHash(out, image?.hash, image?.adlabels);
	return out;
}
function videosFromCreative(creative) {
	const out = [];
	const spec = creative?.object_story_spec || {};
	const feed = creative?.asset_feed_spec || {};
	const push = (videoId, thumbnail, adlabels) => {
		const id = text$1(videoId);
		if (!id || out.some((row) => row.video_id === id)) return;
		out.push({
			video_id: id,
			thumbnail_hash: text$1(thumbnail) || null,
			adlabels: labelNames(adlabels)
		});
	};
	push(spec.video_data?.video_id, spec.video_data?.image_hash, []);
	for (const video of feed.videos || []) push(video?.video_id, video?.thumbnail_hash, video?.adlabels);
	return out;
}
const NO_PLACEMENT_NOTE = "This creative has no placement feed. One image serves every placement, and Meta crops or pads it to fit.";
function imageRecord(row, byHash) {
	const known = byHash[row.hash] || {};
	const aspect = aspectOf(known.width, known.height);
	return {
		hash: row.hash,
		adlabels: row.adlabels,
		width: Number(known.width) > 0 ? Number(known.width) : null,
		height: Number(known.height) > 0 ? Number(known.height) : null,
		aspect_ratio: aspect.aspect_ratio,
		label: aspect.label,
		url: publicImageUrl(known.url)
	};
}
function ruleImage(rule, images) {
	const name = text$1(rule?.image_label?.name || rule?.image_label);
	if (!name) return null;
	return images.find((image) => image.adlabels.includes(name)) || null;
}
/**
* creative: a Graph creative.
* byHash: { [hash]: { width, height, url, name } } from adimages. Optional.
* Returns the placement read: images, videos, rules, serves, per_placement.
* Does not return the raw creative, so an access token on an image URL cannot
* ride out inside it.
*/
function placementFromCreative(creative, byHash = {}) {
	const images = hashesFromCreative(creative).map((row) => imageRecord(row, byHash));
	const videos = videosFromCreative(creative);
	const feed = creative?.asset_feed_spec;
	const rules = (Array.isArray(feed?.asset_customization_rules) ? feed.asset_customization_rules : []).map((rule) => {
		const image = ruleImage(rule, images);
		const spec = rule?.customization_spec && typeof rule.customization_spec === "object" ? rule.customization_spec : {};
		return {
			customization_spec: spec,
			image_label: text$1(rule?.image_label?.name || rule?.image_label) || null,
			video_label: text$1(rule?.video_label?.name || rule?.video_label) || null,
			is_default: Boolean(rule?.is_default) || Object.keys(spec).length === 0,
			priority: Number.isFinite(Number(rule?.priority)) ? Number(rule.priority) : null,
			hash: image?.hash || null,
			label: image?.label || null
		};
	});
	const placementRules = feed?.optimization_type === "PLACEMENT" && rules.some((rule) => !rule.is_default);
	const byLabel = {};
	for (const image of images) for (const name of image.adlabels) byLabel[name] = image;
	const defaultRule = rules.find((rule) => rule.is_default) || null;
	const defaultImage = defaultRule && images.find((image) => image.hash === defaultRule.hash) || images[0] || null;
	const imageOf = (rule) => serveBrief(images.find((row) => row.hash === rule.hash));
	const serves = placementRules ? assignServes(rules, imageOf, serveBrief(images[0])) : {
		story: serveBrief(defaultImage),
		reels: serveBrief(defaultImage),
		feed: serveBrief(defaultImage)
	};
	return {
		per_placement: Boolean(placementRules),
		placement_note: placementRules ? null : NO_PLACEMENT_NOTE,
		images,
		videos,
		rules: placementRules ? rules : [],
		serves
	};
}
function serveBrief(image) {
	if (!image?.hash) return null;
	return {
		hash: image.hash,
		label: image.label || "other",
		adlabels: image.adlabels || []
	};
}
/** adimages GET body → { [hash]: { width, height, url, name } }. */
function adImagesByHash(body) {
	const rows = [];
	if (Array.isArray(body?.data)) rows.push(...body.data);
	const images = body?.images;
	if (images && typeof images === "object" && !Array.isArray(images)) rows.push(...Object.values(images));
	const out = {};
	for (const row of rows) {
		const hash = text$1(row?.hash);
		if (!hash) continue;
		out[hash] = {
			width: Number(row.width) > 0 ? Number(row.width) : null,
			height: Number(row.height) > 0 ? Number(row.height) : null,
			url: publicImageUrl(row.url),
			name: text$1(row.name) || null
		};
	}
	return out;
}
//#endregion
//#region supabase/functions/_shared/customAudiences.js
const AUDIENCE_ID = /^\d{5,30}$/;
function finiteNumber(value) {
	if (value == null || value === "") return null;
	const n = Number(value);
	return Number.isFinite(n) ? n : null;
}
/**
* true when the lower bound is at least 1,000.
* false when the upper bound is under 1,000.
* null when Meta has not finished filling the audience, so neither bound decides it.
*/
function meets1000Minimum(lower, upper) {
	const lo = finiteNumber(lower);
	const hi = finiteNumber(upper);
	if (lo != null && lo >= 1e3) return true;
	if (hi != null && hi < 1e3) return false;
	return null;
}
function statusOf(value) {
	if (value == null || value === "") return null;
	if (typeof value === "string") {
		const description = value.trim().slice(0, 200);
		return description ? {
			code: null,
			description
		} : null;
	}
	if (typeof value !== "object" || Array.isArray(value)) return null;
	const code = finiteNumber(value.code);
	const description = value.description == null ? null : String(value.description).trim().slice(0, 200) || null;
	if (code == null && !description) return null;
	return {
		code,
		description
	};
}
/** One row from act_<id>/customaudiences, with the 1,000-person flag. */
function shapeCustomAudience(row) {
	if (!row || typeof row !== "object") return null;
	const id = String(row.id || "").trim();
	if (!id) return null;
	const lower = finiteNumber(row.approximate_count_lower_bound);
	const upper = finiteNumber(row.approximate_count_upper_bound);
	const days = finiteNumber(row.retention_days);
	let rule = row.rule ?? null;
	if (typeof rule === "string") try {
		rule = JSON.parse(rule);
	} catch {
		rule = row.rule;
	}
	return {
		id,
		name: row.name == null ? "" : String(row.name),
		subtype: row.subtype == null || row.subtype === "" ? null : String(row.subtype),
		approximate_count_lower_bound: lower,
		approximate_count_upper_bound: upper,
		delivery_status: statusOf(row.delivery_status),
		operation_status: statusOf(row.operation_status),
		retention_days: days == null ? null : Math.round(days),
		time_created: row.time_created == null || row.time_created === "" ? null : String(row.time_created),
		rule: rule ?? null,
		meets_1000_minimum: meets1000Minimum(lower, upper)
	};
}
/**
* custom_audiences or excluded_custom_audiences from a caller.
* Omitted (and null) means leave the ad set's list alone.
* [] means clear it. Entries are "12345" or { id: "12345" }.
*/
function normalizeAudienceList(raw, field) {
	if (raw === void 0 || raw === null) return { omitted: true };
	if (!Array.isArray(raw)) return { error: `${field} has to be a list of audience ids, like ["12345"] or [{ "id": "12345" }].` };
	if (raw.length > 50) return { error: `${field} takes 50 audiences at most.` };
	const list = [];
	const seen = /* @__PURE__ */ new Set();
	for (const item of raw) {
		let id = "";
		if (typeof item === "string" || typeof item === "number") id = String(item).trim();
		else if (item && typeof item === "object" && !Array.isArray(item) && item.id != null && typeof item.id !== "object") id = String(item.id).trim();
		else return { error: `${field} entries are audience ids, like "12345" or { id: "12345" }.` };
		if (!AUDIENCE_ID.test(id)) return { error: `${field} has "${String(id).slice(0, 40)}" which is not a custom audience id.` };
		if (seen.has(id)) return { error: `${field} lists ${id} twice.` };
		seen.add(id);
		list.push({ id });
	}
	return { list };
}
/** The id that is in both lists, or ''. */
function audienceOverlap(include, exclude) {
	const inc = new Set((Array.isArray(include) ? include : []).map((item) => String(item?.id || item || "")));
	for (const item of Array.isArray(exclude) ? exclude : []) {
		const id = String(item?.id || item || "");
		if (id && inc.has(id)) return id;
	}
	return "";
}
/** [{ id, name }] for a targeting read. name is null when Meta left it off. */
function namedAudiences(list) {
	if (!Array.isArray(list)) return [];
	const out = [];
	for (const item of list) {
		if (!item || typeof item !== "object") continue;
		const id = String(item.id || "").trim();
		if (!id) continue;
		const name = item.name == null || item.name === "" ? null : String(item.name);
		out.push({
			id,
			name
		});
	}
	return out;
}
//#endregion
//#region supabase/functions/_shared/adSetTargeting.js
const LIVE_IN_ONLY = ["home"];
const WRITABLE = ["home", "recent"];
const POSITION = /^[a-z0-9_]{1,40}$/;
function plainObject(value) {
	return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
function judgeLocationTypes(raw) {
	if (!Array.isArray(raw) || !raw.length) return { error: "location_types has to be a non-empty list of \"home\", \"recent\", or both. travel_in was removed. frequently_in is not sent: Meta may add it on a read when both home and recent are set." };
	const seen = /* @__PURE__ */ new Set();
	for (const item of raw) {
		const name = typeof item === "string" ? item.trim() : "";
		if (!WRITABLE.includes(name)) return { error: `location_types only takes "home" and "recent". "${name || (typeof item === "string" ? item : "that value")}" is not one Meta accepts here. travel_in was removed. frequently_in is not sent: Meta may add it on a read when both home and recent are set.` };
		seen.add(name);
	}
	return { location_types: WRITABLE.filter((name) => seen.has(name)) };
}
/** true and 1 turn Advantage+ audience on. false and 0 turn it off. */
function advantageFlag(raw) {
	if (raw === 0 || raw === false) return 0;
	if (raw === 1 || raw === true) return 1;
	return null;
}
function judgeAdvantage(raw) {
	if (!plainObject(raw)) return { error: "targeting_automation has to be { advantage_audience: 0 or 1 }." };
	const keys = Object.keys(raw);
	if (keys.length !== 1 || keys[0] !== "advantage_audience") return { error: "targeting_automation has to be { advantage_audience: 0 or 1 } and nothing else." };
	const advantage = advantageFlag(raw.advantage_audience);
	if (advantage == null) return { error: "advantage_audience has to be true, false, 0 or 1." };
	return { advantage_audience: advantage };
}
const UNAPPLIED_TARGETING_KEYS = [
	"age_min",
	"age_max",
	"age_range",
	"genders",
	"flexible_spec",
	"targeting",
	"interests",
	"behaviors",
	"locales",
	"publisher_platforms",
	"facebook_positions",
	"instagram_positions",
	"messenger_positions",
	"audience_network_positions",
	"whatsapp_positions",
	"device_platforms",
	"targeting_relaxation_types",
	"exclusions",
	"individual_setting"
];
/**
* custom_audiences and excluded_custom_audiences, when the caller sent them.
* Omitted means leave them. [] clears that list. The same id in both is refused.
*/
function audienceChoice(body) {
	const include = normalizeAudienceList(body.custom_audiences, "custom_audiences");
	if (include.error) return include;
	const exclude = normalizeAudienceList(body.excluded_custom_audiences, "excluded_custom_audiences");
	if (exclude.error) return exclude;
	if (!include.omitted && !exclude.omitted) {
		const clash = audienceOverlap(include.list, exclude.list);
		if (clash) return { error: `Audience ${clash} is in both custom_audiences and excluded_custom_audiences. Send it in one list.` };
	}
	const out = {};
	if (!include.omitted) {
		out.custom_audiences_set = true;
		out.custom_audiences = include.list;
	}
	if (!exclude.omitted) {
		out.excluded_custom_audiences_set = true;
		out.excluded_custom_audiences = exclude.list;
	}
	return out;
}
function putAudiences(targeting, change) {
	if (change.custom_audiences_set) if (change.custom_audiences.length) targeting.custom_audiences = change.custom_audiences.map((item) => ({ id: item.id }));
	else delete targeting.custom_audiences;
	if (change.excluded_custom_audiences_set) if (change.excluded_custom_audiences.length) targeting.excluded_custom_audiences = change.excluded_custom_audiences.map((item) => ({ id: item.id }));
	else delete targeting.excluded_custom_audiences;
}
function unappliedTargeting(body) {
	if (!plainObject(body)) return null;
	for (const key of UNAPPLIED_TARGETING_KEYS) if (body[key] !== void 0 && body[key] !== null) return { error: `${key} is not changed by this call, so it was refused rather than ignored. Age, gender, interests and custom audiences stay as they are. Placements go under placements. Advantage audience is advantage_audience (true, false, 0 or 1) or targeting_automation.` };
	return null;
}
/**
* advantage_audience may sit on the action itself or inside
* targeting_automation. true and 1 are on. false and 0 are off.
* Different values refuse.
*/
function advantageChoice(body) {
	const topSet = body.advantage_audience !== void 0 && body.advantage_audience !== null;
	const nestedSet = body.targeting_automation !== void 0 && body.targeting_automation !== null;
	if (!topSet && !nestedSet) return {};
	let nested = null;
	if (nestedSet) {
		const judged = judgeAdvantage(body.targeting_automation);
		if (judged.error) return judged;
		nested = judged.advantage_audience;
	}
	let top = null;
	if (topSet) {
		top = advantageFlag(body.advantage_audience);
		if (top == null) return { error: "advantage_audience has to be true, false, 0 or 1. It can sit on its own or inside targeting_automation." };
	}
	if (topSet && nestedSet && top !== nested) return { error: "advantage_audience and targeting_automation.advantage_audience disagree. Send one of them, or the same 0 or 1 in both." };
	return { advantage_audience: topSet ? top : nested };
}
const AGE_RANGE_NOTE = "age_range was removed because Advantage audience is off. Meta refuses that field unless targeting_automation is on (error 1487079). age_min and age_max were kept, or taken from age_range when they were missing or Advantage had widened them to 18–65.";
/**
* Meta rejects age_min above 25 while Advantage+ audience is on.
* When the resulting switch is on and age_min is higher, lower it to 25.
* advantage_audience false leaves the switch off, so this does nothing
* and the higher age stays a hard control. Mutates targeting.
* Returns { from, to: 25 }, or null when nothing changed.
*/
function clampAdvantageAgeMin(targeting) {
	if (!plainObject(targeting)) return null;
	if ((plainObject(targeting.targeting_automation) ? targeting.targeting_automation : {}).advantage_audience !== 1) return null;
	const min = ageNumber(targeting.age_min);
	if (min == null || !(min > 25)) return null;
	targeting.age_min = 25;
	return {
		from: min,
		to: 25
	};
}
function advantageAgeClampNote(clamped) {
	if (!clamped) return "";
	return `Advantage+ audience is on, so age_min was lowered from ${clamped.from} to ${clamped.to}. Meta refuses a minimum age above 25 while Advantage+ audience is on. Pass advantage_audience false to keep a higher minimum as a hard control.`;
}
const FREQUENTLY_IN_NOTE = "Meta still reports location_types with frequently_in beside home. frequently_in is not a value the Marketing API accepts on a write (only home and recent). Advantage geo expansion (targeting_automation.individual_setting.geo) was turned off and frequently_in was not sent. Meta kept it, so it cannot be removed through the API.";
function ageNumber(value) {
	const n = Number(value);
	return Number.isFinite(n) ? n : null;
}
/**
* Drop age_range when Advantage audience is off. Keep age_min and age_max
* when they are already set to something other than Advantage's widened
* defaults. Otherwise take them from age_range. Mutates targeting.
*/
function settleAgeRange(targeting) {
	if (!plainObject(targeting)) return { dropped: false };
	if ((plainObject(targeting.targeting_automation) ? targeting.targeting_automation : {}).advantage_audience !== 0 || !("age_range" in targeting)) return { dropped: false };
	const range = Array.isArray(targeting.age_range) ? targeting.age_range : [];
	const low = ageNumber(range[0]);
	const high = ageNumber(range[1]);
	const valid = low != null && high != null && low >= 13 && high >= low && high <= 65;
	const min = ageNumber(targeting.age_min);
	const max = ageNumber(targeting.age_max);
	const hasMin = min != null;
	const hasMax = max != null;
	const widened = hasMin && hasMax && min <= 25 && max >= 65 && valid && (low !== min || high !== max);
	if (valid && (!hasMin || widened)) targeting.age_min = low;
	if (valid && (!hasMax || widened)) targeting.age_max = high;
	delete targeting.age_range;
	return {
		dropped: true,
		age_min: targeting.age_min ?? null,
		age_max: targeting.age_max ?? null
	};
}
/** What to tell the caller when age_range was removed on this write. */
function ageRangeNote(before, after) {
	const had = plainObject(before) && "age_range" in before;
	const still = plainObject(after) && "age_range" in after;
	const off = plainObject(after?.targeting_automation) && after.targeting_automation.advantage_audience === 0;
	return had && !still && off ? AGE_RANGE_NOTE : "";
}
/**
* Opt out of Advantage geo expansion and drop frequently_in, which is not
* a writable location type. Mutates targeting.
*/
function lockLocationExpansion(targeting) {
	if (!plainObject(targeting)) return;
	const auto = plainObject(targeting.targeting_automation) ? { ...targeting.targeting_automation } : {};
	const individual = plainObject(auto.individual_setting) ? { ...auto.individual_setting } : {};
	individual.geo = 0;
	auto.individual_setting = individual;
	targeting.targeting_automation = auto;
	if (plainObject(targeting.geo_locations) && Array.isArray(targeting.geo_locations.location_types)) {
		const kept = targeting.geo_locations.location_types.filter((name) => name !== "frequently_in");
		if (kept.length) targeting.geo_locations.location_types = kept;
		else delete targeting.geo_locations.location_types;
	}
}
function judgePlacements(raw) {
	if (!plainObject(raw)) return { error: "placements has to be an object of placement lists, the same fields a placement creative uses." };
	const keys = Object.keys(raw);
	if (!keys.length) return { error: "placements needs at least one field." };
	const placements = {};
	for (const key of keys) {
		if (!PLACEMENT_SPEC_KEYS.includes(key)) return { error: `placements.${key} is not a placement field. The fields are ${PLACEMENT_SPEC_KEYS.join(", ")}.` };
		const names = raw[key];
		if (!Array.isArray(names) || !names.length || names.length > 20) return { error: `placements.${key} has to be a list of 1 to 20 placement names.` };
		const seen = /* @__PURE__ */ new Set();
		const clean = [];
		for (const item of names) {
			if (typeof item !== "string" || !POSITION.test(item)) return { error: `placements.${key} names have to be lowercase words like feed or stream.` };
			if (seen.has(item)) return { error: `placements.${key} lists "${item}" twice.` };
			seen.add(item);
			clean.push(item);
		}
		placements[key] = clean;
	}
	return { placements };
}
/**
* What a create should set. locationOn means a new place list was given.
* Omitted location_types then becomes people who live there. Omitted with
* no new places means leave the copy's values alone.
*/
function audienceForCreate(body, { locationOn = false } = {}) {
	const ignored = unappliedTargeting(body);
	if (ignored) return ignored;
	if (body.placements != null) return { error: "placements is set with update_ad_set_targeting, not on a new ad set." };
	const advantage = advantageChoice(body);
	if (advantage.error) return advantage;
	const audiences = audienceChoice(body);
	if (audiences.error) return audiences;
	const out = {};
	if (audiences.custom_audiences_set) {
		out.custom_audiences_set = true;
		out.custom_audiences = audiences.custom_audiences;
	}
	if (audiences.excluded_custom_audiences_set) {
		out.excluded_custom_audiences_set = true;
		out.excluded_custom_audiences = audiences.excluded_custom_audiences;
	}
	if (body.location_types != null) {
		const judged = judgeLocationTypes(body.location_types);
		if (judged.error) return judged;
		out.location_types = judged.location_types;
	} else if (locationOn) out.location_types = LIVE_IN_ONLY.slice();
	if (advantage.advantage_audience === 0 || advantage.advantage_audience === 1) out.advantage_audience = advantage.advantage_audience;
	return out;
}
/** Writes the create's audience onto a copied targeting object. Mutates it. */
function applyCreateAudience(targeting, body, { replacingGeo = false } = {}) {
	const judged = audienceForCreate(body, { locationOn: replacingGeo });
	if (judged.error) return judged;
	if (judged.location_types) {
		if (!plainObject(targeting.geo_locations)) targeting.geo_locations = {};
		targeting.geo_locations.location_types = judged.location_types;
	}
	if (judged.advantage_audience === 0 || judged.advantage_audience === 1) targeting.targeting_automation = {
		...plainObject(targeting.targeting_automation) ? targeting.targeting_automation : {},
		advantage_audience: judged.advantage_audience
	};
	settleAgeRange(targeting);
	if (judged.location_types || judged.advantage_audience === 0) lockLocationExpansion(targeting);
	putAudiences(targeting, judged);
	const clash = audienceOverlap(targeting.custom_audiences, targeting.excluded_custom_audiences);
	if (clash && (judged.custom_audiences_set || judged.excluded_custom_audiences_set)) return { error: `Audience ${clash} is in both custom_audiences and excluded_custom_audiences. Send it in one list.` };
	const age_min_clamped = clampAdvantageAgeMin(targeting);
	return age_min_clamped ? { age_min_clamped } : {};
}
/**
* At least one of location, location_types, targeting_automation, or
* placements. A location with no location_types means people who live there.
* The places themselves are resolved by the caller; replace_geo carries the
* Meta keys.
*/
function judgeUpdate(body) {
	const ignored = unappliedTargeting(body);
	if (ignored) return ignored;
	const advantage = advantageChoice(body);
	if (advantage.error) return advantage;
	const sentTypes = body.location_types != null;
	const sentAuto = advantage.advantage_audience === 0 || advantage.advantage_audience === 1;
	const sentPlaces = body.placements != null;
	const audiences = audienceChoice(body);
	if (audiences.error) return audiences;
	const sentLocation = body.location != null;
	const sentGeo = body.replace_geo === true || body.geo_locations != null;
	const sentAudiences = Boolean(audiences.custom_audiences_set || audiences.excluded_custom_audiences_set);
	if (!sentTypes && !sentAuto && !sentPlaces && !sentLocation && !sentGeo && !sentAudiences) return { error: "Say what to change: location, location_types, advantage_audience, targeting_automation, placements, custom_audiences, or excluded_custom_audiences." };
	const out = {};
	if (sentTypes) {
		const judged = judgeLocationTypes(body.location_types);
		if (judged.error) return judged;
		out.location_types = judged.location_types;
	} else if (sentLocation || sentGeo) out.location_types = LIVE_IN_ONLY.slice();
	if (sentGeo) out.replacingGeo = true;
	if (sentAuto) out.advantage_audience = advantage.advantage_audience;
	if (sentPlaces) {
		const judged = judgePlacements(body.placements);
		if (judged.error) return judged;
		out.placements = judged.placements;
	}
	if (audiences.custom_audiences_set) {
		out.custom_audiences_set = true;
		out.custom_audiences = audiences.custom_audiences;
	}
	if (audiences.excluded_custom_audiences_set) {
		out.excluded_custom_audiences_set = true;
		out.excluded_custom_audiences = audiences.excluded_custom_audiences;
	}
	return out;
}
/**
* A copy of the current targeting with only the asked fields replaced.
* Returns { targeting, age_min_clamped }. age_min_clamped is { from, to: 25 }
* when Advantage+ audience stayed on and age_min was above 25, otherwise null.
* The targeting object itself does not carry that note, so it can be posted as-is.
*/
function applyUpdate(targeting, change) {
	const next = JSON.parse(JSON.stringify(plainObject(targeting) ? targeting : {}));
	if (change.replacingGeo && plainObject(change.geo_locations)) {
		const geo = JSON.parse(JSON.stringify(change.geo_locations));
		if (Array.isArray(geo.cities) && geo.cities.length || Array.isArray(geo.regions) && geo.regions.length || Array.isArray(geo.zips) && geo.zips.length) delete geo.countries;
		if (change.location_types) geo.location_types = change.location_types.slice();
		next.geo_locations = geo;
		if (plainObject(change.excluded_geo_locations) && Object.keys(change.excluded_geo_locations).length) next.excluded_geo_locations = JSON.parse(JSON.stringify(change.excluded_geo_locations));
		else delete next.excluded_geo_locations;
	} else if (change.location_types) {
		if (!plainObject(next.geo_locations)) next.geo_locations = {};
		next.geo_locations.location_types = change.location_types.slice();
	}
	if (change.advantage_audience === 0 || change.advantage_audience === 1) next.targeting_automation = {
		...plainObject(next.targeting_automation) ? next.targeting_automation : {},
		advantage_audience: change.advantage_audience
	};
	if (change.placements) for (const [key, names] of Object.entries(change.placements)) next[key] = names.slice();
	settleAgeRange(next);
	if (change.location_types || change.advantage_audience === 0) lockLocationExpansion(next);
	putAudiences(next, change);
	return {
		targeting: next,
		age_min_clamped: clampAdvantageAgeMin(next)
	};
}
const POSITION_FIELDS = [
	"publisher_platforms",
	"facebook_positions",
	"instagram_positions",
	"messenger_positions",
	"audience_network_positions",
	"whatsapp_positions"
];
/** The extra read fields, with empty lists when Meta left them off. */
function readTargetingFields(targeting) {
	const t = plainObject(targeting) ? targeting : {};
	const advantage = (plainObject(t.targeting_automation) ? t.targeting_automation : {}).advantage_audience;
	const out = {
		targeting_automation: { advantage_audience: advantage === 0 || advantage === 1 ? advantage : null },
		flexible_spec: Array.isArray(t.flexible_spec) ? t.flexible_spec : [],
		custom_audiences: namedAudiences(t.custom_audiences),
		excluded_custom_audiences: namedAudiences(t.excluded_custom_audiences)
	};
	for (const key of POSITION_FIELDS) out[key] = Array.isArray(t[key]) ? t[key] : [];
	return out;
}
//#endregion
//#region supabase/functions/_shared/specialAdCategory.js
const SPECIAL_AD_CATEGORIES = [
	"FINANCIAL_PRODUCTS_SERVICES",
	"CREDIT",
	"EMPLOYMENT",
	"HOUSING",
	"ISSUES_ELECTIONS_POLITICS",
	"ONLINE_GAMBLING_AND_GAMING",
	"NONE"
];
const RESTRICTED = /* @__PURE__ */ new Set([
	"FINANCIAL_PRODUCTS_SERVICES",
	"CREDIT",
	"EMPLOYMENT",
	"HOUSING"
]);
const ALLOWED = new Set(SPECIAL_AD_CATEGORIES);
function endOf(stopped) {
	return stopped === "changed" ? "Nothing was changed." : "Nothing was created.";
}
function categoryList(raw) {
	if (!Array.isArray(raw)) return [];
	return raw.map((item) => String(item ?? "").trim().toUpperCase()).filter(Boolean);
}
/** True when the campaign declares housing, employment, credit, or financial products. */
function restrictedSpecial(raw) {
	return categoryList(raw).some((name) => RESTRICTED.has(name));
}
/**
* special_ad_categories and special_ad_category_country on create_campaign.
* Omitted, or [], stays an empty category list and is not sent as a country.
* A real category with no country uses ["US"]. NONE is not a declaration.
*/
function judgeSpecialAdCategories(raw, countryRaw) {
	const countrySent = countryRaw !== void 0 && countryRaw !== null && !(Array.isArray(countryRaw) && countryRaw.length === 0);
	if (raw === void 0 || raw === null) {
		if (countrySent) return { error: "special_ad_category_country needs a special ad category. Nothing was created." };
		return {
			omitted: true,
			special_ad_categories: []
		};
	}
	if (!Array.isArray(raw)) return { error: "special_ad_categories has to be a list, such as [\"FINANCIAL_PRODUCTS_SERVICES\"]. Nothing was created." };
	if (!raw.length) {
		if (countrySent) return { error: "special_ad_category_country needs a special ad category. Nothing was created." };
		return {
			omitted: true,
			special_ad_categories: []
		};
	}
	if (raw.length > SPECIAL_AD_CATEGORIES.length) return { error: `special_ad_categories takes ${SPECIAL_AD_CATEGORIES.length} values at most. Nothing was created.` };
	const categories = [];
	const seen = /* @__PURE__ */ new Set();
	for (const item of raw) {
		if (typeof item !== "string") return { error: "Each special_ad_categories value has to be one of the category names. Nothing was created." };
		const name = item.trim().toUpperCase();
		if (!ALLOWED.has(name)) return { error: `"${name.slice(0, 80)}" is not a special ad category Meta accepts. Use ${SPECIAL_AD_CATEGORIES.join(", ")}. Nothing was created.` };
		if (seen.has(name)) return { error: `special_ad_categories lists ${name} twice. Nothing was created.` };
		seen.add(name);
		categories.push(name);
	}
	if (categories.includes("NONE") && categories.length > 1) return { error: "NONE cannot be combined with another special ad category. Nothing was created." };
	if (!categories.some((name) => name !== "NONE")) {
		if (countrySent) return { error: "NONE does not take a special_ad_category_country. Leave the country off. Nothing was created." };
		return {
			omitted: false,
			special_ad_categories: categories,
			restricted: false
		};
	}
	const country = judgeCountry(countryRaw);
	if (country.error) return country;
	return {
		omitted: false,
		special_ad_categories: categories,
		special_ad_category_country: country.countries,
		restricted: categories.some((name) => RESTRICTED.has(name))
	};
}
function judgeCountry(raw) {
	if (raw === void 0 || raw === null || Array.isArray(raw) && raw.length === 0) return { countries: ["US"] };
	if (!Array.isArray(raw)) return { error: "special_ad_category_country has to be a list of country codes, such as [\"US\"]. Nothing was created." };
	if (raw.length > 25) return { error: "special_ad_category_country takes 25 countries at most. Nothing was created." };
	const countries = [];
	const seen = /* @__PURE__ */ new Set();
	for (const item of raw) {
		if (typeof item !== "string") return { error: "Each special_ad_category_country value has to be a 2-letter country code. Nothing was created." };
		const code = item.trim().toUpperCase();
		if (!/^[A-Z]{2}$/.test(code)) return { error: `"${code.slice(0, 20)}" is not a 2-letter country code. special_ad_category_country looks like ["US"]. Nothing was created.` };
		if (seen.has(code)) return { error: `special_ad_category_country lists ${code} twice. Nothing was created.` };
		seen.add(code);
		countries.push(code);
	}
	return { countries };
}
function hasPlaces(side) {
	if (!side || typeof side !== "object" || Array.isArray(side)) return false;
	return Object.values(side).some((value) => Array.isArray(value) ? value.length > 0 : Boolean(value));
}
/**
* Places copied from another ad set. A ZIP, a location exclusion, or a city
* under 15 miles cannot go onto a restricted special ad category. A country
* or a region can. Returns an error string, or null.
*/
function copiedPlacesProblem(targeting, stopped = "created") {
	const end = endOf(stopped);
	const geo = targeting?.geo_locations && typeof targeting.geo_locations === "object" ? targeting.geo_locations : {};
	if (hasPlaces(targeting?.excluded_geo_locations)) return `The ad set being copied excludes locations. A housing, employment, or financial special ad category cannot. Send a city with a radius of 15 miles or more, and no exclusions. ${end}`;
	if (Array.isArray(geo.zips) && geo.zips.length) return `The ad set being copied targets ZIP codes. A housing, employment, or financial special ad category cannot. Send a city with a radius of 15 miles or more, and no ZIP codes. ${end}`;
	for (const city of Array.isArray(geo.cities) ? geo.cities : []) {
		const radius = city?.radius == null || city?.radius === "" ? null : Number(city.radius);
		if (radius == null || !Number.isFinite(radius) || radius < 15) return `${String(city?.name || "A city")} on the ad set being copied is under a 15 mile radius. A housing, employment, or financial special ad category needs 15 to 50 miles. ${end}`;
	}
	for (const pin of Array.isArray(geo.custom_locations) ? geo.custom_locations : []) {
		const radius = Number(pin?.radius);
		if (!Number.isFinite(radius) || radius < 15) return `A dropped pin on the ad set being copied is under a 15 mile radius. A housing, employment, or financial special ad category needs 15 to 50 miles. ${end}`;
	}
	return null;
}
/** The replacement geo on a write, same rules as a copied place list. */
function specialGeoProblem(geo, excluded, stopped = "created") {
	return copiedPlacesProblem({
		geo_locations: geo || {},
		excluded_geo_locations: excluded || null
	}, stopped);
}
const SPECIAL_NOTE = "This campaign is in a special ad category, so age was set to 18–65 and gender was cleared. Meta rejects a narrower age or a gender on housing, employment, and financial ads. ZIP codes and location exclusions were not added.";
/**
* Drop age, gender, and detailed-targeting exclusions Meta rejects for a
* restricted special ad category. Mutates targeting. When auditPlaces is
* set and the places were not replaced, a ZIP, an exclusion, or a short
* radius is an error instead of a silent rewrite.
*/
function prepareRestrictedTargeting(targeting, { auditPlaces = false, stopped = "created" } = {}) {
	if (!targeting || typeof targeting !== "object" || Array.isArray(targeting)) return {};
	if (auditPlaces) {
		const problem = copiedPlacesProblem(targeting, stopped);
		if (problem) return { error: problem };
	}
	delete targeting.genders;
	delete targeting.age_range;
	delete targeting.exclusions;
	targeting.age_min = 18;
	targeting.age_max = 65;
	return { note: SPECIAL_NOTE };
}
//#endregion
//#region supabase/functions/_shared/accountPixels.js
const PIXEL_ID = /^\d{5,30}$/;
/** Digits of a pixel id, or '' when the value is not an id. */
function pixelIdOf(raw) {
	const id = String(raw ?? "").trim();
	return PIXEL_ID.test(id) ? id : "";
}
/** True when pixels, as ad_pixels / meta_ad_account returns them, includes pixelId. */
function pixelOnList(pixels, pixelId) {
	const id = pixelIdOf(pixelId);
	if (!id) return false;
	return (Array.isArray(pixels) ? pixels : []).some((row) => String(row?.id ?? "").trim() === id);
}
//#endregion
//#region supabase/functions/_shared/adDescription.js
const DESC_MAX = 255;
const textOf$4 = (value) => String(value ?? "").trim();
function texts(arr) {
	if (!Array.isArray(arr)) return [];
	return arr.map((row) => textOf$4(typeof row === "string" ? row : row?.text)).filter(Boolean);
}
function feedRows(arr) {
	if (!Array.isArray(arr)) return [];
	return arr.map((row) => typeof row === "string" ? { text: row } : row).filter((row) => textOf$4(row?.text));
}
/**
* Put back bodies, titles, descriptions and links the rebuild dropped.
* keepDescriptions false leaves a description change alone, and still
* restores the other lists.
*/
function keepTextOptions(source, payload, { keepDescriptions = true } = {}) {
	const srcFeed = source?.asset_feed_spec;
	if (!srcFeed || typeof srcFeed !== "object" || !payload || typeof payload !== "object") return payload;
	if (!payload.asset_feed_spec || typeof payload.asset_feed_spec !== "object") {
		payload.asset_feed_spec = replayValue(srcFeed);
		stripRedundantThumbs(payload.asset_feed_spec);
		return payload;
	}
	const dst = payload.asset_feed_spec;
	const keys = keepDescriptions ? [
		"bodies",
		"titles",
		"descriptions",
		"link_urls"
	] : [
		"bodies",
		"titles",
		"link_urls"
	];
	for (const key of keys) {
		const from = key === "link_urls" ? Array.isArray(srcFeed.link_urls) ? srcFeed.link_urls : [] : feedRows(srcFeed[key]);
		const to = key === "link_urls" ? Array.isArray(dst.link_urls) ? dst.link_urls : [] : feedRows(dst[key]);
		if (from.length && to.length < from.length) dst[key] = replayValue(srcFeed[key]);
	}
	return payload;
}
function first$1(...vals) {
	const found = vals.map(textOf$4).find(Boolean);
	return found ? [found] : [];
}
/** The description lines ad_copy would show for this creative. */
function shownDescriptions(creative) {
	const feed = creative?.asset_feed_spec || {};
	const story = creative?.object_story_spec || {};
	const link = story.link_data || {};
	const video = story.video_data || {};
	const fromFeed = texts(feed.descriptions);
	if (fromFeed.length) return fromFeed;
	return first$1(link.description, video.link_description, story.template_data?.description);
}
function labelName(label) {
	return label && typeof label === "object" ? textOf$4(label.name) : "";
}
function feedCarriesCopy$1(feed) {
	if (!feed || typeof feed !== "object") return false;
	if (feed.optimization_type === "PLACEMENT" || feed.optimization_type === "DEGREES_OF_FREEDOM") return true;
	if (Array.isArray(feed.asset_customization_rules) && feed.asset_customization_rules.length) return true;
	if (Array.isArray(feed.bodies) && feed.bodies.length) return true;
	if (Array.isArray(feed.titles) && feed.titles.length) return true;
	if (Array.isArray(feed.descriptions) && feed.descriptions.length) return true;
	return false;
}
function isCarousel$1(story, feed) {
	if (Array.isArray(story?.link_data?.child_attachments) && story.link_data.child_attachments.length) return true;
	if (Array.isArray(feed?.carousels) && feed.carousels.length) return true;
	return (Array.isArray(feed?.ad_formats) ? feed.ad_formats : []).some((format) => String(format).toUpperCase().includes("CAROUSEL"));
}
function replayValue(value) {
	if (Array.isArray(value)) return value.map((item) => replayValue(item));
	if (!value || typeof value !== "object") return value;
	const dropId = Object.prototype.hasOwnProperty.call(value, "name") || Object.prototype.hasOwnProperty.call(value, "customization_spec") || Object.prototype.hasOwnProperty.call(value, "image_label") || Object.prototype.hasOwnProperty.call(value, "body_label");
	const dropUrl = Boolean(value.hash || value.video_id);
	const out = {};
	for (const [key, item] of Object.entries(value)) {
		if (key === "id" && dropId) continue;
		if (key === "url" && dropUrl) continue;
		if ((key === "width" || key === "height") && value.hash) continue;
		out[key] = replayValue(item);
	}
	return out;
}
/** Meta returns both halves of these pairs on read and refuses both on create. */
function keepOneThumb(obj, hashKey, urlKey) {
	if (!obj || typeof obj !== "object") return;
	if (textOf$4(obj[hashKey])) delete obj[urlKey];
}
function stripRedundantThumbs(value) {
	if (Array.isArray(value)) {
		for (const item of value) stripRedundantThumbs(item);
		return;
	}
	if (!value || typeof value !== "object") return;
	keepOneThumb(value, "image_hash", "image_url");
	keepOneThumb(value, "image_hash", "picture");
	keepOneThumb(value, "image_hash", "url");
	keepOneThumb(value, "thumbnail_hash", "thumbnail_url");
	keepOneThumb(value, "hash", "url");
	for (const item of Object.values(value)) stripRedundantThumbs(item);
}
function enhancementsForReplay(spec) {
	if (!spec || typeof spec !== "object") return void 0;
	const copy = replayValue(spec);
	const features = copy.creative_features_spec;
	if (features && typeof features === "object") {
		delete features.standard_enhancements;
		if (!Object.keys(features).length) delete copy.creative_features_spec;
	}
	return Object.keys(copy).length ? copy : void 0;
}
function replayCreative(creative) {
	const payload = {};
	const name = textOf$4(creative.name);
	if (name) payload.name = name.slice(0, 255);
	if (creative.object_story_spec && typeof creative.object_story_spec === "object") {
		const actor = creative.object_story_spec.instagram_actor_id;
		const story = replayValue(creative.object_story_spec);
		if (!story.instagram_user_id && actor) story.instagram_user_id = String(actor);
		delete story.instagram_actor_id;
		payload.object_story_spec = story;
	}
	if (creative.asset_feed_spec && typeof creative.asset_feed_spec === "object") payload.asset_feed_spec = replayValue(creative.asset_feed_spec);
	const freedom = enhancementsForReplay(creative.degrees_of_freedom_spec);
	if (freedom) payload.degrees_of_freedom_spec = freedom;
	if (typeof creative.url_tags === "string" && creative.url_tags.trim()) payload.url_tags = creative.url_tags;
	for (const key of [
		"contextual_multi_ads",
		"platform_customizations",
		"template_url_spec"
	]) if (creative[key] && typeof creative[key] === "object") payload[key] = replayValue(creative[key]);
	if (typeof creative.use_page_actor_override === "boolean") payload.use_page_actor_override = creative.use_page_actor_override;
	stripRedundantThumbs(payload);
	return payload;
}
function applyFeedDescriptions(feed, text) {
	const rules = Array.isArray(feed.asset_customization_rules) ? feed.asset_customization_rules : [];
	const fromRules = [];
	for (const rule of rules) {
		const name = labelName(rule?.description_label);
		if (name && !fromRules.includes(name)) fromRules.push(name);
	}
	if (rules.length && fromRules.length === 0) {
		feed.descriptions = [{
			text,
			adlabels: [{ name: "desc" }]
		}];
		for (const rule of rules) rule.description_label = { name: "desc" };
		return;
	}
	if (fromRules.length >= 1) {
		if (fromRules.length === 1) feed.descriptions = [{
			text,
			adlabels: [{ name: fromRules[0] }]
		}];
		else feed.descriptions = fromRules.map((name) => ({
			text,
			adlabels: [{ name }]
		}));
		const shared = fromRules.length === 1 ? fromRules[0] : "";
		if (shared) {
			for (const rule of rules) if (!labelName(rule.description_label)) rule.description_label = { name: shared };
		}
		return;
	}
	feed.descriptions = [{ text }];
}
function setStoryDescription(story, text) {
	if (story?.video_data) story.video_data.link_description = text;
	if (story?.link_data) story.link_data.description = text;
	if (!story?.video_data && !story?.link_data && story?.template_data) story.template_data.description = text;
	return Boolean(story?.video_data || story?.link_data || story?.template_data);
}
function syncExistingStoryDescription(story, text) {
	if (!story) return;
	if (story.link_data && textOf$4(story.link_data.description)) story.link_data.description = text;
	if (story.video_data && textOf$4(story.video_data.link_description)) story.video_data.link_description = text;
	if (story.template_data && textOf$4(story.template_data.description)) story.template_data.description = text;
}
/** What must stay put, so a caller can see the copy did not touch it. */
function keptOf(creative) {
	const feed = creative?.asset_feed_spec || {};
	const story = creative?.object_story_spec || {};
	const link = story.link_data || {};
	const video = story.video_data || {};
	const images = [];
	if (link.image_hash) images.push(String(link.image_hash));
	for (const image of feed.images || []) if (image?.hash) images.push(String(image.hash));
	const videos = [];
	if (video.video_id) videos.push(String(video.video_id));
	for (const row of feed.videos || []) if (row?.video_id) videos.push(String(row.video_id));
	const leadForms = [];
	const ctas = [];
	const takeCta = (cta) => {
		if (!cta || typeof cta !== "object") return;
		if (cta.type && !ctas.includes(String(cta.type))) ctas.push(String(cta.type));
		const form = textOf$4(cta.value?.lead_gen_form_id);
		if (form && !leadForms.includes(form)) leadForms.push(form);
	};
	takeCta(link.call_to_action);
	takeCta(video.call_to_action);
	for (const row of feed.call_to_actions || []) takeCta(row);
	for (const type of feed.call_to_action_types || []) if (type && !ctas.includes(String(type))) ctas.push(String(type));
	const rules = Array.isArray(feed.asset_customization_rules) ? feed.asset_customization_rules : [];
	return {
		page_id: textOf$4(story.page_id) || null,
		instagram_user_id: textOf$4(story.instagram_user_id) || null,
		images,
		videos,
		primary_texts: texts(feed.bodies).length ? texts(feed.bodies) : first$1(link.message, video.message),
		headlines: texts(feed.titles).length ? texts(feed.titles) : first$1(link.name, video.title),
		lead_form_ids: leadForms,
		call_to_action_types: ctas,
		link: textOf$4(link.link) || textOf$4((feed.link_urls || [])[0]?.website_url) || null,
		rules: rules.length,
		description_labels: rules.map((rule) => labelName(rule.description_label)).filter(Boolean),
		image_labels: rules.map((rule) => labelName(rule.image_label)).filter(Boolean)
	};
}
/**
* The new creative body, or unchanged when every current description is
* already this text. error when this creative is not one this can copy.
* The creative argument is not modified.
*/
function planAdDescription(creative, description) {
	const text = textOf$4(description);
	if (!text) return { error: "description is needed." };
	if (text.length > DESC_MAX) return { error: `description has to be ${DESC_MAX} characters or fewer.` };
	if (!creative || typeof creative !== "object") return { error: "This ad has no creative to copy. Nothing was changed." };
	if (creative.source_instagram_media_id) return { error: "This ad uses an Instagram post. Its description cannot be changed from here. Nothing was changed." };
	if (creative.product_set_id) return { error: "This ad is a catalog ad. Its description cannot be changed from here. Nothing was changed." };
	const story = creative.object_story_spec;
	const feed = creative.asset_feed_spec;
	if (isCarousel$1(story, feed)) return { error: "This ad is a carousel. update_ad_description changes the description on a single image or video ad. Nothing was changed." };
	if (!story && !feed) {
		if (creative.object_story_id) return { error: "This ad uses an existing post. Its description cannot be changed without replacing that post. Nothing was changed." };
		return { error: "This ad has no creative spec to copy. Nothing was changed." };
	}
	const before = shownDescriptions(creative);
	const keptBefore = keptOf(creative);
	if (before.length > 0 && before.every((line) => line === text)) return {
		unchanged: true,
		descriptions_before: before,
		descriptions_after: before,
		kept: keptBefore
	};
	const payload = replayCreative(creative);
	if (feedCarriesCopy$1(payload.asset_feed_spec)) {
		applyFeedDescriptions(payload.asset_feed_spec, text);
		syncExistingStoryDescription(payload.object_story_spec, text);
	} else if (!setStoryDescription(payload.object_story_spec, text)) return { error: "This ad has no description field the CRM can set. Nothing was changed." };
	keepTextOptions(creative, payload, { keepDescriptions: false });
	return {
		unchanged: false,
		descriptions_before: before,
		descriptions_after: shownDescriptions(payload),
		creative: payload,
		kept: keptOf(payload)
	};
}
//#endregion
//#region supabase/functions/_shared/adLeadForm.js
const text = (v) => String(v ?? "").replace(/\s+/g, " ").trim();
function pushCta(out, cta) {
	if (cta && typeof cta === "object") out.push(cta);
}
/** Every call to action on the creative, in the order they are trusted. */
function ctasOf(creative) {
	const spec = creative?.object_story_spec || {};
	const feed = creative?.asset_feed_spec || {};
	const out = [];
	pushCta(out, creative?.call_to_action);
	pushCta(out, spec.link_data?.call_to_action);
	for (const child of spec.link_data?.child_attachments || []) pushCta(out, child?.call_to_action);
	pushCta(out, spec.video_data?.call_to_action);
	pushCta(out, spec.template_data?.call_to_action);
	for (const child of spec.template_data?.child_attachments || []) pushCta(out, child?.call_to_action);
	for (const cta of feed.call_to_actions || []) pushCta(out, cta);
	return out;
}
function firstText(values) {
	for (const value of values) {
		const hit = text(value);
		if (hit) return hit;
	}
	return null;
}
/**
* creative: a Graph creative, or null.
* Returns { lead_form_id, destination, link, cta_type }.
* lead_form_id, link and cta_type are null when that part is absent.
*/
function leadFormFromCreative(creative) {
	if (!creative || typeof creative !== "object") return {
		lead_form_id: null,
		destination: "unknown",
		link: null,
		cta_type: null
	};
	const spec = creative.object_story_spec || {};
	const feed = creative.asset_feed_spec || {};
	const ctas = ctasOf(creative);
	const leadFormId = firstText(ctas.map((cta) => cta?.value?.lead_gen_form_id));
	const link = firstText([
		spec.link_data?.link,
		spec.video_data?.call_to_action?.value?.link,
		...ctas.map((cta) => cta?.value?.link),
		creative.object_url,
		...Array.isArray(feed.link_urls) ? feed.link_urls.map((row) => row?.website_url) : [],
		spec.template_data?.link,
		...Array.isArray(spec.link_data?.child_attachments) ? spec.link_data.child_attachments.map((row) => row?.link) : []
	]);
	const ctaType = firstText([
		...ctas.map((cta) => cta?.type),
		...Array.isArray(feed.call_to_action_types) ? feed.call_to_action_types : [],
		creative.call_to_action_type
	]);
	if (!Boolean(leadFormId || link || ctaType || spec && typeof spec === "object" && Object.keys(spec).length || feed && typeof feed === "object" && Object.keys(feed).length)) return {
		lead_form_id: null,
		destination: "unknown",
		link: null,
		cta_type: null
	};
	return {
		lead_form_id: leadFormId,
		destination: leadFormId ? "instant_form" : link ? "website" : "other",
		link,
		cta_type: ctaType
	};
}
//#endregion
//#region supabase/functions/_shared/adCopyDestination.js
const textOf$3 = (value) => String(value ?? "").trim();
const WEBSITE_CTAS = /* @__PURE__ */ new Set([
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
const LEAD_FORM_CTAS = /* @__PURE__ */ new Set([
	"APPLY_NOW",
	"BOOK_NOW",
	"BOOK_TRAVEL",
	"CONTACT_US",
	"DOWNLOAD",
	"GET_OFFER",
	"GET_QUOTE",
	"LEARN_MORE",
	"SIGN_UP",
	"SUBSCRIBE"
]);
const WEBSITE_GOALS = /* @__PURE__ */ new Set([
	"OFFSITE_CONVERSIONS",
	"LINK_CLICKS",
	"LANDING_PAGE_VIEWS",
	"LANDING_PAGE_VIEW",
	"VALUE",
	"CONVERSATIONS"
]);
function leadCtaType(current) {
	const type = textOf$3(current).toUpperCase();
	if (LEAD_FORM_CTAS.has(type)) return type;
	return "GET_QUOTE";
}
function websiteCtaType(asked, current) {
	const named = textOf$3(asked).toUpperCase();
	if (named) return named;
	const type = textOf$3(current).toUpperCase();
	if (WEBSITE_CTAS.has(type)) return type;
	return "LEARN_MORE";
}
function judgeCtaType(destination, asked) {
	const type = textOf$3(asked).toUpperCase();
	if (!type) return { error: "cta_type is needed." };
	const lead = destination === "instant_form";
	if (!(lead ? LEAD_FORM_CTAS : WEBSITE_CTAS).has(type)) return { error: lead ? `${type} is not a button a lead ad can use. Nothing was changed.` : `${type} is not a button a website ad can use. Nothing was changed.` };
	return { type };
}
function linkUrlsFor(feed, url) {
	const existing = Array.isArray(feed.link_urls) ? feed.link_urls : [];
	if (existing.length > 1) return existing.map((row, i) => {
		const next = row && typeof row === "object" ? { ...row } : {};
		if (i === 0) next.website_url = url;
		return next;
	});
	return [{ website_url: url }];
}
/** Write one CTA type onto every button the creative carries. */
function applyCtaType(payload, type, destination, parsed = {}) {
	const formId = textOf$3(parsed.lead_form_id);
	const link = textOf$3(parsed.link);
	const value = destination === "instant_form" ? {
		lead_gen_form_id: formId,
		...link ? { link } : {}
	} : { link };
	if (payload.asset_feed_spec && typeof payload.asset_feed_spec === "object") payload.asset_feed_spec.call_to_action_types = [type];
	eachCta$1(payload, (cta) => setCta(cta && typeof cta === "object" ? cta : {}, type, destination === "instant_form" ? {
		...cta?.value && typeof cta.value === "object" ? cta.value : {},
		...value
	} : { link: textOf$3(cta?.value?.link) || link }));
	if (payload.asset_feed_spec?.call_to_actions) payload.asset_feed_spec.call_to_actions = payload.asset_feed_spec.call_to_actions.map((row) => ({
		...row && typeof row === "object" ? row : {},
		type,
		value: destination === "instant_form" ? { lead_gen_form_id: formId || textOf$3(row?.value?.lead_gen_form_id) } : { link: textOf$3(row?.value?.link) || link }
	}));
}
/** Keep the source button when the destination allows it. Never invent BOOK_TRAVEL. */
function settleCopiedCta(payload, destination, asked) {
	const parsed = leadFormFromCreative(payload);
	const dest = destination === "instant_form" ? "instant_form" : "website";
	let type;
	if (textOf$3(asked)) {
		const judged = judgeCtaType(dest, asked);
		if (judged.error) return judged;
		type = judged.type;
	} else if (dest === "instant_form") type = leadCtaType(parsed.cta_type);
	else type = websiteCtaType("", parsed.cta_type);
	applyCtaType(payload, type, dest, parsed);
	return { type };
}
function facebookLink(url) {
	try {
		const host = new URL(url).hostname.toLowerCase();
		return host === "facebook.com" || host.endsWith(".facebook.com") || host === "fb.me" || host.endsWith(".fb.me");
	} catch {
		return false;
	}
}
/** External https link Meta still wants on a lead creative. Publish uses the landing page. */
function leadPlaceholderLink(creative, fallback) {
	const current = textOf$3(leadFormFromCreative(creative).link);
	if (current && /^https:\/\//i.test(current) && !facebookLink(current)) return current;
	const extra = textOf$3(fallback);
	if (extra && /^https:\/\//i.test(extra) && !facebookLink(extra)) return extra;
	if (current && /^https:\/\//i.test(current)) return current;
	return extra || current || "";
}
function setCta(cta, type, value) {
	if (!cta || typeof cta !== "object") return {
		type,
		value
	};
	cta.type = type;
	cta.value = value;
	return cta;
}
function eachCta$1(payload, visit) {
	const story = payload.object_story_spec;
	if (story?.link_data) story.link_data.call_to_action = visit(story.link_data.call_to_action);
	if (story?.video_data) story.video_data.call_to_action = visit(story.video_data.call_to_action);
	if (story?.template_data) story.template_data.call_to_action = visit(story.template_data.call_to_action);
	for (const child of story?.link_data?.child_attachments || []) child.call_to_action = visit(child.call_to_action);
	for (const child of story?.template_data?.child_attachments || []) child.call_to_action = visit(child.call_to_action);
	const feed = payload.asset_feed_spec;
	if (feed && typeof feed === "object") {
		const rows = Array.isArray(feed.call_to_actions) ? feed.call_to_actions : [];
		if (rows.length) feed.call_to_actions = rows.map((row) => visit(row));
		else feed.call_to_actions = [visit(null)];
	}
	if (payload.call_to_action) payload.call_to_action = visit(payload.call_to_action);
}
function summaryOf(payload, destination) {
	const kept = keptOf(payload);
	const parsed = leadFormFromCreative(payload);
	return {
		destination,
		cta_type: parsed.cta_type,
		link: parsed.link,
		lead_form_id: parsed.lead_form_id,
		images: kept.images,
		videos: kept.videos,
		primary_texts: kept.primary_texts,
		headlines: kept.headlines,
		descriptions: shownDescriptions(payload)
	};
}
/**
* Website (or other non-form) creative rebuilt as a lead ad.
* Media and copy stay. The website destination is dropped; an external
* https link stays on the creative when Meta requires one.
*/
function planCreativeToLeadForm(creative, leadFormId, placeholderLink, ctaType) {
	const formId = textOf$3(leadFormId);
	if (!/^\d{5,30}$/.test(formId)) return { error: "lead_form_id has to be the form’s id from lead_forms." };
	const payload = replayCreative(creative);
	keepTextOptions(creative, payload);
	const parsed = leadFormFromCreative(creative);
	const asked = textOf$3(ctaType);
	if (asked) {
		const judged = judgeCtaType("instant_form", asked);
		if (judged.error) return judged;
	}
	const type = asked ? asked.toUpperCase() : leadCtaType(parsed.cta_type);
	const link = leadPlaceholderLink(creative, placeholderLink);
	if (payload.object_story_spec?.link_data) {
		if (link) payload.object_story_spec.link_data.link = link;
	}
	if (payload.asset_feed_spec && typeof payload.asset_feed_spec === "object") {
		if (link) payload.asset_feed_spec.link_urls = linkUrlsFor(payload.asset_feed_spec, link);
		payload.asset_feed_spec.call_to_action_types = [type];
	}
	eachCta$1(payload, (cta) => setCta(cta && typeof cta === "object" ? cta : {}, type, { lead_gen_form_id: formId }));
	keepTextOptions(creative, payload);
	return {
		creative: payload,
		kept: keptOf(payload),
		lead_form_id_before: parsed.lead_form_id,
		lead_form_id_after: formId,
		destination: "instant_form",
		summary: summaryOf(payload, "instant_form"),
		page_id: textOf$3(payload.object_story_spec?.page_id) || textOf$3(creative?.object_story_spec?.page_id) || null
	};
}
/**
* Lead-form creative rebuilt as a website ad.
* Media and copy stay. lead_gen_form_id is removed. The https link is set
* on the creative and on the button.
*/
function planCreativeToWebsite(creative, link, ctaType) {
	const url = textOf$3(link);
	if (!/^https:\/\//i.test(url)) return { error: "link has to be an https address, like https://example.com/your-page." };
	const payload = replayCreative(creative);
	keepTextOptions(creative, payload);
	const parsed = leadFormFromCreative(creative);
	const asked = textOf$3(ctaType);
	if (asked) {
		const judged = judgeCtaType("website", asked);
		if (judged.error) return judged;
	}
	const type = websiteCtaType(ctaType, parsed.cta_type);
	if (payload.object_story_spec?.link_data) payload.object_story_spec.link_data.link = url;
	if (payload.object_story_spec?.video_data && !payload.object_story_spec.link_data) {}
	if (payload.asset_feed_spec && typeof payload.asset_feed_spec === "object") {
		payload.asset_feed_spec.link_urls = linkUrlsFor(payload.asset_feed_spec, url);
		payload.asset_feed_spec.call_to_action_types = [type];
		payload.asset_feed_spec.call_to_actions = [{
			type,
			value: { link: url }
		}];
	}
	eachCta$1(payload, (cta) => setCta(cta && typeof cta === "object" ? cta : {}, type, { link: url }));
	if (payload.asset_feed_spec?.call_to_actions) payload.asset_feed_spec.call_to_actions = [{
		type,
		value: { link: url }
	}];
	keepTextOptions(creative, payload);
	return {
		creative: payload,
		kept: keptOf(payload),
		lead_form_id_before: parsed.lead_form_id,
		lead_form_id_after: null,
		destination: "website",
		summary: summaryOf(payload, "website"),
		page_id: textOf$3(payload.object_story_spec?.page_id) || textOf$3(creative?.object_story_spec?.page_id) || null
	};
}
function creativeDestination(creative) {
	return leadFormFromCreative(creative).destination;
}
function creativeSummary(creative) {
	const payload = creative?.object_story_spec || creative?.asset_feed_spec ? creative : replayCreative(creative || {});
	return summaryOf(payload, leadFormFromCreative(payload).destination);
}
function adSetStatus(adset) {
	return textOf$3(adset?.effective_status || adset?.status).toUpperCase();
}
/**
* Whether this ad set can take a lead-form ad or a website ad.
* error is a plain refusal. The ad set argument is not modified.
*/
function judgeAdSetForDestination(adset, destination, clientName) {
	if (!adset?.id) return { error: `That ad set is not in ${clientName}'s ad account. Nothing was created.` };
	const status = adSetStatus(adset);
	const configured = textOf$3(adset.status).toUpperCase();
	if (status === "ARCHIVED" || status === "DELETED" || configured === "ARCHIVED" || configured === "DELETED") return { error: "That ad set is archived or deleted. Nothing was created." };
	const goal = textOf$3(adset.optimization_goal).toUpperCase();
	const dest = textOf$3(adset.destination_type).toUpperCase();
	const leadSet = goal === "LEAD_GENERATION" || dest === "ON_AD";
	const websiteSet = dest === "WEBSITE" || WEBSITE_GOALS.has(goal) || !leadSet && (dest === "UNDEFINED" || dest === "");
	if (destination === "instant_form") {
		if (!leadSet) return { error: "A lead form ad needs an ad set that opens the form on the ad (lead generation, destination ON_AD). That ad set does not. Nothing was created." };
		return {
			ok: true,
			kind: "lead"
		};
	}
	if (destination === "website") {
		if (leadSet || !websiteSet) return { error: "A website ad needs an ad set that sends people to a website (destination WEBSITE, or optimisation such as OFFSITE_CONVERSIONS or LINK_CLICKS). That ad set does not. Nothing was created." };
		return {
			ok: true,
			kind: "website"
		};
	}
	return {
		ok: true,
		kind: leadSet ? "lead" : "website"
	};
}
function targetAdSetSummary(adset) {
	if (!adset?.id) return null;
	return {
		id: String(adset.id),
		name: textOf$3(adset.name) || null,
		status: textOf$3(adset.status) || null,
		effective_status: textOf$3(adset.effective_status) || null,
		optimization_goal: textOf$3(adset.optimization_goal) || null,
		destination_type: textOf$3(adset.destination_type) || null,
		pixel_id: textOf$3(adset.promoted_object?.pixel_id) || null
	};
}
//#endregion
//#region supabase/functions/_shared/adAccountStatus.js
const ACCOUNT_STATUS_LABELS = {
	1: "ACTIVE",
	2: "DISABLED",
	3: "UNSETTLED",
	7: "PENDING_RISK_REVIEW",
	8: "PENDING_SETTLEMENT",
	9: "IN_GRACE_PERIOD",
	100: "PENDING_CLOSURE",
	101: "CLOSED"
};
const DISABLE_REASON_LABELS = {
	0: "NONE",
	1: "ADS_INTEGRITY_POLICY",
	2: "ADS_IP_REVIEW",
	3: "RISK_PAYMENT",
	4: "GRAY_ACCOUNT_SHUT_DOWN",
	5: "ADS_AFC_REVIEW",
	6: "BUSINESS_INTEGRITY_RAR",
	7: "PERMANENT_CLOSE",
	8: "UNUSED_RESELLER_ACCOUNT",
	9: "UNUSED_ACCOUNT",
	10: "UMBRELLA_AD_ACCOUNT",
	11: "BUSINESS_MANAGER_INTEGRITY_POLICY",
	12: "MISREPRESENTED_AD_ACCOUNT",
	13: "AOAB_DESHARE_LEGAL_ENTITY",
	14: "CTX_THREAD_REVIEW",
	15: "COMPROMISED_AD_ACCOUNT"
};
const CAN_RUN = /* @__PURE__ */ new Set([1, 9]);
const AGENCY_BUSINESS_ID = "1191797372977574";
function asNumber(value) {
	if (value === void 0 || value === null || value === "") return null;
	const n = Number(value);
	return Number.isFinite(n) ? n : null;
}
function asText(value, n = 80) {
	return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, n) || null;
}
/** Funding Meta already masked. Anything else on the object is dropped. */
function fundingSummary(raw) {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
	const type = asNumber(raw.type);
	const display = asText(raw.display_string, 120);
	if (type == null && !display) return null;
	return {
		type,
		display_string: display
	};
}
/**
* One account read, shaped for the Bot door.
* raw is Meta's GET of the ad account. Missing fields stay null.
*/
function shapeAccountStatus(raw) {
	const status = asNumber(raw?.account_status);
	const disable = asNumber(raw?.disable_reason);
	const statusLabel = status == null ? null : ACCOUNT_STATUS_LABELS[status] || `STATUS_${status}`;
	const disableLabel = disable == null ? null : DISABLE_REASON_LABELS[disable] || `REASON_${disable}`;
	const reasons = [];
	if (status == null) reasons.push("Meta did not return an account status.");
	else if (!CAN_RUN.has(status)) reasons.push(`The ad account is ${statusLabel}.`);
	if (disable != null && disable !== 0) reasons.push(`Meta disabled the account: ${disableLabel}.`);
	return {
		account_status: status,
		account_status_label: statusLabel,
		disable_reason: disable,
		disable_reason_label: disableLabel,
		funding_source_details: fundingSummary(raw?.funding_source_details),
		amount_spent: asText(raw?.amount_spent, 40),
		spend_cap: asText(raw?.spend_cap, 40),
		balance: asText(raw?.balance, 40),
		currency: asText(raw?.currency, 8),
		can_run: reasons.length === 0,
		cannot_run_reasons: reasons
	};
}
/**
* The business portfolio that owns the ad account, plus Meta's owner id.
* owned_by_agency is true only when that business id is the agency portfolio.
* Missing fields stay null. A successful read with no business is false.
*/
function shapeAccountBusiness(raw) {
	const src = raw?.business;
	let business = null;
	if (src && typeof src === "object" && !Array.isArray(src)) {
		const id = asText(src.id, 40);
		const name = asText(src.name, 200);
		if (id) business = {
			id,
			name
		};
	}
	return {
		business,
		owner: asText(raw?.owner, 40),
		owned_by_agency: business ? business.id === AGENCY_BUSINESS_ID : false
	};
}
/** Optional ownership fields when Meta would not say. */
function unreadAccountBusiness(note) {
	return {
		business: null,
		owner: null,
		owned_by_agency: null,
		business_note: asText(note, 300) || "Meta could not read which business owns this ad account."
	};
}
//#endregion
//#region supabase/functions/_shared/callNowPhone.js
const textOf$2 = (value) => String(value ?? "").trim();
const CALL_NOW_PHONE_NEEDED = "CALL_NOW needs a phone number. Pass phone on the ad, like +15555550123 or (555) 555-0123. If none is passed, the CRM uses the phone for ads on the intake form, then the contact phone, then the main phone on the GoHighLevel setup form.";
const CALL_NOW_PHONE_INVALID = "phone is not a valid number. Use 10 digits, like 555-555-0123 or (555) 555-0123, or E.164 like +15555550123.";
/** Digits only, with a leading + kept as the country-code mark. */
function digitsOf(raw) {
	return textOf$2(raw).replace(/^tel:/i, "").replace(/\D/g, "");
}
/**
* A US/Canada number as E.164. 10 digits get +1. 11 digits starting with 1
* become +1…. A leading + is kept when the rest is 10 to 15 digits.
* { e164, tel } or { error }.
*/
function normalizeCallPhone(raw) {
	const text = textOf$2(raw).replace(/^tel:/i, "").trim();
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
	return `${textOf$2(e164).startsWith("+") ? "+" : ""}${"*".repeat(Math.max(0, digits.length - 4))}${digits.slice(-4)}`;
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
		if (!textOf$2(raw)) continue;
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
	const askedText = textOf$2(asked);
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
	const storedText = textOf$2(stored);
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
function eachCta(payload, visit) {
	const story = payload?.object_story_spec;
	if (story?.link_data) story.link_data.call_to_action = visit(story.link_data.call_to_action);
	if (story?.video_data) story.video_data.call_to_action = visit(story.video_data.call_to_action);
	if (story?.template_data) story.template_data.call_to_action = visit(story.template_data.call_to_action);
	for (const child of story?.link_data?.child_attachments || []) child.call_to_action = visit(child.call_to_action);
	for (const child of story?.template_data?.child_attachments || []) child.call_to_action = visit(child.call_to_action);
	const feed = payload?.asset_feed_spec;
	if (feed && typeof feed === "object") {
		const rows = Array.isArray(feed.call_to_actions) ? feed.call_to_actions : [];
		if (rows.length) feed.call_to_actions = rows.map((row) => visit(row));
		else feed.call_to_actions = [visit(null)];
	}
	if (payload?.call_to_action) payload.call_to_action = visit(payload.call_to_action);
}
/**
* Put tel:+E164 on every CALL_NOW button. The https website link on
* link_data.link and asset_feed_spec.link_urls stays as it is.
*/
function applyCallNowPhone(payload, tel) {
	if (!payload || typeof payload !== "object" || !tel) return payload;
	eachCta(payload, (cta) => {
		const next = cta && typeof cta === "object" ? cta : {};
		next.type = "CALL_NOW";
		const value = next.value && typeof next.value === "object" ? { ...next.value } : {};
		value.link = tel;
		delete value.lead_gen_form_id;
		next.value = value;
		return next;
	});
	if (payload.asset_feed_spec && typeof payload.asset_feed_spec === "object") {
		payload.asset_feed_spec.call_to_action_types = ["CALL_NOW"];
		payload.asset_feed_spec.call_to_actions = [callNowCta(tel)];
	}
	return payload;
}
/** The CALL_NOW button a dry run would send, or null. */
function callNowFromCreative(creative) {
	const story = creative?.object_story_spec || {};
	const feed = creative?.asset_feed_spec || {};
	const found = [
		story.link_data?.call_to_action,
		story.video_data?.call_to_action,
		...Array.isArray(feed.call_to_actions) ? feed.call_to_actions : [],
		creative?.call_to_action
	].find((cta) => textOf$2(cta?.type).toUpperCase() === "CALL_NOW");
	if (!found) return null;
	return {
		type: "CALL_NOW",
		value: { link: textOf$2(found.value?.link) }
	};
}
//#endregion
//#region supabase/functions/_shared/adLeadFormSwap.js
function finishWebsiteCallNow(plan, options, httpsLink) {
	if (!plan || plan.error || !plan.creative) return plan;
	const type = String(plan.summary?.cta_type || leadFormFromCreative(plan.creative).cta_type || "").toUpperCase();
	if (plan.destination === "instant_form" || type !== "CALL_NOW") return plan;
	if (options.call_tel) applyCallNowPhone(plan.creative, options.call_tel);
	const summary = plan.summary || creativeSummary(plan.creative);
	if (httpsLink && /^https:\/\//i.test(httpsLink)) summary.link = httpsLink;
	return {
		...plan,
		summary,
		call_to_action: callNowFromCreative(plan.creative)
	};
}
const FORM_ID = /^\d{5,30}$/;
const textOf$1 = (value) => String(value ?? "").trim();
function isCarousel(story, feed) {
	if (Array.isArray(story?.link_data?.child_attachments) && story.link_data.child_attachments.length) return true;
	if (Array.isArray(feed?.carousels) && feed.carousels.length) return true;
	return (Array.isArray(feed?.ad_formats) ? feed.ad_formats : []).some((format) => String(format).toUpperCase().includes("CAROUSEL"));
}
function copyProblem(creative, what) {
	if (!creative || typeof creative !== "object") return "This ad has no creative to copy. Nothing was changed.";
	if (creative.source_instagram_media_id) return `This ad uses an Instagram post. Its ${what} cannot be changed from here. Nothing was changed.`;
	if (creative.product_set_id) return `This ad is a catalog ad. Its ${what} cannot be changed from here. Nothing was changed.`;
	const story = creative.object_story_spec;
	const feed = creative.asset_feed_spec;
	if (isCarousel(story, feed)) return `This ad is a carousel. ${what} is changed on a single image or video ad. Nothing was changed.`;
	if (!story && !feed) {
		if (creative.object_story_id) return `This ad uses an existing post. Its ${what} cannot be changed without replacing that post. Nothing was changed.`;
		return "This ad has no creative spec to copy. Nothing was changed.";
	}
	return "";
}
function setCtaForm(cta, formId) {
	if (!cta || typeof cta !== "object") return false;
	if (!cta.value || typeof cta.value !== "object") cta.value = {};
	cta.value.lead_gen_form_id = formId;
	return true;
}
/** Every lead_gen_form_id on the replayed creative, replaced with formId. */
function applyLeadForm(payload, formId) {
	let changed = 0;
	const story = payload.object_story_spec;
	if (story?.link_data?.call_to_action && textOf$1(story.link_data.call_to_action.value?.lead_gen_form_id)) {
		if (setCtaForm(story.link_data.call_to_action, formId)) changed += 1;
	}
	if (story?.video_data?.call_to_action && textOf$1(story.video_data.call_to_action.value?.lead_gen_form_id)) {
		if (setCtaForm(story.video_data.call_to_action, formId)) changed += 1;
	}
	if (story?.template_data?.call_to_action && textOf$1(story.template_data.call_to_action.value?.lead_gen_form_id)) {
		if (setCtaForm(story.template_data.call_to_action, formId)) changed += 1;
	}
	for (const child of story?.link_data?.child_attachments || []) if (child?.call_to_action && textOf$1(child.call_to_action.value?.lead_gen_form_id)) {
		if (setCtaForm(child.call_to_action, formId)) changed += 1;
	}
	for (const child of story?.template_data?.child_attachments || []) if (child?.call_to_action && textOf$1(child.call_to_action.value?.lead_gen_form_id)) {
		if (setCtaForm(child.call_to_action, formId)) changed += 1;
	}
	for (const row of payload.asset_feed_spec?.call_to_actions || []) if (row && textOf$1(row.value?.lead_gen_form_id)) {
		if (setCtaForm(row, formId)) changed += 1;
	}
	if (payload.call_to_action && textOf$1(payload.call_to_action.value?.lead_gen_form_id)) {
		if (setCtaForm(payload.call_to_action, formId)) changed += 1;
	}
	return changed;
}
function leadFormIdOf(value) {
	const id = textOf$1(value);
	return FORM_ID.test(id) ? id : "";
}
function pageIdOf(creative) {
	return textOf$1(creative?.object_story_spec?.page_id);
}
/**
* The new creative body with only the lead form id changed, or unchanged
* when every current form is already this id. error when this creative
* cannot take a form swap. The creative argument is not modified.
*/
function planAdLeadForm(creative, leadFormId) {
	const formId = leadFormIdOf(leadFormId);
	if (!formId) return { error: "lead_form_id has to be the form’s id from lead_forms." };
	const problem = copyProblem(creative, "lead form");
	if (problem) return { error: problem };
	const parsed = leadFormFromCreative(creative);
	if (!parsed.lead_form_id) return { error: "This ad’s button is not a lead form. Nothing was changed." };
	const before = keptOf(creative).lead_form_ids;
	const keptBefore = keptOf(creative);
	if (before.length > 0 && before.every((id) => id === formId)) return {
		unchanged: true,
		lead_form_id_before: parsed.lead_form_id,
		lead_form_id_after: formId,
		lead_form_ids_before: before,
		lead_form_ids_after: before,
		kept: keptBefore,
		page_id: pageIdOf(creative) || null
	};
	const payload = replayCreative(creative);
	keepTextOptions(creative, payload);
	if (!applyLeadForm(payload, formId)) return { error: "This ad has no lead form field the CRM can set. Nothing was changed." };
	keepTextOptions(creative, payload);
	const after = keptOf(payload);
	return {
		unchanged: false,
		lead_form_id_before: parsed.lead_form_id,
		lead_form_id_after: formId,
		lead_form_ids_before: before,
		lead_form_ids_after: after.lead_form_ids,
		creative: payload,
		kept: after,
		page_id: pageIdOf(creative) || pageIdOf(payload) || null
	};
}
/**
* A rebuilt creative for a new ad. When leadFormId is given, only that id
* changes. Otherwise the copy is the original, field for field.
*
* options.link switches a lead-form ad to a website. options.lead_form_id
* on a website ad rebuilds it as a lead ad. Same destination stays as the
* copy above.
*/
function planCopiedCreative(creative, leadFormId, options = {}) {
	const problem = copyProblem(creative, "creative");
	if (problem) return { error: problem };
	const formAsked = leadFormId != null && String(leadFormId).trim() ? String(leadFormId).trim() : "";
	const linkAsked = textOf$1(options.link);
	const destination = creativeDestination(creative);
	if (formAsked && linkAsked) return { error: "Pass lead_form_id or link, not both. Nothing was changed." };
	if (linkAsked && destination === "instant_form") {
		const switched = planCreativeToWebsite(creative, linkAsked, options.cta_type);
		if (switched.error) return switched;
		return finishWebsiteCallNow({
			unchanged: false,
			...switched
		}, options, linkAsked);
	}
	if (formAsked && destination !== "instant_form") {
		const switched = planCreativeToLeadForm(creative, formAsked, options.placeholder_link, options.cta_type);
		if (switched.error) return switched;
		return {
			unchanged: false,
			...switched
		};
	}
	if (formAsked) {
		const swapped = planAdLeadForm(creative, formAsked);
		if (swapped.error) return swapped;
		const payload = swapped.creative || replayCreative(creative);
		keepTextOptions(creative, payload);
		const settled = settleCopiedCta(payload, "instant_form", options.cta_type);
		if (settled.error) return settled;
		return {
			...swapped,
			unchanged: false,
			creative: payload,
			kept: keptOf(payload),
			destination: "instant_form",
			summary: creativeSummary(payload)
		};
	}
	const payload = replayCreative(creative);
	keepTextOptions(creative, payload);
	const parsed = leadFormFromCreative(creative);
	const settled = settleCopiedCta(payload, parsed.destination === "instant_form" ? "instant_form" : "website", options.cta_type);
	if (settled.error) return settled;
	keepTextOptions(creative, payload);
	const after = leadFormFromCreative(payload);
	return finishWebsiteCallNow({
		unchanged: false,
		lead_form_id_before: parsed.lead_form_id,
		lead_form_id_after: after.lead_form_id,
		creative: payload,
		kept: keptOf(payload),
		page_id: pageIdOf(creative) || null,
		destination: after.destination,
		summary: creativeSummary(payload)
	}, options, parsed.link);
}
//#endregion
//#region supabase/functions/_shared/adCopyEdit.js
const textOf = (value) => String(value ?? "").trim();
const COPY_LIMITS = {
	primary_texts: {
		label: "primary text",
		maxItems: 3,
		maxLen: 1024
	},
	headlines: {
		label: "headline",
		maxItems: 3,
		maxLen: 255
	},
	descriptions: {
		label: "description",
		maxItems: 3,
		maxLen: 255
	}
};
function textsOf(arr) {
	if (!Array.isArray(arr)) return [];
	return arr.map((row) => textOf(typeof row === "string" ? row : row?.text)).filter(Boolean);
}
function first(...vals) {
	const found = vals.map(textOf).find(Boolean);
	return found ? [found] : [];
}
function feedCarriesCopy(feed) {
	if (!feed || typeof feed !== "object") return false;
	if (feed.optimization_type === "PLACEMENT" || feed.optimization_type === "DEGREES_OF_FREEDOM") return true;
	if (Array.isArray(feed.asset_customization_rules) && feed.asset_customization_rules.length) return true;
	if (Array.isArray(feed.bodies) && feed.bodies.length) return true;
	if (Array.isArray(feed.titles) && feed.titles.length) return true;
	if (Array.isArray(feed.descriptions) && feed.descriptions.length) return true;
	return false;
}
/** The words ad_copy would show for this creative. */
function shownCopy(creative) {
	const feed = creative?.asset_feed_spec || {};
	const story = creative?.object_story_spec || {};
	const link = story.link_data || {};
	const video = story.video_data || {};
	const bodies = textsOf(feed.bodies);
	const titles = textsOf(feed.titles);
	return {
		primary_texts: bodies.length ? bodies : first(link.message, video.message),
		headlines: titles.length ? titles : first(link.name, video.title),
		descriptions: shownDescriptions(creative)
	};
}
function readList(raw, key) {
	if (raw == null) return {
		omitted: true,
		list: null
	};
	if (!Array.isArray(raw)) return { error: `${key} has to be a list of text.` };
	const part = COPY_LIMITS[key];
	const out = [];
	for (const item of raw) {
		if (item != null && typeof item !== "string" && typeof item !== "number") return { error: `${key} has to be a list of text.` };
		const text = textOf(item);
		if (!text) continue;
		if (text.length > part.maxLen) return { error: `A ${part.label} is ${text.length} characters. ${part.maxLen} is the most.` };
		if (!out.includes(text)) out.push(text);
	}
	if (out.length < 1 || out.length > part.maxItems) return { error: `${key} takes 1 to ${part.maxItems}. You sent ${out.length}.` };
	return {
		omitted: false,
		list: out
	};
}
function readCopyAsk(body) {
	const primary = readList(body?.primary_texts, "primary_texts");
	if (primary.error) return primary;
	const headlines = readList(body?.headlines, "headlines");
	if (headlines.error) return headlines;
	const descriptions = readList(body?.descriptions, "descriptions");
	if (descriptions.error) return descriptions;
	if (primary.omitted && headlines.omitted && descriptions.omitted) return { error: "Send primary_texts, headlines or descriptions. At least one list is needed." };
	return {
		primary_texts: primary.omitted ? null : primary.list,
		headlines: headlines.omitted ? null : headlines.list,
		descriptions: descriptions.omitted ? null : descriptions.list
	};
}
function sameList(a, b) {
	return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, i) => item === b[i]);
}
function replaceFeedList(feed, key, list) {
	const prev = Array.isArray(feed[key]) ? feed[key] : [];
	feed[key] = list.map((text, i) => {
		const old = prev[i] && typeof prev[i] === "object" ? prev[i] : prev[0];
		const row = { text };
		if (old && typeof old === "object" && Array.isArray(old.adlabels) && old.adlabels.length) row.adlabels = old.adlabels.map((label) => label && typeof label === "object" ? { name: textOf(label.name) } : label).filter((label) => textOf(label?.name || label));
		return row;
	});
}
function setStoryCopy(story, lists) {
	if (!story || typeof story !== "object") return false;
	const link = story.link_data;
	const video = story.video_data;
	const template = story.template_data;
	if (link) {
		if (lists.primary_texts) link.message = lists.primary_texts[0];
		if (lists.headlines) link.name = lists.headlines[0];
		if (lists.descriptions) link.description = lists.descriptions[0];
		return true;
	}
	if (video) {
		if (lists.primary_texts) video.message = lists.primary_texts[0];
		if (lists.headlines) video.title = lists.headlines[0];
		if (lists.descriptions) video.link_description = lists.descriptions[0];
		return true;
	}
	if (template) {
		if (lists.primary_texts) template.message = lists.primary_texts[0];
		if (lists.headlines) template.name = lists.headlines[0];
		if (lists.descriptions) template.description = lists.descriptions[0];
		return true;
	}
	return false;
}
function askedMany(lists) {
	return lists.primary_texts && lists.primary_texts.length > 1 || lists.headlines && lists.headlines.length > 1 || lists.descriptions && lists.descriptions.length > 1;
}
/**
* The new creative body with the requested words replaced, or unchanged
* when every requested list already matches. error when this creative
* cannot take the change. The creative argument is not modified.
*/
function planAdCopy(creative, ask) {
	const lists = ask && (ask.primary_texts !== void 0 || ask.headlines !== void 0 || ask.descriptions !== void 0) ? ask : readCopyAsk(ask || {});
	if (lists.error) return { error: lists.error };
	const problem = copyProblem(creative, "words");
	if (problem) return { error: problem };
	const before = shownCopy(creative);
	const keptBefore = keptOf(creative);
	const feedCopy = feedCarriesCopy(creative.asset_feed_spec);
	if (!feedCopy && askedMany(lists)) return { error: "This ad has one primary text, one headline and one description. Send one of each, or leave a list off. Nothing was changed." };
	const afterWanted = {
		primary_texts: lists.primary_texts || before.primary_texts,
		headlines: lists.headlines || before.headlines,
		descriptions: lists.descriptions || before.descriptions
	};
	if ((!lists.primary_texts || sameList(before.primary_texts, lists.primary_texts)) && (!lists.headlines || sameList(before.headlines, lists.headlines)) && (!lists.descriptions || sameList(before.descriptions, lists.descriptions))) return {
		unchanged: true,
		primary_texts_before: before.primary_texts,
		headlines_before: before.headlines,
		descriptions_before: before.descriptions,
		primary_texts_after: before.primary_texts,
		headlines_after: before.headlines,
		descriptions_after: before.descriptions,
		kept: keptBefore
	};
	const payload = replayCreative(creative);
	keepTextOptions(creative, payload);
	if (feedCopy) {
		if (!payload.asset_feed_spec || typeof payload.asset_feed_spec !== "object") payload.asset_feed_spec = {};
		if (lists.primary_texts) replaceFeedList(payload.asset_feed_spec, "bodies", lists.primary_texts);
		if (lists.headlines) replaceFeedList(payload.asset_feed_spec, "titles", lists.headlines);
		if (lists.descriptions) replaceFeedList(payload.asset_feed_spec, "descriptions", lists.descriptions);
		if (payload.object_story_spec) {
			const sync = {};
			if (lists.primary_texts?.length === 1) sync.primary_texts = lists.primary_texts;
			if (lists.headlines?.length === 1) sync.headlines = lists.headlines;
			if (lists.descriptions?.length === 1) sync.descriptions = lists.descriptions;
			if (Object.keys(sync).length) setStoryCopy(payload.object_story_spec, sync);
		}
	} else if (!setStoryCopy(payload.object_story_spec, lists)) return { error: "This ad has no text field the CRM can set. Nothing was changed." };
	const after = shownCopy(payload);
	return {
		unchanged: false,
		primary_texts_before: before.primary_texts,
		headlines_before: before.headlines,
		descriptions_before: before.descriptions,
		primary_texts_after: after.primary_texts.length ? after.primary_texts : afterWanted.primary_texts,
		headlines_after: after.headlines.length ? after.headlines : afterWanted.headlines,
		descriptions_after: after.descriptions.length ? after.descriptions : afterWanted.descriptions,
		creative: payload,
		kept: keptOf(payload)
	};
}
/**
* The new creative body with only the button changed. Validated against
* the ad's destination: lead-form types on a lead ad, website types on a
* website ad.
*/
function planAdCta(creative, ctaType) {
	const problem = copyProblem(creative, "button");
	if (problem) return { error: problem };
	const parsed = leadFormFromCreative(creative);
	const destination = parsed.destination === "instant_form" ? "instant_form" : "website";
	const judged = judgeCtaType(destination, ctaType);
	if (judged.error) return judged;
	const before = textOf(parsed.cta_type).toUpperCase() || null;
	const keptBefore = keptOf(creative);
	if (before === judged.type) return {
		unchanged: true,
		cta_type_before: before,
		cta_type_after: judged.type,
		destination,
		kept: keptBefore
	};
	const payload = replayCreative(creative);
	keepTextOptions(creative, payload);
	applyCtaType(payload, judged.type, destination, parsed);
	return {
		unchanged: false,
		cta_type_before: before,
		cta_type_after: judged.type,
		destination,
		creative: payload,
		kept: keptOf(payload)
	};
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
//#endregion
//#region supabase/functions/_shared/dryRun.js
function isDryRun(value) {
	if (value === true) return true;
	return typeof value === "string" && value.trim().toLowerCase() === "true";
}
//#endregion
//#region supabase/functions/meta-manage/index.ts
const GRAPH = `https://graph.facebook.com/v21.0`;
const CORS = {
	"Access-Control-Allow-Origin": "*",
	"Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type"
};
const LEVELS = /* @__PURE__ */ new Set([
	"campaign",
	"adset",
	"ad"
]);
const EDITABLE = {
	campaign: /* @__PURE__ */ new Set([
		"status",
		"name",
		"daily_budget",
		"lifetime_budget",
		"spend_cap"
	]),
	adset: /* @__PURE__ */ new Set([
		"status",
		"name",
		"daily_budget",
		"lifetime_budget",
		"bid_amount",
		"start_time",
		"end_time",
		"targeting"
	]),
	ad: /* @__PURE__ */ new Set(["status", "name"])
};
const STATUSES = /* @__PURE__ */ new Set(["ACTIVE", "PAUSED"]);
const MAX_COPY_ADS = 6;
const WC_PREFIX = "WC_";
function wcName(name) {
	const clean = String(name ?? "").trim();
	if (!clean || clean.toUpperCase().startsWith(WC_PREFIX)) return clean;
	return `${WC_PREFIX}${clean}`;
}
function json(body, status = 200) {
	return new Response(JSON.stringify(body), {
		status,
		headers: {
			"Content-Type": "application/json",
			...CORS
		}
	});
}
/** Intake phone_for_ads, then contact_phone, then ghl_setup main_phone. Empty when none is usable. */
async function readStoredCallPhone(supabaseUrl, serviceKey, clientId) {
	const headers = {
		apikey: serviceKey,
		Authorization: `Bearer ${serviceKey}`
	};
	let intake = null;
	let ghl = null;
	try {
		const res = await fetch(`${supabaseUrl}/rest/v1/onboarding_intake?select=phone_for_ads,contact_phone&client_id=eq.${encodeURIComponent(clientId)}&limit=1`, { headers });
		if (res.ok) {
			const rows = await res.json().catch(() => null);
			intake = Array.isArray(rows) ? rows[0] || null : null;
		}
	} catch {
		intake = null;
	}
	try {
		const res = await fetch(`${supabaseUrl}/rest/v1/ghl_setup?select=main_phone&client_id=eq.${encodeURIComponent(clientId)}&limit=1`, { headers });
		if (res.ok) {
			const rows = await res.json().catch(() => null);
			ghl = Array.isArray(rows) ? rows[0] || null : null;
		}
	} catch {
		ghl = null;
	}
	return storedClientPhone(intake, ghl);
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
	return new GraphError(`${step}: ${parts.length ? parts.join(" - ") : `Meta returned ${status} on ${step}`}`, {
		step,
		status,
		code: err.code,
		subcode: err.error_subcode,
		trace: err.fbtrace_id
	});
}
async function targetingWriteNote(id, before, written, token) {
	const parts = [];
	const age = ageRangeNote(before, written);
	if (age) parts.push(age);
	if (!id) return parts.join(" ");
	try {
		const types = (await graphGet(encodeURIComponent(id), { fields: "targeting" }, token))?.targeting?.geo_locations?.location_types;
		const sent = written?.geo_locations?.location_types;
		const sentHas = Array.isArray(sent) && sent.includes("frequently_in");
		if (Array.isArray(types) && types.includes("frequently_in") && !sentHas) parts.push(FREQUENTLY_IN_NOTE);
	} catch {}
	return parts.join(" ");
}
function withAgeClamp(note, clamped) {
	const joined = [note, advantageAgeClampNote(clamped)].filter(Boolean).join(" ");
	return {
		...joined ? { note: joined } : {},
		...clamped ? { age_min_clamped: clamped } : {}
	};
}
const LEAD_ACTION_TYPES = [
	"lead",
	"onsite_conversion.lead_grouped",
	"offsite_conversion.fb_pixel_lead"
];
function leadsFromActions(actions) {
	if (!Array.isArray(actions)) return 0;
	for (const type of LEAD_ACTION_TYPES) {
		const match = actions.find((row) => row && typeof row === "object" && row.action_type === type);
		if (match) return Math.round(Number(match.value) || 0);
	}
	return 0;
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
async function graphPost(path, params, token, step) {
	const form = new URLSearchParams();
	for (const [k, v] of Object.entries(params)) {
		if (v === void 0 || v === null || v === "") continue;
		form.set(k, typeof v === "object" ? JSON.stringify(v) : String(v));
	}
	form.set("access_token", token);
	const res = await fetch(`${GRAPH}/${path}`, {
		method: "POST",
		headers: { "Content-Type": "application/x-www-form-urlencoded" },
		body: form
	});
	const body = await res.json();
	if (!res.ok) throw graphError(step, body, res.status);
	return body;
}
const actId = (raw) => raw.startsWith("act_") ? raw : `act_${raw}`;
const AD_ID = /^[A-Za-z0-9_]{1,40}$/;
const DESCRIPTION_ADS_MAX = 10;
const CREATIVE_REPLAY_FIELDS = [
	"id",
	"name",
	"account_id",
	"object_story_spec",
	"asset_feed_spec",
	"degrees_of_freedom_spec",
	"url_tags",
	"contextual_multi_ads",
	"platform_customizations",
	"template_url_spec",
	"use_page_actor_override",
	"object_story_id",
	"source_instagram_media_id",
	"product_set_id"
].join(",");
function safeAdId(value) {
	const id = String(value ?? "").trim();
	return AD_ID.test(id) ? id : "";
}
function descriptionAdIds(body) {
	const raw = [];
	if (body.ad_ids != null) {
		if (!Array.isArray(body.ad_ids)) return { error: "ad_ids has to be a list of ad ids, 10 at most." };
		raw.push(...body.ad_ids);
	}
	if (Array.isArray(body.ad_id)) raw.push(...body.ad_id);
	else if (body.ad_id != null && String(body.ad_id).trim()) raw.push(body.ad_id);
	if (!raw.length) return { error: "ad_id is needed: an ad in this client’s ad account." };
	const ids = [];
	const seen = /* @__PURE__ */ new Set();
	for (const item of raw) {
		if (item == null || typeof item === "object") return { error: "Each ad id has to be an id from this client’s ad account." };
		const id = safeAdId(item);
		if (!id) return { error: "Each ad id has to be an id from this client’s ad account." };
		if (!seen.has(id)) {
			seen.add(id);
			ids.push(id);
		}
	}
	if (ids.length > DESCRIPTION_ADS_MAX) return { error: "10 ads at most in one call." };
	return { ids };
}
async function readOwnedAd(adId, fields, token, account, clientName) {
	let ad;
	try {
		ad = await graphGet(encodeURIComponent(adId), { fields }, token);
	} catch (err) {
		const status = err instanceof GraphError ? Number(err.detail?.status) : 0;
		if (status === 400 || status === 404) return {
			error: `That ad does not belong to ${clientName}'s ad account.`,
			status: 400
		};
		throw err;
	}
	if (actId(String(ad?.account_id || "")) !== account) return {
		error: `That ad does not belong to ${clientName}'s ad account.`,
		status: 400
	};
	return { ad };
}
async function readLeadForm(formId, token) {
	try {
		const form = await graphGet(encodeURIComponent(formId), { fields: "id,name,status,page_id,page{id}" }, token);
		if (!form?.id) return { error: "That lead form was not found. Nothing was changed." };
		return { form };
	} catch (err) {
		const status = err instanceof GraphError ? Number(err.detail?.status) : 0;
		if (status === 400 || status === 404) return { error: "That lead form was not found. Nothing was changed." };
		throw err;
	}
}
function formPageId(form) {
	return String(form?.page_id || form?.page?.id || "").trim();
}
function judgeLeadForm(form, pageId) {
	if (!form?.id) return "That lead form was not found. Nothing was changed.";
	const onPage = formPageId(form);
	if (!pageId) return "This ad’s creative has no Facebook Page, so the form cannot be checked. Nothing was changed.";
	if (!onPage || onPage !== pageId) return "That lead form is not on the same Facebook Page as this ad. Nothing was changed.";
	if (String(form.status || "").toUpperCase() !== "ACTIVE") return "That lead form is not active. Nothing was changed.";
	return "";
}
function publicMediaUrl(url) {
	return publicImageUrl(url);
}
async function readOwnedCreative(creativeId, token, account, clientName) {
	let creative;
	try {
		creative = await graphGet(encodeURIComponent(creativeId), { fields: "id,account_id" }, token);
	} catch (err) {
		const status = err instanceof GraphError ? Number(err.detail?.status) : 0;
		if (status === 400 || status === 404) return {
			error: `That creative does not belong to ${clientName}'s ad account.`,
			status: 400
		};
		throw err;
	}
	if (actId(String(creative?.account_id || "")) !== account) return {
		error: `That creative does not belong to ${clientName}'s ad account.`,
		status: 400
	};
	return { creative };
}
function pixelAccount(raw) {
	const bare = String(raw || "").trim().replace(/^act_/i, "");
	return /^\d{5,20}$/.test(bare) ? `act_${bare}` : "";
}
function hideToken(message) {
	return String(message || "").replace(/access_token=[^&\s]+/gi, "access_token=(hidden)").replace(/input_token=[^&\s]+/gi, "input_token=(hidden)").replace(/\bEAA[A-Za-z0-9]{20,}\b/g, "(hidden)").replace(/\s+/g, " ").trim().slice(0, 500);
}
const PAGE_ID = /^\d{5,30}$/;
function tosUrl(pageId) {
	return PAGE_ID.test(pageId) ? `https://www.facebook.com/ads/leadgen/tos?page_id=${pageId}` : null;
}
function publicPage(row) {
	const id = String(row?.id || "").trim();
	if (!PAGE_ID.test(id)) return null;
	return {
		id,
		name: hideToken(String(row?.name || "")).slice(0, 200)
	};
}
/** Pages this ad account can promote. Throws when Meta refuses; the caller treats that as "none". */
async function readPromotePages(account, token) {
	const pages = [];
	let after;
	for (let i = 0; i < 5; i++) {
		const body = await graphGet(`${account}/promote_pages`, {
			fields: "id,name",
			limit: "100",
			...after ? { after } : {}
		}, token);
		for (const row of body?.data || []) {
			const page = publicPage(row);
			if (page && !pages.some((p) => p.id === page.id)) pages.push(page);
		}
		after = body?.paging?.cursors?.after;
		if (!body?.paging?.next || !after) return pages;
	}
	return pages;
}
/** A Page token Meta put on a row. Empty when this row has none. Never returned to a caller. */
function pageAccessToken(row) {
	return typeof row?.access_token === "string" && row.access_token ? String(row.access_token) : "";
}
function rememberManagedPage(pages, row) {
	const page = publicPage(row);
	if (!page) return;
	const access = pageAccessToken(row);
	const existing = pages.find((p) => p.id === page.id);
	if (existing) {
		if (!existing.name && page.name) existing.name = page.name;
		if (!existing.access_token && access) existing.access_token = access;
		return;
	}
	pages.push(access ? {
		...page,
		access_token: access
	} : page);
}
/**
* One list of Pages this token can manage.
* Best-effort: a refusal or a short page stops that list and leaves the pages already collected.
* The next-page address Meta returns can carry the token, so the next page is asked for with the after cursor.
*/
async function readManagedEdge(token, edge, pages) {
	let after;
	try {
		for (let i = 0; i < 5; i++) {
			const params = new URLSearchParams({
				fields: "id,name,access_token,tasks",
				limit: "100",
				access_token: token
			});
			if (after) params.set("after", after);
			const res = await fetch(`${GRAPH}/${edge}?${params}`);
			const body = await res.json().catch(() => null);
			if (!res.ok || !body) return;
			for (const row of body.data || []) rememberManagedPage(pages, row);
			after = body?.paging?.cursors?.after;
			if (!body?.paging?.next || !after) return;
		}
	} catch {}
}
/**
* Pages the token manages, with the Page token when Meta sent one.
* me/accounts misses Pages a Business Manager only assigned to the System User.
* me/assigned_pages is that assignment list. The token stays in this list and is never copied into a reply.
* A refusal of either list leaves the other. Both refusing is an empty list.
*/
async function readManagedPages(token) {
	const pages = [];
	await readManagedEdge(token, "me/accounts", pages);
	await readManagedEdge(token, "me/assigned_pages", pages);
	return pages;
}
/**
* leadgen_tos_accepted for one Page. true, false, or null when Meta will not say.
* direct is true only when GET /{page-id}?fields=access_token returned a Page token,
* which is how a System User proves it manages a Page that neither list named.
* The Page token is not returned.
*/
async function leadgenTos(pageId, token, managed) {
	let pToken = managed.find((p) => p.id === pageId)?.access_token || "";
	let direct = false;
	if (!pToken) try {
		const access = pageAccessToken(await (await fetch(`${GRAPH}/${encodeURIComponent(pageId)}?fields=access_token&access_token=${encodeURIComponent(token)}`)).json().catch(() => null));
		if (access) {
			pToken = access;
			direct = true;
		}
	} catch {
		pToken = "";
	}
	if (!pToken) pToken = token;
	try {
		const body = await (await fetch(`${GRAPH}/${encodeURIComponent(pageId)}?fields=id,name,leadgen_tos_accepted&access_token=${encodeURIComponent(pToken)}`)).json().catch(() => null);
		return {
			accepted: typeof body?.leadgen_tos_accepted === "boolean" ? body.leadgen_tos_accepted : null,
			name: hideToken(String(body?.name || "")).slice(0, 200),
			direct
		};
	} catch {
		return {
			accepted: null,
			name: "",
			direct
		};
	}
}
const PIXEL_FIELDS = "id,name,last_fired_time,creation_time,is_unavailable";
function pixelRow(row) {
	const id = String(row?.id || "").trim();
	if (!/^\d{5,30}$/.test(id)) return null;
	const when = (value) => {
		const text = hideToken(String(value ?? ""));
		return text ? text.slice(0, 40) : null;
	};
	return {
		id,
		name: hideToken(String(row?.name || "")).slice(0, 200),
		last_fired_time: when(row?.last_fired_time),
		creation_time: when(row?.creation_time),
		is_unavailable: row?.is_unavailable == null ? null : Boolean(row.is_unavailable)
	};
}
async function readAdPixels(account, token) {
	const pixels = [];
	let after = "";
	for (let page = 0; page < 5; page++) {
		const params = {
			fields: PIXEL_FIELDS,
			limit: "100"
		};
		if (after) params.after = after;
		const found = await graphGet(`${account}/adspixels`, params, token);
		const rows = Array.isArray(found?.data) ? found.data : [];
		for (const row of rows) {
			const shaped = pixelRow(row);
			if (shaped) pixels.push(shaped);
		}
		const next = String(found?.paging?.cursors?.after || "");
		if (!(Boolean(found?.paging?.next) && Boolean(next) && next !== after && rows.length > 0)) return {
			pixels,
			truncated: false
		};
		if (page === 4) return {
			pixels,
			truncated: true
		};
		after = next;
	}
	return {
		pixels,
		truncated: false
	};
}
const AUDIENCE_FIELDS = "id,name,subtype,approximate_count_lower_bound,approximate_count_upper_bound,delivery_status,operation_status,retention_days,time_created,rule";
const AUDIENCE_FIELDS_NO_RULE = "id,name,subtype,approximate_count_lower_bound,approximate_count_upper_bound,delivery_status,operation_status,retention_days,time_created";
async function readCustomAudiences(account, token) {
	const audiences = [];
	let fields = AUDIENCE_FIELDS;
	let after = "";
	let retriedWithoutRule = false;
	for (let page = 0; page < 10; page++) {
		const params = {
			fields,
			limit: "100"
		};
		if (after) params.after = after;
		let found;
		try {
			found = await graphGet(`${account}/customaudiences`, params, token);
		} catch (err) {
			const message = err instanceof Error ? err.message : String(err);
			if (!retriedWithoutRule && page === 0 && /rule|reduce the amount of data/i.test(message)) {
				retriedWithoutRule = true;
				fields = AUDIENCE_FIELDS_NO_RULE;
				page -= 1;
				continue;
			}
			throw err;
		}
		const rows = Array.isArray(found?.data) ? found.data : [];
		for (const row of rows) {
			const shaped = shapeCustomAudience(row);
			if (shaped) audiences.push(shaped);
		}
		const next = String(found?.paging?.cursors?.after || "");
		if (!(Boolean(found?.paging?.next) && Boolean(next) && next !== after && rows.length > 0)) return {
			audiences,
			truncated: false
		};
		if (page === 9) return {
			audiences,
			truncated: true
		};
		after = next;
	}
	return {
		audiences,
		truncated: false
	};
}
async function readInstagramAccounts(account, token) {
	const accounts = [];
	let after = "";
	for (let page = 0; page < 5; page++) {
		const params = {
			fields: "id,username",
			limit: "100"
		};
		if (after) params.after = after;
		const found = await graphGet(`${account}/instagram_accounts`, params, token);
		const rows = Array.isArray(found?.data) ? found.data : [];
		for (const row of rows) {
			const id = String(row?.id || "").trim();
			if (!/^\d{5,30}$/.test(id)) continue;
			const username = hideToken(String(row?.username || "")).slice(0, 80);
			accounts.push({
				id,
				username
			});
		}
		const next = String(found?.paging?.cursors?.after || "");
		if (!(Boolean(found?.paging?.next) && Boolean(next) && next !== after && rows.length > 0) || page === 4) break;
		after = next;
	}
	return accounts;
}
function wantedAudienceIds(change) {
	if (!change) return [];
	const ids = [];
	if (change.custom_audiences_set) for (const item of change.custom_audiences || []) ids.push(String(item.id));
	if (change.excluded_custom_audiences_set) for (const item of change.excluded_custom_audiences || []) ids.push(String(item.id));
	return ids;
}
async function audienceIdsOnAccount(account, token) {
	const ids = /* @__PURE__ */ new Set();
	let after = "";
	for (let page = 0; page < 10; page++) {
		const params = {
			fields: "id",
			limit: "100"
		};
		if (after) params.after = after;
		const found = await graphGet(`${account}/customaudiences`, params, token);
		const rows = Array.isArray(found?.data) ? found.data : [];
		for (const row of rows) {
			const id = String(row?.id || "").trim();
			if (id) ids.add(id);
		}
		const next = String(found?.paging?.cursors?.after || "");
		if (!(Boolean(found?.paging?.next) && Boolean(next) && next !== after && rows.length > 0) || page === 9) break;
		after = next;
	}
	return ids;
}
async function unknownAudienceError(account, token, ids, clientName) {
	if (!ids.length) return "";
	const known = await audienceIdsOnAccount(account, token);
	const missing = ids.find((id) => !known.has(id));
	return missing ? `Custom audience ${missing} is not on ${clientName}'s ad account. Nothing was changed.` : "";
}
function budgetCents(value, field) {
	const n = Math.round(Number(value));
	if (!Number.isFinite(n) || n < 100) throw new Error(`${field} must be at least 100 (that is $1.00 — budgets are in cents).`);
	return n;
}
const SPEND_FLAT_KEEP_CENTS = 500;
const BID_KEYS = [
	"bid_strategy",
	"bid_amount",
	"bid_constraints",
	"bid_adjustments"
];
const CAP_BID_STRATEGIES = /* @__PURE__ */ new Set([
	"LOWEST_COST_WITH_BID_CAP",
	"COST_CAP",
	"LOWEST_COST_WITH_MIN_ROAS"
]);
/**
* What a new ad set may say about bidding.
*
* Advantage campaign budget (a daily or lifetime budget on the campaign):
* the bid strategy lives on the campaign. Every ad set shares it. For
* LOWEST_COST_WITHOUT_CAP the ad set sends no bid_strategy, bid_amount or
* bid_constraints. A bid cap, cost cap or minimum ROAS needs that amount on
* the ad set, and this does not copy or invent one.
*
* An ad set that holds its own budget carries the strategy itself.
* LOWEST_COST_WITHOUT_CAP needs no amount.
*/
function adSetBidFields(cbo, campaignBidStrategy) {
	if (!cbo) return { fields: { bid_strategy: "LOWEST_COST_WITHOUT_CAP" } };
	const strategy = String(campaignBidStrategy || "").toUpperCase();
	if (!strategy || strategy === "LOWEST_COST_WITHOUT_CAP") return { fields: {} };
	if (CAP_BID_STRATEGIES.has(strategy)) return {
		error: `This campaign’s bid strategy is ${strategy}, so a new ad set needs a bid amount. This does not copy one and does not set one. Set the campaign to LOWEST_COST_WITHOUT_CAP, then create the ad set. Nothing was created.`,
		fields: {}
	};
	return { fields: {} };
}
function dropBidFields(targeting) {
	for (const key of BID_KEYS) delete targeting[key];
	return targeting;
}
/** fund_from as the Bot door sends it. level ad_set is the same as adset. */
function fundTarget(raw) {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { error: "fund_from is required: { level: \"campaign\" or \"ad_set\", id }." };
	const given = String(raw.level || "").trim();
	const level = given === "ad_set" ? "adset" : given;
	if (level !== "campaign" && level !== "adset") return { error: "fund_from.level has to be campaign or ad_set." };
	const id = String(raw.id || "").trim();
	if (!id || id.length > 64) return { error: "fund_from.id is required: a campaign or an ad set in this client’s ad account." };
	return {
		level,
		id
	};
}
/** An https landing page. Empty or http is refused. */
function httpsLink(raw) {
	const text = String(raw ?? "").trim();
	if (!text || /\s/.test(text) || /^http:\/\//i.test(text)) return "";
	try {
		const u = new URL(text);
		if (u.protocol !== "https:" || !u.hostname.includes(".")) return "";
		return u.toString();
	} catch {
		return "";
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
* The places create_adset_copy may write over a copied ad set.
* Cities are a Meta key plus an optional radius of 10 to 50 miles
* (left off, or 0, means the city itself). ZIPs are a key and nothing else.
* A radius outside that band is refused. Nothing is clamped into range.
* Returns { off: true } when the caller is not replacing places.
*/
/**
* Categories for a campaign create. Checked before any budget is moved.
* Omitted stays []. A real category with no country uses ["US"].
*/
function campaignCategoryFields(body) {
	const judged = judgeSpecialAdCategories(body.special_ad_categories, body.special_ad_category_country);
	if (judged.error) return {
		error: judged.error,
		fields: {}
	};
	const fields = { special_ad_categories: judged.special_ad_categories };
	if (judged.special_ad_category_country) fields.special_ad_category_country = judged.special_ad_category_country;
	return { fields };
}
/**
* A copied ad set going into a restricted special ad category.
* A bad place list is an error. Age and gender are cleared so the copy
* does not send a restriction Meta rejects. Other campaigns are unchanged.
*/
function guardSpecialCopy(parent, targeting, places) {
	if (!restrictedSpecial(parent?.special_ad_categories)) return {};
	if (!places.off) {
		const problem = specialGeoProblem(places.geo_locations, places.excluded_geo_locations, "created");
		if (problem) return { error: problem };
	}
	return prepareRestrictedTargeting(targeting, {
		auditPlaces: Boolean(places.off),
		stopped: "created"
	});
}
function replacementGeo(body) {
	if (body.replace_geo !== true) return { off: true };
	const include = normalizeGeoSide(body.geo_locations, "geo_locations");
	if (include.error) return include;
	if (!include.geo || !Object.keys(include.geo).length) return { error: "geo_locations needs at least one city or ZIP." };
	const exclude = normalizeGeoSide(body.excluded_geo_locations || {}, "excluded_geo_locations");
	if (exclude.error) return exclude;
	return {
		geo_locations: include.geo,
		excluded_geo_locations: exclude.geo && Object.keys(exclude.geo).length ? exclude.geo : null
	};
}
function normalizeGeoSide(raw, label) {
	if (raw == null || typeof raw !== "object" || Array.isArray(raw)) return { error: `${label} has to be cities and ZIPs.` };
	const spec = raw;
	for (const key of Object.keys(spec)) if (key !== "cities" && key !== "zips") return { error: `${label} can only carry cities and zips.` };
	const cities = [];
	for (const item of Array.isArray(spec.cities) ? spec.cities : []) {
		const row = item;
		const key = String(row?.key || "").trim();
		if (!/^[0-9]{1,20}$/.test(key)) return { error: "A city needs the key Meta issued for it." };
		if (!(row?.radius !== void 0 && row?.radius !== null && row?.radius !== "") || Number(row.radius) === 0) {
			cities.push({ key });
			continue;
		}
		const miles = Number(row.radius);
		if (!Number.isInteger(miles) || miles < MIN_RADIUS_MILES || miles > MAX_RADIUS_MILES) return { error: `A city radius has to be 10 to 50 miles, or 0 for the city itself. ${label} has ${String(row.radius)}.` };
		if (row.distance_unit != null && row.distance_unit !== "mile") return { error: "distance_unit has to be mile." };
		cities.push({
			key,
			radius: miles,
			distance_unit: "mile"
		});
	}
	const zips = [];
	for (const item of Array.isArray(spec.zips) ? spec.zips : []) {
		const row = item;
		const key = String(row?.key || "").trim();
		if (!/^(?:[A-Z]{2}:)?\d{5}$/.test(key)) return { error: "A ZIP needs the key Meta issued for it." };
		if (row?.radius !== void 0 && row?.radius !== null && row?.radius !== "") return { error: "A ZIP has no radius." };
		zips.push({ key });
	}
	const geo = {};
	if (cities.length) geo.cities = cities;
	if (zips.length) geo.zips = zips;
	return { geo };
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
	if (!token) return json({ error: "META_ACCESS_TOKEN is not set on this project. Add it under Project Settings > Edge Functions > Secrets." }, 500);
	const supabaseUrl = Deno.env.get("SUPABASE_URL");
	const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
	let body;
	try {
		body = await req.json();
	} catch {
		return json({ error: "Expected a JSON body." }, 400);
	}
	const action = body.action;
	if (isDryRun(body.dry_run)) body.dry_run = true;
	if (action === "create_pixel") {
		const pixelAct = pixelAccount(String(body.ad_account_id || ""));
		if (!pixelAct) return json({ error: "ad_account_id has to be a Meta ad account id." }, 400);
		const name = String(body.name ?? "").trim();
		if (!name) return json({ error: "name is needed." }, 400);
		if (name.length > 120) return json({ error: "name has to be 120 characters or less." }, 400);
		if (isDryRun(body.dry_run)) return json({
			ok: true,
			dry_run: true,
			payload: { name },
			ad_account_id: pixelAct,
			note: "Checked and nothing was made."
		});
		try {
			const made = await graphPost(`${pixelAct}/adspixels`, { name }, token, "create pixel");
			const id = String(made?.id || "").trim();
			if (!/^\d{5,30}$/.test(id)) return json({
				error: "Meta did not return a pixel id.",
				ad_account_id: pixelAct
			}, 502);
			return json({
				ok: true,
				id,
				name
			});
		} catch (err) {
			return json({
				error: hideToken(err instanceof Error ? err.message : String(err)) || "Meta could not create the pixel.",
				ad_account_id: pixelAct
			}, 502);
		}
	}
	if (action === "create_custom_audience") {
		const audienceAct = pixelAccount(String(body.ad_account_id || ""));
		if (!audienceAct) return json({ error: "ad_account_id has to be a Meta ad account id." }, 400);
		const name = String(body.name ?? "").trim();
		if (!name) return json({ error: "name is needed." }, 400);
		if (name.length > 200) return json({ error: "name has to be 200 characters or less." }, 400);
		const rule = body.rule;
		if (!rule || typeof rule !== "object" || Array.isArray(rule)) return json({ error: "rule has to be the audience rule object." }, 400);
		if (isDryRun(body.dry_run)) return json({
			ok: true,
			dry_run: true,
			payload: {
				name,
				prefill: true,
				rule
			},
			ad_account_id: audienceAct,
			note: "Checked and nothing was made."
		});
		try {
			const made = await graphPost(`${audienceAct}/customaudiences`, {
				name,
				prefill: true,
				rule
			}, token, "create custom audience");
			const id = String(made?.id || "").trim();
			if (!/^\d{5,30}$/.test(id)) return json({
				error: "Meta did not return an audience id.",
				ad_account_id: audienceAct
			}, 502);
			return json({
				ok: true,
				id,
				name: String(made?.name || name).slice(0, 200)
			});
		} catch (err) {
			return json({
				error: hideToken(err instanceof Error ? err.message : String(err)) || "Meta could not create the custom audience.",
				ad_account_id: audienceAct
			}, 502);
		}
	}
	if (action === "page_lead_terms") {
		const clientId = String(body.client_id || "").trim();
		let client = null;
		if (clientId) {
			try {
				const res = await fetch(`${supabaseUrl}/rest/v1/clients?select=id,name,meta_ad_account_id,meta_page_id&id=eq.${encodeURIComponent(clientId)}`, { headers: {
					apikey: serviceKey,
					Authorization: `Bearer ${serviceKey}`
				} });
				if (!res.ok) return json({ error: "Could not read that client." }, 502);
				client = (await res.json())?.[0] || null;
			} catch (err) {
				return json({ error: hideToken(err instanceof Error ? err.message : String(err)) || "Could not read that client." }, 502);
			}
			if (!client) return json({ error: "That client was not found." }, 400);
		}
		const passedAccount = String(body.ad_account_id || "").trim();
		let account = "";
		if (passedAccount) {
			account = pixelAccount(passedAccount);
			if (!account) return json({ error: "ad_account_id has to be a Meta ad account id." }, 400);
		} else if (client?.meta_ad_account_id) account = pixelAccount(String(client.meta_ad_account_id));
		let promote = [];
		if (account) try {
			promote = await readPromotePages(account, token);
		} catch {
			promote = [];
		}
		const managedFull = await readManagedPages(token);
		const requested = String(body.page_id || "").trim();
		const savedRaw = String(client?.meta_page_id || "").trim();
		const requestedId = PAGE_ID.test(requested) ? requested : "";
		const savedId = PAGE_ID.test(savedRaw) ? savedRaw : "";
		const sole = promote.length === 1 ? promote[0].id : "";
		const target = requestedId || savedId || sole || "";
		let accepted = null;
		let pageName = "";
		let direct = false;
		if (target) {
			const tos = await leadgenTos(target, token, managedFull);
			accepted = tos.accepted;
			pageName = tos.name;
			direct = tos.direct === true;
		}
		if (!pageName && target) pageName = promote.find((p) => p.id === target)?.name || managedFull.find((p) => p.id === target)?.name || "";
		const managedPages = managedFull.map(({ id, name }) => ({
			id,
			name
		}));
		if (requestedId && direct && !managedPages.some((p) => p.id === requestedId)) managedPages.push({
			id: requestedId,
			name: pageName || requestedId
		});
		return json({
			ok: true,
			client_id: client?.id || null,
			saved_page_id: savedRaw || null,
			page_id: target || null,
			page_name: pageName || null,
			ad_account_id: account || null,
			promote_pages: promote,
			managed_pages: managedPages,
			leadgen_tos_accepted: accepted,
			tos_url: tosUrl(target)
		});
	}
	const clientId = body.client_id;
	if (!clientId) return json({ error: "client_id is required." }, 400);
	try {
		const client = (await (await fetch(`${supabaseUrl}/rest/v1/clients?select=id,name,meta_ad_account_id,meta_page_id,meta_pixel_id&id=eq.${encodeURIComponent(clientId)}`, { headers: {
			apikey: serviceKey,
			Authorization: `Bearer ${serviceKey}`
		} })).json())?.[0];
		if (!client) return json({ error: "That client was not found." }, 400);
		if (!client.meta_ad_account_id) return json({ error: `${client.name} has no Meta ad account connected.` }, 400);
		const account = actId(client.meta_ad_account_id);
		if (action === "ad_pixels") {
			const pixelAct = pixelAccount(client.meta_ad_account_id);
			if (!pixelAct) return json({ error: `${client.name} has no Meta ad account id on file.` }, 400);
			try {
				const read = await readAdPixels(pixelAct, token);
				return json({
					client: client.name,
					ad_account_id: pixelAct,
					pixels: read.pixels,
					...read.truncated ? { truncated: true } : {}
				});
			} catch (err) {
				return json({
					error: hideToken(err instanceof Error ? err.message : String(err)) || "Meta could not list the pixels.",
					ad_account_id: pixelAct
				}, 502);
			}
		}
		if (action === "ad_account_status") {
			const pixelAct = pixelAccount(client.meta_ad_account_id);
			if (!pixelAct) return json({ error: `${client.name} has no Meta ad account id on file.` }, 400);
			try {
				const raw = await graphGet(pixelAct, { fields: "account_status,disable_reason,funding_source_details,amount_spent,spend_cap,balance,currency" }, token);
				let ownership;
				try {
					ownership = shapeAccountBusiness(await graphGet(pixelAct, { fields: "business{id,name},owner" }, token));
				} catch (ownErr) {
					ownership = unreadAccountBusiness(hideToken(ownErr instanceof Error ? ownErr.message : String(ownErr)) || "Meta could not read which business owns this ad account.");
				}
				return json({
					client: client.name,
					ad_account_id: pixelAct,
					...shapeAccountStatus(raw),
					...ownership
				});
			} catch (err) {
				return json({
					error: hideToken(err instanceof Error ? err.message : String(err)) || "Meta could not read the ad account status.",
					ad_account_id: pixelAct
				}, 502);
			}
		}
		if (action === "custom_audiences") try {
			const read = await readCustomAudiences(account, token);
			return json({
				ok: true,
				client: client.name,
				ad_account_id: account,
				audiences: read.audiences,
				...read.truncated ? { truncated: true } : {}
			});
		} catch (err) {
			return json({
				error: hideToken(err instanceof Error ? err.message : String(err)) || "Meta could not list the custom audiences.",
				ad_account_id: account
			}, 502);
		}
		if (action === "instagram_accounts") try {
			const instagram = await readInstagramAccounts(account, token);
			return json({
				ok: true,
				client: client.name,
				ad_account_id: account,
				instagram_accounts: instagram
			});
		} catch (err) {
			return json({
				error: hideToken(err instanceof Error ? err.message : String(err)) || "Meta could not list the Instagram accounts.",
				ad_account_id: account
			}, 502);
		}
		if (action === "ad_preview") {
			const adId = String(body.ad_id || "").trim();
			if (!adId) return json({ error: "ad_id is required." }, 400);
			const ad = await graphGet(encodeURIComponent(adId), { fields: "id,name,account_id,effective_status,creative{id,name,thumbnail_url,image_url,body,title}" }, token);
			if (actId(String(ad?.account_id || "")) !== account) return json({ error: `That ad does not belong to ${client.name}'s ad account.` }, 400);
			const FORMATS = [
				{
					key: "feed",
					format: "MOBILE_FEED_STANDARD"
				},
				{
					key: "story",
					format: "INSTAGRAM_STORY"
				},
				{
					key: "desktop",
					format: "DESKTOP_FEED_STANDARD"
				}
			];
			const previews = [];
			for (const f of FORMATS) try {
				const body = ((await graphGet(`${encodeURIComponent(adId)}/previews`, { ad_format: f.format }, token))?.data || [])[0]?.body;
				if (body) previews.push({
					key: f.key,
					format: f.format,
					iframe: body
				});
			} catch {}
			return json({
				ad_id: ad.id,
				name: ad.name,
				status: ad.effective_status,
				creative_id: ad.creative?.id || null,
				image_url: ad.creative?.image_url || null,
				thumbnail_url: ad.creative?.thumbnail_url || null,
				body: ad.creative?.body || null,
				title: ad.creative?.title || null,
				previews
			});
		}
		if (action === "ad_copy") {
			const adId = String(body.ad_id || "").trim();
			const raw = body.raw === true;
			const fields = `id,name,adset_id,account_id,effective_status,creative{id,name,body,title,object_story_spec,asset_feed_spec${raw ? "" : "{bodies,titles,descriptions,call_to_action_types}"}}`;
			const own = (adId ? [await graphGet(encodeURIComponent(adId), { fields }, token)] : (await graphGet(`${account}/ads`, {
				fields,
				limit: "100"
			}, token))?.data || []).filter((ad) => actId(String(ad?.account_id || client.meta_ad_account_id)) === account);
			if (adId && !own.length) return json({ error: `That ad does not belong to ${client.name}'s ad account.` }, 400);
			const texts = (arr) => Array.isArray(arr) ? arr.map((x) => String(x?.text ?? "").trim()).filter(Boolean) : [];
			const one = (...vals) => {
				const v = vals.map((x) => String(x ?? "").trim()).find(Boolean);
				return v ? [v] : [];
			};
			const ads = own.map((ad) => {
				const c = ad.creative || {};
				const feed = c.asset_feed_spec || {};
				const story = c.object_story_spec || {};
				const link = story.link_data || {};
				const video = story.video_data || {};
				const bodies = texts(feed.bodies);
				const titles = texts(feed.titles);
				const descs = texts(feed.descriptions);
				return {
					ad_id: ad.id,
					name: ad.name,
					adset_id: ad.adset_id || null,
					status: ad.effective_status || null,
					creative_id: c.id || null,
					primary_texts: bodies.length ? bodies : one(link.message, video.message, c.body),
					headlines: titles.length ? titles : one(link.name, video.title, c.title),
					descriptions: descs.length ? descs : one(link.description, video.link_description),
					call_to_action_types: Array.isArray(feed.call_to_action_types) ? feed.call_to_action_types : [],
					text_options: bodies.length > 1 || titles.length > 1 || descs.length > 1,
					...raw ? { spec: {
						object_story_spec: story,
						asset_feed_spec: feed
					} } : {}
				};
			});
			return json({
				client: client.name,
				ad_account: client.meta_ad_account_id,
				ads
			});
		}
		if (action === "overview") {
			const [campaigns, adsets, ads] = await Promise.all([
				graphGet(`${account}/campaigns`, {
					fields: "id,name,objective,status,effective_status,daily_budget,lifetime_budget,created_time,special_ad_categories,special_ad_category_country",
					limit: "100"
				}, token),
				graphGet(`${account}/adsets`, {
					fields: "id,name,campaign_id,status,effective_status,daily_budget,lifetime_budget,optimization_goal,billing_event,start_time,end_time",
					limit: "200"
				}, token),
				graphGet(`${account}/ads`, {
					fields: "id,name,adset_id,campaign_id,status,effective_status",
					limit: "300"
				}, token)
			]);
			return json({
				client: client.name,
				ad_account: client.meta_ad_account_id,
				campaigns: campaigns.data || [],
				adsets: adsets.data || [],
				ads: ads.data || []
			});
		}
		if (action === "targeting") {
			const found = await graphGet(`${account}/adsets`, {
				fields: "id,name,campaign_id,status,effective_status,daily_budget,targeting",
				limit: "200"
			}, token);
			const place = (x) => ({
				name: String(x?.name || x?.key || ""),
				region: String(x?.region || ""),
				radius: x?.radius != null ? Number(x.radius) : void 0,
				unit: x?.distance_unit || void 0
			});
			const adsets = (found.data || []).map((a) => {
				const t = a.targeting || {};
				const g = t.geo_locations || {};
				const x = t.excluded_geo_locations || {};
				return {
					id: a.id,
					name: a.name,
					campaign_id: a.campaign_id,
					status: a.effective_status || a.status,
					live: String(a.effective_status || a.status || "").toUpperCase() === "ACTIVE",
					daily_budget: a.daily_budget ? Number(a.daily_budget) / 100 : null,
					age: [t.age_min, t.age_max].filter((v) => v != null).join(" to ") || null,
					geo: {
						zips: (g.zips || []).map((z) => String(z.key || "").replace(/^US:/, "")),
						cities: (g.cities || []).map(place),
						points: (g.custom_locations || []).map((p) => ({
							name: String(p.name || p.address_string || ""),
							lat: p.latitude,
							lng: p.longitude,
							radius: p.radius,
							unit: p.distance_unit
						})),
						regions: (g.regions || []).map((r) => String(r.name || r.key || "")),
						countries: g.countries || [],
						places: (g.places || []).map(place)
					},
					excluded: {
						zips: (x.zips || []).map((z) => String(z.key || "").replace(/^US:/, "")),
						cities: (x.cities || []).map(place),
						regions: (x.regions || []).map((r) => String(r.name || r.key || ""))
					}
				};
			});
			return json({
				client: client.name,
				ad_account: client.meta_ad_account_id,
				adsets
			});
		}
		if (action === "adset_targeting") {
			const adSetId = String(body.ad_set_id || "").trim();
			if (!adSetId) return json({ error: "ad_set_id is required." }, 400);
			const found = await graphGet(encodeURIComponent(adSetId), { fields: "id,name,account_id,campaign_id,effective_status,status,targeting" }, token);
			if (actId(String(found?.account_id || "")) !== account) return json({ error: `That ad set does not belong to ${client.name}'s ad account.` }, 400);
			const t = found?.targeting || {};
			return json({
				ok: true,
				id: String(found.id),
				name: String(found.name || found.id),
				campaign_id: String(found.campaign_id || ""),
				status: String(found.effective_status || found.status || ""),
				geo_locations: t.geo_locations || {},
				excluded_geo_locations: t.excluded_geo_locations || {},
				age_min: t.age_min ?? null,
				age_max: t.age_max ?? null,
				genders: Array.isArray(t.genders) ? t.genders : [],
				...readTargetingFields(t)
			});
		}
		if (action === "ad_lead_forms") {
			const MAX_ADS = 100;
			const MAX_IDS = 50;
			const safeId = (value) => {
				const id = String(value ?? "").trim();
				return /^[A-Za-z0-9_]{1,40}$/.test(id) ? id : "";
			};
			const adSetId = body.ad_set_id == null || String(body.ad_set_id).trim() === "" ? "" : safeId(body.ad_set_id);
			if (body.ad_set_id != null && String(body.ad_set_id).trim() !== "" && !adSetId) return json({ error: "ad_set_id has to be an ad set id from this client’s account." }, 400);
			let adIds = [];
			if (body.ad_ids != null) {
				if (!Array.isArray(body.ad_ids)) return json({ error: "ad_ids has to be a list of ad ids, 50 at most." }, 400);
				if (body.ad_ids.length > MAX_IDS) return json({ error: "ad_ids takes 50 ads at most." }, 400);
				if (!body.ad_ids.length) return json({ error: "ad_ids needs at least one id, or leave it off to list the ads in the account." }, 400);
				const seen = /* @__PURE__ */ new Set();
				for (const item of body.ad_ids) {
					if (item == null || typeof item === "object") return json({ error: "Each entry in ad_ids has to be an ad id from this client’s account." }, 400);
					const id = safeId(item);
					if (!id) return json({ error: "Each entry in ad_ids has to be an ad id from this client’s account." }, 400);
					if (!seen.has(id)) {
						seen.add(id);
						adIds.push(id);
					}
				}
			}
			const fields = "id,name,effective_status,adset_id,campaign_id,account_id,creative{id,object_url,call_to_action_type,call_to_action,object_story_spec,asset_feed_spec}";
			let foundAds = [];
			let truncated = false;
			if (adIds.length) {
				const loaded = await Promise.all(adIds.map(async (id) => {
					try {
						return await graphGet(encodeURIComponent(id), { fields }, token);
					} catch (err) {
						const status = err instanceof GraphError ? Number(err.detail?.status) : 0;
						if (status === 400 || status === 404) return null;
						throw err;
					}
				}));
				for (let i = 0; i < adIds.length; i++) {
					const ad = loaded[i];
					if (!ad || actId(String(ad.account_id || "")) !== account) return json({ error: `The ad ${adIds[i]} is not in ${client.name}'s ad account.` }, 400);
					if (adSetId && String(ad.adset_id || "") !== adSetId) return json({ error: `The ad ${adIds[i]} is not in that ad set.` }, 400);
					foundAds.push(ad);
				}
			} else if (adSetId) {
				const adSet = await graphGet(encodeURIComponent(adSetId), { fields: "id,account_id" }, token);
				if (actId(String(adSet?.account_id || "")) !== account) return json({ error: `That ad set does not belong to ${client.name}'s ad account.` }, 400);
				const found = await graphGet(`${encodeURIComponent(adSetId)}/ads`, {
					fields,
					limit: String(MAX_ADS)
				}, token);
				foundAds = Array.isArray(found?.data) ? found.data : [];
				truncated = Boolean(found?.paging?.next);
			} else {
				const found = await graphGet(`${account}/ads`, {
					fields,
					limit: String(MAX_ADS)
				}, token);
				foundAds = Array.isArray(found?.data) ? found.data : [];
				truncated = Boolean(found?.paging?.next);
			}
			if (!adIds.length && foundAds.length > MAX_ADS) {
				foundAds = foundAds.slice(0, MAX_ADS);
				truncated = true;
			}
			const rows = foundAds.filter((ad) => !ad?.account_id || actId(String(ad.account_id)) === account).map((ad) => {
				const creative = ad?.creative && typeof ad.creative === "object" ? ad.creative : null;
				const parsed = leadFormFromCreative(creative);
				return {
					ad_id: String(ad.id || ""),
					name: String(ad.name || ""),
					effective_status: String(ad.effective_status || ""),
					ad_set_id: String(ad.adset_id || ""),
					campaign_id: String(ad.campaign_id || ""),
					creative_id: creative?.id ? String(creative.id) : null,
					lead_form_id: parsed.lead_form_id,
					destination: parsed.destination,
					link: parsed.link,
					cta_type: parsed.cta_type
				};
			});
			const formIds = [...new Set(rows.map((row) => row.lead_form_id).filter(Boolean))];
			const names = /* @__PURE__ */ new Map();
			if (formIds.length) try {
				const named = formIds.length === 1 ? { [formIds[0]]: await graphGet(encodeURIComponent(formIds[0]), { fields: "id,name" }, token) } : await graphGet("", {
					ids: formIds.join(","),
					fields: "id,name"
				}, token);
				for (const id of formIds) {
					const hit = named?.[id];
					const name = hit && !hit.error ? String(hit.name || "").trim() : "";
					if (name) names.set(id, name);
				}
			} catch {}
			return json({
				ok: true,
				ads: rows.map((row) => row.lead_form_id && names.get(row.lead_form_id) ? {
					...row,
					lead_form_name: names.get(row.lead_form_id)
				} : row),
				limit: adIds.length ? adIds.length : MAX_ADS,
				...truncated ? { truncated: true } : {}
			});
		}
		if (action === "search_geolocation") {
			const q = String(body.q || "").replace(/\s+/g, " ").trim();
			const kind = String(body.location_type || "").trim();
			const country = String(body.country_code || "US").trim().toUpperCase() || "US";
			if (kind !== "city" && kind !== "zip") return json({ error: "location_type has to be city or zip." }, 400);
			if (q.length < 2) return json({ error: "q is needed: a city or a ZIP." }, 400);
			if (!/^[A-Z]{2}$/.test(country)) return json({ error: "country_code has to be a 2-letter country code." }, 400);
			return json({ locations: ((await graphGet("search", {
				type: "adgeolocation",
				location_types: JSON.stringify([kind]),
				q,
				country_code: country,
				limit: "25"
			}, token)).data || []).map((row) => ({
				key: String(row.key || ""),
				name: String(row.name || ""),
				type: String(row.type || kind),
				region: String(row.region || ""),
				country_code: String(row.country_code || ""),
				primary_city: String(row.primary_city || "")
			})).filter((row) => row.key && row.type === kind && row.country_code === country) });
		}
		if (action === "ad_placement_assets") {
			const adId = String(body.ad_id || "").trim();
			if (!/^[A-Za-z0-9_]{1,40}$/.test(adId)) return json({ error: "ad_id is needed: an ad in this client’s ad account." }, 400);
			const fields = "id,name,effective_status,adset_id,campaign_id,account_id,creative{id,object_story_spec,asset_feed_spec}";
			let ad;
			try {
				ad = await graphGet(encodeURIComponent(adId), { fields }, token);
			} catch (err) {
				const status = err instanceof GraphError ? Number(err.detail?.status) : 0;
				if (status === 400 || status === 404) return json({ error: `The ad ${adId} is not in ${client.name}'s ad account.` }, 400);
				throw err;
			}
			if (actId(String(ad?.account_id || "")) !== account) return json({ error: `The ad ${adId} is not in ${client.name}'s ad account.` }, 400);
			const creative = ad?.creative && typeof ad.creative === "object" ? ad.creative : null;
			const hashes = hashesFromCreative(creative).map((row) => row.hash);
			let byHash = {};
			if (hashes.length) try {
				byHash = adImagesByHash(await graphGet(`${account}/adimages`, {
					hashes: JSON.stringify(hashes),
					fields: "hash,width,height,url,name"
				}, token));
			} catch {}
			const parsed = placementFromCreative(creative, byHash);
			return json({
				ok: true,
				ad_id: String(ad.id || adId),
				name: String(ad.name || ""),
				effective_status: String(ad.effective_status || ""),
				ad_set_id: String(ad.adset_id || ""),
				campaign_id: String(ad.campaign_id || ""),
				creative_id: creative?.id ? String(creative.id) : null,
				...parsed
			});
		}
		if (action === "ad_lifetime_leads") {
			const adId = String(body.ad_id || "").trim();
			if (!adId) return json({ error: "ad_id is required." }, 400);
			const ad = await graphGet(encodeURIComponent(adId), { fields: "id,account_id" }, token);
			if (actId(String(ad?.account_id || "")) !== account) return json({ error: `That ad does not belong to ${client.name}'s ad account.` }, 400);
			const data = await graphGet(`${encodeURIComponent(adId)}/insights`, {
				fields: "actions",
				date_preset: "maximum",
				limit: "100"
			}, token);
			const rows = Array.isArray(data?.data) ? data.data : [];
			let leads = 0;
			for (const row of rows) leads += leadsFromActions(row?.actions);
			return json({
				ok: true,
				ad_id: adId,
				leads
			});
		}
		if (action === "ad_activity") {
			const adId = String(body.ad_id || "").trim();
			if (!adId) return json({ error: "ad_id is required." }, 400);
			const ad = await graphGet(encodeURIComponent(adId), { fields: "id,account_id" }, token);
			if (actId(String(ad?.account_id || "")) !== account) return json({ error: `That ad does not belong to ${client.name}'s ad account.` }, 400);
			try {
				const data = await graphGet(`${account}/activities`, {
					fields: "event_type,event_time,actor_name,object_id",
					oid: adId,
					limit: "50"
				}, token);
				return json({
					ok: true,
					ad_id: adId,
					activities: (Array.isArray(data?.data) ? data.data : []).filter((row) => String(row?.object_id || "") === adId).map((row) => ({
						event_type: String(row?.event_type || ""),
						event_time: row?.event_time ?? null,
						actor_name: String(row?.actor_name || "")
					}))
				});
			} catch (err) {
				if (err instanceof GraphError) {
					const code = Number(err.detail?.code);
					if (code === 10 || code === 200 || code === 190) return json({
						ok: true,
						ad_id: adId,
						activities: [],
						note: "This token cannot read Meta’s activity log. The CRM’s own pause history is still on the account read."
					});
				}
				throw err;
			}
		}
		if (action === "insights") {
			const level = String(body.level || "campaign");
			if (!LEVELS.has(level)) return json({ error: `Unknown level "${level}".` }, 400);
			const objectId = body.object_id ? String(body.object_id) : "";
			return json({ insights: (await graphGet(objectId ? `${encodeURIComponent(objectId)}/insights` : `${account}/insights`, {
				fields: "campaign_name,adset_name,ad_name,spend,impressions,clicks,actions,ctr,cpc",
				level,
				date_preset: String(body.date_preset || "last_7d"),
				limit: "200"
			}, token)).data || [] });
		}
		if (action === "update") {
			const level = String(body.level || "");
			const objectId = String(body.object_id || "").trim();
			if (!LEVELS.has(level)) return json({ error: `Unknown level "${level}".` }, 400);
			if (!objectId) return json({ error: "object_id is required." }, 400);
			const allowed = EDITABLE[level];
			const fields = {};
			if (body.status !== void 0) {
				const status = String(body.status).toUpperCase();
				if (status === "ARCHIVED" && level !== "ad") return json({ error: "Archive is only for an ad. An ad set or a campaign is left as it is." }, 400);
				if (status !== "ARCHIVED" && !STATUSES.has(status)) return json({ error: "status must be ACTIVE or PAUSED." }, 400);
				fields.status = status;
			}
			if (body.name !== void 0) fields.name = String(body.name);
			if (body.daily_budget_cents !== void 0) fields.daily_budget = budgetCents(body.daily_budget_cents, "daily_budget_cents");
			if (body.lifetime_budget_cents !== void 0) fields.lifetime_budget = budgetCents(body.lifetime_budget_cents, "lifetime_budget_cents");
			if (body.bid_amount_cents !== void 0) fields.bid_amount = budgetCents(body.bid_amount_cents, "bid_amount_cents");
			if (body.start_time !== void 0) fields.start_time = String(body.start_time);
			if (body.end_time !== void 0) fields.end_time = String(body.end_time);
			if (body.drop_location_types === true) {
				if (level !== "adset") return json({ error: "drop_location_types only applies to an ad set." }, 400);
				const current = await graphGet(encodeURIComponent(objectId), { fields: "targeting,account_id" }, token);
				if (actId(String(current?.account_id || "")) !== account) return json({ error: `That ad set does not belong to ${client.name}'s ad account.` }, 400);
				const targeting = { ...current?.targeting || {} };
				if (targeting.geo_locations && typeof targeting.geo_locations === "object") {
					const geo = { ...targeting.geo_locations };
					if (!("location_types" in geo)) return json({
						ok: true,
						level,
						object_id: objectId,
						changed: {},
						note: "No location_types on this ad set; nothing to remove."
					});
					delete geo.location_types;
					targeting.geo_locations = geo;
				}
				fields.targeting = targeting;
			}
			for (const key of Object.keys(fields)) if (!allowed.has(key)) return json({ error: `${key} cannot be changed on a ${level}.` }, 400);
			if (Object.keys(fields).length === 0) return json({ error: "Nothing to change — no editable field was given." }, 400);
			if (fields.status === "ARCHIVED") {
				const current = await graphGet(encodeURIComponent(objectId), { fields: "id,status,account_id" }, token);
				if (actId(String(current?.account_id || "")) !== account) return json({ error: `That ad does not belong to ${client.name}'s ad account.` }, 400);
				if (String(current?.status || "").toUpperCase() !== "PAUSED") return json({ error: "It has to be paused in Meta before it can be archived. Pause it first. Nothing was changed." }, 400);
			}
			if (isDryRun(body.dry_run)) return json({
				ok: true,
				dry_run: true,
				payload: {
					level,
					object_id: objectId,
					...fields
				},
				note: "Checked and nothing was made."
			});
			await graphPost(encodeURIComponent(objectId), fields, token, `update ${level}`);
			if (fields.status && level === "ad") await fetch(`${supabaseUrl}/rest/v1/ad_daily?client_id=eq.${encodeURIComponent(clientId)}&ad_id=eq.${encodeURIComponent(objectId)}`, {
				method: "PATCH",
				headers: {
					apikey: serviceKey,
					Authorization: `Bearer ${serviceKey}`,
					"Content-Type": "application/json",
					Prefer: "return=minimal"
				},
				body: JSON.stringify({ effective_status: fields.status })
			}).catch(() => {});
			return json({
				ok: true,
				level,
				object_id: objectId,
				changed: fields
			});
		}
		if (action === "create_campaign") {
			const name = wcName(String(body.name || ""));
			if (!name) return json({ error: "name is required." }, 400);
			const status = String(body.status || "PAUSED").toUpperCase();
			if (!STATUSES.has(status)) return json({ error: "status must be ACTIVE or PAUSED." }, 400);
			const campaignFields = {
				name,
				objective: String(body.objective || "OUTCOME_LEADS"),
				status,
				special_ad_categories: body.special_ad_categories || [],
				...body.daily_budget_cents !== void 0 ? { daily_budget: budgetCents(body.daily_budget_cents, "daily_budget_cents") } : { is_adset_budget_sharing_enabled: false }
			};
			if (isDryRun(body.dry_run)) return json({
				ok: true,
				dry_run: true,
				payload: campaignFields,
				name,
				status,
				note: "Checked and nothing was made."
			});
			return json({
				ok: true,
				campaign_id: (await graphPost(`${account}/campaigns`, {
					name,
					objective: String(body.objective || "OUTCOME_LEADS"),
					status,
					special_ad_categories: body.special_ad_categories || [],
					...body.daily_budget_cents !== void 0 ? { daily_budget: budgetCents(body.daily_budget_cents, "daily_budget_cents") } : { is_adset_budget_sharing_enabled: false }
				}, token, "create campaign")).id,
				name,
				status
			});
		}
		if (action === "create_funded_campaign") {
			const name = wcName(String(body.name || ""));
			if (!name) return json({ error: "name is required." }, 400);
			if (String(body.status || "PAUSED").toUpperCase() !== "PAUSED") return json({ error: "A new campaign is created paused. Turn it on afterwards." }, 400);
			const objective = String(body.objective || "").toUpperCase();
			if (objective !== "OUTCOME_LEADS" && objective !== "OUTCOME_SALES") return json({ error: "objective has to be OUTCOME_LEADS or OUTCOME_SALES." }, 400);
			const mode = String(body.budget_mode || "").toLowerCase();
			if (mode !== "cbo" && mode !== "abo") return json({ error: "budget_mode has to be cbo or abo." }, 400);
			const categories = campaignCategoryFields(body);
			if (categories.error) return json({ error: categories.error }, 400);
			if (body.new_budget === true) {
				if (mode !== "cbo") return json({ error: "new_budget sits on the campaign, so budget_mode has to be cbo. Nothing was created." }, 400);
				if (objective !== "OUTCOME_LEADS") return json({ error: "new_budget creates a lead campaign. objective has to be OUTCOME_LEADS. Nothing was created." }, 400);
				if (body.fund_from) return json({ error: "new_budget does not take fund_from. Leave it off. Nothing was created." }, 400);
				const want = Math.round(Number(body.daily_budget_cents));
				if (!Number.isFinite(want) || want < 100 || want > 5e3) return json({ error: "daily_budget_cents for a new budget has to be from 100 ($1) to 5000 ($50). Nothing was created." }, 400);
				const freshPayload = {
					name,
					objective,
					status: "PAUSED",
					...categories.fields,
					daily_budget: want,
					bid_strategy: "LOWEST_COST_WITHOUT_CAP"
				};
				if (isDryRun(body.dry_run)) return json({
					ok: true,
					dry_run: true,
					payload: freshPayload,
					name,
					status: "PAUSED",
					objective,
					destination: "instant_form",
					budget_mode: mode,
					new_budget: true,
					daily_budget_cents: want,
					note: "Checked and nothing was made."
				});
				const made = await graphPost(`${account}/campaigns`, freshPayload, token, "create campaign");
				return json({
					ok: true,
					campaign_id: String(made?.id || ""),
					name,
					status: "PAUSED",
					objective,
					destination: "instant_form",
					budget_mode: mode,
					new_budget: true,
					daily_budget_cents: want
				});
			}
			const pixel = String(body.pixel_id || client.meta_pixel_id || "").trim();
			if (!/^\d{5,20}$/.test(pixel)) return json({ error: `${client.name} has no pixel set in the CRM. Pass pixel_id, the pixel that reports the conversion.` }, 400);
			let fund = null;
			let fundRow = null;
			let fundBefore = 0;
			let fundAfter = 0;
			let dailyBudget = null;
			if (mode === "abo") {
				if (body.daily_budget_cents != null && body.daily_budget_cents !== "" || body.fund_from) return json({ error: "An abo campaign holds no budget. Leave daily_budget_cents and fund_from off. Budgets go on the ad sets." }, 400);
			} else {
				const picked = fundTarget(body.fund_from);
				if (picked.error || !picked.level || !picked.id) return json({ error: picked.error || "fund_from is required." }, 400);
				const want = Math.round(Number(body.daily_budget_cents));
				if (!Number.isFinite(want) || want < 100) return json({ error: "daily_budget_cents has to be at least 100 ($1), and no more than fund_from can give while keeping $5." }, 400);
				fund = {
					level: picked.level,
					id: picked.id
				};
				const fields = fund.level === "campaign" ? "id,name,account_id,daily_budget,lifetime_budget" : "id,name,account_id,campaign_id,daily_budget,lifetime_budget";
				fundRow = await graphGet(encodeURIComponent(fund.id), { fields }, token);
				if (actId(String(fundRow?.account_id || "")) !== account) return json({ error: `That ${fund.level === "campaign" ? "campaign" : "ad set"} does not belong to ${client.name}'s ad account.` }, 400);
				fundBefore = Math.round(Number(fundRow?.daily_budget) || 0);
				const room = fundBefore - SPEND_FLAT_KEEP_CENTS;
				if (!(fundBefore > 0) || room < 100 || want > room) return json({ error: !(fundBefore > 0) ? "That campaign or ad set has no daily budget to give. Nothing was created." : room < 100 ? "That budget cannot give $1 and still keep $5 a day. Nothing was created." : `That budget is more than this can give. It has $${(fundBefore / 100).toFixed(2)} a day and has to keep $5, so the most is $${(room / 100).toFixed(2)}. Nothing was created.` }, 400);
				dailyBudget = want;
				fundAfter = fundBefore - want;
			}
			const fundedPayload = {
				name,
				objective,
				status: "PAUSED",
				...categories.fields,
				...dailyBudget == null ? { is_adset_budget_sharing_enabled: false } : {
					daily_budget: dailyBudget,
					bid_strategy: "LOWEST_COST_WITHOUT_CAP"
				}
			};
			if (isDryRun(body.dry_run)) return json({
				ok: true,
				dry_run: true,
				payload: fundedPayload,
				name,
				status: "PAUSED",
				objective,
				destination: "website",
				budget_mode: mode,
				pixel_id: pixel,
				daily_budget_cents: dailyBudget,
				...fund && dailyBudget != null ? { funded_from: {
					level: fund.level === "adset" ? "ad_set" : "campaign",
					id: fund.id,
					name: String(fundRow?.name || fund.id),
					before_cents: fundBefore,
					after_cents: fundAfter
				} } : {},
				note: "Checked and nothing was made."
			});
			if (fund && dailyBudget != null) await graphPost(encodeURIComponent(fund.id), { daily_budget: fundAfter }, token, "lower the budget the new campaign is funded from");
			let made;
			try {
				made = await graphPost(`${account}/campaigns`, fundedPayload, token, "create campaign");
			} catch (err) {
				if (fund && dailyBudget != null) try {
					await graphPost(encodeURIComponent(fund.id), { daily_budget: fundBefore }, token, "put the budget back");
				} catch (back) {
					return json({
						error: `The new campaign was not created (${err instanceof Error ? err.message : String(err)}), and the source budget could not be put back (${back instanceof Error ? back.message : String(back)}).`,
						budget_still_lowered: true,
						funded_from: {
							level: fund.level === "adset" ? "ad_set" : "campaign",
							id: fund.id,
							name: String(fundRow?.name || fund.id),
							before_cents: fundBefore,
							after_cents: fundAfter
						}
					}, 502);
				}
				throw err;
			}
			return json({
				ok: true,
				campaign_id: String(made?.id || ""),
				name,
				status: "PAUSED",
				objective,
				destination: "website",
				budget_mode: mode,
				pixel_id: pixel,
				daily_budget_cents: dailyBudget,
				...fund && dailyBudget != null ? { funded_from: {
					level: fund.level === "adset" ? "ad_set" : "campaign",
					id: fund.id,
					name: String(fundRow?.name || fund.id),
					before_cents: fundBefore,
					after_cents: fundAfter
				} } : {}
			});
		}
		if (action === "create_adset") {
			const name = wcName(String(body.name || ""));
			const campaignId = String(body.campaign_id || "").trim();
			if (!name) return json({ error: "name is required." }, 400);
			if (!campaignId) return json({ error: "campaign_id is required." }, 400);
			const status = String(body.status || "PAUSED").toUpperCase();
			if (!STATUSES.has(status)) return json({ error: "status must be ACTIVE or PAUSED." }, 400);
			const geo = {};
			for (const loc of body.locations || []) if (loc?.type === "city") (geo.cities ||= []).push({
				key: String(loc.key),
				radius: clampRadius(loc.radius),
				distance_unit: "mile"
			});
			else if (loc?.type === "region") (geo.regions ||= []).push({ key: String(loc.key) });
			else if (loc?.type === "zip") (geo.zips ||= []).push({ key: String(loc.key) });
			if (Object.keys(geo).length === 0) return json({ error: "At least one location is required. Use meta-publish search_locations for keys." }, 400);
			const goal = String(body.optimization_goal || "LEAD_GENERATION").toUpperCase();
			const needsForm = goal === "LEAD_GENERATION";
			const needsPixel = goal === "OFFSITE_CONVERSIONS";
			const promotedPage = String(body.promoted_page_id || client.meta_page_id || "");
			const promotedPixel = String(body.promoted_pixel_id || client.meta_pixel_id || "");
			if (needsForm && !promotedPage) return json({ error: `An ad set optimising for LEAD_GENERATION has to name the Page hosting the form, and ${client.name} has no Facebook Page set in the CRM. Set the Page on the client first, or pass promoted_page_id.` }, 400);
			if (needsPixel && !promotedPixel) return json({ error: `An ad set optimising for OFFSITE_CONVERSIONS has to name the pixel that reports the lead, and ${client.name} has no pixel set in the CRM. Set the pixel on the client first, or pass promoted_pixel_id.` }, 400);
			const promotedObject = needsForm ? { page_id: promotedPage } : needsPixel ? {
				pixel_id: promotedPixel,
				custom_event_type: "LEAD"
			} : void 0;
			const destinationType = needsForm ? "ON_AD" : needsPixel ? "WEBSITE" : void 0;
			const adsetPayload = {
				name,
				campaign_id: campaignId,
				daily_budget: budgetCents(body.daily_budget_cents, "daily_budget_cents"),
				billing_event: String(body.billing_event || "IMPRESSIONS"),
				optimization_goal: goal,
				bid_strategy: "LOWEST_COST_WITHOUT_CAP",
				targeting: {
					geo_locations: geo,
					age_min: Number(body.age_min) || 25,
					age_max: Number(body.age_max) || 65,
					targeting_automation: { advantage_audience: 0 }
				},
				...promotedObject ? { promoted_object: promotedObject } : {},
				...destinationType ? { destination_type: destinationType } : {},
				...body.start_time ? { start_time: String(body.start_time) } : {},
				status
			};
			if (isDryRun(body.dry_run)) return json({
				ok: true,
				dry_run: true,
				payload: adsetPayload,
				name,
				status,
				note: "Checked and nothing was made."
			});
			return json({
				ok: true,
				adset_id: (await graphPost(`${account}/adsets`, adsetPayload, token, "create ad set")).id,
				name,
				status,
				optimization_goal: goal,
				promoted_object: promotedObject ?? null,
				destination_type: destinationType ?? null
			});
		}
		if (action === "duplicate_ad") {
			const adId = String(body.ad_id || "").trim();
			const adsetId = String(body.adset_id || "").trim();
			if (!adId) return json({ error: "ad_id is required." }, 400);
			if (!adsetId) return json({ error: "adset_id is required." }, 400);
			const source = await graphGet(encodeURIComponent(adId), { fields: "id,name,creative{id}" }, token);
			const creativeId = source?.creative?.id;
			if (!creativeId) return json({ error: `Could not read the creative on ad ${adId}.` }, 502);
			const status = String(body.status || "PAUSED").toUpperCase();
			if (!STATUSES.has(status)) return json({ error: "status must be ACTIVE or PAUSED." }, 400);
			const name = wcName(String(body.name || `${source.name} (copy)`));
			if (isDryRun(body.dry_run)) return json({
				ok: true,
				dry_run: true,
				payload: {
					name,
					adset_id: adsetId,
					creative: { creative_id: creativeId },
					status
				},
				from_ad_id: adId,
				note: "Checked and nothing was made."
			});
			return json({
				ok: true,
				ad_id: (await graphPost(`${account}/ads`, {
					name,
					adset_id: adsetId,
					creative: { creative_id: creativeId },
					status
				}, token, "duplicate ad")).id,
				name,
				from_ad_id: adId,
				status
			});
		}
		if (action === "duplicate_adset") {
			const adsetId = String(body.adset_id || "").trim();
			const adIds = [...new Set((Array.isArray(body.ad_ids) ? body.ad_ids : []).map((x) => String(x ?? "").trim()).filter(Boolean))];
			if (!adsetId) return json({ error: "adset_id is required: the ad set to copy." }, 400);
			if (!adIds.length) return json({ error: "ad_ids is required: the ads to put in the new ad set." }, 400);
			if (adIds.length > MAX_COPY_ADS) return json({ error: `A new ad set can start with ${MAX_COPY_ADS} ads at most.` }, 400);
			const budget = budgetCents(body.daily_budget_cents, "daily_budget_cents");
			const status = String(body.status || "PAUSED").toUpperCase();
			if (!STATUSES.has(status)) return json({ error: "status must be ACTIVE or PAUSED." }, 400);
			const source = await graphGet(encodeURIComponent(adsetId), { fields: "id,name,account_id,campaign_id,daily_budget,lifetime_budget,destination_type,campaign{id,name,daily_budget,lifetime_budget}" }, token);
			if (actId(String(source?.account_id || "")) !== account) return json({ error: `That ad set does not belong to ${client.name}'s ad account.` }, 400);
			if (Number(source?.lifetime_budget) > 0 || Number(source?.campaign?.lifetime_budget) > 0) return json({ error: "That ad set runs on a lifetime budget. A copy with a daily budget cannot be made from it here." }, 400);
			const campaignHoldsBudget = Number(source?.campaign?.daily_budget) > 0;
			if (!campaignHoldsBudget && !(Number(source?.daily_budget) > 0)) return json({ error: "That ad set has no daily budget, and neither has its campaign, so there is nothing to model the copy on." }, 400);
			const found = await Promise.all(adIds.map((id) => graphGet(encodeURIComponent(id), { fields: "id,name,account_id,adset_id,creative{id},adset{id,destination_type}" }, token)));
			for (const ad of found) {
				if (actId(String(ad?.account_id || "")) !== account) return json({ error: `The ad ${ad?.id || ""} does not belong to ${client.name}'s ad account.` }, 400);
				if (!ad?.creative?.id) return json({ error: `Could not read the creative on the ad "${ad?.name || ad?.id}".` }, 502);
				if (String(ad?.adset_id) !== adsetId && String(ad?.adset?.destination_type || "") !== String(source?.destination_type || "")) return json({ error: `The ad "${ad?.name || ad?.id}" sends people somewhere else than this ad set does (a form against a website), so it cannot go in a copy of it.` }, 400);
			}
			const name = wcName(String(body.name || `${source.name} - Trial`)).slice(0, 200);
			const plan = {
				from_adset_id: adsetId,
				from_adset_name: String(source.name || ""),
				campaign_id: String(source.campaign_id || ""),
				campaign_name: String(source?.campaign?.name || ""),
				name,
				budget_on: campaignHoldsBudget ? "campaign" : "adset",
				daily_budget_cents: budget,
				...campaignHoldsBudget ? { campaign_daily_budget_cents: Number(source.campaign.daily_budget) } : {},
				ads: found.map((ad) => ({
					from_ad_id: String(ad.id),
					name: wcName(String(ad.name || ""))
				}))
			};
			if (body.validate_only === true || isDryRun(body.dry_run)) return json({
				ok: true,
				validate_only: body.validate_only === true,
				dry_run: isDryRun(body.dry_run),
				...plan,
				status
			});
			const copy = await graphPost(`${encodeURIComponent(adsetId)}/copies`, {
				deep_copy: false,
				status_option: "PAUSED",
				rename_options: { rename_strategy: "NO_RENAME" }
			}, token, "copy ad set");
			const newId = String(copy?.copied_adset_id || "");
			if (!newId) return json({ error: "Meta copied the ad set but did not say which one it made." }, 502);
			const leftBehind = {
				adset_id: newId,
				status: "PAUSED"
			};
			try {
				await graphPost(encodeURIComponent(newId), {
					name,
					...campaignHoldsBudget ? { daily_spend_cap: budget } : { daily_budget: budget }
				}, token, "set the new ad set’s budget");
			} catch (err) {
				return json({
					error: `${err instanceof Error ? err.message : String(err)}. A paused copy was left in the account without its budget set.`,
					left_behind: leftBehind,
					...err instanceof GraphError ? { detail: err.detail } : {}
				}, 502);
			}
			let shareHeld = false;
			let shareError = "";
			if (campaignHoldsBudget) try {
				await graphPost(encodeURIComponent(newId), { daily_min_spend_target: budget }, token, "hold a share of the campaign’s budget");
				shareHeld = true;
			} catch (err) {
				shareError = err instanceof Error ? err.message : String(err);
			}
			const ads = [];
			const failedAds = [];
			for (const ad of found) {
				const adName = wcName(String(ad.name || ""));
				try {
					const made = await graphPost(`${account}/ads`, {
						name: adName,
						adset_id: newId,
						creative: { creative_id: ad.creative.id },
						status: "ACTIVE"
					}, token, "copy ad");
					ads.push({
						ad_id: String(made.id),
						from_ad_id: String(ad.id),
						name: adName
					});
				} catch (err) {
					failedAds.push({
						from_ad_id: String(ad.id),
						name: adName,
						error: err instanceof Error ? err.message : String(err)
					});
				}
			}
			if (!ads.length) return json({
				error: `The ad set was copied but none of the ads would go in it: ${failedAds[0]?.error || "no reason given"}. A paused, empty copy was left in the account.`,
				left_behind: leftBehind,
				failed_ads: failedAds
			}, 502);
			let finalStatus = "PAUSED";
			let turnOnError = "";
			if (status === "ACTIVE") try {
				await graphPost(encodeURIComponent(newId), { status: "ACTIVE" }, token, "turn on the new ad set");
				finalStatus = "ACTIVE";
			} catch (err) {
				turnOnError = err instanceof Error ? err.message : String(err);
			}
			return json({
				ok: true,
				adset_id: newId,
				...plan,
				...campaignHoldsBudget ? {
					share_held: shareHeld,
					...shareError ? { share_error: shareError } : {}
				} : {},
				ads,
				failed_ads: failedAds,
				status: finalStatus,
				...turnOnError ? { turn_on_error: turnOnError } : {}
			});
		}
		if (action === "undo_funded_ad_set") {
			const adSetId = String(body.ad_set_id || "").trim();
			const sourceId = String(body.source_ad_set_id || "").trim();
			const back = Math.round(Number(body.source_daily_budget_cents));
			if (!adSetId || !sourceId) return json({ error: "ad_set_id and source_ad_set_id are required." }, 400);
			if (!Number.isFinite(back) || back < 100) return json({ error: "source_daily_budget_cents has to be at least 100." }, 400);
			const [madeSet, sourceSet] = await Promise.all([graphGet(encodeURIComponent(adSetId), { fields: "id,account_id,daily_budget" }, token), graphGet(encodeURIComponent(sourceId), { fields: "id,account_id,daily_budget" }, token)]);
			if (actId(String(madeSet?.account_id || "")) !== account || actId(String(sourceSet?.account_id || "")) !== account) return json({ error: `That ad set does not belong to ${client.name}'s ad account.` }, 400);
			const now = Math.round(Number(sourceSet?.daily_budget) || 0);
			if (back > now + Math.round(Number(madeSet?.daily_budget) || 0)) return json({ error: "Putting that budget back would raise the total. Nothing was changed." }, 400);
			if (isDryRun(body.dry_run)) return json({
				ok: true,
				dry_run: true,
				payload: {
					ad_set_id: adSetId,
					status: "PAUSED",
					source_ad_set_id: sourceId,
					source_daily_budget_cents: back
				},
				note: "Checked and nothing was made."
			});
			await graphPost(encodeURIComponent(adSetId), { status: "PAUSED" }, token, "pause the new ad set");
			if (back !== now) await graphPost(encodeURIComponent(sourceId), { daily_budget: back }, token, "put the ad set’s budget back");
			return json({
				ok: true,
				ad_set_id: adSetId,
				status: "PAUSED",
				source_ad_set_id: sourceId,
				source_daily_budget_cents: back
			});
		}
		if (action === "undo_funded_spend") {
			const madeLevel = String(body.made_level || "");
			const madeId = String(body.made_id || "").trim();
			const sourceLevel = String(body.source_level || "");
			const sourceId = String(body.source_id || "").trim();
			const back = Math.round(Number(body.source_daily_budget_cents));
			if (madeLevel !== "campaign" && madeLevel !== "adset" || sourceLevel !== "campaign" && sourceLevel !== "adset") return json({ error: "made_level and source_level have to be campaign or adset." }, 400);
			if (!madeId || !sourceId) return json({ error: "made_id and source_id are required." }, 400);
			if (!Number.isFinite(back) || back < 100) return json({ error: "source_daily_budget_cents has to be at least 100." }, 400);
			const [madeRow, sourceRow] = await Promise.all([graphGet(encodeURIComponent(madeId), { fields: "id,account_id,daily_budget" }, token), graphGet(encodeURIComponent(sourceId), { fields: "id,account_id,daily_budget" }, token)]);
			if (actId(String(madeRow?.account_id || "")) !== account || actId(String(sourceRow?.account_id || "")) !== account) return json({ error: `That does not belong to ${client.name}'s ad account.` }, 400);
			const now = Math.round(Number(sourceRow?.daily_budget) || 0);
			if (back > now + Math.round(Number(madeRow?.daily_budget) || 0)) return json({ error: "Putting that budget back would raise the total. Nothing was changed." }, 400);
			if (isDryRun(body.dry_run)) return json({
				ok: true,
				dry_run: true,
				payload: {
					made_level: madeLevel,
					made_id: madeId,
					source_level: sourceLevel,
					source_id: sourceId,
					source_daily_budget_cents: back
				},
				note: "Checked and nothing was made."
			});
			await graphPost(encodeURIComponent(madeId), { status: "PAUSED" }, token, "pause the new campaign or ad set");
			if (back !== now) await graphPost(encodeURIComponent(sourceId), { daily_budget: back }, token, "put the budget back");
			return json({
				ok: true,
				made_level: madeLevel,
				made_id: madeId,
				status: "PAUSED",
				source_level: sourceLevel,
				source_id: sourceId,
				source_daily_budget_cents: back
			});
		}
		if (action === "update_ad_set_targeting" || action === "restore_ad_set_targeting") {
			const adSetId = String(body.ad_set_id || "").trim();
			if (!adSetId) return json({ error: "ad_set_id is required." }, 400);
			const restoring = action === "restore_ad_set_targeting";
			const stored = body.targeting;
			if (restoring && (!stored || typeof stored !== "object" || Array.isArray(stored) || !Object.keys(stored).length)) return json({ error: "targeting has to be the targeting that was stored before the change." }, 400);
			const change = restoring ? null : judgeUpdate(body);
			if (change?.error) return json({ error: change.error }, 400);
			if (!restoring) {
				const missingAudience = await unknownAudienceError(account, token, wantedAudienceIds(change), client.name);
				if (missingAudience) return json({ error: missingAudience }, 400);
			}
			if (!restoring && change?.replacingGeo) {
				const places = replacementGeo({
					...body,
					replace_geo: true
				});
				if (places.error || places.off) return json({ error: places.error || "geo_locations needs at least one city or ZIP." }, 400);
				change.geo_locations = places.geo_locations;
				change.excluded_geo_locations = places.excluded_geo_locations || null;
			}
			const found = await graphGet(encodeURIComponent(adSetId), { fields: "id,name,account_id,targeting,campaign{special_ad_categories,special_ad_category_country}" }, token);
			if (actId(String(found?.account_id || "")) !== account) return json({ error: `That ad set does not belong to ${client.name}'s ad account.` }, 400);
			if (restoring) {
				if (isDryRun(body.dry_run)) return json({
					ok: true,
					dry_run: true,
					payload: { targeting: stored },
					ad_set_id: adSetId,
					name: String(found?.name || adSetId),
					note: "Checked and nothing was made."
				});
				await graphPost(encodeURIComponent(adSetId), { targeting: stored }, token, "restore ad set targeting");
				return json({
					ok: true,
					ad_set_id: adSetId,
					name: String(found?.name || adSetId)
				});
			}
			const before = found?.targeting && typeof found.targeting === "object" && !Array.isArray(found.targeting) ? found.targeting : {};
			const restricted = !restoring && restrictedSpecial(found?.campaign?.special_ad_categories);
			if (restricted && change?.replacingGeo) {
				const problem = specialGeoProblem(change.geo_locations, change.excluded_geo_locations, "changed");
				if (problem) return json({ error: problem }, 400);
			}
			const updated = applyUpdate(before, change);
			let specialNote = "";
			if (restricted) specialNote = prepareRestrictedTargeting(updated.targeting, {
				auditPlaces: false,
				stopped: "changed"
			}).note || "";
			const next = updated.targeting;
			if (change?.custom_audiences_set || change?.excluded_custom_audiences_set) {
				const clash = audienceOverlap(next.custom_audiences, next.excluded_custom_audiences);
				if (clash) return json({ error: `Audience ${clash} is in both custom_audiences and excluded_custom_audiences. Nothing was changed.` }, 400);
			}
			if (isDryRun(body.dry_run)) return json({
				ok: true,
				dry_run: true,
				payload: { targeting: next },
				ad_set_id: adSetId,
				name: String(found?.name || adSetId),
				before_targeting: before,
				note: "Checked and nothing was made."
			});
			try {
				await graphPost(encodeURIComponent(adSetId), { targeting: next }, token, "update ad set targeting");
			} catch (err) {
				if (err instanceof GraphError) return json({
					error: err.message,
					detail: err.detail,
					before_targeting: before
				}, 502);
				throw err;
			}
			const note = [await targetingWriteNote(adSetId, before, next, token), specialNote].filter(Boolean).join(" ");
			return json({
				ok: true,
				ad_set_id: adSetId,
				name: String(found?.name || adSetId),
				before_targeting: before,
				...withAgeClamp(note, specialNote ? null : updated.age_min_clamped)
			});
		}
		if (action === "create_adset_copy" && String(body.destination || "") === "website") {
			const campaignId = String(body.campaign_id || "").trim();
			const sourceId = String(body.copy_targeting_from_ad_set_id || "").trim();
			const rawName = String(body.name || "").trim();
			const link = httpsLink(body.link);
			const pixel = String(body.promoted_pixel_id || client.meta_pixel_id || "").trim();
			const event = String(body.custom_event_type || "LEAD").toUpperCase();
			if (!campaignId) return json({ error: "campaign_id is required." }, 400);
			if (!sourceId) return json({ error: "copy_targeting_from_ad_set_id is required." }, 400);
			if (!rawName) return json({ error: "name is required." }, 400);
			if (String(body.lead_form_id || body.form_id || "").trim()) return json({ error: "A website ad set does not take a lead form. Leave lead_form_id off." }, 400);
			if (String(body.status || "PAUSED").toUpperCase() !== "PAUSED") return json({ error: "A new ad set is created paused. Turn it on afterwards." }, 400);
			if (!link) return json({ error: "link has to be an https address, the landing page the ads open." }, 400);
			if (!/^\d{5,20}$/.test(pixel)) return json({ error: `An ad set optimising for website conversions has to name the pixel, and ${client.name} has no pixel set in the CRM. Set the pixel on the client first, or pass promoted_pixel_id.` }, 400);
			if (event !== "LEAD" && event !== "PURCHASE") return json({ error: "custom_event_type has to be LEAD or PURCHASE." }, 400);
			const places = replacementGeo(body);
			if (places.error) return json({ error: places.error }, 400);
			const audience = audienceForCreate(body, { locationOn: !places.off });
			if (audience.error) return json({ error: audience.error }, 400);
			const missingWebsiteAudience = await unknownAudienceError(account, token, wantedAudienceIds(audience), client.name);
			if (missingWebsiteAudience) return json({ error: missingWebsiteAudience }, 400);
			if (String(body.fund_from_ad_set_id || "").trim()) return json({ error: "A website ad set is funded with fund_from, not fund_from_ad_set_id." }, 400);
			const source = await graphGet(encodeURIComponent(sourceId), { fields: "id,name,account_id,campaign_id,daily_budget,lifetime_budget,targeting,campaign{id,objective,daily_budget,lifetime_budget,special_ad_categories,special_ad_category_country}" }, token);
			if (actId(String(source?.account_id || "")) !== account) return json({ error: `That ad set does not belong to ${client.name}'s ad account.` }, 400);
			if (!source?.targeting || typeof source.targeting !== "object") return json({ error: "That ad set has no targeting to copy." }, 400);
			const parent = await graphGet(encodeURIComponent(campaignId), { fields: "id,account_id,objective,daily_budget,lifetime_budget,bid_strategy,special_ad_categories,special_ad_category_country" }, token);
			if (actId(String(parent?.account_id || "")) !== account) return json({ error: `That campaign does not belong to ${client.name}'s ad account.` }, 400);
			if (event === "PURCHASE" && String(parent?.objective || "").toUpperCase() !== "OUTCOME_SALES") return json({ error: "custom_event_type PURCHASE is only for a sales campaign. A leads campaign uses LEAD." }, 400);
			const campaignDaily = Number(parent?.daily_budget) || 0;
			const campaignLife = Number(parent?.lifetime_budget) || 0;
			const cbo = campaignDaily > 0 || campaignLife > 0;
			const bids = adSetBidFields(cbo, parent?.bid_strategy);
			if (bids.error) return json({ error: bids.error }, 400);
			const asked = body.daily_budget_cents;
			const askedSet = asked !== void 0 && asked !== null && asked !== "";
			let dailyBudget = null;
			let fund = null;
			let fundRow = null;
			let fundBefore = 0;
			let fundAfter = 0;
			if (cbo) {
				if (askedSet || body.fund_from) return json({ error: "This campaign holds the budget. Leave daily_budget_cents and fund_from off. The campaign’s budget is not changed." }, 400);
			} else {
				const picked = fundTarget(body.fund_from);
				if (picked.error || !picked.level || !picked.id) return json({ error: picked.error || "fund_from is required." }, 400);
				const want = Math.round(Number(asked));
				if (!Number.isFinite(want) || want < 100) return json({ error: "daily_budget_cents has to be at least 100 ($1), and no more than fund_from can give while keeping $5." }, 400);
				fund = {
					level: picked.level,
					id: picked.id
				};
				const fields = fund.level === "campaign" ? "id,name,account_id,daily_budget" : "id,name,account_id,campaign_id,daily_budget";
				fundRow = fund.level === "adset" && fund.id === sourceId ? source : await graphGet(encodeURIComponent(fund.id), { fields }, token);
				if (actId(String(fundRow?.account_id || "")) !== account) return json({ error: `That ${fund.level === "campaign" ? "campaign" : "ad set"} does not belong to ${client.name}'s ad account.` }, 400);
				fundBefore = Math.round(Number(fundRow?.daily_budget) || 0);
				const room = fundBefore - SPEND_FLAT_KEEP_CENTS;
				if (!(fundBefore > 0) || room < 100 || want > room) return json({ error: !(fundBefore > 0) ? "That campaign or ad set has no daily budget to give. Nothing was created." : room < 100 ? "That budget cannot give $1 and still keep $5 a day. Nothing was created." : `That budget is more than this can give. It has $${(fundBefore / 100).toFixed(2)} a day and has to keep $5, so the most is $${(room / 100).toFixed(2)}. Nothing was created.` }, 400);
				dailyBudget = want;
				fundAfter = fundBefore - want;
			}
			const targeting = dropBidFields(JSON.parse(JSON.stringify(source.targeting)));
			if (!places.off && places.geo_locations) {
				targeting.geo_locations = places.geo_locations;
				if (places.excluded_geo_locations) targeting.excluded_geo_locations = places.excluded_geo_locations;
				else delete targeting.excluded_geo_locations;
			}
			const applied = applyCreateAudience(targeting, body, { replacingGeo: !places.off });
			if (applied.error) return json({ error: applied.error }, 400);
			const guarded = guardSpecialCopy(parent, targeting, places);
			if (guarded.error) return json({ error: guarded.error }, 400);
			const name = wcName(rawName).slice(0, 200);
			if (isDryRun(body.dry_run)) return json({
				ok: true,
				dry_run: true,
				payload: {
					name,
					campaign_id: campaignId,
					targeting,
					status: "PAUSED",
					daily_budget: dailyBudget
				},
				targeting,
				note: "Checked and nothing was made."
			});
			if (fund && dailyBudget != null) await graphPost(encodeURIComponent(fund.id), { daily_budget: fundAfter }, token, "lower the budget the new ad set is funded from");
			let made;
			try {
				made = await graphPost(`${account}/adsets`, {
					name,
					campaign_id: campaignId,
					billing_event: "IMPRESSIONS",
					optimization_goal: "OFFSITE_CONVERSIONS",
					...bids.fields,
					destination_type: "WEBSITE",
					promoted_object: {
						pixel_id: pixel,
						custom_event_type: event
					},
					targeting,
					status: "PAUSED",
					...dailyBudget == null ? {} : { daily_budget: dailyBudget }
				}, token, "create ad set");
			} catch (err) {
				if (fund && dailyBudget != null) try {
					await graphPost(encodeURIComponent(fund.id), { daily_budget: fundBefore }, token, "put the budget back");
				} catch (back) {
					return json({
						error: `The new ad set was not created (${err instanceof Error ? err.message : String(err)}), and the source budget could not be put back (${back instanceof Error ? back.message : String(back)}).`,
						budget_still_lowered: true,
						funded_from: {
							level: fund.level === "adset" ? "ad_set" : "campaign",
							id: fund.id,
							name: String(fundRow?.name || fund.id),
							before_cents: fundBefore,
							after_cents: fundAfter
						}
					}, 502);
				}
				throw err;
			}
			const ageClamp = withAgeClamp([await targetingWriteNote(String(made?.id || ""), source.targeting, targeting, token), guarded.note || ""].filter(Boolean).join(" "), guarded.note ? null : applied.age_min_clamped);
			return json({
				ok: true,
				adset_id: String(made?.id || ""),
				name,
				status: "PAUSED",
				campaign_id: campaignId,
				copy_of: sourceId,
				destination: "website",
				link,
				pixel_id: pixel,
				custom_event_type: event,
				optimization_goal: "OFFSITE_CONVERSIONS",
				daily_budget_cents: dailyBudget,
				...fund && dailyBudget != null ? { funded_from: {
					level: fund.level === "adset" ? "ad_set" : "campaign",
					id: fund.id,
					name: String(fundRow?.name || fund.id),
					before_cents: fundBefore,
					after_cents: fundAfter
				} } : {},
				...ageClamp
			});
		}
		if (action === "create_adset_copy") {
			const campaignId = String(body.campaign_id || "").trim();
			const sourceId = String(body.copy_targeting_from_ad_set_id || "").trim();
			const leadSent = String(body.lead_form_id || "").trim();
			const formAlias = String(body.form_id || "").trim();
			if (leadSent && formAlias && leadSent !== formAlias) return json({ error: "lead_form_id and form_id name different forms. Send one." }, 400);
			const formId = leadSent || formAlias;
			const rawName = String(body.name || "").trim();
			if (!campaignId) return json({ error: "campaign_id is required." }, 400);
			if (!sourceId) return json({ error: "copy_targeting_from_ad_set_id is required." }, 400);
			if (!rawName) return json({ error: "name is required." }, 400);
			if (!/^\d{5,30}$/.test(formId)) return json({ error: "lead_form_id has to be the form’s id." }, 400);
			if (String(body.status || "PAUSED").toUpperCase() !== "PAUSED") return json({ error: "A new ad set is created paused. Turn it on afterwards." }, 400);
			const places = replacementGeo(body);
			if (places.error) return json({ error: places.error }, 400);
			const audience = audienceForCreate(body, { locationOn: !places.off });
			if (audience.error) return json({ error: audience.error }, 400);
			const missingLeadAudience = await unknownAudienceError(account, token, wantedAudienceIds(audience), client.name);
			if (missingLeadAudience) return json({ error: missingLeadAudience }, 400);
			const pageId = String(client.meta_page_id || "");
			if (!pageId) return json({ error: `${client.name} has no Facebook Page set in the CRM.` }, 400);
			const source = await graphGet(encodeURIComponent(sourceId), { fields: "id,name,account_id,campaign_id,daily_budget,lifetime_budget,targeting,bid_strategy,bid_amount,bid_constraints,campaign{id,daily_budget,lifetime_budget,bid_strategy,special_ad_categories,special_ad_category_country}" }, token);
			if (actId(String(source?.account_id || "")) !== account) return json({ error: `That ad set does not belong to ${client.name}'s ad account.` }, 400);
			if (!source?.targeting || typeof source.targeting !== "object") return json({ error: "That ad set has no targeting to copy." }, 400);
			let parent = source?.campaign;
			if (String(source?.campaign_id || "") !== campaignId) {
				parent = await graphGet(encodeURIComponent(campaignId), { fields: "id,account_id,daily_budget,lifetime_budget,bid_strategy,special_ad_categories,special_ad_category_country" }, token);
				if (actId(String(parent?.account_id || "")) !== account) return json({ error: `That campaign does not belong to ${client.name}'s ad account.` }, 400);
			}
			const campaignDaily = Number(parent?.daily_budget) || 0;
			const campaignLife = Number(parent?.lifetime_budget) || 0;
			const cbo = campaignDaily > 0 || campaignLife > 0;
			const bids = adSetBidFields(cbo, parent?.bid_strategy);
			if (bids.error) return json({ error: bids.error }, 400);
			const asked = body.daily_budget_cents;
			const askedSet = asked !== void 0 && asked !== null && asked !== "";
			const fundId = String(body.fund_from_ad_set_id || "").trim();
			let dailyBudget = null;
			let fundSet = null;
			let fundBefore = 0;
			if (cbo) {
				if (askedSet || fundId || body.new_budget === true) return json({ error: "This campaign holds the budget. Leave daily_budget_cents, fund_from_ad_set_id and new_budget off. The campaign’s budget is not changed." }, 400);
			} else if (body.new_budget === true) {
				if (fundId) return json({ error: "new_budget does not take fund_from_ad_set_id. Leave it off. Nothing was created." }, 400);
				const want = Math.round(Number(asked));
				if (!Number.isFinite(want) || want < 100 || want > 5e3) return json({ error: "daily_budget_cents for a new budget has to be from 100 ($1) to 5000 ($50). Nothing was created." }, 400);
				dailyBudget = want;
			} else {
				const want = Math.round(Number(asked));
				if (!fundId) return json({ error: "fund_from_ad_set_id is required. The new ad set’s budget is taken from an ad set in this campaign, which keeps at least $1." }, 400);
				if (!Number.isFinite(want) || want < 100) return json({ error: "daily_budget_cents has to be at least 100 ($1), and no more than the source ad set can give while keeping $1." }, 400);
				fundSet = fundId === sourceId ? source : await graphGet(encodeURIComponent(fundId), { fields: "id,name,account_id,campaign_id,daily_budget" }, token);
				if (actId(String(fundSet?.account_id || "")) !== account) return json({ error: `That ad set does not belong to ${client.name}'s ad account.` }, 400);
				if (String(fundSet?.campaign_id || "") !== campaignId) return json({ error: "fund_from_ad_set_id has to be an ad set in campaign_id." }, 400);
				fundBefore = Math.round(Number(fundSet?.daily_budget) || 0);
				const room = fundBefore - 100;
				if (room < 100 || want > room) return json({ error: room < 100 ? "That ad set cannot give $1 and still keep $1 a day. Nothing was created." : `That budget is more than this ad set can give. It has $${(fundBefore / 100).toFixed(2)} a day and has to keep $1, so the most is $${(room / 100).toFixed(2)}. Nothing was created.` }, 400);
				dailyBudget = want;
			}
			const page = await graphGet(encodeURIComponent(pageId), { fields: "id,access_token" }, token);
			const pageToken = String(page?.access_token || "");
			if (!pageToken) return json({ error: `${client.name}'s Page could not be read, so the form was not checked. Nothing was created.` }, 502);
			const form = await graphGet(encodeURIComponent(formId), { fields: "id,status,page" }, pageToken);
			if (form?.page?.id && String(form.page.id) !== pageId) return json({ error: `That lead form is not on ${client.name}'s Facebook Page.` }, 400);
			if (String(form?.status || "").toUpperCase() === "ARCHIVED") return json({ error: "That lead form is archived." }, 400);
			const targeting = dropBidFields(JSON.parse(JSON.stringify(source.targeting)));
			if (!places.off && places.geo_locations) {
				targeting.geo_locations = places.geo_locations;
				if (places.excluded_geo_locations) targeting.excluded_geo_locations = places.excluded_geo_locations;
				else delete targeting.excluded_geo_locations;
			}
			const applied = applyCreateAudience(targeting, body, { replacingGeo: !places.off });
			if (applied.error) return json({ error: applied.error }, 400);
			const guarded = guardSpecialCopy(parent, targeting, places);
			if (guarded.error) return json({ error: guarded.error }, 400);
			const name = wcName(rawName).slice(0, 200);
			const fundAfter = dailyBudget == null ? null : fundBefore - dailyBudget;
			if (isDryRun(body.dry_run)) return json({
				ok: true,
				dry_run: true,
				payload: {
					name,
					campaign_id: campaignId,
					targeting,
					status: "PAUSED",
					daily_budget: dailyBudget
				},
				targeting,
				note: "Checked and nothing was made."
			});
			if (fundSet && fundAfter != null) await graphPost(encodeURIComponent(fundId), { daily_budget: fundAfter }, token, "lower the ad set the budget comes from");
			let made;
			try {
				made = await graphPost(`${account}/adsets`, {
					name,
					campaign_id: campaignId,
					billing_event: "IMPRESSIONS",
					optimization_goal: "LEAD_GENERATION",
					...bids.fields,
					destination_type: "ON_AD",
					promoted_object: { page_id: pageId },
					targeting,
					status: "PAUSED",
					...dailyBudget == null ? {} : { daily_budget: dailyBudget }
				}, token, "create ad set");
			} catch (err) {
				if (fundSet && fundAfter != null) try {
					await graphPost(encodeURIComponent(fundId), { daily_budget: fundBefore }, token, "put the ad set’s budget back");
				} catch (back) {
					return json({
						error: `The new ad set was not created (${err instanceof Error ? err.message : String(err)}), and the source budget could not be put back (${back instanceof Error ? back.message : String(back)}).`,
						budget_still_lowered: true,
						funded_from: {
							id: fundId,
							name: String(fundSet.name || fundId),
							before_cents: fundBefore,
							after_cents: fundAfter
						}
					}, 502);
				}
				throw err;
			}
			const ageClamp = withAgeClamp([await targetingWriteNote(String(made?.id || ""), source.targeting, targeting, token), guarded.note || ""].filter(Boolean).join(" "), guarded.note ? null : applied.age_min_clamped);
			return json({
				ok: true,
				adset_id: String(made?.id || ""),
				name,
				status: "PAUSED",
				campaign_id: campaignId,
				copy_of: sourceId,
				lead_form_id: formId,
				daily_budget_cents: dailyBudget,
				...body.new_budget === true && dailyBudget != null ? { new_budget: true } : {},
				...fundSet && fundAfter != null ? { funded_from: {
					id: fundId,
					name: String(fundSet.name || fundId),
					before_cents: fundBefore,
					after_cents: fundAfter
				} } : {},
				...ageClamp
			});
		}
		if (action === "set_bid_strategy") {
			const level = String(body.level || "");
			if (level !== "campaign" && level !== "adset") return json({ error: "level has to be campaign or adset." }, 400);
			const objectId = String(body.object_id || "").trim();
			if (!objectId) return json({ error: "object_id is required." }, 400);
			const strategy = String(body.bid_strategy || "").trim();
			if (!(strategy === "LOWEST_COST_WITHOUT_CAP" || CAP_BID_STRATEGIES.has(strategy))) return json({ error: "bid_strategy has to be LOWEST_COST_WITHOUT_CAP. That clears a cap. Nothing was changed." }, 400);
			const row = await graphGet(encodeURIComponent(objectId), { fields: level === "campaign" ? "id,name,account_id,bid_strategy,daily_budget,lifetime_budget" : "id,name,account_id,bid_strategy,bid_amount,bid_constraints,campaign{id,daily_budget,lifetime_budget}" }, token);
			if (actId(String(row?.account_id || "")) !== account) return json({ error: `That ${level === "campaign" ? "campaign" : "ad set"} does not belong to ${client.name}'s ad account.` }, 400);
			if (level === "adset") {
				if (Number(row?.campaign?.daily_budget) > 0 || Number(row?.campaign?.lifetime_budget) > 0) return json({ error: "This campaign holds the budget, so the bid strategy is set on the campaign. Nothing was changed." }, 400);
			}
			const patch = { bid_strategy: strategy };
			if (strategy === "LOWEST_COST_WITH_MIN_ROAS") {
				if (!body.bid_constraints || typeof body.bid_constraints !== "object" || Array.isArray(body.bid_constraints)) return json({ error: "LOWEST_COST_WITH_MIN_ROAS needs the bid_constraints that were on it. Nothing was changed." }, 400);
				patch.bid_constraints = body.bid_constraints;
			} else if (strategy !== "LOWEST_COST_WITHOUT_CAP") {
				const amount = Math.round(Number(body.bid_amount_cents));
				if (!Number.isFinite(amount) || amount < 1) return json({ error: `${strategy} needs bid_amount_cents, the amount that was on it. Nothing was changed.` }, 400);
				patch.bid_amount = amount;
			}
			if (isDryRun(body.dry_run)) return json({
				ok: true,
				dry_run: true,
				payload: {
					level,
					object_id: objectId,
					...patch
				},
				note: "Checked and nothing was made."
			});
			await graphPost(encodeURIComponent(objectId), patch, token, "set bid strategy");
			const beforeAmount = row?.bid_amount == null || row?.bid_amount === "" ? null : Math.round(Number(row.bid_amount));
			return json({
				ok: true,
				level,
				object_id: objectId,
				name: String(row?.name || objectId),
				bid_strategy: strategy,
				before: {
					bid_strategy: row?.bid_strategy ? String(row.bid_strategy) : null,
					bid_amount_cents: Number.isFinite(Number(beforeAmount)) ? beforeAmount : null,
					bid_constraints: row?.bid_constraints && typeof row.bid_constraints === "object" ? row.bid_constraints : null
				}
			});
		}
		if (action === "return_funding") {
			const madeLevel = String(body.made_level || "");
			const madeId = String(body.made_id || "").trim();
			const sourceLevel = String(body.source_level || "");
			const sourceId = String(body.source_id || "").trim();
			const restore = Math.round(Number(body.restore_cents));
			const original = Math.round(Number(body.original_daily_budget_cents));
			if (madeLevel !== "campaign" && madeLevel !== "adset" || sourceLevel !== "campaign" && sourceLevel !== "adset") return json({ error: "made_level and source_level have to be campaign or adset." }, 400);
			if (!madeId || !sourceId) return json({ error: "made_id and source_id are required." }, 400);
			if (!Number.isFinite(restore) || restore < 100) return json({ error: "restore_cents has to be at least 100, the amount that was taken." }, 400);
			if (!Number.isFinite(original) || original < restore) return json({ error: "original_daily_budget_cents has to be at least the amount being put back." }, 400);
			const made = await graphGet(encodeURIComponent(madeId), { fields: "id,name,account_id,status" }, token);
			if (actId(String(made?.account_id || "")) !== account) return json({ error: `That does not belong to ${client.name}'s ad account.` }, 400);
			if (String(made?.status || "").toUpperCase() !== "PAUSED") return json({ error: "It is not paused, so the budget was not put back and nothing was deleted." }, 400);
			const adsBody = await graphGet(`${encodeURIComponent(madeId)}/ads`, {
				fields: "id,status",
				limit: "50"
			}, token);
			if (!Array.isArray(adsBody?.data)) return json({ error: "Its ads could not be read, so nothing was changed." }, 502);
			if (adsBody.data.length) return json({ error: "It has ads, so it was not deleted and the budget was not put back." }, 400);
			if (madeLevel === "campaign") {
				const setsBody = await graphGet(`${encodeURIComponent(madeId)}/adsets`, {
					fields: "id,status,effective_status",
					limit: "100"
				}, token);
				if (!Array.isArray(setsBody?.data)) return json({ error: "Its ad sets could not be read, so nothing was changed." }, 502);
				if (setsBody.data.find((row) => {
					const status = String(row?.status || "").toUpperCase();
					const effective = String(row?.effective_status || "").toUpperCase();
					return status === "ACTIVE" || effective === "ACTIVE";
				})) return json({ error: "It has an ad set that is on, so it was not deleted and the budget was not put back." }, 400);
			}
			const source = await graphGet(encodeURIComponent(sourceId), { fields: "id,name,account_id,daily_budget" }, token);
			if (actId(String(source?.account_id || "")) !== account) return json({ error: `That funding source does not belong to ${client.name}'s ad account.` }, 400);
			const now = Math.round(Number(source?.daily_budget) || 0);
			const target = now < original ? Math.min(now + restore, original) : now;
			if (isDryRun(body.dry_run)) return json({
				ok: true,
				dry_run: true,
				payload: {
					made_id: madeId,
					source_id: sourceId,
					restore_cents: restore,
					original_daily_budget_cents: original
				},
				note: "Checked and nothing was made."
			});
			if (target !== now) await graphPost(encodeURIComponent(sourceId), { daily_budget: target }, token, "put the funding budget back");
			try {
				await graphPost(encodeURIComponent(madeId), { status: "DELETED" }, token, "delete the empty paused campaign or ad set");
			} catch (err) {
				return json({
					error: `The budget was put back, and the empty campaign or ad set could not be deleted (${err instanceof Error ? err.message : String(err)}).`,
					budget_restored: target !== now,
					source_level: sourceLevel,
					source_id: sourceId,
					source_name: String(source?.name || sourceId),
					source_before_cents: now,
					source_after_cents: target
				}, 502);
			}
			return json({
				ok: true,
				made_level: madeLevel,
				made_id: madeId,
				name: String(made?.name || madeId),
				status: "DELETED",
				source_level: sourceLevel,
				source_id: sourceId,
				source_name: String(source?.name || sourceId),
				source_before_cents: now,
				source_after_cents: target,
				budget_changed: target !== now
			});
		}
		if (action === "set_ad_creative") {
			const adId = safeAdId(body.ad_id);
			const creativeId = safeAdId(body.creative_id);
			if (!adId || !creativeId) return json({ error: "ad_id and creative_id are required, and each has to be an id from this ad account." }, 400);
			const ad = await readOwnedAd(adId, "id,name,account_id,status,creative{id,account_id}", token, account, client.name);
			if (ad.error) return json({ error: ad.error }, ad.status || 400);
			const creative = await readOwnedCreative(creativeId, token, account, client.name);
			if (creative.error) return json({ error: creative.error }, creative.status || 400);
			if (isDryRun(body.dry_run)) return json({
				ok: true,
				dry_run: true,
				payload: {
					ad_id: adId,
					creative_id: creativeId
				},
				note: "Checked and nothing was made."
			});
			await graphPost(encodeURIComponent(adId), { creative: { creative_id: creativeId } }, token, "point the ad at the previous creative");
			return json({
				ok: true,
				ad_id: adId,
				name: String(ad.ad?.name || adId),
				creative_id: creativeId,
				previous_creative_id: ad.ad?.creative?.id ? String(ad.ad.creative.id) : null,
				status: String(ad.ad?.status || "")
			});
		}
		if (action === "update_ad_description") {
			const description = String(body.description ?? "").trim();
			if (!description) return json({ error: "description is needed." }, 400);
			if (description.length > 255) return json({ error: "description has to be 255 characters or fewer." }, 400);
			const ids = descriptionAdIds(body);
			if (ids.error || !ids.ids) return json({ error: ids.error || "ad_id is needed: an ad in this client’s ad account." }, 400);
			const dry = isDryRun(body.dry_run);
			const fields = `id,name,account_id,status,effective_status,creative{${CREATIVE_REPLAY_FIELDS}}`;
			const loaded = [];
			for (const adId of ids.ids) {
				const read = await readOwnedAd(adId, fields, token, account, client.name);
				if (read.error || !read.ad) return json({ error: read.error || `That ad does not belong to ${client.name}'s ad account.` }, read.status || 400);
				loaded.push({
					id: adId,
					ad: read.ad
				});
			}
			const planned = loaded.map(({ id, ad }) => {
				const creative = ad.creative && typeof ad.creative === "object" ? ad.creative : null;
				if (!creative?.id) return {
					ok: false,
					refused: true,
					ad_id: id,
					name: String(ad.name || id),
					error: "This ad has no creative to copy. Nothing was changed."
				};
				const plan = planAdDescription(creative, description);
				if (plan.error) return {
					ok: false,
					refused: true,
					ad_id: id,
					name: String(ad.name || id),
					creative_id: String(creative.id),
					error: plan.error
				};
				return {
					ok: true,
					ad_id: id,
					name: String(ad.name || id),
					status: String(ad.status || ""),
					effective_status: String(ad.effective_status || ""),
					unchanged: plan.unchanged === true,
					creative_id: String(creative.id),
					descriptions_before: plan.descriptions_before,
					descriptions_after: plan.descriptions_after,
					kept: plan.kept,
					creative: plan.creative
				};
			});
			if (dry) return json({
				ok: true,
				dry_run: true,
				description,
				ads: planned.map(({ creative: _creative, ...row }) => row)
			});
			const ads = [];
			for (const row of planned) {
				if (!row.ok || row.unchanged || !row.creative) {
					const { creative: _creative, ...rest } = row;
					ads.push(rest);
					continue;
				}
				try {
					const made = await graphPost(`${account}/adcreatives`, row.creative, token, "create ad creative");
					const newId = String(made?.id || "");
					if (!newId) throw new GraphError("create ad creative: Meta did not return a creative id.", { step: "create ad creative" });
					try {
						await graphPost(encodeURIComponent(row.ad_id), { creative: { creative_id: newId } }, token, "point the ad at the new creative");
					} catch (err) {
						const why = err instanceof Error ? err.message : String(err);
						ads.push({
							ok: false,
							ad_id: row.ad_id,
							name: row.name,
							status: row.status,
							creative_id: row.creative_id,
							unused_creative_id: newId,
							descriptions_before: row.descriptions_before,
							descriptions_after: row.descriptions_after,
							kept: row.kept,
							error: `The new creative was created, and the ad was not pointed at it (${why}). The ad still uses ${row.creative_id}.`
						});
						continue;
					}
					const { creative: _creative, ...rest } = row;
					ads.push({
						...rest,
						new_creative_id: newId
					});
				} catch (err) {
					const why = err instanceof Error ? err.message : String(err);
					ads.push({
						ok: false,
						ad_id: row.ad_id,
						name: row.name,
						status: row.status,
						creative_id: row.creative_id,
						descriptions_before: row.descriptions_before,
						descriptions_after: row.descriptions_after,
						kept: row.kept,
						error: why
					});
				}
			}
			return json({
				ok: true,
				dry_run: false,
				description,
				ads
			});
		}
		if (action === "swap_ad_lead_form") {
			const formId = leadFormIdOf(body.lead_form_id);
			if (!formId) return json({ error: "lead_form_id has to be the form’s id from lead_forms." }, 400);
			const ids = descriptionAdIds(body);
			if (ids.error || !ids.ids) return json({ error: ids.error || "ad_id is needed: an ad in this client’s ad account." }, 400);
			const dry = isDryRun(body.dry_run);
			const fields = `id,name,account_id,status,effective_status,creative{${CREATIVE_REPLAY_FIELDS}}`;
			const loaded = [];
			for (const adId of ids.ids) {
				const read = await readOwnedAd(adId, fields, token, account, client.name);
				if (read.error || !read.ad) return json({ error: read.error || `That ad does not belong to ${client.name}'s ad account.` }, read.status || 400);
				loaded.push({
					id: adId,
					ad: read.ad
				});
			}
			const formRead = await readLeadForm(formId, token);
			const planned = loaded.map(({ id, ad }) => {
				const creative = ad.creative && typeof ad.creative === "object" ? ad.creative : null;
				if (!creative?.id) return {
					ok: false,
					refused: true,
					ad_id: id,
					name: String(ad.name || id),
					error: "This ad has no creative to copy. Nothing was changed."
				};
				const plan = planAdLeadForm(creative, formId);
				if (plan.error) return {
					ok: false,
					refused: true,
					ad_id: id,
					name: String(ad.name || id),
					creative_id: String(creative.id),
					error: plan.error
				};
				const pageId = plan.page_id || pageIdOf(creative);
				const formError = formRead.error || judgeLeadForm(formRead.form, pageId || "");
				if (formError) return {
					ok: false,
					refused: true,
					ad_id: id,
					name: String(ad.name || id),
					creative_id: String(creative.id),
					error: formError
				};
				return {
					ok: true,
					ad_id: id,
					name: String(ad.name || id),
					status: String(ad.status || ""),
					effective_status: String(ad.effective_status || ""),
					unchanged: plan.unchanged === true,
					creative_id: String(creative.id),
					lead_form_id_before: plan.lead_form_id_before,
					lead_form_id_after: plan.lead_form_id_after,
					kept: plan.kept,
					creative: plan.creative
				};
			});
			if (dry) return json({
				ok: planned.every((row) => row.ok),
				dry_run: true,
				lead_form_id: formId,
				ads: planned.map(({ creative: _creative, ...row }) => row)
			});
			const ads = [];
			for (const row of planned) {
				if (!row.ok || row.unchanged || !row.creative) {
					const { creative: _creative, ...rest } = row;
					ads.push(rest);
					continue;
				}
				try {
					const made = await graphPost(`${account}/adcreatives`, row.creative, token, "create ad creative");
					const newId = String(made?.id || "");
					if (!newId) throw new GraphError("create ad creative: Meta did not return a creative id.", { step: "create ad creative" });
					try {
						await graphPost(encodeURIComponent(row.ad_id), { creative: { creative_id: newId } }, token, "point the ad at the new creative");
					} catch (err) {
						const why = err instanceof Error ? err.message : String(err);
						ads.push({
							ok: false,
							ad_id: row.ad_id,
							name: row.name,
							status: row.status,
							creative_id: row.creative_id,
							unused_creative_id: newId,
							lead_form_id_before: row.lead_form_id_before,
							lead_form_id_after: row.lead_form_id_after,
							kept: row.kept,
							error: `The new creative was created, and the ad was not pointed at it (${why}). The ad still uses ${row.creative_id}.`
						});
						continue;
					}
					const { creative: _creative, ...rest } = row;
					ads.push({
						...rest,
						new_creative_id: newId
					});
				} catch (err) {
					const why = err instanceof Error ? err.message : String(err);
					ads.push({
						ok: false,
						ad_id: row.ad_id,
						name: row.name,
						status: row.status,
						creative_id: row.creative_id,
						lead_form_id_before: row.lead_form_id_before,
						lead_form_id_after: row.lead_form_id_after,
						kept: row.kept,
						error: why
					});
				}
			}
			return json({
				ok: ads.every((row) => row.ok),
				dry_run: false,
				lead_form_id: formId,
				ads
			});
		}
		if (action === "update_ad_copy") {
			const lists = readCopyAsk(body);
			if (lists.error) return json({ error: lists.error }, 400);
			const ids = descriptionAdIds(body);
			if (ids.error || !ids.ids) return json({ error: ids.error || "ad_id is needed: an ad in this client’s ad account." }, 400);
			const dry = isDryRun(body.dry_run);
			const fields = `id,name,account_id,status,effective_status,creative{${CREATIVE_REPLAY_FIELDS}}`;
			const loaded = [];
			for (const adId of ids.ids) {
				const read = await readOwnedAd(adId, fields, token, account, client.name);
				if (read.error || !read.ad) return json({ error: read.error || `That ad does not belong to ${client.name}'s ad account.` }, read.status || 400);
				loaded.push({
					id: adId,
					ad: read.ad
				});
			}
			const planned = loaded.map(({ id, ad }) => {
				const creative = ad.creative && typeof ad.creative === "object" ? ad.creative : null;
				if (!creative?.id) return {
					ok: false,
					refused: true,
					ad_id: id,
					name: String(ad.name || id),
					error: "This ad has no creative to copy. Nothing was changed."
				};
				const plan = planAdCopy(creative, lists);
				if (plan.error) return {
					ok: false,
					refused: true,
					ad_id: id,
					name: String(ad.name || id),
					creative_id: String(creative.id),
					error: plan.error
				};
				return {
					ok: true,
					ad_id: id,
					name: String(ad.name || id),
					status: String(ad.status || ""),
					effective_status: String(ad.effective_status || ""),
					unchanged: plan.unchanged === true,
					creative_id: String(creative.id),
					primary_texts_before: plan.primary_texts_before,
					headlines_before: plan.headlines_before,
					descriptions_before: plan.descriptions_before,
					primary_texts_after: plan.primary_texts_after,
					headlines_after: plan.headlines_after,
					descriptions_after: plan.descriptions_after,
					kept: plan.kept,
					creative: plan.creative
				};
			});
			if (dry) return json({
				ok: planned.every((row) => row.ok),
				dry_run: true,
				ads: planned.map(({ creative: _creative, ...row }) => row)
			});
			const ads = [];
			for (const row of planned) {
				if (!row.ok || row.unchanged || !row.creative) {
					const { creative: _creative, ...rest } = row;
					ads.push(rest);
					continue;
				}
				try {
					const made = await graphPost(`${account}/adcreatives`, row.creative, token, "create ad creative");
					const newId = String(made?.id || "");
					if (!newId) throw new GraphError("create ad creative: Meta did not return a creative id.", { step: "create ad creative" });
					try {
						await graphPost(encodeURIComponent(row.ad_id), { creative: { creative_id: newId } }, token, "point the ad at the new creative");
					} catch (err) {
						const why = err instanceof Error ? err.message : String(err);
						ads.push({
							ok: false,
							ad_id: row.ad_id,
							name: row.name,
							status: row.status,
							creative_id: row.creative_id,
							unused_creative_id: newId,
							primary_texts_before: row.primary_texts_before,
							headlines_before: row.headlines_before,
							descriptions_before: row.descriptions_before,
							primary_texts_after: row.primary_texts_after,
							headlines_after: row.headlines_after,
							descriptions_after: row.descriptions_after,
							kept: row.kept,
							error: `The new creative was created, and the ad was not pointed at it (${why}). The ad still uses ${row.creative_id}.`
						});
						continue;
					}
					const { creative: _creative, ...rest } = row;
					ads.push({
						...rest,
						new_creative_id: newId
					});
				} catch (err) {
					const why = err instanceof Error ? err.message : String(err);
					ads.push({
						ok: false,
						ad_id: row.ad_id,
						name: row.name,
						status: row.status,
						creative_id: row.creative_id,
						primary_texts_before: row.primary_texts_before,
						headlines_before: row.headlines_before,
						descriptions_before: row.descriptions_before,
						primary_texts_after: row.primary_texts_after,
						headlines_after: row.headlines_after,
						descriptions_after: row.descriptions_after,
						kept: row.kept,
						error: why
					});
				}
			}
			return json({
				ok: ads.every((row) => row.ok),
				dry_run: false,
				ads
			});
		}
		if (action === "update_ad_cta") {
			const ctaType = String(body.cta_type || "").trim();
			if (!ctaType) return json({ error: "cta_type is needed." }, 400);
			const ids = descriptionAdIds(body);
			if (ids.error || !ids.ids) return json({ error: ids.error || "ad_id is needed: an ad in this client’s ad account." }, 400);
			const dry = isDryRun(body.dry_run);
			const fields = `id,name,account_id,status,effective_status,creative{${CREATIVE_REPLAY_FIELDS}}`;
			const loaded = [];
			for (const adId of ids.ids) {
				const read = await readOwnedAd(adId, fields, token, account, client.name);
				if (read.error || !read.ad) return json({ error: read.error || `That ad does not belong to ${client.name}'s ad account.` }, read.status || 400);
				loaded.push({
					id: adId,
					ad: read.ad
				});
			}
			const planned = loaded.map(({ id, ad }) => {
				const creative = ad.creative && typeof ad.creative === "object" ? ad.creative : null;
				if (!creative?.id) return {
					ok: false,
					refused: true,
					ad_id: id,
					name: String(ad.name || id),
					error: "This ad has no creative to copy. Nothing was changed."
				};
				const plan = planAdCta(creative, ctaType);
				if (plan.error) return {
					ok: false,
					refused: true,
					ad_id: id,
					name: String(ad.name || id),
					creative_id: String(creative.id),
					error: plan.error
				};
				return {
					ok: true,
					ad_id: id,
					name: String(ad.name || id),
					status: String(ad.status || ""),
					effective_status: String(ad.effective_status || ""),
					unchanged: plan.unchanged === true,
					creative_id: String(creative.id),
					cta_type_before: plan.cta_type_before,
					cta_type_after: plan.cta_type_after,
					destination: plan.destination,
					kept: plan.kept,
					creative: plan.creative
				};
			});
			if (dry) return json({
				ok: planned.every((row) => row.ok),
				dry_run: true,
				cta_type: ctaType.toUpperCase(),
				ads: planned.map(({ creative: _creative, ...row }) => row)
			});
			const ads = [];
			for (const row of planned) {
				if (!row.ok || row.unchanged || !row.creative) {
					const { creative: _creative, ...rest } = row;
					ads.push(rest);
					continue;
				}
				try {
					const made = await graphPost(`${account}/adcreatives`, row.creative, token, "create ad creative");
					const newId = String(made?.id || "");
					if (!newId) throw new GraphError("create ad creative: Meta did not return a creative id.", { step: "create ad creative" });
					try {
						await graphPost(encodeURIComponent(row.ad_id), { creative: { creative_id: newId } }, token, "point the ad at the new creative");
					} catch (err) {
						const why = err instanceof Error ? err.message : String(err);
						ads.push({
							ok: false,
							ad_id: row.ad_id,
							name: row.name,
							status: row.status,
							creative_id: row.creative_id,
							unused_creative_id: newId,
							cta_type_before: row.cta_type_before,
							cta_type_after: row.cta_type_after,
							kept: row.kept,
							error: `The new creative was created, and the ad was not pointed at it (${why}). The ad still uses ${row.creative_id}.`
						});
						continue;
					}
					const { creative: _creative, ...rest } = row;
					ads.push({
						...rest,
						new_creative_id: newId
					});
				} catch (err) {
					const why = err instanceof Error ? err.message : String(err);
					ads.push({
						ok: false,
						ad_id: row.ad_id,
						name: row.name,
						status: row.status,
						creative_id: row.creative_id,
						cta_type_before: row.cta_type_before,
						cta_type_after: row.cta_type_after,
						kept: row.kept,
						error: why
					});
				}
			}
			return json({
				ok: ads.every((row) => row.ok),
				dry_run: false,
				cta_type: ctaType.toUpperCase(),
				ads
			});
		}
		if (action === "copy_published_ad") {
			const adId = safeAdId(body.ad_id);
			if (!adId) return json({ error: "ad_id is needed: an ad in this client’s ad account." }, 400);
			const status = String(body.status || "PAUSED").toUpperCase();
			if (status !== "ACTIVE" && status !== "PAUSED") return json({ error: "status has to be ACTIVE or PAUSED." }, 400);
			const formAsked = body.lead_form_id == null || String(body.lead_form_id).trim() === "" ? "" : leadFormIdOf(body.lead_form_id);
			if (body.lead_form_id != null && String(body.lead_form_id).trim() !== "" && !formAsked) return json({ error: "lead_form_id has to be the form’s id from lead_forms." }, 400);
			const linkAsked = String(body.link || "").trim();
			if (linkAsked && !/^https:\/\//i.test(linkAsked)) return json({ error: "link has to be an https address, like https://example.com/your-page." }, 400);
			if (formAsked && linkAsked) return json({ error: "Pass lead_form_id or link, not both. Nothing was changed." }, 400);
			const ctaAsked = String(body.cta_type || "").trim();
			const pixelAsked = String(body.pixel_id ?? "").trim();
			if (pixelAsked && !/^\d{5,20}$/.test(pixelAsked)) return json({ error: "pixel_id has to be the pixel’s id, digits only." }, 400);
			const pauseOriginal = body.pause_original === true;
			const dry = isDryRun(body.dry_run);
			const read = await readOwnedAd(adId, `id,name,account_id,status,effective_status,adset_id,creative{${CREATIVE_REPLAY_FIELDS}}`, token, account, client.name);
			if (read.error || !read.ad) return json({ error: read.error || `That ad does not belong to ${client.name}'s ad account.` }, read.status || 400);
			const ad = read.ad;
			const creative = ad.creative && typeof ad.creative === "object" ? ad.creative : null;
			if (!creative?.id) return json({ error: "This ad has no creative to copy. Nothing was changed." }, 400);
			const sourceAdsetId = String(ad.adset_id || "").trim();
			if (!sourceAdsetId) return json({ error: "This ad has no ad set. Nothing was changed." }, 400);
			const targetAsked = String(body.target_ad_set_id || body.adset_id || "").trim();
			const adsetId = targetAsked || sourceAdsetId;
			const plannedCta = (ctaAsked || leadFormFromCreative(creative).cta_type || "").toUpperCase();
			let callTel = "";
			let phoneMasked = "";
			if (plannedCta === "CALL_NOW" && !formAsked) {
				let stored = "";
				if (!String(body.phone || "").trim()) stored = await readStoredCallPhone(supabaseUrl, serviceKey, String(client.id));
				const resolvedPhone = resolveCallPhone(body.phone, stored);
				if (resolvedPhone.error) return json({
					error: resolvedPhone.error,
					ad_id: adId
				}, 400);
				callTel = resolvedPhone.tel || "";
				phoneMasked = maskCallPhone(resolvedPhone.e164 || "");
			}
			const plan = planCopiedCreative(creative, formAsked || void 0, {
				link: linkAsked || void 0,
				cta_type: ctaAsked || void 0,
				call_tel: callTel || void 0
			});
			if (plan.error) return json({
				error: plan.error,
				ad_id: adId
			}, 400);
			if (String(plan.summary?.cta_type || leadFormFromCreative(plan.creative || creative).cta_type || "").toUpperCase() === "CALL_NOW" && plan.destination !== "instant_form" && !callTel) {
				let stored = "";
				if (!String(body.phone || "").trim()) stored = await readStoredCallPhone(supabaseUrl, serviceKey, String(client.id));
				const resolvedPhone = resolveCallPhone(body.phone, stored);
				if (resolvedPhone.error) return json({
					error: resolvedPhone.error,
					ad_id: adId
				}, 400);
				callTel = resolvedPhone.tel || "";
				phoneMasked = maskCallPhone(resolvedPhone.e164 || "");
				const again = planCopiedCreative(creative, formAsked || void 0, {
					link: linkAsked || void 0,
					cta_type: ctaAsked || void 0,
					call_tel: callTel
				});
				if (again.error) return json({
					error: again.error,
					ad_id: adId
				}, 400);
				Object.assign(plan, again);
			}
			if (formAsked) {
				const formRead = await readLeadForm(formAsked, token);
				const formError = formRead.error || judgeLeadForm(formRead.form, plan.page_id || pageIdOf(creative) || "");
				if (formError) return json({
					error: formError,
					ad_id: adId
				}, 400);
			}
			const destination = plan.destination || leadFormFromCreative(plan.creative || creative).destination;
			const switching = Boolean(formAsked && destination === "instant_form" && leadFormFromCreative(creative).destination !== "instant_form" || linkAsked && destination === "website" && leadFormFromCreative(creative).destination === "instant_form");
			let targetSet = null;
			if (targetAsked || switching || pixelAsked) {
				try {
					targetSet = await graphGet(encodeURIComponent(adsetId), { fields: "id,name,account_id,status,effective_status,optimization_goal,destination_type,promoted_object,campaign_id" }, token);
				} catch (err) {
					const statusCode = err instanceof GraphError ? Number(err.detail?.status) : 0;
					if (statusCode === 400 || statusCode === 404) return json({ error: `That ad set does not belong to ${client.name}'s ad account. Nothing was created.` }, 400);
					throw err;
				}
				if (actId(String(targetSet?.account_id || "")) !== account) return json({ error: `That ad set does not belong to ${client.name}'s ad account. Nothing was created.` }, 400);
				const judged = judgeAdSetForDestination(targetSet, destination === "instant_form" ? "instant_form" : destination === "website" ? "website" : destination, client.name);
				if (judged.error) return json({
					error: judged.error,
					ad_id: adId
				}, 400);
			}
			if (pixelAsked) {
				const pixelAct = pixelAccount(client.meta_ad_account_id) || account;
				try {
					if (!pixelOnList((await readAdPixels(pixelAct, token)).pixels, pixelAsked)) return json({ error: `Unknown pixel ${pixelAsked}. It is not on ${client.name}'s ad account. Nothing was created.` }, 400);
				} catch {
					return json({ error: `Unknown pixel ${pixelAsked}. It is not on ${client.name}'s ad account. Nothing was created.` }, 400);
				}
			}
			const name = wcName(String(body.name || `${ad.name || adId} (copy)`)).slice(0, 255);
			const summary = plan.summary || creativeSummary(plan.creative || creative);
			const planned = {
				ok: true,
				ad_id: adId,
				name: String(ad.name || adId),
				status: String(ad.status || ""),
				adset_id: adsetId,
				source_adset_id: sourceAdsetId,
				creative_id: String(creative.id),
				lead_form_id_before: plan.lead_form_id_before || null,
				lead_form_id_after: plan.lead_form_id_after || null,
				kept: plan.kept,
				destination,
				creative_summary: summary,
				target_ad_set: targetAdSetSummary(targetSet) || { id: adsetId },
				pixel_id: pixelAsked || targetAdSetSummary(targetSet)?.pixel_id || null,
				new_name: name,
				new_status: status,
				pause_original: pauseOriginal,
				...phoneMasked ? { phone: phoneMasked } : {},
				...callTel ? { call_to_action: callNowCta(callTel) } : {}
			};
			if (dry) return json({
				ok: true,
				dry_run: true,
				...planned,
				creative: void 0
			});
			try {
				const made = await graphPost(`${account}/adcreatives`, plan.creative, token, "create ad creative");
				const newCreativeId = String(made?.id || "");
				if (!newCreativeId) throw new GraphError("create ad creative: Meta did not return a creative id.", { step: "create ad creative" });
				let newAdId = "";
				try {
					const created = await graphPost(`${account}/ads`, {
						name,
						adset_id: adsetId,
						creative: { creative_id: newCreativeId },
						status
					}, token, "create ad");
					newAdId = String(created?.id || "");
					if (!newAdId) throw new GraphError("create ad: Meta did not return an ad id.", { step: "create ad" });
				} catch (err) {
					const why = err instanceof Error ? err.message : String(err);
					return json({
						ok: false,
						...planned,
						unused_creative_id: newCreativeId,
						error: `The new creative was created, and the ad was not (${why}).`
					}, 502);
				}
				let originalPaused = false;
				let pauseError = "";
				if (pauseOriginal && String(ad.status || "").toUpperCase() !== "PAUSED") try {
					await graphPost(encodeURIComponent(adId), { status: "PAUSED" }, token, "pause the original ad");
					originalPaused = true;
				} catch (err) {
					pauseError = err instanceof Error ? err.message : String(err);
				}
				return json({
					ok: !pauseError,
					dry_run: false,
					...planned,
					new_ad_id: newAdId,
					new_creative_id: newCreativeId,
					original_paused: originalPaused,
					...pauseError ? { error: `The new ad was created, and the original was not paused (${pauseError}).` } : {}
				});
			} catch (err) {
				const why = err instanceof Error ? err.message : String(err);
				return json({
					ok: false,
					...planned,
					error: why
				}, 502);
			}
		}
		if (action === "ad_media") {
			const adId = safeAdId(body.ad_id);
			if (!adId) return json({ error: "ad_id is needed: an ad in this client’s ad account." }, 400);
			const read = await readOwnedAd(adId, `id,name,account_id,status,effective_status,adset_id,creative{id,image_hash,image_url,thumbnail_url,video_id,object_story_spec,asset_feed_spec}`, token, account, client.name);
			if (read.error || !read.ad) return json({ error: read.error || `That ad does not belong to ${client.name}'s ad account.` }, read.status || 400);
			const ad = read.ad;
			const creative = ad.creative && typeof ad.creative === "object" ? ad.creative : null;
			const story = creative?.object_story_spec || {};
			const feed = creative?.asset_feed_spec || {};
			const link = story.link_data || {};
			const video = story.video_data || {};
			const images = [];
			const seenHash = /* @__PURE__ */ new Set();
			const pushImage = (hash, url) => {
				const h = String(hash || "").trim();
				const u = publicMediaUrl(url);
				if (h && seenHash.has(h)) return;
				if (h) seenHash.add(h);
				if (h || u) images.push({
					hash: h || null,
					url: u
				});
			};
			pushImage(link.image_hash, link.picture);
			pushImage(creative?.image_hash, creative?.image_url);
			for (const image of feed.images || []) pushImage(image?.hash, image?.url);
			const hashes = hashesFromCreative(creative).map((row) => row.hash);
			if (hashes.length) try {
				const byHash = adImagesByHash(await graphGet(`${account}/adimages`, {
					hashes: JSON.stringify(hashes),
					fields: "hash,url"
				}, token));
				for (const hash of hashes) {
					const hit = byHash[hash];
					pushImage(hash, hit?.url);
					const row = images.find((image) => image.hash === hash);
					if (row && hit?.url) row.url = publicMediaUrl(hit.url);
				}
			} catch {}
			const videoIds = [];
			const pushVideo = (id) => {
				const value = String(id || "").trim();
				if (value && !videoIds.includes(value)) videoIds.push(value);
			};
			pushVideo(video.video_id);
			pushVideo(creative?.video_id);
			for (const row of feed.videos || []) pushVideo(row?.video_id);
			const videos = [];
			for (const videoId of videoIds) {
				let info = {};
				try {
					info = await graphGet(encodeURIComponent(videoId), { fields: "id,title,length,source,picture,thumbnails" }, token);
				} catch {
					info = { id: videoId };
				}
				const thumbs = Array.isArray(info?.thumbnails?.data) ? info.thumbnails.data : [];
				const thumbnail = publicMediaUrl(info.picture) || publicMediaUrl(thumbs[0]?.uri) || publicMediaUrl(video.image_url) || publicMediaUrl(creative?.thumbnail_url);
				const captions = [];
				try {
					const listed = await graphGet(`${encodeURIComponent(videoId)}/captions`, { fields: "id,locale,uri" }, token);
					for (const row of listed?.data || []) {
						let uri = publicMediaUrl(row?.uri);
						let text = null;
						if (!uri && row?.id) try {
							uri = publicMediaUrl((await graphGet(encodeURIComponent(String(row.id)), { fields: "id,locale,uri" }, token))?.uri);
						} catch {}
						captions.push({
							id: row?.id ? String(row.id) : null,
							locale: row?.locale ? String(row.locale) : null,
							uri,
							text
						});
					}
				} catch {}
				videos.push({
					video_id: String(info.id || videoId),
					title: info.title ? String(info.title) : video.title ? String(video.title) : null,
					length: info.length == null ? null : Number(info.length),
					source: publicMediaUrl(info.source),
					thumbnail,
					captions
				});
			}
			return json({
				ok: true,
				ad_id: String(ad.id || adId),
				name: String(ad.name || ""),
				status: String(ad.status || ""),
				adset_id: String(ad.adset_id || ""),
				creative_id: creative?.id ? String(creative.id) : null,
				images,
				videos
			});
		}
		if (action === "create_adset_scratch") {
			const campaignId = String(body.campaign_id || "").trim();
			const rawName = String(body.name || "").trim();
			if (!campaignId) return json({ error: "campaign_id is required." }, 400);
			if (!rawName) return json({ error: "name is required." }, 400);
			if (String(body.status || "PAUSED").toUpperCase() !== "PAUSED") return json({ error: "A new ad set is created paused. Turn it on afterwards." }, 400);
			const targetingIn = body.targeting && typeof body.targeting === "object" && !Array.isArray(body.targeting) ? body.targeting : null;
			if (!targetingIn?.geo_locations || typeof targetingIn.geo_locations !== "object") return json({ error: "targeting.geo_locations is required. Nothing was created." }, 400);
			const parent = await graphGet(encodeURIComponent(campaignId), { fields: "id,account_id,objective,daily_budget,lifetime_budget,bid_strategy,special_ad_categories,special_ad_category_country" }, token);
			if (actId(String(parent?.account_id || "")) !== account) return json({ error: `That campaign does not belong to ${client.name}'s ad account.` }, 400);
			const campaignDaily = Number(parent?.daily_budget) || 0;
			const campaignLife = Number(parent?.lifetime_budget) || 0;
			const cbo = campaignDaily > 0 || campaignLife > 0;
			const bids = adSetBidFields(cbo, parent?.bid_strategy);
			if (bids.error) return json({ error: bids.error }, 400);
			const asked = body.daily_budget_cents;
			const askedSet = asked !== void 0 && asked !== null && asked !== "";
			let dailyBudget = null;
			if (cbo) {
				if (askedSet) return json({ error: "This campaign holds the budget. Leave daily_budget_cents off. The campaign’s budget is not changed." }, 400);
			} else {
				const want = Math.round(Number(asked));
				if (!Number.isFinite(want) || want < 100 || want > 5e3) return json({ error: "daily_budget_cents has to be from 100 ($1) to 5000 ($50). Nothing was created." }, 400);
				dailyBudget = want;
			}
			const lead = String(body.optimization || "lead_form") !== "website";
			const pageId = String(body.page_id || client.meta_page_id || "");
			const pixel = String(body.pixel_id || "").trim();
			if (lead) {
				if (!pageId) return json({ error: `${client.name} has no Facebook Page set in the CRM.` }, 400);
			} else {
				if (!/^\d{5,20}$/.test(pixel)) return json({ error: "pixel_id has to be the pixel’s id, digits only." }, 400);
				const pixelAct = pixelAccount(client.meta_ad_account_id) || account;
				try {
					if (!pixelOnList((await readAdPixels(pixelAct, token)).pixels, pixel)) return json({ error: `Unknown pixel ${pixel}. It is not on ${client.name}'s ad account. Nothing was created.` }, 400);
				} catch {
					return json({ error: `Unknown pixel ${pixel}. It is not on ${client.name}'s ad account. Nothing was created.` }, 400);
				}
			}
			const targeting = dropBidFields(JSON.parse(JSON.stringify(targetingIn)));
			const ageClamp = clampAdvantageAgeMin(targeting);
			if (restrictedSpecial(parent?.special_ad_categories)) {
				const problem = specialGeoProblem(targeting.geo_locations, targeting.excluded_geo_locations, "created");
				if (problem) return json({ error: problem }, 400);
				prepareRestrictedTargeting(targeting, {
					auditPlaces: false,
					stopped: "created"
				});
			}
			const name = wcName(rawName).slice(0, 200);
			const payload = {
				name,
				campaign_id: campaignId,
				billing_event: "IMPRESSIONS",
				optimization_goal: lead ? "LEAD_GENERATION" : "OFFSITE_CONVERSIONS",
				...bids.fields,
				destination_type: lead ? "ON_AD" : "WEBSITE",
				promoted_object: lead ? { page_id: pageId } : {
					pixel_id: pixel,
					custom_event_type: "LEAD"
				},
				targeting,
				status: "PAUSED",
				...dailyBudget == null ? {} : { daily_budget: dailyBudget },
				...body.start_time ? { start_time: String(body.start_time) } : {}
			};
			if (isDryRun(body.dry_run)) return json({
				ok: true,
				dry_run: true,
				payload,
				targeting,
				campaign_id: campaignId,
				status: "PAUSED",
				...ageClamp ? { age_min_clamped: ageClamp } : {}
			});
			const made = await graphPost(`${account}/adsets`, payload, token, "create ad set");
			return json({
				ok: true,
				adset_id: String(made?.id || ""),
				name,
				status: "PAUSED",
				campaign_id: campaignId,
				from_scratch: true,
				daily_budget_cents: dailyBudget,
				payload,
				...ageClamp ? { age_min_clamped: ageClamp } : {}
			});
		}
		return json({ error: `Unknown action "${action}".` }, 400);
	} catch (err) {
		if (err instanceof GraphError) return json({
			error: err.message,
			detail: err.detail
		}, 502);
		return json({ error: String(err instanceof Error ? err.message : err) }, 500);
	}
});
//#endregion
