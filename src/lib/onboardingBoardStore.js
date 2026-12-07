// What the Onboarding board saves. Reads go through onboardingBoardData.
// Resend copies a link, or makes a new one only when the old one was revoked.
// Send reminder is not here: the message is built in onboardingStage.js and
// the page copies it. This file does not send email or SMS.

import { supabase } from './supabaseClient'
import { loadBoardRecords, staffBoard } from './onboardingBoardData.js'
import { overrideProblem, resendDecision, CLIENT_UPDATES_KEY } from './onboardingStage.js'
import { publicLink } from './publicSite.js'

export async function loadStaffBoard(now = new Date()) {
  const records = await loadBoardRecords(supabase)
  const rows = staffBoard(records, now)
  const logs = rows.filter((row) => row.log && row.client_id).map((row) => ({
    client_id: row.client_id,
    stage: row.log.stage,
    at: row.log.at,
    source: 'auto',
  }))
  if (logs.length) {
    const { error } = await supabase.from('client_onboarding_events').insert(logs)
    if (error && !/client_onboarding_events|schema cache|does not exist/i.test(error.message || '')) throw error
  }
  return { rows, updatesOn: records.updatesOn }
}

export async function saveStageOverride({ clientId, stage, reason, actor }) {
  const problem = overrideProblem(stage, reason)
  if (problem) throw new Error(problem)
  const setAt = new Date().toISOString()
  const why = String(reason).trim()
  const saved = await supabase.from('client_onboarding_overrides').upsert({
    client_id: clientId,
    stage,
    reason: why,
    actor: actor || null,
    set_at: setAt,
  })
  if (saved.error) throw saved.error
  const logged = await supabase.from('client_onboarding_events').insert({
    client_id: clientId,
    stage,
    at: setAt,
    source: 'override',
    reason: why,
    actor: actor || null,
  })
  if (logged.error) throw logged.error
}

export async function clearStageOverride({ clientId, stage, actor }) {
  const removed = await supabase.from('client_onboarding_overrides').delete().eq('client_id', clientId)
  if (removed.error) throw removed.error
  const logged = await supabase.from('client_onboarding_events').insert({
    client_id: clientId,
    stage,
    at: new Date().toISOString(),
    source: 'override',
    reason: 'Override cleared',
    actor: actor || null,
  })
  if (logged.error) throw logged.error
}

/** The live form link, or a new one when every saved link is revoked. */
export async function resendForm(clientId) {
  const { data, error } = await supabase
    .from('onboarding_links')
    .select('id, token, revoked, created_at')
    .eq('client_id', clientId)
    .order('created_at', { ascending: false })
  if (error) throw error
  const decision = resendDecision(data || [])
  if (!decision.regenerate) return { url: publicLink(`/onboarding/${decision.token}`), regenerated: false }
  const inserted = await supabase.from('onboarding_links').insert({ client_id: clientId }).select('token').single()
  if (inserted.error) throw inserted.error
  return { url: publicLink(`/onboarding/${inserted.data.token}`), regenerated: true }
}

/**
 * Staff move on the GHL build queue. The database checks the status, the
 * reason and the location id (supabase/ghl-build-queue.sql). This does not
 * email or text the client.
 */
export async function updateGhlJob({ clientId, action, reason, locationId, actor }) {
  const { data, error } = await supabase.rpc('ghl_build_apply', {
    p_client_id: clientId,
    p_do: action,
    p_reason: reason || null,
    p_location_id: locationId || null,
    p_actor: actor || null,
  })
  if (error) throw error
  return data
}

export async function setClientUpdates(on) {
  const { error } = await supabase.from('app_settings').upsert(
    {
      key: CLIENT_UPDATES_KEY,
      value: on ? 'on' : 'off',
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'key' },
  )
  if (error) throw error
}
