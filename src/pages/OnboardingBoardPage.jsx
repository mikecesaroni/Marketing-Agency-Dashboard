import { useEffect, useMemo, useState } from 'react'
import GhlQueuePanel from '../components/GhlQueuePanel'
import Layout from '../components/Layout'
import OnboardingBoardRow from '../components/OnboardingBoardRow'
import { useAuth } from '../context/AuthContext'
import { clearStageOverride, loadStaffBoard, resendForm, saveStageOverride, setClientUpdates, updateGhlJob } from '../lib/onboardingBoardStore'
import { onTheBoard } from '../lib/onboardingStage'

/**
 * The Onboarding board. One row per client still being brought on, with the
 * stage the CRM worked out, what is in the way, and who owns it.
 * Resend form copies a link. Send reminder copies a draft. Client updates
 * (U1–U8) stay off unless someone turns the switch on, and even then nothing
 * is emailed or texted from here.
 */
export default function OnboardingBoardPage() {
  const { profile } = useAuth()
  const actor = profile?.name || profile?.email || ''
  const [rows, setRows] = useState(null)
  const [updatesOn, setUpdatesOn] = useState(false)
  const [error, setError] = useState('')
  const [q, setQ] = useState('')
  const [overdueOnly, setOverdueOnly] = useState(false)
  const [showLaunched, setShowLaunched] = useState(false)

  const load = () => {
    setError('')
    loadStaffBoard()
      .then((board) => {
        setRows(board.rows)
        setUpdatesOn(board.updatesOn)
      })
      .catch((err) => setError(err.message))
  }

  useEffect(() => {
    load()
  }, [])

  const shown = useMemo(() => {
    const query = q.trim().toLowerCase()
    return (rows || [])
      .filter((row) => onTheBoard(row, { includeLive: showLaunched }))
      .filter((row) => (overdueOnly ? row.overdue : true))
      .filter((row) => !query || `${row.name} ${row.plan} ${row.stage_name} ${row.blocking} ${row.owner}`.toLowerCase().includes(query))
      .sort((a, b) => Number(b.overdue) - Number(a.overdue) || b.days_in_stage - a.days_in_stage || a.name.localeCompare(b.name))
  }, [rows, q, overdueOnly, showLaunched])

  const overdue = (rows || []).filter((row) => row.overdue && onTheBoard(row)).length

  const toggleUpdates = async () => {
    const next = !updatesOn
    if (next && !window.confirm('Turn client updates on? This only records the switch. The CRM still will not email or text anyone.')) return
    try {
      await setClientUpdates(next)
      setUpdatesOn(next)
    } catch (err) {
      setError(err.message)
    }
  }

  return (
    <Layout title="Onboarding" subtitle="Every client being brought on. Nothing on this page emails or texts a client.">
      <div className={`mb-4 rounded-xl border px-4 py-3 text-sm ${updatesOn ? 'border-amber-300 bg-amber-50 text-amber-950' : 'border-slate-200 bg-white text-slate-700'}`} data-client-updates={updatesOn ? 'on' : 'off'}>
        <p>
          <span className="font-semibold">Client updates (U1–U8) are {updatesOn ? 'on' : 'off'}.</span>{' '}
          {updatesOn ? 'They are still not sent from here. Send reminder copies a draft you send yourself.' : 'Send reminder copies a draft. Resend form copies the link. Neither one sends a message.'}
        </p>
        <button type="button" onClick={toggleUpdates} className="mt-2 text-xs font-semibold text-slate-900 underline">
          {updatesOn ? 'Turn client updates off' : 'Turn client updates on'}
        </button>
      </div>

      {rows && (
        <GhlQueuePanel
          rows={rows}
          actor={actor}
          onUpdate={async (input) => {
            await updateGhlJob(input)
            load()
          }}
        />
      )}

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search clients" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm sm:w-64" />
        <button type="button" onClick={() => setOverdueOnly((v) => !v)} className={`rounded-full px-3 py-1.5 text-xs font-semibold ${overdueOnly ? 'bg-amber-200 text-amber-950' : 'bg-slate-100 text-slate-700'}`}>
          Overdue{overdue ? ` · ${overdue}` : ''}
        </button>
        <button type="button" onClick={() => setShowLaunched((v) => !v)} className={`rounded-full px-3 py-1.5 text-xs font-semibold ${showLaunched ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700'}`}>
          {showLaunched ? 'Showing launched' : 'Show launched'}
        </button>
      </div>

      {error && <p className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
      {rows === null && !error && <p className="text-sm text-slate-500">Loading the board…</p>}
      {rows && shown.length === 0 && <p className="text-sm text-slate-500">No clients on the board for this view.</p>}

      <div className="space-y-3">
        {shown.map((row) => (
          <OnboardingBoardRow
            key={row.client_id || row.signup_id}
            row={row}
            updatesOn={updatesOn}
            actor={actor}
            onResend={resendForm}
            onSaveOverride={async (input) => {
              await saveStageOverride(input)
              load()
            }}
            onClearOverride={async (input) => {
              await clearStageOverride(input)
              load()
            }}
          />
        ))}
      </div>
    </Layout>
  )
}
