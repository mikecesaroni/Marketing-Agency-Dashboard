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
		const client = await fetch(`${supabaseUrl}/rest/v1/clients?id=eq.${encodeURIComponent(clientId)}&select=id,name,meta_page_id,privacy_policy_url,website_url`, { headers: db }).then((r) => r.json()).then((rows) => rows?.[0]);
		if (!client) return json({ error: "That client was not found." }, 400);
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
