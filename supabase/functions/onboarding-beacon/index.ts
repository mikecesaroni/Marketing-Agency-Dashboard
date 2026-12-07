// Autosave when the tab closes.
//
// navigator.sendBeacon cannot set the apikey header PostgREST wants, so the
// page also saves with fetch keepalive. This function is the beacon path:
// the body is plain text (so the browser does not preflight), the token is
// inside it, and the save is never a submit.
//
// Deploy with JWT verification OFF.
// Body: { "p_token", "p_data", "p_ghl" }

import { createClient } from 'npm:@supabase/supabase-js@2'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return new Response('POST only', { status: 405, headers: CORS })

  let body: { p_token?: string; p_data?: unknown; p_ghl?: unknown }
  try {
    body = JSON.parse(await req.text())
  } catch {
    return new Response('no', { status: 400, headers: CORS })
  }
  if (!body.p_token || !body.p_data) return new Response('no', { status: 400, headers: CORS })

  const supabase = createClient(Deno.env.get('SUPABASE_URL') || '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '')
  const intake = await supabase.rpc('onboarding_link_save_intake', { p_token: body.p_token, p_data: body.p_data, p_submit: false })
  if (intake.error) return new Response('no', { status: 400, headers: CORS })
  if (body.p_ghl && typeof body.p_ghl === 'object') {
    await supabase.rpc('onboarding_link_save_ghl', { p_token: body.p_token, p_data: body.p_ghl, p_submit: false })
  }
  return new Response('ok', { headers: CORS })
})
