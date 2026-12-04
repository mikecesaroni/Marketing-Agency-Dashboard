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
//#region supabase/functions/drive-video-register/index.ts
const GRAPH = "https://graph.facebook.com/v21.0";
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
	const clientId = String(body.client_id || "").trim();
	const fileId = String(body.file_id || "").trim();
	if (!clientId || !fileId) return json({ error: "client_id and file_id are required." }, 400);
	try {
		const client = await fetch(`${supabaseUrl}/rest/v1/clients?id=eq.${encodeURIComponent(clientId)}&select=id,name,meta_ad_account_id,drive_folder_id`, { headers: dbHeaders }).then((r) => r.json()).then((rows) => rows?.[0]);
		if (!client) return json({ error: "That client was not found." }, 400);
		if (!(client.drive_folder_id || "").trim()) return json({ error: `${client.name} has no Drive folder linked.` }, 400);
		const bare = String(client.meta_ad_account_id || "").trim().replace(/^act_/i, "");
		if (!bare) return json({ error: `${client.name} has no Meta ad account connected.` }, 400);
		const account = `act_${bare}`;
		const storagePath = `drive:${fileId}`;
		const existing = await fetch(`${supabaseUrl}/rest/v1/ad_videos?select=*&storage_path=eq.${encodeURIComponent(storagePath)}&meta_account_id=eq.${encodeURIComponent(account)}`, { headers: dbHeaders }).then((r) => r.json()).then((rows) => rows?.[0]);
		if (existing?.meta_video_id) return json({
			meta_video_id: existing.meta_video_id,
			meta_account_id: account,
			storage_path: storagePath,
			status: existing.status || "processing",
			already: true
		});
		const grant = await fetch(`${supabaseUrl}/rest/v1/drive_video_grants`, {
			method: "POST",
			headers: {
				...dbHeaders,
				Prefer: "return=representation"
			},
			body: JSON.stringify({
				client_id: clientId,
				drive_file_id: fileId
			})
		}).then((r) => r.json()).then((rows) => rows?.[0]);
		if (!grant?.token) return json({ error: "Could not create a download link for that Drive video." }, 500);
		const fileUrl = `${supabaseUrl}/functions/v1/drive-video?t=${grant.token}`;
		const fileName = String(body.file_name || fileId);
		const form = new URLSearchParams({
			file_url: fileUrl,
			name: `${client.name} — ${fileName}`,
			access_token: token
		});
		const res = await fetch(`${GRAPH}/act_${bare}/advideos`, {
			method: "POST",
			headers: { "Content-Type": "application/x-www-form-urlencoded" },
			body: form
		});
		const out = await res.json();
		if (!res.ok || !out?.id) return json({ error: `Meta would not take that video: ${out?.error?.error_user_msg || out?.error?.message || `Meta returned ${res.status}`}` }, 502);
		await fetch(`${supabaseUrl}/rest/v1/ad_videos?on_conflict=storage_path,meta_account_id`, {
			method: "POST",
			headers: {
				...dbHeaders,
				Prefer: "resolution=merge-duplicates,return=minimal"
			},
			body: JSON.stringify({
				client_id: clientId,
				storage_path: storagePath,
				file_name: fileName,
				meta_account_id: account,
				meta_video_id: out.id,
				status: "processing",
				error: null
			})
		});
		return json({
			meta_video_id: out.id,
			meta_account_id: account,
			storage_path: storagePath,
			status: "processing"
		});
	} catch (err) {
		return json({ error: String(err instanceof Error ? err.message : err) }, 500);
	}
});
//#endregion
