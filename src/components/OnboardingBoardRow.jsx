import { useState } from 'react'
import { Link } from 'react-router-dom'
import { STAGES, formatCallEt, overrideProblem, reminderDraft } from '../lib/onboardingStage.js'
import { copyText } from '../lib/intakeSummary.js'
import { publicLink } from '../lib/publicSite.js'

const STAGE_TONE = {
  link_sent: 'bg-slate-100 text-slate-700',
  paid: 'bg-sky-100 text-sky-800',
  form_in_progress: 'bg-amber-100 text-amber-900',
  form_done: 'bg-indigo-100 text-indigo-800',
  building: 'bg-violet-100 text-violet-800',
  call_booked: 'bg-blue-100 text-blue-800',
  ghl_ready: 'bg-teal-100 text-teal-800',
  access_call_done: 'bg-cyan-100 text-cyan-900',
  access_verified: 'bg-emerald-100 text-emerald-800',
  ready_for_ads: 'bg-green-100 text-green-800',
  launched: 'bg-green-200 text-green-900',
  on_hold: 'bg-orange-100 text-orange-900',
}

function formUrl(row) {
  if (row.form_token) return publicLink(`/onboarding/${row.form_token}`)
  return ''
}

/**
 * One client on the Onboarding board. Resend copies the form link. Send
 * reminder copies a draft. Neither sends email or SMS.
 */
export default function OnboardingBoardRow({ row, updatesOn, actor, onResend, onSaveOverride, onClearOverride }) {
  const [note, setNote] = useState('')
  const [reason, setReason] = useState('')
  const [stage, setStage] = useState(row.override?.stage || row.stage)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)

  const copyReminder = async () => {
    const link = row.form_token ? formUrl(row) : row.join_token ? publicLink(`/join/${row.join_token}`) : ''
    await copyText(reminderDraft(row, { link, updatesOn }))
    setNote('Copied. Nothing was sent.')
  }

  const resend = async () => {
    if (!row.client_id) {
      if (!row.join_token) {
        setNote('This signup was cancelled. Make a new link on Clients.')
        return
      }
      await copyText(publicLink(`/join/${row.join_token}`))
      setNote('Copied the signup link. Nothing was sent.')
      return
    }
    setBusy(true)
    try {
      const result = await onResend(row.client_id)
      await copyText(result.url)
      setNote(result.regenerated ? 'The old link was revoked, so this is a new one. Copied. Nothing was sent.' : 'Copied the form link. Nothing was sent.')
    } catch (err) {
      setNote(err.message)
    } finally {
      setBusy(false)
    }
  }

  const save = async () => {
    const problem = overrideProblem(stage, reason)
    if (problem) {
      setNote(problem)
      return
    }
    setBusy(true)
    try {
      await onSaveOverride({ clientId: row.client_id, stage, reason, actor })
      setReason('')
      setOpen(false)
      setNote('Stage saved. The reason is in the log.')
    } catch (err) {
      setNote(err.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <article className={`rounded-xl border p-4 ${row.overdue ? 'border-amber-300 bg-amber-50/40' : 'border-slate-200 bg-white'}`} data-onboarding-row={row.stage}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          {row.client_id ? (
            <Link to={`/client/${row.client_id}`} className="text-base font-semibold text-slate-900 hover:underline">
              {row.name}
            </Link>
          ) : (
            <p className="text-base font-semibold text-slate-900">{row.name}</p>
          )}
          <p className="mt-0.5 text-xs text-slate-500">
            {row.plan}
            {row.paused ? ' · Paused' : ''}
            {row.next_up ? ` · Next-up: ${row.next_up}` : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STAGE_TONE[row.stage] || 'bg-slate-100 text-slate-700'}`}>{row.stage_name}</span>
          {row.call_booked_at && <span className="rounded-full bg-blue-50 px-2 py-0.5 text-xs font-medium text-blue-800">Call booked {formatCallEt(row.call_booked_at)}</span>}
          {row.waiting_on_second_payment && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900">Waiting on 2nd payment</span>}
          {row.ghl_job && (
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
              GHL {row.ghl_job.status === 'in_progress' ? 'in progress' : row.ghl_job.status}
            </span>
          )}
          {row.overdue && <span className="rounded-full bg-amber-200 px-2 py-0.5 text-xs font-semibold text-amber-950">Overdue</span>}
        </div>
      </div>

      <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-4">
        <div>
          <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Complete</dt>
          <dd className="text-slate-900">
            {row.percent}%
            <span className="block text-xs text-slate-500">
              {row.key_done}/{row.key_total} key · {row.required_done}/{row.required_total} required
            </span>
          </dd>
        </div>
        <div>
          <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Blocking</dt>
          <dd className="text-slate-900">{row.blocking || 'Nothing blocking'}</dd>
        </div>
        <div>
          <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Owner</dt>
          <dd className="text-slate-900">{row.owner}</dd>
        </div>
        <div>
          <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">In this stage</dt>
          <dd className="text-slate-900">
            {row.days_in_stage} day{row.days_in_stage === 1 ? '' : 's'}
            {!row.drive_folder && row.client_id && row.form_submitted_at ? <span className="block text-xs text-amber-800">No Drive folder</span> : null}
          </dd>
        </div>
      </dl>

      {row.override && (
        <p className="mt-2 text-xs text-slate-600">
          Set by hand to {STAGES.find((item) => item.key === row.override.stage)?.name || row.override.stage}: {row.override.reason}
        </p>
      )}

      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" onClick={resend} disabled={busy} className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50">
          Resend form
        </button>
        <button type="button" onClick={copyReminder} className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50">
          Send reminder
        </button>
        {row.client_id && (
          <button type="button" onClick={() => setOpen((v) => !v)} className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50">
            {open ? 'Close' : 'Change stage'}
          </button>
        )}
        {row.client_id && <Link to={`/client/${row.client_id}`} className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-blue-700 hover:underline">Open client</Link>}
      </div>

      {open && row.client_id && (
        <div className="mt-3 grid gap-2 sm:grid-cols-[12rem_1fr_auto]">
          <select value={stage} onChange={(e) => setStage(e.target.value)} className="rounded-lg border border-slate-300 px-2 py-1.5 text-sm">
            {STAGES.map((item) => (
              <option key={item.key} value={item.key}>{item.name}</option>
            ))}
          </select>
          <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why this stage" className="rounded-lg border border-slate-300 px-2 py-1.5 text-sm" />
          <button type="button" onClick={save} disabled={busy} className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50">
            Save
          </button>
          {row.override && (
            <button
              type="button"
              className="text-left text-xs text-slate-500 underline sm:col-span-3"
              onClick={() => onClearOverride({ clientId: row.client_id, stage: row.automatic_stage || row.stage, actor }).catch((err) => setNote(err.message))}
            >
              Clear the override and use the automatic stage
            </button>
          )}
        </div>
      )}
      {note && <p className="mt-2 text-xs text-slate-600" data-onboarding-note>{note}</p>}
    </article>
  )
}
