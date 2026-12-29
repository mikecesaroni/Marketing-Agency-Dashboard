// The Bot door: a Bot hands in a static it made.
//
// 2026-12-04, from the Bot that publishes: "I don't see a way to put a
// static on the drop board from my side. Is the Static Ads Designer able to
// upload there, or does someone on the team do that?" The answer was yes,
// with one click from a person before a Bot can launch it.
//
// So a Bot gives the door one to three pictures (a web address or the bytes)
// and the CRM stores them the way it stores an editor's drop: the files
// under ads/<client>/<stamp>-<size>, one saved_ads row. It shows on the
// Content page's static board like any other, marked as made by that Bot.
//
// WHAT HOLDS IT:
//
//   - IT WAITS FOR A PERSON. The files are marked made_by_bot and carry no
//     approval. Until a person presses "Approve for Bots" on the Content
//     page, ready leaves it out of what can be published, and publish
//     refuses it unless this client has full Meta reins, this key has
//     run_meta_ads, and the call passes approve: true for a static this
//     key dropped. write_copy and save_static_copy can use it only under
//     those same two gates. Nothing in this file writes the approval
//     (supabase/bot-static-drops.sql).
//   - A PICTURE IS CHECKED AS A PICTURE: a real PNG, JPEG or WebP by its own
//     bytes, big enough for Meta, in one of the three shapes an ad is made
//     in, one per shape. Whatever a Bot calls it, nothing else is stored.
//   - A WEB ADDRESS IS FETCHED CAREFULLY: https only, a public host, so many
//     bytes and no more.
//   - SO MANY A DAY from one key: that key's own daily limit
//     (act_limits.max_per_day, read by handsLimits, the same helper the
//     other actions use; the usual 40 when the key has none). And 6
//     waiting for one client. A Bot stuck in a loop cannot fill the board.
//     Handing one in does not count as one of the day's changes.
//
// It changes no ad account and spends nothing, so any open key may do it:
// like a proposal, it is something for a person to look at.
//
// withdraw_static takes one of those statics back off the board, the same
// way a person clears it (drop_dismissed_at). Only while it has not been
// published or approved, and only a static this key dropped. It is written
// to bot_actions and does not count as one of the day's changes.
//
// Plain JavaScript with what it needs handed in, bundled into model.js
// (`npm run bot-model`) and run in Node by scripts/check-bot-door.mjs.

import { parseStaticPath, sizeKeyFor, staticGapLine, staticPath } from '../../../src/lib/staticDrops.js'
import { handsLimits } from './handsActions.js'
import { isDryRun } from '../_shared/dryRun.js'

/** How many Bot-made statics may wait for a person, for one client. */
export const MAX_BOT_WAITING = 6
/** The most one picture may weigh. */
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024
/** Meta's own floor for an ad image, in pixels across. */
export const MIN_IMAGE_WIDTH = 600
const WAITING_DAYS = 30
const BUCKET = 'client-files'

const clip = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n)
const SHAPES = { square: { ratio: 1, label: '1:1' }, feed: { ratio: 1080 / 1350, label: '4:5 (1080 × 1350)' }, story: { ratio: 1080 / 1920, label: '9:16 (1080 × 1920)' } }
const STAMP_RE = /\/(\d+)-(\w+)\.(?:png|jpe?g|webp)$/i

/**
 * What a run of bytes is, by its own first bytes and header: { type, ext,
 * width, height }, or null when it is not a PNG, JPEG or WebP this can read.
 */
export function sniffImage(bytes) {
  const b = bytes
  if (!b || b.length < 30) return null
  const u16 = (i) => (b[i] << 8) | b[i + 1]
  const u32 = (i) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) {
    return { type: 'image/png', ext: 'png', width: u32(16), height: u32(20) }
  }
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    // Walk the segments to the frame header, which holds the size.
    let i = 2
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i += 1; continue }
      const m = b[i + 1]
      if (m === 0xff) { i += 1; continue }
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { type: 'image/jpeg', ext: 'jpg', width: u16(i + 7), height: u16(i + 5) }
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue }
      i += 2 + u16(i + 2)
    }
    return null
  }
  const tag = (i) => String.fromCharCode(b[i], b[i + 1], b[i + 2], b[i + 3])
  if (tag(0) === 'RIFF' && tag(8) === 'WEBP') {
    const kind = tag(12)
    if (kind === 'VP8X') return { type: 'image/webp', ext: 'webp', width: 1 + (b[24] | (b[25] << 8) | (b[26] << 16)), height: 1 + (b[27] | (b[28] << 8) | (b[29] << 16)) }
    if (kind === 'VP8 ') return { type: 'image/webp', ext: 'webp', width: (b[26] | (b[27] << 8)) & 0x3fff, height: (b[28] | (b[29] << 8)) & 0x3fff }
    if (kind === 'VP8L') {
      const n = b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24)
      return { type: 'image/webp', ext: 'webp', width: 1 + (n & 0x3fff), height: 1 + ((n >>> 14) & 0x3fff) }
    }
  }
  return null
}

/**
 * Which of the three shapes a picture is, or the reason it is none of them.
 * Returns { key } or { problem }.
 */
export function shapeOf(width, height) {
  const w = Number(width) || 0
  const h = Number(height) || 0
  if (!w || !h) return { problem: 'Its size could not be read.' }
  if (w < MIN_IMAGE_WIDTH) return { problem: `It is ${w} pixels across. Meta needs ${MIN_IMAGE_WIDTH} at least; make it 1080.` }
  const key = sizeKeyFor(w, h)
  if (Math.abs(w / h - SHAPES[key].ratio) > 0.06) return { problem: `${w} × ${h} is not a shape an ad is made in. Make it 4:5 (1080 × 1350) for the feeds, 9:16 (1080 × 1920) for Stories and Reels, or 1:1.` }
  return { key }
}

/** A web address a picture may be fetched from: https, a named public host. Returns the URL or null. */
export function safeImageUrl(raw) {
  let u
  try {
    u = new URL(String(raw || '').trim())
  } catch {
    return null
  }
  const host = u.hostname.toLowerCase()
  if (u.protocol !== 'https:' || u.username || u.password) return null
  if (!host.includes('.') || /^[0-9.]+$/.test(host) || host.includes(':') || host.startsWith('[')) return null
  if (/(^|\.)(localhost|local|internal|lan|home|corp|intranet)$/.test(host)) return null
  return u
}

/** The bytes at a web address, read with a ceiling. Throws a reason a Bot can read. */
async function fetchImage(raw, call) {
  let url = safeImageUrl(raw)
  if (!url) throw new Error('A picture’s address has to be https, on a public site.')
  for (let hop = 0; hop < 4; hop += 1) {
    const stop = new AbortController()
    const timer = setTimeout(() => stop.abort(), 20000)
    let res
    try {
      res = await call(url.href, { method: 'GET', redirect: 'manual', headers: { Accept: 'image/*' }, signal: stop.signal })
    } catch {
      throw new Error('The picture could not be fetched from that address.')
    } finally {
      clearTimeout(timer)
    }
    // Followed by hand, so each address it is sent on to is checked too.
    if (res.status >= 300 && res.status < 400) {
      const next = res.headers.get('location')
      url = next ? safeImageUrl(new URL(next, url).href) : null
      if (!url) throw new Error('That address sends on to somewhere a picture cannot be fetched from.')
      continue
    }
    if (!res.ok) throw new Error(`That address answered ${res.status}, not a picture.`)
    if (Number(res.headers.get('content-length')) > MAX_IMAGE_BYTES) throw new Error('That picture is over 8 MB. Export it smaller.')
    const reader = res.body && res.body.getReader ? res.body.getReader() : null
    if (!reader) return new Uint8Array(await res.arrayBuffer())
    const parts = []
    let size = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.length
      if (size > MAX_IMAGE_BYTES) {
        await reader.cancel().catch(() => {})
        throw new Error('That picture is over 8 MB. Export it smaller.')
      }
      parts.push(value)
    }
    const out = new Uint8Array(size)
    let at = 0
    for (const p of parts) { out.set(p, at); at += p.length }
    return out
  }
  throw new Error('That address sends on too many times.')
}

/** The bytes a Bot sent as base64 (a data: address is fine). Throws a reason a Bot can read. */
function decodeImage(raw) {
  const text = String(raw || '').replace(/^data:[^,]*,/, '').replace(/\s+/g, '')
  if (!text) throw new Error('A picture needs a url or data.')
  if (text.length > Math.ceil(MAX_IMAGE_BYTES / 3) * 4 + 4) throw new Error('That picture is over 8 MB. Export it smaller.')
  let bin
  try {
    bin = atob(text)
  } catch {
    throw new Error('data has to be the picture’s bytes in base64.')
  }
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i)
  return out
}

/** The stamps of a set of client_files rows. */
const stampsOf = (rows) => new Set((rows || []).map((f) => (String(f.storage_path || '').match(STAMP_RE) || [])[1]).filter(Boolean))

/**
 * The door's call for a static a Bot made:
 *
 *   drop_static { client_id, name, about, images: [url | { url } | { data }], note? }
 *
 * call is fetch; any open key may use it. key is the bot_keys row, so the
 * daily cap is that key's max_per_day.
 */
export async function dropActions({ supabase, body, bot, key, client, call, now = new Date() }) {
  const name = clip(body.name, 80)
  const about = clip(body.about, 600)
  const list = Array.isArray(body.images) ? body.images : []
  if (!name) return { status: 400, body: { error: 'name is needed: what to call this ad, up to 80 characters.' } }
  if (about.length < 10) return { status: 400, body: { error: 'about is needed: a line on what the ad is for (the offer, who it is for). The CRM writes the ad’s words from it and from the picture.' } }
  if (!list.length || list.length > 3) return { status: 400, body: { error: 'images is needed: one to three pictures, one per shape. Each is a web address (https) or { "data": "<base64>" }.' } }

  // What Bots already handed in: this key's for the last day, and what is
  // still waiting for a person for this client. Waiting means not approved,
  // not cleared, and not already published. There is no separate archive
  // flag on a static. Cleared is the reject. The waiting cap stays at 6.
  // The daily cap is this key's own max_per_day. It is not a second change.
  const dayAgo = new Date(now.getTime() - 86400000).toISOString()
  const monthAgo = new Date(now.getTime() - WAITING_DAYS * 86400000).toISOString()
  const [mine, open, published] = await Promise.all([
    supabase.from('client_files').select('storage_path').eq('made_by_bot', bot).gte('date_uploaded', dayAgo),
    supabase.from('client_files').select('storage_path, drop_dismissed_at').eq('client_id', client.id).not('made_by_bot', 'is', null).is('bot_approved_at', null).gte('date_uploaded', monthAgo),
    supabase.from('published_ads').select('stamp').eq('client_id', client.id),
  ])
  for (const r of [mine, open, published]) if (r.error) throw new Error(r.error.message)
  const cap = handsLimits(key).max_per_day
  const today = stampsOf(mine.data).size
  if (today >= cap) {
    const handed = `${today} ${today === 1 ? 'static' : 'statics'}`
    return { status: 429, body: { error: `You have handed in ${handed} in the last day. This key’s daily limit is ${cap}.` } }
  }
  const out = new Set((published.data || []).map((p) => String(p.stamp || '')).filter(Boolean))
  const cleared = stampsOf((open.data || []).filter((f) => f.drop_dismissed_at))
  const waiting = [...stampsOf(open.data)].filter((s) => !out.has(s) && !cleared.has(s)).length
  if (waiting >= MAX_BOT_WAITING) return { status: 429, body: { error: `${client.name} already has ${waiting} Bot-made statics waiting for a person, which is the limit. Wait until the team has been through them.` } }

  // Each picture, checked as a picture before anything is stored.
  const pictures = {}
  for (const raw of list) {
    const given = typeof raw === 'string' ? { url: raw } : raw || {}
    let bytes
    try {
      bytes = given.url ? await fetchImage(given.url, call) : decodeImage(given.data)
    } catch (err) {
      return { status: 400, body: { error: err instanceof Error ? err.message : String(err) } }
    }
    if (bytes.length > MAX_IMAGE_BYTES) return { status: 400, body: { error: 'That picture is over 8 MB. Export it smaller.' } }
    const seen = sniffImage(bytes)
    if (!seen) return { status: 400, body: { error: 'That is not a PNG, JPEG or WebP picture.' } }
    const shape = shapeOf(seen.width, seen.height)
    if (shape.problem) return { status: 400, body: { error: shape.problem } }
    if (pictures[shape.key]) return { status: 400, body: { error: `Two of the pictures are ${SHAPES[shape.key].label}. One per shape: they are one ad in up to three sizes.` } }
    pictures[shape.key] = { bytes, ...seen }
  }

  // One stamp for the set, never one this client already has.
  let stamp = now.getTime()
  for (;;) {
    const { data, error } = await supabase.from('saved_ads').select('id').eq('client_id', client.id).eq('stamp', String(stamp)).maybeSingle()
    if (error) throw new Error(error.message)
    if (!data) break
    stamp += 1
  }
  stamp = String(stamp)

  if (isDryRun(body.dry_run)) {
    return { status: 200, body: { dry_run: true, name, stamp, note: 'Checked and nothing was stored.' } }
  }

  // Bytes first, row second. If any step fails, what this call stored and
  // wrote is taken back out, so half an ad is never left on the board.
  const stored = []
  const undo = async () => {
    if (stored.length) await supabase.storage.from(BUCKET).remove(stored.map((s) => s.path)).catch(() => {})
    await supabase.from('client_files').delete().eq('client_id', client.id).in('storage_path', stored.map((s) => s.path)).then(() => {}, () => {})
  }
  const stem = name.replace(/[^\p{L}\p{N} _-]+/gu, ' ').replace(/\s+/g, ' ').trim() || 'static'
  for (const key of ['square', 'feed', 'story']) {
    const p = pictures[key]
    if (!p) continue
    const path = staticPath(client.id, stamp, key, p.ext)
    const up = await supabase.storage.from(BUCKET).upload(path, p.bytes, { contentType: p.type })
    if (up.error) {
      await undo()
      return { status: 502, body: { error: `The CRM could not store the picture: ${clip(up.error.message, 200)}` } }
    }
    stored.push({ path, key })
    const { error } = await supabase.from('client_files').insert({
      client_id: client.id,
      file_name: `${stem}.${p.ext}`,
      file_type: p.type,
      file_size: p.bytes.length,
      storage_path: path,
      date_uploaded: now.toISOString(),
      description: 'Dropped static',
      uploaded_by: bot,
      drop_note: clip(body.note, 300) || null,
      drop_kind: 'static',
      made_by_bot: bot,
    })
    if (error) {
      await undo()
      throw new Error(error.message)
    }
  }
  // The set's row: its name, who handed it in and what it is for, which is
  // what the CRM's copy system reads beside the picture.
  const { error } = await supabase.from('saved_ads').insert({ client_id: client.id, stamp, hook: name, dropped_by: bot, about })
  if (error) {
    await undo()
    throw new Error(error.message)
  }

  const sizes = stored.map((s) => s.key)
  const gap = staticGapLine(sizes)
  return {
    status: 200,
    body: {
      dropped: true,
      creative: `static:${stamp}`,
      name,
      sizes: stored.map((s) => ({ shape: SHAPES[s.key].label, pixels: `${pictures[s.key].width} × ${pictures[s.key].height}` })),
      ...(gap ? { missing: gap } : {}),
      waits_for: 'a person. It is on the CRM’s Content page, marked as made by you. Until somebody on the team approves it there, ready does not list it and publish refuses it.',
      handed_in_today: today + 1,
    },
  }
}

const UUID = /^[0-9a-f-]{36}$/i

/**
 * Take a static this key dropped off the Content page board.
 *
 * { action: "withdraw_static", static_id, why? }
 * static_id is static:<stamp>, the stamp, or the saved ad id.
 * client_id is optional. why is optional and 500 characters at most.
 *
 * Refused once a person has approved it or it has been published. The
 * files stay in the bucket. drop_dismissed_at is what takes them off the
 * board, the same mark the board's Clear button writes.
 */
export async function withdrawStatic({ supabase, body, bot, now = () => new Date() }) {
  const wanted = clip(body.static_id, 80).replace(/^static:/i, '')
  if (!wanted) return { status: 400, body: { error: 'static_id is needed: static:<stamp> from drop_static, the stamp, or the saved ad id.' } }
  let why = null
  if (body.why != null && String(body.why).trim()) {
    const text = String(body.why).replace(/\s+/g, ' ').trim()
    if (text.length > 500) return { status: 400, body: { error: 'why is 500 characters at most.' } }
    why = text
  }
  const clientId = clip(body.client_id, 80)
  if (clientId && !UUID.test(clientId)) return { status: 400, body: { error: 'client_id has to be the id from the clients action.' } }
  if (clientId) {
    const { data: client, error: clientErr } = await supabase.from('clients').select('id, archived').eq('id', clientId).maybeSingle()
    if (clientErr) return { status: 500, body: { error: 'Could not read the static. Nothing was changed.' } }
    if (!client || client.archived) return { status: 404, body: { error: 'No client with that id.' } }
  }

  let filesQ = supabase.from('client_files').select('id, client_id, storage_path, file_name, drop_kind, made_by_bot, drop_dismissed_at, bot_approved_at').eq('made_by_bot', bot).eq('drop_kind', 'static')
  if (clientId) filesQ = filesQ.eq('client_id', clientId)
  const { data: mine, error: fileErr } = await filesQ
  if (fileErr) return { status: 500, body: { error: 'Could not read the static. Nothing was changed.' } }

  let adsQ = supabase.from('saved_ads').select('id, client_id, stamp, hook, dropped_by').eq('dropped_by', bot)
  if (clientId) adsQ = adsQ.eq('client_id', clientId)
  const { data: saved, error: adErr } = await adsQ
  if (adErr) return { status: 500, body: { error: 'Could not read the static. Nothing was changed.' } }

  const files = mine || []
  const ads = saved || []
  const byId = ads.find((r) => String(r.id) === wanted)
  const stamp = byId ? String(byId.stamp) : /^\d+$/.test(wanted) ? wanted : ''
  if (!stamp) return { status: 400, body: { error: 'static_id is not a static this key dropped.' } }

  const matches = (f) => parseStaticPath(f.storage_path)?.stamp === stamp && (!byId || f.client_id === byId.client_id)
  const set = files.filter(matches)
  const clients = [...new Set(set.map((f) => f.client_id))]
  if (!byId && clients.length > 1) return { status: 400, body: { error: 'That stamp is on more than one client. Pass client_id.' } }
  const client = byId?.client_id || clients[0] || ''
  const rows = set.filter((f) => !client || f.client_id === client)
  if (!rows.length) {
    const { data: others } = await supabase.from('client_files').select('storage_path, made_by_bot, drop_kind').eq('drop_kind', 'static')
    const someone = (others || []).some((f) => parseStaticPath(f.storage_path)?.stamp === stamp && f.made_by_bot && f.made_by_bot !== bot)
    if (someone) return { status: 400, body: { error: 'That static was dropped by another key. This key can withdraw only a static it dropped.' } }
    return { status: 400, body: { error: 'static_id is not a static this key dropped.' } }
  }
  if (rows.some((f) => f.bot_approved_at)) return { status: 400, body: { error: 'That static has been approved, so it cannot be withdrawn.' } }
  const { data: pubs, error: pubErr } = await supabase.from('published_ads').select('stamp, client_id').eq('client_id', client).eq('stamp', stamp)
  if (pubErr) return { status: 500, body: { error: 'Could not read the static. Nothing was changed.' } }
  if ((pubs || []).length) return { status: 400, body: { error: 'That static has been published, so it cannot be withdrawn.' } }
  const waiting = rows.filter((f) => !f.drop_dismissed_at)
  if (!waiting.length) return { status: 400, body: { error: 'That static is already off the board.' } }

  if (isDryRun(body.dry_run)) {
    return { status: 200, body: { dry_run: true, static_id: `static:${stamp}`, note: 'Checked and nothing was written.' } }
  }

  const when = now().toISOString()
  for (const row of waiting) {
    const upd = await supabase.from('client_files').update({ drop_dismissed_at: when }).eq('storage_path', row.storage_path)
    if (upd.error) return { status: 500, body: { error: 'Could not take that static off the board. Nothing was logged.' } }
  }
  const ad = byId || ads.find((r) => String(r.stamp) === stamp && r.client_id === client)
  const name = clip(ad?.hook, 200) || clip(rows[0].file_name, 200) || `static:${stamp}`
  const { error: logErr } = await supabase.from('bot_actions').insert({
    client_id: client,
    bot,
    kind: 'withdraw_static',
    platform: 'crm',
    level: 'ad',
    object_id: `static:${stamp}`,
    object_name: name,
    before: { on_the_board: true },
    after: { withdrawn: true, drop_dismissed_at: when },
    summary: `Withdrew the static "${name}" from the board.`,
    why,
    status: 'done',
  })
  if (logErr) return { status: 500, body: { error: 'The static was taken off the board, but the log could not be written.', static_id: `static:${stamp}`, withdrawn: true } }
  return {
    status: 200,
    body: {
      withdrawn: true,
      static_id: `static:${stamp}`,
      client_id: client,
      note: 'Taken off the Content page board. It was not published and not approved. Nothing was sent to Meta.',
    },
  }
}
