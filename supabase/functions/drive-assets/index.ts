// Read a client's Google Drive folder from the Ad Studio.
//
// The point is to skip the upload step: point a client at their Drive folder
// once, and every photo in it is pickable in the Studio from then on, including
// one added from a phone thirty seconds ago.
//
// Why this has to be server-side at all, since it is the obvious question:
//
//   * A private Drive file cannot be read by the browser. There is no login in
//     this app, so there is no user whose Google account could consent; a
//     service account is the only credential available and it must never reach
//     the browser.
//   * The compositor draws the photo onto a canvas and calls toBlob(). A
//     cross-origin image without CORS headers taints the canvas and toBlob()
//     throws, so the ad becomes un-exportable. Bytes proxied through here are
//     fetched by JS and turned into a blob: URL, which is same-origin and
//     cannot taint anything.
//
// Nothing is copied into Supabase. The source photo stays in Drive and is read
// on demand; only the finished composited ad is written to the bucket, exactly
// as it was before this existed.
//
// Secrets: GOOGLE_SERVICE_ACCOUNT_JSON — the whole JSON key file, pasted as
// one value. See docs/google-drive.md.
//
// Actions:
//   whoami {}                            -> the service account's email
//   list {client_id}                     -> images in that client's folder
//   file {client_id, file_id, thumb?}    -> the bytes, as image/*
//   browse {client_id, folder_id?, page_token?, type?}
//                                        -> one folder's files and subfolders
//   download {client_id, file_id}        -> a short-lived download link
//        ... with base64: true            -> {data_url} instead of raw bytes, for
//                                           callers that cannot take a binary body
//
// Scope note: `list` reads the linked folders AND the folders inside them, two
// levels down, capped at 60 folders (see expandFolders). Drive's "in parents"
// means the direct parent only, and clients keep their photos in subfolders.

import { createCallerGuard } from '../_shared/callerGuard.js'
import { DRIVE_ID, browseQuery, driveViewLink, insideTree, isDownloadable, shapeEntry } from '../_shared/driveTree.js'

const DRIVE = 'https://www.googleapis.com/drive/v3'
const TOKEN_URL = 'https://oauth2.googleapis.com/token'

// Read-only on purpose. Creating a folder is drive-folders, which signs its
// own token. A token here that cannot write cannot damage their files.
const SCOPE = 'https://www.googleapis.com/auth/drive.readonly'

// What a browser can actually decode in an <img>. HEIC/HEIF is the one that
// matters: it is the iPhone default, so a folder of job-site photos is mostly
// HEIC, and no browser can render it. Drive can, so anything outside this set
// is served as Drive's rendered JPEG instead of the raw bytes.
const BROWSER_RENDERABLE = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/bmp',
  'image/avif',
])

// Longest edge Drive is asked to render to. The artboards top out at 1920, so
// this leaves room to crop and scale without a visibly soft background, while
// staying far below the multi-megabyte original.
const RENDER_PX = 2048
const THUMB_PX = 400

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

// How long a download link handed to a Bot keeps working. Long enough to
// pull a large clip, short enough that a leaked link goes dead.
const DOWNLOAD_MS = 2 * 60 * 60 * 1000

function publicError(err: unknown): string {
  return String(err instanceof Error ? err.message : err)
    .replace(/ya29\.[A-Za-z0-9_-]+/g, '[redacted]')
    .replace(/-----BEGIN[\s\S]*?-----END[^\n-]*-----/g, '[redacted]')
    .slice(0, 300)
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...CORS },
  })
}

// The same bytes as a data: URL. pg_net and other text-only callers cannot
// carry a binary body, so `file` with base64: true answers in JSON instead.
async function asDataUrl(res: Response, contentType: string): Promise<Response> {
  const buf = new Uint8Array(await res.arrayBuffer())
  let s = ''
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000))
  return json({ data_url: `data:${contentType};base64,${btoa(s)}` })
}

function b64url(bytes: Uint8Array): string {
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

// The JSON key stores the PEM with real newlines once JSON.parse has run, so
// this only has to strip the armour and the whitespace.
function pemToDer(pem: string): Uint8Array {
  const body = pem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '')
  const bin = atob(body)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

// Cached across invocations while the isolate is warm. A token is good for an
// hour and the exchange is a round trip, so re-signing per request would add
// latency to every thumbnail in the grid.
let cached: { token: string; expiresAt: number } | null = null

async function accessToken(): Promise<string> {
  if (cached && cached.expiresAt > Date.now() + 60_000) return cached.token

  const raw = Deno.env.get('GOOGLE_SERVICE_ACCOUNT_JSON')
  if (!raw) {
    throw new Error(
      'GOOGLE_SERVICE_ACCOUNT_JSON is not set on this project. Add it under Project Settings > Edge Functions > Secrets. See docs/google-drive.md.'
    )
  }

  let sa: { client_email?: string; private_key?: string }
  try {
    sa = JSON.parse(raw)
  } catch {
    throw new Error('GOOGLE_SERVICE_ACCOUNT_JSON is not valid JSON. Paste the whole key file as one value.')
  }
  if (!sa.client_email || !sa.private_key) {
    throw new Error('GOOGLE_SERVICE_ACCOUNT_JSON is missing client_email or private_key.')
  }

  const now = Math.floor(Date.now() / 1000)
  const encode = (o: unknown) => b64url(new TextEncoder().encode(JSON.stringify(o)))
  const signingInput =
    `${encode({ alg: 'RS256', typ: 'JWT' })}.` +
    `${encode({ iss: sa.client_email, scope: SCOPE, aud: TOKEN_URL, iat: now, exp: now + 3600 })}`

  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToDer(sa.private_key),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign']
  )
  const sig = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    key,
    new TextEncoder().encode(signingInput)
  )

  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${signingInput}.${b64url(new Uint8Array(sig))}`,
    }),
  })
  const body = await res.json()
  if (!res.ok || !body.access_token) {
    // Google's error here is the useful one — "invalid_grant" almost always
    // means the key was revoked or the clock is off, and saying so beats a
    // generic failure.
    throw new Error(
      `Google refused the service account credentials: ${body.error_description || body.error || res.status}`
    )
  }

  cached = { token: body.access_token, expiresAt: Date.now() + (body.expires_in || 3600) * 1000 }
  return cached.token
}

async function driveJson(path: string, params: Record<string, string>, token: string) {
  const url = new URL(`${DRIVE}/${path}`)
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v)
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } })
  const body = await res.json()
  if (!res.ok) {
    const msg = body?.error?.message || `Drive returned ${res.status}`
    if (res.status === 404) {
      // "as a Viewer" used to be the whole message and it sent somebody
      // looking in the wrong place: Editor works exactly as well. Two of the
      // folders this reads every day are shared as Editor. The scope here is
      // read-only regardless, so a client granting write access changes
      // nothing about what the CRM can do.
      throw new Error(
        `${msg} — share the folder with the CRM service account address shown in the picker (Viewer or Editor both work), or paste the folder link again in case the id is wrong.`
      )
    }
    throw new Error(msg)
  }
  return body
}

// The linked folders plus every folder inside them, two levels down.
//
// Clients organise Drive the way they organise a truck: a top folder, then
// "Logos", "Job photos", "HALO artwork" inside it, then more inside those.
// Plumbquick's second share was a folder whose every file sat in subfolders,
// and the CRM showed it as empty because Drive's "in parents" means the direct
// parent only. Linking each inner folder by hand worked once and would have
// had to be repeated for every new subfolder anyone made.
//
// Two levels and a cap of 60 folders, so a runaway tree costs at most a
// handful of requests rather than the whole quota. Each level is ONE request,
// OR'd across the parents found so far.
async function expandFolders(folderIds: string[], token: string): Promise<{ ids: string[]; subfolders: { id: string; name: string }[] }> {
  const ids = [...folderIds]
  const subfolders: { id: string; name: string }[] = []
  let frontier = [...folderIds]
  for (let level = 0; level < 2 && frontier.length > 0 && ids.length < 60; level++) {
    const found = await driveJson(
      'files',
      {
        q:
          `(${frontier.map((id) => `'${id.replace(/'/g, "\\'")}' in parents`).join(' or ')}) and ` +
          `trashed = false and mimeType = 'application/vnd.google-apps.folder'`,
        fields: 'files(id,name)',
        pageSize: '100',
        supportsAllDrives: 'true',
        includeItemsFromAllDrives: 'true',
      },
      token
    )
    frontier = []
    for (const f of found.files || []) {
      if (!f?.id || ids.includes(f.id)) continue
      // Apple's junk tree. A zipped Mac folder unpacks with a __MACOSX twin
      // full of 0KB "._" files that Drive labels as images; it was nearly
      // linked as artwork once already.
      if (String(f.name || '').startsWith('__MACOSX')) continue
      ids.push(f.id)
      subfolders.push({ id: f.id, name: String(f.name || '') })
      frontier.push(f.id)
      if (ids.length >= 60) break
    }
  }
  return { ids, subfolders }
}

// Who may call this: the CRM itself, or somebody on the team who is signed
// in. Nobody else (../_shared/callerGuard.js has the reasons).
const callerCheck = createCallerGuard({ env: (name: string) => Deno.env.get(name) || '' })

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return json({}, 200)

  // Who is calling, before anything is read or done: it lists and hands over the files in any client's Drive folders.
  const caller = await callerCheck(req)
  if (!caller.ok) return json({ error: caller.error, reason: caller.reason, ...(caller.auth_status ? { auth_status: caller.auth_status } : {}) }, caller.status)

  const supabaseUrl = Deno.env.get('SUPABASE_URL')!
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!

  let body: Record<string, any>
  try {
    body = await req.json()
  } catch {
    return json({ error: 'Expected a JSON body.' }, 400)
  }

  const action = body.action || 'list'

  try {
    // Which robot to share a folder with. Deliberately exposed: it is an address
    // you paste into Drive's share dialog, not a credential, and the alternative
    // is digging the JSON key back out of a password manager for every client.
    if (action === 'whoami') {
      const raw = Deno.env.get('GOOGLE_SERVICE_ACCOUNT_JSON')
      if (!raw) {
        return json(
          {
            error:
              'GOOGLE_SERVICE_ACCOUNT_JSON is not set on this project. Add it under Project Settings > Edge Functions > Secrets. See docs/google-drive.md.',
          },
          500
        )
      }
      return json({ client_email: JSON.parse(raw)?.client_email || null })
    }

    const clientId = body.client_id
    if (!clientId) return json({ error: 'client_id is required.' }, 400)

    // The folder is read from the CRM rather than taken from the request, so a
    // caller cannot name a folder of their own and have the service account
    // read it.
    const res = await fetch(
      `${supabaseUrl}/rest/v1/clients?select=id,name,drive_folder_id,extra_drive_folder_ids` +
        `&id=eq.${encodeURIComponent(clientId)}`,
      { headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` } }
    )
    const client = (await res.json())?.[0]
    // 400 rather than 404 on purpose. The browser reads a 404 as "this function
    // is not deployed", because that is the only 404 the gateway itself
    // produces; returning one here would report a missing row as a missing
    // deployment.
    if (!client) return json({ error: 'That client was not found.' }, 400)

    // EVERY folder linked for this client, not just the first.
    //
    // drive_folder_id came first and stays the primary; extra_drive_folder_ids
    // holds any others. A client really does share more than one -- Plumbquick
    // shared a second -- and with one column there was nowhere to put it.
    const folderIds = [client.drive_folder_id, ...(client.extra_drive_folder_ids || [])]
      .map((f) => String(f || '').trim())
      .filter(Boolean)
    const folderId = folderIds[0] || ''
    if (folderIds.length === 0) {
      return json(
        { error: `${client.name} has no Drive folder linked yet.`, needs_folder: true },
        400
      )
    }

    const token = await accessToken()

    // Everything below reads from the linked folders AND their subfolders.
    const expanded = await expandFolders(folderIds, token)
    const allFolderIds = expanded.ids

    // -----------------------------------------------------------------------
    // LIST
    // -----------------------------------------------------------------------
    if (action === 'list') {
      const found = await driveJson(
        'files',
        {
          // Images, PDFs and videos.
          //
          // PDFs because a logo arrives as one more often than not -- a
          // designer exports vector, and "Logo Titos Appliances.pdf" sat in
          // this folder invisible to the CRM while somebody refreshed the page
          // wondering where it had gone. Drive renders a PDF to PNG the same
          // way it renders HEIC (verified against that file: PNG bytes at both
          // 400px and 2048px), so the unrenderable path below handles it.
          //
          // Videos because they can be published as video ads without being
          // copied anywhere: Meta downloads them from Drive itself, through
          // the drive-video function. That matters because Storage on the free
          // plan refuses anything over 50MB, and ad clips are bigger. Drive
          // renders a poster frame for them, which is what fills the grid.
          //
          // The parents clause is OR'd across every linked folder, in ONE
          // request rather than one per folder: Drive charges the same quota
          // either way, and a single query keeps the newest-first ordering
          // meaningful ACROSS folders -- which is exactly what somebody who
          // just dropped a file into one of them is looking for.
          q:
            `(${allFolderIds.map((id) => `'${id.replace(/'/g, "\\'")}' in parents`).join(' or ')}) and ` +
            `trashed = false and ` +
            `(mimeType contains 'image/' or mimeType contains 'video/' or ` +
            `mimeType = 'application/pdf')`,
          fields: 'files(id,name,mimeType,size,createdTime,modifiedTime,thumbnailLink)',
          orderBy: 'modifiedTime desc',
          // Drive's maximum, and it is needed rather than generous. 200 was
          // fine for one folder and became a silent truncation the moment a
          // client had several: Plumbquick's five folders returned exactly
          // 200 of about 250 files, and because the order is newest-first the
          // missing ones were the oldest -- gone from the picker with nothing
          // to say so. There is no pagination here on purpose; a folder with
          // more than a thousand usable files is a different problem than
          // this feature has.
          pageSize: '1000',
          // Without these a folder that lives on a Shared drive returns
          // nothing at all rather than an error, which is a confusing way to
          // find out the folder is fine and the query was not.
          supportsAllDrives: 'true',
          includeItemsFromAllDrives: 'true',
        },
        token
      )

      const files = (found.files || []).map((f: any) => ({
        id: f.id,
        name: f.name,
        mime_type: f.mimeType,
        size: Number(f.size) || null,
        modified_time: f.modifiedTime,
        // When it was added to Drive, which is what "newest" means to the
        // person who just dropped it in; modifiedTime moves on a rename.
        created_time: f.createdTime,
        has_thumbnail: Boolean(f.thumbnailLink),
        // The picker shows this so a HEIC that only works because Drive
        // converts it is not mistaken for a normal upload.
        converted: !BROWSER_RENDERABLE.has(String(f.mimeType)),
      }))

      // folder_ids are the linked folders; subfolders are what was found inside
      // them, so the picker can say "including Job photos, Logos" rather than
      // leaving someone to wonder why files they did not link are listed.
      return json({ files, folder_id: folderId, folder_ids: folderIds, subfolders: expanded.subfolders })
    }

    // -----------------------------------------------------------------------
    // FILE — the bytes.
    // -----------------------------------------------------------------------
    if (action === 'file') {
      const fileId = String(body.file_id || '').trim()
      if (!fileId) return json({ error: 'file_id is required.' }, 400)

      const meta = await driveJson(
        `files/${encodeURIComponent(fileId)}`,
        { fields: 'id,name,mimeType,parents,thumbnailLink', supportsAllDrives: 'true' },
        token
      )

      // Without this check the file_id alone would be enough to read anything
      // the service account can see — including another client's folder, since
      // one account is shared across all of them. The client_id in the request
      // has to actually own the file.
      // Against EVERY linked folder, or a file in the second folder would be
      // listed and then refused when something tried to read it.
      // The message carries the evidence, because the interesting version of
      // this failure is the one where the picker LISTED the file and then this
      // refused it -- the two branches disagreeing about the same folder set.
      // "Not in this client's folders" read like a permission problem and sent
      // the search towards Drive sharing, which was never it. Now it says what
      // it compared, so the next report distinguishes a genuinely foreign file
      // (parents nowhere near this client) from the two branches disagreeing
      // (parents plainly inside a folder that is in the checked list), and the
      // orphan case -- no parents at all, which is what a file in the service
      // account's own My Drive, or a shortcut, looks like from here.
      const parents: string[] = meta.parents || []
      if (!parents.some((p) => allFolderIds.includes(p))) {
        return json(
          {
            error:
              `"${meta.name || fileId}" is not in a Drive folder linked to ${client.name}. ` +
              (parents.length
                ? `It sits in ${parents.join(', ')}; this client's folders are ${allFolderIds.join(', ')}.`
                : 'Drive reports no parent folder for it at all, which is what a shortcut or a file in the service account\'s own Drive looks like.') +
              ' If the picker listed this file, the listing and this check disagree; send this message on.',
            file_parents: parents,
            checked_folders: allFolderIds,
          },
          403
        )
      }
      const kind = String(meta.mimeType || '')
      const allowed =
        kind.startsWith('image/') || kind.startsWith('video/') || kind === 'application/pdf'
      if (!allowed) {
        return json({ error: `"${meta.name}" is not an image, a video or a PDF.` }, 400)
      }

      // A VIDEO ONLY EVER COMES BACK AS ITS POSTER FRAME here, never as the
      // clip. Tens of megabytes through this function to fill a thumbnail
      // would be pointless, and nothing needs the bytes: the grid wants a
      // still, playback opens Drive, and Meta downloads the video from
      // drive-video instead. The unrenderable branch below returns Drive's
      // render, which for a video is exactly that poster.
      if (kind.startsWith('video/') && !meta.thumbnailLink) {
        return json(
          { error: `Drive has no poster frame for "${meta.name}" yet. Try again shortly.` },
          415
        )
      }

      // Two reasons to serve Drive's render rather than the original: the grid
      // wants a small image, and a format the browser cannot decode has to be
      // converted by someone. Drive already does both.
      const unrenderable = !BROWSER_RENDERABLE.has(String(meta.mimeType))
      // Forced for video, so the raw-bytes fallback at the end of this branch
      // can never stream a whole clip to a browser that asked for a picture.
      // `size` (longest edge, px) asks Drive for a render at that size; used
      // with base64 by callers that want something between a thumb and 2048.
      const wantsRender = body.thumb || unrenderable || Number(body.size) > 0
      if (wantsRender) {
        if (!meta.thumbnailLink) {
          // Only fatal for a format we could not have displayed anyway.
          if (unrenderable) {
            return json(
              {
                error: `"${meta.name}" is ${meta.mimeType}, which browsers cannot display, and Drive has no rendered version of it. Re-save it as a JPEG.`,
              },
              415
            )
          }
        } else {
          const size = Number(body.size) > 0 ? Math.min(2048, Math.round(Number(body.size))) : body.thumb ? THUMB_PX : RENDER_PX
          const rendered = await fetch(
            String(meta.thumbnailLink).replace(/=s\d+$/, `=s${size}`)
          )
          if (rendered.ok) {
            if (body.base64) return await asDataUrl(rendered, rendered.headers.get('Content-Type') || 'image/jpeg')
            return new Response(rendered.body, {
              headers: {
                'Content-Type': rendered.headers.get('Content-Type') || 'image/jpeg',
                'Cache-Control': 'private, max-age=300',
                ...CORS,
              },
            })
          }
          // For a decodable format the original below is a fine fallback. For
          // HEIC it is not: handing back bytes no browser can read is the bug
          // this branch exists to prevent, so say so instead.
          if (unrenderable) {
            return json(
              {
                error: `Drive could not render "${meta.name}" (${meta.mimeType}) for the browser. Re-save it as a JPEG.`,
              },
              502
            )
          }
        }
      }

      const bytes = await fetch(
        `${DRIVE}/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`,
        { headers: { Authorization: `Bearer ${token}` } }
      )
      if (!bytes.ok) {
        return json({ error: `Drive would not return the file (${bytes.status}).` }, 502)
      }

      if (body.base64) return await asDataUrl(bytes, meta.mimeType)
      return new Response(bytes.body, {
        headers: {
          'Content-Type': meta.mimeType,
          'Cache-Control': 'private, max-age=300',
          ...CORS,
        },
      })
    }

    // -----------------------------------------------------------------------
    // BROWSE — one folder, for the Bot door. Files and the folders inside it.
    // -----------------------------------------------------------------------
    // The Studio's `list` flattens two levels into one grid of pictures. A Bot
    // editing video has to open the folder the footage is in, which may be
    // deeper than that, so this lists a single folder and lets the caller
    // open the next one. Read only: the query never writes.
    const parentsOf = async (id: string): Promise<string[] | null> => {
      if (!DRIVE_ID.test(id)) return null
      try {
        const up = await driveJson(
          `files/${encodeURIComponent(id)}`,
          { fields: 'id,parents,trashed', supportsAllDrives: 'true' },
          token
        )
        if (!up?.id || up.trashed) return null
        return Array.isArray(up.parents) ? up.parents.map(String) : []
      } catch {
        return null
      }
    }

    if (action === 'browse') {
      const asked = String(body.folder_id || '').trim()
      const folderIdToOpen = asked || folderId
      if (!DRIVE_ID.test(folderIdToOpen)) return json({ error: 'folder_id has to be a folder id from an earlier browse.' }, 400)
      const type = String(body.type || '').trim().toLowerCase()
      if (type && type !== 'video' && type !== 'image') {
        return json({ error: 'type is video or image, or leave it off to list every file.' }, 400)
      }
      const page = String(body.page_token || '').trim()
      if (page.length > 2000) return json({ error: 'page_token is not one this list returned.' }, 400)

      // A linked folder is allowed on its own. Anything else has to sit inside
      // one: a folder id from another client, which this same service account
      // can see, is refused here.
      if (asked && !folderIds.includes(asked)) {
        const own = await driveJson(
          `files/${encodeURIComponent(asked)}`,
          { fields: 'id,name,mimeType,trashed,parents', supportsAllDrives: 'true' },
          token
        )
        if (own?.trashed || own?.mimeType !== 'application/vnd.google-apps.folder') {
          return json({ error: 'That is not a folder. Open a folder id from browse, or leave folder_id off for the linked folder.' }, 400)
        }
        if (!(await insideTree(own.parents || [], folderIds, parentsOf))) {
          return json({ error: `That folder is not inside a Drive folder linked to ${client.name}.` }, 400)
        }
      }

      const params: Record<string, string> = {
        q: browseQuery(folderIdToOpen, type),
        fields: 'nextPageToken, files(id,name,mimeType,size,createdTime,modifiedTime)',
        orderBy: 'folder,name',
        pageSize: '100',
        supportsAllDrives: 'true',
        includeItemsFromAllDrives: 'true',
      }
      if (page) params.pageToken = page
      const found = await driveJson('files', params, token)
      const files = (found.files || [])
        .filter((f: any) => f?.id && DRIVE_ID.test(String(f.id)) && !String(f.name || '').startsWith('__MACOSX') && !String(f.name || '').startsWith('._'))
        .map((f: any) => shapeEntry(f))

      const linked = []
      for (const id of folderIds) {
        if (!DRIVE_ID.test(id)) continue
        linked.push({ id, link: driveViewLink(id, true) })
      }
      return json({
        folder: { id: folderIdToOpen, link: driveViewLink(folderIdToOpen, true) },
        linked_folders: linked,
        files,
        next_page_token: found.nextPageToken || null,
        note: 'Read only. One folder. Pass a folder\'s id as folder_id to open it, and next_page_token as page_token for the next page. Nothing in Drive was changed.',
      })
    }

    // -----------------------------------------------------------------------
    // DOWNLOAD — a short-lived link, for the Bot door. Not the Google token.
    // -----------------------------------------------------------------------
    // The bytes of a video are too big to come back through this function
    // (a clip in a client's folder can be hundreds of megabytes). drive-video
    // already streams a file to whoever holds a grant, and it checks the file
    // is in that client's folders again before the first byte. The grant is
    // an id we made up. It is not a Google login, and this answer never
    // includes one.
    if (action === 'download') {
      const fileId = String(body.file_id || '').trim()
      if (!DRIVE_ID.test(fileId)) return json({ error: 'file_id is required.' }, 400)
      const meta = await driveJson(
        `files/${encodeURIComponent(fileId)}`,
        { fields: 'id,name,mimeType,size,createdTime,modifiedTime,parents,trashed', supportsAllDrives: 'true' },
        token
      )
      if (!meta?.id || meta.trashed) return json({ error: 'That file was not found in Drive.' }, 400)
      // The tree check comes first, so a file in some other client's folder
      // gets the same refusal whether it is a video or a Google Doc. The name
      // is only repeated once the file is known to be theirs.
      if (!(await insideTree(meta.parents || [], folderIds, parentsOf))) {
        return json({ error: `That file is not in a Drive folder linked to ${client.name}.` }, 400)
      }
      if (!isDownloadable(meta.mimeType)) {
        return json(
          { error: `"${meta.name || fileId}" is a folder or a Google Doc, not a file that can be downloaded. Open a folder with browse, or pick the video or image itself.` },
          400
        )
      }

      const expiresAt = new Date(Date.now() + DOWNLOAD_MS).toISOString()
      const granted = await fetch(`${supabaseUrl}/rest/v1/drive_video_grants`, {
        method: 'POST',
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
          'Content-Type': 'application/json',
          Prefer: 'return=representation',
        },
        body: JSON.stringify({ client_id: clientId, drive_file_id: fileId, expires_at: expiresAt }),
      })
      const rows = await granted.json().catch(() => null)
      const grant = Array.isArray(rows) ? rows[0] : null
      if (!granted.ok || !/^[0-9a-f-]{36}$/i.test(String(grant?.token || ''))) {
        return json({ error: 'Could not create a download link for that file.' }, 500)
      }
      return json({
        file: shapeEntry(meta),
        download_url: `${supabaseUrl}/functions/v1/drive-video?t=${grant.token}`,
        expires_at: grant.expires_at || expiresAt,
        note: 'Open this address to download the file. It works for about two hours and then stops. It is not a Google login. Do not share it.',
      })
    }

    return json({ error: `Unknown action "${action}".` }, 400)
  } catch (err) {
    return json({ error: publicError(err) }, 500)
  }
})
