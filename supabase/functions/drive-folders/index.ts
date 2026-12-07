// Make a client's Google Drive media folder, and open a linked folder for
// anyone with the link.
//
// The same service account that reads Drive (GOOGLE_SERVICE_ACCOUNT_JSON)
// does the writing. This function signs its own token with the drive scope.
// drive-assets and drive-video stay on drive.readonly and are not changed.
// There is no OAuth client, no client secret, and no refresh token.
//
// A service account has no My Drive storage. The parent folder has to be one
// the account can create in: a Shared Drive, or a folder in one, shared with
// the account as a Content manager (Editor is enough on a normal shared
// folder when the owner is a person and the files are created in their
// drive; if Drive answers storageQuotaExceeded, move the parent into a
// Shared Drive). The parent id is a setting an admin pastes. It is not
// written in this file.
//
// Deploy with JWT verification OFF. The database calls this with the jobs'
// key and no user session (the same reason roadmap-email is off). A person
// is still checked: callerGuard admits the service role, the jobs' key, or
// a signed-in team member. The one other way in is the client's own form
// token, and that path can only make a folder for that form's client.
//
// Nothing in this function emails or texts a client.

import { createCallerGuard } from '../_shared/callerGuard.js'
import { DRIVE_ID } from '../_shared/driveTree.js'
import {
  DRIVE_CLIENT_MESSAGE,
  FOLDER_MIME,
  ONBOARDING_TOKEN,
  STALE_MS,
  VIEW_ONLY_WARNING,
  WRITE_SCOPE,
  anyonePermission,
  clientMessageDecision,
  driveFailure,
  folderUrl,
  isFolderMime,
  mediaFolderName,
  missingSubfolders,
  planEnsure,
  scrub,
} from '../_shared/driveFolders.js'

const DRIVE = 'https://www.googleapis.com/drive/v3'
const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const CLIENT_NOTE = 'Your folder is not ready on this page yet. Reopen this page in a minute, or we will send the link.'
const LINKED_BY = 'Drive folder automation'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-key',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(scrub(body)), {
    status,
    headers: { 'Content-Type': 'application/json', ...CORS },
  })
}

function b64url(bytes: Uint8Array): string {
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function pemToDer(pem: string): Uint8Array {
  const body = pem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '')
  const bin = atob(body)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

let cached: { token: string; expiresAt: number } | null = null

function serviceAccount(): { client_email?: string; private_key?: string } | null {
  const raw = Deno.env.get('GOOGLE_SERVICE_ACCOUNT_JSON') || ''
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

async function accessToken(): Promise<string> {
  if (cached && cached.expiresAt > Date.now() + 60_000) return cached.token
  const sa = serviceAccount()
  if (!sa?.client_email || !sa.private_key) {
    throw new Error('GOOGLE_SERVICE_ACCOUNT_JSON is not set on this project, or it is missing client_email or private_key.')
  }
  const now = Math.floor(Date.now() / 1000)
  const encode = (o: unknown) => b64url(new TextEncoder().encode(JSON.stringify(o)))
  const signingInput =
    `${encode({ alg: 'RS256', typ: 'JWT' })}.` +
    `${encode({ iss: sa.client_email, scope: WRITE_SCOPE, aud: TOKEN_URL, iat: now, exp: now + 3600 })}`
  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToDer(sa.private_key),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(signingInput))
  const jwt = `${signingInput}.${b64url(new Uint8Array(sig))}`
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: jwt }),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok || !data.access_token) {
    throw new Error(driveFailure(data.error_description || data.error || `Drive sign-in failed (${res.status})`))
  }
  cached = { token: String(data.access_token), expiresAt: Date.now() + (Number(data.expires_in) || 3600) * 1000 }
  return cached.token
}

type DriveResult = { ok: boolean; status: number; body: Record<string, unknown> }

async function driveFetch(path: string, init: { method?: string; body?: unknown } = {}): Promise<DriveResult> {
  const token = await accessToken()
  const res = await fetch(`${DRIVE}/${path}`, {
    method: init.method || 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: init.body ? JSON.stringify(init.body) : undefined,
  })
  const body = await res.json().catch(() => ({}))
  return { ok: res.ok, status: res.status, body: body && typeof body === 'object' ? body : {} }
}

function driveMessage(result: DriveResult): string {
  const err = result.body.error
  const text = typeof err === 'string' ? err : typeof err === 'object' && err ? JSON.stringify(err) : `Drive answered ${result.status}`
  return driveFailure(text)
}

async function db(url: string, key: string, path: string, init: RequestInit = {}) {
  const res = await fetch(`${url}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      ...(init.headers || {}),
    },
  })
  const text = await res.text()
  let body: unknown = null
  if (text) {
    try {
      body = JSON.parse(text)
    } catch {
      body = { message: text.slice(0, 300) }
    }
  }
  return { ok: res.ok, status: res.status, body }
}

function rowsOf(body: unknown): Record<string, unknown>[] {
  return Array.isArray(body) ? (body as Record<string, unknown>[]) : []
}

function dbError(body: unknown): string {
  if (body && typeof body === 'object' && 'message' in body) return String((body as { message?: unknown }).message || 'The database refused the write.')
  return 'The database refused the write.'
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return json({ error: 'POST only.' }, 405)

  const supabaseUrl = Deno.env.get('SUPABASE_URL') || ''
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || ''
  if (!supabaseUrl || !serviceKey) return json({ error: 'This function is not set up.' }, 503)

  let body: Record<string, unknown> = {}
  try {
    body = await req.json()
  } catch {
    return json({ error: 'The body was not JSON.' }, 400)
  }
  const action = String(body.action || '')

  // Sending is not a thing this function does, whatever the stored switch says.
  if (action === 'send' || action === 'email' || action === 'sms') {
    return json({ ...clientMessageDecision(), error: clientMessageDecision().reason }, 400)
  }

  const guard = createCallerGuard({ env: (name) => Deno.env.get(name) || '', cron: true })
  const token = String(body.token || '').trim()
  const tokenPath = action === 'ensure' && ONBOARDING_TOKEN.test(token)

  let caller: { ok: boolean; who?: string; status?: number; error?: string } = { ok: false, status: 401, error: 'Sign in first.' }
  if (!tokenPath) {
    caller = await guard(req)
    if (!caller.ok) return json({ error: caller.error || 'Sign in first.' }, caller.status || 401)
  }

  const rest = (path: string, init?: RequestInit) => db(supabaseUrl, serviceKey, path, init)

  const readSettings = async () => {
    const res = await rest('drive_folder_settings?id=eq.1&select=parent_folder_id,parent_folder_name,link_sharing,client_message_enabled')
    const row = rowsOf(res.body)[0] || {}
    const sharing = row.link_sharing === 'view' ? 'view' : 'edit'
    return {
      parent_folder_id: String(row.parent_folder_id || '').trim(),
      parent_folder_name: String(row.parent_folder_name || '').trim(),
      link_sharing: sharing as 'edit' | 'view',
      client_message_enabled: row.client_message_enabled === true,
    }
  }

  const isAdmin = async (userId: string) => {
    const res = await rest(`profiles?select=role&user_id=eq.${userId}&limit=1`)
    return rowsOf(res.body)[0]?.role === 'admin'
  }

  const staff = caller.who && UUID.test(caller.who)
  const crm = caller.who === 'the CRM' || caller.who === 'a scheduled job'
  const admin = async () => {
    if (!staff) return false
    return isAdmin(String(caller.who))
  }

  const readClient = async (id: string) => {
    const res = await rest(
      `clients?id=eq.${id}&select=id,name,archived,drive_folder_id,extra_drive_folder_ids,drive_share_error&limit=1`,
    )
    return rowsOf(res.body)[0] || null
  }

  const readJob = async (id: string) => {
    const res = await rest(`drive_folder_jobs?client_id=eq.${id}&select=client_id,status,folder_id,folder_name,source,detail,started_at,finished_at&limit=1`)
    return rowsOf(res.body)[0] || null
  }

  const logRow = async (row: Record<string, unknown>) => {
    await rest('drive_folder_log', { method: 'POST', body: JSON.stringify(row), headers: { Prefer: 'return=minimal' } })
  }

  const lookAtFolder = async (id: string) => {
    if (!DRIVE_ID.test(id)) return { ok: false, error: 'That is not a Drive folder id.' }
    const got = await driveFetch(`files/${id}?supportsAllDrives=true&fields=id,name,mimeType,trashed`)
    if (!got.ok) return { ok: false, error: driveMessage(got) }
    if (got.body.trashed === true) return { ok: false, error: 'That folder is in the trash.' }
    if (!isFolderMime(String(got.body.mimeType || ''))) return { ok: false, error: 'That link is not a folder.' }
    return { ok: true, id: String(got.body.id || id), name: String(got.body.name || ''), mime_type: FOLDER_MIME }
  }

  const setAnyone = async (fileId: string, sharing: 'edit' | 'view') => {
    const want = anyonePermission(sharing)
    const listed = await driveFetch(`files/${fileId}/permissions?supportsAllDrives=true&fields=permissions(id,type,role)`)
    const permissions = Array.isArray(listed.body.permissions) ? (listed.body.permissions as { id?: string; type?: string; role?: string }[]) : []
    const anyone = permissions.find((p) => p.type === 'anyone')
    if (anyone?.id && anyone.role === want.role) return { error: null as string | null }
    if (anyone?.id) {
      const upd = await driveFetch(`files/${fileId}/permissions/${anyone.id}?supportsAllDrives=true`, {
        method: 'PATCH',
        body: { role: want.role },
      })
      if (!upd.ok) return { error: driveMessage(upd) }
      return { error: null }
    }
    const created = await driveFetch(`files/${fileId}/permissions?supportsAllDrives=true&sendNotificationEmail=false`, {
      method: 'POST',
      body: want,
    })
    if (!created.ok) {
      const msg = driveMessage(created)
      if (/already exists/i.test(msg)) return { error: null }
      return { error: msg }
    }
    return { error: null }
  }

  const saveShareError = async (clientId: string, error: string | null) => {
    await rest(`clients?id=eq.${clientId}`, {
      method: 'PATCH',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({ drive_share_error: error }),
    })
  }

  const tellChannel = async (clientId: string, by: string) => {
    try {
      await fetch(`${supabaseUrl}/functions/v1/team-digest`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${serviceKey}`, apikey: serviceKey },
        body: JSON.stringify({ action: 'drive_linked', client_id: clientId, by }),
      })
    } catch {
      // The folder is linked either way. The sweep posts if this call did not.
    }
  }

  const linkClient = async (clientId: string, folderId: string, by: string) => {
    const res = await rest(`clients?id=eq.${clientId}&or=(drive_folder_id.is.null,drive_folder_id.eq.)`, {
      method: 'PATCH',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({ drive_folder_id: folderId, drive_linked_by: by }),
    })
    return rowsOf(res.body)
  }

  const shareLinked = async (clientId: string, folderId: string, sharing: 'edit' | 'view') => {
    let error: string | null = null
    try {
      const result = await setAnyone(folderId, sharing)
      error = result.error
    } catch (err) {
      error = driveFailure(err instanceof Error ? err.message : String(err))
    }
    await saveShareError(clientId, error)
    return error
  }

  const makeFolder = async (name: string, parentId: string) => {
    const made = await driveFetch('files?supportsAllDrives=true&fields=id,name,mimeType', {
      method: 'POST',
      body: { name, mimeType: FOLDER_MIME, parents: [parentId] },
    })
    if (!made.ok || !DRIVE_ID.test(String(made.body.id || ''))) {
      throw new Error(driveMessage(made))
    }
    return { id: String(made.body.id), name: String(made.body.name || name) }
  }

  const childNames = async (parentId: string) => {
    const q = encodeURIComponent(`'${parentId}' in parents and mimeType = '${FOLDER_MIME}' and trashed = false`)
    const listed = await driveFetch(`files?q=${q}&supportsAllDrives=true&includeItemsFromAllDrives=true&fields=files(id,name)&pageSize=100`)
    if (!listed.ok) return []
    const files = Array.isArray(listed.body.files) ? (listed.body.files as { name?: string }[]) : []
    return files.map((f) => String(f.name || ''))
  }

  const ensureOne = async (clientId: string, source: string, quiet: boolean) => {
    const client = await readClient(clientId)
    if (!client) return quiet ? { ok: true, pending: false, folder_url: null, note: CLIENT_NOTE } : { error: 'That client was not found.', status: 404 }
    if (client.archived === true) {
      return quiet ? { ok: true, pending: false, folder_url: null, note: CLIENT_NOTE } : { error: 'That client is archived, so no folder was made.', status: 400 }
    }
    const settings = await readSettings()
    const job = await readJob(clientId)
    const plan = planEnsure({ driveFolderId: String(client.drive_folder_id || ''), job, now: Date.now() })

    if (plan.kind === 'wait') return { ok: true, pending: true, folder_url: null }

    if (plan.kind === 'link') {
      const onClient = String(client.drive_folder_id || '').trim() === plan.folderId
      let sharingError: string | null = null
      if (!onClient) {
        const linked = await linkClient(clientId, plan.folderId, LINKED_BY)
        if (linked.length) {
          sharingError = await shareLinked(clientId, plan.folderId, settings.link_sharing)
          await tellChannel(clientId, LINKED_BY)
          await rest(`drive_folder_jobs?client_id=eq.${clientId}`, {
            method: 'PATCH',
            headers: { Prefer: 'return=minimal' },
            body: JSON.stringify({ status: 'created', folder_id: plan.folderId, finished_at: new Date().toISOString(), detail: sharingError }),
          })
        }
      } else if (client.drive_share_error) {
        sharingError = await shareLinked(clientId, plan.folderId, settings.link_sharing)
      }
      return {
        ok: true,
        pending: false,
        folder_id: plan.folderId,
        folder_url: folderUrl(plan.folderId),
        already: onClient,
        sharing_error: quiet && sharingError ? 'If adding files does not work from the link, send the photos another way and we will fix it.' : sharingError,
      }
    }

    if (!DRIVE_ID.test(settings.parent_folder_id)) {
      const detail = 'The parent folder is not set. Paste it on the Team page.'
      await rest('drive_folder_jobs', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify({ client_id: clientId, status: 'failed', source, detail, started_at: new Date().toISOString(), finished_at: new Date().toISOString() }),
      })
      await logRow({ client_id: clientId, source, detail })
      return quiet ? { ok: true, pending: false, folder_url: null, note: CLIENT_NOTE } : { error: detail, status: 400 }
    }

    const nowIso = new Date().toISOString()
    if (plan.kind === 'create') {
      const claimed = await rest('drive_folder_jobs', {
        method: 'POST',
        headers: { Prefer: 'resolution=ignore-duplicates,return=representation' },
        body: JSON.stringify({ client_id: clientId, status: 'creating', source, started_at: nowIso, folder_id: null, detail: null }),
      })
      if (!rowsOf(claimed.body).length) {
        const again = planEnsure({ driveFolderId: '', job: await readJob(clientId), now: Date.now() })
        if (again.kind === 'link') return { ok: true, pending: false, folder_id: again.folderId, folder_url: folderUrl(again.folderId), already: true }
        return { ok: true, pending: true, folder_url: null }
      }
    } else {
      const cutoff = new Date(Date.now() - STALE_MS).toISOString()
      const taken = await rest(
        `drive_folder_jobs?client_id=eq.${clientId}&or=(status.in.(failed,skipped),and(status.eq.created,folder_id.is.null),and(status.eq.creating,started_at.lt.${encodeURIComponent(cutoff)}))`,
        {
          method: 'PATCH',
          headers: { Prefer: 'return=representation' },
          body: JSON.stringify({ status: 'creating', source, detail: null, started_at: nowIso, finished_at: null }),
        },
      )
      if (!rowsOf(taken.body).length) {
        const again = planEnsure({ driveFolderId: String((await readClient(clientId))?.drive_folder_id || ''), job: await readJob(clientId), now: Date.now() })
        if (again.kind === 'link') return { ok: true, pending: false, folder_id: again.folderId, folder_url: folderUrl(again.folderId), already: true }
        return { ok: true, pending: true, folder_url: null }
      }
    }

    const name = mediaFolderName(String(client.name || ''))
    let created: { id: string; name: string }
    try {
      created = await makeFolder(name, settings.parent_folder_id)
    } catch (err) {
      const detail = driveFailure(err instanceof Error ? err.message : String(err))
      await rest(`drive_folder_jobs?client_id=eq.${clientId}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({ status: 'failed', detail, finished_at: new Date().toISOString() }),
      })
      await logRow({ client_id: clientId, folder_name: name, source, detail })
      return quiet ? { ok: true, pending: false, folder_url: null, note: CLIENT_NOTE } : { error: detail, status: 502 }
    }

    await rest(`drive_folder_jobs?client_id=eq.${clientId}`, {
      method: 'PATCH',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({ folder_id: created.id, folder_name: created.name }),
    })

    let sharingError: string | null = null
    try {
      sharingError = (await setAnyone(created.id, settings.link_sharing)).error
      const have = await childNames(created.id)
      for (const sub of missingSubfolders(have)) {
        try {
          const child = await makeFolder(sub, created.id)
          const childShare = await setAnyone(child.id, settings.link_sharing)
          if (!sharingError && childShare.error) sharingError = childShare.error
        } catch (err) {
          const detail = driveFailure(err instanceof Error ? err.message : String(err))
          if (!sharingError) sharingError = detail
        }
      }
    } catch (err) {
      sharingError = driveFailure(err instanceof Error ? err.message : String(err))
    }

    const linked = await linkClient(clientId, created.id, LINKED_BY)
    const won = linked.length > 0
    if (won) {
      await saveShareError(clientId, sharingError)
      await tellChannel(clientId, LINKED_BY)
    }
    await rest(`drive_folder_jobs?client_id=eq.${clientId}`, {
      method: 'PATCH',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({
        status: 'created',
        folder_id: created.id,
        folder_name: created.name,
        detail: won ? sharingError : 'A folder was made, but the client already had a link, so it was left as it was.',
        finished_at: new Date().toISOString(),
      }),
    })
    await logRow({
      client_id: clientId,
      folder_id: created.id,
      folder_name: created.name,
      source,
      detail: won ? sharingError : 'Made, not linked: the client already had a folder.',
    })

    const current = won ? created.id : String((await readClient(clientId))?.drive_folder_id || created.id)
    return {
      ok: true,
      pending: false,
      folder_id: current,
      folder_url: folderUrl(current),
      created: won,
      sharing_error: quiet && sharingError ? 'If adding files does not work from the link, send the photos another way and we will fix it.' : sharingError,
    }
  }

  try {
    if (action === 'status') {
      if (!staff && !crm) return json({ error: 'Only somebody on the team can see this.' }, 403)
      const settings = await readSettings()
      let parentVisible = false
      let parentError: string | null = null
      if (DRIVE_ID.test(settings.parent_folder_id)) {
        try {
          const seen = await lookAtFolder(settings.parent_folder_id)
          parentVisible = seen.ok
          parentError = seen.ok ? null : seen.error || 'The parent folder could not be opened.'
        } catch (err) {
          parentError = driveFailure(err instanceof Error ? err.message : String(err))
        }
      }
      const decision = clientMessageDecision()
      return json({
        ok: true,
        service_account: serviceAccount()?.client_email || '',
        parent_folder_id: settings.parent_folder_id,
        parent_folder_name: settings.parent_folder_name,
        parent_visible: parentVisible,
        parent_error: parentError,
        link_sharing: settings.link_sharing,
        client_message_enabled: settings.client_message_enabled,
        send: decision.send,
        message: DRIVE_CLIENT_MESSAGE,
        view_only_warning: settings.link_sharing === 'view' ? VIEW_ONLY_WARNING : null,
      })
    }

    if (action === 'set_parent') {
      if (!(await admin())) return json({ error: 'Only an admin can set the parent folder.' }, 403)
      const folderId = String(body.folder_id || '').trim()
      if (!folderId) {
        const res = await rest('drive_folder_settings?id=eq.1', {
          method: 'PATCH',
          headers: { Prefer: 'return=minimal' },
          body: JSON.stringify({ parent_folder_id: null, parent_folder_name: null, updated_at: new Date().toISOString(), updated_by: caller.who }),
        })
        if (!res.ok) return json({ error: dbError(res.body) }, 500)
        return json({ ok: true, parent_folder_id: '', parent_folder_name: '' })
      }
      if (!DRIVE_ID.test(folderId)) return json({ error: 'Paste the folder id from the Drive link, not the whole sentence.' }, 400)
      const seen = await lookAtFolder(folderId)
      if (!seen.ok) return json({ error: seen.error }, 400)
      const res = await rest('drive_folder_settings?id=eq.1', {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({
          parent_folder_id: seen.id,
          parent_folder_name: seen.name,
          updated_at: new Date().toISOString(),
          updated_by: caller.who,
        }),
      })
      if (!res.ok) return json({ error: dbError(res.body) }, 500)
      return json({ ok: true, parent_folder_id: seen.id, parent_folder_name: seen.name })
    }

    if (action === 'set_sharing') {
      if (!(await admin())) return json({ error: 'Only an admin can change link sharing.' }, 403)
      const sharing = body.sharing === 'view' ? 'view' : body.sharing === 'edit' ? 'edit' : ''
      if (!sharing) return json({ error: 'sharing is "edit" or "view".' }, 400)
      const res = await rest('drive_folder_settings?id=eq.1', {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({ link_sharing: sharing, updated_at: new Date().toISOString(), updated_by: caller.who }),
      })
      if (!res.ok) return json({ error: dbError(res.body) }, 500)
      return json({
        ok: true,
        link_sharing: sharing,
        view_only_warning: sharing === 'view' ? VIEW_ONLY_WARNING : null,
        note: 'Existing folders were not changed. Use Apply link sharing on a client to set one that is already linked. The client message was not changed.',
      })
    }

    if (action === 'ensure') {
      let clientId = ''
      let source = String(body.source || 'form').slice(0, 40)
      if (tokenPath) {
        const link = await rest(
          `onboarding_links?select=client_id,intake_submitted_at,revoked&token=eq.${token}&limit=1`,
        )
        const row = rowsOf(link.body)[0]
        if (!row || row.revoked === true || !row.intake_submitted_at) {
          return json({ ok: true, pending: false, folder_url: null, note: CLIENT_NOTE })
        }
        clientId = String(row.client_id || '')
        source = 'form'
      } else if (crm || (await admin())) {
        clientId = String(body.client_id || '')
      } else {
        return json({ error: 'Only an admin, or the form that was just sent in, can make a folder.' }, 403)
      }
      if (!UUID.test(clientId)) return json(tokenPath ? { ok: true, pending: false, folder_url: null, note: CLIENT_NOTE } : { error: 'client_id is needed.' }, tokenPath ? 200 : 400)
      const out = await ensureOne(clientId, source, tokenPath)
      if ('status' in out && out.status) return json({ error: out.error }, Number(out.status))
      return json(out)
    }

    if (action === 'share') {
      if (!staff && !crm) return json({ error: 'Only somebody on the team can change sharing.' }, 403)
      const clientId = String(body.client_id || '')
      if (!UUID.test(clientId)) return json({ error: 'client_id is needed.' }, 400)
      const client = await readClient(clientId)
      if (!client) return json({ error: 'That client was not found.' }, 404)
      const extras = Array.isArray(client.extra_drive_folder_ids) ? client.extra_drive_folder_ids.map((id) => String(id || '').trim()) : []
      const linked = [String(client.drive_folder_id || '').trim(), ...extras].filter((id) => DRIVE_ID.test(id))
      const asked = String(body.folder_id || '').trim()
      const folderId = asked || String(client.drive_folder_id || '').trim()
      if (!DRIVE_ID.test(folderId) || !linked.includes(folderId)) {
        return json({ error: 'That folder is not linked to this client.' }, 400)
      }
      const settings = await readSettings()
      let sharingError: string | null = null
      try {
        sharingError = (await setAnyone(folderId, settings.link_sharing)).error
      } catch (err) {
        sharingError = driveFailure(err instanceof Error ? err.message : String(err))
      }
      if (folderId === String(client.drive_folder_id || '').trim()) await saveShareError(clientId, sharingError)
      return json({
        ok: true,
        folder_id: folderId,
        folder_url: folderUrl(folderId),
        sharing: settings.link_sharing,
        sharing_error: sharingError,
      })
    }

    if (action === 'restore_link') {
      if (!staff && caller.who !== 'the CRM') return json({ error: 'Only somebody on the team can put a Drive folder back.' }, 403)
      const clientId = String(body.client_id || '')
      const expect = String(body.expect || '').trim()
      const folderId = String(body.folder_id || '').trim()
      if (!UUID.test(clientId) || !DRIVE_ID.test(expect)) return json({ error: 'client_id and the folder that was linked are needed.' }, 400)
      if (folderId && !DRIVE_ID.test(folderId)) return json({ error: 'The previous folder id is not a Drive id.' }, 400)
      const res = await rest(`clients?id=eq.${clientId}&drive_folder_id=eq.${expect}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify({
          drive_folder_id: folderId || null,
          drive_linked_by: folderId ? 'Put back' : null,
          drive_share_error: null,
        }),
      })
      if (!rowsOf(res.body).length) {
        return json({ error: 'The Drive folder has changed since this was written down. Nothing was put back.' }, 409)
      }
      let sharingError: string | null = null
      if (folderId) {
        const settings = await readSettings()
        try {
          sharingError = (await setAnyone(folderId, settings.link_sharing)).error
        } catch (err) {
          sharingError = driveFailure(err instanceof Error ? err.message : String(err))
        }
        await saveShareError(clientId, sharingError)
        await tellChannel(clientId, 'Put back')
      }
      return json({ ok: true, folder_id: folderId || null, sharing_error: sharingError })
    }

    if (action === 'inspect') {
      if (caller.who !== 'the CRM' && !staff) return json({ error: 'Only the CRM can check a folder this way.' }, 403)
      const folderId = String(body.folder_id || '').trim()
      const seen = await lookAtFolder(folderId)
      if (!seen.ok) return json({ error: seen.error }, 400)
      return json({ ok: true, folder_id: seen.id, name: seen.name, mime_type: seen.mime_type })
    }

    if (action === 'backfill') {
      if (!(await admin())) return json({ error: 'Only an admin can make folders for clients who do not have one.' }, 403)
      const listed = await rest('clients?select=id,name&archived=eq.false&drive_folder_id=is.null&order=name.asc')
      if (!listed.ok) return json({ error: dbError(listed.body) }, 500)
      const waiting = rowsOf(listed.body).filter((row) => UUID.test(String(row.id || '')))
      const sample = waiting.slice(0, 8).map((row) => String(row.name || 'A client'))
      if (body.confirm !== true) {
        return json({ ok: true, dry_run: true, count: waiting.length, sample, created: 0, skipped: 0, failed: 0, remaining: waiting.length })
      }
      const batch = waiting.slice(0, 4)
      let created = 0
      let skipped = 0
      let failed = 0
      const results: { name: string; ok: boolean; detail: string }[] = []
      for (const row of batch) {
        const out = await ensureOne(String(row.id), 'backfill', false)
        const name = String(row.name || 'A client')
        if ('error' in out && out.error) {
          failed += 1
          results.push({ name, ok: false, detail: String(out.error) })
        } else if ('created' in out && out.created) {
          created += 1
          results.push({ name, ok: true, detail: 'Folder made.' })
        } else {
          skipped += 1
          results.push({ name, ok: true, detail: 'pending' in out && out.pending ? 'Already being made.' : 'Already had a folder.' })
        }
      }
      const left = await rest('clients?select=id&archived=eq.false&drive_folder_id=is.null')
      const remaining = rowsOf(left.body).length
      return json({ ok: true, dry_run: false, count: waiting.length, sample, created, skipped, failed, remaining, results })
    }

    return json({ error: 'Unknown action.' }, 400)
  } catch (err) {
    const message = driveFailure(err instanceof Error ? err.message : String(err))
    if (tokenPath) return json({ ok: true, pending: false, folder_url: null, note: CLIENT_NOTE })
    return json({ error: message }, 500)
  }
})
