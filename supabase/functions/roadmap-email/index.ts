// roadmap-email: emails a client their 90-day roadmap, as a PDF.
//
// "Make it so it automatically emails it to the client after it's made."
// (2026-12-04)
//
// TWO WAYS IN.
//
//   { token }      The client's onboarding form has just been sent in. The
//                  database calls this by itself (supabase/roadmap-email.sql,
//                  a trigger on onboarding_links) with the form's own token,
//                  which is the credential: it must be a live link whose form
//                  has been submitted. Sent ONCE per client. A form sent in
//                  again does not email them again.
//
//   { client_id }  Somebody on the team pressed "Email to client" on the
//                  roadmap card. Needs their CRM sign-in (the Authorization
//                  header supabase-js sends). Sends every time it is asked.
//
// Either way THE ROADMAP IS BUILT HERE, from the answers in the database,
// and the PDF is drawn here. Nothing a browser sends is ever attached: the
// caller says which client and nothing more, so nobody holding a form link
// can have the agency email a document of their own making.
//
// It goes to the email on their form, from the same sender as the weekly
// reports. Every attempt is written to roadmap_emails with how it ended
// (sent, skipped and why, failed and why), which is what the card reads and
// what posts the line to the team's channel.
//
//   { action: 'probe' }  Draws a made-up business's PDF and says how big it
//                  came out. Sends nothing and reads nothing. Needs the
//                  project's anon or service key. It is how a deploy is
//                  checked: the drawing is the part that can break.
//
// THE SHARED CODE. The roadmap, the drawing and the email wording are the
// app's own files, bundled into model.js beside this (`npm run
// roadmap-model`) and loaded from this repo at a pinned commit, with the
// fonts and the mark from the same commit. After changing any of them:
// rebuild, push, put the new commit id in COMMIT below, deploy.
//
// Deploy with JWT verification OFF: the database calls it with no key, and
// each way in checks its own credential.
//
// Secrets (the same ones the weekly reports use):
//   RESEND_API_KEY, REPORT_FROM       needed to send
//   REPORT_REPLY_TO, REPORT_BCC       optional

import { createClient } from 'npm:@supabase/supabase-js@2'
import { createElement } from 'npm:react@19.2.7'
import { Circle, Document, Font, Image, Page, Path, Svg, Text, View, renderToBuffer } from 'npm:@react-pdf/renderer@4.9.2'
import { buildRoadmap, createRoadmapPdf, emailAddress, roadmapEmail, roadmapFileName } from 'https://cdn.jsdelivr.net/gh/mikecesaroni/Marketing-Agency-Dashboard@COMMIT/supabase/functions/roadmap-email/model.js'

const ASSETS = 'https://cdn.jsdelivr.net/gh/mikecesaroni/Marketing-Agency-Dashboard@COMMIT/public'
const FONTS = { anton: `${ASSETS}/fonts/anton-400.woff`, regular: `${ASSETS}/fonts/dm-sans-400.woff`, medium: `${ASSETS}/fonts/dm-sans-500.woff`, bold: `${ASSETS}/fonts/dm-sans-700.woff` }
const LOGO = `${ASSETS}/brand/wc-mark.jpg`

const { roadmapDocument } = createRoadmapPdf(createElement, { Circle, Document, Font, Image, Page, Path, Svg, Text, View })

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
// A send that has sat at "sending" this long died part way and may be tried again.
const STUCK_AFTER_MS = 5 * 60 * 1000

/** Today on the agency's clock (Eastern), as YYYY-MM-DD. */
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())

/** The roadmap as a PDF: its size, and its bytes in base64 for the attachment. */
async function drawPdf(roadmap: unknown, prepared: string) {
  const buf = await renderToBuffer(roadmapDocument({ roadmap, fonts: FONTS, logo: LOGO, prepared }))
  return { bytes: buf.length, base64: buf.toString('base64') }
}

// A made-up business, for the probe only.
const SAMPLE = {
  client: { name: 'Sample Heating & Air', tier: 2 },
  intake: {
    owner_name: 'Sam',
    service_area: 'Springfield',
    service_radius_miles: 25,
    most_profitable_service: 'System replacements',
    reviews_count: '18',
    reviews_star_rating: '4.4',
    checkup: { gbp: 'yes_locked', review_ask: 'verbal', lsa: 'unsure', seo: 'never', site: 'dated', site_has: ['photos'], meta_ads: 'boost', content: 'some', phone_line: 'personal', missed_call: 'voicemail', reply_speed: 'day', inbox: 'many', follow_up: 'none', crm: 'paper', past_list: 'mid', past_touch: 'never', leads_now: 'l0', top_goal: 'leads', job_value: 'v3', close_rate: 'mid', print: ['cards'] },
  },
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'POST only.' }, 405)

  // deno-lint-ignore no-explicit-any
  let body: any = {}
  try {
    body = (await req.json()) || {}
  } catch {
    // An empty body is handled below as "say which client".
  }
  const bearer = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '').trim()
  const supabaseUrl = Deno.env.get('SUPABASE_URL') || ''
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || ''

  try {
    if (body.action === 'probe') {
      const keys = [Deno.env.get('SUPABASE_ANON_KEY'), serviceKey].filter(Boolean)
      if (!bearer || !keys.includes(bearer)) return json({ error: 'The probe needs the project key.' }, 401)
      const started = Date.now()
      const roadmap = buildRoadmap({ ...SAMPLE, start: today() })
      const { bytes, base64 } = await drawPdf(roadmap, today())
      const mail = roadmapEmail({ roadmap, owner: SAMPLE.intake.owner_name })
      return json({ ok: true, ready: roadmap.ready, score: roadmap.score, steps: roadmap.phases.map((p: { steps: unknown[] }) => p.steps.length), bytes, starts: atob(base64.slice(0, 8)).slice(0, 5), subject: mail.subject, file: roadmapFileName(roadmap.name), ms: Date.now() - started, can_email: Boolean(Deno.env.get('RESEND_API_KEY') && Deno.env.get('REPORT_FROM')) })
    }

    const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })

    // Who is asking, and for which client.
    let clientId = ''
    let auto = false
    let by = ''
    if (typeof body.token === 'string' && body.token.length >= 20) {
      const { data: link } = await admin.from('onboarding_links').select('client_id, revoked, intake_submitted_at').eq('token', body.token).maybeSingle()
      if (!link || link.revoked || !link.intake_submitted_at) return json({ sent: false, reason: 'That is not a form that has been sent in.' })
      clientId = link.client_id
      auto = true
    } else if (typeof body.client_id === 'string' && UUID.test(body.client_id)) {
      const { data: who } = bearer ? await admin.auth.getUser(bearer) : { data: null }
      if (!who?.user) return json({ error: 'Sign in to the CRM to send a roadmap.' }, 401)
      clientId = body.client_id
      by = who.user.email || ''
    } else {
      return json({ error: 'Say which client.' }, 400)
    }

    const [{ data: client }, { data: intake }] = await Promise.all([
      admin.from('clients').select('id, name, tier, foundation, monthly_fee, archived').eq('id', clientId).maybeSingle(),
      admin.from('onboarding_intake').select('*').eq('client_id', clientId).maybeSingle(),
    ])
    if (!client) return json({ sent: false, reason: 'That client was not found.' }, 404)

    // Write down that it is being tried. The form's own send happens once.
    const stamp = () => new Date().toISOString()
    let rowId = ''
    if (auto) {
      const { data: was } = await admin.from('roadmap_emails').select('id, status, updated_at').eq('client_id', clientId).eq('auto', true).maybeSingle()
      if (was?.status === 'sent') return json({ sent: false, reason: 'Already emailed when their form came in.' })
      if (was?.status === 'sending' && Date.now() - Date.parse(was.updated_at) < STUCK_AFTER_MS) return json({ sent: false, reason: 'Already being sent.' })
      if (was) {
        await admin.from('roadmap_emails').update({ status: 'sending', detail: null, updated_at: stamp() }).eq('id', was.id)
        rowId = was.id
      } else {
        const { data: made, error } = await admin.from('roadmap_emails').insert({ client_id: clientId, auto: true, status: 'sending' }).select('id').single()
        // Two calls at once: the other one has it.
        if (error || !made) return json({ sent: false, reason: 'Already being sent.' })
        rowId = made.id
      }
    } else {
      const { data: made, error } = await admin.from('roadmap_emails').insert({ client_id: clientId, auto: false, status: 'sending', sent_by: by || null }).select('id').single()
      if (error || !made) return json({ sent: false, status: 'failed', reason: error?.message || 'Could not write the send down.' }, 500)
      rowId = made.id
    }
    const end = async (status: string, detail: string | null, more: Record<string, unknown> = {}) => {
      await admin.from('roadmap_emails').update({ status, detail, updated_at: stamp(), ...more }).eq('id', rowId)
    }
    const stop = async (status: string, reason: string) => {
      await end(status, reason)
      return json({ sent: false, status, reason })
    }

    const roadmap = buildRoadmap({ client, intake, start: today() })
    const to = emailAddress(intake?.contact_email)
    if (client.archived) return await stop('skipped', 'The client is archived.')
    if (!roadmap.ready) return await stop('skipped', `Not enough checkup answers yet: ${roadmap.progress.required} of the ${roadmap.progress.requiredTotal} key answers are in.`)
    if (!to) return await stop('skipped', 'There is no email address on their form.')
    const apiKey = Deno.env.get('RESEND_API_KEY')
    const from = Deno.env.get('REPORT_FROM')
    if (!apiKey || !from) return await stop('failed', 'Email is not set up: add RESEND_API_KEY and REPORT_FROM in Supabase.')

    try {
      const { bytes, base64 } = await drawPdf(roadmap, today())
      const mail = roadmapEmail({ roadmap, owner: intake?.owner_name })
      const send = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from,
          to: [to],
          subject: mail.subject,
          html: mail.html,
          text: mail.text,
          attachments: [{ filename: roadmapFileName(roadmap.name), content: base64 }],
          ...(Deno.env.get('REPORT_REPLY_TO') ? { reply_to: Deno.env.get('REPORT_REPLY_TO') } : {}),
          ...(Deno.env.get('REPORT_BCC') ? { bcc: [Deno.env.get('REPORT_BCC')] } : {}),
        }),
      })
      const payload = await send.json().catch(() => ({}))
      if (!send.ok) throw new Error(payload?.message || `Resend returned ${send.status}`)
      await end('sent', payload?.id || null, { to_email: to, score: roadmap.score })
      return json({ sent: true, status: 'sent', to, score: roadmap.score, bytes })
    } catch (err) {
      const message = (err instanceof Error ? err.message : String(err)).slice(0, 500)
      await end('failed', message, { to_email: to })
      return json({ sent: false, status: 'failed', reason: message })
    }
  } catch (err) {
    return json({ error: err instanceof Error ? err.message : String(err) }, 500)
  }
})
