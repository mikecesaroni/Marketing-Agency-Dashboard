// The Bot door: a client's 90-day roadmap, and handing its steps out.
//
// "Make sure when the Grok bot is linked we get the 90 day report sent to
// it and Grok will start delegating." (2026-12-04)
//
// Three things a Bot can ask the door for, on top of the ad work:
//
//   roadmap   a client's 90-day roadmap as the CRM builds it: where they
//             stand, the three phases, and every step with what we do, what
//             the client does, and how anybody can tell it is done. Each
//             step says who has it already, if anybody.
//   team      the people a step can be given to, with what each one does.
//   delegate  hand steps out: for each, who and by when. The CRM makes the
//             task, on the Tasks tab, for that person.
//
// WHAT A BOT DECIDES, AND WHAT IT DOES NOT. It picks who gets a step and the
// day it is due, and may add one line. Everything else is the CRM's: the
// task's title and its text are written from the roadmap, the step has to
// be one this client's roadmap really has, inside their plan, and not handed
// out already; the person has to be on the team. So a Bot that has been
// fooled by something it read can hand a real step to the wrong teammate,
// and that is the worst of it: it cannot invent work, write to a client, or
// touch an ad account. A step is handed out once (the database holds that,
// supabase/bot-roadmap.sql), so running the job twice makes nothing twice.
//
// Plain JavaScript with the database handed in, bundled into model.js
// beside this (`npm run bot-model`) for the door to load at a pinned commit,
// and run in Node by scripts/check-bot-door.mjs on a stand-in database.

import { buildRoadmap } from '../../../src/lib/roadmap.js'
import { isDryRun } from '../_shared/dryRun.js'

/** How many steps one call can hand out. A roadmap holds eighteen. */
export const MAX_ASSIGNMENTS = 30

const clip = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n)
const DAY = /^\d{4}-\d{2}-\d{2}$/
/** A moment as a day on the agency's clock (Eastern), YYYY-MM-DD. */
const easternDay = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(d)
const addDays = (iso, days) => {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10)
}
const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase()
const list = (items) => (items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`)

/**
 * Day one of a client's 90 days: the day their form first came in; for a
 * client the team answered for, the day their roadmap was first emailed;
 * else today. So the dates a Bot is given do not move from one run to the
 * next.
 */
export function dayOne({ submittedAt, emailedAt, now }) {
  const first = [submittedAt, emailedAt].find((t) => t && !Number.isNaN(Date.parse(t)))
  return easternDay(first ? new Date(first) : now)
}

/** Who has each step already: Map(step id -> { to, due, status }). */
const handedOut = (tasks) => new Map((tasks || []).filter((t) => t.roadmap_step).map((t) => [t.roadmap_step, { to: t.assignees || [], due: t.due_date || null, status: t.status || 'todo' }]))

/** The steps of a roadmap that can be handed out: on the three phases, and inside their plan. */
const openSteps = (roadmap) => roadmap.phases.flatMap((p) => p.steps.filter((s) => !s.addon).map((s) => ({ ...s, phase: p })))

/** A roadmap as a Bot is handed it. */
export function roadmapForBot(roadmap, handed) {
  if (!roadmap.ready) {
    return { ready: false, why: `Not enough checkup answers yet: ${roadmap.progress.required} of the ${roadmap.progress.requiredTotal} key answers are in. There is nothing to hand out.` }
  }
  const step = (s) => ({ step: s.id, title: s.title, part_of_their_marketing: s.areaName, kind_of_work: s.service, we_do: s.us, they_do: s.you || null, done_when: s.done, outside_their_plan: Boolean(s.addon), handed_to: handed.get(s.id) || null })
  return {
    ready: true,
    score: roadmap.score,
    in_a_line: roadmap.headline,
    day_one: roadmap.start,
    day_ninety: roadmap.end,
    they_want_most: roadmap.goal || null,
    a_win_in_their_words: roadmap.win || null,
    costing_them_most: roadmap.leaks.map((x) => ({ part: x.name, score: x.score, found: x.finding })),
    where_they_stand: roadmap.areas.map((x) => ({ part: x.name, score: x.score, level: x.levelLabel, found: x.finding || null })),
    phases: roadmap.phases.map((p) => ({ phase: p.key, name: p.name, from: p.starts, to: p.ends, goal: p.goal, steps: p.steps.map(step) })),
    after_day_ninety: roadmap.later.map((s) => s.title),
    outside_their_plan: roadmap.extras.map((s) => s.title),
    we_need_from_them: roadmap.needs,
    to_hand_out: openSteps(roadmap).filter((s) => !handed.has(s.id)).length,
  }
}

/**
 * The stored onboarding roadmap, if this client has one. Null when they do
 * not, or when the table is not there yet, so the 90-day answer still works.
 * milestone_label is the client-facing line for when that step is done.
 * These steps are already owned. They are not handed out with delegate.
 */
export async function onboardingForBot(supabase, clientId) {
  try {
    const res = await supabase.from('client_onboarding_steps').select('step_key, title, owners, status, milestone_label, sort_order').eq('client_id', clientId).order('sort_order')
    if (!res || res.error || !Array.isArray(res.data) || res.data.length === 0) return null
    const steps = [...res.data]
      .sort((a, b) => (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0))
      .map((s) => ({
        step: s.step_key,
        title: s.title,
        owner: Array.isArray(s.owners) ? s.owners : [],
        status: s.status || 'todo',
        milestone_label: s.milestone_label || null,
      }))
    return { steps }
  } catch {
    return null
  }
}

/** Everything about one client the three actions read. */
async function read(supabase, clientId, now) {
  const [client, intake, links, mails, tasks, members, onboarding] = await Promise.all([
    supabase.from('clients').select('id, name, tier, foundation, monthly_fee, archived').eq('id', clientId).maybeSingle(),
    supabase.from('onboarding_intake').select('*').eq('client_id', clientId).maybeSingle(),
    supabase.from('onboarding_links').select('intake_submitted_at').eq('client_id', clientId).order('intake_submitted_at', { ascending: true }),
    supabase.from('roadmap_emails').select('created_at, status').eq('client_id', clientId).order('created_at', { ascending: true }),
    supabase.from('tasks').select('id, roadmap_step, assignees, due_date, status').eq('client_id', clientId),
    supabase.from('team_members').select('name, title').eq('active', true).order('sort_order').order('name'),
    onboardingForBot(supabase, clientId),
  ])
  for (const r of [client, intake, links, mails, tasks, members]) if (r.error) throw new Error(r.error.message)
  const submittedAt = (links.data || []).map((l) => l.intake_submitted_at).find(Boolean)
  const emailedAt = (mails.data || []).find((m) => m.status === 'sent')?.created_at
  const roadmap = buildRoadmap({ client: client.data, intake: intake.data, start: dayOne({ submittedAt, emailedAt, now }) })
  return { client: client.data, roadmap, handed: handedOut(tasks.data), team: (members.data || []).map((m) => ({ name: m.name, does: m.title || null })), onboarding }
}

const HOW_TO_HAND_OUT = 'Give each step to the person whose line of work fits it. A step is due inside its phase; spread the days so nobody has everything due at once. Skip a step that is outside their plan or already handed to somebody. If nobody fits a step, leave it and say so in your report.'

/**
 * The roadmap line for every client in the clients list:
 * Map(client id -> { ready, score, steps, handed_out, to_hand_out }).
 */
export async function roadmapFlags({ supabase, clients, now = new Date() }) {
  const ids = (clients || []).map((c) => c.id)
  const out = new Map()
  if (!ids.length) return out
  const [intakes, tasks] = await Promise.all([supabase.from('onboarding_intake').select('*').in('client_id', ids), supabase.from('tasks').select('client_id, roadmap_step').in('client_id', ids)])
  if (intakes.error) throw new Error(intakes.error.message)
  if (tasks.error) throw new Error(tasks.error.message)
  const intakeOf = new Map((intakes.data || []).map((i) => [i.client_id, i]))
  const today = easternDay(now)
  for (const c of clients) {
    const roadmap = buildRoadmap({ client: c, intake: intakeOf.get(c.id) || null, start: today })
    if (!roadmap.ready) {
      out.set(c.id, { ready: false })
      continue
    }
    const open = openSteps(roadmap)
    const done = new Set((tasks.data || []).filter((t) => t.client_id === c.id && t.roadmap_step).map((t) => t.roadmap_step))
    const handed = open.filter((s) => done.has(s.id)).length
    out.set(c.id, { ready: true, score: roadmap.score, steps: open.length, handed_out: handed, to_hand_out: open.length - handed })
  }
  return out
}

/**
 * The three actions. Returns { status, body } for the door to send.
 *
 *   supabase  the service client
 *   action    'roadmap' | 'team' | 'delegate'
 *   body      what the Bot sent
 *   bot       the Bot's name, off its key
 *   clientId  the client it is about (checked by the door); '' for team
 *   post      (text) => tells the team's channel; best effort
 *   now       the clock
 */
export async function roadmapActions({ supabase, action, body = {}, bot = 'A Bot', clientId = '', post = async () => {}, now = new Date() }) {
  if (action === 'team') {
    const { data, error } = await supabase.from('team_members').select('name, title').eq('active', true).order('sort_order').order('name')
    if (error) throw new Error(error.message)
    return { status: 200, body: { team: (data || []).map((m) => ({ name: m.name, does: m.title || null })), how: HOW_TO_HAND_OUT } }
  }

  const { client, roadmap, handed, team, onboarding } = await read(supabase, clientId, now)
  if (!client || client.archived) return { status: 400, body: { error: 'client_id is needed: the id of an active client, from the clients action.' } }
  const who = { id: client.id, name: client.name }

  if (action === 'roadmap') return { status: 200, body: { client: who, roadmap: roadmapForBot(roadmap, handed), onboarding: onboarding || null, team, how: HOW_TO_HAND_OUT } }

  if (action !== 'delegate') return { status: 400, body: { error: 'Unknown action.' } }
  if (!roadmap.ready) return { status: 200, body: { client: who, saved: 0, refused: [], note: roadmapForBot(roadmap, handed).why } }
  const asked = Array.isArray(body.assignments) ? body.assignments.slice(0, MAX_ASSIGNMENTS) : []
  if (!asked.length) return { status: 400, body: { error: 'assignments is needed: a list of { step, to, due, note }. step is a step id from the roadmap action; to is a name from its team list.' } }
  if (isDryRun(body.dry_run)) {
    return { status: 200, body: { dry_run: true, client: who, assignments: asked.length, note: 'Checked and nothing was written.' } }
  }

  const steps = new Map(roadmap.phases.flatMap((p) => p.steps.map((s) => [s.id, { ...s, phase: p }])))
  const taken = new Map(handed)
  const saved = []
  const refused = []
  for (const raw of asked) {
    const a = raw && typeof raw === 'object' ? raw : {}
    const id = clip(a.step, 60)
    const refuse = (reason) => refused.push({ step: id || '(none)', reason })
    const step = steps.get(id)
    if (!step) {
      refuse('That is not a step on this client’s roadmap. Use a step id from the roadmap action.')
      continue
    }
    if (step.addon) {
      refuse('That step is outside their plan, so there is nothing to hand out yet.')
      continue
    }
    if (taken.has(id)) {
      refuse(`Already handed to ${list(taken.get(id).to) || 'somebody'}.`)
      continue
    }
    // Only people on the team, by the name the team list gave.
    const names = (Array.isArray(a.to) ? a.to : [a.to]).map((n) => clip(n, 80)).filter(Boolean)
    const people = [...new Set(names.map((n) => team.find((m) => same(m.name, n))?.name).filter(Boolean))].slice(0, 3)
    if (!people.length || people.length !== new Set(names.map((n) => n.toLowerCase())).size) {
      refuse(`to has to be a name from the team list: ${list(team.map((m) => m.name)) || 'nobody is on the team yet'}.`)
      continue
    }
    // Due inside the 90 days and not before the phase starts; else the phase's last day.
    const due = DAY.test(String(a.due || '')) && a.due >= step.phase.starts && a.due <= addDays(roadmap.end, 14) ? a.due : step.phase.ends
    const note = clip(a.note, 300)
    const description = [
      `From their 90-day roadmap. Phase ${step.phase.key}, ${step.phase.name} (${step.phase.dates}).`,
      `We do: ${step.us}`,
      step.you ? `They do: ${step.you}` : '',
      `Done when: ${step.done}`,
      `Handed out by ${bot}.${note ? ` Note: ${note}` : ''}`,
    ]
      .filter(Boolean)
      .join('\n')
    const { data, error } = await supabase
      .from('tasks')
      .insert({ title: step.title, description, status: 'todo', priority: step.phase.key === 1 ? 'high' : 'normal', client_id: client.id, assignees: people, tags: ['roadmap'], start_date: step.phase.starts, due_date: due, created_by: bot, roadmap_step: id })
      .select('id')
      .single()
    if (error || !data) {
      // The database holds one task per step: somebody else got there first.
      refuse(/duplicate|unique/i.test(error?.message || '') ? 'Already handed out.' : `Could not be saved: ${clip(error?.message, 160) || 'no reason given'}`)
      continue
    }
    taken.set(id, { to: people, due, status: 'todo' })
    saved.push({ step: id, title: step.title, to: people, due, task_id: data.id })
  }

  if (saved.length) {
    // The channel hears who got what. The words are the CRM's own: a count,
    // the client, and names off the team list. Never the Bot's text.
    const counts = new Map()
    for (const s of saved) for (const p of s.to) counts.set(p, (counts.get(p) || 0) + 1)
    const safe = (t) => String(t).replace(/[<>&]/g, '')
    try {
      await post(`:robot_face: *${safe(bot)}* handed out ${saved.length} roadmap ${saved.length === 1 ? 'step' : 'steps'} for *${safe(client.name)}*: ${[...counts].map(([n, c]) => `${safe(n)} ${c}`).join(', ')}. They are on the Tasks tab.`)
    } catch {
      // the tasks are made either way
    }
  }
  return { status: 200, body: { client: who, saved: saved.length, handed_out: saved, refused, left_to_hand_out: openSteps(roadmap).filter((s) => !taken.has(s.id)).length, note: 'Each one is a task on the Tasks tab for that person. Nothing was sent to the client and no ad account was touched.' } }
}
