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
//#region supabase/functions/_shared/report.ts
const LIVE_STATUSES = ["ACTIVE", "WITH_ISSUES"];
function formatDate(date) {
	return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
/**
* Turns ad_daily rows into one row per calendar day.
*
* Gap-filling is the important part. Meta returns nothing for a day with no
* delivery, so plotting the rows as they arrive silently compresses the x-axis:
* a week with three quiet days would draw the same width as a full week, and
* the shape of the trend would be a lie. Missing days are real zeros.
*/
function buildDailySeries(rows, from, to) {
	const byDate = /* @__PURE__ */ new Map();
	for (const r of rows) {
		const d = String(r.date).slice(0, 10);
		const b = byDate.get(d) || {
			date: d,
			spend: 0,
			leads: 0,
			clicks: 0,
			impressions: 0
		};
		b.spend += Number(r.spend) || 0;
		b.leads += Number(r.leads) || 0;
		b.clicks += Number(r.clicks) || 0;
		b.impressions += Number(r.impressions) || 0;
		byDate.set(d, b);
	}
	const out = [];
	const cursor = /* @__PURE__ */ new Date(`${from}T00:00:00`);
	const end = /* @__PURE__ */ new Date(`${to}T00:00:00`);
	while (cursor <= end) {
		const key = formatDate(cursor);
		const b = byDate.get(key) || {
			date: key,
			spend: 0,
			leads: 0,
			clicks: 0,
			impressions: 0
		};
		out.push({
			...b,
			cpl: b.leads > 0 ? b.spend / b.leads : 0,
			ctr: b.impressions > 0 ? b.clicks / b.impressions * 100 : 0
		});
		cursor.setDate(cursor.getDate() + 1);
	}
	return out;
}
function totals(series) {
	const t = series.reduce((a, r) => ({
		spend: a.spend + r.spend,
		leads: a.leads + r.leads,
		clicks: a.clicks + r.clicks,
		impressions: a.impressions + r.impressions
	}), {
		spend: 0,
		leads: 0,
		clicks: 0,
		impressions: 0
	});
	return {
		...t,
		cpl: t.leads > 0 ? t.spend / t.leads : 0,
		ctr: t.impressions > 0 ? t.clicks / t.impressions * 100 : 0
	};
}
/**
* Percentage change against the previous window of the same length.
*
* Returns null rather than 0 when there is nothing to compare against, so the
* UI can stay silent instead of claiming a flat trend it cannot see.
*/
function pctChange(current, previous) {
	if (!previous) return null;
	return (current - previous) / previous * 100;
}
const INK = "#0F172A";
const MUTED = "#64748B";
const LINE = "#E2E8F0";
const BAR = "#2A78D6";
const CHART_H = 120;
const money = (n) => `$${Number(n || 0).toLocaleString("en-US", {
	minimumFractionDigits: 2,
	maximumFractionDigits: 2
})}`;
function validEmail(value) {
	const v = String(value || "").trim();
	return /^[^\s@]+@[^\s@]+\.[A-Za-z]{2,}$/.test(v);
}
/** The calendar month before `today`, which is what a report sent on the 1st covers. */
function reportMonth(today = /* @__PURE__ */ new Date()) {
	const end = new Date(today.getFullYear(), today.getMonth(), 0);
	const start = new Date(end.getFullYear(), end.getMonth(), 1);
	const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
	return {
		from: iso(start),
		to: iso(end),
		key: iso(start),
		label: start.toLocaleDateString("en-US", {
			month: "long",
			year: "numeric"
		}),
		days: end.getDate()
	};
}
/** The month before that, for the comparison figures. */
function previousMonth(month) {
	const [y, m] = month.key.split("-").map(Number);
	return reportMonth(new Date(y, m - 1, 1));
}
/**
* Decides whether a client should get a report at all.
*
* "Live" is read from the ad's status now, not during the month: a client whose
* ads have all stopped does not want a report about a month that has ended, and
* that is the case this rule exists to catch. Every rejection carries a reason
* so the send log says why rather than leaving a silent gap.
*/
function eligibility({ client, intake, rows }) {
	if (client.archived) return {
		ok: false,
		reason: "archived"
	};
	if (client.is_internal) return {
		ok: false,
		reason: "internal business, not a client"
	};
	if (!client.meta_ads_active) return {
		ok: false,
		reason: "Meta ads switched off in the CRM"
	};
	if (rows.reduce((a, r) => a + (Number(r.spend) || 0), 0) <= 0) return {
		ok: false,
		reason: "no Meta spend in the month"
	};
	if (!rows.some((r) => LIVE_STATUSES.includes(r.effective_status))) return {
		ok: false,
		reason: "no live ads — campaigns have stopped"
	};
	const email = intake?.contact_email;
	if (!email) return {
		ok: false,
		reason: "no contact email on the intake form"
	};
	if (!validEmail(email)) return {
		ok: false,
		reason: `contact email is not valid: ${email}`
	};
	return {
		ok: true,
		email: String(email).trim()
	};
}
/** Everything the email needs, worked out once so the HTML is pure formatting. */
function buildReportModel({ client, month, rows, prevRows = [] }) {
	const series = buildDailySeries(rows, month.from, month.to);
	const now = totals(series);
	const prev = previousMonth(month);
	const before = totals(buildDailySeries(prevRows, prev.from, prev.to));
	const byAd = /* @__PURE__ */ new Map();
	for (const r of rows) {
		const a = byAd.get(r.ad_id) || {
			name: r.ad_name || "Untitled ad",
			spend: 0,
			leads: 0
		};
		a.spend += Number(r.spend) || 0;
		a.leads += Number(r.leads) || 0;
		byAd.set(r.ad_id, a);
	}
	const ads = [...byAd.values()].map((a) => ({
		...a,
		cpl: a.leads > 0 ? a.spend / a.leads : 0
	})).sort((x, y) => y.leads - x.leads || x.cpl - y.cpl);
	return {
		client,
		month,
		series,
		totals: now,
		deltas: {
			spend: pctChange(now.spend, before.spend),
			leads: pctChange(now.leads, before.leads),
			cpl: pctChange(now.cpl, before.cpl)
		},
		hadPrevious: before.spend > 0,
		topAds: ads.filter((a) => a.leads > 0).slice(0, 5),
		bestDay: series.reduce((a, r) => r.leads > (a?.leads ?? -1) ? r : a, null)
	};
}
function chartHtml(series) {
	const max = Math.max(...series.map((r) => r.leads), 1);
	const width = Math.max(4, Math.floor(520 / series.length) - 2);
	return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="width:100%;"><tr>${series.map((r) => {
		const h = Math.round(r.leads / max * CHART_H);
		const block = h > 0 ? `<div style="width:${width}px;height:${h}px;background:${BAR};border-radius:2px 2px 0 0;font-size:0;line-height:0;">&nbsp;</div>` : `<div style="width:${width}px;height:1px;background:${LINE};font-size:0;line-height:0;">&nbsp;</div>`;
		const day = Number(r.date.slice(8));
		const label = series.length <= 31 && (day === 1 || day % 7 === 0) ? String(day) : "&nbsp;";
		return `<td valign="bottom" style="padding:0 1px;text-align:center;">${block}<div style="font-size:9px;color:${MUTED};padding-top:4px;">${label}</div></td>`;
	}).join("")}</tr></table>`;
}
function deltaHtml(value, lowerIsBetter = false) {
	if (value == null || !Number.isFinite(value)) return "";
	const up = value > 0;
	const flat = Math.abs(value) < .5;
	const good = flat ? null : lowerIsBetter ? !up : up;
	return `<span style="color:${good === null ? MUTED : good ? "#15803D" : "#B91C1C"};font-size:12px;"> ${flat ? "±" : up ? "▲" : "▼"} ${Math.abs(value).toFixed(0)}%</span>`;
}
function statCell(label, value, delta) {
	return `<td width="33%" style="padding:14px 10px;border:1px solid ${LINE};border-radius:8px;"><div style="font-size:12px;color:${MUTED};">${label}</div><div style="font-size:22px;font-weight:700;color:${INK};padding-top:2px;">${value}${delta}</div></td>`;
}
/**
* The email body.
*
* Text is escaped on the way in: ad names and campaign names come back from
* Meta and end up inside markup, so they are data rather than HTML.
*/
function renderReportHtml(model, { agencyName = "Round Table Management" } = {}) {
	const { client, month, totals, deltas, series, topAds, bestDay, hadPrevious } = model;
	const cpl = totals.cpl > 0 ? money(totals.cpl) : "—";
	const adRows = topAds.map((a, i) => `<tr style="background:${i % 2 ? "#F8FAFC" : "#FFFFFF"};"><td style="padding:8px 10px;font-size:13px;color:${INK};">${esc(a.name)}</td><td align="right" style="padding:8px 10px;font-size:13px;color:${INK};">${a.leads}</td><td align="right" style="padding:8px 10px;font-size:13px;color:${INK};">${money(a.spend)}</td><td align="right" style="padding:8px 10px;font-size:13px;color:${INK};">${a.cpl > 0 ? money(a.cpl) : "—"}</td></tr>`).join("");
	return `<!doctype html><html><body style="margin:0;padding:0;background:#F1F5F9;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#F1F5F9;padding:24px 12px;">
<tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;width:100%;background:#FFFFFF;border-radius:12px;font-family:Arial,Helvetica,sans-serif;">

<tr><td style="padding:28px 28px 8px;">
  <div style="font-size:13px;color:${MUTED};letter-spacing:.4px;text-transform:uppercase;">${esc(month.label)} report</div>
  <div style="font-size:24px;font-weight:700;color:${INK};padding-top:4px;">${esc(client.name)}</div>
</td></tr>

<tr><td style="padding:16px 28px 0;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="6" border="0"><tr>
  ${statCell("Ad spend", money(totals.spend), hadPrevious ? deltaHtml(deltas.spend) : "")}
  ${statCell("Leads", String(totals.leads), hadPrevious ? deltaHtml(deltas.leads) : "")}
  ${statCell("Cost per lead", cpl, hadPrevious ? deltaHtml(deltas.cpl, true) : "")}
  </tr></table>
  ${hadPrevious ? `<div style="font-size:11px;color:${MUTED};padding-top:8px;">Compared with the previous month.</div>` : `<div style="font-size:11px;color:${MUTED};padding-top:8px;">First full month, so there is nothing to compare against yet.</div>`}
</td></tr>

<tr><td style="padding:24px 28px 0;">
  <div style="font-size:15px;font-weight:700;color:${INK};padding-bottom:10px;">Leads by day</div>
  ${chartHtml(series)}
</td></tr>

${topAds.length ? `<tr><td style="padding:24px 28px 0;">
  <div style="font-size:15px;font-weight:700;color:${INK};padding-bottom:8px;">What brought the leads in</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid ${LINE};border-radius:8px;overflow:hidden;">
    <tr style="background:#F1F5F9;">
      <td style="padding:8px 10px;font-size:12px;font-weight:700;color:${INK};">Ad</td>
      <td align="right" style="padding:8px 10px;font-size:12px;font-weight:700;color:${INK};">Leads</td>
      <td align="right" style="padding:8px 10px;font-size:12px;font-weight:700;color:${INK};">Spend</td>
      <td align="right" style="padding:8px 10px;font-size:12px;font-weight:700;color:${INK};">Cost/lead</td>
    </tr>${adRows}
  </table>
</td></tr>` : ""}

${bestDay && bestDay.leads > 0 ? `<tr><td style="padding:20px 28px 0;">
  <div style="padding:12px 14px;background:#EFF6FF;border-radius:8px;font-size:13px;color:${INK};">
    Best day was ${esc((/* @__PURE__ */ new Date(`${bestDay.date}T00:00:00`)).toLocaleDateString("en-US", {
		month: "long",
		day: "numeric"
	}))} with ${bestDay.leads} ${bestDay.leads === 1 ? "lead" : "leads"}.
  </div>
</td></tr>` : ""}

<tr><td style="padding:24px 28px 28px;">
  <div style="border-top:1px solid ${LINE};padding-top:14px;font-size:12px;color:${MUTED};line-height:1.6;">
    Figures cover ${esc(month.label)} and come straight from your Meta ad account.
    Reply to this email with any questions and we'll get straight back to you.
    <div style="padding-top:8px;">— ${esc(agencyName)}</div>
  </div>
</td></tr>

</table></td></tr></table></body></html>`;
}
function renderSubject(model) {
	const { client, month, totals } = model;
	return `${client.name} — ${month.label}: ${totals.leads} ${totals.leads === 1 ? "lead" : "leads"} from ${money(totals.spend)}`;
}
function esc(value) {
	return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
//#endregion
//#region supabase/functions/monthly-report/index.ts
const CORS = {
	"Access-Control-Allow-Origin": "*",
	"Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type"
};
function json(body, status = 200) {
	return new Response(JSON.stringify(body, null, 2), {
		status,
		headers: {
			"Content-Type": "application/json",
			...CORS
		}
	});
}
const callerCheck = createCallerGuard({
	env: (name) => Deno.env.get(name) || "",
	cron: true
});
Deno.serve(async (req) => {
	if (req.method === "OPTIONS") return json({}, 200);
	if (req.method !== "POST") return json({ error: "POST only" }, 405);
	const caller = await callerCheck(req);
	if (!caller.ok) return json({
		error: caller.error,
		reason: caller.reason,
		...caller.auth_status ? { auth_status: caller.auth_status } : {}
	}, caller.status);
	const supabaseUrl = Deno.env.get("SUPABASE_URL");
	const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
	const headers = {
		apikey: serviceKey,
		Authorization: `Bearer ${serviceKey}`,
		"Content-Type": "application/json"
	};
	let body = {};
	try {
		body = await req.json();
	} catch {}
	const apiKey = Deno.env.get("RESEND_API_KEY");
	const from = Deno.env.get("REPORT_FROM");
	const dryRun = Boolean(body.dry_run);
	if (!dryRun && (!apiKey || !from)) return json({ error: "RESEND_API_KEY and REPORT_FROM must be set to send" }, 500);
	const month = (() => {
		if (!body.month) return reportMonth();
		const [y, m] = body.month.split("-").map(Number);
		if (!y || !m) return reportMonth();
		return reportMonth(new Date(y, m, 1));
	})();
	const prev = previousMonth(month);
	const get = async (path) => {
		const res = await fetch(`${supabaseUrl}/rest/v1/${path}`, { headers });
		return res.ok ? await res.json() : [];
	};
	const clients = await get("clients?archived=eq.false&select=*");
	const intakes = await get("onboarding_intake?select=client_id,contact_email,business_name");
	const rows = await get(`ad_daily?date=gte.${prev.from}&date=lte.${month.to}&select=client_id,ad_id,ad_name,date,spend,leads,effective_status`);
	const already = await get(`report_sends?month_key=eq.${month.key}&status=eq.sent&select=client_id`);
	const sentIds = new Set((already || []).map((r) => r.client_id));
	const intakeBy = new Map((intakes || []).map((i) => [i.client_id, i]));
	const rowsBy = /* @__PURE__ */ new Map();
	for (const r of rows || []) {
		const list = rowsBy.get(r.client_id) || [];
		list.push(r);
		rowsBy.set(r.client_id, list);
	}
	const results = [];
	for (const client of clients || []) {
		if (body.only_client_id && client.id !== body.only_client_id) continue;
		if (sentIds.has(client.id)) {
			results.push({
				client: client.name,
				status: "skipped",
				reason: "already sent for this month"
			});
			continue;
		}
		const all = rowsBy.get(client.id) || [];
		const monthRows = all.filter((r) => r.date >= month.from && r.date <= month.to);
		const prevRows = all.filter((r) => r.date >= prev.from && r.date <= prev.to);
		const check = eligibility({
			client,
			intake: intakeBy.get(client.id),
			rows: monthRows
		});
		if (!check.ok) {
			results.push({
				client: client.name,
				status: "skipped",
				reason: check.reason
			});
			if (!dryRun) await record(client.id, "skipped", { reason: check.reason });
			continue;
		}
		const model = buildReportModel({
			client,
			month,
			rows: monthRows,
			prevRows
		});
		const html = renderReportHtml(model);
		const subject = renderSubject(model);
		if (dryRun) {
			results.push({
				client: client.name,
				status: "sent",
				reason: "dry run, nothing sent",
				recipient: check.email,
				leads: model.totals.leads,
				spend: model.totals.spend
			});
			continue;
		}
		try {
			const send = await fetch("https://api.resend.com/emails", {
				method: "POST",
				headers: {
					Authorization: `Bearer ${apiKey}`,
					"Content-Type": "application/json"
				},
				body: JSON.stringify({
					from,
					to: [check.email],
					subject,
					html,
					...Deno.env.get("REPORT_REPLY_TO") ? { reply_to: Deno.env.get("REPORT_REPLY_TO") } : {},
					...Deno.env.get("REPORT_BCC") ? { bcc: [Deno.env.get("REPORT_BCC")] } : {}
				})
			});
			const payload = await send.json();
			if (!send.ok) throw new Error(payload?.message || `Resend returned ${send.status}`);
			await record(client.id, "sent", {
				recipient: check.email,
				subject,
				provider_id: payload?.id,
				html
			});
			results.push({
				client: client.name,
				status: "sent",
				recipient: check.email,
				leads: model.totals.leads,
				spend: model.totals.spend
			});
		} catch (err) {
			const message = err instanceof Error ? err.message : String(err);
			await record(client.id, "failed", {
				recipient: check.email,
				subject,
				reason: message
			});
			results.push({
				client: client.name,
				status: "failed",
				reason: message
			});
		}
	}
	return json({
		month: month.label,
		month_key: month.key,
		dry_run: dryRun,
		sent: results.filter((r) => r.status === "sent").length,
		skipped: results.filter((r) => r.status === "skipped").length,
		failed: results.filter((r) => r.status === "failed").length,
		results
	});
	async function record(clientId, status, extra) {
		await fetch(`${supabaseUrl}/rest/v1/report_sends?on_conflict=client_id,month_key`, {
			method: "POST",
			headers: {
				...headers,
				Prefer: "resolution=merge-duplicates,return=minimal"
			},
			body: JSON.stringify({
				client_id: clientId,
				month_key: month.key,
				status,
				...extra
			})
		});
	}
});
//#endregion
