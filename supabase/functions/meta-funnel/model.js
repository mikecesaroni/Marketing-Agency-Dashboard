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
//#region supabase/functions/meta-funnel/index.ts
const GRAPH = `https://graph.facebook.com/v21.0`;
const CORS = {
	"Access-Control-Allow-Origin": "*",
	"Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type"
};
const MIN_DAILY_BUDGET_CENTS = 100;
const PACE_MS = 1500;
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
/**
* The ad account as Meta sees it right now: status, whether it has ever
* spent, whether a payment method is on file. The create path refuses to
* build on anything but an active account, and warns on one that looks
* like a throwaway (never spent, no card), because that is the account Meta
* closes when a burst of activity arrives.
*/
async function readAccountHealth(account, token) {
	let base = {};
	try {
		base = await graphGet(account, { fields: "account_status,disable_reason,amount_spent,created_time,currency" }, token);
	} catch (err) {
		return {
			status: null,
			disable_reason: null,
			amount_spent: null,
			has_funding: null,
			created_time: null,
			error: String(err instanceof Error ? err.message : err)
		};
	}
	let hasFunding = null;
	try {
		const f = await graphGet(account, { fields: "funding_source_details" }, token);
		hasFunding = Boolean(f?.funding_source_details?.id || f?.funding_source_details?.display_string);
	} catch {
		hasFunding = null;
	}
	return {
		status: base.account_status ?? null,
		disable_reason: base.disable_reason ?? null,
		amount_spent: base.amount_spent ?? null,
		currency: base.currency ?? null,
		has_funding: hasFunding,
		created_time: base.created_time ?? null,
		error: null
	};
}
const ACCOUNT_STATUS_WORDS = {
	1: "active",
	2: "disabled by Meta",
	3: "unsettled (unpaid balance)",
	7: "pending risk review",
	8: "pending settlement",
	9: "in grace period",
	100: "pending closure",
	101: "closed"
};
const statusWords = (n) => ACCOUNT_STATUS_WORDS[Number(n)] || `status ${n}`;
const WC_PREFIX = "WC_";
function wcName(name) {
	const clean = String(name ?? "").trim();
	if (!clean || clean.toUpperCase().startsWith(WC_PREFIX)) return clean;
	return `${WC_PREFIX}${clean}`;
}
const RECOMMENDED_SCOPES = [
	"pages_read_engagement",
	"instagram_basic",
	"leads_retrieval"
];
const PAGE_SCOPE_PROBLEM = "the CRM's Meta token can list this Page but not read it. The System User is assigned to the Page; what is missing is the pages_read_engagement permission on the token itself. Regenerate the System User token in Business Settings with pages_read_engagement (and instagram_basic, leads_retrieval) ticked, update the META_ACCESS_TOKEN secret, then run this again. No client action is needed.";
const PAGE_NOT_ASSIGNED = "the System User cannot see this Page. In Business Settings > Users > System users, open the CRM system user, Add assets > Pages, and add it; then generate a new token (a System User token only covers Pages assigned when it was made) and update META_ACCESS_TOKEN. If the Page is the client’s own and does not appear in that list, they have to share it with the business first.";
const IG_NOT_ASSIGNED = "The Instagram account is not assigned to the CRM system user. In Business Settings > Accounts > Instagram accounts, add it (or have the client share it), assign the system user, then run this again.";
/**
* Which of the two Page problems this is, from the token itself: does it
* carry pages_read_engagement, and does /me/accounts list the Page?
*/
async function explainUnreadablePage(pageId, metaSaid, token) {
	let hasScope = true;
	let listed = true;
	try {
		hasScope = ((await graphGet("me/permissions", {}, token)).data || []).some((p) => p.permission === "pages_read_engagement" && p.status === "granted");
		listed = ((await graphGet("me/accounts", {
			fields: "id",
			limit: "200"
		}, token)).data || []).some((p) => String(p.id) === pageId);
	} catch {}
	const said = metaSaid ? ` (Meta said: ${metaSaid})` : "";
	if (!hasScope) return `${PAGE_SCOPE_PROBLEM}${said}`;
	if (!listed) return `${PAGE_NOT_ASSIGNED}${said}`;
	return `the Page could not be read even though the token has pages_read_engagement and lists it.${said}`;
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
function actId(raw) {
	const id = String(raw ?? "").trim();
	return id.startsWith("act_") ? id : `act_${id.replace(/\D/g, "")}`;
}
function graphError(step, body, status) {
	const err = body?.error || {};
	const parts = [err.error_user_title, err.error_user_msg || err.message].filter(Boolean);
	return /* @__PURE__ */ new Error(`${step}: ${parts.length ? parts.join(" - ") : `Meta returned ${status}`}`);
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
		body: form
	});
	const body = await res.json();
	if (!res.ok) throw graphError(step, body, res.status);
	return body;
}
function buildGeo(locations) {
	const geo = {};
	for (const loc of locations || []) if (loc?.type === "city") (geo.cities ||= []).push({
		key: String(loc.key),
		radius: Math.min(50, Math.max(1, Number(loc.radius) || 25)),
		distance_unit: "mile"
	});
	else if (loc?.type === "region") (geo.regions ||= []).push({ key: String(loc.key) });
	else if (loc?.type === "zip") (geo.zips ||= []).push({ key: String(loc.key) });
	else if (loc?.type === "country") (geo.countries ||= []).push(String(loc.country_code || loc.key));
	return geo;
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
	if (String(body.action || "") === "connection_check") try {
		const [perms, pages] = await Promise.all([graphGet("me/permissions", {}, token), graphGet("me/accounts", {
			fields: "id,name",
			limit: "200"
		}, token)]);
		const granted = (perms.data || []).filter((p) => p.status === "granted").map((p) => p.permission);
		const missing = RECOMMENDED_SCOPES.filter((s) => !granted.includes(s));
		return json({
			granted,
			declined: (perms.data || []).filter((p) => p.status !== "granted").map((p) => p.permission),
			missing_recommended: missing,
			pages_in_token: (pages.data || []).map((p) => ({
				id: p.id,
				name: p.name
			})),
			verdict: missing.length ? `The token lists ${(pages.data || []).length} Pages but is missing ${missing.join(", ")}. Regenerate the System User token with those ticked and update META_ACCESS_TOKEN; no client action is needed.` : `The token carries every permission this needs and lists ${(pages.data || []).length} Pages.`
		});
	} catch (err) {
		return json({ error: String(err instanceof Error ? err.message : err) }, 500);
	}
	const clientId = String(body.client_id || "").trim();
	if (!clientId) return json({ error: "client_id is required." }, 400);
	try {
		const client = await fetch(`${supabaseUrl}/rest/v1/clients?id=eq.${encodeURIComponent(clientId)}&select=id,name,meta_ad_account_id,meta_page_id,meta_pixel_id`, { headers: {
			apikey: serviceKey,
			Authorization: `Bearer ${serviceKey}`
		} }).then((r) => r.json()).then((rows) => rows?.[0]);
		if (!client) return json({ error: "That client was not found." }, 400);
		if (!client.meta_ad_account_id) return json({ error: `${client.name} has no Meta ad account set in the CRM.` }, 400);
		const account = actId(client.meta_ad_account_id);
		const action = String(body.action || "list_audiences");
		if (action === "list_audiences") {
			const base = "id,name,subtype,description,approximate_count_lower_bound,delivery_status,operation_status,retention_days,time_created";
			let found;
			try {
				found = await graphGet(`${account}/customaudiences`, {
					fields: `${base},rule`,
					limit: "200"
				}, token);
			} catch {
				found = await graphGet(`${account}/customaudiences`, {
					fields: base,
					limit: "200"
				}, token);
			}
			return json({ audiences: (found.data || []).map((a) => ({
				id: a.id,
				name: a.name,
				subtype: a.subtype || null,
				description: a.description || null,
				size: a.approximate_count_lower_bound ?? null,
				ready: a.delivery_status?.code === 200,
				status: a.delivery_status?.description || a.operation_status?.description || null,
				retention_days: a.retention_days ?? null,
				rule: a.rule ?? null
			})) });
		}
		if (action === "create_audiences") {
			const YEAR = 365 * 86400;
			const HALF_YEAR = 180 * 86400;
			const QUARTER = 90 * 86400;
			const existing = await graphGet(`${account}/customaudiences`, {
				fields: "id,name",
				limit: "200"
			}, token);
			const byName = {};
			for (const a of existing.data || []) byName[String(a.name)] = String(a.id);
			let igId = "";
			let pageReadable = false;
			let pageProblem = "";
			if (client.meta_page_id) {
				let metaSaid = "";
				try {
					const page = await graphGet(String(client.meta_page_id), { fields: "id,name,instagram_business_account" }, token);
					pageReadable = Boolean(page?.name);
					igId = pageReadable ? String(page?.instagram_business_account?.id || "") : "";
				} catch (err) {
					metaSaid = String(err instanceof Error ? err.message : err);
				}
				if (!pageReadable) pageProblem = await explainUnreadablePage(String(client.meta_page_id), metaSaid, token);
			}
			const rule = (type, id, seconds, event) => JSON.stringify({ inclusions: {
				operator: "or",
				rules: [{
					event_sources: [{
						type,
						id: Number(id)
					}],
					retention_seconds: seconds,
					filter: {
						operator: "and",
						filters: [{
							field: "event",
							operator: "eq",
							value: event
						}]
					}
				}]
			} });
			const wanted = [
				{
					name: "FB_Engagers_365D",
					subtype: "ENGAGEMENT",
					needs: client.meta_page_id && pageReadable,
					missing: !client.meta_page_id ? "no Facebook Page on the client" : pageProblem,
					rule: () => rule("page", String(client.meta_page_id), YEAR, "page_engaged"),
					prefill: "Anyone who engaged with the Facebook Page in the last year."
				},
				{
					name: "IG_Engagers_365D",
					subtype: "IG_BUSINESS",
					needs: igId,
					missing: !client.meta_page_id ? "no Facebook Page on the client" : !pageReadable ? pageProblem : "the Page has no Instagram business account linked",
					rule: () => rule("ig_business", igId, YEAR, "ig_business_profile_all"),
					prefill: "Anyone who engaged with the Instagram profile in the last year."
				},
				{
					name: "PageView_180D",
					subtype: "WEBSITE",
					needs: client.meta_pixel_id,
					missing: "no pixel on the client -- this one is built from website visits",
					rule: () => rule("pixel", String(client.meta_pixel_id), HALF_YEAR, "PageView"),
					prefill: "Anyone the pixel saw on the website in the last 180 days."
				},
				{
					name: "Lead_180D",
					subtype: "WEBSITE",
					needs: client.meta_pixel_id,
					missing: "no pixel on the client -- this one is built from the Lead event",
					rule: () => rule("pixel", String(client.meta_pixel_id), HALF_YEAR, "Lead"),
					prefill: "Anyone the pixel recorded a Lead for in the last 180 days."
				},
				{
					name: "FormOpen_90D",
					subtype: "ENGAGEMENT",
					needs: client.meta_page_id && pageReadable,
					missing: !client.meta_page_id ? "no Facebook Page on the client" : pageProblem,
					rule: () => rule("page", String(client.meta_page_id), QUARTER, "lead_generation_opened"),
					prefill: "Anyone who opened an instant form on this Page in the last 90 days."
				},
				{
					name: "FormSubmit_90D",
					subtype: "ENGAGEMENT",
					needs: client.meta_page_id && pageReadable,
					missing: !client.meta_page_id ? "no Facebook Page on the client" : pageProblem,
					rule: () => rule("page", String(client.meta_page_id), QUARTER, "lead_generation_submitted"),
					prefill: "Anyone who submitted an instant form on this Page in the last 90 days."
				}
			];
			const results = [];
			for (const w of wanted) {
				if (byName[w.name]) {
					results.push({
						name: w.name,
						status: "exists",
						id: byName[w.name]
					});
					continue;
				}
				if (!w.needs) {
					results.push({
						name: w.name,
						status: "skipped",
						reason: w.missing
					});
					continue;
				}
				try {
					const made = await graphPost(`${account}/customaudiences`, {
						name: w.name,
						description: w.prefill,
						rule: w.rule(),
						prefill: true
					}, token, `create ${w.name}`);
					results.push({
						name: w.name,
						status: "created",
						id: String(made.id)
					});
					await pause(PACE_MS);
				} catch (err) {
					let reason = String(err instanceof Error ? err.message : err);
					if (w.name === "IG_Engagers_365D" && /2654|permission on event source/i.test(reason)) reason = `${IG_NOT_ASSIGNED} (Meta said: ${reason})`;
					results.push({
						name: w.name,
						status: "failed",
						reason
					});
				}
			}
			return json({
				ok: true,
				page_readable: pageReadable,
				page_problem: pageProblem || null,
				instagram_account: igId || null,
				results,
				created: results.filter((r) => r.status === "created").length,
				note: "A new engagement audience takes Meta up to an hour to populate, and shows as \"not ready\" until it does."
			});
		}
		if (action === "inspect") {
			const health = await readAccountHealth(account, token);
			const [campaigns, adsets, auds] = await Promise.all([
				graphGet(`${account}/campaigns`, {
					fields: "id,name,objective,status,effective_status,daily_budget,lifetime_budget,bid_strategy,created_time",
					limit: "100"
				}, token),
				graphGet(`${account}/adsets`, {
					fields: "id,name,campaign_id,status,effective_status,daily_budget,lifetime_budget,optimization_goal,billing_event,destination_type,promoted_object,targeting,created_time",
					limit: "200"
				}, token),
				graphGet(`${account}/customaudiences`, {
					fields: "id,name",
					limit: "200"
				}, token).catch(() => ({ data: [] }))
			]);
			const audName = {};
			for (const a of auds.data || []) audName[String(a.id)] = a.name;
			const named = (list) => (list || []).map((x) => ({
				id: String(x.id),
				name: audName[String(x.id)] || "(not on this account)"
			}));
			const todayIso = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
			const builtToday = (campaigns.data || []).filter((c) => String(c.name || "").startsWith(WC_PREFIX) && String(c.created_time || "").slice(0, 10) === todayIso).map((c) => c.name);
			return json({
				client: client.name,
				account: health,
				built_today: builtToday,
				campaigns: (campaigns.data || []).map((c) => ({
					id: c.id,
					name: c.name,
					objective: c.objective,
					status: c.effective_status || c.status,
					campaign_budget: c.daily_budget || c.lifetime_budget || null,
					created: c.created_time
				})),
				adsets: (adsets.data || []).map((a) => {
					const t = a.targeting || {};
					return {
						id: a.id,
						name: a.name,
						campaign_id: a.campaign_id,
						status: a.effective_status || a.status,
						daily_budget: a.daily_budget || null,
						optimization_goal: a.optimization_goal,
						destination_type: a.destination_type || null,
						promoted_object: a.promoted_object || null,
						include: named(t.custom_audiences),
						exclude: named(t.excluded_custom_audiences),
						age: [t.age_min ?? null, t.age_max ?? null],
						geo: Object.keys(t.geo_locations || {}).filter((k) => k !== "location_types"),
						advantage_audience: t.targeting_automation?.advantage_audience ?? null,
						created: a.created_time
					};
				})
			});
		}
		if (action === "create_funnel") {
			const plan = Array.isArray(body.adsets) ? body.adsets : [];
			if (plan.length === 0) return json({ error: "adsets is required and must not be empty." }, 400);
			const geo = buildGeo(body.locations || []);
			if (Object.keys(geo).length === 0) return json({ error: "At least one location is required." }, 400);
			const ageMin = Number(body.age_min) || 25;
			const ageMax = Number(body.age_max) || 65;
			const suffix = String(body.name_suffix || (/* @__PURE__ */ new Date()).toISOString().slice(0, 10));
			const goal = String(body.optimization_goal || (client.meta_pixel_id ? "OFFSITE_CONVERSIONS" : "LEAD_GENERATION")).toUpperCase();
			const needsPixel = goal === "OFFSITE_CONVERSIONS";
			if (needsPixel && !client.meta_pixel_id) return json({ error: `${client.name} has no Meta pixel set in the CRM, and an ad set optimising for website leads has to name the pixel that reports them. Set the pixel on the client, or pass optimization_goal: "LEAD_GENERATION" to run instant forms instead.` }, 400);
			if (!needsPixel && !client.meta_page_id) return json({ error: `${client.name} has no Facebook Page set in the CRM, and an instant-form ad set has to name the Page hosting the form. Set the Page on the client first.` }, 400);
			const budgets = body.budget_cents || {};
			const stages = [...new Set(plan.map((a) => String(a.stage || "tof")))];
			for (const stage of stages) {
				const cents = Math.round(Number(budgets[stage]) || 0);
				if (cents < MIN_DAILY_BUDGET_CENTS) return json({ error: `The ${stage === "retarget" ? "retargeting" : "top of funnel"} campaign has a daily budget of ${cents} cents. Meta's minimum is ${MIN_DAILY_BUDGET_CENTS}; a number this low is usually dollars entered where cents were meant.` }, 400);
			}
			for (const spec of plan) {
				const inc = (spec.include || []).map((x) => String(x)).filter(Boolean);
				const exc = (spec.exclude || []).map((x) => String(x)).filter(Boolean);
				const clash = inc.filter((id) => exc.includes(id));
				if (clash.length > 0) return json({ error: `"${spec.name}" has audience ${clash.join(", ")} in both its include and exclude lists. Meta would resolve that by excluding, so it would deliver to nobody and never say why.` }, 400);
			}
			const health = await readAccountHealth(account, token);
			if (health.status !== null && Number(health.status) !== 1) return json({
				error: `Meta reports ${client.name}'s ad account as ${statusWords(health.status)}. Nothing can be built until it is active again. Check Account Quality in Meta Business Support Home.`,
				code: "account_not_active",
				account: health
			}, 409);
			if (Number(health.amount_spent || 0) === 0 && health.has_funding === false && !body.acknowledge_fresh) return json({
				error: `${client.name}'s ad account has never spent and has no payment method on file. Meta closes new accounts that get a burst of activity before any ad has run. Add a card and run one small ad first, or tick "build anyway" to go ahead.`,
				code: "fresh_account",
				account: health
			}, 409);
			if (!body.allow_duplicate) {
				const dupes = ((await graphGet(`${account}/campaigns`, {
					fields: "id,name,created_time",
					limit: "200"
				}, token)).data || []).map((c) => String(c.name || "")).filter((n) => n.startsWith(WC_PREFIX) && n.endsWith(`— ${suffix}`));
				if (dupes.length > 0) return json({
					error: `This funnel was already built today for ${client.name}: ${dupes.join(", ")}. Building again would make a second copy of every campaign and ad set. Open Ads Manager to use the ones that exist, or tick "build a second set" if that is really wanted.`,
					code: "already_built",
					existing: dupes
				}, 409);
			}
			const stageBudget = (stage) => Math.round(Number(budgets[stage]) || 0);
			const campaigns = {};
			const created = [];
			for (const stage of stages) {
				const label = stage === "retarget" ? "Retargeting" : "Top of funnel";
				const name = wcName(`${client.name} — ${label} — ${suffix}`);
				const campaign = await graphPost(`${account}/campaigns`, {
					name,
					objective: "OUTCOME_LEADS",
					status: "PAUSED",
					special_ad_categories: JSON.stringify(body.special_ad_categories || []),
					daily_budget: stageBudget(stage),
					bid_strategy: "LOWEST_COST_WITHOUT_CAP"
				}, token, `create the ${label.toLowerCase()} campaign`);
				campaigns[stage] = {
					id: String(campaign.id),
					name
				};
				created.push({
					kind: "campaign",
					stage,
					id: String(campaign.id),
					name
				});
				await pause(PACE_MS);
			}
			for (const spec of plan) {
				const stage = String(spec.stage || "tof");
				const campaign = campaigns[stage];
				const include = [...new Set((spec.include || []).map((x) => String(x)).filter(Boolean))];
				const exclude = [...new Set((spec.exclude || []).map((x) => String(x)).filter(Boolean))];
				const advantage = spec.advantage_audience === 1 ? 1 : 0;
				const adsetName = wcName(`${spec.name} — ${suffix}`);
				const adset = await graphPost(`${account}/adsets`, {
					name: adsetName,
					campaign_id: campaign.id,
					billing_event: "IMPRESSIONS",
					optimization_goal: goal,
					...needsPixel ? { promoted_object: {
						pixel_id: String(client.meta_pixel_id),
						custom_event_type: "LEAD"
					} } : {
						destination_type: "ON_AD",
						promoted_object: { page_id: String(client.meta_page_id) }
					},
					targeting: {
						geo_locations: geo,
						age_min: ageMin,
						age_max: ageMax,
						...include.length ? { custom_audiences: include.map((id) => ({ id })) } : {},
						...exclude.length ? { excluded_custom_audiences: exclude.map((id) => ({ id })) } : {},
						targeting_automation: { advantage_audience: advantage }
					},
					status: "PAUSED"
				}, token, `create the "${spec.name}" ad set`);
				created.push({
					kind: "adset",
					stage,
					key: spec.key || null,
					id: String(adset.id),
					name: adsetName,
					campaign_id: campaign.id,
					include,
					exclude,
					advantage_audience: advantage
				});
				await pause(PACE_MS);
			}
			return json({
				ok: true,
				created,
				campaigns: Object.entries(campaigns).map(([stage, c]) => ({
					stage,
					...c
				})),
				adsets: created.filter((c) => c.kind === "adset"),
				ads_manager_url: `https://adsmanager.facebook.com/adsmanager/manage/campaigns?act=${account.replace("act_", "")}`,
				note: "Everything was created paused. Publish creatives into these ad sets from the Ad Studio, then switch them on in Ads Manager."
			});
		}
		return json({ error: `Unknown action "${action}".` }, 400);
	} catch (err) {
		return json({ error: String(err instanceof Error ? err.message : err) }, 500);
	}
});
//#endregion
