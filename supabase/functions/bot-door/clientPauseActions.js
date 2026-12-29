// The Bot door: mark a client paused or active in the CRM.
//
// set_client_paused { client_id, paused, why }
//
// paused true stores the time on clients.paused_at. paused false clears it.
// That is the only column the client page writes for this switch. It does
// not pause Meta or Google ads, does not change the payment schedule, and
// sends nothing.
//
// Needs you_may.pause_clients. Full access turns that on. The key's hands
// have to be on. Already in that state changes nothing and writes no log
// row. A real change is one bot_actions row and counts toward the day's
// changes. There is no Put back button: call this again with the opposite
// paused value.
//
// Plain JavaScript with the database handed in, bundled into model.js
// (`npm run bot-model`) and run in Node by scripts/check-bot-door.mjs.

import { handsLimits, handsPowers, spendsAChange } from './handsActions.js'
import { isDryRun } from '../_shared/dryRun.js'

const NOT_ON = 'This key can only propose. An admin turns on "Let it act on its own" for it on the Team page. Until then, use propose.'
const NOT_TICKED = 'This key may not pause a client. An admin ticks "Pause clients" for it on the Team page. Until then, propose it in a note.'
const clip = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n)

/**
 * set_client_paused. Returns { client_id, name, paused, changed, note }.
 * Writes clients.paused_at and one bot_actions row when the state changes.
 */
export async function clientPauseActions({ supabase, body, bot, key, client, now = new Date() }) {
  const powers = handsPowers(key)
  if (!powers.acting) return { status: 403, body: { error: NOT_ON, you_can_act: false, you_may: { pause_clients: false } } }
  if (!powers.pause_clients) return { status: 403, body: { error: NOT_TICKED, you_may: { pause_clients: false } } }

  if (body.paused !== true && body.paused !== false) return { status: 400, body: { error: 'paused has to be true or false.' } }
  const why = clip(body.why, 500)
  if (!why) return { status: 400, body: { error: 'why is needed: the reason, up to 500 characters.' } }

  const wasPaused = Boolean(client.paused_at)
  if (wasPaused === body.paused) {
    return {
      status: 200,
      body: {
        client_id: client.id,
        name: client.name,
        paused: wasPaused,
        changed: false,
        note: wasPaused ? 'Already paused. Nothing was written.' : 'Already active. Nothing was written.',
      },
    }
  }

  const limits = handsLimits(key)
  const dayAgo = new Date(now.getTime() - 86400000).toISOString()
  const mine = await supabase.from('bot_actions').select('kind, status').eq('bot', bot).gte('created_at', dayAgo)
  if (mine.error) throw new Error(mine.error.message)
  const used = (mine.data || []).filter(spendsAChange).length
  if (used >= limits.max_per_day) {
    return { status: 400, body: { error: `You have made ${limits.max_per_day} changes in the last day, which is your limit. Propose the rest.`, changes_left_today: 0 } }
  }

  if (isDryRun(body.dry_run)) {
    return { status: 200, body: { dry_run: true, client_id: client.id, paused: Boolean(body.paused), note: 'Checked and nothing was written.' } }
  }

  const pausedAt = body.paused ? now.toISOString() : null
  const before = { paused: wasPaused, paused_at: client.paused_at || null }
  const after = { paused: body.paused, paused_at: pausedAt }
  const summary = body.paused ? `Paused ${client.name} in the CRM` : `Marked ${client.name} active in the CRM`
  const saved = await supabase.from('clients').update({ paused_at: pausedAt }).eq('id', client.id)
  if (saved.error) {
    await supabase.from('bot_actions').insert({
      client_id: client.id,
      bot,
      kind: 'set_client_paused',
      platform: 'crm',
      level: 'client',
      object_id: client.id,
      object_name: client.name,
      before,
      after,
      summary: `Could not ${body.paused ? 'pause' : 'resume'} ${client.name} in the CRM`,
      why,
      status: 'failed',
      result: clip(saved.error.message, 500),
    })
    return { status: 500, body: { error: 'The client could not be saved.' } }
  }

  const written = await supabase.from('bot_actions').insert({
    client_id: client.id,
    bot,
    kind: 'set_client_paused',
    platform: 'crm',
    level: 'client',
    object_id: client.id,
    object_name: client.name,
    before,
    after,
    summary,
    why,
    status: 'done',
  })
  if (written.error) throw new Error(written.error.message)

  return {
    status: 200,
    body: {
      client_id: client.id,
      name: client.name,
      paused: body.paused,
      changed: true,
      note: body.paused
        ? 'Paused in the CRM only. Ads were not paused, and nothing was sent. Call this again with paused: false to put it back.'
        : 'Active in the CRM only. Ads were not turned on, and nothing was sent. Call this again with paused: true to put it back.',
    },
  }
}
