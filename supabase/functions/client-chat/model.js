import Anthropic from "npm:@anthropic-ai/sdk";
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
//#region supabase/functions/client-chat/index.ts
const MODEL = "claude-opus-5";
const MAX_TOKENS = 16e3;
const MAX_TOOL_TURNS = 6;
const TOOL_ROUTES = {
	meta_overview: {
		fn: "meta-manage",
		action: "overview"
	},
	meta_insights: {
		fn: "meta-manage",
		action: "insights"
	},
	meta_update: {
		fn: "meta-manage",
		action: "update"
	},
	meta_create_campaign: {
		fn: "meta-manage",
		action: "create_campaign"
	},
	meta_create_adset: {
		fn: "meta-manage",
		action: "create_adset"
	},
	meta_duplicate_ad: {
		fn: "meta-manage",
		action: "duplicate_ad"
	},
	meta_search_locations: {
		fn: "meta-publish",
		action: "search_locations"
	}
};
const TOOLS = [
	{
		name: "meta_overview",
		description: "List every campaign, ad set and ad in this client's Meta ad account, with status and budget. Call this first when you need IDs — every other tool takes IDs from here.",
		input_schema: {
			type: "object",
			properties: {},
			required: []
		}
	},
	{
		name: "meta_insights",
		description: "Live performance from Meta (spend, impressions, clicks, actions). Fresher than the CRM, which only syncs daily. Omit object_id for the whole account.",
		input_schema: {
			type: "object",
			properties: {
				level: {
					type: "string",
					enum: [
						"campaign",
						"adset",
						"ad"
					]
				},
				object_id: {
					type: "string",
					description: "Restrict to one object. Omit for the account."
				},
				date_preset: {
					type: "string",
					description: "today, yesterday, last_7d, last_14d, last_30d, this_month, last_month"
				}
			},
			required: ["level"]
		}
	},
	{
		name: "meta_update",
		description: "Change something that already exists: pause or activate it, rename it, or change its budget. Budgets are in CENTS. A campaign with its own budget (CBO) rejects budgets on its ad sets, and vice versa.",
		input_schema: {
			type: "object",
			properties: {
				level: {
					type: "string",
					enum: [
						"campaign",
						"adset",
						"ad"
					]
				},
				object_id: { type: "string" },
				status: {
					type: "string",
					enum: ["ACTIVE", "PAUSED"]
				},
				name: { type: "string" },
				daily_budget_cents: {
					type: "integer",
					description: "Cents. 5000 = $50/day."
				},
				lifetime_budget_cents: { type: "integer" },
				bid_amount_cents: { type: "integer" },
				start_time: {
					type: "string",
					description: "ISO 8601"
				},
				end_time: {
					type: "string",
					description: "ISO 8601"
				}
			},
			required: ["level", "object_id"]
		}
	},
	{
		name: "meta_create_campaign",
		description: "Create a campaign. Defaults to PAUSED — pass status ACTIVE only if the person explicitly asked for it to go live.",
		input_schema: {
			type: "object",
			properties: {
				name: { type: "string" },
				objective: {
					type: "string",
					description: "OUTCOME_LEADS (default), OUTCOME_TRAFFIC, OUTCOME_SALES, OUTCOME_AWARENESS"
				},
				daily_budget_cents: {
					type: "integer",
					description: "Sets campaign budget optimisation. Omit to budget at the ad set instead."
				},
				status: {
					type: "string",
					enum: ["ACTIVE", "PAUSED"]
				},
				special_ad_categories: {
					type: "array",
					items: { type: "string" },
					description: "HOUSING, EMPLOYMENT, CREDIT, ISSUES_ELECTIONS_POLITICS. Usually empty."
				}
			},
			required: ["name"]
		}
	},
	{
		name: "meta_create_adset",
		description: "Create an ad set inside a campaign. Locations must be keys from meta_search_locations, not names. Defaults to PAUSED.",
		input_schema: {
			type: "object",
			properties: {
				campaign_id: { type: "string" },
				name: { type: "string" },
				daily_budget_cents: { type: "integer" },
				locations: {
					type: "array",
					description: "From meta_search_locations. e.g. [{\"type\":\"city\",\"key\":\"2418779\",\"radius\":25}]",
					items: {
						type: "object",
						properties: {
							type: {
								type: "string",
								enum: [
									"city",
									"region",
									"zip"
								]
							},
							key: { type: "string" },
							radius: {
								type: "integer",
								description: "Miles, cities only, max 50."
							}
						},
						required: ["type", "key"]
					}
				},
				optimization_goal: {
					type: "string",
					description: "LEAD_GENERATION (default), OFFSITE_CONVERSIONS, LANDING_PAGE_VIEWS"
				},
				billing_event: { type: "string" },
				age_min: { type: "integer" },
				age_max: { type: "integer" },
				promoted_page_id: {
					type: "string",
					description: "Required for instant-form lead ad sets."
				},
				status: {
					type: "string",
					enum: ["ACTIVE", "PAUSED"]
				}
			},
			required: [
				"campaign_id",
				"name",
				"daily_budget_cents",
				"locations"
			]
		}
	},
	{
		name: "meta_duplicate_ad",
		description: "Copy an existing ad into another ad set, reusing its creative. This is the only way to make an ad here — a genuinely new creative needs an image, which is the Ad Studio's job.",
		input_schema: {
			type: "object",
			properties: {
				ad_id: { type: "string" },
				adset_id: {
					type: "string",
					description: "Where the copy goes."
				},
				name: { type: "string" },
				status: {
					type: "string",
					enum: ["ACTIVE", "PAUSED"]
				}
			},
			required: ["ad_id", "adset_id"]
		}
	},
	{
		name: "meta_search_locations",
		description: "Turn a place name into the targeting keys Meta will accept. Meta only targets keys it issued, so this is required before creating an ad set.",
		input_schema: {
			type: "object",
			properties: { query: { type: "string" } },
			required: ["query"]
		}
	}
];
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
const callerCheck = createCallerGuard({ env: (name) => Deno.env.get(name) || "" });
Deno.serve(async (req) => {
	if (req.method === "OPTIONS") return json({}, 200);
	const caller = await callerCheck(req);
	if (!caller.ok) return json({
		error: caller.error,
		reason: caller.reason,
		...caller.auth_status ? { auth_status: caller.auth_status } : {}
	}, caller.status);
	const apiKey = Deno.env.get("ANTHROPIC_API_KEY");
	if (!apiKey) return json({ error: "ANTHROPIC_API_KEY is not set on this project. Add it under Project Settings > Edge Functions > Secrets." }, 500);
	const supabaseUrl = Deno.env.get("SUPABASE_URL");
	const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
	const headers = {
		apikey: serviceKey,
		Authorization: `Bearer ${serviceKey}`,
		"Content-Type": "application/json"
	};
	let body;
	try {
		body = await req.json();
	} catch {
		return json({ error: "Expected a JSON body" }, 400);
	}
	const attached = (body.images || []).filter((i) => typeof i?.url === "string" && i.url || typeof i?.data === "string" && i.data);
	const text = body.message?.trim() || "";
	const transient = Boolean(body.transient);
	if (!body.client_id || !text && attached.length === 0) return json({ error: "client_id and a message or an image are required" }, 400);
	let chatId = body.chat_id || "";
	if (!chatId && !transient) {
		chatId = (await (await fetch(`${supabaseUrl}/rest/v1/client_chats?client_id=eq.${body.client_id}&order=updated_at.desc&limit=1&select=id`, { headers })).json())?.[0]?.id;
		if (!chatId) {
			const created = await fetch(`${supabaseUrl}/rest/v1/client_chats`, {
				method: "POST",
				headers: {
					...headers,
					Prefer: "return=representation"
				},
				body: JSON.stringify({ client_id: body.client_id })
			});
			const madeRows = await created.json();
			if (!created.ok) return json({
				error: "Could not start a chat",
				detail: madeRows
			}, 500);
			chatId = madeRows[0].id;
		}
	}
	let history = [];
	if (!transient) {
		const historyRes = await fetch(`${supabaseUrl}/rest/v1/chat_messages?chat_id=eq.${chatId}&order=created_at.asc&select=role,content`, { headers });
		history = await historyRes.json();
		if (!historyRes.ok) return json({
			error: "Could not read history",
			detail: history
		}, 500);
	}
	const messages = (history || []).map((m) => ({
		role: m.role,
		content: m.content
	}));
	const userContent = [...attached.map((img) => img.url ? {
		type: "image",
		source: {
			type: "url",
			url: img.url
		}
	} : {
		type: "image",
		source: {
			type: "base64",
			media_type: img.media_type || "image/jpeg",
			data: img.data
		}
	}), ...text ? [{
		type: "text",
		text
	}] : []];
	messages.push({
		role: "user",
		content: userContent
	});
	const metaReady = Boolean(Deno.env.get("META_ACCESS_TOKEN"));
	const client = new Anthropic({ apiKey });
	const runTool = async (name, input) => {
		const route = TOOL_ROUTES[name];
		if (!route) return { error: `Unknown tool ${name}` };
		try {
			return await (await fetch(`${supabaseUrl}/functions/v1/${route.fn}`, {
				method: "POST",
				headers,
				body: JSON.stringify({
					...input,
					action: route.action,
					client_id: body.client_id
				})
			})).json();
		} catch (err) {
			return { error: String(err instanceof Error ? err.message : err) };
		}
	};
	try {
		const request = {
			model: MODEL,
			max_tokens: MAX_TOKENS,
			thinking: { type: "adaptive" },
			system: [{
				type: "text",
				text: body.system,
				cache_control: { type: "ephemeral" }
			}],
			messages
		};
		if (metaReady) request.tools = TOOLS;
		const newRows = [{
			chat_id: chatId,
			role: "user",
			content: userContent
		}];
		let reply;
		let usedTools = false;
		for (let turn = 0; turn < MAX_TOOL_TURNS; turn++) {
			request.messages = messages;
			reply = await client.messages.stream(request).finalMessage();
			messages.push({
				role: "assistant",
				content: reply.content
			});
			newRows.push({
				chat_id: chatId,
				role: "assistant",
				content: reply.content
			});
			if (reply.stop_reason !== "tool_use") break;
			const calls = reply.content.filter((b) => b.type === "tool_use");
			const results = await Promise.all(calls.map(async (call) => {
				usedTools = true;
				const out = await runTool(call.name, call.input || {});
				const failed = Boolean(out && typeof out === "object" && "error" in out);
				return {
					type: "tool_result",
					tool_use_id: call.id,
					content: JSON.stringify(out).slice(0, 6e4),
					...failed ? { is_error: true } : {}
				};
			}));
			messages.push({
				role: "user",
				content: results
			});
			newRows.push({
				chat_id: chatId,
				role: "user",
				content: results
			});
		}
		if (reply.stop_reason === "tool_use") {
			const unanswered = reply.content.filter((b) => b.type === "tool_use").map((call) => ({
				type: "tool_result",
				tool_use_id: call.id,
				content: `Stopped after ${MAX_TOOL_TURNS} rounds of tool calls without finishing. Nothing further was run. Ask again to continue.`,
				is_error: true
			}));
			newRows.push({
				chat_id: chatId,
				role: "user",
				content: unanswered
			});
		}
		if (!transient) {
			await fetch(`${supabaseUrl}/rest/v1/chat_messages`, {
				method: "POST",
				headers: {
					...headers,
					Prefer: "return=minimal"
				},
				body: JSON.stringify(newRows)
			});
			await fetch(`${supabaseUrl}/rest/v1/client_chats?id=eq.${chatId}`, {
				method: "PATCH",
				headers: {
					...headers,
					Prefer: "return=minimal"
				},
				body: JSON.stringify({ updated_at: (/* @__PURE__ */ new Date()).toISOString() })
			});
		}
		return json({
			chat_id: transient ? null : chatId,
			content: reply.content,
			stop_reason: reply.stop_reason,
			usage: {
				input: reply.usage?.input_tokens,
				output: reply.usage?.output_tokens,
				cache_read: reply.usage?.cache_read_input_tokens,
				cache_write: reply.usage?.cache_creation_input_tokens
			},
			meta_tools: metaReady,
			used_tools: usedTools
		});
	} catch (err) {
		return json({ error: err instanceof Error ? err.message : String(err) }, 500);
	}
});
//#endregion
