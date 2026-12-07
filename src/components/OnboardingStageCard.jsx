import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { loadStaffBoard } from '../lib/onboardingBoardStore'
import { formatCallEt } from '../lib/onboardingStage'

/**
 * The same stage the Onboarding board shows, on the client page, so the
 * next-up bar and the board name the same place. It only reads.
 */
export default function OnboardingStageCard({ clientId }) {
  const [row, setRow] = useState(undefined)

  useEffect(() => {
    let gone = false
    loadStaffBoard()
      .then((board) => {
        if (!gone) setRow(board.rows.find((item) => item.client_id === clientId) || null)
      })
      .catch(() => {
        if (!gone) setRow(null)
      })
    return () => {
      gone = true
    }
  }, [clientId])

  if (!row) return null
  return (
    <div className="mb-4 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm" data-onboarding-stage={row.stage}>
      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Onboarding</p>
      <p className="mt-0.5 font-semibold text-slate-900">
        {row.stage_name}
        {row.overdue ? ' · Overdue' : ''}
        {row.call_booked_at ? ` · Call booked ${formatCallEt(row.call_booked_at)}` : ''}
      </p>
      <p className="text-slate-600">
        {row.percent}% complete · {row.blocking || 'Nothing blocking'} · {row.owner} · {row.days_in_stage} day{row.days_in_stage === 1 ? '' : 's'} in stage
        {row.next_up ? ` · Next-up: ${row.next_up}` : ''}
      </p>
      <Link to="/onboarding-board" className="mt-1 inline-block text-xs font-medium text-blue-700 hover:underline">
        Open the Onboarding board
      </Link>
    </div>
  )
}
