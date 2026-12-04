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
"marketing@workingclassgroup.com".split("@")[1];
//#endregion
//#region src/lib/googleAdsId.js
/** Digits only, ten of them, or null. What the API wants and the column holds. */
function cleanCustomerId(value) {
	const digits = String(value || "").replace(/\D/g, "");
	return digits.length === 10 ? digits : null;
}
/**
* A client's OTHER Google Ads accounts (clients.google_ads_extra_customer_ids):
* ten digits each, no repeats, and never the main account again. The same
* rule as extraIdsOf() in the google-daily-sync function, which reads every
* one of them like the main account and files the rows under the client.
*/
function extraCustomerIds(client) {
	const main = cleanCustomerId(client?.google_ads_customer_id);
	const list = Array.isArray(client?.google_ads_extra_customer_ids) ? client.google_ads_extra_customer_ids : [];
	return [...new Set(list.map(cleanCustomerId).filter((id) => id && id !== main))];
}
/** Every Google Ads account a client has, main one first. */
function allCustomerIds(client) {
	const main = cleanCustomerId(client?.google_ads_customer_id);
	return [...main ? [main] : [], ...extraCustomerIds(client)];
}
//#endregion
//#region supabase/functions/google-manage/index.ts
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const DEFAULT_API_VERSION = "v23";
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
const digits = (v) => String(v ?? "").replace(/\D/g, "");
/** Google's int64 fields arrive as strings in REST JSON. */
const num = (v) => Number(v) || 0;
let liveVersion = null;
let cachedToken = null;
async function accessToken() {
	if (cachedToken && cachedToken.expiresAt > Date.now() + 6e4) return cachedToken.token;
	const clientId = Deno.env.get("GOOGLE_ADS_CLIENT_ID");
	const clientSecret = Deno.env.get("GOOGLE_ADS_CLIENT_SECRET");
	const refreshToken = Deno.env.get("GOOGLE_ADS_REFRESH_TOKEN");
	const missing = [
		!clientId && "GOOGLE_ADS_CLIENT_ID",
		!clientSecret && "GOOGLE_ADS_CLIENT_SECRET",
		!refreshToken && "GOOGLE_ADS_REFRESH_TOKEN"
	].filter(Boolean);
	if (missing.length) throw new Error(`Not set on this project: ${missing.join(", ")}. See docs/google-ads.md.`);
	const res = await fetch(TOKEN_URL, {
		method: "POST",
		headers: { "Content-Type": "application/x-www-form-urlencoded" },
		body: new URLSearchParams({
			client_id: clientId,
			client_secret: clientSecret,
			refresh_token: refreshToken,
			grant_type: "refresh_token"
		})
	});
	const body = await res.json().catch(() => ({}));
	if (!res.ok || !body.access_token) throw new Error(`Google refused the refresh token (${body.error_description || body.error || res.status}).`);
	cachedToken = {
		token: body.access_token,
		expiresAt: Date.now() + num(body.expires_in || 3600) * 1e3
	};
	return cachedToken.token;
}
/** The newest API version Google still answers, found once per instance. */
async function apiVersion(token) {
	if (liveVersion) return liveVersion;
	const start = Deno.env.get("GOOGLE_ADS_API_VERSION") || DEFAULT_API_VERSION;
	let n = Number(start.replace(/\D/g, "")) || 23;
	for (let i = 0; i < 8; i++, n++) {
		const v = `v${n}`;
		const res = await fetch(`https://googleads.googleapis.com/${v}/customers:listAccessibleCustomers`, { headers: { Authorization: `Bearer ${token}` } });
		if (res.ok) return liveVersion = v;
		const text = await res.text().catch(() => "");
		if (res.status === 404 || /UNSUPPORTED_VERSION|is deprecated/i.test(text)) continue;
		return liveVersion = v;
	}
	return start;
}
const reachedAs = /* @__PURE__ */ new Map();
const REFUSED = /permission|refused|not found|USER_PERMISSION_DENIED|CUSTOMER_NOT_FOUND/i;
function headersFor(token, login) {
	const headers = {
		Authorization: `Bearer ${token}`,
		"Content-Type": "application/json"
	};
	if (login) headers["login-customer-id"] = login;
	const dev = Deno.env.get("GOOGLE_ADS_DEVELOPER_TOKEN");
	if (dev) headers["developer-token"] = dev;
	return headers;
}
/**
* Runs one request to an account the way that account is reached: as the
* manager, or else as the account itself. A refusal for want of permission
* means Google did nothing, so trying the other way cannot do a thing twice.
*/
async function reaching(customerId, run) {
	const known = reachedAs.get(customerId);
	if (known !== void 0) return run(known);
	const manager = digits(Deno.env.get("GOOGLE_ADS_LOGIN_CUSTOMER_ID"));
	try {
		const out = await run(manager);
		reachedAs.set(customerId, manager);
		return out;
	} catch (err) {
		if (manager === customerId || !REFUSED.test(err instanceof Error ? err.message : String(err))) throw err;
		const out = await run(customerId);
		reachedAs.set(customerId, customerId);
		return out;
	}
}
/** What Google said was wrong, read out of its error body. */
function failure(body, status) {
	const top = body?.error || body?.[0]?.error;
	const parts = (top?.details || []).flatMap((d) => d?.errors || []).map((e) => {
		const code = e?.errorCode ? Object.entries(e.errorCode).map(([k, v]) => `${k}: ${v}`).join(", ") : "";
		return [e?.message, code].filter(Boolean).join(" ");
	}).filter(Boolean);
	return (parts.length ? `${top?.message || "Google Ads refused"}: ${parts.join(" | ")}` : top?.message) || `Google Ads answered ${status}`;
}
async function search(customerId, query, token) {
	const version = await apiVersion(token);
	return reaching(customerId, async (login) => {
		const out = [];
		let pageToken;
		for (let page = 0; page < 20; page++) {
			const res = await fetch(`https://googleads.googleapis.com/${version}/customers/${customerId}/googleAds:search`, {
				method: "POST",
				headers: headersFor(token, login),
				body: JSON.stringify({
					query,
					...pageToken ? { pageToken } : {}
				})
			});
			const body = await res.json().catch(() => null);
			if (!res.ok) throw new Error(failure(body, res.status));
			for (const r of body?.results || []) out.push(r);
			pageToken = body?.nextPageToken;
			if (!pageToken) break;
		}
		return out;
	});
}
/** One kind of change, made (or only checked) by Google. */
async function mutate(customerId, service, operations, token, validateOnly) {
	const version = await apiVersion(token);
	return reaching(customerId, async (login) => {
		const res = await fetch(`https://googleads.googleapis.com/${version}/customers/${customerId}/${service}:mutate`, {
			method: "POST",
			headers: headersFor(token, login),
			body: JSON.stringify({
				operations,
				...validateOnly ? { validateOnly: true } : {}
			})
		});
		const body = await res.json().catch(() => null);
		if (!res.ok) throw new Error(failure(body, res.status));
		return body;
	});
}
const KINDS = {
	SEARCH: "Search",
	PERFORMANCE_MAX: "Performance Max",
	LOCAL_SERVICES: "Local Services",
	DISPLAY: "Display",
	VIDEO: "Video",
	DEMAND_GEN: "Demand Gen",
	SHOPPING: "Shopping"
};
const state = (s) => s === "ENABLED" ? "on" : s === "PAUSED" ? "paused" : String(s || "unknown").toLowerCase();
/** Every campaign in one account that is not removed, with its budget and ad groups. */
async function campaignsOf(customerId, token) {
	const [campaigns, groups] = await Promise.all([search(customerId, "SELECT campaign.id, campaign.name, campaign.status, campaign.advertising_channel_type, campaign.campaign_budget, campaign_budget.amount_micros, campaign_budget.explicitly_shared, campaign_budget.reference_count FROM campaign WHERE campaign.status != 'REMOVED'", token), search(customerId, "SELECT ad_group.id, ad_group.name, ad_group.status, campaign.id FROM ad_group WHERE ad_group.status != 'REMOVED' AND campaign.status != 'REMOVED'", token)]);
	return campaigns.map((r) => ({
		customer_id: customerId,
		id: String(r.campaign?.id || ""),
		name: String(r.campaign?.name || ""),
		kind: KINDS[String(r.campaign?.advertisingChannelType || "")] || String(r.campaign?.advertisingChannelType || ""),
		status: state(r.campaign?.status),
		budget: String(r.campaign?.campaignBudget || ""),
		daily_budget: r.campaignBudget?.amountMicros !== void 0 ? Math.round(num(r.campaignBudget.amountMicros) / 1e4) / 100 : null,
		shared_budget: Boolean(r.campaignBudget?.explicitlyShared) || num(r.campaignBudget?.referenceCount) > 1,
		ad_groups: groups.filter((g) => String(g.campaign?.id) === String(r.campaign?.id)).map((g) => ({
			id: String(g.adGroup?.id || ""),
			name: String(g.adGroup?.name || ""),
			status: state(g.adGroup?.status)
		}))
	}));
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
	const supabaseUrl = Deno.env.get("SUPABASE_URL");
	const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
	let body;
	try {
		body = await req.json();
	} catch {
		return json({ error: "Expected a JSON body." }, 400);
	}
	const action = String(body.action || "");
	const clientId = String(body.client_id || "");
	if (!clientId) return json({ error: "client_id is required." }, 400);
	try {
		const client = (await (await fetch(`${supabaseUrl}/rest/v1/clients?select=id,name,google_ads_customer_id,google_ads_extra_customer_ids&id=eq.${encodeURIComponent(clientId)}`, { headers: {
			apikey: serviceKey,
			Authorization: `Bearer ${serviceKey}`
		} })).json().catch(() => []))?.[0];
		if (!client) return json({ error: "That client was not found." }, 400);
		const accounts = allCustomerIds(client);
		if (!accounts.length) return json({ error: `${client.name} has no Google Ads account connected.` }, 400);
		const token = await accessToken();
		if (action === "overview") {
			const campaigns = (await Promise.all(accounts.map((id) => campaignsOf(id, token)))).flat();
			return json({
				client: client.name,
				accounts,
				campaigns
			});
		}
		const customerId = digits(body.customer_id) || accounts[0];
		if (!accounts.includes(customerId)) return json({ error: `That Google Ads account is not one of ${client.name}'s.` }, 400);
		const validateOnly = body.validate_only === true;
		const done = (extra) => json({
			ok: true,
			customer_id: customerId,
			...validateOnly ? { validated_only: true } : {},
			...extra
		});
		if (action === "set_status") {
			const level = String(body.level || "");
			const objectId = digits(body.object_id);
			const status = String(body.status || "").toUpperCase();
			if (level !== "campaign" && level !== "ad_group") return json({ error: "level must be campaign or ad_group." }, 400);
			if (!objectId) return json({ error: "object_id is required." }, 400);
			if (status !== "ENABLED" && status !== "PAUSED") return json({ error: "status must be ENABLED or PAUSED." }, 400);
			const [service, path] = level === "campaign" ? ["campaigns", "campaigns"] : ["adGroups", "adGroups"];
			await mutate(customerId, service, [{
				update: {
					resourceName: `customers/${customerId}/${path}/${objectId}`,
					status
				},
				updateMask: "status"
			}], token, validateOnly);
			return done({
				level,
				object_id: objectId,
				status
			});
		}
		if (action === "set_budget") {
			const campaignId = digits(body.campaign_id);
			const cents = Math.round(Number(body.daily_budget_cents));
			if (!campaignId) return json({ error: "campaign_id is required." }, 400);
			if (!Number.isFinite(cents) || cents < 100) return json({ error: "daily_budget_cents must be at least 100 (that is $1.00)." }, 400);
			const row = (await search(customerId, `SELECT campaign.id, campaign.campaign_budget, campaign_budget.amount_micros, campaign_budget.explicitly_shared, campaign_budget.reference_count FROM campaign WHERE campaign.id = ${campaignId}`, token))[0];
			const budget = String(row?.campaign?.campaignBudget || "");
			if (!budget) return json({ error: "That campaign was not found in this account, or it has no budget of its own." }, 400);
			if (row?.campaignBudget?.explicitlyShared || num(row?.campaignBudget?.referenceCount) > 1) return json({ error: "That campaign draws on a budget shared with other campaigns. Change it in Google Ads." }, 400);
			const was = Math.round(num(row.campaignBudget?.amountMicros) / 1e4);
			await mutate(customerId, "campaignBudgets", [{
				update: {
					resourceName: budget,
					amountMicros: String(cents * 1e4)
				},
				updateMask: "amount_micros"
			}], token, validateOnly);
			return done({
				campaign_id: campaignId,
				budget,
				was_cents: was,
				daily_budget_cents: cents
			});
		}
		if (action === "add_negative") {
			const campaignId = digits(body.campaign_id);
			const text = String(body.text || "").replace(/\s+/g, " ").trim().toLowerCase();
			const match = String(body.match || "EXACT").toUpperCase();
			if (!campaignId) return json({ error: "campaign_id is required." }, 400);
			if (!text) return json({ error: "text is required: the search term to block." }, 400);
			if (text.length > 80 || text.split(" ").length > 10 || /[,!@%^()={};~`<>?\\|*]/.test(text)) return json({ error: "That is not something Google takes as a keyword: 80 characters and 10 words at most, and no punctuation like , ! @ % ( ) = ; < > ? *" }, 400);
			if (![
				"EXACT",
				"PHRASE",
				"BROAD"
			].includes(match)) return json({ error: "match must be EXACT, PHRASE or BROAD." }, 400);
			const out = await mutate(customerId, "campaignCriteria", [{ create: {
				campaign: `customers/${customerId}/campaigns/${campaignId}`,
				negative: true,
				keyword: {
					text,
					matchType: match
				}
			} }], token, validateOnly);
			return done({
				campaign_id: campaignId,
				text,
				match,
				criterion: String(out?.results?.[0]?.resourceName || "")
			});
		}
		if (action === "remove_negative") {
			const criterion = String(body.criterion || "");
			if (!new RegExp(`^customers/${customerId}/campaignCriteria/\\d+~\\d+$`).test(criterion)) return json({ error: "criterion must be the name Google gave the negative when it was added." }, 400);
			const rows = await search(customerId, `SELECT campaign_criterion.resource_name, campaign_criterion.negative, campaign_criterion.type FROM campaign_criterion WHERE campaign_criterion.resource_name = '${criterion}'`, token);
			if (!rows.length) return json({ error: "That negative is no longer there." }, 400);
			if (!rows[0]?.campaignCriterion?.negative || rows[0]?.campaignCriterion?.type !== "KEYWORD") return json({ error: "That is not a negative keyword, so it is left alone." }, 400);
			await mutate(customerId, "campaignCriteria", [{ remove: criterion }], token, validateOnly);
			return done({
				criterion,
				removed: true
			});
		}
		return json({ error: `Unknown action "${action}".` }, 400);
	} catch (err) {
		return json({ error: err instanceof Error ? err.message : String(err) }, 502);
	}
});
//#endregion
