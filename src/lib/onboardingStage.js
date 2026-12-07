// Where a client is in onboarding, worked out from data the CRM already has.
//
// One stage per client. The board and the Bot door both call this, so they
// cannot disagree. A person can set a different stage, with a reason; that
// override is what shows until they clear it. The automatic stage never
// moves backwards: a later signal can advance it, and unsetting something
// does not drop it. On hold is only ever set by a person.
//
// Client updates (the U1–U8 emails and texts) stay off. reminderDraft only
// builds a message to copy. Nothing here sends email or SMS.
//
// Pure. scripts/check-onboarding-board.mjs runs it in Node.

import { accessOverdue, accessWaitHours, phonePlan, requiredAccessPlatforms } from './accessTracker.js'
import { containsSecret, einLast4 } from './callSheet.js'
import { FORM_FIELDS, KEY_CHECKUP_KEYS, fieldSatisfied, mergeAnswers, progress } from './clientForm.js'
import { onFoundation, tierLabel, tierOf, TIER_BY_NUMBER } from './clientTiers.js'
import { ghlReadiness, scrubEin } from './ghlQueue.js'

export const CLIENT_UPDATES_KEY = 'client_updates_enabled'

/** The stages, in order. Call booked can sit beside Building as a badge. */
export const STAGES = [
  { key: 'link_sent', n: 0, name: 'Link sent', owner: 'Owner', nextUp: 'Sign up' },
  { key: 'paid', n: 1, name: 'Paid', owner: 'Client Success Manager', nextUp: 'Sign up' },
  { key: 'form_in_progress', n: 2, name: 'Form in progress', owner: 'Client Success Manager', nextUp: 'Sign up' },
  { key: 'form_done', n: 3, name: 'Form done', owner: 'GoHighLevel Specialist', nextUp: 'Sign up' },
  { key: 'building', n: 4, name: 'Building', owner: 'GoHighLevel Specialist', nextUp: 'Build' },
  { key: 'call_booked', n: 5, name: 'Call booked', owner: 'Client Success Manager', nextUp: 'Access' },
  { key: 'ghl_ready', n: 6, name: 'GHL ready for the call', owner: 'GoHighLevel Specialist', nextUp: 'Build' },
  { key: 'access_call_done', n: 7, name: 'Access call done', owner: 'Call lead', nextUp: 'Access' },
  { key: 'access_verified', n: 8, name: 'Access verified', owner: 'Client Success Manager', nextUp: 'Access' },
  { key: 'ready_for_ads', n: 9, name: 'Ready for ads', owner: 'Meta Ads Manager', nextUp: 'Launch' },
  { key: 'launched', n: 10, name: 'Launched', owner: 'Meta / Google Ads Manager', nextUp: 'Run' },
  { key: 'on_hold', n: -1, name: 'On hold', owner: 'Client Success Manager', nextUp: 'Sign up', manual: true },
]

const BY_KEY = Object.fromEntries(STAGES.map((stage) => [stage.key, stage]))
const RANK = Object.fromEntries(STAGES.map((stage) => [stage.key, stage.n]))
const READY = new Set(['done', 'review'])
const ACCEPTED = new Set(['accepted', 'verified'])
const PORTING = 'Port the advertised number into HighLevel'
const HOUR = 3600000
const DAY = 24 * HOUR

export const stageByKey = (key) => BY_KEY[key] || null
export const stageRank = (key) => (Object.prototype.hasOwnProperty.call(RANK, key) ? RANK[key] : -1)

const text = (value) => String(value ?? '').replace(/\s+/g, ' ').trim()

/** Eastern calendar day, YYYY-MM-DD, for the business-day count. */
export function easternDay(date) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(date)
}

function weekday(iso) {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay()
}

/** Whole weekdays strictly after `from` and up to `now`, on the Eastern calendar. */
export function businessDaysSince(fromIso, now) {
  if (!fromIso) return 0
  const start = easternDay(new Date(fromIso))
  const end = easternDay(now instanceof Date ? now : new Date(now))
  if (!start || !end || start >= end) return 0
  let n = 0
  const [y, m, d] = start.split('-').map(Number)
  const cursor = new Date(Date.UTC(y, m - 1, d))
  for (let i = 0; i < 400; i++) {
    cursor.setUTCDate(cursor.getUTCDate() + 1)
    const iso = cursor.toISOString().slice(0, 10)
    if (iso > end) break
    const day = weekday(iso)
    if (day !== 0 && day !== 6) n++
  }
  return n
}

function hoursSince(fromIso, now) {
  if (!fromIso) return 0
  const then = new Date(fromIso).getTime()
  if (Number.isNaN(then)) return 0
  return Math.max(0, (now.getTime() - then) / HOUR)
}

function daysSince(fromIso, now) {
  return Math.floor(hoursSince(fromIso, now) / 24)
}

function bothPaid(snap) {
  const signup = snap.signup
  // No signup means the client was added by hand. No state means this caller
  // could not see the payment flags, so we do not invent a second-payment wait.
  if (!signup || !signup.state) return true
  const fee = Number(signup.setup_fee) || 0
  const setup = fee <= 0 || signup.state.setup_paid === true
  return setup && signup.state.monthly_started === true
}

function unlockedAt(snap) {
  const state = snap.signup?.state || {}
  const stamps = [state.setup_paid_on, state.monthly_started_on].filter(Boolean).map((v) => new Date(v).getTime()).filter((n) => !Number.isNaN(n))
  if (stamps.length) return new Date(Math.max(...stamps)).toISOString()
  return snap.client?.created_at || snap.signup?.created_at || null
}

function stepStatus(snap, key) {
  const step = (snap.steps || []).find((row) => row.step_key === key || row.step === key)
  return step?.status || ''
}

function porting(snap) {
  return phonePlan(snap.answers || {}) === PORTING
}

function formIn(snap) {
  return Boolean(snap.link?.intake_submitted_at || snap.ghlSubmitted)
}

/**
 * The sub-account is far enough along to show on the call.
 * A built queue job is that signal: the other roadmap steps stay open for
 * their own owners. With no job, the old rule stands (the live switch when
 * there are no steps, otherwise ghl, missed call, landing, and phone).
 */
export function ghlReady(snap) {
  if (snap.ghlJob?.status === 'built' && formIn(snap)) return true
  const steps = snap.steps || []
  if (!steps.length) return snap.client?.ghl_active === true && formIn(snap)
  const keys = ['ghl', 'missed_call', 'landing', ...(porting(snap) ? [] : ['phone'])]
  return keys.every((key) => READY.has(stepStatus(snap, key)))
}

export function ghlBuilding(snap) {
  if (snap.ghlJob?.status === 'built') return false
  if (snap.ghlJob?.status === 'in_progress') return true
  return stepStatus(snap, 'ghl') === 'in_progress'
}

function requiredPlatforms(snap) {
  if (Array.isArray(snap.requiredPlatforms)) return snap.requiredPlatforms
  return requiredAccessPlatforms(snap.client || {}, { answers: snap.answers || {}, intake: snap.intake || {} })
}

function accessRows(snap) {
  const need = new Set(requiredPlatforms(snap))
  return (snap.access || []).filter((row) => need.has(row.platform))
}

function accessAllAccepted(snap) {
  const rows = accessRows(snap)
  const need = requiredPlatforms(snap)
  if (!need.length) return false
  const by = new Map(rows.map((row) => [row.platform, row]))
  return need.every((key) => ACCEPTED.has(by.get(key)?.status))
}

function live(snap) {
  const client = snap.client || {}
  return client.meta_ads_active === true || client.lsa_active === true || snap.googleLive === true
}

/**
 * The stage the signals say, before the override and the "never backwards" rule.
 * Call booked is the main stage only when the build has not started. Once
 * Building or GHL ready is true, the call stays a badge.
 */
export function automaticStage(snap) {
  if (!snap.client) {
    if (snap.signup && snap.signup.revoked !== true) return 'link_sent'
    return ''
  }
  if (live(snap)) return 'launched'
  if (snap.client.ready_for_ads === true) return 'ready_for_ads'
  const callDone = snap.callDone === true
  if (callDone && accessAllAccepted(snap)) return 'access_verified'
  if (callDone) return 'access_call_done'
  if (ghlReady(snap)) return 'ghl_ready'
  if (ghlBuilding(snap)) return 'building'
  if (snap.link?.access_call_at) return 'call_booked'
  if (snap.link?.intake_submitted_at) return 'form_done'
  if (snap.link?.intake_started_at) return 'form_in_progress'
  return 'paid'
}

function autoEvents(events) {
  return (events || []).filter((row) => row && row.source === 'auto' && stageByKey(row.stage) && row.stage !== 'on_hold')
}

function floorStage(events) {
  let best = ''
  let rank = -1
  for (const row of autoEvents(events)) {
    if (stageRank(row.stage) > rank) {
      best = row.stage
      rank = stageRank(row.stage)
    }
  }
  return best
}

function signalTime(stage, snap) {
  const link = snap.link || {}
  if (stage === 'link_sent') return snap.signup?.created_at || link.created_at || null
  if (stage === 'paid') return snap.client?.created_at || null
  if (stage === 'form_in_progress') return link.intake_started_at || null
  if (stage === 'form_done') return link.intake_submitted_at || null
  if (stage === 'call_booked') return null
  if (stage === 'access_call_done') return snap.callDoneAt || null
  if (stage === 'access_verified') {
    const stamps = accessRows(snap).map((row) => row.verified_at || row.accepted_at).filter(Boolean)
    if (!stamps.length) return null
    return stamps.sort().at(-1)
  }
  return null
}

function eventTime(events, stage) {
  const hits = autoEvents(events).filter((row) => row.stage === stage && row.at)
  if (!hits.length) return null
  return hits.map((row) => row.at).sort().at(-1)
}

/** 16 key checkup answers plus the required intake answers, without counting a key twice. */
export function formCompletion(answers = {}, ctx = {}) {
  const form = progress(answers, undefined, ctx)
  const keyDone = KEY_CHECKUP_KEYS.filter((key) => {
    const field = FORM_FIELDS.find((item) => item.key === key)
    return field ? fieldSatisfied(field, answers, ctx) : text(answers[key]) !== ''
  }).length
  const alreadyRequired = new Set(FORM_FIELDS.filter((field) => field.keyCheckup && field.required).map((field) => field.key))
  const extra = KEY_CHECKUP_KEYS.filter((key) => !alreadyRequired.has(key))
  const extraDone = extra.filter((key) => {
    const field = FORM_FIELDS.find((item) => item.key === key)
    return field ? fieldSatisfied(field, answers, ctx) : text(answers[key]) !== ''
  }).length
  const done = form.required + extraDone
  const total = form.requiredTotal + extra.length
  return {
    pct: total ? Math.round((done / total) * 100) : 0,
    required: form.required,
    requiredTotal: form.requiredTotal,
    keyDone,
    keyTotal: KEY_CHECKUP_KEYS.length,
  }
}

function openAccessLine(snap, now) {
  const rows = accessRows(snap).filter((row) => !ACCEPTED.has(row.status))
  if (!rows.length) return ''
  const overdue = rows.filter((row) => accessOverdue(row, now.getTime()))
  const row = (overdue[0] || rows[0])
  const label = row.platform === 'meta' ? 'Meta' : row.platform === 'google_ads' ? 'Google Ads' : row.platform === 'google_lsa' ? 'Google LSA' : row.platform === 'gbp' ? 'Google Business Profile' : row.platform === 'website_dns' ? 'Website' : row.platform === 'gohighlevel' ? 'GoHighLevel' : row.platform === 'lc_phone' ? 'LC Phone' : 'Access'
  const hours = accessWaitHours(row, now.getTime())
  if (hours != null && hours >= 48) {
    const days = Math.max(1, Math.round(hours / 24))
    return `${label} access open ${days} day${days === 1 ? '' : 's'}`
  }
  return `${label} access not accepted`
}

function launchLine(snap) {
  const missing = (snap.launchMissing || []).map((item) => text(item)).filter(Boolean)
  if (!missing.length) return ''
  return `Launch gate: ${missing[0]}`
}

/** The one thing in the way, in the order a person would clear them. */
function blockerLine(snap, stage, now) {
  if (stage === 'launched') return ''
  if (stage === 'on_hold') {
    const access = openAccessLine(snap, now)
    if (access && access.includes('open')) return access
    return snap.override?.reason ? `On hold: ${text(snap.override.reason)}` : 'On hold'
  }
  if (snap.client && snap.signup && !bothPaid(snap)) return 'Waiting on 2nd payment'
  if (!snap.client) return snap.signup?.opened_at ? 'Waiting on payment' : 'Link not opened'
  if (!snap.link?.intake_started_at && !snap.link?.intake_submitted_at) return 'Form not started'
  if (!snap.link?.intake_submitted_at) return 'Form not submitted'
  const submitted = true
  const pastCall = stageRank(stage) >= stageRank('access_call_done')
  if (submitted && !snap.link?.access_call_at && !snap.callDone && !pastCall) return 'Access call not booked'
  if (submitted && !ghlBuilding(snap) && !ghlReady(snap) && stageRank(stage) <= stageRank('form_done')) return 'GHL not built'
  if (submitted && !snap.client?.drive_folder_id && stageRank(stage) < stageRank('launched')) return 'Drive folder: missing'
  if (snap.link?.access_call_at && !ghlReady(snap) && !snap.callDone && stageRank(stage) <= stageRank('ghl_ready')) return 'GHL not ready for the call'
  if (!snap.callDone && snap.link?.access_call_at && new Date(snap.link.access_call_at).getTime() < now.getTime()) return 'Access call not marked done'
  const access = openAccessLine(snap, now)
  if (access && (snap.callDone || stageRank(stage) >= stageRank('access_call_done'))) return access
  if (stageRank(stage) >= stageRank('access_call_done') && snap.client?.ready_for_ads !== true) {
    const gate = launchLine(snap)
    if (gate) return gate
  }
  if (access && stageRank(stage) >= stageRank('form_done')) return access
  return ''
}

export function currentBlocker(snap, stage, now) {
  const line = blockerLine(snap, stage, now)
  if (snap.ghlJob?.status !== 'blocked') return line
  const why = scrubEin(snap.ghlJob.blocked_reason)
  if (!why) return line
  if (!line || line.startsWith('GHL ')) return `GHL blocked: ${why}`
  return line
}

function slaOverdue(snap, stage, now, enteredAt) {
  if (stage === 'on_hold' || stage === 'launched' || stage === 'ready_for_ads') return false
  if (stage === 'link_sent') return !snap.signup?.opened_at && hoursSince(snap.signup?.created_at || snap.link?.created_at, now) >= 48
  if (stage === 'paid') {
    if (!bothPaid(snap)) return false
    if (snap.link?.intake_started_at) return false
    return hoursSince(unlockedAt(snap), now) >= 24
  }
  if (stage === 'form_in_progress') {
    const activity = snap.intake?.updated_at || snap.link?.intake_started_at
    return hoursSince(activity, now) >= 24
  }
  if (stage === 'form_done' && !ghlBuilding(snap) && !ghlReady(snap)) {
    if (businessDaysSince(snap.link?.intake_submitted_at, now) >= 1) return true
  }
  if (stage === 'building' && businessDaysSince(enteredAt, now) >= 2) return true
  if (snap.link?.intake_submitted_at && !snap.link?.access_call_at && !snap.callDone && hoursSince(snap.link.intake_submitted_at, now) >= 48) return true
  if (snap.link?.access_call_at && !ghlReady(snap) && !snap.callDone) {
    const call = new Date(snap.link.access_call_at).getTime()
    if (!Number.isNaN(call) && call > now.getTime() && call - now.getTime() <= DAY) return true
  }
  if (accessRows(snap).some((row) => accessOverdue(row, now.getTime()))) return true
  return false
}

export function planName(client, signup) {
  if (client && onFoundation(client)) return 'The Foundation'
  if (client) return tierLabel(tierOf(client).tier)
  const tier = TIER_BY_NUMBER[Number(signup?.tier)]
  return tier ? tier.short : 'No plan yet'
}

/**
 * One board row. `log` is an automatic history row to write the first time
 * this stage is seen. The caller writes it. This function does not.
 */
export function boardRow(snap, now = new Date()) {
  const when = now instanceof Date ? now : new Date(now)
  const auto = automaticStage(snap)
  const override = snap.override && stageByKey(snap.override.stage) ? snap.override : null
  let stage = auto
  let source = 'auto'
  if (override) {
    stage = override.stage
    source = 'override'
  } else if (auto) {
    const floor = floorStage(snap.events)
    if (floor && stageRank(floor) > stageRank(auto)) stage = floor
  }
  const meta = stageByKey(stage)
  const entered = eventTime(snap.events, stage) || signalTime(stage, snap)
  const days = entered ? daysSince(entered, when) : 0
  const completion = snap.client ? formCompletion(snap.answers || {}, { uploads: snap.uploads || [] }) : { pct: 0, required: 0, requiredTotal: 0, keyDone: 0, keyTotal: KEY_CHECKUP_KEYS.length }
  const packet = snap.ghlJob ? ghlReadiness(snap.ghl || {}) : null
  const ghlJob = snap.ghlJob
    ? {
        status: snap.ghlJob.status || '',
        owner: text(snap.ghlJob.owner),
        blocked_reason: scrubEin(snap.ghlJob.blocked_reason),
        location_id: text(snap.ghlJob.location_id),
        snapshot_name: text(snap.ghlJob.snapshot_name),
        source: snap.ghlJob.source || '',
        created_at: snap.ghlJob.created_at || null,
        started_at: snap.ghlJob.started_at || null,
        built_at: snap.ghlJob.built_at || null,
        ready: packet.ready,
        missing: packet.missing,
      }
    : null
  const callAt = snap.link?.access_call_at || null
  const showCall = Boolean(callAt) && !snap.callDone && stageRank(stage) >= stageRank('form_done') && stageRank(stage) < stageRank('access_call_done')
  const overdue = stage === 'on_hold' ? accessRows(snap).some((row) => accessOverdue(row, when.getTime())) : slaOverdue(snap, stage, when, entered || when.toISOString())
  const log = source === 'auto' && stage && !eventTime(snap.events, stage)
    ? { stage, at: signalTime(stage, snap) || when.toISOString(), source: 'auto' }
    : null
  return {
    client_id: snap.client?.id || null,
    ready_for_ads: snap.client?.ready_for_ads === true,
    signup_id: snap.client ? null : snap.signup?.id || null,
    name: snap.client?.name || snap.signup?.business_name || 'New client',
    plan: planName(snap.client, snap.signup),
    paused: Boolean(snap.client?.paused_at),
    stage,
    stage_name: meta?.name || '',
    next_up: meta?.nextUp || '',
    owner: meta?.owner || '',
    percent: completion.pct,
    key_done: completion.keyDone,
    key_total: completion.keyTotal,
    required_done: completion.required,
    required_total: completion.requiredTotal,
    blocking: currentBlocker(snap, stage, when),
    days_in_stage: days,
    overdue,
    waiting_on_second_payment: Boolean(snap.client && snap.signup && !bothPaid(snap)),
    call_booked_at: showCall ? callAt : null,
    drive_folder: Boolean(snap.client?.drive_folder_id),
    form_started_at: snap.link?.intake_started_at || null,
    form_submitted_at: snap.link?.intake_submitted_at || null,
    ghl_job: ghlJob,
    override: override ? { stage: override.stage, reason: text(override.reason), at: override.set_at || override.at || null } : null,
    automatic_stage: auto,
    source,
    log,
  }
}

/**
 * Who belongs on the board. The staff page and the Bot door both use this.
 * A signup with no client stays. A client stays while they are still
 * onboarding: not ready for ads, or not live yet. Fully live means ads are
 * running and ready_for_ads is true, and those stay off unless includeLive
 * is set (Show launched, and include_launched).
 */
export function onTheBoard(row, { includeLive = false } = {}) {
  if (!row?.stage) return false
  if (includeLive) return true
  return !(row.stage === 'launched' && row.ready_for_ads === true)
}

/** Open signup links that are not a client yet, then every client still in play. */
export function boardRows(snaps, now = new Date()) {
  return (snaps || []).map((snap) => boardRow(snap, now)).filter((row) => row.stage)
}

export function overrideProblem(stage, reason) {
  if (!stageByKey(stage)) return 'Pick a stage.'
  const why = text(reason)
  if (why.length < 3) return 'Say why, in a few words.'
  if (why.length > 500) return 'Keep the reason under 500 characters.'
  if (containsSecret(why)) return 'That looks like a password or code. Leave it out.'
  return ''
}

export function formatCallEt(iso) {
  if (!iso) return 'not booked yet'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return 'not booked yet'
  return `${new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(date)} ET`
}

/**
 * The message a person can copy. Client updates stay a copy: this never sends.
 * `updatesOn` only changes the line at the top. The message is still a draft.
 */
export function reminderDraft(row, { link = '', updatesOn = false } = {}) {
  const first = text(row?.name).split(' ')[0] || 'there'
  const business = text(row?.name) || 'your business'
  const pct = Number(row?.percent) || 0
  const form = link || '(form link)'
  let body
  const stage = row?.stage
  if (stage === 'call_booked' || stage === 'building' || stage === 'ghl_ready' || (row?.call_booked_at && stage === 'form_done')) {
    body = [
      'Subject: Before your call: 3 things to have ready',
      '',
      `Hi ${first}, quick prep for our call ${formatCallEt(row.call_booked_at)}:`,
      '1. Be at a computer, logged into Facebook Business, Google, and your website/domain.',
      '2. Have the person who gets your Meta and Google verification codes on the call or reachable by phone.',
      '3. Download the free LeadConnector app if you can.',
    ].join('\n')
  } else if (stage === 'access_call_done' || stage === 'access_verified') {
    body = [
      "Subject: Recap from today's call",
      '',
      `Hi ${first}, here's where things stand for ${business}:`,
      `Still open: ${row.blocking || 'nothing on the board right now'}.`,
      "We'll send your ads for review before anything goes live.",
    ].join('\n')
  } else if (stage === 'ready_for_ads') {
    body = [
      'Subject: Your first ads are ready to look at',
      '',
      `Hi ${first}, your first ads for ${business} are ready for a look.`,
      'Tell us what to change, or say "approved". Nothing goes live until you do.',
    ].join('\n')
  } else if (stage === 'launched') {
    body = [`Subject: You're live`, '', `Hi ${first}, ${business} is live. We'll keep an eye on the ads from here.`].join('\n')
  } else {
    body = [
      'Subject: Your business form is saved where you left it',
      '',
      `Hi ${first}, you're ${pct}% through your business form. Pick up where you left off: ${form}`,
      'The more you tell us, the better your ads and scripts will be.',
    ].join('\n')
  }
  const banner = updatesOn
    ? 'Not sent. Client updates are marked on, and this CRM still does not email or text. Copy this and send it yourself.'
    : 'Not sent. Client updates (U1–U8) are off. Copy this if you want to send it yourself.'
  return `${banner}\n\n${body}`
}

/** Copy the live form link. Make a new one only when every link is revoked. */
export function resendDecision(links) {
  const live = (links || []).find((row) => row && row.revoked !== true && text(row.token))
  if (live) return { regenerate: false, token: live.token }
  return { regenerate: true, token: '' }
}

export function updatesAreOn(value) {
  return text(value).toLowerCase() === 'on'
}

function byClient(rows) {
  const map = new Map()
  for (const row of rows || []) {
    if (!row?.client_id) continue
    const list = map.get(row.client_id) || []
    list.push(row)
    map.set(row.client_id, list)
  }
  return map
}

function ghlForForm(row) {
  if (!row) return null
  const copy = { ...row }
  const last = einLast4(copy.ein)
  delete copy.ein
  if (last) copy.ein_last4 = last
  return copy
}

/**
 * Turn the tables the board reads into the snapshots boardRow expects.
 * The full EIN is dropped before answers are built. Tokens are not copied
 * onto the snapshot the row is built from, except `formToken` on the link
 * side, which only the staff page uses to copy a link and which the Bot
 * door leaves off the answer it returns.
 */
export function snapshotsFromRecords(records = {}, now = new Date()) {
  const links = byClient(records.links)
  const intakes = new Map((records.intakes || []).filter((row) => row?.client_id).map((row) => [row.client_id, row]))
  const ghl = new Map((records.ghl || []).filter((row) => row?.client_id).map((row) => [row.client_id, row]))
  const steps = byClient(records.steps)
  const access = byClient(records.access)
  const events = byClient(records.events)
  const uploads = byClient(records.uploads)
  const calls = byClient(records.callSteps)
  const sheets = new Map((records.sheets || []).filter((row) => row?.client_id).map((row) => [row.client_id, row]))
  const overrides = new Map((records.overrides || []).filter((row) => row?.client_id).map((row) => [row.client_id, row]))
  const jobs = new Map((records.ghlJobs || []).filter((row) => row?.client_id).map((row) => [row.client_id, row]))
  const missing = records.launchMissing || {}
  const google = records.googleLive || {}
  const signupsByClient = new Map()
  const loose = []
  for (const signup of records.signups || []) {
    if (!signup || signup.revoked === true) continue
    if (signup.client_id) {
      const prev = signupsByClient.get(signup.client_id)
      if (!prev || String(signup.created_at || '') > String(prev.created_at || '')) signupsByClient.set(signup.client_id, signup)
    } else loose.push(signup)
  }
  const snaps = []
  for (const client of records.clients || []) {
    if (!client || client.archived === true || client.is_internal === true) continue
    const intake = intakes.get(client.id) || null
    const sheet = sheets.get(client.id)
    const answers = mergeAnswers({}, intake, ghlForForm(ghl.get(client.id)), { client_name: client.name })
    const plan = sheet?.answers?.['113'] || sheet?.answers?.[113]
    if (plan) answers['113'] = plan
    const linkRows = links.get(client.id) || []
    const link = linkRows.find((row) => row.revoked !== true) || linkRows[0] || null
    const callRows = calls.get(client.id) || []
    const doneAt = callRows.map((row) => row.done_at).filter(Boolean).sort().at(-1) || null
    snaps.push({
      now,
      client,
      signup: signupsByClient.get(client.id) || null,
      link,
      intake,
      answers,
      steps: steps.get(client.id) || [],
      access: access.get(client.id) || [],
      uploads: uploads.get(client.id) || [],
      events: events.get(client.id) || [],
      override: overrides.get(client.id) || null,
      callDone: callRows.length > 0,
      callDoneAt: doneAt,
      launchMissing: missing[client.id] || [],
      googleLive: google[client.id] === true,
      ghlSubmitted: Boolean(link?.ghl_submitted_at || ghl.get(client.id)?.completed_at),
      ghlJob: jobs.get(client.id) || null,
      ghl: ghlForForm(ghl.get(client.id)),
    })
  }
  for (const signup of loose) {
    snaps.push({ now, client: null, signup, link: null, events: [], access: [], steps: [] })
  }
  return snaps
}

/** The same flags client_signup_state returns, from payment rows the caller can see. */
export function signupStateFromPayments(signup, payments = []) {
  const fee = Number(signup?.setup_fee) || 0
  const mine = (payments || []).filter((row) => row && row.client_id && row.client_id === signup?.client_id && row.status === 'paid')
  const setup = mine.filter((row) => row.payment_type === 'setup')
  const monthly = mine.filter((row) => row.payment_type === 'monthly')
  const sum = setup.reduce((n, row) => n + (Number(row.amount) || 0), 0)
  const dates = (rows) => rows.map((row) => row.paid_date).filter(Boolean).sort()
  return {
    setup_paid: fee <= 0 || sum >= fee - 0.5,
    setup_paid_on: dates(setup).at(-1) || null,
    monthly_started: monthly.length > 0,
    monthly_started_on: dates(monthly)[0] || null,
  }
}

/**
 * Keep a state already on the signup. Otherwise fill it from payments.
 * `payments` must be an array the caller actually read. Null means the
 * payments were not visible, and the signup is left without a state so the
 * board does not invent "Waiting on 2nd payment".
 */
export function signupsWithState(signups, payments) {
  if (!Array.isArray(payments)) return signups || []
  return (signups || []).map((signup) => (signup?.state ? signup : { ...signup, state: signupStateFromPayments(signup, payments) }))
}

/** The staff page may copy a token. The Bot door must not be handed one. */
export function formToken(snap) {
  const link = snap?.link
  if (!link || link.revoked === true || !link.token) return ''
  return String(link.token)
}
