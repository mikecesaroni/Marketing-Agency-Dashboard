import { createClient } from "npm:@supabase/supabase-js@2";
import { accountConnectedSlack, adsPublishedSlack, alertKeys, alertsSlack, briefHtml, briefSlack, briefSubject, briefText, buildBrief, buildWeeklyStatus, clientAddedSlack, diffAlerts, driveLinkedSlack, fetchStatusRows, fetchWeeklyRows, formSubmittedSlack, liveClientIds, mediaUploadedSlack, onboardingTasksSlack, payPerLeadFromRows, revenueSince, statusFromRows, taskAssignedSlack, taskDoneSlack, weeklyText } from "https://cdn.jsdelivr.net/gh/mikecesaroni/Marketing-Agency-Dashboard@4bf915a426b68e86238de6b5c8bbe9c24859ff3c/supabase/functions/team-digest/model.js";
//#region src/lib/adSlack.js
/** An https address Slack can fetch. Anything else is left out of the post. */
function slackHttps(url) {
	const u = String(url || "").trim();
	if (!u.startsWith("https://") || u.length > 3e3 || /[\s<>|]/.test(u)) return "";
	try {
		return new URL(u).protocol === "https:" ? u : "";
	} catch {
		return "";
	}
}
/** A picture Slack's image block will accept: https, and a png, jpeg or gif when the address says. */
function slackImageUrl(url) {
	const u = slackHttps(url);
	if (!u) return "";
	const ext = u.split("?")[0].split("#")[0].match(/\.([a-z0-9]{1,5})$/i);
	if (!ext || /^(png|jpe?g|gif|webp)$/i.test(ext[1]) || /^\d+$/.test(ext[1])) return u;
	return "";
}
/** The public address of a file in the client-files bucket. */
function publicFileUrl(supabaseUrl, path) {
	const base = String(supabaseUrl || "").replace(/\/$/, "");
	const file = String(path || "").trim();
	if (!base.startsWith("https://") || !file || file.startsWith("drive:") || file.includes("..")) return "";
	return slackHttps(`${base}/storage/v1/object/public/client-files/${file.split("/").map(encodeURIComponent).join("/")}`);
}
/** Prefer a png or jpeg. A webp is kept only when it is the only picture. */
function bestImage(images) {
	if (!images) return "";
	if (typeof images === "string") return slackImageUrl(images);
	const urls = [
		"feed",
		"square",
		"story"
	].map((key) => slackImageUrl(images[key])).filter(Boolean);
	return urls.find((url) => /\.(png|jpe?g|gif)(\?|#|$)/i.test(url)) || urls[0] || "";
}
const by = (rows, key) => {
	const map = /* @__PURE__ */ new Map();
	for (const row of rows || []) {
		const id = String(row?.[key] ?? "").trim();
		if (id && !map.has(id)) map.set(id, row);
	}
	return map;
};
/**
* Fills picture and copy from rows the CRM already stored. Nothing here
* calls Meta. A field the caller already has is kept.
*
* published: published_ads rows. saved: saved_ads. files: client_files.
* videos: ad_videos rows, with thumb_url, storage_path and copy.
*/
function decorateAds(ads, { published = [], saved = [], files = [], videos = [], supabaseUrl = "", clientName = "", accountId = "" } = {}) {
	const publishedById = by(published, "ad_id");
	const savedByStamp = by(saved, "stamp");
	const videoById = by(videos, "meta_video_id");
	const pictures = /* @__PURE__ */ new Map();
	for (const file of files || []) {
		const path = String(file?.storage_path || "");
		const match = path.match(/\/(\d+)-(\w+)\.(png|jpe?g|gif|webp)$/i);
		if (!match) continue;
		const url = publicFileUrl(supabaseUrl, path);
		if (!url) continue;
		if (!pictures.has(match[1])) pictures.set(match[1], {});
		pictures.get(match[1])[match[2].toLowerCase()] = url;
	}
	return (Array.isArray(ads) ? ads : []).filter(Boolean).map((ad) => {
		const pub = publishedById.get(String(ad.adId || ad.ad_id || "")) || {};
		const stamp = String(pub.stamp || ad.stamp || "");
		const video = videoById.get(String(pub.video_id || ad.video_id || "")) || {};
		const copy = video.copy && typeof video.copy === "object" ? video.copy : {};
		const row = stamp ? savedByStamp.get(stamp) || {} : {};
		const image = slackImageUrl(ad.imageUrl || ad.image_url) || bestImage(pictures.get(stamp)) || slackImageUrl(video.thumb_url);
		const file = video.storage_path ? publicFileUrl(supabaseUrl, video.storage_path) : "";
		const videoUrl = slackHttps(ad.videoUrl || ad.video_url) || file;
		const isVideo = Boolean(ad.video || ad.kind === "video" || pub.video_id || ad.video_id || video.meta_video_id);
		return {
			...ad,
			name: ad.name || ad.ad_name || pub.ad_name || ad.adId || ad.ad_id || "an ad",
			ad_name: ad.ad_name || ad.name || pub.ad_name || null,
			client: ad.client || clientName,
			adset: ad.adset || ad.adset_name || pub.adset_name || "",
			adset_name: ad.adset_name || ad.adset || pub.adset_name || "",
			primary_text: ad.primary_text || ad.primaryText || row.primary_text || copy.primary_text || "",
			primaryText: ad.primaryText || ad.primary_text || row.primary_text || copy.primary_text || "",
			headline: ad.headline || row.headline || copy.headline || "",
			image_url: image,
			imageUrl: image,
			video_url: isVideo ? videoUrl : "",
			videoUrl: isVideo ? videoUrl : "",
			video_id: ad.video_id || pub.video_id || video.meta_video_id || null,
			ad_id: ad.ad_id || ad.adId || pub.ad_id || "",
			adId: ad.adId || ad.ad_id || pub.ad_id || "",
			ad_account_id: ad.ad_account_id || ad.accountId || pub.ad_account_id || accountId || "",
			accountId: ad.accountId || ad.ad_account_id || pub.ad_account_id || accountId || "",
			campaign_name: ad.campaign_name
		};
	});
}
/**
* The same fill, read from the CRM. A failure throws so the caller can post
* the names it already has. No Meta call.
*/
async function storedCreatives({ supabase, supabaseUrl = "", clientId, clientName = "", accountId = "", ads = [] }) {
	const list = (Array.isArray(ads) ? ads : []).filter(Boolean);
	const ids = [...new Set(list.map((ad) => String(ad.adId || ad.ad_id || "").trim()).filter(Boolean))];
	if (!ids.length) return decorateAds(list, {
		supabaseUrl,
		clientName,
		accountId
	});
	const published = await supabase.from("published_ads").select("ad_id, ad_name, stamp, video_id, adset_name, ad_account_id").eq("client_id", clientId).in("ad_id", ids);
	if (published.error) throw new Error(published.error.message);
	const rows = published.data || [];
	const stamps = [...new Set(rows.map((row) => String(row.stamp || "").trim()).filter(Boolean))];
	const videoIds = [...new Set(rows.map((row) => String(row.video_id || "").trim()).filter(Boolean))];
	const [saved, files, clips] = await Promise.all([
		stamps.length ? supabase.from("saved_ads").select("stamp, primary_text, headline").eq("client_id", clientId).in("stamp", stamps) : Promise.resolve({
			data: [],
			error: null
		}),
		stamps.length ? supabase.from("client_files").select("storage_path").eq("client_id", clientId) : Promise.resolve({
			data: [],
			error: null
		}),
		videoIds.length ? supabase.from("ad_videos").select("meta_video_id, thumb_url, storage_path, copy").eq("client_id", clientId).in("meta_video_id", videoIds) : Promise.resolve({
			data: [],
			error: null
		})
	]);
	for (const result of [
		saved,
		files,
		clips
	]) if (result.error) throw new Error(result.error.message);
	return decorateAds(list, {
		published: rows,
		saved: saved.data || [],
		files: files.data || [],
		videos: clips.data || [],
		supabaseUrl,
		clientName,
		accountId
	});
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
//#region supabase/functions/team-digest/index.ts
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
const ZONE = "America/New_York";
function eastern(d = /* @__PURE__ */ new Date()) {
	const day = d.toLocaleDateString("en-CA", { timeZone: ZONE });
	return {
		day,
		hour: Number(d.toLocaleString("en-US", {
			timeZone: ZONE,
			hour: "numeric",
			hour12: false
		}).replace(/\D/g, "")) % 24,
		dow: (/* @__PURE__ */ new Date(`${day}T12:00:00Z`)).getUTCDay()
	};
}
const QUIET_FROM = 21;
const QUIET_TO = 7;
const callerCheck = createCallerGuard({
	env: (name) => Deno.env.get(name) || "",
	cron: true
});
Deno.serve(async (req) => {
	if (req.method === "OPTIONS") return json({}, 200);
	if (req.method !== "POST") return json({ error: "POST only" }, 405);
	const supabaseUrl = Deno.env.get("SUPABASE_URL");
	const supabase = createClient(supabaseUrl, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"), { auth: {
		persistSession: false,
		autoRefreshToken: false
	} });
	const apiKey = Deno.env.get("RESEND_API_KEY") || "";
	const from = Deno.env.get("REPORT_FROM") || "";
	const canEmail = Boolean(apiKey && from);
	const agencyName = Deno.env.get("REPORT_AGENCY_NAME") || "The Working Class Marketing";
	const appUrl = (Deno.env.get("APP_URL") || "https://marketing-agency-dashboard.netlify.app").replace(/\/$/, "");
	let body = {};
	try {
		body = await req.json();
	} catch {}
	const action = body.action || "brief";
	if (action !== "form_submitted") {
		const caller = await callerCheck(req);
		if (!caller.ok) return json({
			error: caller.error,
			reason: caller.reason,
			...caller.auth_status ? { auth_status: caller.auth_status } : {}
		}, caller.status);
	}
	const slackUrl = async () => {
		const { data } = await supabase.rpc("slack_webhook");
		return typeof data === "string" ? data : "";
	};
	const postSlack = async (url, message) => {
		const res = await fetch(url, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(message)
		});
		const text = await res.text();
		if (!res.ok) throw new Error(`Slack returned ${res.status}: ${text.slice(0, 200)}`);
	};
	const recipients = async () => {
		const { data } = await supabase.from("app_settings").select("value").eq("key", "team_brief_emails").maybeSingle();
		return String(data?.value || "").split(/[,\s;]+/).map((s) => s.trim().toLowerCase()).filter((s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s));
	};
	const sendEmail = async ({ to, subject, html, text }) => {
		const res = await fetch("https://api.resend.com/emails", {
			method: "POST",
			headers: {
				Authorization: `Bearer ${apiKey}`,
				"Content-Type": "application/json"
			},
			body: JSON.stringify({
				from,
				to,
				subject,
				html,
				text,
				...Deno.env.get("REPORT_REPLY_TO") ? { reply_to: Deno.env.get("REPORT_REPLY_TO") } : {}
			})
		});
		const payload = await res.json().catch(() => ({}));
		if (!res.ok) throw new Error(payload?.message || `Resend returned ${res.status}`);
		return payload?.id || "";
	};
	const record = (row) => supabase.from("team_digests").insert(row);
	try {
		const { day, hour, dow } = eastern();
		if (action === "status") {
			const [{ data: last }, url, to] = await Promise.all([
				supabase.from("team_digests").select("day, kind, status, reason, slack_status, email_status, recipients, subject, created_at").order("created_at", { ascending: false }).limit(12),
				slackUrl(),
				recipients()
			]);
			return json({
				day,
				slack: Boolean(url),
				email: canEmail,
				recipients: to,
				schedule: {
					brief: "every morning at 7am Eastern",
					alerts: "every 15 minutes, 7am to 9pm Eastern, only when something is new"
				},
				log: last || []
			});
		}
		if (action === "test_slack") {
			const url = await slackUrl();
			if (!url) return json({ error: "Slack is not connected yet. Paste the channel’s incoming webhook URL on the Weekly status page." }, 400);
			await postSlack(url, {
				text: "The CRM is connected to this channel.",
				blocks: [{
					type: "section",
					text: {
						type: "mrkdwn",
						text: `:white_check_mark: *The CRM is connected to this channel.*\nMorning briefs land here every day at 7am Eastern. Alerts come the moment they appear (an ad account disabled, ads gone quiet, a new edit dropped in, ten days without an ad) and once when the ads are back. Nothing between 9pm and 7am.`
					}
				}, {
					type: "context",
					elements: [{
						type: "mrkdwn",
						text: `<${appUrl}/weekly|Weekly status> · <${appUrl}/status|Client tiers>`
					}]
				}]
			});
			await record({
				day,
				kind: "test",
				status: "sent",
				slack_status: "sent",
				subject: "Connection test"
			});
			return json({ ok: true });
		}
		const caller = async () => {
			const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
			if (!token) return "";
			const { data: who } = await supabase.auth.getUser(token).catch(() => ({ data: null }));
			const user = who?.user;
			if (!user) return "";
			const { data: profile } = await supabase.from("profiles").select("name").eq("user_id", user.id).maybeSingle();
			return profile?.name || user.email || "";
		};
		const announce = async (kind, subject, message, extra = {}) => {
			const { data: already } = await supabase.from("team_digests").select("id").eq("kind", kind).eq("subject", subject).limit(1);
			if (already?.length) return json({
				day,
				skipped: "already announced"
			});
			const url = await slackUrl();
			let posted = false;
			let error = "";
			if (url) try {
				await postSlack(url, message);
				posted = true;
			} catch (err) {
				error = err instanceof Error ? err.message : String(err);
			}
			const { error: recErr } = await record({
				day,
				kind,
				status: posted ? "sent" : url ? "failed" : "ready",
				reason: posted ? null : url ? error : "Slack is not connected",
				slack_status: posted ? "sent" : url ? "failed" : "off",
				subject,
				model: {
					text: message.text,
					...extra
				}
			});
			return json({
				day,
				posted,
				text: message.text,
				error: error || void 0,
				record_error: recErr?.message
			});
		};
		if (action === "client_added") {
			const id = String(body.client_id || "");
			if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ error: "client_id is needed." }, 400);
			const { data: client } = await supabase.from("clients").select("id, name, tier, monthly_fee, setup_fee, meta_ad_account_id").eq("id", id).maybeSingle();
			if (!client) return json({ error: "No such client." }, 404);
			const by = await caller();
			return announce("client", `client:${id}`, clientAddedSlack(client, {
				appUrl,
				by
			}), { by });
		}
		if (action === "account_connected") {
			const id = String(body.client_id || "");
			if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ error: "client_id is needed." }, 400);
			const channel = body.channel === "google" ? "google" : "meta";
			const { data: client } = await supabase.from("clients").select("id, name, meta_ad_account_id, google_ads_customer_id").eq("id", id).maybeSingle();
			if (!client) return json({ error: "No such client." }, 404);
			const accountId = String((channel === "google" ? client.google_ads_customer_id : client.meta_ad_account_id) || "");
			if (!accountId) return json({
				day,
				skipped: "no account on the client"
			});
			let accountName = "";
			if (channel === "meta") {
				const { data: acct } = await supabase.from("meta_ad_accounts").select("name, business_name").eq("ad_account_id", accountId).maybeSingle();
				accountName = acct?.name || acct?.business_name || "";
			}
			const by = await caller();
			return announce("account", `account:${id}:${channel}:${accountId}`, accountConnectedSlack(client, {
				channel,
				account: {
					id: accountId,
					name: accountName
				},
				appUrl,
				by
			}), {
				by,
				channel,
				account: accountId
			});
		}
		if (action === "task_done") {
			const id = String(body.task_id || "");
			if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ error: "task_id is needed." }, 400);
			const { data: task } = await supabase.from("tasks").select("id, title, status, client_id, list_id, completed_at, updated_at").eq("id", id).maybeSingle();
			if (!task) return json({ error: "No such task." }, 404);
			if (task.status !== "done") return json({
				day,
				skipped: "not done"
			});
			const [{ data: client }, { data: list }] = await Promise.all([task.client_id ? supabase.from("clients").select("id, name").eq("id", task.client_id).maybeSingle() : Promise.resolve({ data: null }), task.list_id ? supabase.from("task_lists").select("name").eq("id", task.list_id).maybeSingle() : Promise.resolve({ data: null })]);
			const by = String(body.by || "").trim() || await caller();
			return announce("task", `task:${id}:${String(task.completed_at || task.updated_at || day).slice(0, 19)}`, taskDoneSlack({
				task,
				client,
				list,
				by,
				appUrl
			}), {
				by,
				task: task.title,
				client: client?.name || null
			});
		}
		if (action === "task_assigned") {
			const id = String(body.task_id || "");
			if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ error: "task_id is needed." }, 400);
			const { data: task } = await supabase.from("tasks").select("id, title, status, assignees, client_id, list_id, due_date, created_by").eq("id", id).maybeSingle();
			if (!task) return json({ error: "No such task." }, 404);
			if (task.status === "done") return json({
				day,
				skipped: "already done"
			});
			const by = String(body.by || "").trim() || String(task.created_by || "").trim() || await caller();
			const same = (a, b) => String(a || "").trim().toLowerCase() === String(b || "").trim().toLowerCase();
			const others = (Array.isArray(task.assignees) ? task.assignees : []).map((a) => String(a || "").trim()).filter((a) => a && !same(a, by));
			if (!others.length) return json({
				day,
				skipped: "nobody else on it"
			});
			const subjects = others.map((n) => `task:${id}:assigned:${n.toLowerCase()}`);
			const { data: told } = await supabase.from("team_digests").select("subject").eq("kind", "task").in("subject", subjects);
			const seen = new Set((told || []).map((t) => t.subject));
			const fresh = others.filter((_, i) => !seen.has(subjects[i]));
			if (!fresh.length) return json({
				day,
				skipped: "already announced"
			});
			const [{ data: client }, { data: list }] = await Promise.all([task.client_id ? supabase.from("clients").select("id, name").eq("id", task.client_id).maybeSingle() : Promise.resolve({ data: null }), task.list_id ? supabase.from("task_lists").select("name").eq("id", task.list_id).maybeSingle() : Promise.resolve({ data: null })]);
			const message = taskAssignedSlack({
				task,
				client,
				list,
				by,
				to: fresh,
				appUrl
			});
			const url = await slackUrl();
			let posted = false;
			let error = "";
			if (url) try {
				await postSlack(url, message);
				posted = true;
			} catch (err) {
				error = err instanceof Error ? err.message : String(err);
			}
			const { error: recErr } = await supabase.from("team_digests").insert(fresh.map((n) => ({
				day,
				kind: "task",
				status: posted ? "sent" : url ? "failed" : "ready",
				reason: posted ? null : url ? error : "Slack is not connected",
				slack_status: posted ? "sent" : url ? "failed" : "off",
				subject: `task:${id}:assigned:${n.toLowerCase()}`,
				model: {
					text: message.text,
					by,
					to: n,
					task: task.title
				}
			})));
			return json({
				day,
				posted,
				to: fresh,
				text: message.text,
				error: error || void 0,
				record_error: recErr?.message
			});
		}
		if (action === "onboarding_tasks") {
			const id = String(body.client_id || "");
			if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ error: "client_id is needed." }, 400);
			const ids = (Array.isArray(body.task_ids) ? body.task_ids : []).map((t) => String(t || "").trim()).filter((t) => /^[0-9a-f-]{36}$/i.test(t)).slice(0, 20);
			if (!ids.length) return json({ error: "task_ids is needed." }, 400);
			const [{ data: client }, { data: rows }] = await Promise.all([supabase.from("clients").select("id, name").eq("id", id).maybeSingle(), supabase.from("tasks").select("id, title, status, assignees, due_date, created_by, created_at").eq("client_id", id).in("id", ids).neq("status", "done").order("created_at").order("id")]);
			if (!client) return json({ error: "No such client." }, 404);
			const tasks = rows || [];
			if (!tasks.length) return json({
				day,
				skipped: "no open tasks for those ids"
			});
			const by = String(body.by || "").trim() || String(tasks[0].created_by || "").trim() || await caller();
			const subjectsOf = (t) => (Array.isArray(t.assignees) ? t.assignees : []).map((a) => String(a || "").trim()).filter(Boolean).map((a) => `task:${t.id}:assigned:${a.toLowerCase()}`);
			const all = tasks.flatMap(subjectsOf);
			if (!all.length) return json({
				day,
				skipped: "nobody on them"
			});
			const { data: told } = await supabase.from("team_digests").select("subject").eq("kind", "task").in("subject", all);
			const seen = new Set((told || []).map((t) => t.subject));
			const fresh = tasks.filter((t) => subjectsOf(t).some((s) => !seen.has(s)));
			if (!fresh.length) return json({
				day,
				skipped: "already announced"
			});
			const message = onboardingTasksSlack({
				client,
				tasks: fresh,
				by,
				appUrl
			});
			if (!message) return json({
				day,
				skipped: "nothing to say"
			});
			const url = await slackUrl();
			let posted = false;
			let error = "";
			if (url) try {
				await postSlack(url, message);
				posted = true;
			} catch (err) {
				error = err instanceof Error ? err.message : String(err);
			}
			const { error: recErr } = await supabase.from("team_digests").insert(fresh.flatMap(subjectsOf).filter((s) => !seen.has(s)).map((subject) => ({
				day,
				kind: "task",
				status: posted ? "sent" : url ? "failed" : "ready",
				reason: posted ? null : url ? error : "Slack is not connected",
				slack_status: posted ? "sent" : url ? "failed" : "off",
				subject,
				model: {
					text: message.text,
					by,
					client: client.name,
					onboarding: true
				}
			})));
			return json({
				day,
				posted,
				tasks: fresh.map((t) => t.title),
				text: message.text,
				error: error || void 0,
				record_error: recErr?.message
			});
		}
		if (action === "ads_published") {
			const id = String(body.client_id || "");
			if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ error: "client_id is needed." }, 400);
			const ids = (Array.isArray(body.ad_ids) ? body.ad_ids : []).map((a) => String(a || "").trim()).filter((a) => /^\d{5,30}$/.test(a)).slice(0, 50);
			if (!ids.length) return json({ error: "ad_ids is needed." }, 400);
			const subjects = ids.map((a) => `published:${a}`);
			const { data: told } = await supabase.from("team_digests").select("subject").eq("kind", "publish").in("subject", subjects);
			const seen = new Set((told || []).map((t) => t.subject));
			const freshIds = ids.filter((_, i) => !seen.has(subjects[i]));
			if (!freshIds.length) return json({
				day,
				skipped: "already announced"
			});
			const [{ data: client }, { data: rows }] = await Promise.all([supabase.from("clients").select("id, name, meta_ad_account_id").eq("id", id).maybeSingle(), supabase.from("published_ads").select("ad_id, ad_name, video_id, campaign_name, adset_name, ad_account_id, stamp, published_by, created_at").eq("client_id", id).in("ad_id", freshIds).order("created_at")]);
			if (!client) return json({ error: "No such client." }, 404);
			const recorded = rows || [];
			if (!recorded.length) return json({
				day,
				skipped: "no recorded ads for those ids"
			});
			let ads = recorded;
			try {
				ads = await storedCreatives({
					supabase,
					supabaseUrl,
					clientId: id,
					clientName: client.name,
					accountId: client.meta_ad_account_id || "",
					ads: recorded
				});
			} catch {
				ads = recorded;
			}
			const by = String(body.by || "").trim() || String(ads.find((a) => a.published_by)?.published_by || "").trim() || await caller();
			const message = adsPublishedSlack({
				client,
				ads,
				by,
				appUrl
			});
			if (!message) return json({
				day,
				skipped: "nothing to say"
			});
			const url = await slackUrl();
			let posted = false;
			let error = "";
			if (url) try {
				await postSlack(url, message);
				posted = true;
			} catch (err) {
				error = err instanceof Error ? err.message : String(err);
			}
			const { error: recErr } = await supabase.from("team_digests").insert(ads.map((a) => ({
				day,
				kind: "publish",
				status: posted ? "sent" : url ? "failed" : "ready",
				reason: posted ? null : url ? error : "Slack is not connected",
				slack_status: posted ? "sent" : url ? "failed" : "off",
				subject: `published:${a.ad_id}`,
				model: {
					text: message.text,
					by,
					client: client.name,
					ad: a.ad_name
				}
			})));
			return json({
				day,
				posted,
				ads: ads.length,
				text: message.text,
				error: error || void 0,
				record_error: recErr?.message
			});
		}
		const formsToPost = async (only) => {
			const since = (/* @__PURE__ */ new Date(Date.now() - 3 * 864e5)).toISOString();
			let q = supabase.from("onboarding_links").select("id, client_id, intake_submitted_at, ghl_submitted_at, clients(id, name, archived)");
			q = only ? q.eq("id", only.linkId) : q.or(`intake_submitted_at.gte.${since},ghl_submitted_at.gte.${since}`);
			const { data: links } = await q;
			const items = [];
			for (const l of links || []) {
				const c = l.clients;
				if (!c || c.archived) continue;
				for (const form of ["intake", "ghl"]) {
					const at = form === "intake" ? l.intake_submitted_at : l.ghl_submitted_at;
					if (!at) continue;
					if (only && only.form !== form) continue;
					if (!only && at < since) continue;
					items.push({
						subject: `form:${l.id}:${form}`,
						client: {
							id: c.id,
							name: c.name
						},
						form,
						at
					});
				}
			}
			if (!items.length) return [];
			const { data: done } = await supabase.from("team_digests").select("subject").eq("kind", "form").in("subject", items.map((i) => i.subject));
			const seen = new Set((done || []).map((d) => d.subject));
			const fresh = items.filter((i) => !seen.has(i.subject));
			const intakeIds = [...new Set(fresh.filter((i) => i.form === "intake").map((i) => i.client.id))];
			if (intakeIds.length) {
				const { data: made } = await supabase.from("tasks").select("client_id, assignees").in("client_id", intakeIds).ilike("title", "% Send Video Scripts").neq("status", "done");
				const by = new Map((made || []).map((t) => [t.client_id, Array.isArray(t.assignees) && t.assignees.length ? String(t.assignees[0]) : "Ethan"]));
				for (const it of fresh) if (it.form === "intake" && by.has(it.client.id)) it.task = `${by.get(it.client.id)}: send the video scripts`;
			}
			return fresh;
		};
		const recordThenPost = async (kind, rows, message) => {
			const url = await slackUrl();
			const { data: made, error: recErr } = await supabase.from("team_digests").insert(rows.map((r) => ({
				day,
				kind,
				status: "ready",
				reason: url ? null : "Slack is not connected",
				slack_status: url ? "ready" : "off",
				subject: r.subject,
				model: {
					text: message?.text,
					...r.model
				}
			}))).select("id");
			if (recErr) return {
				posted: false,
				count: rows.length,
				error: `Not recorded, so not posted: ${recErr.message}`
			};
			if (!message || !url) return {
				posted: false,
				count: rows.length
			};
			let posted = false;
			let error = "";
			try {
				await postSlack(url, message);
				posted = true;
			} catch (err) {
				error = err instanceof Error ? err.message : String(err);
			}
			await supabase.from("team_digests").update({
				status: posted ? "sent" : "failed",
				reason: posted ? null : error,
				slack_status: posted ? "sent" : "failed"
			}).in("id", (made || []).map((m) => m.id));
			return {
				posted,
				count: rows.length,
				error: error || void 0
			};
		};
		const postForms = async (items) => {
			if (!items.length) return {
				posted: false,
				count: 0
			};
			return recordThenPost("form", items.map((i) => ({
				subject: i.subject,
				model: {
					client: i.client,
					form: i.form,
					at: i.at,
					task: i.task || null
				}
			})), formSubmittedSlack(items, { appUrl }));
		};
		if (action === "form_submitted") {
			const token = String(body.token || "").trim();
			const form = body.form === "ghl" ? "ghl" : "intake";
			if (!token) return json({ error: "token is needed." }, 400);
			const { data: link } = await supabase.from("onboarding_links").select("id").eq("token", token).eq("revoked", false).maybeSingle();
			if (!link) return json({ error: "No such link." }, 404);
			const items = await formsToPost({
				linkId: link.id,
				form
			});
			if (!items.length) return json({
				day,
				skipped: "nothing new to say"
			});
			return json({
				day,
				...await postForms(items)
			});
		}
		const drivesToPost = async (only) => {
			const since = (/* @__PURE__ */ new Date(Date.now() - 3 * 864e5)).toISOString();
			let q = supabase.from("clients").select("id, name, archived, drive_folder_id, drive_linked_at, drive_linked_by").not("drive_folder_id", "is", null).gte("drive_linked_at", since);
			if (only) q = q.eq("id", only.clientId);
			const { data: rows } = await q;
			const items = (rows || []).filter((c) => !c.archived && c.drive_folder_id).map((c) => ({
				subject: `drive:${c.id}:${c.drive_folder_id}`,
				client: {
					id: c.id,
					name: c.name
				},
				folderId: String(c.drive_folder_id),
				by: String(c.drive_linked_by || ""),
				at: String(c.drive_linked_at || "")
			}));
			if (!items.length) return [];
			const { data: done } = await supabase.from("team_digests").select("subject").eq("kind", "drive").in("subject", items.map((i) => i.subject));
			const seen = new Set((done || []).map((d) => d.subject));
			return items.filter((i) => !seen.has(i.subject));
		};
		const postDrives = async (items) => {
			if (!items.length) return {
				posted: false,
				count: 0
			};
			return recordThenPost("drive", items.map((i) => ({
				subject: i.subject,
				model: {
					client: i.client,
					folder: i.folderId,
					by: i.by,
					at: i.at
				}
			})), driveLinkedSlack(items, { appUrl }));
		};
		if (action === "drive_linked") {
			const clientId = String(body.client_id || "");
			if (!/^[0-9a-f-]{36}$/i.test(clientId)) return json({ error: "client_id is needed." }, 400);
			const items = await drivesToPost({ clientId });
			if (!items.length) return json({
				day,
				skipped: "nothing new to say"
			});
			const by = String(body.by || "").trim() || await caller();
			for (const it of items) if (!it.by) it.by = by;
			return json({
				day,
				...await postDrives(items)
			});
		}
		const mediaToPost = async (only) => {
			const since = (/* @__PURE__ */ new Date(Date.now() - 3 * 864e5)).toISOString();
			let q = supabase.from("media_uploads").select("id, client_id, label, media_type, who, who_kind, created_at, clients(id, name, archived)").eq("status", "uploaded").gte("created_at", since).order("created_at");
			if (only) q = q.eq("client_id", only.clientId);
			const { data: rows } = await q;
			const items = (rows || []).filter((r) => r.clients && !r.clients.archived).map((r) => ({
				subject: `media:${r.id}`,
				client: {
					id: r.clients.id,
					name: r.clients.name
				},
				label: String(r.label || ""),
				type: String(r.media_type || "image"),
				who: String(r.who || ""),
				whoKind: String(r.who_kind || "team"),
				at: String(r.created_at || "")
			}));
			if (!items.length) return [];
			const { data: done } = await supabase.from("team_digests").select("subject").eq("kind", "publish").in("subject", items.map((i) => i.subject));
			const seen = new Set((done || []).map((d) => d.subject));
			return items.filter((i) => !seen.has(i.subject));
		};
		const postMedia = async (items) => {
			if (!items.length) return {
				posted: false,
				count: 0
			};
			return recordThenPost("publish", items.map((i) => ({
				subject: i.subject,
				model: {
					client: i.client,
					label: i.label,
					type: i.type,
					who: i.who,
					who_kind: i.whoKind,
					at: i.at
				}
			})), mediaUploadedSlack(items, { appUrl }));
		};
		if (action === "media_uploaded") {
			const clientId = String(body.client_id || "");
			if (!/^[0-9a-f-]{36}$/i.test(clientId)) return json({ error: "client_id is needed." }, 400);
			const items = await mediaToPost({ clientId });
			if (!items.length) return json({
				day,
				skipped: "nothing new to say"
			});
			return json({
				day,
				...await postMedia(items)
			});
		}
		const statusRaw = await fetchStatusRows(supabase, {
			internalColumn: true,
			day,
			ours: true
		});
		const statusRows = statusFromRows(statusRaw);
		if (action === "alerts") {
			if (!body.force && (hour >= QUIET_FROM || hour < QUIET_TO)) return json({
				day,
				skipped: "quiet hours",
				hour
			});
			const current = alertKeys(statusRows);
			const { data: open } = await supabase.from("team_alerts").select("key, kind, label, client_id, client_name").is("cleared_at", null);
			const diff = diffAlerts(current, open || [], { live: liveClientIds(statusRows) });
			const message = alertsSlack(diff, { appUrl });
			const forms = await formsToPost();
			const drives = await drivesToPost();
			const media = await mediaToPost();
			if (body.dry_run) return json({
				day,
				dry_run: true,
				fresh: diff.fresh,
				cleared: diff.cleared,
				message,
				forms,
				drives,
				media
			});
			const formResult = await postForms(forms);
			const driveResult = await postDrives(drives);
			const mediaResult = await postMedia(media);
			const url = await slackUrl();
			let posted = false;
			let error = "";
			if (message && url) try {
				await postSlack(url, message);
				posted = true;
			} catch (err) {
				error = err instanceof Error ? err.message : String(err);
			}
			const now = (/* @__PURE__ */ new Date()).toISOString();
			if (diff.fresh.length) await supabase.from("team_alerts").upsert(diff.fresh.map((f) => ({
				key: f.key,
				client_id: f.client.id,
				client_name: f.client.name,
				kind: f.kind,
				label: f.label,
				first_seen: now,
				last_seen: now,
				posted_at: posted ? now : null,
				cleared_at: null
			})), { onConflict: "key" });
			if (diff.gone.length) await supabase.from("team_alerts").update({ cleared_at: now }).in("key", diff.gone.map((g) => g.key));
			if (message) await record({
				day,
				kind: "alerts",
				status: posted ? "sent" : url ? "failed" : "ready",
				reason: posted ? null : url ? error : "Slack is not connected",
				slack_status: posted ? "sent" : url ? "failed" : "off",
				subject: message.text,
				model: {
					fresh: diff.fresh,
					cleared: diff.cleared
				}
			});
			return json({
				day,
				fresh: diff.fresh.length,
				cleared: diff.cleared.length,
				posted,
				forms: formResult.count,
				drives: driveResult.count,
				media: mediaResult.count,
				error: error || formResult.error || driveResult.error || mediaResult.error || void 0
			});
		}
		const weekly = body.weekly ?? dow === 1 ? buildWeeklyStatus({
			statusRows,
			...await fetchWeeklyRows(supabase, {
				day,
				weeksBack: body.weeks_back || 0
			})
		}) : null;
		const since = revenueSince(day);
		const [bizRead, leadRead] = await Promise.all([supabase.from("client_business_revenue").select("client_id, month, revenue").gte("month", since), supabase.from("client_revenue_months").select("client_id, month, jobs, revenue").gte("month", since)]);
		const revenue = {
			business: bizRead.error ? [] : bizRead.data || [],
			leads: leadRead.error ? [] : leadRead.data || []
		};
		const model = buildBrief({
			statusRows,
			weekly,
			day,
			appUrl,
			payPerLead: payPerLeadFromRows(statusRaw),
			revenue
		});
		const subject = briefSubject(model);
		const text = briefText(model);
		const html = briefHtml(model, { agencyName });
		const slack = briefSlack(model);
		if (action === "preview") return json({
			day,
			subject,
			text,
			html,
			slack,
			counts: model.counts,
			weekly: weekly ? {
				label: weekly.label,
				totals: weekly.totals,
				text: weeklyText(weekly, { appUrl })
			} : null
		});
		if (action !== "brief") return json({ error: `Unknown action "${action}".` }, 400);
		if (!body.force) {
			if (hour < QUIET_TO) return json({
				day,
				skipped: "before 7am Eastern",
				hour
			});
			const { data: already } = await supabase.from("team_digests").select("id").eq("day", day).eq("kind", "brief").eq("status", "sent").limit(1);
			if (already?.length) return json({
				day,
				skipped: "already sent today"
			});
		}
		const [url, to] = await Promise.all([slackUrl(), recipients()]);
		let slackStatus = url ? "ready" : "off";
		let emailStatus = canEmail && to.length ? "ready" : !to.length ? "off" : "not set up";
		const reasons = [];
		if (body.dry_run) return json({
			day,
			dry_run: true,
			subject,
			slack: slackStatus,
			email: emailStatus,
			recipients: to
		});
		if (url) try {
			await postSlack(url, slack);
			slackStatus = "sent";
		} catch (err) {
			slackStatus = "failed";
			reasons.push(`Slack: ${err instanceof Error ? err.message : String(err)}`);
		}
		if (canEmail && to.length) try {
			await sendEmail({
				to,
				subject,
				html,
				text
			});
			emailStatus = "sent";
		} catch (err) {
			emailStatus = "failed";
			reasons.push(`Email: ${err instanceof Error ? err.message : String(err)}`);
		}
		else if (to.length && !canEmail) reasons.push("Email: add RESEND_API_KEY and REPORT_FROM in Supabase to send the brief by email.");
		const current = alertKeys(statusRows);
		if (current.length) {
			const now = (/* @__PURE__ */ new Date()).toISOString();
			await supabase.from("team_alerts").upsert(current.map((f) => ({
				key: f.key,
				client_id: f.client.id,
				client_name: f.client.name,
				kind: f.kind,
				label: f.label,
				first_seen: now,
				last_seen: now,
				posted_at: now,
				cleared_at: null
			})), {
				onConflict: "key",
				ignoreDuplicates: true
			});
		}
		const status = slackStatus === "sent" || emailStatus === "sent" ? "sent" : slackStatus === "failed" || emailStatus === "failed" ? "failed" : "ready";
		await record({
			day,
			kind: "brief",
			status,
			reason: reasons.join(" ") || (status === "ready" ? "Nowhere to send it yet: connect Slack on the Weekly status page." : null),
			slack_status: slackStatus,
			email_status: emailStatus,
			recipients: to,
			subject,
			model: {
				counts: model.counts,
				weekly: weekly ? {
					label: weekly.label,
					totals: weekly.totals
				} : null
			}
		});
		return json({
			day,
			subject,
			status,
			slack: slackStatus,
			email: emailStatus,
			recipients: to,
			reason: reasons.join(" ") || void 0
		});
	} catch (err) {
		return json({ error: err instanceof Error ? err.message : String(err) }, 500);
	}
});
//#endregion
