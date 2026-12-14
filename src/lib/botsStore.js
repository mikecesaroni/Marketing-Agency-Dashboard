// Bots and the CRM: the reads and writes (the pure half is bots.js).
//
// A key is made and shut through two database functions an admin may call
// (supabase/bot-door.sql); the key itself comes back once and is never
// stored. Proposals and runs are written only by the door. What the team
// does here is decide a proposal, and for a pause, have the CRM pause the
// ad through meta-manage, the same call the rest of the CRM uses.

import { supabase } from './supabaseClient'
import { readFunctionError } from './functionError'
import { undoOf } from './bots'
import { removeVideoDrop } from '../../supabase/functions/bot-door/videoDropActions.js'

export async function listBotKeys() {
  const { data, error } = await supabase.from('bot_keys').select('id, name, hint, created_at, last_used_at, revoked_at, wake_url, can_act, act_limits, can_act_by, can_act_at').order('created_at', { ascending: false })
  if (error) throw error
  return data || []
}

/** Makes a key. The answer has { id, name, key }: the key is shown once and cannot be read again. */
export async function createBotKey(name) {
  const { data, error } = await supabase.rpc('bot_key_create', { p_name: name })
  if (error) throw error
  return data
}

export async function revokeBotKey(id) {
  const { error } = await supabase.rpc('bot_key_revoke', { p_id: id })
  if (error) throw error
}

/**
 * Sets, replaces or clears where a Bot is woken when a roadmap is ready
 * (supabase/bot-roadmap.sql). The key that goes with the address is kept in
 * the vault and cannot be read back; an empty address clears both.
 */
export async function setBotWake(id, url, secret) {
  const { error } = await supabase.rpc('bot_wake_set', { p_id: id, p_url: url || '', p_secret: secret || '' })
  if (error) throw error
}

/**
 * Lets a Bot act on its own, or takes that away, and sets its limits
 * (supabase/bot-hands.sql). Only an admin; the database checks.
 */
export async function setBotHands(id, on, limits = {}) {
  const { data, error } = await supabase.rpc('bot_hands_set', { p_id: id, p_on: Boolean(on), p_max_budget: Number(limits.max_budget), p_max_raise_pct: Number(limits.max_raise_pct), p_max_per_day: Number(limits.max_per_day) })
  if (error) throw error
  return data
}

/**
 * Ticks or unticks the two extras on a key whose hands are on: changing
 * Google Ads, and starting trial ad sets on Meta, with how big and how many
 * (supabase/bot-hands.sql, bot_powers_set). Only an admin; the database checks.
 */
export async function setBotPowers(id, powers = {}) {
  const { data, error } = await supabase.rpc('bot_powers_set', { p_id: id, p_google: Boolean(powers.google), p_adsets: Boolean(powers.adsets), p_max_adset_budget: Number(powers.max_adset_budget), p_max_adsets_week: Number(powers.max_adsets_week) })
  if (error) throw error
  return data
}

/**
 * Ticks or unticks making lead forms, on a key whose hands are on
 * (supabase/bot-lead-forms.sql). Only an admin; the database checks.
 * Kept apart from bot_powers_set so a page that has not run that file can
 * still save the other ticks.
 */
export async function setBotLeadForms(id, on) {
  const { data, error } = await supabase.rpc('bot_lead_forms_set', { p_id: id, p_on: Boolean(on) })
  if (error) throw error
  return data
}

/**
 * Ticks or unticks uploading into a client's Meta media library, on a key
 * whose hands are on (supabase/bot-upload-media.sql). Only an admin; the
 * database checks. Kept apart from bot_powers_set so a page that has not
 * run that file can still save the other ticks.
 */
export async function setBotUploadMedia(id, on) {
  const { data, error } = await supabase.rpc('bot_upload_media_set', { p_id: id, p_on: Boolean(on) })
  if (error) throw error
  return data
}

/**
 * Ticks or unticks linking a Drive folder, on a key whose hands are on
 * (supabase/bot-link-drive.sql). Only an admin; the database checks.
 * Full access turns this on without the tick.
 */
/**
 * Ticks or unticks updating the GHL build queue (supabase/ghl-build-queue.sql).
 * Only an admin; the database checks. Full access turns this on without the tick.
 */
export async function setBotGhlJob(id, on) {
  const { data, error } = await supabase.rpc('bot_ghl_job_set', { p_id: id, p_on: Boolean(on) })
  if (error) throw error
  return data
}

export async function setBotLinkDrive(id, on) {
  const { data, error } = await supabase.rpc('bot_link_drive_set', { p_id: id, p_on: Boolean(on) })
  if (error) throw error
  return data
}

/**
 * Ticks or unticks withdrawing this key's own waiting proposals, on a key
 * whose hands are on (supabase/bot-withdraw-proposals.sql). Only an admin;
 * the database checks. Full access turns this on without the tick.
 */
export async function setBotWithdrawProposals(id, on) {
  const { data, error } = await supabase.rpc('bot_withdraw_proposals_set', { p_id: id, p_on: Boolean(on) })
  if (error) throw error
  return data
}

/**
 * Ticks or unticks pausing a client in the CRM, on a key whose hands are on
 * (supabase/bot-pause-clients.sql). Only an admin; the database checks.
 * Full access turns this on without the tick.
 */
export async function setBotPauseClients(id, on) {
  const { data, error } = await supabase.rpc('bot_pause_clients_set', { p_id: id, p_on: Boolean(on) })
  if (error) throw error
  return data
}

/**
 * Ticks or unticks saving a Google Ads or Local Services customer id, on a
 * key whose hands are on (supabase/bot-set-google-ids.sql). Only an admin;
 * the database checks. Full access turns this on without the tick.
 */
export async function setBotGoogleIds(id, on) {
  const { data, error } = await supabase.rpc('bot_set_google_ids_set', { p_id: id, p_on: Boolean(on) })
  if (error) throw error
  return data
}

/**
 * Ticks or unticks adding and editing landing pages, on a key whose hands
 * are on (supabase/bot-edit-landing-pages.sql). Only an admin; the database
 * checks. Full access turns this on without the tick.
 */
export async function setBotEditLandingPages(id, on) {
  const { data, error } = await supabase.rpc('bot_edit_landing_pages_set', { p_id: id, p_on: Boolean(on) })
  if (error) throw error
  return data
}

/**
 * Ticks or unticks dropping a finished video onto the Content page, on a
 * key whose hands are on (supabase/bot-video-drops.sql). Only an admin; the
 * database checks. Full access turns this on without the tick, unless the
 * key has drop_videos set to false, which overrides full access.
 */
export async function setBotDropVideos(id, on) {
  const { data, error } = await supabase.rpc('bot_drop_videos_set', { p_id: id, p_on: Boolean(on) })
  if (error) throw error
  return data
}

/**
 * Ticks or unticks filing intake drafts, on a key whose hands are on
 * (supabase/intake-proposals.sql). Only an admin; the database checks.
 * Kept apart from bot_powers_set so a page that has not run that file can
 * still save the other ticks. Full access turns this on without the tick.
 */
export async function setBotProposeIntake(id, on) {
  const { data, error } = await supabase.rpc('bot_propose_intake_set', { p_id: id, p_on: Boolean(on) })
  if (error) throw error
  return data
}

/**
 * Ticks or unticks running Meta ads end to end, on a key whose hands are on
 * (supabase/bot-full-meta.sql). Only an admin; the database checks.
 * Full access does not turn this on. The client flag is separate
 * (setBotFullMeta).
 */
export async function setBotRunMetaAds(id, on) {
  const { data, error } = await supabase.rpc('bot_run_meta_ads_set', { p_id: id, p_on: Boolean(on) })
  if (error) throw error
  return data
}

/**
 * Turns full Meta reins on or off for one client (supabase/bot-full-meta.sql).
 * Only an admin; the database checks. The Bot door cannot set this.
 */
export async function setBotFullMeta(clientId, on) {
  const { data, error } = await supabase.rpc('bot_full_meta_set', { p_client_id: clientId, p_on: Boolean(on) })
  if (error) throw error
  return data
}

/**
 * Ticks or unticks reading a client's full EIN, on a key whose hands are on
 * (supabase/bot-read-full-ein.sql). Only an admin; the database checks.
 * Kept apart from bot_powers_set so a page that has not run that file can
 * still save the other ticks.
 */
export async function setBotReadFullEin(id, on) {
  const { data, error } = await supabase.rpc('bot_read_full_ein_set', { p_id: id, p_on: Boolean(on) })
  if (error) throw error
  return data
}

/**
 * Turns Full access on or off (supabase/bot-full-access.sql). On means every
 * you_may permission, including ones added later, and the key may act on its
 * own. Only an admin; the database checks. Kept apart from the other tick
 * calls so a page that has not run that file can still save them.
 */
export async function setBotFullAccess(id, on) {
  const { data, error } = await supabase.rpc('bot_full_access_set', { p_id: id, p_on: Boolean(on) })
  if (error) throw error
  return data
}

/** What Bots did on their own, newest first. */
export async function listBotActions() {
  const { data, error } = await supabase
    .from('bot_actions')
    .select('id, client_id, bot, platform, kind, level, object_id, object_name, before, after, summary, why, status, result, undone_by, undone_at, created_at, clients(name)')
    .order('created_at', { ascending: false })
    .limit(60)
  if (error) throw error
  return data || []
}

/**
 * Puts back a change a Bot made: the CRM sends the opposite change to Meta
 * or to Google, through the same function that made it, and the record is
 * marked put back. On their no, nothing is marked and the reason is thrown.
 */
export async function undoBotAction(a, by = '') {
  const undo = undoOf(a)
  if (!undo) throw new Error('There is nothing to put back on that one.')
  if (undo.cannot) throw new Error(undo.label || 'This cannot be put back.')
  let data
  if (undo.restore_copy) {
    const { error } = await supabase.from('saved_ads').update(undo.patch).eq('client_id', a.client_id).eq('stamp', String(a.object_id))
    if (error) throw error
    data = { ok: true }
  } else if (undo.rpc) {
    const { data: restored, error } = await supabase.rpc(undo.rpc, undo.args || {})
    if (error) throw error
    data = restored
  } else if (undo.remove_drop) {
    const removed = await removeVideoDrop({ supabase, clientId: a.client_id, storagePath: undo.path })
    if (!removed.ok) throw new Error(removed.error || 'The clip could not be taken off the board.')
    data = { ok: true }
  } else {
    const { data: sent, error } = await supabase.functions.invoke(undo.fn, { body: undo.body })
    if (error) throw new Error((await readFunctionError(error)).detail || error.message)
    data = sent
  }
  if (data?.error) throw new Error(String(data.error))
  const { error: saveErr } = await supabase.from('bot_actions').update({ status: 'undone', undone_by: by || null, undone_at: new Date().toISOString(), result: undo.done }).eq('id', a.id).eq('status', 'done')
  if (saveErr) throw saveErr
}

export async function listProposals() {
  const { data, error } = await supabase
    .from('bot_proposals')
    .select('id, client_id, bot, kind, ad_id, ad_name, summary, why, status, result, decided_by, decided_at, created_at, clients(name)')
    .order('created_at', { ascending: false })
    .limit(60)
  if (error) throw error
  return data || []
}

export async function listBotRuns() {
  const { data, error } = await supabase.from('bot_runs').select('id, bot, job, summary, numbers, created_at').order('created_at', { ascending: false }).limit(10)
  if (error) throw error
  return data || []
}

const stamp = (id, change) => supabase.from('bot_proposals').update({ ...change, decided_at: new Date().toISOString() }).eq('id', id).eq('status', 'waiting')

/**
 * Says yes to a proposal. A pause is done here and now, by the CRM, in the
 * client's own ad account: on Meta's yes the proposal is done, on its no it
 * is marked failed with what Meta said. A note has nothing to do but be
 * ticked. Returns the status it ended on.
 */
export async function approveProposal(p, by = '') {
  if (p.kind !== 'pause_ad') {
    const { error } = await stamp(p.id, { status: 'done', decided_by: by || null })
    if (error) throw error
    return 'done'
  }
  const { data, error } = await supabase.functions.invoke('meta-manage', { body: { action: 'update', client_id: p.client_id, level: 'ad', object_id: p.ad_id, status: 'PAUSED' } })
  let why = ''
  if (error) why = (await readFunctionError(error)).detail || error.message
  else if (data?.error) why = String(data.error)
  const status = why ? 'failed' : 'done'
  const { error: saveErr } = await stamp(p.id, { status, decided_by: by || null, result: why ? why.slice(0, 500) : 'Paused in Meta.' })
  if (saveErr) throw saveErr
  return status
}

/** Says no. Nothing is changed anywhere. */
export async function declineProposal(p, by = '') {
  const { error } = await stamp(p.id, { status: 'declined', decided_by: by || null })
  if (error) throw error
}
