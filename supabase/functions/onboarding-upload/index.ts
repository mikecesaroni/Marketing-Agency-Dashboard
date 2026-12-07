// Signed upload for one file on a client's onboarding form.
//
// Deploy with JWT verification OFF. The token in the body is the credential.
// The service role checks that token, then signs a single path that starts
// with that client's id. The bucket is private: there is no anon policy and
// no public URL. The browser puts the bytes to the signed address and then
// asks this function to record the file name.
//
// Body: { token, action: 'prepare' | 'record', kind, file_name, byte_size, content_type, path }
// prepare -> { path, token }   the storage upload token for that path
// record  -> { id, file_name, kind, byte_size }

import { createClient } from 'npm:@supabase/supabase-js@2'
import { judgeUpload } from '../../../src/lib/intakeUpload.js'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...CORS } })

function safeName(name: unknown) {
  const base = String(name || 'file').split(/[/\\]/).pop() || 'file'
  return base.replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 80) || 'file'
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return json({ error: 'POST only.' }, 405)

  let body: Record<string, unknown>
  try {
    body = await req.json()
  } catch {
    return json({ error: 'That was not a form upload.' }, 400)
  }

  const token = String(body.token || '')
  const kind = String(body.kind || '')
  const fileName = String(body.file_name || '')
  const byteSize = Number(body.byte_size)
  const judged = judgeUpload({ kind, fileName, byteSize })
  if (!judged.ok) return json({ error: judged.error }, 400)

  const supabase = createClient(Deno.env.get('SUPABASE_URL') || '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '')
  const link = await supabase.from('onboarding_links').select('client_id, revoked').eq('token', token).maybeSingle()
  if (link.error || !link.data || link.data.revoked) return json({ error: 'This link is not valid.' }, 400)
  const clientId = link.data.client_id as string

  if (body.action === 'record') {
    const path = String(body.path || '')
    if (!path.startsWith(`${clientId}/${kind}/`)) return json({ error: 'That file is not on this link.' }, 400)
    const saved = await supabase.from('intake_uploads').insert({
      client_id: clientId,
      kind,
      storage_path: path,
      file_name: safeName(fileName),
      content_type: String(body.content_type || '').slice(0, 120),
      byte_size: byteSize,
    }).select('id, kind, file_name, byte_size').single()
    if (saved.error) return json({ error: 'We could not keep that file name.' }, 500)
    return json(saved.data)
  }

  const path = `${clientId}/${kind}/${crypto.randomUUID()}-${safeName(fileName)}`
  const signed = await supabase.storage.from('intake-files').createSignedUploadUrl(path)
  if (signed.error || !signed.data) return json({ error: 'We could not take that file yet. You can send it later.' }, 500)
  return json({ path, token: signed.data.token })
})
