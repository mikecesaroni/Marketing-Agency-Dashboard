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
//#region supabase/functions/drive-assets/index.ts
const DRIVE = "https://www.googleapis.com/drive/v3";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const SCOPE = "https://www.googleapis.com/auth/drive.readonly";
const BROWSER_RENDERABLE = /* @__PURE__ */ new Set([
	"image/jpeg",
	"image/png",
	"image/webp",
	"image/gif",
	"image/bmp",
	"image/avif"
]);
const RENDER_PX = 2048;
const THUMB_PX = 400;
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
async function asDataUrl(res, contentType) {
	const buf = new Uint8Array(await res.arrayBuffer());
	let s = "";
	for (let i = 0; i < buf.length; i += 32768) s += String.fromCharCode(...buf.subarray(i, i + 32768));
	return json({ data_url: `data:${contentType};base64,${btoa(s)}` });
}
function b64url(bytes) {
	let s = "";
	for (const b of bytes) s += String.fromCharCode(b);
	return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function pemToDer(pem) {
	const body = pem.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
	const bin = atob(body);
	const out = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
	return out;
}
let cached = null;
async function accessToken() {
	if (cached && cached.expiresAt > Date.now() + 6e4) return cached.token;
	const raw = Deno.env.get("GOOGLE_SERVICE_ACCOUNT_JSON");
	if (!raw) throw new Error("GOOGLE_SERVICE_ACCOUNT_JSON is not set on this project. Add it under Project Settings > Edge Functions > Secrets. See docs/google-drive.md.");
	let sa;
	try {
		sa = JSON.parse(raw);
	} catch {
		throw new Error("GOOGLE_SERVICE_ACCOUNT_JSON is not valid JSON. Paste the whole key file as one value.");
	}
	if (!sa.client_email || !sa.private_key) throw new Error("GOOGLE_SERVICE_ACCOUNT_JSON is missing client_email or private_key.");
	const now = Math.floor(Date.now() / 1e3);
	const encode = (o) => b64url(new TextEncoder().encode(JSON.stringify(o)));
	const signingInput = `${encode({
		alg: "RS256",
		typ: "JWT"
	})}.${encode({
		iss: sa.client_email,
		scope: SCOPE,
		aud: TOKEN_URL,
		iat: now,
		exp: now + 3600
	})}`;
	const key = await crypto.subtle.importKey("pkcs8", pemToDer(sa.private_key), {
		name: "RSASSA-PKCS1-v1_5",
		hash: "SHA-256"
	}, false, ["sign"]);
	const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(signingInput));
	const res = await fetch(TOKEN_URL, {
		method: "POST",
		headers: { "Content-Type": "application/x-www-form-urlencoded" },
		body: new URLSearchParams({
			grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
			assertion: `${signingInput}.${b64url(new Uint8Array(sig))}`
		})
	});
	const body = await res.json();
	if (!res.ok || !body.access_token) throw new Error(`Google refused the service account credentials: ${body.error_description || body.error || res.status}`);
	cached = {
		token: body.access_token,
		expiresAt: Date.now() + (body.expires_in || 3600) * 1e3
	};
	return cached.token;
}
async function driveJson(path, params, token) {
	const url = new URL(`${DRIVE}/${path}`);
	for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
	const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
	const body = await res.json();
	if (!res.ok) {
		const msg = body?.error?.message || `Drive returned ${res.status}`;
		if (res.status === 404) throw new Error(`${msg} — share the folder with the CRM service account address shown in the picker (Viewer or Editor both work), or paste the folder link again in case the id is wrong.`);
		throw new Error(msg);
	}
	return body;
}
async function expandFolders(folderIds, token) {
	const ids = [...folderIds];
	const subfolders = [];
	let frontier = [...folderIds];
	for (let level = 0; level < 2 && frontier.length > 0 && ids.length < 60; level++) {
		const found = await driveJson("files", {
			q: `(${frontier.map((id) => `'${id.replace(/'/g, "\\'")}' in parents`).join(" or ")}) and trashed = false and mimeType = 'application/vnd.google-apps.folder'`,
			fields: "files(id,name)",
			pageSize: "100",
			supportsAllDrives: "true",
			includeItemsFromAllDrives: "true"
		}, token);
		frontier = [];
		for (const f of found.files || []) {
			if (!f?.id || ids.includes(f.id)) continue;
			if (String(f.name || "").startsWith("__MACOSX")) continue;
			ids.push(f.id);
			subfolders.push({
				id: f.id,
				name: String(f.name || "")
			});
			frontier.push(f.id);
			if (ids.length >= 60) break;
		}
	}
	return {
		ids,
		subfolders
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
	const supabaseUrl = Deno.env.get("SUPABASE_URL");
	const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
	let body;
	try {
		body = await req.json();
	} catch {
		return json({ error: "Expected a JSON body." }, 400);
	}
	const action = body.action || "list";
	try {
		if (action === "whoami") {
			const raw = Deno.env.get("GOOGLE_SERVICE_ACCOUNT_JSON");
			if (!raw) return json({ error: "GOOGLE_SERVICE_ACCOUNT_JSON is not set on this project. Add it under Project Settings > Edge Functions > Secrets. See docs/google-drive.md." }, 500);
			return json({ client_email: JSON.parse(raw)?.client_email || null });
		}
		const clientId = body.client_id;
		if (!clientId) return json({ error: "client_id is required." }, 400);
		const client = (await (await fetch(`${supabaseUrl}/rest/v1/clients?select=id,name,drive_folder_id,extra_drive_folder_ids&id=eq.${encodeURIComponent(clientId)}`, { headers: {
			apikey: serviceKey,
			Authorization: `Bearer ${serviceKey}`
		} })).json())?.[0];
		if (!client) return json({ error: "That client was not found." }, 400);
		const folderIds = [client.drive_folder_id, ...client.extra_drive_folder_ids || []].map((f) => String(f || "").trim()).filter(Boolean);
		const folderId = folderIds[0] || "";
		if (folderIds.length === 0) return json({
			error: `${client.name} has no Drive folder linked yet.`,
			needs_folder: true
		}, 400);
		const token = await accessToken();
		const expanded = await expandFolders(folderIds, token);
		const allFolderIds = expanded.ids;
		if (action === "list") return json({
			files: ((await driveJson("files", {
				q: `(${allFolderIds.map((id) => `'${id.replace(/'/g, "\\'")}' in parents`).join(" or ")}) and trashed = false and (mimeType contains 'image/' or mimeType contains 'video/' or mimeType = 'application/pdf')`,
				fields: "files(id,name,mimeType,size,createdTime,modifiedTime,thumbnailLink)",
				orderBy: "modifiedTime desc",
				pageSize: "1000",
				supportsAllDrives: "true",
				includeItemsFromAllDrives: "true"
			}, token)).files || []).map((f) => ({
				id: f.id,
				name: f.name,
				mime_type: f.mimeType,
				size: Number(f.size) || null,
				modified_time: f.modifiedTime,
				created_time: f.createdTime,
				has_thumbnail: Boolean(f.thumbnailLink),
				converted: !BROWSER_RENDERABLE.has(String(f.mimeType))
			})),
			folder_id: folderId,
			folder_ids: folderIds,
			subfolders: expanded.subfolders
		});
		if (action === "file") {
			const fileId = String(body.file_id || "").trim();
			if (!fileId) return json({ error: "file_id is required." }, 400);
			const meta = await driveJson(`files/${encodeURIComponent(fileId)}`, {
				fields: "id,name,mimeType,parents,thumbnailLink",
				supportsAllDrives: "true"
			}, token);
			const parents = meta.parents || [];
			if (!parents.some((p) => allFolderIds.includes(p))) return json({
				error: `"${meta.name || fileId}" is not in a Drive folder linked to ${client.name}. ` + (parents.length ? `It sits in ${parents.join(", ")}; this client's folders are ${allFolderIds.join(", ")}.` : "Drive reports no parent folder for it at all, which is what a shortcut or a file in the service account's own Drive looks like.") + " If the picker listed this file, the listing and this check disagree; send this message on.",
				file_parents: parents,
				checked_folders: allFolderIds
			}, 403);
			const kind = String(meta.mimeType || "");
			if (!(kind.startsWith("image/") || kind.startsWith("video/") || kind === "application/pdf")) return json({ error: `"${meta.name}" is not an image, a video or a PDF.` }, 400);
			if (kind.startsWith("video/") && !meta.thumbnailLink) return json({ error: `Drive has no poster frame for "${meta.name}" yet. Try again shortly.` }, 415);
			const unrenderable = !BROWSER_RENDERABLE.has(String(meta.mimeType));
			if (body.thumb || unrenderable || Number(body.size) > 0) if (!meta.thumbnailLink) {
				if (unrenderable) return json({ error: `"${meta.name}" is ${meta.mimeType}, which browsers cannot display, and Drive has no rendered version of it. Re-save it as a JPEG.` }, 415);
			} else {
				const size = Number(body.size) > 0 ? Math.min(2048, Math.round(Number(body.size))) : body.thumb ? THUMB_PX : RENDER_PX;
				const rendered = await fetch(String(meta.thumbnailLink).replace(/=s\d+$/, `=s${size}`));
				if (rendered.ok) {
					if (body.base64) return await asDataUrl(rendered, rendered.headers.get("Content-Type") || "image/jpeg");
					return new Response(rendered.body, { headers: {
						"Content-Type": rendered.headers.get("Content-Type") || "image/jpeg",
						"Cache-Control": "private, max-age=300",
						...CORS
					} });
				}
				if (unrenderable) return json({ error: `Drive could not render "${meta.name}" (${meta.mimeType}) for the browser. Re-save it as a JPEG.` }, 502);
			}
			const bytes = await fetch(`${DRIVE}/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`, { headers: { Authorization: `Bearer ${token}` } });
			if (!bytes.ok) return json({ error: `Drive would not return the file (${bytes.status}).` }, 502);
			if (body.base64) return await asDataUrl(bytes, meta.mimeType);
			return new Response(bytes.body, { headers: {
				"Content-Type": meta.mimeType,
				"Cache-Control": "private, max-age=300",
				...CORS
			} });
		}
		return json({ error: `Unknown action "${action}".` }, 400);
	} catch (err) {
		return json({ error: String(err instanceof Error ? err.message : err) }, 500);
	}
});
//#endregion
