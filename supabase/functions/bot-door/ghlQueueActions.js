// The Bot door: the GoHighLevel build queue.
//
// ghl_queue   the jobs, with filters. Any open key. Labels only.
// ghl_job     one job plus the ghl_setup fields the specialist needs.
//             The EIN is the last 4 unless a2p_prep and you_may.read_full_ein,
//             the same switch as ghl_setup. A full read is written down and
//             does not count as a change.
// update_ghl_job   claim, mark built, mark blocked, or save the location id.
//             Needs you_may.update_ghl_job. Full access turns that on.
//             Written to bot_actions, put-backable, and it counts toward the
//             day's changes. Marking it built is what moves the onboarding
//             stage (src/lib/onboardingStage.js). Nothing here writes to a client.

import { handsLimits, handsPowers, spendsAChange } from './handsActions.js'
import { einLast4, ghlSetupFlag, setupForBot } from './ghlSetupActions.js'
import { loadBoardRecords } from '../../../src/lib/onboardingBoardData.js'
import { boardRow, snapshotsFromRecords } from '../../../src/lib/onboardingStage.js'
import { GHL_SNAPSHOT, crmClientUrl, filterGhlJobs, ghlReadiness, judgeGhlUpdate, scrubEin } from '../../../src/lib/ghlQueue.js'
import { containsSecret } from '../../../src/lib/callSheet.js'

const NOT_ON = 'This key can only propose. An admin turns on "Let it act on its own" for it on the Team page. Until then, use propose.'
const NOT_TICKED = 'This key may not update the GHL build queue. An admin ticks "Update the GHL build queue" for it on the Team page. Until then, propose it in a note.'
const clip = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n)
const text = (v) => {
  const s = clip(v, 500)
  return s || null
}

const SETUP_COLUMNS = 'completed_at, legal_business_name, dba_name, business_entity_type, ein, business_address, business_city, business_state, business_postal_code, business_country, website_url, privacy_policy_url, terms_url, authorized_rep_name, authorized_rep_title, authorized_rep_email, authorized_rep_phone, sample_sms_message, sms_opt_in_method, timezone, main_phone, support_email, preferred_area_code, booking_url, review_link, service_area, service_pricing, notes'

function customValues(row, clientName) {
  const parts = [row?.business_address, row?.business_city, row?.business_state, row?.business_postal_code].map((part) => clip(part, 120)).filter(Boolean)
  const note = text(row?.notes)
  return {
    company_name: text(row?.dba_name) || text(row?.legal_business_name) || text(clientName),
    main_phone: text(row?.main_phone),
    booking_url: text(row?.booking_url),
    review_link: text(row?.review_link),
    service_area: text(row?.service_area),
    support_email: text(row?.support_email),
    owner_name: null,
    business_hours: null,
    website_url: text(row?.website_url),
    privacy_policy_url: text(row?.privacy_policy_url),
    terms_and_conditions_url: text(row?.terms_url),
    company_address: parts.length ? parts.join(', ') : null,
    timezone: text(row?.timezone),
    preferred_area_code: text(row?.preferred_area_code),
    service_pricing: containsSecret(row?.service_pricing) ? null : text(row?.service_pricing),
    notes: !note || containsSecret(note) ? null : note,
  }
}

function jobShape(job, snap) {
  const row = snap ? boardRow(snap) : null
  const packet = ghlReadiness(snap?.ghl || {})
  return {
    client_id: job.client_id,
    name: snap?.client?.name || row?.name || 'A client',
    plan: row?.plan || '',
    paused: Boolean(snap?.client?.paused_at),
    status: job.status,
    owner: clip(job.owner, 80),
    blocked_reason: scrubEin(job.blocked_reason),
    location_id: clip(job.location_id, 40),
    snapshot_name: clip(job.snapshot_name, 120) || GHL_SNAPSHOT,
    source: job.source || '',
    created_at: job.created_at || null,
    started_at: job.started_at || null,
    built_at: job.built_at || null,
    blocked_at: job.blocked_at || null,
    updated_at: job.updated_at || null,
    ready: packet.ready,
    missing: packet.missing,
    stage: row?.stage || null,
    stage_name: row?.stage_name || null,
    blocking: row?.blocking || '',
    crm_url: crmClientUrl('', job.client_id),
  }
}

async function snapsFor(supabase, clientId = '') {
  const records = await loadBoardRecords(supabase, { clientId })
  return snapshotsFromRecords(records)
}

export async function ghlQueueActions({ supabase, action, body = {}, bot, key, client, appUrl = '' }) {
  if (action === 'ghl_queue') {
    const status = clip(body.status, 20) || 'open'
    const known = ['open', 'all', 'queued', 'in_progress', 'built', 'blocked']
    if (!known.includes(status)) return { status: 400, body: { error: 'status is open, all, queued, in_progress, built or blocked.' } }
    const clientId = clip(body.client_id, 40)
    if (clientId && !/^[0-9a-f-]{36}$/i.test(clientId)) return { status: 400, body: { error: 'client_id should be the id from clients.' } }
    const snaps = await snapsFor(supabase, clientId)
    const byId = new Map(snaps.filter((snap) => snap.client?.id).map((snap) => [snap.client.id, snap]))
    const jobs = snaps.map((snap) => snap.ghlJob).filter(Boolean)
    const listed = filterGhlJobs(jobs, { status, clientId }).map((job) => {
      const item = jobShape(job, byId.get(job.client_id))
      if (appUrl) item.crm_url = crmClientUrl(appUrl, job.client_id)
      return item
    })
    return {
      status: 200,
      body: {
        status,
        count: listed.length,
        jobs: listed,
        note: 'Read only. ready and missing are labels. No answer, token, EIN or login is in this list. Nothing was sent.',
      },
    }
  }

  if (!client) return { status: 400, body: { error: 'client_id is needed: the id of an active client, from the clients action.' } }

  const { data: job, error } = await supabase.from('ghl_build_jobs').select('*').eq('client_id', client.id).maybeSingle()
  if (error) throw new Error(error.message)

  if (action === 'ghl_job') {
    if (!job) return { status: 404, body: { error: 'No GHL build job for that client. It is created when their intake or GHL registration form is submitted.' } }
    const [{ data: row, error: setupError }, { data: links, error: linkError }] = await Promise.all([
      supabase.from('ghl_setup').select(SETUP_COLUMNS).eq('client_id', client.id).maybeSingle(),
      supabase.from('onboarding_links').select('client_id, ghl_submitted_at').eq('client_id', client.id),
    ])
    if (setupError) throw new Error(setupError.message)
    if (linkError) throw new Error(linkError.message)
    const flag = ghlSetupFlag(row, links || [])
    const mayReadFull = handsPowers(key).read_full_ein === true
    const full = body?.a2p_prep === true && mayReadFull
    const setup = setupForBot(row, { ...flag, fullEin: full })
    if (full) {
      const { error: wrote } = await supabase.from('bot_actions').insert({
        client_id: client.id,
        bot,
        kind: 'read_ein',
        platform: 'crm',
        before: {},
        after: { full_ein: text(row?.ein) ? 'read' : 'not_on_file' },
        summary: `Read the full EIN on file for ${client.name} for A2P prep. The number is not written here.`,
        why: null,
        status: 'done',
      })
      if (wrote) throw new Error(wrote.message)
    }
    const snaps = await snapsFor(supabase, client.id)
    const snap = snaps.find((item) => item.client?.id === client.id) || null
    const shaped = jobShape(job, snap)
    if (appUrl) shaped.crm_url = crmClientUrl(appUrl, client.id)
    const values = customValues(row, client.name)
    const packet = {
      client: { id: client.id, name: client.name, paused: Boolean(client.paused_at) },
      ...shaped,
      snapshot_name: job.snapshot_name || GHL_SNAPSHOT,
      setup,
      custom_values: values,
      ein_last4: einLast4(row?.ein),
      you_may: { read_full_ein: mayReadFull, update_ghl_job: handsPowers(key).ghl_job === true },
      note: full
        ? 'The full EIN is included. This read is written down and cannot be put back. owner_name and business_hours are not on the GHL form. Nothing was sent.'
        : 'The EIN is the last 4 digits. The full number is returned only with a2p_prep: true and you_may.read_full_ein. owner_name and business_hours are not on the GHL form. Nothing was sent.',
    }
    if (full) packet.ein = text(row?.ein)
    return { status: 200, body: packet }
  }

  if (action !== 'update_ghl_job') return { status: 400, body: { error: 'Unknown GHL queue action.' } }

  const powers = handsPowers(key)
  if (!powers.acting) return { status: 403, body: { error: NOT_ON, you_can_act: false } }
  if (!powers.ghl_job) return { status: 403, body: { error: NOT_TICKED, you_may: { update_ghl_job: false } } }
  if (!job) return { status: 404, body: { error: 'No GHL build job for that client. It is created when their intake or GHL registration form is submitted.' } }

  const { data: stepRow } = await supabase.from('client_onboarding_steps').select('status').eq('client_id', client.id).eq('step_key', 'ghl').maybeSingle()
  const judged = judgeGhlUpdate(job, { do: clip(body.do, 20), reason: body.reason, locationId: body.location_id, actor: bot })
  if (judged.error) return { status: 400, body: { error: judged.error, you_may: { update_ghl_job: true } } }
  if (judged.already) {
    return { status: 200, body: { already: true, status: job.status, location_id: job.location_id || null, note: 'Already there. Nothing was written, and it does not count as a change.' } }
  }

  const limits = handsLimits(key)
  const dayAgo = new Date(Date.now() - 86400000).toISOString()
  const mine = await supabase.from('bot_actions').select('kind, status').eq('bot', bot).gte('created_at', dayAgo)
  if (mine.error) throw new Error(mine.error.message)
  const used = (mine.data || []).filter(spendsAChange).length
  if (used >= limits.max_per_day) {
    return { status: 400, body: { error: `You have made ${limits.max_per_day} changes in the last day, which is your limit. Propose the rest.`, changes_left_today: 0 } }
  }

  const before = { status: job.status, owner: job.owner || null, blocked_reason: job.blocked_reason || null, location_id: job.location_id || null, step_status: stepRow?.status || null }
  const next = judged.next
  const now = new Date().toISOString()
  const patch = {
    status: next.status,
    owner: next.owner,
    blocked_reason: next.blocked_reason,
    location_id: next.location_id,
    updated_at: now,
  }
  if (next.status === 'in_progress') patch.started_at = job.started_at || now
  if (next.status === 'built') patch.built_at = job.built_at || now
  if (next.status === 'blocked') patch.blocked_at = now
  const saved = await supabase.from('ghl_build_jobs').update(patch).eq('client_id', client.id)
  if (saved.error) {
    await supabase.from('bot_actions').insert({
      client_id: client.id,
      bot,
      kind: 'ghl_job',
      platform: 'crm',
      level: 'ghl',
      object_id: client.id,
      object_name: client.name,
      before: { status: job.status, owner: job.owner || null, blocked_reason: job.blocked_reason || null, location_id: job.location_id || null, step_status: stepRow?.status || null },
      after: { status: next.status, owner: next.owner, blocked_reason: next.blocked_reason, location_id: next.location_id, step_status: next.step },
      summary: `Could not update the GHL build for ${client.name}`,
      why: clip(body.why, 500) || null,
      status: 'failed',
      result: clip(saved.error.message, 500),
    })
    return { status: 500, body: { error: 'The GHL job could not be saved.' } }
  }
  if (next.step) {
    await supabase.from('client_onboarding_steps').update({ status: next.step }).eq('client_id', client.id).eq('step_key', 'ghl')
  }
  await supabase.from('ghl_build_events').insert({
    client_id: client.id,
    from_status: before.status,
    to_status: next.status,
    reason: next.blocked_reason,
    actor: bot,
    location_id: next.location_id,
    source: 'bot',
  })
  const after = { status: next.status, owner: next.owner, blocked_reason: next.blocked_reason, location_id: next.location_id, step_status: next.step || before.step_status }
  const summary = `${judged.summary} for ${client.name}`
  const written = await supabase.from('bot_actions').insert({
    client_id: client.id,
    bot,
    kind: 'ghl_job',
    platform: 'crm',
    level: 'ghl',
    object_id: client.id,
    object_name: client.name,
    before,
    after,
    summary,
    why: clip(body.why, 500) || null,
    status: 'done',
  })
  if (written.error) throw new Error(written.error.message)

  let stage = null
  try {
    const snaps = await snapsFor(supabase, client.id)
    const snap = snaps.find((item) => item.client?.id === client.id)
    if (snap) {
      const fresh = boardRow({ ...snap, ghlJob: { ...job, ...patch } })
      stage = { key: fresh.stage, name: fresh.stage_name, blocking: fresh.blocking || '' }
    }
  } catch {
    stage = null
  }

  return {
    status: 200,
    body: {
      status: next.status,
      owner: next.owner,
      blocked_reason: next.blocked_reason,
      location_id: next.location_id,
      onboarding_stage: stage,
      changes_left_today: Math.max(0, limits.max_per_day - used - 1),
      note: 'Saved. The onboarding stage follows the job. Nothing was sent to the client. Put it back from the Team page.',
    },
  }
}
