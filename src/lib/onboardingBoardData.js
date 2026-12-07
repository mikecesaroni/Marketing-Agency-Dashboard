// Reads the tables the onboarding board is built from, and writes the two
// things only a person does: an override, and a new form link when the old
// one was revoked. Nothing in this file sends email or SMS.
//
// The browser and the Bot door both call loadBoardRecords. The Bot door
// does not call the writes.

import { einLast4 } from './callSheet.js'
import { boardRow, snapshotsFromRecords, signupsWithState, updatesAreOn, CLIENT_UPDATES_KEY, formToken } from './onboardingStage.js'
import { fetchAllRows } from './pagedQuery.js'

async function rowsOf(run) {
  try {
    const res = await run()
    if (!res || res.error) return []
    return res.data || []
  } catch {
    return []
  }
}

function sinceDay(days) {
  return new Date(Date.now() - days * 86400000).toISOString().slice(0, 10)
}

function withoutEin(row) {
  if (!row) return row
  const copy = { ...row }
  const last = einLast4(copy.ein)
  delete copy.ein
  if (last) copy.ein_last4 = last
  return copy
}

async function googleLiveRows(supabase) {
  try {
    return await fetchAllRows(() =>
      supabase.from('google_campaign_daily').select('client_id, date, campaign_id').eq('campaign_status', 'ENABLED').gte('date', sinceDay(14)).order('date')
    )
  } catch {
    return []
  }
}

/** The signup list a teammate can run (it hides payment rows). Else the table plus payments. A payment read that fails stays unknown, so the board does not invent a second-payment wait. */
async function loadSignups(supabase) {
  try {
    const res = await supabase.rpc('client_signups_list')
    if (res && !res.error && Array.isArray(res.data)) return res.data
  } catch {
    /* The Bot door's key reads the tables instead. */
  }
  const signups = await rowsOf(() => supabase.from('client_signups').select('id, token, business_name, tier, monthly_fee, setup_fee, created_at, opened_at, client_id, revoked'))
  let payments = null
  try {
    const res = await supabase.from('payments').select('client_id, payment_type, status, amount, paid_date')
    if (res && !res.error) payments = res.data || []
  } catch {
    payments = null
  }
  return signupsWithState(signups, payments)
}

/**
 * Everything the stage function needs. A missing new table comes back empty
 * so the board still lists clients before supabase/onboarding-board.sql is run.
 * `clientId` limits the read to one client.
 */
export async function loadBoardRecords(supabase, { clientId = '' } = {}) {
  const id = String(clientId || '')
  const clientQuery = () => {
    // clients has no created_at. Asking for it fails the whole read, and the
    // board then lists only signups that were never tied to a client.
    const q = supabase.from('clients').select('id, name, tier, foundation, monthly_fee, paused_at, archived, is_internal, ready_for_ads, drive_folder_id, meta_ads_active, lsa_active, ghl_active, meta_ad_account_id, google_ads_customer_id, gbp_optimized, lsa_customer_id, lsa_budget_per_day')
    return id ? q.eq('id', id) : q
  }
  const scoped = (name, columns) => rowsOf(() => {
    const q = supabase.from(name).select(columns)
    return id ? q.eq('client_id', id) : q
  })

  const [clients, links, intakes, ghlRaw, steps, access, events, overrides, callSteps, sheets, uploads, settings, googleRows, signups, ghlJobs] = await Promise.all([
    rowsOf(clientQuery),
    scoped('onboarding_links', 'id, client_id, token, revoked, created_at, intake_started_at, intake_submitted_at, access_call_at, access_call_source, ghl_submitted_at'),
    scoped('onboarding_intake', '*'),
    scoped('ghl_setup', '*'),
    scoped('client_onboarding_steps', 'client_id, step_key, status'),
    scoped('client_access', 'client_id, platform, status, requested_at, invite_sent_at, accepted_at, verified_at, updated_at'),
    scoped('client_onboarding_events', 'client_id, stage, at, source, reason'),
    scoped('client_onboarding_overrides', 'client_id, stage, reason, actor, set_at'),
    scoped('onboarding_call_steps', 'client_id, step_key, done_at'),
    scoped('client_call_sheet', 'client_id, answers'),
    scoped('intake_uploads', 'client_id, kind'),
    rowsOf(() => supabase.from('app_settings').select('value').eq('key', CLIENT_UPDATES_KEY)),
    googleLiveRows(supabase),
    loadSignups(supabase),
    scoped('ghl_build_jobs', 'client_id, status, blocked_reason, owner, location_id, snapshot_name, source, created_at, started_at, built_at, blocked_at, updated_at'),
  ])
  const ghl = ghlRaw.map(withoutEin)

  const googleLive = {}
  for (const row of googleRows) if (row?.client_id) googleLive[row.client_id] = true

  const launchMissing = {}
  const candidates = clients.filter((client) => client && client.meta_ads_active !== true && client.lsa_active !== true && !googleLive[client.id])
  await Promise.all(candidates.map(async (client) => {
    try {
      const res = await supabase.rpc('client_launch_gate_missing', { p_client_id: client.id })
      if (res && !res.error && Array.isArray(res.data)) launchMissing[client.id] = res.data.map((item) => String(item))
    } catch {
      /* The gate function is optional for the list. A missing list is not a pass. */
    }
  }))

  return {
    clients,
    links,
    intakes,
    ghl,
    steps,
    access,
    events,
    overrides,
    callSteps,
    sheets,
    uploads,
    signups,
    ghlJobs,
    launchMissing,
    googleLive,
    updatesOn: updatesAreOn(settings[0]?.value),
    tablesReady: true,
  }
}

/** Board rows for the staff page. Includes the form token so Resend can copy it. */
export function staffBoard(records, now = new Date()) {
  const snaps = snapshotsFromRecords(records, now)
  return snaps.map((snap) => {
    const row = boardRow(snap, now)
    return {
      ...row,
      form_token: formToken(snap),
      join_token: snap.client ? '' : snap.signup?.token || '',
    }
  })
}

/** Board rows for a Bot. No form token, no signup token, no log instruction. */
export function botBoard(records, now = new Date()) {
  return staffBoard(records, now).map((row) => ({
    client_id: row.client_id,
    ready_for_ads: row.ready_for_ads === true,
    name: row.name,
    plan: row.plan,
    paused: row.paused,
    stage: row.stage,
    stage_name: row.stage_name,
    next_up: row.next_up,
    owner: row.owner,
    percent: row.percent,
    key_done: row.key_done,
    key_total: row.key_total,
    required_done: row.required_done,
    required_total: row.required_total,
    blocking: row.blocking,
    days_in_stage: row.days_in_stage,
    overdue: row.overdue,
    waiting_on_second_payment: row.waiting_on_second_payment,
    call_booked_at: row.call_booked_at,
    drive_folder: row.drive_folder,
    override: row.override ? { stage: row.override.stage, reason: row.override.reason } : null,
    automatic_stage: row.automatic_stage,
    ghl_job: row.ghl_job
      ? {
          status: row.ghl_job.status,
          owner: row.ghl_job.owner,
          blocked_reason: row.ghl_job.blocked_reason,
          location_id: row.ghl_job.location_id,
          snapshot_name: row.ghl_job.snapshot_name,
          ready: row.ghl_job.ready,
          missing: row.ghl_job.missing,
        }
      : null,
  }))
}
