// The Bot door: link a Drive folder the service account can already see.
//
// link_drive_folder { client_id, url, replace?, why? }
//
// url is an https://drive.google.com folder link. A bare id is refused.
// The folder has to be one the service account can open (drive-folders
// inspect). The link is saved the same way a person saves it: drive_folder_id
// and drive_linked_by, which stamps drive_linked_at, then team-digest posts
// once. Sharing is applied after the save. If Drive refuses the share, the
// link stays and sharing_error says why.
//
// An existing link is left alone unless replace is true. The same folder
// again only applies sharing: no second log row, and the channel is not
// told again.
//
// Needs you_may.link_drive. Full access turns that on. It counts as one of
// the day's changes. A failed look-up writes nothing.

import { handsLimits, handsPowers, spendsAChange } from './handsActions.js'
import { folderIdFromUrl, folderUrl, planLink } from '../_shared/driveFolders.js'
import { isDryRun } from '../_shared/dryRun.js'

const NOT_ON = 'This key can only propose. An admin turns on "Let it act on its own" for it on the Team page. Until then, use propose.'
const NOT_TICKED = 'This key may not link a Drive folder. An admin ticks "Link a Drive folder" for it on the Team page. Until then, propose it in a note.'
const clip = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n)

export async function driveLinkActions({ supabase, body, bot, key, client, ask }) {
  if (client.paused_at) {
    return { status: 400, body: { error: `${client.name} is paused, so their Drive folder is left as it is.` } }
  }
  const powers = handsPowers(key)
  if (!powers.acting) return { status: 403, body: { error: NOT_ON, you_can_act: false } }
  if (!powers.link_drive) return { status: 403, body: { error: NOT_TICKED, you_may: { link_drive: false } } }

  const nextId = folderIdFromUrl(body.url)
  if (!nextId) {
    return { status: 400, body: { error: 'url has to be an https://drive.google.com folder link. A bare id is not accepted.' } }
  }
  const plan = planLink({ currentId: client.drive_folder_id, nextId, replace: body.replace === true })
  if (plan.kind === 'refuse') return { status: 400, body: { error: plan.error } }

  if (plan.kind === 'same') {
    const shared = await ask('drive-folders', { action: 'share', client_id: client.id, folder_id: plan.folderId })
    return {
      status: 200,
      body: {
        linked: true,
        already: true,
        folder_id: plan.folderId,
        folder_url: folderUrl(plan.folderId),
        sharing_error: shared.ok ? shared.data?.sharing_error || null : shared.error,
        note: 'That folder was already linked. Nothing else was written, and the channel was not told again.',
      },
    }
  }

  const limits = handsLimits(key)
  const dayAgo = new Date(Date.now() - 86400000).toISOString()
  const mine = await supabase.from('bot_actions').select('kind, status').eq('bot', bot).gte('created_at', dayAgo)
  if (mine.error) throw new Error(mine.error.message)
  const used = (mine.data || []).filter(spendsAChange).length
  if (used >= limits.max_per_day) {
    return { status: 400, body: { error: `You have made ${limits.max_per_day} changes in the last day, which is your limit. Propose the rest.` } }
  }

  const seen = await ask('drive-folders', { action: 'inspect', folder_id: plan.folderId })
  if (!seen.ok || seen.data?.mime_type !== 'application/vnd.google-apps.folder') {
    const why = seen.ok ? 'That link is not a Google Drive folder the service account can open.' : seen.error
    return { status: 400, body: { error: clip(why, 400) } }
  }

  if (isDryRun(body.dry_run)) {
    return { status: 200, body: { dry_run: true, folder_id: plan.folderId, note: 'Checked and nothing was written.' } }
  }

  const saved = await supabase.from('clients').update({ drive_folder_id: plan.folderId, drive_linked_by: bot }).eq('id', client.id)
  if (saved.error) {
    await supabase.from('bot_actions').insert({
      client_id: client.id,
      bot,
      kind: 'link_drive',
      platform: 'drive',
      level: 'folder',
      object_id: plan.folderId,
      object_name: clip(seen.data?.name, 200) || null,
      before: { drive_folder_id: plan.previous || null },
      after: { drive_folder_id: plan.folderId },
      summary: `Could not link the Drive folder for ${client.name}`,
      why: clip(body.why, 500) || null,
      status: 'failed',
      result: clip(saved.error.message, 500),
    })
    return { status: 500, body: { error: 'The Drive folder could not be saved on the client.' } }
  }

  try {
    await ask('team-digest', { action: 'drive_linked', client_id: client.id, by: bot })
  } catch {
    // The row is saved. The sweep posts if this call did not.
  }
  const shared = await ask('drive-folders', { action: 'share', client_id: client.id, folder_id: plan.folderId })
  const sharingError = shared.ok ? shared.data?.sharing_error || null : shared.error
  const summary = `Linked the Drive folder "${clip(seen.data?.name || 'Drive folder', 120)}" for ${client.name}`
  const written = await supabase.from('bot_actions').insert({
    client_id: client.id,
    bot,
    kind: 'link_drive',
    platform: 'drive',
    level: 'folder',
    object_id: plan.folderId,
    object_name: clip(seen.data?.name, 200) || null,
    before: { drive_folder_id: plan.previous || null },
    after: { drive_folder_id: plan.folderId, sharing: shared.data?.sharing || null, sharing_error: sharingError },
    summary,
    why: clip(body.why, 500) || null,
    status: 'done',
    result: sharingError ? clip(String(sharingError), 500) : null,
  })
  if (written.error) throw new Error(written.error.message)

  return {
    status: 200,
    body: {
      linked: true,
      folder_id: plan.folderId,
      folder_url: folderUrl(plan.folderId),
      name: seen.data?.name || '',
      replaced: Boolean(plan.previous),
      sharing_error: sharingError,
      changes_left_today: Math.max(0, limits.max_per_day - used - 1),
      note: sharingError
        ? 'The folder is linked. Drive would not open it for anyone with the link. The error is on the client page.'
        : 'The folder is linked. Anyone with the link can use it, as the Drive setting says. The channel was told.',
    },
  }
}
