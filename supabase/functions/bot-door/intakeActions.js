// The Bot door: the call sheet, the launch gate, and drafts for a person.
//
// intake keeps the onboarding-form answer it already returned and adds the
// call sheet, contacts and offers beside it. launch_gate reads the CRM's
// own missing list. propose_intake writes intake_proposals and the activity
// log, never the call sheet.
//
// The full EIN is never returned. A 2FA contact's phone is not returned:
// no you_may switch grants it. A password, PIN or code is left out, and a
// draft that contains one is refused without being repeated.

import { accessOverdue } from '../../../src/lib/accessTracker.js'
import { callSheetForBot, contactsFromRows, containsSecret, einLast4, judgeIntakeAnswer, sheetFromRow, text } from '../../../src/lib/callSheet.js'
import { handsLimits, handsPowers, spendsAChange } from './handsActions.js'
import { stageForClient } from './onboardingBoardActions.js'
import { isDryRun } from '../_shared/dryRun.js'
import { answersOf } from './leadFormActions.js'

const clip = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n)
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const MAX_ANSWERS = 20
const NOT_TICKED = 'This key may not file intake drafts. An admin ticks "File intake drafts" for it on the Team page, under its limits.'
const HELD_BACK = 'What they answered on the onboarding form. Their revenue figures and the team’s call notes are held back, and the GoHighLevel account step (legal name, EIN, privacy page) is not in here. Read that with ghl_setup. The call sheet, contacts and offers are included. Question 20 is the last 4 digits of the EIN. A 2FA contact is a name and a role. uploads counts files by kind when any were sent. access_call is how they asked to book, when they did.'

async function withStage(supabase, clientId, now, body) {
  const stage = await stageForClient(supabase, clientId, now)
  return stage ? { ...body, onboarding_stage: stage } : body
}

async function changesUsed(supabase, bot, now) {
  const dayAgo = new Date(now.getTime() - 86400000).toISOString()
  const { data, error } = await supabase.from('bot_actions').select('kind, status').eq('bot', bot).gte('created_at', dayAgo)
  if (error) throw new Error(error.message)
  return (data || []).filter(spendsAChange).length
}

function scrubSignup(answers) {
  const out = {}
  for (const [key, value] of Object.entries(answers || {})) {
    if (containsSecret(value)) continue
    if (key === 'ein') {
      const last = einLast4(value)
      if (last) out.ein = last
      continue
    }
    out[key] = typeof value === 'string' ? value.replace(/\b\d{2}-\d{7}\b/g, (match) => einLast4(match)) : value
  }
  return out
}

function loggedValue(value) {
  const raw = JSON.stringify(value ?? null).replace(/\b\d{2}-\d{7}\b/g, (match) => einLast4(match))
  return JSON.parse(raw)
}

async function loadCallSheet(supabase, clientId) {
  const [sheetRes, contactRes, offerRes, ghlRes, pageRes] = await Promise.all([
    supabase.from('client_call_sheet').select('*').eq('client_id', clientId).maybeSingle(),
    supabase.from('client_contacts').select('role, name, title, cell, email, best_method, best_time, turnaround_hours').eq('client_id', clientId),
    supabase.from('client_offers').select('name, kind, terms, ok_to_advertise, starts_on, ends_on, price, includes').eq('client_id', clientId),
    supabase.from('ghl_setup').select('*').eq('client_id', clientId).maybeSingle(),
    supabase.from('landing_pages').select('url').eq('client_id', clientId),
  ])
  for (const res of [sheetRes, contactRes, offerRes, ghlRes, pageRes]) {
    if (res.error) throw new Error(res.error.message)
  }
  return callSheetForBot({
    sheet: sheetFromRow(sheetRes.data),
    contacts: contactsFromRows(contactRes.data),
    offers: offerRes.data || [],
    ghl: ghlRes.data || {},
    landingPages: pageRes.data || [],
    intake: {},
  })
}

/**
 * intake, launch_gate, and propose_intake.
 * key is the bot_keys row. Nothing here writes client_call_sheet.
 */
export async function intakeActions({ supabase, action, body, bot, key, client, now = new Date() }) {
  const who = { id: client.id, name: client.name, paused: Boolean(client.paused_at) }

  if (action === 'launch_gate') {
    const [readyRes, missingRes, accessRes] = await Promise.all([
      supabase.from('clients').select('ready_for_ads').eq('id', client.id).maybeSingle(),
      supabase.rpc('client_launch_gate_missing', { p_client_id: client.id }),
      supabase.from('client_access').select('platform, status, owner_name, requested_at, invite_sent_at, updated_at').eq('client_id', client.id),
    ])
    if (readyRes.error) throw new Error(readyRes.error.message)
    if (missingRes.error) throw new Error(missingRes.error.message)
    if (accessRes.error) throw new Error(accessRes.error.message)
    const missing = Array.isArray(missingRes.data) ? missingRes.data.map((item) => String(item)) : []
    const access = (accessRes.data || []).map((row) => ({
      platform: row.platform,
      status: row.status,
      overdue: accessOverdue(row, now.getTime()),
      owner: text(row.owner_name) && !containsSecret(row.owner_name) ? text(row.owner_name) : null,
    }))
    return {
      status: 200,
      body: {
        client: who,
        ready_for_ads: readyRes.data?.ready_for_ads === true,
        missing,
        access,
        note: 'ready_for_ads is the switch on the client. missing is the launch gate from the CRM. access is the tracker: platform, status, whether it is overdue, and who owns it. Account ids and notes are not included.',
      },
    }
  }

  if (action === 'propose_intake') {
    const powers = handsPowers(key)
    if (!powers.propose_intake) return { status: 403, body: { error: NOT_TICKED, you_may: { propose_intake: false } } }
    const answers = Array.isArray(body.answers) ? body.answers : null
    if (!answers || answers.length === 0) return { status: 400, body: { error: 'answers is needed: a list of { question_number or field, value }.' } }
    if (answers.length > MAX_ANSWERS) return { status: 400, body: { error: `${MAX_ANSWERS} answers at a time.` } }
    const limits = handsLimits(key)
    const used = await changesUsed(supabase, bot, now)
    const limitSentence = `You have made ${plural(limits.max_per_day, 'change')} in the last day, which is your limit.`
    if (used >= limits.max_per_day) return { status: 400, body: { error: limitSentence, you_may: { propose_intake: true }, changes_left_today: 0 } }
    if (isDryRun(body.dry_run)) {
      return { status: 200, body: { dry_run: true, answers: answers.length, note: 'Checked and nothing was written.' } }
    }

    const saved = []
    const refused = []
    let room = limits.max_per_day - used
    for (const item of answers) {
      const target = { question_number: item?.question_number ?? null, field: item?.field ?? null }
      if (room <= 0) {
        refused.push({ ...target, reason: limitSentence })
        continue
      }
      const judged = judgeIntakeAnswer(item)
      if (judged.refused) {
        refused.push({ ...target, reason: judged.refused })
        continue
      }
      const id = crypto.randomUUID()
      const row = {
        id,
        client_id: client.id,
        bot,
        status: 'waiting',
        question_number: judged.question_number,
        field: judged.field,
        value: judged.value,
        source: judged.source || null,
        note: judged.note || null,
      }
      const inserted = await supabase.from('intake_proposals').insert(row)
      if (inserted.error) throw new Error(inserted.error.message)
      const where = judged.question_number ? `question ${judged.question_number}` : judged.field || 'a blank'
      const logged = await supabase.from('bot_actions').insert({
        client_id: client.id,
        bot,
        platform: 'crm',
        kind: 'propose_intake',
        level: 'intake',
        object_id: id,
        object_name: clip(where, 80),
        before: {},
        after: { question_number: judged.question_number, field: judged.field, value: loggedValue(judged.value) },
        summary: `Filed an intake draft for ${client.name}: ${where}`,
        why: clip(judged.source || judged.note || '', 500),
        status: 'done',
      })
      if (logged.error) throw new Error(logged.error.message)
      saved.push({ id, question_number: judged.question_number, field: judged.field })
      room -= 1
    }
    return {
      status: 200,
      body: {
        client: who,
        saved,
        refused,
        you_may: { propose_intake: true },
        changes_left_today: room,
        note: saved.length ? 'Saved for a person to accept or reject. The call sheet was not changed.' : 'Nothing was saved. The call sheet was not changed.',
      },
    }
  }

  const [signup, callSheet] = await Promise.all([
    supabase.from('onboarding_intake').select('*').eq('client_id', client.id).maybeSingle(),
    loadCallSheet(supabase, client.id),
  ])
  if (signup.error) throw new Error(signup.error.message)
  const sheet = { call_sheet: { gate: callSheet.gate, answers: callSheet.answers }, contacts: callSheet.contacts, offers: callSheet.offers }
  if (!signup.data) {
    return {
      status: 200,
      body: await withStage(supabase, client.id, now, {
        client: who,
        filled_in: false,
        answers: null,
        checkup: null,
        ...sheet,
        note: `${client.name} has no intake form on file. The answers live on the client page once the form is sent in. The call sheet, contacts and offers are included.`,
      }),
    }
  }
  const checkup = signup.data.checkup && typeof signup.data.checkup === 'object' ? signup.data.checkup : {}
  const answers = scrubSignup(answersOf(signup.data))
  delete answers.checkup
  const [uploadsRes, linkRes] = await Promise.all([
    supabase.from('intake_uploads').select('kind').eq('client_id', client.id),
    // A client can have more than one link (a revoked one and a live one).
    // maybeSingle throws on that. Prefer the active link, then the newest.
    supabase.from('onboarding_links')
      .select('access_call_at, access_call_source, access_call_booking_id, revoked, created_at')
      .eq('client_id', client.id)
      .order('revoked', { ascending: true })
      .order('created_at', { ascending: false })
      .limit(1),
  ])
  if (uploadsRes.error) throw new Error(uploadsRes.error.message)
  if (linkRes.error) throw new Error(linkRes.error.message)
  const uploads = {}
  for (const row of uploadsRes.data || []) uploads[row.kind] = (uploads[row.kind] || 0) + 1
  const link = linkRes.data?.[0] || null
  const accessCall = link && (link.access_call_at || link.access_call_source || link.access_call_booking_id)
    ? { at: link.access_call_at || null, source: link.access_call_source || null, booking_id: link.access_call_booking_id || null }
    : null
  return {
    status: 200,
    body: await withStage(supabase, client.id, now, {
      client: who,
      filled_in: true,
      answers,
      checkup,
      ...sheet,
      ...(Object.keys(uploads).length ? { uploads } : {}),
      ...(accessCall ? { access_call: accessCall } : {}),
      note: HELD_BACK,
    }),
  }
}
