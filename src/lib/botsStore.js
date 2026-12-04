// Bots and the CRM: the reads and writes (the pure half is bots.js).
//
// A key is made and shut through two database functions an admin may call
// (supabase/bot-door.sql); the key itself comes back once and is never
// stored. Proposals and runs are written only by the door. What the team
// does here is decide a proposal, and for a pause, have the CRM pause the
// ad through meta-manage, the same call the rest of the CRM uses.

import { supabase } from './supabaseClient'
import { readFunctionError } from './functionError'

export async function listBotKeys() {
  const { data, error } = await supabase.from('bot_keys').select('id, name, hint, created_at, last_used_at, revoked_at, wake_url').order('created_at', { ascending: false })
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
