// The Bot door: put creatives in a client's Meta media library.
//
// 2026-12-07: the team and the bots need a way to put pictures (and a video)
// into a client's ad account library without making an ad, an ad set or a
// campaign. drop_static is the other path, and that one waits for a person
// because it feeds the publish flow. This one does not. When the key is
// allowed, the upload happens now.
//
// THE DOOR STILL NEVER TALKS TO META. The upload goes to meta-publish, the
// function a person's click uses, which holds the token and the ad account.
// This file decides whether the call is allowed, checks the files
// (mediaLibrary.js), and writes the activity log.
//
// WHAT HOLDS IT:
//
//   - A new you_may switch, upload_media, off until an admin ticks it.
//     Full access turns it on with the rest of the list. dry_run checks
//     and uploads nothing, even when the tick is off.
//   - A paused client is refused.
//   - Each file that lands counts toward the key's changes for the day.
//   - Every upload is written to bot_actions ("What they did on their own").
//     Putting one back cannot delete it from Meta, so there is nothing to
//     put back. The record says so.
//   - The per-client list is media_uploads, written by meta-publish. This
//     file only reads it.
//
// Plain JavaScript with what it needs handed in, bundled into model.js
// (`npm run bot-model`) and run in Node by scripts/check-bot-door.mjs.

import { handsLimits, handsPowers, mayAct } from './handsActions.js'
import { MAX_FILES, prepareFiles } from '../_shared/mediaLibrary.js'

const NOT_TICKED = 'This key may not upload to a Meta media library. An admin ticks "Upload to the Meta library" for it on the Team page, under its limits. A dry_run still works.'

const clip = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n)
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const safeName = (name) => String(name || '').replace(/[<>&]/g, '')

async function changesUsed(supabase, bot, now) {
  const dayAgo = new Date(now.getTime() - 86400000).toISOString()
  const { data, error } = await supabase.from('bot_actions').select('kind, status').eq('bot', bot).gte('created_at', dayAgo)
  if (error) throw new Error(error.message)
  return (data || []).filter((r) => r.status !== 'failed' && r.kind !== 'write_copy').length
}

/** What a Bot is handed for one file. The bytes and the address stay here. */
function shown(file, extra = {}) {
  return {
    label: file.label || '',
    type: file.type || '',
    status: extra.status || file.status,
    ...(file.width ? { width: file.width, height: file.height } : {}),
    ...(extra.image_hash ? { image_hash: extra.image_hash } : {}),
    ...(extra.video_id ? { video_id: extra.video_id } : {}),
    ...(extra.error || file.error ? { error: extra.error || file.error } : {}),
  }
}

/**
 * upload_media and media_uploads.
 * ask(fn, body) calls one of the CRM's functions. call is fetch, for reading
 * a picture or checking a video address. post(text) tells the channel.
 */
export async function mediaActions({ supabase, action, body, bot, key, client, ask, post, call, now = new Date() }) {
  const who = { id: client.id, name: client.name, paused: Boolean(client.paused_at) }
  if (client.paused_at) {
    return { status: 400, body: { error: `${client.name} is paused, so nothing is uploaded. A paused client is left alone.` } }
  }

  if (action === 'media_uploads') {
    const { data, error } = await supabase.from('media_uploads').select('label, media_type, meta_id, status, error, who, who_kind, created_at').eq('client_id', client.id).order('created_at', { ascending: false }).limit(50)
    if (error) throw new Error(error.message)
    const uploads = (data || [])
      .slice()
      .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')))
      .slice(0, 50)
      .map((r) => ({
        label: r.label,
        type: r.media_type,
        meta_id: r.meta_id || null,
        status: r.status,
        error: r.error || null,
        who: r.who,
        who_kind: r.who_kind,
        at: r.created_at,
      }))
    return { status: 200, body: { client: who, uploads, note: 'Read only. Newest first, 50 at most. Nothing was uploaded.' } }
  }

  if (!client.meta_ad_account_id) return { status: 400, body: { error: `${client.name} has no Meta ad account connected.` } }

  const prepared = await prepareFiles(body.files, call)
  if (prepared.error) return { status: 400, body: { error: prepared.error } }

  const powers = handsPowers(key)
  const limits = handsLimits(key)
  const dry = body.dry_run === true
  const used = mayAct(key) ? await changesUsed(supabase, bot, now) : null
  const left = (spent) => (used === null ? null : Math.max(0, limits.max_per_day - used - spent))

  if (dry) {
    return {
      status: 200,
      body: {
        dry_run: true,
        files: prepared.files.map((f) => shown(f, { status: f.status === 'ready' ? 'ready' : 'error' })),
        you_may: { upload_media: powers.upload_media === true },
        changes_left_today: left(0),
        caps: { files_per_call: MAX_FILES, image: 'PNG or JPEG, 8 MB, each side at least 600 pixels', video: 'https address only, 400 MB when the address says the size' },
        note: powers.upload_media
          ? 'Checked, and nothing was uploaded. Send the same body with dry_run left off to upload. No ad, ad set or campaign is made.'
          : 'Checked, and nothing was uploaded. An admin has to tick "Upload to the Meta library" before a real upload is allowed.',
      },
    }
  }

  if (!powers.upload_media) return { status: 403, body: { error: NOT_TICKED, you_may: { upload_media: false } } }

  const results = prepared.files.map((f) => (f.status === 'ready' ? null : shown(f)))
  const queue = []
  let reserved = 0
  for (let i = 0; i < prepared.files.length; i += 1) {
    if (results[i]) continue
    if (used + reserved >= limits.max_per_day) {
      results[i] = shown(prepared.files[i], { status: 'error', error: `You have made ${plural(limits.max_per_day, 'change')} in the last day, which is your limit.` })
      continue
    }
    queue.push(i)
    reserved += 1
  }

  const why = clip(body.why, 500) || null
  const sentFiles = queue.map((i) => {
    const f = prepared.files[i]
    return { label: f.label, type: f.type, ...(f.data ? { data: f.data } : {}), ...(f.url ? { url: f.url } : {}) }
  })

  let remote = null
  let remoteError = ''
  if (queue.length) {
    const sent = await ask('meta-publish', { action: 'upload_media', client_id: client.id, actor: bot, files: sentFiles })
    if (!sent.ok) remoteError = clip(sent.error, 300) || 'The upload did not go through.'
    else remote = Array.isArray(sent.data?.files) ? sent.data.files : []
  }

  let spent = 0
  const done = []
  for (let n = 0; n < queue.length; n += 1) {
    const i = queue[n]
    const f = prepared.files[i]
    const row = remote ? remote[n] || {} : {}
    const ok = !remoteError && row.status === 'uploaded' && (row.image_hash || row.video_id)
    const error = remoteError || row.error || (ok ? '' : 'The upload did not go through.')
    const hash = ok && f.type === 'image' ? String(row.image_hash) : ''
    const videoId = ok && f.type === 'video' ? String(row.video_id) : ''
    const summary = `Put "${f.label}" in the Meta media library`
    const record = {
      client_id: client.id,
      bot,
      kind: 'upload_media',
      level: f.type,
      object_id: hash || videoId || null,
      object_name: clip(f.label, 200),
      before: {},
      after: ok ? (hash ? { image_hash: hash } : { video_id: videoId }) : {},
      summary,
      why,
      status: ok ? 'done' : 'failed',
      result: ok ? 'In the Meta library. Putting this back does not remove it from Meta.' : clip(error, 500),
    }
    const { error: saveErr } = await supabase.from('bot_actions').insert(record)
    if (saveErr) throw new Error(saveErr.message)
    if (ok) {
      spent += 1
      done.push(f.label)
      results[i] = shown(f, { status: 'uploaded', ...(hash ? { image_hash: hash } : { video_id: videoId }) })
    } else {
      results[i] = shown(f, { status: 'error', error })
    }
  }

  if (done.length) {
    try {
      await post(`:robot_face: *${safeName(bot)}* put ${plural(done.length, 'file')} in *${safeName(client.name)}*'s Meta media library. No ad was made.`)
    } catch {
      // the uploads are done and written down either way
    }
  }

  const uploaded = results.filter((r) => r && r.status === 'uploaded').length
  return {
    status: 200,
    body: {
      uploaded,
      files: results,
      changes_left_today: left(spent),
      note: 'No ad, ad set or campaign was made. A file that landed stays in the Meta library. Putting a change back does not remove it.',
    },
  }
}
