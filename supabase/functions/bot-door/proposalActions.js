// The Bot door: a Bot's own proposals.
//
//   my_proposals       { status?, limit? }     read its own rows. Any open key.
//   withdraw_proposal  { ids } or { all_waiting: true, why? }
//                      decline its own waiting rows. Needs you_may.withdraw_proposals.
//
// The key was already checked, the same way propose is. This file does not
// check the key again and does not apply a proposal: no Meta call, no Google
// call. A row is changed only when it is this bot's and still waiting.
// The reason, when one is given, is kept on the proposal's result column.
// One bot_actions row records the ids that were withdrawn.
//
// Plain JavaScript with the database handed in, bundled into model.js
// (`npm run bot-model`) and run in Node by scripts/check-bot-door.mjs.

import { handsPowers } from './handsActions.js'
import { isDryRun } from '../_shared/dryRun.js'

const UUID = /^[0-9a-f-]{36}$/i
const STATUSES = new Set(['waiting', 'done', 'declined', 'failed'])
const MAX_IDS = 50
const MAX_LIST = 100
const clip = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n)

const NOT_ON = 'This key can only propose. An admin turns on "Let it act on its own" for it on the Team page. Until then, use propose.'
const NOT_TICKED = 'This key may not withdraw its own proposals. An admin ticks "Withdraw its own proposals" for it on the Team page. Until then, leave them for a person.'

/** my_proposals: this key's own rows, newest first. */
async function listMine({ supabase, body, bot }) {
  const status = body.status === undefined || body.status === null || body.status === '' ? 'waiting' : String(body.status)
  if (!STATUSES.has(status)) return { status: 400, body: { error: 'status is waiting, done, declined or failed.' } }
  let limit = MAX_LIST
  if (body.limit !== undefined && body.limit !== null && body.limit !== '') {
    const n = Number(body.limit)
    if (!Number.isInteger(n) || n < 1 || n > MAX_LIST) return { status: 400, body: { error: 'limit is a whole number from 1 to 100.' } }
    limit = n
  }
  const { data, error } = await supabase.from('bot_proposals').select('id, created_at, kind, client_id, summary, status, bot').eq('bot', bot).eq('status', status)
  if (error) throw new Error(error.message)
  const rows = (data || [])
    .filter((r) => r.bot === bot && r.status === status)
    .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')) || String(a.id).localeCompare(String(b.id)))
    .slice(0, limit)
  const clientIds = [...new Set(rows.map((r) => r.client_id).filter(Boolean))]
  const names = new Map()
  if (clientIds.length) {
    const { data: clients, error: clientsError } = await supabase.from('clients').select('id, name').in('id', clientIds)
    if (clientsError) throw new Error(clientsError.message)
    for (const c of clients || []) names.set(c.id, c.name)
  }
  return {
    status: 200,
    body: {
      proposals: rows.map((r) => ({
        id: r.id,
        created_at: r.created_at,
        kind: r.kind,
        client: { id: r.client_id, name: names.get(r.client_id) || '' },
        title: r.summary || '',
      })),
      note: 'Read only. Yours, newest first, 100 at most. Nothing was changed.',
    },
  }
}

/**
 * withdraw_proposal. ids (1 to 50) or all_waiting: true.
 * Returns { withdrawn, skipped }. Writes one activity row when any were withdrawn.
 */
async function withdraw({ supabase, body, bot, key }) {
  const powers = handsPowers(key)
  if (!powers.acting) return { status: 403, body: { error: NOT_ON, you_can_act: false, you_may: { withdraw_proposals: false } } }
  if (!powers.withdraw_proposals) return { status: 403, body: { error: NOT_TICKED, you_may: { withdraw_proposals: false } } }

  const all = body.all_waiting === true
  const sentIds = Array.isArray(body.ids) ? body.ids : null
  if (all && sentIds && sentIds.length) return { status: 400, body: { error: 'Pass ids, or all_waiting: true, not both.' } }
  if (!all && !sentIds) return { status: 400, body: { error: 'ids is needed (1 to 50), or all_waiting: true.' } }

  const why = clip(body.why, 500) || null
  let take = []
  const skipped = []

  if (all) {
    const { data, error } = await supabase.from('bot_proposals').select('id, bot, status, client_id, created_at').eq('bot', bot).eq('status', 'waiting')
    if (error) throw new Error(error.message)
    take = (data || [])
      .filter((r) => r.bot === bot && r.status === 'waiting')
      .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')) || String(a.id).localeCompare(String(b.id)))
  } else {
    const ids = []
    const seen = new Set()
    for (const raw of sentIds) {
      const id = String(raw ?? '').trim()
      if (seen.has(id)) continue
      seen.add(id)
      ids.push(id)
    }
    if (!ids.length || ids.length > MAX_IDS) return { status: 400, body: { error: 'ids is 1 to 50 proposal ids from my_proposals.' } }
    if (ids.some((id) => !UUID.test(id))) return { status: 400, body: { error: 'ids are proposal ids from my_proposals.' } }
    const { data, error } = await supabase.from('bot_proposals').select('id, bot, status, client_id').in('id', ids)
    if (error) throw new Error(error.message)
    const byId = new Map((data || []).map((r) => [r.id, r]))
    for (const id of ids) {
      const row = byId.get(id)
      if (!row) skipped.push({ id, reason: 'not found' })
      else if (row.bot !== bot) skipped.push({ id, reason: 'not yours' })
      else if (row.status !== 'waiting') skipped.push({ id, reason: 'not waiting' })
      else take.push(row)
    }
  }

  const withdrawn = take.map((r) => r.id)
  if (isDryRun(body.dry_run)) {
    return { status: 200, body: { dry_run: true, withdrawn, skipped, note: 'Checked and nothing was written.' } }
  }
  if (withdrawn.length) {
    const patch = { status: 'declined', decided_by: `withdrawn by ${bot}`, decided_at: new Date().toISOString(), result: why }
    const { error } = await supabase.from('bot_proposals').update(patch).in('id', withdrawn).eq('bot', bot).eq('status', 'waiting')
    if (error) throw new Error(error.message)
    const record = {
      client_id: take[0].client_id,
      bot,
      kind: 'withdraw_proposal',
      platform: 'crm',
      object_id: withdrawn.length === 1 ? withdrawn[0] : null,
      before: { status: 'waiting' },
      after: { status: 'declined', ids: withdrawn },
      summary: `Withdrew ${withdrawn.length} waiting ${withdrawn.length === 1 ? 'proposal' : 'proposals'}.`,
      why,
      status: 'done',
    }
    const { error: wrote } = await supabase.from('bot_actions').insert(record)
    if (wrote) throw new Error(wrote.message)
  }

  return {
    status: 200,
    body: {
      withdrawn,
      skipped,
      note: 'Declined in the CRM. Nothing was sent to Meta or Google.',
    },
  }
}

export async function proposalActions({ supabase, action, body, bot, key }) {
  if (action === 'my_proposals') return listMine({ supabase, body, bot })
  return withdraw({ supabase, body, bot, key })
}
