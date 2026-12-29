// The Bot door: save a Google Ads or Local Services customer id on a client.
//
// set_google_customer_id { client_id, customer_id, kind, why, replace? }
//
// kind google_ads writes the same columns the client page writes.
//   The main id is empty: google_ads_customer_id, and google_ads_sync_error
//   cleared, which is what "Save & sync" writes before it calls Google.
//   The main id is already set and this one is new: append it to
//   google_ads_extra_customer_ids, which is what "Add account & sync" writes.
//   Already the main id or an extra: nothing is written.
// kind lsa writes clients.lsa_customer_id, the one column the nightly
// discovery writes. Empty: set it. The same id: nothing is written. A
// different id: 409 unless replace is true, which then replaces it.
//
// This action does not call Google and does not start a sync. Save & sync
// does, after the save. The nightly google-daily-sync reads whatever was
// saved. A separate Local Services id is only read for a client who also
// has a Google Ads customer id.
//
// Needs you_may.set_google_ids. Full access turns that on. The key's hands
// have to be on. A real change is one bot_actions row and counts toward
// the day's changes. There is no Put back button. For Local Services, call
// this again with the previous id and replace: true. An id saved onto an
// empty column cannot be cleared from here.
//
// Plain JavaScript with the database handed in, bundled into model.js
// (`npm run bot-model`) and run in Node by scripts/check-bot-door.mjs.

import { cleanCustomerId, extraCustomerIds } from '../../../src/lib/googleAdsId.js'
import { handsLimits, handsPowers, spendsAChange } from './handsActions.js'
import { isDryRun } from '../_shared/dryRun.js'

const NOT_ON = 'This key can only propose. An admin turns on "Let it act on its own" for it on the Team page. Until then, use propose.'
const NOT_TICKED = 'This key may not save a Google customer id. An admin ticks "Save Google customer ids" for it on the Team page. Until then, propose it in a note.'
const clip = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n)

/** The ids a Bot should read back, as ten digits, so it can check before adding. */
export function googleIdsOf(client) {
  return {
    google_ads_customer_id: cleanCustomerId(client?.google_ads_customer_id),
    google_ads_extra_customer_ids: extraCustomerIds(client),
    lsa_customer_id: cleanCustomerId(client?.lsa_customer_id),
  }
}

/** Another client already carrying this account, or null. One account on two clients counts its spend twice. */
function heldBy(rows, id, selfId) {
  return (rows || []).find((c) => c && c.id !== selfId && (cleanCustomerId(c.google_ads_customer_id) === id || extraCustomerIds(c).includes(id) || cleanCustomerId(c.lsa_customer_id) === id)) || null
}

/**
 * set_google_customer_id.
 * Returns { client_id, name, kind, customer_id, changed, previous?, note }.
 * A different Local Services id already saved is 409, with that id in customer_id.
 */
export async function googleIdActions({ supabase, body, bot, key, client, now = new Date() }) {
  const powers = handsPowers(key)
  if (!powers.acting) return { status: 403, body: { error: NOT_ON, you_can_act: false, you_may: { set_google_ids: false } } }
  if (!powers.set_google_ids) return { status: 403, body: { error: NOT_TICKED, you_may: { set_google_ids: false } } }

  const kind = body.kind
  if (kind !== 'lsa' && kind !== 'google_ads') return { status: 400, body: { error: 'kind has to be lsa or google_ads.' } }
  const customerId = cleanCustomerId(body.customer_id)
  if (!customerId) return { status: 400, body: { error: 'customer_id has to be 10 digits, like 123-456-7890 or 1234567890.' } }
  const why = clip(body.why, 500)
  if (!why) return { status: 400, body: { error: 'why is needed: the reason, up to 500 characters.' } }

  const listed = await supabase.from('clients').select('id, name, archived, google_ads_customer_id, google_ads_extra_customer_ids, google_ads_sync_error, lsa_customer_id')
  if (listed.error) throw new Error(listed.error.message)
  const fresh = (listed.data || []).find((c) => c.id === client.id && !c.archived)
  if (!fresh) return { status: 400, body: { error: 'client_id is needed: the id of an active client, from the clients action.' } }

  const ids = googleIdsOf(fresh)
  const same = kind === 'lsa' ? ids.lsa_customer_id === customerId : ids.google_ads_customer_id === customerId || ids.google_ads_extra_customer_ids.includes(customerId)
  if (same) {
    return {
      status: 200,
      body: {
        client_id: fresh.id,
        name: fresh.name,
        kind,
        customer_id: customerId,
        changed: false,
        note: kind === 'lsa' ? 'That Local Services customer id is already saved. Nothing was written.' : 'That Google Ads customer id is already on this client. Nothing was written.',
      },
    }
  }

  const other = heldBy(listed.data, customerId, fresh.id)
  if (other) {
    return {
      status: 409,
      body: {
        error: `That account is already on ${other.name}. One account on two clients counts its spend twice. Nothing was written.`,
        client_id: fresh.id,
        name: fresh.name,
        kind,
        customer_id: customerId,
        changed: false,
      },
    }
  }

  let patch = null
  let before = null
  let after = null
  let previous = null
  let summary = ''
  let note = ''

  if (kind === 'lsa') {
    const current = ids.lsa_customer_id
    if (current && body.replace !== true) {
      return {
        status: 409,
        body: {
          error: 'This client already has a different Local Services customer id. Pass replace: true to change it. The current id was left as it is.',
          client_id: fresh.id,
          name: fresh.name,
          kind,
          customer_id: current,
          changed: false,
        },
      }
    }
    patch = { lsa_customer_id: customerId }
    before = { lsa_customer_id: current }
    after = { lsa_customer_id: customerId }
    previous = current
    summary = current ? `Replaced the Local Services customer id on ${fresh.name}` : `Saved the Local Services customer id on ${fresh.name}`
    const needsSearch = !ids.google_ads_customer_id
    note = current
      ? 'Replaced the Local Services customer id. previous is the id that was saved. Nothing was asked of Google from here, and no sync was started. Put it back by calling this again with previous and replace: true.'
      : needsSearch
        ? 'Saved as this client’s Local Services customer id. The nightly sync reads that account on its own, including when there is no Google Ads customer id, and writes the weekly LSA line. Nothing was asked of Google from here, and no sync was started. This action cannot clear an id.'
        : 'Saved as this client’s Local Services customer id. The nightly sync reads it. Nothing was asked of Google from here, and no sync was started. A different id needs replace: true. This action cannot clear an id.'
  } else if (!ids.google_ads_customer_id) {
    patch = { google_ads_customer_id: customerId, google_ads_sync_error: null }
    before = { google_ads_customer_id: null, google_ads_sync_error: fresh.google_ads_sync_error || null }
    after = { google_ads_customer_id: customerId, google_ads_sync_error: null }
    previous = null
    summary = `Saved the Google Ads customer id on ${fresh.name}`
    note = 'Saved as the main Google Ads customer id, the same columns Save & sync writes. The nightly sync reads it. Nothing was asked of Google from here, and no sync was started. This action cannot clear an id. Another id is added beside it, not in place of it.'
  } else {
    const next = [...ids.google_ads_extra_customer_ids, customerId]
    patch = { google_ads_extra_customer_ids: next }
    before = { google_ads_extra_customer_ids: ids.google_ads_extra_customer_ids }
    after = { google_ads_extra_customer_ids: next }
    previous = null
    summary = `Added a Google Ads customer id on ${fresh.name}`
    note = 'Added beside the main Google Ads customer id, the same column the other-accounts box writes. The nightly sync reads it with the main account. Nothing was asked of Google from here, and no sync was started. A person removes an extra id on the client page.'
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
    return { status: 200, body: { dry_run: true, client_id: fresh.id, patch, note: 'Checked and nothing was written.' } }
  }

  const saved = await supabase.from('clients').update(patch).eq('id', fresh.id)
  if (saved.error) {
    await supabase.from('bot_actions').insert({
      client_id: fresh.id,
      bot,
      kind: 'set_google_customer_id',
      platform: 'crm',
      level: 'client',
      object_id: fresh.id,
      object_name: fresh.name,
      before,
      after,
      summary: `Could not save the ${kind === 'lsa' ? 'Local Services' : 'Google Ads'} customer id on ${fresh.name}`,
      why,
      status: 'failed',
      result: clip(saved.error.message, 500),
    })
    return { status: 500, body: { error: 'The customer id could not be saved.' } }
  }

  const written = await supabase.from('bot_actions').insert({
    client_id: fresh.id,
    bot,
    kind: 'set_google_customer_id',
    platform: 'crm',
    level: 'client',
    object_id: fresh.id,
    object_name: fresh.name,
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
      client_id: fresh.id,
      name: fresh.name,
      kind,
      customer_id: customerId,
      changed: true,
      previous,
      note,
    },
  }
}
