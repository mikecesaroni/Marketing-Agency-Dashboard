// The Bot door: the onboarding board, read only.
//
// onboarding_board lists clients still being onboarded. The same function
// the Onboarding page uses decides the stage, so a Bot and a person see the
// same row. Nothing here writes, sends, or returns a form token, a signup
// token, a phone, or an EIN.

import { botBoard, loadBoardRecords } from '../../../src/lib/onboardingBoardData.js'
import { boardRow, snapshotsFromRecords } from '../../../src/lib/onboardingStage.js'

const clip = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n)

function listed(row, includeLaunched) {
  if (!row?.stage) return false
  if (row.stage === 'launched' && !includeLaunched) return false
  return true
}

/**
 * The whole board, or one client when client_id is set.
 * Any open key. Paused clients stay on the list. Archived clients do not.
 */
export async function onboardingBoardActions({ supabase, body = {}, now = new Date() }) {
  const clientId = clip(body.client_id, 40)
  if (clientId && !/^[0-9a-f-]{36}$/i.test(clientId)) return { status: 400, body: { error: 'client_id should be the id from clients.' } }
  const records = await loadBoardRecords(supabase, { clientId })
  const rows = botBoard(records, now).filter((row) => listed(row, body.include_launched === true))
  if (clientId && !rows.length) return { status: 404, body: { error: 'No onboarding row for that client.' } }
  return {
    status: 200,
    body: {
      updates: records.updatesOn ? 'on' : 'off',
      count: rows.length,
      clients: rows,
      note: 'Read only. Client updates stay off until a person turns them on, and this does not send a message either way. No form link, phone or EIN is in this answer.',
    },
  }
}

/**
 * One client's stage for the roadmap and intake reads. Null when it cannot
 * be worked out, so those reads still answer.
 */
export async function stageForClient(supabase, clientId, now = new Date()) {
  try {
    const records = await loadBoardRecords(supabase, { clientId })
    const snaps = snapshotsFromRecords(records, now)
    const snap = snaps.find((item) => item.client?.id === clientId)
    if (!snap) return null
    const row = boardRow(snap, now)
    if (!row.stage) return null
    return {
      key: row.stage,
      name: row.stage_name,
      owner: row.owner,
      percent: row.percent,
      blocking: row.blocking || null,
      overdue: row.overdue,
      days_in_stage: row.days_in_stage,
      next_up: row.next_up,
    }
  } catch {
    return null
  }
}
