// The GoHighLevel build queue.
//
// One job per client, created when their intake form or the GHL registration
// section (?form=ghl) is submitted. The job does not copy their answers.
// ghl_setup stays the source. This file only decides the status, the Slack
// line, and the packet a specialist is handed.
//
// The Slack line is labels: what is filled in and what is still blank.
// It never carries an answer, a token, an EIN, or a login.
//
// Pure. scripts/check-ghl-queue.mjs runs it in Node. The database trigger
// in supabase/ghl-build-queue.sql follows the same labels and the same
// "one job, and a second submit does not make another" rule.

import { containsSecret } from './callSheet.js'

export const GHL_SNAPSHOT = 'WC Master Home Service v1 (Dec 2026)'

export const GHL_JOB_STATUSES = ['queued', 'in_progress', 'built', 'blocked']

/** Labels only. The key is never shown, and the value is never read into the line. */
export const GHL_PACKET_FIELDS = [
  ['legal_business_name', 'legal name'],
  ['business_address', 'street'],
  ['business_city', 'city'],
  ['business_state', 'state'],
  ['business_postal_code', 'ZIP'],
  ['timezone', 'time zone'],
  ['main_phone', 'main phone'],
  ['support_email', 'email'],
  ['ein', 'tax id'],
  ['business_entity_type', 'business type'],
  ['website_url', 'website'],
  ['privacy_policy_url', 'privacy page'],
  ['terms_url', 'terms page'],
  ['authorized_rep_name', 'authorized contact'],
  ['authorized_rep_title', 'contact title'],
  ['authorized_rep_email', 'contact email'],
  ['authorized_rep_phone', 'contact phone'],
  ['preferred_area_code', 'area code'],
  ['booking_url', 'booking link'],
  ['review_link', 'review link'],
  ['service_area', 'service area'],
  ['sms_opt_in_method', 'opt-in method'],
]

const text = (value) => String(value ?? '').replace(/\s+/g, ' ').trim()

/** A 9-digit tax id, with or without the dash, pulled out of a free-text field. */
export function scrubEin(value) {
  return text(String(value ?? '').replace(/\b\d{2}-?\d{7}\b/g, ''))
}

export function present(row, key) {
  if (!row) return false
  if (key === 'ein') return text(row.ein).replace(/\D/g, '').length > 0 || text(row.ein_last4).length > 0
  return text(row[key]) !== ''
}

/** Which packet fields are filled in, by label. The values are not returned. */
export function ghlReadiness(row) {
  const ready = []
  const missing = []
  for (const [key, label] of GHL_PACKET_FIELDS) {
    if (present(row, key)) ready.push(label)
    else missing.push(label)
  }
  return { ready, missing }
}

function slackSafe(value, max = 80) {
  return scrubEin(String(value ?? '').replace(/[&<>]/g, '')).slice(0, max)
}

/**
 * The internal-channel line. `ready` and `missing` are labels from
 * ghlReadiness. Pass no answers, no EIN and no token.
 */
export function ghlSlackText({ name, plan, ready = [], missing = [], url, snapshot = GHL_SNAPSHOT, source = 'intake' } = {}) {
  const who = slackSafe(name, 80) || 'A client'
  const which = slackSafe(plan, 40) || 'No plan yet'
  const from = source === 'ghl' ? 'GHL registration' : 'intake form'
  const have = ready.length ? ready.map((label) => slackSafe(label, 40)).filter(Boolean).join(', ') : 'nothing yet'
  const need = missing.length ? missing.map((label) => slackSafe(label, 40)).filter(Boolean).join(', ') : 'nothing'
  const link = text(url)
  const lines = [
    ':hammer_and_wrench: *GHL build packet ready*',
    `*${who}* · ${which}`,
    `From the ${from}. Snapshot: ${snapshot}`,
    `Ready: ${have}`,
    `Missing: ${need}`,
  ]
  if (link.startsWith('https://') && !link.includes('token') && !link.includes('/onboarding/') && !link.includes('/join/')) {
    lines.push(`<${link}|Open in the CRM>`)
  }
  return lines.join('\n')
}

/** A second submit reuses the job. It does not open another and does not post again. */
export function enqueuePlan(existing, source) {
  if (existing) return { create: false, reason: 'already' }
  if (source !== 'intake' && source !== 'ghl') return { create: false, reason: 'source' }
  return { create: true, status: 'queued', source, snapshot_name: GHL_SNAPSHOT }
}

export function locationProblem(value) {
  const id = text(value)
  if (!id) return ''
  if (!/^[A-Za-z0-9]{8,40}$/.test(id)) return 'The location id should be the GoHighLevel location id, letters and numbers only.'
  return ''
}

/**
 * One change to a job. `do` is claim, built, blocked or location.
 * Returns { error }, { already: true }, or { next, summary }.
 * `next.step` is the onboarding roadmap step `ghl` when that step should move.
 */
export function judgeGhlUpdate(job, { do: action, reason = '', locationId = '', actor = '' } = {}) {
  if (!job) return { error: 'No GHL build job for that client.' }
  const who = scrubEin(actor).slice(0, 80)
  if (containsSecret(reason) || containsSecret(actor) || containsSecret(locationId)) {
    return { error: 'That looks like a password or code. Leave it out.' }
  }
  const locErr = locationProblem(locationId)
  if (text(locationId) && locErr) return { error: locErr }
  const loc = text(locationId)
  const why = scrubEin(reason)
  const same = {
    status: job.status,
    owner: job.owner || null,
    blocked_reason: job.blocked_reason || null,
    location_id: job.location_id || null,
  }

  if (action === 'claim') {
    if (job.status === 'in_progress' && text(job.owner) && text(job.owner) === who) return { already: true, ...same }
    return {
      next: { status: 'in_progress', owner: who || 'GoHighLevel Specialist', blocked_reason: null, location_id: job.location_id || null, step: 'in_progress' },
      summary: 'Claimed the GHL build',
    }
  }
  if (action === 'built') {
    const location = loc || job.location_id || null
    if (job.status === 'built' && (job.location_id || null) === (location || null)) return { already: true, ...same, location_id: location }
    return {
      next: { status: 'built', owner: job.owner || who || null, blocked_reason: null, location_id: location, step: 'done' },
      summary: 'Marked the GHL build built',
    }
  }
  if (action === 'blocked') {
    if (why.length < 3) return { error: 'Say why it is blocked, in a few words.' }
    if (why.length > 500) return { error: 'Keep the reason under 500 characters.' }
    if (job.status === 'blocked' && text(job.blocked_reason) === why) return { already: true, ...same }
    return {
      next: { status: 'blocked', owner: job.owner || who || null, blocked_reason: why, location_id: job.location_id || null, step: 'todo' },
      summary: `Marked the GHL build blocked: ${why}`,
    }
  }
  if (action === 'location') {
    if (!loc) return { error: 'A location id is needed.' }
    if ((job.location_id || '') === loc) return { already: true, ...same, location_id: loc }
    return {
      next: { status: job.status, owner: job.owner || null, blocked_reason: job.status === 'blocked' ? job.blocked_reason || null : null, location_id: loc, step: null },
      summary: 'Saved the GoHighLevel location id',
    }
  }
  return { error: 'do has to be claim, built, blocked or location.' }
}

/**
 * Link or unlink a HighLevel location id for a client that may have no
 * build job. `taken` is the other client that already holds this location
 * in ghl_location_links, ghl_build_jobs or ghl_location_tokens, if any.
 * Returns { error }, { already: true }, or { next, summary }.
 * `next` is the location id to store, or null to delete the row.
 */
export function judgeGhlLocationLink({
  clientId = '',
  currentLink = '',
  jobLocation = '',
  locationId,
  unlink = false,
  why = '',
  taken = null,
} = {}) {
  if (containsSecret(why) || containsSecret(locationId)) {
    return { error: 'That looks like a password or code. Leave it out.' }
  }
  const reason = text(why)
  if (!reason) return { error: 'Say why, in a few words.' }
  if (reason.length > 500) return { error: 'Keep why under 500 characters.' }

  const held = text(currentLink)
  const jobLoc = text(jobLocation)

  if (unlink) {
    if (!held) return { already: true, location_id: null }
    return { next: null, before: held, after: null, summary: 'Unlinked the HighLevel location id' }
  }

  if (locationId === null) return { error: 'A location id is needed, or pass do: "unlink".' }
  const locErr = locationProblem(locationId)
  const loc = text(locationId)
  if (!loc) return { error: 'A location id is needed, or pass do: "unlink".' }
  if (locErr) return { error: locErr }

  if (jobLoc && jobLoc !== loc) {
    return { error: `This client already has location ${jobLoc} on the GHL build job. Change it with update_ghl_job do:'location'.` }
  }
  if (taken && taken.client_id && taken.client_id !== clientId) {
    const who = text(taken.name) || 'another client'
    return { error: `That location id is already linked to ${who}.` }
  }
  if (held === loc) return { already: true, location_id: loc }
  return {
    next: loc,
    before: held || null,
    after: loc,
    summary: held ? 'Changed the HighLevel location id' : 'Linked the HighLevel location id',
  }
}

const OPEN = new Set(['queued', 'in_progress', 'blocked'])

/** status open (the default) is everything not built. all is every job. */
export function filterGhlJobs(jobs, { status = 'open', clientId = '' } = {}) {
  const want = text(status) || 'open'
  const id = text(clientId)
  return (jobs || []).filter((job) => {
    if (!job) return false
    if (id && job.client_id !== id) return false
    if (want === 'all') return true
    if (want === 'open') return OPEN.has(job.status)
    return job.status === want
  })
}

export function crmClientUrl(origin, clientId) {
  const base = String(origin || 'https://crm.workingclassgroup.com').replace(/\/$/, '')
  return `${base}/client/${clientId}`
}
