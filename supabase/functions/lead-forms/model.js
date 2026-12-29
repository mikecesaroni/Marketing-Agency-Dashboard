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
//#region supabase/functions/lead-forms/formLeadQuery.js
const LEAD_FIELDS = "id,created_time,field_data,ad_id,ad_name,adset_id,adset_name,campaign_id,form_id,is_organic,platform";
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const FORM_ID = /^\d{5,30}$/;
function limitOf(raw) {
	if (raw == null || raw === "") return { n: 100 };
	const n = Number(raw);
	if (!Number.isInteger(n) || n < 1 || n > 500) return { error: `limit is a whole number from 1 to 500. Leave it off for 100.` };
	return { n };
}
/** A date or a time, as milliseconds. A bare date is the start of that UTC day. */
function instantOf(raw, name) {
	const s = String(raw ?? "").trim();
	if (!s) return null;
	if (DAY.test(s)) {
		const ms = Date.parse(`${s}T00:00:00Z`);
		if (Number.isNaN(ms)) return { error: `${name} is not a date. Use 2026-12-01.` };
		return {
			ms,
			day: true
		};
	}
	const ms = Date.parse(s);
	if (Number.isNaN(ms)) return { error: `${name} is not a date. Use 2026-12-01, or a time like 2026-12-01T00:00:00Z.` };
	return {
		ms,
		day: false
	};
}
/**
* Meta's leads edge filters on time_created (unix seconds), not created_time.
* since is inclusive. until as a date covers that whole day. until as a time
* is inclusive of that second.
*/
function timeFilters(since, until) {
	const start = instantOf(since, "since");
	if (start?.error) return start;
	const end = instantOf(until, "until");
	if (end?.error) return end;
	if (start && end) {
		const endMs = end.day ? end.ms + 864e5 - 1 : end.ms;
		if (start.ms > endMs) return { error: "since is after until. Use dates like 2026-12-01, or leave them off." };
	}
	const filtering = [];
	if (start) filtering.push({
		field: "time_created",
		operator: "GREATER_THAN_OR_EQUAL",
		value: Math.floor(start.ms / 1e3)
	});
	if (end) if (end.day) filtering.push({
		field: "time_created",
		operator: "LESS_THAN",
		value: Math.floor((end.ms + 864e5) / 1e3)
	});
	else filtering.push({
		field: "time_created",
		operator: "LESS_THAN_OR_EQUAL",
		value: Math.floor(end.ms / 1e3)
	});
	return { filtering: filtering.length ? filtering : null };
}
function formIdOf(raw) {
	const id = String(raw ?? "").trim();
	if (!FORM_ID.test(id)) return { error: "form_id is needed: a form id from lead_forms." };
	return { id };
}
function channelOf(raw) {
	if (raw == null || raw === "") return { channel: null };
	const channel = String(raw).trim();
	if (channel === "meta_form" || channel === "website") return { channel };
	return { error: "channel is meta_form or website. Leave it off to include both." };
}
function includeWebsiteOf(raw, channel) {
	if (channel === "website") return {
		include: true,
		websiteOnly: true
	};
	if (channel === "meta_form") return {
		include: false,
		websiteOnly: false
	};
	if (raw == null || raw === "") return {
		include: true,
		websiteOnly: false
	};
	if (raw === true || raw === "true") return {
		include: true,
		websiteOnly: false
	};
	if (raw === false || raw === "false") return {
		include: false,
		websiteOnly: false
	};
	return { error: "include_website is true or false. Leave it off to include website leads." };
}
/** Meta's field_data list into { name: [values] }. Values stay lists, as Meta sends them. */
function fieldDataOf(raw) {
	const out = {};
	const fields = Array.isArray(raw?.field_data) ? raw.field_data : [];
	for (const field of fields) {
		const name = String(field?.name ?? "").trim();
		if (!name) continue;
		out[name] = (Array.isArray(field.values) ? field.values : field.values == null ? [] : [field.values]).map((value) => String(value ?? ""));
	}
	return out;
}
const textOrNull$1 = (value) => {
	if (value == null || value === "") return null;
	return String(value);
};
/** One lead, as the door hands it back. No extra personal fields beyond the answers. */
function leadForBot(raw) {
	const row = raw || {};
	const organic = row.is_organic;
	return {
		id: String(row.id || ""),
		created_time: textOrNull$1(row.created_time),
		field_data: fieldDataOf(row),
		ad_id: textOrNull$1(row.ad_id),
		ad_name: textOrNull$1(row.ad_name),
		adset_id: textOrNull$1(row.adset_id),
		adset_name: textOrNull$1(row.adset_name),
		campaign_id: textOrNull$1(row.campaign_id),
		is_organic: organic == null || organic === "" ? null : organic === true || organic === "true"
	};
}
/**
* ok: the form is on this client's Page, or on an ad in their ad account.
* refuse: we could see where it lives, and it is not theirs.
* blocked: Meta would not let us check, so the leads are not read.
*/
function judgeOwnership({ pageId, formPageId, inAccount, formRead, accountChecked, accountTruncated }) {
	const page = String(pageId || "");
	const formPage = String(formPageId || "");
	if (page && formPage && formPage === page || inAccount) return { ok: true };
	if (accountChecked && !accountTruncated && !inAccount && (formRead || !page)) return { refuse: true };
	if (formRead && page && formPage !== page && !accountChecked) return { refuse: true };
	if (!formRead && accountChecked && !accountTruncated && !inAccount) return { refuse: true };
	return { blocked: true };
}
function cleanMeta(message) {
	return String(message || "").replace(/access_token=[^&\s]+/gi, "access_token=(hidden)").replace(/input_token=[^&\s]+/gi, "input_token=(hidden)").replace(/\s+/g, " ").trim().slice(0, 400);
}
const LEADS_HINT = "Grant the token leads_retrieval, and in Business Settings > Integrations > Leads Access (Lead Access Manager) give it access to this Page's leads.";
function accessDenied(err) {
	const msg = String(err?.message || err || "");
	return [
		10,
		190,
		200,
		294
	].includes(Number(err?.code)) || /permission|leads_retrieval|not authorized|lead access/i.test(msg);
}
/** Meta's own words, plus what to grant when the refusal is access. */
function refusalText(err) {
	const msg = cleanMeta(err?.message || "Meta refused the read.") || "Meta refused the read.";
	if (!accessDenied(err) || msg.includes("Grant the token leads_retrieval, and in Business Settings > Integrations > Leads Access (Lead Access Manager) give it access to this Page's leads.")) return msg;
	return `${msg} ${LEADS_HINT}`;
}
//#endregion
//#region supabase/functions/sync-call-leads/rules.js
/**
* What to store when Google says the caller does not have permission.
* The customer id and every login-customer-id header that was sent.
* No token, no developer token.
*/
/**
* Which HighLevel location the nightly call sync uses. The build job wins,
* then a Bot-door link, then the location saved with a token. Empty means
* no_location. No token is returned.
*/
function pickGhlLocation({ buildJob = "", link = "", token = "" } = {}) {
	const job = String(buildJob || "").trim();
	const linked = String(link || "").trim();
	const tok = String(token || "").trim();
	if (job) return {
		location_id: job,
		from: "build_job"
	};
	if (linked) return {
		location_id: linked,
		from: "link"
	};
	if (tok) return {
		location_id: tok,
		from: "token"
	};
	return {
		location_id: "",
		from: null
	};
}
//#endregion
//#region supabase/functions/lead-forms/ghlFormLeads.js
const GHL = "https://services.leadconnectorhq.com";
const GHL_VERSION = "2021-07-28";
const LOOKBACK_DAYS = 90;
const SKIP_OTHER = /* @__PURE__ */ new Set([
	"eventdata",
	"fieldsorisequance",
	"facebookleadid",
	"facebook_lead_id",
	"facebookformid",
	"facebook_form_id",
	"fbleadid",
	"fb_lead_id"
]);
const text = (value) => {
	if (value == null || value === "") return "";
	return String(value).trim();
};
const textOrNull = (value) => {
	return text(value) || null;
};
/** Hide tokens if an error message ever carries one. */
function cleanGhl(message) {
	return String(message || "").replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [redacted]").replace(/\beyJ[A-Za-z0-9._-]+\b/g, "[redacted]").replace(/\bpit-[A-Za-z0-9_-]+\b/g, "[redacted]").replace(/\s+/g, " ").trim().slice(0, 300);
}
function dayOf(raw, fallback) {
	const s = text(raw);
	if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
	return fallback;
}
function daysAgo(n) {
	const d = /* @__PURE__ */ new Date();
	d.setUTCDate(d.getUTCDate() - n);
	return d.toISOString().slice(0, 10);
}
/** The date window HighLevel is asked for. Same range the Meta read uses. */
function ghlDateRange(since, until) {
	const today = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
	return {
		startAt: dayOf(since, daysAgo(LOOKBACK_DAYS)),
		endAt: dayOf(until, today)
	};
}
function pickField(row, names) {
	if (!row || typeof row !== "object") return "";
	for (const name of names) {
		const value = row[name];
		if (value != null && String(value).trim()) return String(value).trim();
	}
	return "";
}
function othersOf(row) {
	return row?.others && typeof row.others === "object" && !Array.isArray(row.others) ? row.others : {};
}
/** Facebook ids on the submission, its others bag, or a contact we already read. */
function facebookIdsOf(row, contact) {
	const others = othersOf(row);
	return {
		leadId: pickField(row, [
			"facebookLeadId",
			"facebook_lead_id",
			"fbLeadId"
		]) || pickField(others, [
			"facebookLeadId",
			"facebook_lead_id",
			"fbLeadId"
		]) || pickField(contact, ["facebookLeadId", "facebook_lead_id"]),
		formId: pickField(row, [
			"facebookFormId",
			"facebook_form_id",
			"fbFormId"
		]) || pickField(others, [
			"facebookFormId",
			"facebook_form_id",
			"fbFormId"
		]) || pickField(contact, ["facebookFormId", "facebook_form_id"])
	};
}
function valuesOf(value) {
	if (Array.isArray(value)) return value.map((item) => String(item ?? "")).filter((item, i, all) => item || all.length === 1);
	if (value == null || value === "") return [];
	if (typeof value === "object") return [];
	return [String(value)];
}
/** Answers as Meta's field_data: question name to a list of values. No extra personal fields. */
function answersOf(row) {
	const out = {};
	const name = text(row?.name);
	const email = text(row?.email);
	const phone = text(row?.phone || othersOf(row).phone || othersOf(row).phone_number);
	if (name) out.full_name = [name];
	if (email) out.email = [email];
	if (phone) out.phone_number = [phone];
	const others = othersOf(row);
	for (const [key, value] of Object.entries(others)) {
		const slug = String(key || "").trim();
		if (!slug || SKIP_OTHER.has(slug.toLowerCase())) continue;
		if (slug.startsWith("__")) continue;
		const values = valuesOf(value);
		if (!values.length) continue;
		if (!out[slug]) out[slug] = values;
	}
	return out;
}
function adIdsOf(row) {
	const others = othersOf(row);
	const event = others.eventData && typeof others.eventData === "object" ? others.eventData : {};
	return {
		ad_id: textOrNull(pickField(row, ["adId", "ad_id"]) || pickField(others, ["adId", "ad_id"]) || pickField(event, ["adId", "ad_id"])),
		ad_name: textOrNull(pickField(row, ["adName", "ad_name"]) || pickField(others, ["adName", "ad_name"])),
		adset_id: textOrNull(pickField(row, [
			"adsetId",
			"adset_id",
			"adSetId"
		]) || pickField(others, [
			"adsetId",
			"adset_id",
			"adSetId"
		])),
		adset_name: textOrNull(pickField(row, [
			"adsetName",
			"adset_name",
			"adSetName"
		]) || pickField(others, ["adsetName", "adset_name"])),
		campaign_id: textOrNull(pickField(row, ["campaignId", "campaign_id"]) || pickField(others, ["campaignId", "campaign_id"]) || pickField(event, ["campaignId", "campaign_id"]))
	};
}
/** One HighLevel submission, as a form_leads row. */
function submissionForBot(row, { contact, formId, formName, facebook } = {}) {
	const ids = facebook || facebookIdsOf(row, contact);
	const submissionId = text(row?.id);
	const website = !ids.leadId && !ids.formId;
	const ads = adIdsOf(row);
	return {
		id: website ? submissionId : ids.leadId || submissionId,
		form_id: website ? text(row?.formId) || null : ids.formId || formId || null,
		...website && (formName || row?.formName) ? { form_name: text(formName || row.formName) } : {},
		created_time: textOrNull(row?.createdAt || row?.created_time),
		field_data: answersOf(row),
		ad_id: ads.ad_id,
		ad_name: ads.ad_name,
		adset_id: ads.adset_id,
		adset_name: ads.adset_name,
		campaign_id: ads.campaign_id,
		is_organic: null,
		source: "ghl",
		channel: website ? "website" : "meta_form",
		ghl_submission_id: submissionId || null
	};
}
function tagMetaLead(lead, formId) {
	return {
		...lead,
		form_id: formId || lead.form_id || null,
		source: "meta",
		channel: "meta_form"
	};
}
function inRange(created, since, until) {
	if (!since && !until) return true;
	const ms = Date.parse(created || "");
	if (Number.isNaN(ms)) return true;
	if (since) {
		const start = /^\d{4}-\d{2}-\d{2}$/.test(String(since)) ? Date.parse(`${since}T00:00:00Z`) : Date.parse(since);
		if (!Number.isNaN(start) && ms < start) return false;
	}
	if (until) {
		const end = /^\d{4}-\d{2}-\d{2}$/.test(String(until)) ? Date.parse(`${until}T00:00:00Z`) + 864e5 - 1 : Date.parse(until);
		if (!Number.isNaN(end) && ms > end) return false;
	}
	return true;
}
/**
* Merge Meta rows with HighLevel submissions.
* Dedupe by Meta lead id first, then by HighLevel submission id.
* A Facebook submission Meta already returned keeps Meta's row and sets also_in_ghl.
*/
function mergeFormLeads({ metaLeads, submissions, contacts = {}, formId, formNames = {}, since, until, includeWebsite = true, websiteOnly = false }) {
	const tagged = (metaLeads || []).map((lead) => tagMetaLead(lead, formId));
	const byMetaId = /* @__PURE__ */ new Map();
	for (const lead of tagged) if (lead.id) byMetaId.set(String(lead.id), lead);
	const seenSubmission = /* @__PURE__ */ new Set();
	const extra = [];
	for (const row of submissions || []) {
		const submissionId = text(row?.id);
		if (submissionId && seenSubmission.has(submissionId)) continue;
		if (submissionId) seenSubmission.add(submissionId);
		if (!inRange(row?.createdAt || row?.created_time, since, until)) continue;
		const contact = row?.contactId ? contacts[row.contactId] : null;
		const ids = facebookIdsOf(row, contact);
		if (Boolean(ids.leadId || ids.formId)) {
			if (ids.formId && formId && ids.formId !== String(formId)) continue;
			if (ids.leadId && byMetaId.has(ids.leadId)) {
				byMetaId.get(ids.leadId).also_in_ghl = true;
				continue;
			}
			extra.push(submissionForBot(row, {
				contact,
				formId,
				facebook: ids
			}));
			continue;
		}
		extra.push(submissionForBot(row, {
			contact,
			formName: formNames[row?.formId] || row?.formName,
			facebook: ids
		}));
	}
	let leads = websiteOnly ? extra.filter((lead) => lead.channel === "website") : [...tagged, ...extra];
	if (!includeWebsite) leads = leads.filter((lead) => lead.channel !== "website");
	const counts = {
		meta_form_meta: leads.filter((lead) => lead.source === "meta").length,
		meta_form_ghl_only: leads.filter((lead) => lead.source === "ghl" && lead.channel === "meta_form").length,
		website: leads.filter((lead) => lead.channel === "website").length
	};
	return {
		leads,
		counts
	};
}
function capLeads(leads, limit) {
	const list = Array.isArray(leads) ? leads : [];
	const n = Number(limit) || list.length;
	return {
		leads: list.slice(0, n),
		more: list.length > n
	};
}
async function ghlGet(path, token, fetchImpl) {
	const res = await fetchImpl(`${GHL}${path}`, { headers: {
		Authorization: `Bearer ${token}`,
		Version: GHL_VERSION,
		Accept: "application/json"
	} });
	const body = await res.json().catch(() => null);
	return {
		status: res.status,
		body,
		retryAfter: res.headers?.get?.("retry-after") || res.headers?.get?.("Retry-After") || ""
	};
}
async function ghlGetRetry(path, token, fetchImpl) {
	let last = await ghlGet(path, token, fetchImpl);
	if (last.status !== 429) return last;
	const wait = Math.min(2e3, Math.max(200, Number(last.retryAfter) * 1e3 || 400));
	await new Promise((resolve) => setTimeout(resolve, wait));
	last = await ghlGet(path, token, fetchImpl);
	return last;
}
/** Page HighLevel form submissions. Caps pages so the read stays fast. */
async function fetchGhlSubmissions({ token, locationId, since, until, fetchImpl = fetch }) {
	const range = ghlDateRange(since, until);
	const submissions = [];
	for (let page = 1; page <= 8; page++) {
		const got = await ghlGetRetry(`/forms/submissions?${new URLSearchParams({
			locationId,
			limit: String(100),
			page: String(page),
			startAt: range.startAt,
			endAt: range.endAt
		})}`, token, fetchImpl);
		if (got.status !== 200) {
			const message = cleanGhl(got.body?.message || got.body?.error || `HighLevel returned ${got.status}`);
			const err = new Error(message || `HighLevel returned ${got.status}`);
			err.status = got.status;
			throw err;
		}
		const rows = Array.isArray(got.body?.submissions) ? got.body.submissions : [];
		submissions.push(...rows);
		const next = got.body?.meta?.nextPage;
		if (!rows.length || rows.length < 100 || next == null) break;
	}
	return submissions;
}
async function fetchContacts({ token, submissions, fetchImpl }) {
	const contacts = {};
	const ids = [];
	const seen = /* @__PURE__ */ new Set();
	for (const row of submissions || []) {
		const idsOnRow = facebookIdsOf(row);
		if (idsOnRow.leadId || idsOnRow.formId) continue;
		const id = text(row?.contactId);
		if (!id || seen.has(id)) continue;
		seen.add(id);
		ids.push(id);
		if (ids.length >= 40) break;
	}
	for (const id of ids) try {
		const got = await ghlGetRetry(`/contacts/${encodeURIComponent(id)}`, token, fetchImpl);
		if (got.status === 200) contacts[id] = got.body?.contact || got.body || null;
	} catch {}
	return contacts;
}
async function fetchFormNames({ token, locationId, fetchImpl }) {
	const names = {};
	try {
		const got = await ghlGetRetry(`/forms/?${new URLSearchParams({
			locationId,
			limit: "50"
		})}`, token, fetchImpl);
		const rows = Array.isArray(got.body?.forms) ? got.body.forms : Array.isArray(got.body) ? got.body : [];
		for (const form of rows) if (form?.id && form?.name) names[String(form.id)] = String(form.name);
	} catch {}
	return names;
}
/**
* Which HighLevel token to use. Agency token first, then the saved location
* token, matching the nightly call sync. The token itself is not returned
* to callers of the read.
*/
function tokensForGhl({ agencyToken, locationToken }) {
	const agency = text(agencyToken);
	const location = text(locationToken);
	const tokens = [];
	if (agency) tokens.push(agency);
	if (location && location !== agency) tokens.push(location);
	return tokens;
}
async function fetchGhlForMerge({ tokens, locationId, since, until, fetchImpl = fetch }) {
	let last = null;
	for (const token of tokens) try {
		const submissions = await fetchGhlSubmissions({
			token,
			locationId,
			since,
			until,
			fetchImpl
		});
		return {
			submissions,
			contacts: await fetchContacts({
				token,
				submissions,
				fetchImpl
			}),
			formNames: await fetchFormNames({
				token,
				locationId,
				fetchImpl
			})
		};
	} catch (err) {
		last = err;
		if (err?.status !== 401 && err?.status !== 403) throw err;
	}
	throw last || /* @__PURE__ */ new Error("HighLevel refused the token.");
}
async function restGet(supabaseUrl, headers, path, fetchImpl) {
	const res = await fetchImpl(`${supabaseUrl}/rest/v1/${path}`, { headers });
	const body = await res.json().catch(() => null);
	if (!res.ok) {
		const message = typeof body?.message === "string" ? body.message : `database returned ${res.status}`;
		const err = new Error(message);
		err.status = res.status;
		throw err;
	}
	return body;
}
/**
* Location and token for one client, the same order the call sync uses.
* The token is for the HighLevel call only. Callers must not put it in a
* response or a log line.
*/
async function loadGhlAccess({ supabaseUrl, serviceHeaders, clientId, agencyToken = "", fetchImpl = fetch }) {
	const id = encodeURIComponent(clientId);
	let jobs = [];
	let links = [];
	let tokens = [];
	try {
		jobs = await restGet(supabaseUrl, serviceHeaders, `ghl_build_jobs?select=client_id,location_id&client_id=eq.${id}`, fetchImpl) || [];
	} catch (err) {
		if (!/ghl_build_jobs|schema cache|does not exist/i.test(err.message)) throw err;
	}
	try {
		links = await restGet(supabaseUrl, serviceHeaders, `ghl_location_links?select=client_id,location_id&client_id=eq.${id}`, fetchImpl) || [];
	} catch (err) {
		if (!/ghl_location_links|schema cache|does not exist/i.test(err.message)) throw err;
	}
	try {
		tokens = await restGet(supabaseUrl, serviceHeaders, `ghl_location_tokens?select=client_id,location_id,token&client_id=eq.${id}`, fetchImpl) || [];
	} catch (err) {
		if (!/ghl_location_tokens|schema cache|does not exist/i.test(err.message)) return {
			enabled: false,
			reason: "no_location_token"
		};
	}
	const tokenRow = tokens.find((row) => row?.client_id === clientId) || tokens[0] || null;
	const picked = pickGhlLocation({
		buildJob: jobs[0]?.location_id || "",
		link: links[0]?.location_id || "",
		token: tokenRow?.location_id || ""
	});
	let locationToken = tokenRow?.token || "";
	if (!locationToken && picked.location_id) try {
		locationToken = (await restGet(supabaseUrl, serviceHeaders, `ghl_location_tokens?select=client_id,location_id,token&location_id=eq.${encodeURIComponent(picked.location_id)}`, fetchImpl) || [])[0]?.token || "";
	} catch {
		locationToken = "";
	}
	const ghlTokens = tokensForGhl({
		agencyToken,
		locationToken
	});
	if (!picked.location_id || !ghlTokens.length) return {
		enabled: false,
		reason: "no_location_token"
	};
	return {
		enabled: true,
		locationId: picked.location_id,
		tokens: ghlTokens
	};
}
/**
* After a successful Meta read: merge HighLevel when a token is saved.
* A HighLevel miss never fails the Meta read.
*/
async function mergeGhlIntoFormLeads({ body, formId, since, until, limit, channel, includeWebsite, access, fetchImpl = fetch }) {
	const tagged = (body.leads || []).map((lead) => tagMetaLead(lead, formId));
	const website = includeWebsiteOf(includeWebsite, channel);
	if (website.error) return { error: website.error };
	const countsOf = (leads) => ({
		meta_form_meta: leads.filter((lead) => lead.source === "meta").length,
		meta_form_ghl_only: leads.filter((lead) => lead.source === "ghl" && lead.channel === "meta_form").length,
		website: leads.filter((lead) => lead.channel === "website").length
	});
	if (!access?.enabled) {
		const capped = capLeads(website.websiteOnly ? [] : tagged, limit);
		return {
			...body,
			leads: capped.leads,
			count: capped.leads.length,
			more: Boolean(body.more) || capped.more,
			counts: countsOf(capped.leads),
			ghl_merge: {
				enabled: false,
				reason: access?.reason || "no_location_token"
			}
		};
	}
	try {
		const pulled = await fetchGhlForMerge({
			tokens: access.tokens,
			locationId: access.locationId,
			since,
			until,
			fetchImpl
		});
		const merged = mergeFormLeads({
			metaLeads: body.leads,
			submissions: pulled.submissions,
			contacts: pulled.contacts,
			formId,
			formNames: pulled.formNames,
			since,
			until,
			includeWebsite: website.include,
			websiteOnly: website.websiteOnly
		});
		const capped = capLeads(merged.leads, limit);
		return {
			...body,
			leads: capped.leads,
			count: capped.leads.length,
			more: Boolean(body.more) || capped.more,
			counts: merged.counts,
			ghl_merge: { enabled: true }
		};
	} catch (err) {
		const capped = capLeads(website.websiteOnly ? [] : tagged, limit);
		return {
			...body,
			leads: capped.leads,
			count: capped.leads.length,
			more: Boolean(body.more) || capped.more,
			counts: countsOf(capped.leads),
			ghl_merge: {
				enabled: true,
				error: cleanGhl(err?.message || "HighLevel form submissions could not be read.") || "HighLevel form submissions could not be read."
			}
		};
	}
}
//#endregion
//#region supabase/functions/lead-forms/formLeads.js
const GRAPH$1 = "https://graph.facebook.com/v21.0";
const PAGE_SIZE = 100;
const MAX_PAGES = 8;
async function graphGet(path, params, token, fetchImpl) {
	const url = new URL(`${GRAPH$1}/${path}`);
	for (const [key, value] of Object.entries(params || {})) {
		if (value == null || value === "") continue;
		url.searchParams.set(key, value);
	}
	url.searchParams.set("access_token", token);
	const res = await fetchImpl(url);
	const body = await res.json().catch(() => null);
	if (!res.ok) {
		const meta = body?.error || {};
		const err = new Error(meta.error_user_msg || meta.message || `Meta returned ${res.status}`);
		err.code = Number(meta.code);
		err.subcode = Number(meta.error_subcode);
		throw err;
	}
	return body;
}
async function firstOk(path, params, tokens, fetchImpl) {
	let last = null;
	const tried = /* @__PURE__ */ new Set();
	for (const token of tokens) {
		if (!token || tried.has(token)) continue;
		tried.add(token);
		try {
			return {
				ok: true,
				body: await graphGet(path, params, token, fetchImpl)
			};
		} catch (err) {
			last = err;
		}
	}
	return {
		ok: false,
		error: last
	};
}
/** Follow cursors ourselves. paging.next carries the token, so it is never fetched. */
async function listLeads({ formId, token, filtering, limit, fetchImpl }) {
	const leads = [];
	let after = "";
	let more = false;
	for (let page = 0; page < MAX_PAGES; page++) {
		const want = Math.min(PAGE_SIZE, limit - leads.length);
		const params = {
			fields: LEAD_FIELDS,
			limit: String(want)
		};
		if (filtering) params.filtering = JSON.stringify(filtering);
		if (after) params.after = after;
		const body = await graphGet(`${formId}/leads`, params, token, fetchImpl);
		const rows = Array.isArray(body?.data) ? body.data : [];
		for (const row of rows) {
			if (leads.length >= limit) break;
			leads.push(leadForBot(row));
		}
		after = body?.paging?.cursors?.after || "";
		const next = Boolean(body?.paging?.next) && Boolean(after);
		if (leads.length >= limit) {
			more = next;
			break;
		}
		if (!next) {
			more = false;
			break;
		}
		if (page === MAX_PAGES - 1) more = true;
	}
	return {
		leads,
		count: leads.length,
		more
	};
}
async function formOnAccount({ accountId, formId, token, fetchImpl }) {
	const act = String(accountId || "").replace(/\D/g, "");
	if (!act) return {
		checked: false,
		found: false,
		truncated: false
	};
	let after = "";
	for (let page = 0; page < 5; page++) {
		const params = {
			fields: "id",
			limit: "100"
		};
		if (after) params.after = after;
		const body = await graphGet(`act_${act}/leadgen_forms`, params, token, fetchImpl);
		if ((Array.isArray(body?.data) ? body.data : []).some((form) => String(form?.id) === String(formId))) return {
			checked: true,
			found: true,
			truncated: false
		};
		after = body?.paging?.cursors?.after || "";
		if (!body?.paging?.next || !after) return {
			checked: true,
			found: false,
			truncated: false
		};
	}
	return {
		checked: true,
		found: false,
		truncated: true
	};
}
function usersOf(body) {
	return (Array.isArray(body?.data) ? body.data : []).map((row) => ({
		id: String(row?.id || ""),
		name: row?.name ? String(row.name) : null
	}));
}
/**
* Best effort. A miss here does not fail the lead read.
* leads_retrieval: GET /me/permissions, then debug_token if that is not readable.
* Lead Access Manager: GET /{page_id}/leadgen_whitelisted_users, then the Page's
* assigned users if that edge is not readable.
*/
async function readLeadAccess({ pageId, userToken, pageToken, fetchImpl }) {
	let leadsRetrieval;
	const perms = await firstOk("me/permissions", {}, [userToken], fetchImpl);
	if (perms.ok) {
		const row = (perms.body?.data || []).find((item) => item?.permission === "leads_retrieval");
		leadsRetrieval = {
			checked: true,
			granted: row?.status === "granted",
			status: row?.status ? String(row.status) : "not_listed"
		};
	} else {
		const debug = await firstOk("debug_token", { input_token: userToken }, [userToken], fetchImpl);
		if (debug.ok) {
			const data = debug.body?.data || {};
			const scopes = Array.isArray(data.scopes) ? data.scopes.map(String) : [];
			const granular = Array.isArray(data.granular_scopes) ? data.granular_scopes.map((item) => String(item?.scope || "")) : [];
			const granted = scopes.includes("leads_retrieval") || granular.includes("leads_retrieval");
			leadsRetrieval = {
				checked: true,
				granted,
				status: granted ? "granted" : "not_listed",
				via: "debug_token"
			};
		} else leadsRetrieval = {
			checked: false,
			note: cleanMeta(perms.error?.message || "Could not read /me/permissions.") || "Could not read /me/permissions."
		};
	}
	let manager;
	if (!pageId) manager = {
		checked: false,
		note: "This client has no Facebook Page id on file, so Lead Access Manager was not read."
	};
	else {
		const listed = await firstOk(`${pageId}/leadgen_whitelisted_users`, {
			fields: "id,name",
			limit: "100"
		}, [pageToken, userToken], fetchImpl);
		if (listed.ok) manager = {
			checked: true,
			users: usersOf(listed.body)
		};
		else {
			const assigned = await firstOk(`${pageId}/assigned_users`, {
				fields: "id,name",
				limit: "50"
			}, [pageToken, userToken], fetchImpl);
			if (assigned.ok) manager = {
				checked: true,
				via: "assigned_users",
				note: "Lead Access Manager (leadgen_whitelisted_users) was not readable. This is who is assigned to the Page, which is the closest list Meta returned.",
				users: usersOf(assigned.body)
			};
			else manager = {
				checked: false,
				note: cleanMeta(listed.error?.message || "Lead Access Manager was not readable.") || "Lead Access Manager was not readable."
			};
		}
	}
	return {
		leads_retrieval: leadsRetrieval,
		lead_access_manager: manager
	};
}
/**
* The leads on one form, or a refusal. status and body are what lead-forms returns.
* fetchImpl is for the check. The token is never put in the body.
*/
async function readFormLeads({ client, formId, since, until, limit, channel, includeWebsite, userToken, pageToken, ghlAccess, fetchImpl = fetch }) {
	const id = formIdOf(formId);
	if (id.error) return {
		status: 400,
		body: { error: id.error }
	};
	const capped = limitOf(limit);
	if (capped.error) return {
		status: 400,
		body: { error: capped.error }
	};
	const range = timeFilters(since, until);
	if (range.error) return {
		status: 400,
		body: { error: range.error }
	};
	const channelPick = channelOf(channel);
	if (channelPick.error) return {
		status: 400,
		body: { error: channelPick.error }
	};
	const websitePick = includeWebsiteOf(includeWebsite, channelPick.channel);
	if (websitePick.error) return {
		status: 400,
		body: { error: websitePick.error }
	};
	const pageId = String(client?.meta_page_id || "").trim();
	const accountId = String(client?.meta_ad_account_id || "").replace(/\D/g, "");
	const name = client?.name || "This client";
	if (!pageId && !accountId) return {
		status: 400,
		body: { error: `${name} has no Facebook Page and no Meta ad account, so there is no form to read.` }
	};
	if (!userToken) return {
		status: 500,
		body: { error: "META_ACCESS_TOKEN is not set on this project." }
	};
	const token = pageToken || userToken;
	let formPageId = "";
	let formRead = false;
	let formError = null;
	try {
		const form = await graphGet(id.id, { fields: "id,page" }, token, fetchImpl);
		formRead = Boolean(form?.id);
		formPageId = String(form?.page?.id || "");
	} catch (err) {
		if (token !== userToken) try {
			const form = await graphGet(id.id, { fields: "id,page" }, userToken, fetchImpl);
			formRead = Boolean(form?.id);
			formPageId = String(form?.page?.id || "");
		} catch (again) {
			formError = again;
		}
		else formError = err;
	}
	const onPage = Boolean(pageId && formPageId && formPageId === pageId);
	let account = {
		checked: false,
		found: false,
		truncated: false
	};
	let accountError = null;
	if (!onPage && accountId) try {
		account = await formOnAccount({
			accountId,
			formId: id.id,
			token: userToken,
			fetchImpl
		});
	} catch (err) {
		accountError = err;
	}
	const owned = judgeOwnership({
		pageId,
		formPageId,
		inAccount: account.found,
		formRead,
		accountChecked: Boolean(accountId) && account.checked && !accountError,
		accountTruncated: account.truncated
	});
	if (!owned.ok) {
		if (owned.refuse) return {
			status: 400,
			body: { error: `That form is not on ${name}'s Page or ad account. Nothing was read.` }
		};
		const err = formError || accountError;
		if (err) return {
			status: accessStatus(err),
			body: { error: refusalText(err) }
		};
		return {
			status: 502,
			body: { error: `Could not confirm that form is on ${name}'s Page or ad account, so its leads were not read.` }
		};
	}
	const leadToken = pageToken || userToken;
	let leadAccess;
	try {
		leadAccess = await readLeadAccess({
			pageId,
			userToken,
			pageToken: leadToken,
			fetchImpl
		});
	} catch (err) {
		const note = cleanMeta(err?.message || "Lead access could not be read.") || "Lead access could not be read.";
		leadAccess = {
			leads_retrieval: {
				checked: false,
				note
			},
			lead_access_manager: {
				checked: false,
				note
			}
		};
	}
	try {
		const page = await readLeads({
			formId: id.id,
			leadToken,
			userToken,
			filtering: range.filtering,
			limit: capped.n,
			fetchImpl
		});
		const merged = await mergeGhlIntoFormLeads({
			body: {
				form_id: id.id,
				leads: page.leads,
				count: page.count,
				more: page.more,
				lead_access: leadAccess,
				note: "Read only. These are the people who submitted this form. Nothing was stored."
			},
			formId: id.id,
			since,
			until,
			limit: capped.n,
			channel: channelPick.channel,
			includeWebsite,
			access: ghlAccess,
			fetchImpl
		});
		if (merged.error) return {
			status: 400,
			body: { error: merged.error }
		};
		return {
			status: 200,
			body: merged
		};
	} catch (err) {
		return {
			status: accessStatus(err),
			body: {
				error: refusalText(err),
				lead_access: leadAccess
			}
		};
	}
}
/** Page token first. If Meta refuses that one for access, try the system user token once. */
async function readLeads({ formId, leadToken, userToken, filtering, limit, fetchImpl }) {
	try {
		return await listLeads({
			formId,
			token: leadToken,
			filtering,
			limit,
			fetchImpl
		});
	} catch (err) {
		if (!userToken || userToken === leadToken || !accessDenied(err)) throw err;
		return await listLeads({
			formId,
			token: userToken,
			filtering,
			limit,
			fetchImpl
		});
	}
}
const accessStatus = (err) => accessDenied(err) ? 403 : 502;
//#endregion
//#region supabase/functions/lead-forms/index.ts
const GRAPH = "https://graph.facebook.com/v21.0";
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
const COVER_MAX_BYTES = 4 * 1024 * 1024;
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
function slug(text, max = 60) {
	return String(text).toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, max);
}
function wcName(name) {
	const clean = String(name ?? "").trim();
	if (!clean) return clean;
	return clean.toUpperCase().startsWith("WC_") ? clean : `WC_${clean}`;
}
function buildQuestions(questions) {
	const built = [];
	for (const q of questions || []) {
		const type = String(q?.type || "").toUpperCase();
		if (STANDARD_QUESTIONS.has(type)) built.push({ type });
		else if (type === "CUSTOM" && q?.label) {
			const question = {
				type: "CUSTOM",
				label: String(q.label),
				key: slug(q.key || q.label)
			};
			const options = (Array.isArray(q.options) ? q.options : []).map((o) => String(o ?? "").trim()).filter(Boolean);
			if (options.length >= 2) {
				const seen = /* @__PURE__ */ new Set();
				question.options = options.map((value, i) => {
					let key = slug(value, 40) || `option_${i + 1}`;
					while (seen.has(key)) key = `${key}_${i + 1}`;
					seen.add(key);
					return {
						key,
						value
					};
				});
			}
			built.push(question);
		}
	}
	return built;
}
/**
* The intro card, from what the Studio sent: a title, up to five lines (a
* list when there is more than one, a paragraph otherwise) and the button
* that opens the questions. Nothing when nothing was typed.
*/
function buildContextCard(intro, fallbackTitle) {
	if (!intro || typeof intro !== "object") return null;
	const title = String(intro.title || "").trim().slice(0, 60);
	const content = (Array.isArray(intro.content) ? intro.content : []).map((s) => String(s ?? "").trim()).filter(Boolean).slice(0, 5).map((s) => s.slice(0, 80));
	if (!title && content.length === 0) return null;
	return {
		title: title || fallbackTitle.slice(0, 60),
		style: content.length > 1 ? "LIST_STYLE" : "PARAGRAPH_STYLE",
		content: content.length ? content : [title],
		button_text: String(intro.button_text || "").trim().slice(0, 30) || "Continue"
	};
}
/** A data URL's bytes and type, or null for anything that is not a JPEG, PNG or WebP picture. */
function parseCover(dataUrl) {
	const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ""));
	if (!m) return null;
	const bin = atob(m[2]);
	const bytes = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
	return {
		bytes,
		mime: m[1]
	};
}
/**
* The Page's own access token. A form lives on the Page, and the System User
* token is not always accepted for Page-owned edges.
*
* `page` says whether a real Page token was found. It is not when the system
* user has not been assigned the Page in Business Settings (2026-11-16:
* Active Air Quality's Page was shared with the business, full access, but
* not assigned to the system user, and creating a form came back "(#200)
* Permissions error" with nothing to say why). Reading forms can still work
* with the System User token, so the list reports it and a refused create
* names the fix.
*/
async function pageToken(pageId, token) {
	try {
		const match = ((await (await fetch(`${GRAPH}/me/accounts?fields=id,access_token,tasks&limit=100&access_token=${encodeURIComponent(token)}`)).json())?.data || []).find((p) => String(p.id) === String(pageId));
		if (match?.access_token) return {
			token: match.access_token,
			page: true,
			tasks: Array.isArray(match.tasks) ? match.tasks.map(String) : void 0
		};
	} catch {}
	try {
		const body = await (await fetch(`${GRAPH}/${pageId}?fields=access_token&access_token=${encodeURIComponent(token)}`)).json();
		return body?.access_token ? {
			token: body.access_token,
			page: true
		} : {
			token,
			page: false
		};
	} catch {
		return {
			token,
			page: false
		};
	}
}
/**
* Whether the Page has accepted Meta's Lead Ads terms. A Page's first instant
* form needs them, and a create without them comes back as a bare "(#200)
* Permissions error" (2026-11-16, Active Air Quality: Page token fine, no
* forms ever). null when Meta will not say.
*/
async function leadTermsAccepted(pageId, pToken) {
	try {
		const body = await (await fetch(`${GRAPH}/${pageId}?fields=leadgen_tos_accepted&access_token=${encodeURIComponent(pToken)}`)).json();
		return typeof body?.leadgen_tos_accepted === "boolean" ? body.leadgen_tos_accepted : null;
	} catch {
		return null;
	}
}
/** What to do when the Page has not accepted the Lead Ads terms. */
function leadTermsHelp(clientName, pageId) {
	return `${clientName}'s Facebook Page has not accepted Meta's Lead Ads terms yet, and a Page needs them before its first instant form. Someone with full control of the Page opens https://www.facebook.com/ads/leadgen/tos?page_id=${pageId}, accepts, then try again.`;
}
const PREPARED_KEYS = /* @__PURE__ */ new Set([
	"name",
	"questions",
	"privacy_policy",
	"follow_up_action_url",
	"locale",
	"is_optimized_for_quality",
	"block_display_for_non_targeted_viewer",
	"question_page_custom_headline",
	"context_card",
	"thank_you_page"
]);
function preparedFields(raw) {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { error: "prepared is needed: the would_send.body a dry run returned." };
	const src = raw;
	const payload = {};
	for (const key of Object.keys(src)) {
		if (!PREPARED_KEYS.has(key)) return { error: `prepared.${key} is not a field a new form can carry. A form is only created, never edited.` };
		if (src[key] === void 0 || src[key] === null || src[key] === "") continue;
		if (typeof src[key] !== "string") return { error: `prepared.${key} has to be text, the way a dry run returns it.` };
		payload[key] = src[key];
	}
	if (!payload.name || !payload.questions || !payload.privacy_policy || !payload.follow_up_action_url || !payload.locale) return { error: "A prepared form needs a name, questions, a privacy policy, a follow-up address and a locale." };
	let questions;
	let privacy;
	try {
		questions = JSON.parse(payload.questions);
		privacy = JSON.parse(payload.privacy_policy);
	} catch {
		return { error: "The questions or the privacy policy could not be read." };
	}
	if (!Array.isArray(questions) || questions.length === 0) return { error: "A prepared form needs at least one question." };
	if (!privacy?.url || !/^https?:\/\//i.test(String(privacy.url))) return { error: "A prepared form needs a privacy policy URL." };
	if (!/^[A-Z]{2}_[A-Z]{2}$/.test(payload.locale)) return { error: "locale looks like EN_US." };
	return { payload };
}
/** What to do when the system user is not assigned the Page. */
function notAssignedHelp(clientName) {
	return `the CRM's Meta login (our system user) is not assigned to ${clientName}'s Facebook Page. In Meta Business Settings go to Users, then System users, pick ours, click Assign assets, choose Pages, tick ${clientName}'s Page, turn on full control (Manage Page) and save. Then try again.`;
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
	if (!token) return json({ error: "META_ACCESS_TOKEN is not set on this project." }, 500);
	const supabaseUrl = Deno.env.get("SUPABASE_URL");
	const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
	const db = {
		apikey: serviceKey,
		Authorization: `Bearer ${serviceKey}`
	};
	let body;
	try {
		body = await req.json();
	} catch {
		return json({ error: "Expected a JSON body." }, 400);
	}
	const clientId = String(body.client_id || "").trim();
	if (!clientId) return json({ error: "client_id is required." }, 400);
	const action = body.action || "list";
	try {
		const client = await fetch(`${supabaseUrl}/rest/v1/clients?id=eq.${encodeURIComponent(clientId)}&select=id,name,meta_page_id,meta_ad_account_id,privacy_policy_url,website_url`, { headers: db }).then((r) => r.json()).then((rows) => rows?.[0]);
		if (!client) return json({ error: "That client was not found." }, 400);
		if (action === "leads") {
			const pageTok = client.meta_page_id ? await pageToken(client.meta_page_id, token) : {
				token,
				page: false
			};
			let ghlAccess = {
				enabled: false,
				reason: "no_location_token"
			};
			try {
				ghlAccess = await loadGhlAccess({
					supabaseUrl,
					serviceHeaders: db,
					clientId: client.id,
					agencyToken: Deno.env.get("GHL_AGENCY_TOKEN") || ""
				});
			} catch {
				ghlAccess = {
					enabled: false,
					reason: "no_location_token"
				};
			}
			const out = await readFormLeads({
				client,
				formId: body.form_id,
				since: body.since,
				until: body.until,
				limit: body.limit,
				channel: body.channel,
				includeWebsite: body.include_website,
				userToken: token,
				pageToken: pageTok.page ? pageTok.token : token,
				ghlAccess
			});
			if (out.status !== 200) console.error("lead-forms leads refused", client.name, String(body.form_id || "").replace(/\D/g, ""), out.status);
			return json(out.body, out.status);
		}
		if (!client.meta_page_id) return json({ error: `${client.name} has no Facebook Page ID set. Instant forms live on the Page, so there is nowhere to put one yet.` }, 400);
		const { token: pToken, page: hasPageToken, tasks: pageTasks } = await pageToken(client.meta_page_id, token);
		if (action === "list") {
			const res = await fetch(`${GRAPH}/${client.meta_page_id}/leadgen_forms?fields=id,name,status,locale,leads_count,expired_leads_count,created_time,questions{type,key,label,options},privacy_policy_url,thank_you_page,follow_up_action_url,is_optimized_for_quality,question_page_custom_headline,context_card{title,style,content,button_text}&limit=50&access_token=${encodeURIComponent(pToken)}`);
			const found = await res.json();
			if (!res.ok) return json({ error: found?.error?.message || `Meta returned ${res.status}` }, 502);
			return json({
				forms: found.data || [],
				page_access: hasPageToken,
				page_tasks: pageTasks ?? null,
				lead_terms_accepted: await leadTermsAccepted(client.meta_page_id, pToken)
			});
		}
		if (action === "archive") {
			const formId = String(body.form_id || "").trim();
			if (!/^\d{5,30}$/.test(formId)) return json({ error: "That is not a form id." }, 400);
			const look = await fetch(`${GRAPH}/${formId}?fields=id,name,status,page&access_token=${encodeURIComponent(pToken)}`);
			const found = await look.json().catch(() => null);
			if (!look.ok || !found?.id) return json({ error: `Could not find that form on Meta: ${found?.error?.message || `Meta returned ${look.status}`}` }, 502);
			if (found.page?.id && String(found.page.id) !== String(client.meta_page_id)) return json({ error: `That form is not on ${client.name}'s Facebook Page, so it was left alone.` }, 400);
			if (String(found.status || "").toUpperCase() === "ARCHIVED") return json({
				ok: true,
				form_id: formId,
				name: found.name,
				already: true
			});
			const res = await fetch(`${GRAPH}/${formId}`, {
				method: "POST",
				headers: { "Content-Type": "application/x-www-form-urlencoded" },
				body: new URLSearchParams({
					status: "ARCHIVED",
					access_token: pToken
				})
			});
			const done = await res.json().catch(() => null);
			if (!res.ok || done?.success === false || done?.error) {
				const e = done?.error || {};
				console.error("lead-forms archive refused", client.name, formId, JSON.stringify({
					code: e.code,
					subcode: e.error_subcode,
					msg: e.message
				}));
				return json({ error: `Could not delete the form: ${e.error_user_msg || e.message || `Meta returned ${res.status}`}` }, 502);
			}
			return json({
				ok: true,
				form_id: formId,
				name: found.name
			});
		}
		if (action === "inspect") {
			const formId = String(body.form_id || "").trim();
			if (!/^\d{5,30}$/.test(formId)) return json({ error: "That is not a form id." }, 400);
			const read = async (fields) => {
				return (await fetch(`${GRAPH}/${formId}?fields=${encodeURIComponent(fields)}&access_token=${encodeURIComponent(pToken)}`)).json().catch(() => null);
			};
			const withCover = await read("id,name,status,created_time,context_card{id,title,style,button_text,cover_photo{id,images}}");
			return json({
				ok: true,
				form: (withCover?.error ? await read("id,name,status,created_time,context_card{id,title,style,button_text}") : null) || withCover,
				cover_read_error: withCover?.error?.message || null
			});
		}
		if (action === "create_prepared") {
			const prepared = preparedFields(body.prepared);
			if (prepared.error || !prepared.payload) return json({ error: prepared.error }, 400);
			const payload = prepared.payload;
			const form = new URLSearchParams(payload);
			form.set("access_token", pToken);
			const res = await fetch(`${GRAPH}/${client.meta_page_id}/leadgen_forms`, {
				method: "POST",
				headers: { "Content-Type": "application/x-www-form-urlencoded" },
				body: form
			});
			const made = await res.json();
			if (!res.ok || !made?.id) {
				const detail = made?.error?.error_user_msg || made?.error?.message || `Meta returned ${res.status}`;
				const metaError = made?.error ? {
					code: made.error.code ?? null,
					subcode: made.error.error_subcode ?? null,
					type: made.error.type ?? null,
					title: made.error.error_user_title ?? null,
					user_msg: made.error.error_user_msg ?? null,
					fbtrace_id: made.error.fbtrace_id ?? null
				} : null;
				console.error("lead-forms create_prepared refused", client.name, JSON.stringify(metaError));
				const permission = Number(made?.error?.code) === 200 || /permission/i.test(String(detail));
				if (permission && !hasPageToken) return json({
					error: `Could not create the form: ${notAssignedHelp(client.name)}`,
					page_access: false,
					meta_error: metaError
				}, 502);
				if (permission && await leadTermsAccepted(client.meta_page_id, pToken) === false) return json({
					error: `Could not create the form: ${leadTermsHelp(client.name, client.meta_page_id)}`,
					lead_terms_accepted: false,
					meta_error: metaError
				}, 502);
				return json({
					error: `Could not create the form: ${detail}`,
					meta_error: metaError
				}, 502);
			}
			return json({
				ok: true,
				form_id: made.id,
				name: payload.name,
				with_cover: false,
				cover_dropped: false
			});
		}
		if (action !== "create") return json({ error: `Unknown action "${action}".` }, 400);
		const questions = buildQuestions(body.questions);
		if (questions.length === 0) return json({ error: "A form needs at least one question." }, 400);
		const privacyUrl = String(body.privacy_policy_url || client.privacy_policy_url || "").trim();
		if (!privacyUrl) return json({
			error: `Meta requires a privacy policy URL on every instant form. None of the clients here have one on file yet — paste one on the form, or add it to ${client.name}'s Meta card.`,
			needs_privacy_url: true
		}, 400);
		const site = String(body.follow_up_url || client.website_url || "").trim();
		const payload = {
			name: wcName(String(body.form_name || `${client.name} — enquiries`)),
			questions: JSON.stringify(questions),
			privacy_policy: JSON.stringify({
				url: privacyUrl,
				link_text: "Privacy Policy"
			}),
			follow_up_action_url: site || privacyUrl,
			locale: "EN_US",
			is_optimized_for_quality: body.higher_intent === false ? "false" : "true",
			block_display_for_non_targeted_viewer: "false"
		};
		const headline = String(body.headline || "").trim().slice(0, 60);
		if (headline) payload.question_page_custom_headline = headline;
		const card = buildContextCard(body.intro, headline || client.name);
		if (card) payload.context_card = JSON.stringify(card);
		if (body.thank_you_message) payload.thank_you_page = JSON.stringify({
			title: "Thanks — we got it",
			body: String(body.thank_you_message),
			...site ? {
				button_type: "VIEW_WEBSITE",
				button_text: "Visit our website",
				website_url: site
			} : { button_type: "NONE" }
		});
		const cover = body.cover_image ? parseCover(body.cover_image) : null;
		if (body.cover_image && !cover) return json({
			error: "The cover photo has to be a JPEG, PNG or WebP picture.",
			cover_refused: true
		}, 400);
		if (cover && cover.bytes.length > COVER_MAX_BYTES) return json({
			error: "The cover photo is too big to send. Pick a smaller photo.",
			cover_refused: true
		}, 400);
		let coverPhotoId = "";
		if (cover) {
			const up = new FormData();
			up.append("published", "false");
			up.append("access_token", pToken);
			up.append("source", new Blob([cover.bytes], { type: cover.mime }), cover.mime === "image/png" ? "cover.png" : cover.mime === "image/webp" ? "cover.webp" : "cover.jpg");
			const upRes = await fetch(`${GRAPH}/${client.meta_page_id}/photos`, {
				method: "POST",
				body: up
			});
			const upBody = await upRes.json().catch(() => null);
			if (!upRes.ok || !upBody?.id) {
				const e = upBody?.error || {};
				const metaError = {
					code: e.code ?? null,
					subcode: e.error_subcode ?? null,
					type: e.type ?? null,
					title: e.error_user_title ?? null,
					user_msg: e.error_user_msg ?? null,
					fbtrace_id: e.fbtrace_id ?? null,
					step: "photo upload"
				};
				console.error("lead-forms cover upload refused", client.name, JSON.stringify(metaError));
				return json({
					error: `Meta would not take the cover photo onto the Page: ${e.error_user_msg || e.message || `Meta returned ${upRes.status}`}`,
					cover_refused: true,
					meta_error: metaError
				}, 502);
			}
			coverPhotoId = String(upBody.id);
		}
		const form = new URLSearchParams(payload);
		if (coverPhotoId) {
			form.set("cover_photo_id", coverPhotoId);
			if (card) form.set("context_card", JSON.stringify({
				...card,
				cover_photo_id: coverPhotoId
			}));
		}
		form.set("access_token", pToken);
		const res = await fetch(`${GRAPH}/${client.meta_page_id}/leadgen_forms`, {
			method: "POST",
			headers: { "Content-Type": "application/x-www-form-urlencoded" },
			body: form
		});
		const made = await res.json();
		if (!res.ok || !made?.id) {
			const detail = made?.error?.error_user_msg || made?.error?.message || `Meta returned ${res.status}`;
			const metaError = made?.error ? {
				code: made.error.code ?? null,
				subcode: made.error.error_subcode ?? null,
				type: made.error.type ?? null,
				title: made.error.error_user_title ?? null,
				user_msg: made.error.error_user_msg ?? null,
				fbtrace_id: made.error.fbtrace_id ?? null
			} : null;
			console.error("lead-forms create refused", client.name, JSON.stringify(metaError), "cover:", Boolean(cover));
			const permission = Number(made?.error?.code) === 200 || /permission/i.test(String(detail));
			if (permission && !hasPageToken) return json({
				error: `Could not create the form: ${notAssignedHelp(client.name)}`,
				page_access: false,
				cover_refused: false,
				meta_error: metaError
			}, 502);
			if (permission && await leadTermsAccepted(client.meta_page_id, pToken) === false) return json({
				error: `Could not create the form: ${leadTermsHelp(client.name, client.meta_page_id)}`,
				lead_terms_accepted: false,
				cover_refused: false,
				meta_error: metaError
			}, 502);
			return json({
				error: `Could not create the form: ${detail}`,
				cover_refused: Boolean(cover),
				meta_error: metaError
			}, 502);
		}
		let withCover = false;
		if (coverPhotoId) try {
			const got = await (await fetch(`${GRAPH}/${made.id}?fields=${encodeURIComponent("context_card{cover_photo{id}}")}&access_token=${encodeURIComponent(pToken)}`)).json();
			withCover = Boolean(got?.context_card?.cover_photo?.id);
		} catch {
			withCover = false;
		}
		return json({
			ok: true,
			form_id: made.id,
			name: payload.name,
			with_cover: withCover,
			cover_dropped: Boolean(coverPhotoId) && !withCover
		});
	} catch (err) {
		return json({ error: String(err instanceof Error ? err.message : err) }, 500);
	}
});
//#endregion
export { leadTermsHelp, notAssignedHelp };
