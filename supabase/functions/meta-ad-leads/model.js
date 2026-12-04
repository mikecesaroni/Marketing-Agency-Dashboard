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
//#region supabase/functions/meta-ad-leads/index.ts
const GRAPH = "https://graph.facebook.com/v21.0";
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
const env = (k) => globalThis.Deno?.env.get(k);
const digits = (v) => String(v ?? "").replace(/\D/g, "");
async function graphGet(path, params, token) {
	const url = new URL(`${GRAPH}/${path}`);
	for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
	url.searchParams.set("access_token", token);
	const res = await fetch(url);
	const body = await res.json().catch(() => null);
	if (!res.ok) {
		const e = body?.error || {};
		const err = new Error(e.message || `Meta returned ${res.status}`);
		err.code = Number(e.code);
		err.subcode = Number(e.error_subcode);
		throw err;
	}
	return body;
}
/** Meta's error for a missing permission, in words, with the fix. */
const LEADS_ACCESS_FIX = "Meta will not hand over lead details to the CRM's token yet. Two things on our side, no client action: (1) regenerate the System User token in Business Settings with leads_retrieval ticked and update META_ACCESS_TOKEN; (2) in Business Settings > Integrations > Leads Access, give the system user access to this Page's leads. Until then, the leads are in Meta's Lead Center on the Page.";
const NAME_KEYS = /* @__PURE__ */ new Set([
	"full_name",
	"first_name",
	"last_name",
	"name"
]);
const PHONE_KEYS = /* @__PURE__ */ new Set([
	"phone_number",
	"phone",
	"mobile_number"
]);
const EMAIL_KEYS = /* @__PURE__ */ new Set(["email", "email_address"]);
/** Meta's field_data into a lead a person can read: who, how to reach them, and the rest as questions. */
function toLead(raw) {
	const fields = raw?.field_data || [];
	let first = "";
	let last = "";
	let name = "";
	let phone = "";
	let email = "";
	const answers = [];
	for (const f of fields) {
		const key = String(f.name || "").toLowerCase();
		const value = (f.values || []).map((v) => String(v ?? "").trim()).filter(Boolean).join(", ");
		if (!value) continue;
		if (key === "first_name") first = value;
		else if (key === "last_name") last = value;
		else if (NAME_KEYS.has(key)) name = value;
		else if (PHONE_KEYS.has(key)) phone = value;
		else if (EMAIL_KEYS.has(key)) email = value;
		else answers.push({
			question: prettyQuestion(key),
			answer: value
		});
	}
	return {
		id: String(raw?.id || ""),
		at: String(raw?.created_time || ""),
		platform: String(raw?.platform || ""),
		form_id: String(raw?.form_id || ""),
		name: name || [first, last].filter(Boolean).join(" "),
		phone,
		email,
		answers
	};
}
/** "what_is_your_zip_code?" into "What is your zip code?" */
function prettyQuestion(key) {
	const s = String(key || "").replace(/_/g, " ").replace(/\s+/g, " ").trim();
	return s ? s.charAt(0).toUpperCase() + s.slice(1) : "";
}
const callerCheck = createCallerGuard({ env: (name) => env(name) || "" });
async function serve(req) {
	if (req.method === "OPTIONS") return json({}, 200);
	const caller = await callerCheck(req);
	if (!caller.ok) return json({
		error: caller.error,
		reason: caller.reason,
		...caller.auth_status ? { auth_status: caller.auth_status } : {}
	}, caller.status);
	const token = env("META_ACCESS_TOKEN");
	if (!token) return json({ error: "META_ACCESS_TOKEN is not set on this project." }, 500);
	const supabaseUrl = env("SUPABASE_URL");
	const serviceKey = env("SUPABASE_SERVICE_ROLE_KEY");
	let body;
	try {
		body = await req.json();
	} catch {
		return json({ error: "Expected a JSON body" }, 400);
	}
	const adId = digits(body.ad_id);
	if (!body.client_id || !adId) return json({ error: "client_id and ad_id are required" }, 400);
	const client = (await (await fetch(`${supabaseUrl}/rest/v1/clients?id=eq.${encodeURIComponent(body.client_id)}&select=id,name,meta_ad_account_id`, { headers: {
		apikey: serviceKey,
		Authorization: `Bearer ${serviceKey}`
	} })).json().catch(() => null))?.[0];
	if (!client) return json({ error: "No such client" }, 404);
	const account = digits(client.meta_ad_account_id);
	if (!account) return json({ error: `${client.name} has no Meta ad account on file.` }, 400);
	try {
		const ad = await graphGet(adId, { fields: "id,name,account_id,effective_status" }, token);
		if (digits(ad?.account_id) !== account) return json({ error: `That ad does not belong to ${client.name}'s ad account.` }, 400);
		const limit = Math.min(Math.max(Number(body.limit) || 50, 1), 200);
		const page = await graphGet(`${adId}/leads`, {
			fields: "id,created_time,field_data,form_id,platform",
			limit: String(limit)
		}, token);
		const leads = (page?.data || []).map(toLead).sort((a, b) => b.at.localeCompare(a.at));
		return json({
			ok: true,
			ad_id: ad.id,
			ad_name: ad.name,
			status: ad.effective_status,
			leads,
			count: leads.length,
			more: Boolean(page?.paging?.next)
		});
	} catch (err) {
		const e = err;
		if ([
			10,
			190,
			200,
			294
		].includes(Number(e.code)) || /permission|leads_retrieval|not authorized/i.test(e.message)) return json({
			error: LEADS_ACCESS_FIX,
			code: "needs_leads_access",
			detail: e.message
		}, 403);
		return json({ error: e.message }, 500);
	}
}
const deno = globalThis.Deno;
if (typeof deno?.serve === "function") deno.serve(serve);
//#endregion
export { prettyQuestion, serve, toLead };
