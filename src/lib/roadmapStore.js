// The 90-day roadmap: the one write (the pure half is roadmap.js).
//
// A roadmap is never saved. It is built from the checkup answers each time
// it is shown, so it cannot go stale. What the team can save is the answers
// themselves: for a client who has not filled in the form, or to correct
// one after a call. They are written to the same place the client's form
// writes them (onboarding_intake.checkup), so the two never disagree.

import { supabase } from './supabaseClient'
import { readFunctionError } from './functionError'
import { cleanCheckup } from './marketingCheckup.js'
import { withSignupExtras } from './clientForm.js'

const text = (v) => {
  const s = String(v ?? '').trim()
  return s || null
}

/**
 * Saves a client's checkup answers, and the two review numbers the roadmap
 * reads beside them. Makes the answers row when the client has none yet.
 * The two notes from the short signup form live in the same column and are
 * copied through, so saving the checkup does not wipe them.
 * Returns the row as saved.
 */
export async function saveCheckup(client, { checkup, reviewsCount, reviewsRating }) {
  const { data: have, error: readErr } = await supabase.from('onboarding_intake').select('id, checkup').eq('client_id', client.id).maybeSingle()
  if (readErr) throw readErr
  const change = { checkup: withSignupExtras(have?.checkup, cleanCheckup(checkup)), reviews_count: text(reviewsCount), reviews_star_rating: text(reviewsRating) }
  const write = have
    ? supabase.from('onboarding_intake').update(change).eq('client_id', client.id)
    : supabase.from('onboarding_intake').insert({ client_id: client.id, business_name: client.name || null, ...change })
  const { data, error } = await write.select().single()
  if (error) throw error
  return data
}

/**
 * Who has each step of this client's roadmap: the tasks made from it (by a
 * Bot through the door, supabase/functions/bot-door/roadmapActions.js), as
 * { step id: { to, due, done } }.
 */
export async function roadmapHandOut(clientId) {
  const { data, error } = await supabase.from('tasks').select('roadmap_step, assignees, due_date, status').eq('client_id', clientId).not('roadmap_step', 'is', null)
  if (error) throw error
  return Object.fromEntries((data || []).map((t) => [t.roadmap_step, { to: t.assignees || [], due: t.due_date || '', done: t.status === 'done' }]))
}

/**
 * The newest attempt to email this client their roadmap, or null when there
 * has been none. Written by the roadmap-email function; the team only reads.
 */
export async function lastRoadmapEmail(clientId) {
  const { data, error } = await supabase.from('roadmap_emails').select('auto, status, detail, to_email, sent_by, created_at, updated_at').eq('client_id', clientId).order('updated_at', { ascending: false }).limit(1).maybeSingle()
  if (error) throw error
  return data || null
}

/**
 * Emails the client their roadmap now. The function builds it from the
 * saved answers and draws the PDF itself, so what goes out is what is
 * saved, not what is on this screen. Returns what the function said:
 * { sent, to } or { sent: false, reason }.
 */
export async function emailRoadmap(clientId) {
  const { data, error } = await supabase.functions.invoke('roadmap-email', { body: { client_id: clientId } })
  if (error) throw new Error((await readFunctionError(error)).detail || error.message)
  if (data?.error) throw new Error(String(data.error))
  return data || {}
}

/**
 * Has Grok hand out this client's roadmap now: the CRM asks Grok (the xAI
 * API, with the agency's key saved in Supabase) who should do each open
 * step, and makes the tasks (supabase/functions/grok-hand-out). Returns
 * what the function said: { handed, handed_out, refused, left } or
 * { handed: 0, reason }.
 */
export async function handOutRoadmap(clientId) {
  const { data, error } = await supabase.functions.invoke('grok-hand-out', { body: { client_id: clientId } })
  if (error) throw new Error((await readFunctionError(error)).detail || error.message)
  if (data?.error) throw new Error(String(data.error))
  return data || {}
}

/**
 * Whether the Grok API is connected: { key_set, connected, model, say }. It
 * is a real test: Grok is asked to hand out a made-up business's roadmap,
 * and `say` tells how that went. Nothing is read or written.
 */
export async function grokStatus() {
  const { data, error } = await supabase.functions.invoke('grok-hand-out', { body: { action: 'probe', try_it: true } })
  if (error) throw new Error((await readFunctionError(error)).detail || error.message)
  return data || {}
}
