// The Bot door: save a Meta pixel id on a client.
//
// Creating a pixel does not spend, so this does not need clients.bot_full_meta.
// The door still never talks to Meta. Listing goes to meta-manage ad_pixels
// and creating goes to meta-manage create_pixel, the same token the CRM uses.
//
// A pixel already saved on the client is left as it is. One available pixel
// on the ad account is adopted. More than one needs pixel_id. None is created.
// dry_run checks and writes nothing, even when the tick is off.
//
// Plain JavaScript, bundled into model.js (`npm run bot-model`).

import { spendsAChange, handsLimits, handsPowers, mayAct } from './handsActions.js'
import { actAccount, hideSecrets } from './metaAccountActions.js'
import { isDryRun } from '../_shared/dryRun.js'

const clip = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n)
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const PIXEL_ID = /^\d{5,30}$/

const NOT_ACTING = 'This key can only propose. An admin turns on "Let it act on its own" for it on the Team page. A dry_run still works.'
const NOT_TICKED = 'This key may not make pixels. Full access turns you_may.make_pixels on. A dry_run still works.'

/** The name a new pixel gets. A passed name is trimmed and held to 120. Left off, it is the client name plus " Pixel". */
export function pixelName(raw, clientName) {
  const passed = raw != null && String(raw).trim() !== ''
  if (!passed) {
    const name = `${String(clientName ?? '').trim()} Pixel`.trim().slice(0, 120)
    return name ? { name } : { error: 'name is needed.' }
  }
  const name = String(raw).trim()
  if (name.length > 120) return { error: 'name has to be 120 characters or less.' }
  return { name }
}

function pixelChoice(row) {
  if (!row || typeof row !== 'object') return null
  const id = String(row.id || '').trim()
  if (!PIXEL_ID.test(id)) return null
  return {
    id,
    name: hideSecrets(row.name).slice(0, 200),
    is_unavailable: row.is_unavailable == null ? null : Boolean(row.is_unavailable),
  }
}

/** Pixels a caller may adopt. Unavailable ones are left out. */
export function availablePixels(rows) {
  return (Array.isArray(rows) ? rows : []).map(pixelChoice).filter(Boolean).filter((p) => !p.is_unavailable)
}

async function changesUsed(supabase, bot, now) {
  const dayAgo = new Date(now.getTime() - 86400000).toISOString()
  const { data, error } = await supabase.from('bot_actions').select('kind, status').eq('bot', bot).gte('created_at', dayAgo)
  if (error) throw new Error(error.message)
  return (data || []).filter(spendsAChange).length
}

async function writeAction(supabase, record) {
  const { error } = await supabase.from('bot_actions').insert(record)
  if (error) throw new Error(error.message)
}

function logRow({ client, bot, why, pixelId, name, adAccountId, adopted, status, summary, result }) {
  return {
    client_id: client.id,
    bot,
    kind: 'pixel',
    level: 'account',
    platform: 'meta',
    object_id: pixelId || null,
    object_name: clip(name || client.name, 200),
    before: { meta_pixel_id: null },
    after: { meta_pixel_id: pixelId || null, name: name || null, ad_account_id: adAccountId, adopted: Boolean(adopted) },
    summary,
    why: clip(why, 500),
    status,
    result: result ? clip(hideSecrets(result), 500) : null,
  }
}

/**
 * create_pixel. ask(fn, body) calls one of the CRM's functions.
 * post(text) tells the channel. A dry run writes nothing.
 */
export async function pixelActions({ supabase, body, bot, key, client, ask, post, now = new Date() }) {
  if (client.archived) return { status: 400, body: { error: `${client.name} is archived, so no pixel is saved.` } }
  if (client.paused_at) return { status: 400, body: { error: `${client.name} is paused, so no pixel is saved. A paused client is left alone.` } }

  const found = actAccount(client?.meta_ad_account_id)
  if (!found.ok && found.reason === 'empty') {
    return { status: 400, body: { error: `${client.name} has no Meta ad account on file. clients.meta_ad_account_id is empty.` } }
  }
  if (!found.ok) {
    return { status: 400, body: { error: `${client.name} has something in clients.meta_ad_account_id that is not a Meta ad account id. Nothing was saved.` } }
  }
  const adAccountId = found.ad_account_id

  const stored = String(client.meta_pixel_id ?? '').trim()
  if (stored) {
    return { status: 200, body: { ok: true, status: 'already_set', pixel_id: stored, ad_account_id: adAccountId } }
  }

  const dryRun = isDryRun(body.dry_run)
  let why = ''
  let used = 0
  let limits = handsLimits(key)
  if (!dryRun) {
    why = String(body.why ?? '').trim()
    if (!why) return { status: 400, body: { error: 'why is needed: the reason for this pixel, up to 500 characters.' } }
    if (why.length > 500) return { status: 400, body: { error: 'why has to be 500 characters or less.' } }
    if (!mayAct(key)) return { status: 403, body: { error: NOT_ACTING, you_may: { make_pixels: false } } }
    if (!handsPowers(key).pixels) return { status: 403, body: { error: NOT_TICKED, you_may: { make_pixels: false } } }
    limits = handsLimits(key)
    used = await changesUsed(supabase, bot, now)
    if (used >= limits.max_per_day) {
      return { status: 400, body: { error: `You have made ${plural(limits.max_per_day, 'change')} in the last day, which is your limit. Nothing was saved.`, changes_left_today: 0 } }
    }
  }

  const read = await ask('meta-manage', { action: 'ad_pixels', client_id: client.id })
  if (!read.ok) {
    const message = clip(hideSecrets(read.error || 'Meta could not list the pixels.'), 500)
    if (!dryRun) {
      await writeAction(supabase, logRow({
        client, bot, why, adAccountId, adopted: false, status: 'failed',
        summary: `Could not read the pixels on ${client.name}'s ad account`,
        result: message,
      }))
    }
    return { status: 502, body: { error: message || 'Meta could not list the pixels.', ad_account_id: adAccountId } }
  }

  const pixels = availablePixels(read.data?.pixels)
  const requested = body.pixel_id != null && String(body.pixel_id).trim() !== '' ? String(body.pixel_id).trim() : ''

  // A real run that cannot adopt or create is written down as failed. A dry
  // run is not. Nothing on the client is changed either way.
  const failChoice = async (error) => {
    if (!dryRun) {
      await writeAction(supabase, logRow({
        client, bot, why, name: requested, adAccountId, adopted: false, status: 'failed',
        summary: `Did not save a Meta pixel on ${client.name}'s ad account`,
        result: error,
      }))
    }
    return { status: 400, body: { error, pixels, ad_account_id: adAccountId } }
  }

  let chosen = null
  if (requested) {
    if (!PIXEL_ID.test(requested)) return failChoice('pixel_id has to be the id of a pixel on this ad account.')
    chosen = pixels.find((p) => p.id === requested) || null
    if (!chosen) return failChoice(`pixel_id ${requested} is not an available pixel on ${client.name}'s ad account. Nothing was saved.`)
  } else if (pixels.length > 1) {
    return failChoice(`${client.name} has ${pixels.length} pixels on this ad account. Pass pixel_id for the one to save. Nothing was created.`)
  } else if (pixels.length === 1) {
    chosen = pixels[0]
  }

  if (chosen) {
    if (dryRun) {
      return { status: 200, body: { ok: true, dry_run: true, status: 'would_adopt', pixel_id: chosen.id, name: chosen.name, ad_account_id: adAccountId } }
    }
    return finish({ supabase, client, bot, why, post, used, limits, pixelId: chosen.id, name: chosen.name, adAccountId, adopted: true })
  }

  const named = pixelName(body.name, client.name)
  if (named.error) return { status: 400, body: { error: named.error } }
  if (dryRun) {
    return { status: 200, body: { ok: true, dry_run: true, status: 'would_create', name: named.name, ad_account_id: adAccountId } }
  }

  const made = await ask('meta-manage', { action: 'create_pixel', ad_account_id: adAccountId, name: named.name })
  if (!made.ok) {
    const message = clip(hideSecrets(made.error || 'Meta could not create the pixel.'), 500)
    await writeAction(supabase, logRow({
      client, bot, why, name: named.name, adAccountId, adopted: false, status: 'failed',
      summary: `Could not create a Meta pixel on ${client.name}'s ad account`,
      result: message,
    }))
    return { status: 502, body: { error: message || 'Meta could not create the pixel.', ad_account_id: adAccountId } }
  }
  const pixelId = String(made.data?.id || '').trim()
  if (!PIXEL_ID.test(pixelId)) {
    await writeAction(supabase, logRow({
      client, bot, why, name: named.name, adAccountId, adopted: false, status: 'failed',
      summary: `Could not create a Meta pixel on ${client.name}'s ad account`,
      result: 'Meta did not return a pixel id.',
    }))
    return { status: 502, body: { error: 'Meta did not return a pixel id.', ad_account_id: adAccountId } }
  }
  const name = String(made.data?.name || named.name).trim().slice(0, 120) || named.name
  return finish({ supabase, client, bot, why, post, used, limits, pixelId, name, adAccountId, adopted: false })
}

async function finish({ supabase, client, bot, why, post, used, limits, pixelId, name, adAccountId, adopted }) {
  const summary = adopted
    ? `Adopted the Meta pixel "${name}" on ${client.name}'s ad account and saved its id`
    : `Created the Meta pixel "${name}" on ${client.name}'s ad account and saved its id`
  const saved = await supabase.from('clients').update({ meta_pixel_id: pixelId }).eq('id', client.id)
  if (saved.error) {
    await writeAction(supabase, logRow({
      client, bot, why, pixelId, name, adAccountId, adopted, status: 'failed',
      summary: `Could not save the Meta pixel on ${client.name}`,
      result: saved.error.message,
    }))
    return { status: 500, body: { error: 'The pixel was not saved on the client.', pixel_id: pixelId, ad_account_id: adAccountId } }
  }
  await writeAction(supabase, logRow({ client, bot, why, pixelId, name, adAccountId, adopted, status: 'done', summary }))
  if (typeof post === 'function') {
    try {
      const safe = (s) => String(s).replace(/[<>&]/g, '')
      await post(`:robot_face: *${safe(bot)}* saved a Meta pixel for *${safe(client.name)}*.`)
    } catch {
      // it is saved and written down either way
    }
  }
  return {
    status: 200,
    body: {
      ok: true,
      status: adopted ? 'adopted' : 'created',
      pixel_id: pixelId,
      name,
      ad_account_id: adAccountId,
      changes_left_today: Math.max(0, limits.max_per_day - used - 1),
    },
  }
}
