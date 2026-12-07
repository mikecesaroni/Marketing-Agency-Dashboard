import { useState } from 'react'

const FILTERS = [
  ['open', 'Open'],
  ['queued', 'Queued'],
  ['in_progress', 'In progress'],
  ['blocked', 'Blocked'],
  ['built', 'Built'],
]

const STATUS = {
  queued: 'Queued',
  in_progress: 'In progress',
  blocked: 'Blocked',
  built: 'Built',
}

/**
 * The GHL build queue on the Onboarding board. Claim, mark built, mark
 * blocked, or save the location id. The same moves the Bot door makes.
 * Nothing here emails or texts a client.
 */
export default function GhlQueuePanel({ rows, actor, onUpdate }) {
  const [filter, setFilter] = useState('open')
  const [reason, setReason] = useState({})
  const [location, setLocation] = useState({})
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState('')

  const jobs = (rows || []).filter((row) => row.client_id && row.ghl_job)
  const shown = jobs.filter((row) => (filter === 'open' ? row.ghl_job.status !== 'built' : row.ghl_job.status === filter))

  const run = async (row, action) => {
    setBusy(`${row.client_id}:${action}`)
    setNote('')
    try {
      await onUpdate({
        clientId: row.client_id,
        action,
        reason: reason[row.client_id] || '',
        locationId: location[row.client_id] || row.ghl_job.location_id || '',
        actor,
      })
      setNote('Saved. Nothing was sent to the client.')
    } catch (err) {
      setNote(err.message || 'That job could not be saved.')
    } finally {
      setBusy('')
    }
  }

  return (
    <section className="mb-6 rounded-xl border border-slate-200 bg-white p-4" data-ghl-queue>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">GHL build queue</h2>
          <p className="mt-0.5 text-xs text-slate-500">One job per client, queued when their form comes in. Labels only. Nothing here is sent to the client.</p>
        </div>
        <div className="flex flex-wrap gap-1">
          {FILTERS.map(([key, label]) => (
            <button key={key} type="button" onClick={() => setFilter(key)} className={`rounded-full px-2.5 py-1 text-xs font-semibold ${filter === key ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700'}`}>
              {label}
            </button>
          ))}
        </div>
      </div>

      {shown.length === 0 && <p className="mt-3 text-sm text-slate-500">No jobs in this view.</p>}

      <div className="mt-3 space-y-3">
        {shown.map((row) => {
          const job = row.ghl_job
          return (
            <article key={row.client_id} className="rounded-lg border border-slate-200 p-3" data-ghl-job={job.status}>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="text-sm font-semibold text-slate-900">
                  {row.name} <span className="font-normal text-slate-500">· {row.plan}</span>
                </p>
                <p className="text-xs font-semibold text-slate-700">{STATUS[job.status] || job.status}{job.owner ? ` · ${job.owner}` : ''}</p>
              </div>
              <p className="mt-1 text-xs text-slate-600">
                Ready: {job.ready?.length ? job.ready.join(', ') : 'nothing yet'}
              </p>
              <p className="text-xs text-slate-600">
                Missing: {job.missing?.length ? job.missing.join(', ') : 'nothing'}
              </p>
              {job.blocked_reason && <p className="mt-1 text-xs text-amber-900">Blocked: {job.blocked_reason}</p>}
              {job.location_id && <p className="mt-1 text-xs text-slate-600">Location {job.location_id}</p>}
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {job.status !== 'in_progress' && job.status !== 'built' && (
                  <button type="button" disabled={Boolean(busy)} onClick={() => run(row, 'claim')} className="rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-white disabled:opacity-50">
                    Claim
                  </button>
                )}
                {job.status !== 'built' && (
                  <button type="button" disabled={Boolean(busy)} onClick={() => run(row, 'built')} className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 disabled:opacity-50">
                    Mark built
                  </button>
                )}
                <input
                  value={location[row.client_id] ?? ''}
                  onChange={(e) => setLocation({ ...location, [row.client_id]: e.target.value })}
                  placeholder="Location id"
                  className="w-40 rounded-lg border border-slate-300 px-2 py-1.5 text-xs"
                />
                <button type="button" disabled={Boolean(busy)} onClick={() => run(row, 'location')} className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 disabled:opacity-50">
                  Save location
                </button>
                <input
                  value={reason[row.client_id] ?? ''}
                  onChange={(e) => setReason({ ...reason, [row.client_id]: e.target.value })}
                  placeholder="Why it is blocked"
                  className="w-48 rounded-lg border border-slate-300 px-2 py-1.5 text-xs"
                />
                <button type="button" disabled={Boolean(busy)} onClick={() => run(row, 'blocked')} className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs font-medium text-amber-950 disabled:opacity-50">
                  Mark blocked
                </button>
              </div>
            </article>
          )
        })}
      </div>
      {note && <p className="mt-3 text-xs text-slate-600" data-ghl-note>{note}</p>}
    </section>
  )
}
