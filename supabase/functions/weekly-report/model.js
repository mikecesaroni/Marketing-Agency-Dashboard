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
//#region supabase/functions/weekly-report/weekly.ts
const pad = (n) => String(n).padStart(2, "0");
const isoDay = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const fromIso = (s) => {
	const [y, m, d] = String(s).split("-").map(Number);
	return new Date(y, m - 1, d);
};
const addDays = (s, n) => {
	const d = fromIso(s);
	d.setDate(d.getDate() + n);
	return isoDay(d);
};
const MONTHS = [
	"Jan",
	"Feb",
	"Mar",
	"Apr",
	"May",
	"Jun",
	"Jul",
	"Aug",
	"Sep",
	"Oct",
	"Nov",
	"Dec"
];
const shortDate = (s) => {
	const d = fromIso(s);
	return `${MONTHS[d.getMonth()]} ${d.getDate()}`;
};
/**
* The Monday-to-Sunday week that ended before `today`. On a Monday that is
* last week; on any other day it is the most recent complete week.
*/
function reportWeek(today = /* @__PURE__ */ new Date()) {
	const t = typeof today === "string" ? fromIso(today) : new Date(today);
	const dow = t.getDay();
	const back = dow === 0 ? 7 : dow;
	const sunday = new Date(t.getFullYear(), t.getMonth(), t.getDate() - back);
	const monday = new Date(sunday.getFullYear(), sunday.getMonth(), sunday.getDate() - 6);
	const from = isoDay(monday);
	const to = isoDay(sunday);
	return {
		from,
		to,
		key: from,
		label: weekLabel(from, to)
	};
}
/** A week from its Monday, for re-running a specific one. */
function weekFrom(mondayIso) {
	const from = String(mondayIso);
	const to = addDays(from, 6);
	return {
		from,
		to,
		key: from,
		label: weekLabel(from, to)
	};
}
function previousWeek(week) {
	return weekFrom(addDays(week.from, -7));
}
/** "Sep 29 to Oct 5" with the year when the week crosses into a new one. */
function weekLabel(from, to) {
	const a = fromIso(from);
	const b = fromIso(to);
	const year = a.getFullYear() !== b.getFullYear() ? `, ${b.getFullYear()}` : "";
	return `${shortDate(from)} to ${shortDate(to)}${year}`;
}
function validEmail(value) {
	const v = String(value || "").trim();
	return /^[^\s@]+@[^\s@]+\.[A-Za-z]{2,}$/.test(v);
}
const num = (v) => Number(v || 0) || 0;
const r2 = (n) => Math.round(n * 100) / 100;
/** Meta rows (ad_daily) and Google rows (google_campaign_daily) summed to one shape. */
function sumMeta(rows = []) {
	const t = {
		spend: 0,
		leads: 0,
		impressions: 0,
		clicks: 0
	};
	for (const r of rows) {
		t.spend += num(r.spend);
		t.leads += num(r.leads);
		t.impressions += num(r.impressions);
		t.clicks += num(r.clicks);
	}
	return t;
}
function sumGoogle(rows = []) {
	const t = {
		spend: 0,
		leads: 0,
		impressions: 0,
		clicks: 0
	};
	for (const r of rows) {
		t.spend += num(r.cost);
		t.leads += num(r.conversions);
		t.impressions += num(r.impressions);
		t.clicks += num(r.clicks);
	}
	return t;
}
/** Spend, leads, impressions, clicks, and the two rates. */
function metrics(t) {
	const spend = r2(t.spend);
	const leads = Math.round(num(t.leads) * 10) / 10;
	const impressions = Math.round(num(t.impressions));
	const clicks = Math.round(num(t.clicks));
	return {
		spend,
		leads,
		impressions,
		clicks,
		cpl: leads > 0 ? r2(spend / leads) : 0,
		ctr: impressions > 0 ? r2(clicks / impressions * 100) : 0
	};
}
const addTotals = (a, b) => ({
	spend: a.spend + b.spend,
	leads: a.leads + b.leads,
	impressions: a.impressions + b.impressions,
	clicks: a.clicks + b.clicks
});
/**
* Who gets a report. Every refusal carries a reason for the send log.
* The address is the client's report email when set, else the contact
* email on the intake form.
*/
function eligibility({ client, intake, metaRows = [], googleRows = [] }) {
	if (!client) return {
		ok: false,
		reason: "no client"
	};
	if (client.archived) return {
		ok: false,
		reason: "archived"
	};
	if (client.weekly_report_enabled === false) return {
		ok: false,
		reason: "weekly report switched off for this client"
	};
	if (sumMeta(metaRows).spend + sumGoogle(googleRows).spend <= 0) return {
		ok: false,
		reason: "no ad spend last week"
	};
	const email = String(client.report_email || intake?.contact_email || "").trim();
	if (!email) return {
		ok: false,
		reason: "no email on file (set one on the client, or on the onboarding form)"
	};
	if (!validEmail(email)) return {
		ok: false,
		reason: `email is not valid: ${email}`
	};
	return {
		ok: true,
		email
	};
}
/** Percent change, null when there is nothing to compare against. */
function pctChange(now, before) {
	if (!before) return null;
	return Math.round((now - before) / before * 100);
}
const stripWc = (name) => {
	const s = String(name || "").replace(/^wc_/i, "");
	const parts = s.split("|").map((x) => x.trim()).filter(Boolean);
	return parts.length > 1 ? parts[parts.length - 1] : s;
};
/**
* Everything the email and the web copy need, worked out once.
*   lastAnswer: { jobs_booked, revenue, week } from the previous report, if the
*   client answered it.
*/
function buildWeeklyModel({ client, intake, week, metaRows = [], googleRows = [], prevMetaRows = [], prevGoogleRows = [], lastAnswer = null }) {
	const meta = sumMeta(metaRows);
	const google = sumGoogle(googleRows);
	const prevMeta = sumMeta(prevMetaRows);
	const prevGoogle = sumGoogle(prevGoogleRows);
	const totals = metrics(addTotals(meta, google));
	const previous = metrics(addTotals(prevMeta, prevGoogle));
	const hadPrevious = previous.spend > 0;
	const byAd = /* @__PURE__ */ new Map();
	for (const r of metaRows) {
		const key = r.ad_id || r.ad_name;
		const a = byAd.get(key) || {
			name: stripWc(r.ad_name) || "Untitled ad",
			leads: 0,
			spend: 0,
			channel: "Meta"
		};
		a.leads += num(r.leads);
		a.spend += num(r.spend);
		byAd.set(key, a);
	}
	for (const r of googleRows) {
		const key = `g:${r.campaign_id || r.campaign_name}`;
		const a = byAd.get(key) || {
			name: stripWc(r.campaign_name) || "Google campaign",
			leads: 0,
			spend: 0,
			channel: "Google"
		};
		a.leads += num(r.conversions);
		a.spend += num(r.cost);
		byAd.set(key, a);
	}
	const topAd = [...byAd.values()].filter((a) => a.leads > 0).sort((x, y) => y.leads - x.leads || x.spend - y.spend)[0] || null;
	const avgJob = num(intake?.average_job_value) > 0 ? num(intake.average_job_value) : null;
	const model = {
		client: { name: client.name },
		week,
		channels: {
			meta: meta.spend > 0 ? metrics(meta) : null,
			google: google.spend > 0 ? metrics(google) : null
		},
		totals,
		previous: hadPrevious ? previous : null,
		deltas: hadPrevious ? {
			spend: pctChange(totals.spend, previous.spend),
			leads: pctChange(totals.leads, previous.leads),
			cpl: pctChange(totals.cpl, previous.cpl),
			ctr: pctChange(totals.ctr, previous.ctr),
			impressions: pctChange(totals.impressions, previous.impressions)
		} : null,
		topAd: topAd ? {
			name: topAd.name,
			leads: Math.round(topAd.leads * 10) / 10,
			spend: r2(topAd.spend),
			channel: topAd.channel
		} : null,
		avgJob,
		lastAnswer: lastAnswer && (num(lastAnswer.jobs_booked) > 0 || num(lastAnswer.revenue) > 0) ? {
			jobs: num(lastAnswer.jobs_booked),
			revenue: num(lastAnswer.revenue),
			week: lastAnswer.week || "",
			spend: num(lastAnswer.spend)
		} : null
	};
	model.summary = summarySentences(model);
	model.returnNote = returnNote(model);
	return model;
}
const money = (n) => {
	const v = Number(n || 0);
	const whole = Math.abs(v) >= 100 || Number.isInteger(v);
	return `$${v.toLocaleString("en-US", {
		minimumFractionDigits: whole ? 0 : 2,
		maximumFractionDigits: whole ? 0 : 2
	})}`;
};
const plural = (n, one, many) => Number(n) === 1 ? one : many;
const leadsWord = (n) => `${n} ${plural(n, "lead", "leads")}`;
/**
* Two or three sentences on what the week's numbers mean. Fixed templates,
* the week's numbers dropped in. Each case is one plain thought.
*/
function summarySentences(model) {
	const { totals, previous, deltas } = model;
	const out = [];
	if (totals.leads === 0) {
		out.push(`No leads came in last week on ${money(totals.spend)} of ad spend.`);
		if (totals.impressions > 0 && totals.ctr < 1) out.push("The ads were shown but few people tapped, which usually means the same people have seen them too many times. A fresh ad is the fix, and that is what we work on first.");
		else out.push("A week with no leads is one we look into straight away, so expect to hear from us before the next report.");
		return out;
	}
	if (!previous) {
		out.push(`You got ${leadsWord(totals.leads)} last week from ${money(totals.spend)} in ads, which works out to ${money(totals.cpl)} per lead.`);
		out.push("This is your first full week, so there is nothing to compare it with yet. Next week you will see whether each number went up or down.");
	} else {
		const dl = totals.leads - previous.leads;
		const leadsBit = dl > 0 ? `up from ${previous.leads} the week before` : dl < 0 ? `down from ${previous.leads} the week before` : `the same as the week before`;
		out.push(`You got ${leadsWord(totals.leads)} last week from ${money(totals.spend)} in ads, ${leadsBit}.`);
		if (totals.cpl > 0 && previous.cpl > 0) {
			const dc = totals.cpl - previous.cpl;
			if (Math.abs(dc) < 1) out.push(`Each lead cost about ${money(totals.cpl)}, about the same as the week before.`);
			else if (dc < 0) out.push(`Each lead cost ${money(totals.cpl)}, ${money(Math.abs(dc))} less than the week before.`);
			else out.push(`Each lead cost ${money(totals.cpl)}, ${money(dc)} more than the week before. Cost per lead moves around week to week; the trend over a month is what we watch.`);
		} else if (totals.cpl > 0) out.push(`Each lead cost ${money(totals.cpl)}.`);
	}
	if (totals.impressions > 0) {
		if (totals.ctr >= 2) out.push(`${totals.ctr}% of the people who saw the ad tapped it, which is a strong sign the ad is catching attention.`);
		else if (totals.ctr < .8) out.push(`${totals.ctr}% of the people who saw the ad tapped it, which is on the low side. That usually means the ad needs refreshing, and new creative is part of every month.`);
	}
	return out.slice(0, 3);
}
/**
* The argument the report makes every week: judge the ads on what the leads
* turned into, not on what they cost. Worked with the client's own numbers
* when we have them.
*/
function returnNote(model) {
	const { totals, avgJob, lastAnswer } = model;
	const lines = [];
	if (lastAnswer && lastAnswer.revenue > 0 && lastAnswer.spend > 0) {
		const back = Math.round(lastAnswer.revenue / lastAnswer.spend * 100) / 100;
		lines.push(`Last week you told us the leads became ${lastAnswer.jobs} ${plural(lastAnswer.jobs, "job", "jobs")} worth ${money(lastAnswer.revenue)}. Against ${money(lastAnswer.spend)} in ads, that is ${money(back)} back for every $1 spent. That is the number that matters, and it is why we ask every week.`);
	} else if (lastAnswer && lastAnswer.jobs > 0) lines.push(`Last week you told us the leads became ${lastAnswer.jobs} ${plural(lastAnswer.jobs, "job", "jobs")}. Add the dollar amount next time and we will show your return on the ads.`);
	if (totals.leads > 0) {
		const jobs = Math.max(1, Math.round(totals.leads / 5));
		if (avgJob) lines.push(`For this week: if ${jobs} of the ${totals.leads} leads ${plural(jobs, "becomes", "become")} a job at your usual ${money(avgJob)}, that is ${money(jobs * avgJob)} of work from ${money(totals.spend)} in ads.`);
		else lines.push(`For this week: if ${jobs} of the ${totals.leads} leads ${plural(jobs, "becomes", "become")} a job, what is that worth to you? Compare it with the ${money(totals.spend)} the ads cost. That comparison, not cost per lead, is how to judge the ads.`);
	}
	return lines;
}
/** What each number means, in the words a busy owner reads once. */
const GLOSSARY = [
	{
		key: "impressions",
		label: "Impressions",
		text: "How many times your ad was shown. Showings, not people: one person can see it three times."
	},
	{
		key: "ctr",
		label: "Click-through rate",
		text: "Out of every 100 people who saw the ad, how many tapped it. Around 1 is normal. 2 or more is good."
	},
	{
		key: "leads",
		label: "Leads",
		text: "People who sent their details, called, or filled in a form. These are the ones to call back fast. Speed decides who books."
	},
	{
		key: "cpl",
		label: "Cost per lead",
		text: "Ad spend divided by leads. Useful, but only half the story. A $90 lead that becomes a $9,000 install beats a $30 lead that never books."
	}
];
const WHY_RETURN = [
	"Cheap leads are not the goal. Booked jobs are.",
	"Cost per lead tells us the ads are working. It cannot tell us the leads were worth having. Only you know that, because you know which ones booked and what they paid.",
	"So every week we ask one question: how many of these leads turned into jobs, and roughly what were they worth? Tell us and the next report shows your return on the ads, which is the only number that decides whether to spend more or less."
];
const INK = "#0F172A";
const MUTED = "#64748B";
const LINE = "#E2E8F0";
const SOFT = "#F8FAFC";
const BRAND = "#EA580C";
function esc(value) {
	return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function deltaHtml(value, { lowerIsBetter = false, neutral = false } = {}) {
	if (value == null || !Number.isFinite(value)) return "";
	const flat = Math.abs(value) < 1;
	const up = value > 0;
	const good = flat || neutral ? null : lowerIsBetter ? !up : up;
	return `<div style="font-size:11px;color:${good === null ? MUTED : good ? "#15803D" : "#B91C1C"};padding-top:3px;">${flat ? "same as last week" : `${flat ? "" : up ? "&#9650;" : "&#9660;"} ${Math.abs(value)}% vs last week`}</div>`;
}
function tile(label, value, delta) {
	return `<td width="20%" valign="top" style="padding:12px 8px;border:1px solid ${LINE};border-radius:8px;background:#fff;"><div style="font-size:11px;color:${MUTED};text-transform:uppercase;letter-spacing:.3px;">${label}</div><div style="font-size:21px;font-weight:700;color:${INK};padding-top:3px;white-space:nowrap;">${value}</div>${delta}</td>`;
}
const fmtInt = (n) => Number(n || 0).toLocaleString("en-US");
const fmtLeads = (n) => Number.isInteger(Number(n)) ? String(n) : Number(n).toFixed(1);
function renderWeeklySubject(model) {
	const { totals, week } = model;
	if (totals.leads === 0) return `Your ads last week (${week.label}): ${money(totals.spend)} spent, no leads yet`;
	return `Your ads last week (${week.label}): ${leadsWord(fmtLeads(totals.leads))} from ${money(totals.spend)}`;
}
/**
* The email. Tables and inline styles only, so it survives Gmail, Outlook
* and the Mail app on a phone.
*/
function renderWeeklyHtml(model, { agencyName = "The Working Class Marketing", reportUrl = "", dashboardUrl = "" } = {}) {
	const { client, week, totals, deltas, channels, topAd, summary, returnNote: rn } = model;
	const d = deltas || {};
	const first = client.name;
	const channelLine = channels.meta && channels.google ? `<div style="font-size:12px;color:${MUTED};padding-top:10px;">Meta: ${fmtLeads(channels.meta.leads)} ${plural(channels.meta.leads, "lead", "leads")} from ${money(channels.meta.spend)}. Google: ${fmtLeads(channels.google.leads)} ${plural(channels.google.leads, "lead", "leads")} from ${money(channels.google.spend)}.</div>` : channels.meta ? `<div style="font-size:12px;color:${MUTED};padding-top:10px;">All of this ran on Facebook and Instagram.</div>` : channels.google ? `<div style="font-size:12px;color:${MUTED};padding-top:10px;">All of this ran on Google.</div>` : "";
	return `<!doctype html><html><body style="margin:0;padding:0;background:#F1F5F9;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#F1F5F9;padding:24px 12px;">
<tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;width:100%;background:#FFFFFF;border-radius:12px;font-family:Arial,Helvetica,sans-serif;">

<tr><td style="padding:26px 28px 6px;">
  <div style="font-size:12px;color:${BRAND};font-weight:700;letter-spacing:.4px;text-transform:uppercase;">Your week in ads</div>
  <div style="font-size:22px;font-weight:700;color:${INK};padding-top:4px;">${esc(first)}</div>
  <div style="font-size:13px;color:${MUTED};padding-top:2px;">${esc(week.label)}</div>
</td></tr>

<tr><td style="padding:14px 28px 0;">
  <div style="font-size:15px;color:${INK};line-height:1.55;">${summary.map(esc).join(" ")}</div>
  ${channelLine}
</td></tr>

<tr><td style="padding:18px 22px 0;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="6" border="0"><tr>
  ${tile("Spend", money(totals.spend), deltaHtml(d.spend, { neutral: true }))}
  ${tile("Leads", fmtLeads(totals.leads), deltaHtml(d.leads))}
  ${tile("Cost per lead", totals.cpl > 0 ? money(totals.cpl) : "&mdash;", totals.cpl > 0 ? deltaHtml(d.cpl, { lowerIsBetter: true }) : "")}
  ${tile("Impressions", fmtInt(totals.impressions), deltaHtml(d.impressions))}
  ${tile("Click rate", `${totals.ctr}%`, deltaHtml(d.ctr))}
  </tr></table>
</td></tr>

${topAd ? `<tr><td style="padding:16px 28px 0;">
  <div style="padding:10px 14px;background:${SOFT};border-radius:8px;font-size:13px;color:${INK};">
    <strong>Best ad last week:</strong> ${esc(topAd.name)} brought ${fmtLeads(topAd.leads)} ${plural(topAd.leads, "lead", "leads")} for ${money(topAd.spend)}.
  </div>
</td></tr>` : ""}

<tr><td style="padding:22px 28px 0;">
  <div style="font-size:15px;font-weight:700;color:${INK};padding-bottom:6px;">The number that matters most</div>
  <div style="font-size:13px;color:${INK};line-height:1.6;">${WHY_RETURN.map((p) => `<p style="margin:0 0 8px;">${esc(p)}</p>`).join("")}
  ${rn.map((p) => `<p style="margin:0 0 8px;padding:10px 12px;background:#FFF7ED;border-left:3px solid ${BRAND};border-radius:4px;">${esc(p)}</p>`).join("")}</div>
  ${reportUrl ? `<div style="padding-top:6px;"><a href="${esc(reportUrl)}" style="display:inline-block;background:${BRAND};color:#fff;text-decoration:none;font-weight:700;font-size:14px;padding:10px 16px;border-radius:8px;">Tell us how the leads did</a>
      <div style="font-size:11px;color:${MUTED};padding-top:6px;">Takes 20 seconds. Or just reply to this email with a number.</div></div>` : `<div style="font-size:13px;color:${INK};">Reply to this email with how many of the leads booked, and roughly what they were worth.</div>`}
  ${dashboardUrl ? `<div style="font-size:12px;color:${MUTED};padding-top:12px;">Every number, any day, with what each one means: <a href="${esc(dashboardUrl)}" style="color:${BRAND};font-weight:700;text-decoration:none;">open your live KPI dashboard</a></div>` : ""}
</td></tr>

<tr><td style="padding:22px 28px 0;">
  <div style="font-size:15px;font-weight:700;color:${INK};padding-bottom:6px;">What each number means</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
  ${GLOSSARY.map((g) => `<tr><td style="padding:6px 0;border-top:1px solid ${LINE};font-size:13px;color:${INK};line-height:1.5;"><strong>${esc(g.label)}.</strong> ${esc(g.text)}</td></tr>`).join("")}
  </table>
</td></tr>

<tr><td style="padding:22px 28px 28px;">
  <div style="border-top:1px solid ${LINE};padding-top:14px;font-size:12px;color:${MUTED};line-height:1.6;">
    These numbers come straight from your ad accounts for ${esc(week.label)}. Reply to this email with any question and a real person answers.
    <div style="padding-top:8px;">${esc(agencyName)}</div>
  </div>
</td></tr>

</table></td></tr></table></body></html>`;
}
/** The same report as plain text, for a text message or a Slack paste. */
function renderWeeklyText(model, { reportUrl = "", dashboardUrl = "" } = {}) {
	const { client, week, totals, topAd, summary, returnNote: rn } = model;
	const lines = [
		`${client.name}: your week in ads, ${week.label}`,
		"",
		...summary,
		"",
		`Spend: ${money(totals.spend)}`,
		`Leads: ${fmtLeads(totals.leads)}`,
		`Cost per lead: ${totals.cpl > 0 ? money(totals.cpl) : "n/a"}`,
		`Impressions: ${fmtInt(totals.impressions)}`,
		`Click rate: ${totals.ctr}%`
	];
	if (topAd) lines.push("", `Best ad: ${topAd.name} (${fmtLeads(topAd.leads)} ${plural(topAd.leads, "lead", "leads")} for ${money(topAd.spend)})`);
	lines.push("", "The number that matters most", ...WHY_RETURN, ...rn);
	if (reportUrl) lines.push("", `Tell us how the leads did: ${reportUrl}`);
	if (dashboardUrl) lines.push(`Your live KPI dashboard, every number any day: ${dashboardUrl}`);
	return lines.join("\n");
}
//#endregion
//#region supabase/functions/weekly-report/index.ts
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
	const canEmail = Boolean(apiKey && from);
	const agencyName = Deno.env.get("REPORT_AGENCY_NAME") || "The Working Class Marketing";
	let appUrl = (Deno.env.get("APP_URL") || "https://marketing-agency-dashboard.netlify.app").replace(/\/$/, "");
	const dryRun = Boolean(body.dry_run);
	const preview = body.action === "preview";
	const week = body.week_start && /^\d{4}-\d{2}-\d{2}$/.test(body.week_start) ? weekFrom(body.week_start) : reportWeek();
	const prev = previousWeek(week);
	const get = async (path) => {
		const res = await fetch(`${supabaseUrl}/rest/v1/${path}`, { headers });
		return res.ok ? await res.json() : [];
	};
	try {
		const savedUrl = String((await get(`app_settings?key=eq.public_app_url&select=value`) || [])[0]?.value || "").trim();
		if (/^https?:\/\/[^\s/]+$/i.test(savedUrl)) appUrl = savedUrl.replace(/\/$/, "");
		const onlyId = preview ? String(body.client_id || "") : String(body.only_client_id || "");
		const clientFilter = onlyId ? `&id=eq.${encodeURIComponent(onlyId)}` : "";
		const rowFilter = onlyId ? `&client_id=eq.${encodeURIComponent(onlyId)}` : "";
		const [clients, intakes, metaRows, googleRows, existing, answers] = await Promise.all([
			get(`clients?archived=eq.false&select=id,name,archived,is_internal,report_email,weekly_report_enabled,meta_ad_account_id,google_ads_customer_id,dashboard_token${clientFilter}`),
			get(`onboarding_intake?select=client_id,contact_email,average_job_value${rowFilter}`),
			get(`ad_daily?date=gte.${prev.from}&date=lte.${week.to}&select=client_id,ad_id,ad_name,date,spend,leads,impressions,clicks,effective_status${rowFilter}`),
			get(`google_campaign_daily?date=gte.${prev.from}&date=lte.${week.to}&select=client_id,campaign_id,campaign_name,date,cost,conversions,impressions,clicks${rowFilter}`),
			get(`weekly_reports?week_start=eq.${week.from}&select=client_id,status,token${rowFilter}`),
			get(`weekly_reports?week_start=eq.${prev.from}&select=client_id,jobs_booked,revenue,model${rowFilter}`)
		]);
		const intakeBy = new Map((intakes || []).map((i) => [i.client_id, i]));
		const existingBy = new Map((existing || []).map((r) => [r.client_id, r]));
		const answerBy = new Map((answers || []).map((r) => [r.client_id, r]));
		const by = (rows) => {
			const m = /* @__PURE__ */ new Map();
			for (const r of rows || []) {
				const list = m.get(r.client_id) || [];
				list.push(r);
				m.set(r.client_id, list);
			}
			return m;
		};
		const metaBy = by(metaRows);
		const googleBy = by(googleRows);
		const results = [];
		for (const client of clients || []) {
			const meta = metaBy.get(client.id) || [];
			const google = googleBy.get(client.id) || [];
			const inWeek = (r) => r.date >= week.from && r.date <= week.to;
			const inPrev = (r) => r.date >= prev.from && r.date <= prev.to;
			const intake = intakeBy.get(client.id);
			const check = eligibility({
				client,
				intake,
				metaRows: meta.filter(inWeek),
				googleRows: google.filter(inWeek)
			});
			const last = answerBy.get(client.id);
			const lastAnswer = last ? {
				jobs_booked: last.jobs_booked,
				revenue: last.revenue,
				week: last.model?.week?.label || prev.label,
				spend: last.model?.totals?.spend || 0
			} : null;
			const model = buildWeeklyModel({
				client,
				intake,
				week,
				metaRows: meta.filter(inWeek),
				googleRows: google.filter(inWeek),
				prevMetaRows: meta.filter(inPrev),
				prevGoogleRows: google.filter(inPrev),
				lastAnswer
			});
			const dashboardUrl = client.dashboard_token ? `${appUrl}/dashboard/${client.dashboard_token}` : "";
			if (preview) {
				const token = existingBy.get(client.id)?.token || "";
				const reportUrl = token ? `${appUrl}/report/${token}` : "";
				return json({
					client: client.name,
					week,
					eligible: check.ok,
					reason: check.ok ? null : check.reason,
					recipient: check.ok ? check.email : null,
					email_set_up: canEmail,
					subject: renderWeeklySubject(model),
					html: renderWeeklyHtml(model, {
						agencyName,
						reportUrl,
						dashboardUrl
					}),
					text: renderWeeklyText(model, {
						reportUrl,
						dashboardUrl
					}),
					model,
					url: reportUrl || null,
					dashboard_url: dashboardUrl || null
				});
			}
			if (!check.ok) {
				results.push({
					client: client.name,
					client_id: client.id,
					status: "skipped",
					reason: check.reason
				});
				if (!dryRun) await record(client.id, {
					status: "skipped",
					reason: check.reason,
					model
				});
				continue;
			}
			const was = existingBy.get(client.id);
			if (was?.status === "sent" && !body.resend) {
				results.push({
					client: client.name,
					client_id: client.id,
					status: "skipped",
					reason: "already sent for this week",
					token: was.token,
					url: `${appUrl}/report/${was.token}`
				});
				continue;
			}
			const subject = renderWeeklySubject(model);
			if (dryRun) {
				results.push({
					client: client.name,
					client_id: client.id,
					status: canEmail ? "sent" : "ready",
					reason: "dry run, nothing sent",
					recipient: check.email,
					leads: model.totals.leads,
					spend: model.totals.spend
				});
				continue;
			}
			const token = (await record(client.id, {
				status: "ready",
				reason: canEmail ? null : "email not set up: add RESEND_API_KEY and REPORT_FROM in Supabase",
				recipient: check.email,
				subject,
				model
			}))?.token || was?.token || "";
			const reportUrl = token ? `${appUrl}/report/${token}` : "";
			const html = renderWeeklyHtml(model, {
				agencyName,
				reportUrl,
				dashboardUrl
			});
			await record(client.id, { html });
			if (!canEmail) {
				results.push({
					client: client.name,
					client_id: client.id,
					status: "ready",
					reason: "email not set up: add RESEND_API_KEY and REPORT_FROM in Supabase",
					recipient: check.email,
					leads: model.totals.leads,
					spend: model.totals.spend,
					token,
					url: reportUrl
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
						text: renderWeeklyText(model, {
							reportUrl,
							dashboardUrl
						}),
						...Deno.env.get("REPORT_REPLY_TO") ? { reply_to: Deno.env.get("REPORT_REPLY_TO") } : {},
						...Deno.env.get("REPORT_BCC") ? { bcc: [Deno.env.get("REPORT_BCC")] } : {}
					})
				});
				const payload = await send.json();
				if (!send.ok) throw new Error(payload?.message || `Resend returned ${send.status}`);
				await record(client.id, {
					status: "sent",
					reason: null,
					provider_id: payload?.id
				});
				results.push({
					client: client.name,
					client_id: client.id,
					status: "sent",
					recipient: check.email,
					leads: model.totals.leads,
					spend: model.totals.spend,
					token,
					url: reportUrl
				});
			} catch (err) {
				const message = err instanceof Error ? err.message : String(err);
				await record(client.id, {
					status: "failed",
					reason: message
				});
				results.push({
					client: client.name,
					client_id: client.id,
					status: "failed",
					reason: message,
					recipient: check.email,
					token,
					url: reportUrl
				});
			}
		}
		if (preview) return json({ error: "That client was not found." }, 404);
		return json({
			week: week.label,
			week_start: week.from,
			dry_run: dryRun,
			email_set_up: canEmail,
			sent: results.filter((r) => r.status === "sent").length,
			ready: results.filter((r) => r.status === "ready").length,
			skipped: results.filter((r) => r.status === "skipped").length,
			failed: results.filter((r) => r.status === "failed").length,
			results
		});
	} catch (err) {
		return json({ error: err instanceof Error ? err.message : String(err) }, 500);
	}
	async function record(clientId, fields) {
		const res = await fetch(`${supabaseUrl}/rest/v1/weekly_reports?on_conflict=client_id,week_start`, {
			method: "POST",
			headers: {
				...headers,
				Prefer: "resolution=merge-duplicates,return=representation"
			},
			body: JSON.stringify({
				client_id: clientId,
				week_start: week.from,
				week_end: week.to,
				status: "ready",
				updated_at: (/* @__PURE__ */ new Date()).toISOString(),
				...fields
			})
		});
		if (!res.ok) return null;
		const rows = await res.json().catch(() => []);
		return Array.isArray(rows) ? rows[0] : rows;
	}
});
//#endregion
