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
//#region supabase/functions/meta-access-check/index.ts
const META_API_VERSION = "v21.0";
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
/**
* Every asset on one edge, paged and bounded.
*
* The bound is not defensive tidiness: an agency with a lot of clients pages
* through several times, and a paging bug on Meta's side must not become an
* unbounded loop inside an Edge Function.
*/
async function allGranted(businessId, edge, fields, token) {
	const found = [];
	let after;
	for (let page = 0; page < 20; page++) {
		const qs = new URLSearchParams({
			fields,
			limit: "100",
			access_token: token,
			...after ? { after } : {}
		});
		const res = await fetch(`https://graph.facebook.com/${META_API_VERSION}/${businessId}/${edge}?${qs}`);
		const body = await res.json();
		if (!res.ok) throw new Error(body?.error?.message || `Meta returned ${res.status} for ${edge}`);
		for (const row of body.data || []) found.push(row);
		after = body.paging?.cursors?.after;
		if (!body.paging?.next || !after) break;
	}
	return found;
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
	const headers = {
		apikey: serviceKey,
		Authorization: `Bearer ${serviceKey}`
	};
	const settingRes = await fetch(`${supabaseUrl}/rest/v1/app_settings?key=eq.meta_business_id&select=value&limit=1`, { headers });
	const businessId = String((await settingRes.json() || [])[0]?.value || "").trim();
	if (!businessId) return json({ error: "No Meta business ID is saved. Add it as app_settings.meta_business_id — it is in Business Settings > Business Info." }, 400);
	const clientsRes = await fetch(`${supabaseUrl}/rest/v1/clients?select=id,name,meta_ad_account_id,meta_page_id&archived=eq.false&is_internal=eq.false&order=name`, { headers });
	if (!clientsRes.ok) return json({
		error: "Could not read clients",
		detail: await clientsRes.text()
	}, 500);
	const clients = await clientsRes.json();
	try {
		const [pages, adAccounts] = await Promise.all([allGranted(businessId, "client_pages", "id,name,permitted_tasks", token), allGranted(businessId, "client_ad_accounts", "id,name,account_status,permitted_tasks", token)]);
		return json({
			business_id: businessId,
			checked_at: (/* @__PURE__ */ new Date()).toISOString(),
			clients,
			pages,
			ad_accounts: adAccounts
		});
	} catch (err) {
		return json({ error: String(err instanceof Error ? err.message : err) }, 502);
	}
});
//#endregion
