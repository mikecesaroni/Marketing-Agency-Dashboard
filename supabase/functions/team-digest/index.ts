// The team brief and the Slack alerts, server side.
//
// Two jobs, both from pg_cron (supabase/team-brief.sql), both runnable by
// hand from the Weekly status page:
//
//   brief    every morning at 7am Eastern, weekends too ("can you also
//            send morning briefs on weekends"). Everything flagged on every client,
//            the clips waiting to publish, who is running clean with their
//            leads for the week, who is still onboarding. Mondays carry the
//            weekly status. To Slack when a webhook is set; by email when
//            RESEND_API_KEY and REPORT_FROM exist AND somebody listed
//            addresses in app_settings.team_brief_emails (opt in; Slack is
//            the channel). Once a day unless forced.
//   alerts   every quarter hour, 7am to 9pm Eastern. Only what is NEW: an
//            ad account disabled, ads gone quiet, a clip dropped in, ten
//            days without an ad; and a line when the ads are back. Each
//            thing once, tracked in team_alerts. A dropped static is not an
//            alert. It still counts under To publish in the brief.
//
// The flags, the pipeline, the weekly status and the words are the CRM's
// own modules, bundled into model.js (`npm run brief`), so what lands in
// the channel is what the Client status board shows. Nothing here is
// written by a model: every line is the CRM's own sentence.
//
// Secrets: RESEND_API_KEY, REPORT_FROM (optional; email), REPORT_REPLY_TO,
// APP_URL, REPORT_AGENCY_NAME. The Slack webhook lives in the vault
// (public.slack_webhook()).
//
// Body: { action: 'brief' | 'alerts' | 'preview' | 'status' | 'test_slack' | 'client_added' | 'account_connected',
//         force?, dry_run?, weekly?, weeks_back?, client_id?, channel? }
//
//   client_added       from the CRM the moment a client is created: one post
//                      naming the client, the package and the price, and who
//                      added them (the caller's login).
//   account_connected  from the CRM the moment a Meta or Google ad account is
//                      attached to a client (channel: 'meta' | 'google'): one
//                      post per account, naming it and who did it.
//   form_submitted     from the client's form page the moment they submit
//                      (token, form: 'intake' | 'ghl'): one post per
//                      submission. The alerts run also sweeps the last three
//                      days of submissions, so one the page failed to send
//                      (or one marked done by hand) still gets its line.
//   task_done          from the Tasks page the moment a task is ticked done
//                      (task_id, by): one line, who and what, once per
//                      completion.
//   task_assigned      from the Tasks page when a task is made for, or handed
//                      to, somebody other than the giver (task_id, by): one
//                      line naming them; each person once per task.
//   onboarding_tasks   from the add-client form the moment Ken's onboarding
//                      tasks are made (client_id, task_ids, by): one post
//                      listing them, each task told once per person.
//   ads_published      from the publish page (client_id, ad_ids, by): one
//                      post naming who published what; each ad once.
//   drive_linked       from the CRM (client_id, by) the moment a Drive folder
//                      is linked: one line per client and folder. The alerts
//                      run sweeps the last three days too
//                      (supabase/drive-linked.sql stamps when).
//   media_uploaded     from meta-publish (client_id) when pictures or videos
//                      land in a client's Meta ad library: one line per
//                      client and person; each upload once. The alerts run
//                      sweeps the last three days too.

import { storedCreatives } from '../../../src/lib/adSlack.js'
import { createCallerGuard } from '../_shared/callerGuard.js'
import { createClient } from 'npm:@supabase/supabase-js@2'
// model.js is the bundle in this folder (`npm run brief`), served here from
// the public repo at a pinned commit through jsDelivr rather than uploaded
// alongside: the deploy tool takes files inline, and 47 KB of minified code
// does not survive being pasted. To ship a change: rebuild, commit, push,
// put the new commit id here, deploy index.ts.
import {
  accountConnectedSlack,
  adsPublishedSlack,
  alertKeys,
  alertsSlack,
  briefHtml,
  briefSlack,
  briefSubject,
  briefText,
  buildBrief,
  buildWeeklyStatus,
  clientAddedSlack,
  diffAlerts,
  driveLinkedSlack,
  fetchStatusRows,
  fetchWeeklyRows,
  formSubmittedSlack,
  liveClientIds,
  mediaUploadedSlack,
  onboardingTasksSlack,
  payPerLeadFromRows,
  revenueSince,
  statusFromRows,
  taskAssignedSlack,
  taskDoneSlack,
  weeklyText,
} from 'https://cdn.jsdelivr.net/gh/mikecesaroni/Marketing-Agency-Dashboard@f8599849af8d03764fc615fb8a182c717a70b081/supabase/functions/team-digest/model.js'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...CORS } })
}

// The team is on the East Coast: the day a brief is for, and the quiet
// hours, are theirs, whatever the server's clock says.
const ZONE = 'America/New_York'
function eastern(d = new Date()) {
  const day = d.toLocaleDateString('en-CA', { timeZone: ZONE })
  const hour = Number(d.toLocaleString('en-US', { timeZone: ZONE, hour: 'numeric', hour12: false }).replace(/\D/g, '')) % 24
  const dow = new Date(`${day}T12:00:00Z`).getUTCDay()
  return { day, hour, dow }
}

const QUIET_FROM = 21
const QUIET_TO = 7

type Body = { action?: string; force?: boolean; dry_run?: boolean; weekly?: boolean; weeks_back?: number; client_id?: string; channel?: string; token?: string; form?: string; task_id?: string; task_ids?: unknown; by?: string; ad_ids?: unknown }

// Who may call this: the CRM itself, somebody on the team who is signed in,
// or the brief and alerts jobs with the jobs' own key. Nobody else: a call
// here posts to the team's channel and emails the team
// (../_shared/callerGuard.js has the reasons).
const callerCheck = createCallerGuard({ env: (name: string) => Deno.env.get(name) || '', cron: true })

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return json({}, 200)
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405)

  const supabaseUrl = Deno.env.get('SUPABASE_URL')!
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  const supabase = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })

  const apiKey = Deno.env.get('RESEND_API_KEY') || ''
  const from = Deno.env.get('REPORT_FROM') || ''
  const canEmail = Boolean(apiKey && from)
  const agencyName = Deno.env.get('REPORT_AGENCY_NAME') || 'The Working Class Marketing'
  const appUrl = (Deno.env.get('APP_URL') || 'https://marketing-agency-dashboard.netlify.app').replace(/\/$/, '')

  let body: Body = {}
  try {
    body = await req.json()
  } catch {
    // A cron ping with no body is a brief.
  }
  const action = body.action || 'brief'

  // Who is calling, before anything is read, posted or sent. The one thing a
  // stranger's browser may ask for is form_submitted, from a client's own
  // onboarding page, which is checked against that client's link below.
  if (action !== 'form_submitted') {
    const caller = await callerCheck(req)
    if (!caller.ok) return json({ error: caller.error, reason: caller.reason, ...(caller.auth_status ? { auth_status: caller.auth_status } : {}) }, caller.status)
  }

  const slackUrl = async () => {
    const { data } = await supabase.rpc('slack_webhook')
    return typeof data === 'string' ? data : ''
  }
  const postSlack = async (url: string, message: { text: string; blocks?: unknown[] }) => {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(message) })
    const text = await res.text()
    if (!res.ok) throw new Error(`Slack returned ${res.status}: ${text.slice(0, 200)}`)
  }
  const recipients = async () => {
    const { data } = await supabase.from('app_settings').select('value').eq('key', 'team_brief_emails').maybeSingle()
    return String(data?.value || '')
      .split(/[,\s;]+/)
      .map((s) => s.trim().toLowerCase())
      .filter((s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s))
  }
  const sendEmail = async ({ to, subject, html, text }: { to: string[]; subject: string; html: string; text: string }) => {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to, subject, html, text, ...(Deno.env.get('REPORT_REPLY_TO') ? { reply_to: Deno.env.get('REPORT_REPLY_TO') } : {}) }),
    })
    const payload = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(payload?.message || `Resend returned ${res.status}`)
    return payload?.id || ''
  }
  const record = (row: Record<string, unknown>) => supabase.from('team_digests').insert(row)

  try {
    const { day, hour, dow } = eastern()

    if (action === 'status') {
      const [{ data: last }, url, to] = await Promise.all([
        supabase.from('team_digests').select('day, kind, status, reason, slack_status, email_status, recipients, subject, created_at').order('created_at', { ascending: false }).limit(12),
        slackUrl(),
        recipients(),
      ])
      return json({
        day,
        slack: Boolean(url),
        email: canEmail,
        recipients: to,
        schedule: { brief: 'every morning at 7am Eastern', alerts: 'every 15 minutes, 7am to 9pm Eastern, only when something is new' },
        log: last || [],
      })
    }

    if (action === 'test_slack') {
      const url = await slackUrl()
      if (!url) return json({ error: 'Slack is not connected yet. Paste the channel’s incoming webhook URL on the Weekly status page.' }, 400)
      await postSlack(url, {
        text: 'The CRM is connected to this channel.',
        blocks: [
          { type: 'section', text: { type: 'mrkdwn', text: `:white_check_mark: *The CRM is connected to this channel.*\nMorning briefs land here every day at 7am Eastern. Alerts come the moment they appear (an ad account disabled, ads gone quiet, a new edit dropped in, ten days without an ad) and once when the ads are back. Nothing between 9pm and 7am.` } },
          { type: 'context', elements: [{ type: 'mrkdwn', text: `<${appUrl}/weekly|Weekly status> · <${appUrl}/status|Client tiers>` }] },
        ],
      })
      await record({ day, kind: 'test', status: 'sent', slack_status: 'sent', subject: 'Connection test' })
      return json({ ok: true })
    }

    // Who is behind the call: the login's profile name, else the email (the
    // CRM calls with the user's token; a cron ping carries none). The posts
    // show a first name.
    const caller = async () => {
      const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '')
      if (!token) return ''
      const { data: who } = await supabase.auth.getUser(token).catch(() => ({ data: null }))
      const user = who?.user
      if (!user) return ''
      const { data: profile } = await supabase.from('profiles').select('name').eq('user_id', user.id).maybeSingle()
      return profile?.name || user.email || ''
    }
    // One post per subject: a retry or a double click is silent.
    const announce = async (kind: string, subject: string, message: { text: string; blocks?: unknown[] }, extra: Record<string, unknown> = {}) => {
      const { data: already } = await supabase.from('team_digests').select('id').eq('kind', kind).eq('subject', subject).limit(1)
      if (already?.length) return json({ day, skipped: 'already announced' })
      const url = await slackUrl()
      let posted = false
      let error = ''
      if (url) {
        try {
          await postSlack(url, message)
          posted = true
        } catch (err) {
          error = err instanceof Error ? err.message : String(err)
        }
      }
      const { error: recErr } = await record({ day, kind, status: posted ? 'sent' : url ? 'failed' : 'ready', reason: posted ? null : url ? error : 'Slack is not connected', slack_status: posted ? 'sent' : url ? 'failed' : 'off', subject, model: { text: message.text, ...extra } })
      return json({ day, posted, text: message.text, error: error || undefined, record_error: recErr?.message })
    }

    if (action === 'client_added') {
      const id = String(body.client_id || '')
      if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ error: 'client_id is needed.' }, 400)
      const { data: client } = await supabase.from('clients').select('id, name, tier, monthly_fee, setup_fee, meta_ad_account_id').eq('id', id).maybeSingle()
      if (!client) return json({ error: 'No such client.' }, 404)
      const by = await caller()
      return announce('client', `client:${id}`, clientAddedSlack(client, { appUrl, by }), { by })
    }

    if (action === 'account_connected') {
      const id = String(body.client_id || '')
      if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ error: 'client_id is needed.' }, 400)
      const channel = body.channel === 'google' ? 'google' : 'meta'
      const { data: client } = await supabase.from('clients').select('id, name, meta_ad_account_id, google_ads_customer_id').eq('id', id).maybeSingle()
      if (!client) return json({ error: 'No such client.' }, 404)
      const accountId = String((channel === 'google' ? client.google_ads_customer_id : client.meta_ad_account_id) || '')
      if (!accountId) return json({ day, skipped: 'no account on the client' })
      let accountName = ''
      if (channel === 'meta') {
        const { data: acct } = await supabase.from('meta_ad_accounts').select('name, business_name').eq('ad_account_id', accountId).maybeSingle()
        accountName = acct?.name || acct?.business_name || ''
      }
      const by = await caller()
      return announce('account', `account:${id}:${channel}:${accountId}`, accountConnectedSlack(client, { channel, account: { id: accountId, name: accountName }, appUrl, by }), { by, channel, account: accountId })
    }

    if (action === 'task_done') {
      const id = String(body.task_id || '')
      if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ error: 'task_id is needed.' }, 400)
      const { data: task } = await supabase.from('tasks').select('id, title, status, client_id, list_id, completed_at, updated_at').eq('id', id).maybeSingle()
      if (!task) return json({ error: 'No such task.' }, 404)
      if (task.status !== 'done') return json({ day, skipped: 'not done' })
      const [{ data: client }, { data: list }] = await Promise.all([
        task.client_id ? supabase.from('clients').select('id, name').eq('id', task.client_id).maybeSingle() : Promise.resolve({ data: null }),
        task.list_id ? supabase.from('task_lists').select('name').eq('id', task.list_id).maybeSingle() : Promise.resolve({ data: null }),
      ])
      // The "You" name from the Tasks page first (the person at the keyboard,
      // even on a shared login), else the login's profile name.
      const by = String(body.by || '').trim() || (await caller())
      // Once per completion: a task reopened and finished again is news again.
      const stamp = String(task.completed_at || task.updated_at || day).slice(0, 19)
      return announce('task', `task:${id}:${stamp}`, taskDoneSlack({ task, client, list, by, appUrl }), { by, task: task.title, client: client?.name || null })
    }

    if (action === 'task_assigned') {
      const id = String(body.task_id || '')
      if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ error: 'task_id is needed.' }, 400)
      const { data: task } = await supabase.from('tasks').select('id, title, status, assignees, client_id, list_id, due_date, created_by').eq('id', id).maybeSingle()
      if (!task) return json({ error: 'No such task.' }, 404)
      if (task.status === 'done') return json({ day, skipped: 'already done' })
      const by = String(body.by || '').trim() || String(task.created_by || '').trim() || (await caller())
      const same = (a: unknown, b: unknown) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase()
      // Everyone on it who is not the giver, minus anyone already told.
      const others = (Array.isArray(task.assignees) ? task.assignees : []).map((a: unknown) => String(a || '').trim()).filter((a: string) => a && !same(a, by))
      if (!others.length) return json({ day, skipped: 'nobody else on it' })
      const subjects = others.map((n: string) => `task:${id}:assigned:${n.toLowerCase()}`)
      const { data: told } = await supabase.from('team_digests').select('subject').eq('kind', 'task').in('subject', subjects)
      const seen = new Set((told || []).map((t) => t.subject))
      const fresh = others.filter((_: string, i: number) => !seen.has(subjects[i]))
      if (!fresh.length) return json({ day, skipped: 'already announced' })
      const [{ data: client }, { data: list }] = await Promise.all([
        task.client_id ? supabase.from('clients').select('id, name').eq('id', task.client_id).maybeSingle() : Promise.resolve({ data: null }),
        task.list_id ? supabase.from('task_lists').select('name').eq('id', task.list_id).maybeSingle() : Promise.resolve({ data: null }),
      ])
      const message = taskAssignedSlack({ task, client, list, by, to: fresh, appUrl })
      const url = await slackUrl()
      let posted = false
      let error = ''
      if (url) {
        try {
          await postSlack(url, message)
          posted = true
        } catch (err) {
          error = err instanceof Error ? err.message : String(err)
        }
      }
      const { error: recErr } = await supabase.from('team_digests').insert(
        fresh.map((n: string) => ({ day, kind: 'task', status: posted ? 'sent' : url ? 'failed' : 'ready', reason: posted ? null : url ? error : 'Slack is not connected', slack_status: posted ? 'sent' : url ? 'failed' : 'off', subject: `task:${id}:assigned:${n.toLowerCase()}`, model: { text: message.text, by, to: n, task: task.title } }))
      )
      return json({ day, posted, to: fresh, text: message.text, error: error || undefined, record_error: recErr?.message })
    }

    // Ken's onboarding tasks, made the moment a client was added ("when we
    // add a new client, automatically add tasks for Ken... make sure it
    // messages CRM updates about Ken's new tasks"): one post listing them,
    // not one per task. Each task is marked told per person the same way a
    // handed-over task is (task:<id>:assigned:<name>), so a later re-save of
    // the same task through task_assigned stays silent.
    if (action === 'onboarding_tasks') {
      const id = String(body.client_id || '')
      if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ error: 'client_id is needed.' }, 400)
      const ids = (Array.isArray(body.task_ids) ? body.task_ids : []).map((t: unknown) => String(t || '').trim()).filter((t: string) => /^[0-9a-f-]{36}$/i.test(t)).slice(0, 20)
      if (!ids.length) return json({ error: 'task_ids is needed.' }, 400)
      const [{ data: client }, { data: rows }] = await Promise.all([
        supabase.from('clients').select('id, name').eq('id', id).maybeSingle(),
        supabase.from('tasks').select('id, title, status, assignees, due_date, created_by, created_at').eq('client_id', id).in('id', ids).neq('status', 'done').order('created_at').order('id'),
      ])
      if (!client) return json({ error: 'No such client.' }, 404)
      const tasks = (rows || []) as { id: string; title: string; status: string; assignees: unknown; due_date: string | null; created_by: string | null }[]
      if (!tasks.length) return json({ day, skipped: 'no open tasks for those ids' })
      const by = String(body.by || '').trim() || String(tasks[0].created_by || '').trim() || (await caller())
      const subjectsOf = (t: { id: string; assignees: unknown }) => (Array.isArray(t.assignees) ? t.assignees : []).map((a: unknown) => String(a || '').trim()).filter(Boolean).map((a: string) => `task:${t.id}:assigned:${a.toLowerCase()}`)
      const all = tasks.flatMap(subjectsOf)
      if (!all.length) return json({ day, skipped: 'nobody on them' })
      const { data: told } = await supabase.from('team_digests').select('subject').eq('kind', 'task').in('subject', all)
      const seen = new Set((told || []).map((t) => t.subject))
      const fresh = tasks.filter((t) => subjectsOf(t).some((s) => !seen.has(s)))
      if (!fresh.length) return json({ day, skipped: 'already announced' })
      const message = onboardingTasksSlack({ client, tasks: fresh, by, appUrl })
      if (!message) return json({ day, skipped: 'nothing to say' })
      const url = await slackUrl()
      let posted = false
      let error = ''
      if (url) {
        try {
          await postSlack(url, message)
          posted = true
        } catch (err) {
          error = err instanceof Error ? err.message : String(err)
        }
      }
      const { error: recErr } = await supabase.from('team_digests').insert(
        fresh.flatMap(subjectsOf).filter((s) => !seen.has(s)).map((subject) => ({ day, kind: 'task', status: posted ? 'sent' : url ? 'failed' : 'ready', reason: posted ? null : url ? error : 'Slack is not connected', slack_status: posted ? 'sent' : url ? 'failed' : 'off', subject, model: { text: message.text, by, client: client.name, onboarding: true } }))
      )
      return json({ day, posted, tasks: fresh.map((t) => t.title), text: message.text, error: error || undefined, record_error: recErr?.message })
    }

    // Ads just published to Meta from the publish page ("did you make so when
    // we publish videos it sends a CRM update"): one post naming who put what
    // out for which client. By the Meta ad ids the publish returned, read
    // back from published_ads so the line carries what was really recorded.
    // Each ad is announced once (published:<ad id>), so a retry or a second
    // publish into another ad set only names the new ones.
    if (action === 'ads_published') {
      const id = String(body.client_id || '')
      if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ error: 'client_id is needed.' }, 400)
      const ids = (Array.isArray(body.ad_ids) ? body.ad_ids : []).map((a: unknown) => String(a || '').trim()).filter((a: string) => /^\d{5,30}$/.test(a)).slice(0, 50)
      if (!ids.length) return json({ error: 'ad_ids is needed.' }, 400)
      const subjects = ids.map((a: string) => `published:${a}`)
      const { data: told } = await supabase.from('team_digests').select('subject').eq('kind', 'publish').in('subject', subjects)
      const seen = new Set((told || []).map((t) => t.subject))
      const freshIds = ids.filter((_: string, i: number) => !seen.has(subjects[i]))
      if (!freshIds.length) return json({ day, skipped: 'already announced' })
      const [{ data: client }, { data: rows }] = await Promise.all([
        supabase.from('clients').select('id, name, meta_ad_account_id').eq('id', id).maybeSingle(),
        supabase.from('published_ads').select('ad_id, ad_name, video_id, campaign_name, adset_name, ad_account_id, stamp, published_by, created_at').eq('client_id', id).in('ad_id', freshIds).order('created_at'),
      ])
      if (!client) return json({ error: 'No such client.' }, 404)
      const recorded = (rows || []) as { ad_id: string; ad_name: string | null; video_id: string | null; campaign_name: string | null; adset_name?: string | null; ad_account_id?: string | null; stamp?: string | null; published_by: string | null }[]
      if (!recorded.length) return json({ day, skipped: 'no recorded ads for those ids' })
      // Picture and copy from the drop and the clip already stored. A miss
      // leaves the sentence, which is what the channel had before.
      let ads: typeof recorded = recorded
      try {
        ads = await storedCreatives({ supabase, supabaseUrl, clientId: id, clientName: client.name, accountId: client.meta_ad_account_id || '', ads: recorded })
      } catch {
        ads = recorded
      }
      const by = String(body.by || '').trim() || String(ads.find((a) => a.published_by)?.published_by || '').trim() || (await caller())
      const message = adsPublishedSlack({ client, ads, by, appUrl })
      if (!message) return json({ day, skipped: 'nothing to say' })
      const url = await slackUrl()
      let posted = false
      let error = ''
      if (url) {
        try {
          await postSlack(url, message)
          posted = true
        } catch (err) {
          error = err instanceof Error ? err.message : String(err)
        }
      }
      const { error: recErr } = await supabase.from('team_digests').insert(
        ads.map((a) => ({ day, kind: 'publish', status: posted ? 'sent' : url ? 'failed' : 'ready', reason: posted ? null : url ? error : 'Slack is not connected', slack_status: posted ? 'sent' : url ? 'failed' : 'off', subject: `published:${a.ad_id}`, model: { text: message.text, by, client: client.name, ad: a.ad_name } }))
      )
      return json({ day, posted, ads: ads.length, text: message.text, error: error || undefined, record_error: recErr?.message })
    }

    // Forms a client filled in that the channel has not heard about: one
    // subject per submission (form:<link id>:<form>). `only` narrows it to
    // one link, for the form page's own call; otherwise the last three days.
    const formsToPost = async (only?: { linkId: string; form: string }) => {
      const since = new Date(Date.now() - 3 * 86400000).toISOString()
      let q = supabase.from('onboarding_links').select('id, client_id, intake_submitted_at, ghl_submitted_at, clients(id, name, archived)')
      q = only ? q.eq('id', only.linkId) : q.or(`intake_submitted_at.gte.${since},ghl_submitted_at.gte.${since}`)
      const { data: links } = await q
      const items: { subject: string; client: { id: string; name: string }; form: string; at: string; task?: string }[] = []
      for (const l of links || []) {
        const c = (l as any).clients
        if (!c || c.archived) continue
        for (const form of ['intake', 'ghl']) {
          const at = form === 'intake' ? l.intake_submitted_at : l.ghl_submitted_at
          if (!at) continue
          if (only && only.form !== form) continue
          if (!only && at < since) continue
          items.push({ subject: `form:${l.id}:${form}`, client: { id: c.id, name: c.name }, form, at })
        }
      }
      if (!items.length) return []
      const { data: done } = await supabase.from('team_digests').select('subject').eq('kind', 'form').in('subject', items.map((i) => i.subject))
      const seen = new Set((done || []).map((d) => d.subject))
      const fresh = items.filter((i) => !seen.has(i.subject))
      // The form's own task ("<Client> Send Video Scripts", made for Ethan by
      // the trigger in supabase/scripts-task.sql the moment the form came
      // in): the line says so, so the channel knows who has the next move.
      const intakeIds = [...new Set(fresh.filter((i) => i.form === 'intake').map((i) => i.client.id))]
      if (intakeIds.length) {
        const { data: made } = await supabase.from('tasks').select('client_id, assignees').in('client_id', intakeIds).ilike('title', '% Send Video Scripts').neq('status', 'done')
        const by = new Map((made || []).map((t) => [t.client_id, Array.isArray(t.assignees) && t.assignees.length ? String(t.assignees[0]) : 'Ethan']))
        for (const it of fresh) if (it.form === 'intake' && by.has(it.client.id)) it.task = `${by.get(it.client.id)}: send the video scripts`
      }
      return fresh
    }
    // A swept post is RECORDED BEFORE it is posted. One row per subject, so
    // each is announced once whatever run carried it; a failed post is
    // recorded too and not retried, the brief log shows why. And a row that
    // cannot be written (a kind the table does not allow: on 2026-11-02 the
    // same Drive folder was posted three times, once per sweep, because
    // 'drive' was not on the list) means no post at all, not a post every
    // quarter hour.
    const recordThenPost = async (kind: string, rows: { subject: string; model: Record<string, unknown> }[], message: { text: string; blocks?: unknown[] } | null) => {
      const url = await slackUrl()
      const { data: made, error: recErr } = await supabase
        .from('team_digests')
        .insert(rows.map((r) => ({ day, kind, status: 'ready', reason: url ? null : 'Slack is not connected', slack_status: url ? 'ready' : 'off', subject: r.subject, model: { text: message?.text, ...r.model } })))
        .select('id')
      if (recErr) return { posted: false, count: rows.length, error: `Not recorded, so not posted: ${recErr.message}` }
      if (!message || !url) return { posted: false, count: rows.length }
      let posted = false
      let error = ''
      try {
        await postSlack(url, message)
        posted = true
      } catch (err) {
        error = err instanceof Error ? err.message : String(err)
      }
      await supabase.from('team_digests').update({ status: posted ? 'sent' : 'failed', reason: posted ? null : error, slack_status: posted ? 'sent' : 'failed' }).in('id', (made || []).map((m) => m.id))
      return { posted, count: rows.length, error: error || undefined }
    }
    const postForms = async (items: { subject: string; client: { id: string; name: string }; form: string; at: string; task?: string }[]) => {
      if (!items.length) return { posted: false, count: 0 }
      return recordThenPost('form', items.map((i) => ({ subject: i.subject, model: { client: i.client, form: i.form, at: i.at, task: i.task || null } })), formSubmittedSlack(items, { appUrl }))
    }

    if (action === 'form_submitted') {
      const token = String(body.token || '').trim()
      const form = body.form === 'ghl' ? 'ghl' : 'intake'
      if (!token) return json({ error: 'token is needed.' }, 400)
      const { data: link } = await supabase.from('onboarding_links').select('id').eq('token', token).eq('revoked', false).maybeSingle()
      if (!link) return json({ error: 'No such link.' }, 404)
      const items = await formsToPost({ linkId: link.id, form })
      if (!items.length) return json({ day, skipped: 'nothing new to say' })
      return json({ day, ...(await postForms(items)) })
    }

    // Drive folders linked that the channel has not heard about ("send CRM
    // update when Google Drive is linked"): one subject per client and folder
    // (drive:<client>:<folder>). `only` narrows it to one client, for the
    // page's own call; otherwise the last three days, by the stamp the
    // trigger puts on the row (supabase/drive-linked.sql). The row says who
    // linked it (the CRM's "You" name) when the page knew.
    type DriveItem = { subject: string; client: { id: string; name: string }; folderId: string; by: string; at: string }
    const drivesToPost = async (only?: { clientId: string }): Promise<DriveItem[]> => {
      const since = new Date(Date.now() - 3 * 86400000).toISOString()
      let q = supabase.from('clients').select('id, name, archived, drive_folder_id, drive_linked_at, drive_linked_by').not('drive_folder_id', 'is', null).gte('drive_linked_at', since)
      if (only) q = q.eq('id', only.clientId)
      const { data: rows } = await q
      const items: DriveItem[] = (rows || [])
        .filter((c) => !c.archived && c.drive_folder_id)
        .map((c) => ({ subject: `drive:${c.id}:${c.drive_folder_id}`, client: { id: c.id, name: c.name }, folderId: String(c.drive_folder_id), by: String(c.drive_linked_by || ''), at: String(c.drive_linked_at || '') }))
      if (!items.length) return []
      const { data: done } = await supabase.from('team_digests').select('subject').eq('kind', 'drive').in('subject', items.map((i) => i.subject))
      const seen = new Set((done || []).map((d) => d.subject))
      return items.filter((i) => !seen.has(i.subject))
    }
    const postDrives = async (items: DriveItem[]) => {
      if (!items.length) return { posted: false, count: 0 }
      return recordThenPost('drive', items.map((i) => ({ subject: i.subject, model: { client: i.client, folder: i.folderId, by: i.by, at: i.at } })), driveLinkedSlack(items, { appUrl }))
    }

    if (action === 'drive_linked') {
      const clientId = String(body.client_id || '')
      if (!/^[0-9a-f-]{36}$/i.test(clientId)) return json({ error: 'client_id is needed.' }, 400)
      const items = await drivesToPost({ clientId })
      if (!items.length) return json({ day, skipped: 'nothing new to say' })
      // The row may be unsigned (no "You" name set in that browser): the
      // call's name, else the login, fills it in.
      const by = String(body.by || '').trim() || (await caller())
      for (const it of items) if (!it.by) it.by = by
      return json({ day, ...(await postDrives(items)) })
    }

    // Pictures and videos put in a client's Meta ad library (2026-12-07:
    // "make sure message is being sent to crm updates channel when statics
    // are added to meta library"): one subject per upload (media:<the
    // media_uploads row>), so each is posted once whatever run carried it.
    // meta-publish calls media_uploaded the moment a call lands, for a Bot and
    // for the client page alike, and the quarter-hour sweep posts any it
    // missed. Recorded under kind 'publish' (something sent to Meta): a kind
    // of its own would need the table's check rule replaced.
    type MediaItem = { subject: string; client: { id: string; name: string }; label: string; type: string; who: string; whoKind: string; at: string }
    const mediaToPost = async (only?: { clientId: string }): Promise<MediaItem[]> => {
      const since = new Date(Date.now() - 3 * 86400000).toISOString()
      let q = supabase.from('media_uploads').select('id, client_id, label, media_type, who, who_kind, created_at, clients(id, name, archived)').eq('status', 'uploaded').gte('created_at', since).order('created_at')
      if (only) q = q.eq('client_id', only.clientId)
      const { data: rows } = await q
      const items: MediaItem[] = (rows || [])
        .filter((r: any) => r.clients && !r.clients.archived)
        .map((r: any) => ({ subject: `media:${r.id}`, client: { id: r.clients.id, name: r.clients.name }, label: String(r.label || ''), type: String(r.media_type || 'image'), who: String(r.who || ''), whoKind: String(r.who_kind || 'team'), at: String(r.created_at || '') }))
      if (!items.length) return []
      const { data: done } = await supabase.from('team_digests').select('subject').eq('kind', 'publish').in('subject', items.map((i) => i.subject))
      const seen = new Set((done || []).map((d) => d.subject))
      return items.filter((i) => !seen.has(i.subject))
    }
    const postMedia = async (items: MediaItem[]) => {
      if (!items.length) return { posted: false, count: 0 }
      return recordThenPost('publish', items.map((i) => ({ subject: i.subject, model: { client: i.client, label: i.label, type: i.type, who: i.who, who_kind: i.whoKind, at: i.at } })), mediaUploadedSlack(items, { appUrl }))
    }

    if (action === 'media_uploaded') {
      const clientId = String(body.client_id || '')
      if (!/^[0-9a-f-]{36}$/i.test(clientId)) return json({ error: 'client_id is needed.' }, 400)
      const items = await mediaToPost({ clientId })
      if (!items.length) return json({ day, skipped: 'nothing new to say' })
      return json({ day, ...(await postMedia(items)) })
    }

    // Our own businesses are on the roster (2026-11-19: "can we include both
    // Horizons in the morning brief"): the brief, its alerts and the weekly
    // status watch their ads like a client's.
    const statusRaw = await fetchStatusRows(supabase, { internalColumn: true, day, ours: true })
    const statusRows = statusFromRows(statusRaw)

    if (action === 'alerts') {
      if (!body.force && (hour >= QUIET_FROM || hour < QUIET_TO)) return json({ day, skipped: 'quiet hours', hour })
      const current = alertKeys(statusRows)
      const { data: open } = await supabase.from('team_alerts').select('key, kind, label, client_id, client_name').is('cleared_at', null)
      // "Ads delivering again" only for a client whose ads are live: a
      // paused or archived client's open alerts close without a word.
      const diff = diffAlerts(current, open || [], { live: liveClientIds(statusRows) })
      const message = alertsSlack(diff, { appUrl })
      const forms = await formsToPost()
      const drives = await drivesToPost()
      const media = await mediaToPost()
      if (body.dry_run) return json({ day, dry_run: true, fresh: diff.fresh, cleared: diff.cleared, message, forms, drives, media })
      // Forms first: a client who just filled theirs in is the best news of
      // the quarter hour. Posted on their own, recorded per submission. Then
      // any Drive folder linked that the page did not manage to tell us.
      const formResult = await postForms(forms)
      const driveResult = await postDrives(drives)
      // And anything put in a Meta library that meta-publish did not manage to tell us.
      const mediaResult = await postMedia(media)

      const url = await slackUrl()
      let posted = false
      let error = ''
      if (message && url) {
        try {
          await postSlack(url, message)
          posted = true
        } catch (err) {
          error = err instanceof Error ? err.message : String(err)
        }
      }
      const now = new Date().toISOString()
      if (diff.fresh.length) {
        await supabase.from('team_alerts').upsert(
          diff.fresh.map((f) => ({ key: f.key, client_id: f.client.id, client_name: f.client.name, kind: f.kind, label: f.label, first_seen: now, last_seen: now, posted_at: posted ? now : null, cleared_at: null })),
          { onConflict: 'key' }
        )
      }
      if (diff.gone.length) await supabase.from('team_alerts').update({ cleared_at: now }).in('key', diff.gone.map((g) => g.key))
      if (message) {
        await record({
          day,
          kind: 'alerts',
          status: posted ? 'sent' : url ? 'failed' : 'ready',
          reason: posted ? null : url ? error : 'Slack is not connected',
          slack_status: posted ? 'sent' : url ? 'failed' : 'off',
          subject: message.text,
          model: { fresh: diff.fresh, cleared: diff.cleared },
        })
      }
      return json({ day, fresh: diff.fresh.length, cleared: diff.cleared.length, posted, forms: formResult.count, drives: driveResult.count, media: mediaResult.count, error: error || formResult.error || driveResult.error || mediaResult.error || undefined })
    }

    // brief and preview
    const wantWeekly = body.weekly ?? dow === 1
    const weekly = wantWeekly ? buildWeeklyStatus({ statusRows, ...(await fetchWeeklyRows(supabase, { day, weeksBack: body.weeks_back || 0 })) }) : null
    // Google pay per lead (Local Services) gets a section of its own: the
    // week's leads per business, our own businesses marked.
    // What the clients logged on their Revenue Tracking tab, for the
    // revenue section. A read that fails leaves the section out; the rest
    // of the brief still goes.
    const since = revenueSince(day)
    const [bizRead, leadRead] = await Promise.all([
      supabase.from('client_business_revenue').select('client_id, month, revenue').gte('month', since),
      supabase.from('client_revenue_months').select('client_id, month, jobs, revenue').gte('month', since),
    ])
    const revenue = { business: bizRead.error ? [] : bizRead.data || [], leads: leadRead.error ? [] : leadRead.data || [] }
    const model = buildBrief({ statusRows, weekly, day, appUrl, payPerLead: payPerLeadFromRows(statusRaw), revenue })
    const subject = briefSubject(model)
    const text = briefText(model)
    const html = briefHtml(model, { agencyName })
    const slack = briefSlack(model)

    if (action === 'preview') {
      return json({ day, subject, text, html, slack, counts: model.counts, weekly: weekly ? { label: weekly.label, totals: weekly.totals, text: weeklyText(weekly, { appUrl }) } : null })
    }

    if (action !== 'brief') return json({ error: `Unknown action "${action}".` }, 400)

    if (!body.force) {
      // 7am Eastern whatever the clocks do: pg_cron runs on UTC, so the job
      // fires at 11:00 and 12:00 UTC and the brief goes out on whichever of
      // those is 7am here (the other is before 7am, or already sent).
      if (hour < QUIET_TO) return json({ day, skipped: 'before 7am Eastern', hour })
      const { data: already } = await supabase.from('team_digests').select('id').eq('day', day).eq('kind', 'brief').eq('status', 'sent').limit(1)
      if (already?.length) return json({ day, skipped: 'already sent today' })
      // Weekends get a brief too (since 2026-10-29); Monday's still carries
      // the weekly status.
    }

    const [url, to] = await Promise.all([slackUrl(), recipients()])
    let slackStatus = url ? 'ready' : 'off'
    let emailStatus = canEmail && to.length ? 'ready' : !to.length ? 'off' : 'not set up'
    const reasons: string[] = []
    if (body.dry_run) return json({ day, dry_run: true, subject, slack: slackStatus, email: emailStatus, recipients: to })

    if (url) {
      try {
        await postSlack(url, slack)
        slackStatus = 'sent'
      } catch (err) {
        slackStatus = 'failed'
        reasons.push(`Slack: ${err instanceof Error ? err.message : String(err)}`)
      }
    }
    if (canEmail && to.length) {
      try {
        await sendEmail({ to, subject, html, text })
        emailStatus = 'sent'
      } catch (err) {
        emailStatus = 'failed'
        reasons.push(`Email: ${err instanceof Error ? err.message : String(err)}`)
      }
    } else if (to.length && !canEmail) {
      reasons.push('Email: add RESEND_API_KEY and REPORT_FROM in Supabase to send the brief by email.')
    }

    // Everything the brief carried counts as posted, so the first alert run
    // of the day does not say it all again.
    const current = alertKeys(statusRows)
    if (current.length) {
      const now = new Date().toISOString()
      await supabase.from('team_alerts').upsert(
        current.map((f) => ({ key: f.key, client_id: f.client.id, client_name: f.client.name, kind: f.kind, label: f.label, first_seen: now, last_seen: now, posted_at: now, cleared_at: null })),
        { onConflict: 'key', ignoreDuplicates: true }
      )
    }

    const sent = slackStatus === 'sent' || emailStatus === 'sent'
    const failed = slackStatus === 'failed' || emailStatus === 'failed'
    const status = sent ? 'sent' : failed ? 'failed' : 'ready'
    await record({
      day,
      kind: 'brief',
      status,
      reason: reasons.join(' ') || (status === 'ready' ? 'Nowhere to send it yet: connect Slack on the Weekly status page.' : null),
      slack_status: slackStatus,
      email_status: emailStatus,
      recipients: to,
      subject,
      model: { counts: model.counts, weekly: weekly ? { label: weekly.label, totals: weekly.totals } : null },
    })
    return json({ day, subject, status, slack: slackStatus, email: emailStatus, recipients: to, reason: reasons.join(' ') || undefined })
  } catch (err) {
    return json({ error: err instanceof Error ? err.message : String(err) }, 500)
  }
})
