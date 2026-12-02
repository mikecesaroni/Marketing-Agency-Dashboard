import { useEffect, useMemo, useState } from 'react'
import { Badge, Button, Card } from './ui'
import { dashboardLink } from '../lib/clientDashboard'
import { FOUNDATION, onFoundation } from '../lib/clientTiers'
import { SCORECARD_GROUPS, SCORECARD_KEYS, scorecardEntryProblem, scorecardLine, scorecardMonthChoices, scorecardNumbers, scorecardRows, scorecardStatus } from '../lib/scorecard'
import { supabase } from '../lib/supabaseClient'

/**
 * The scorecard on a client's page in the CRM: where the team logs what a
 * month looked like for a client on The Foundation, the plan with no ads.
 * What is saved here is what the client sees on the first tab of their
 * link (Scorecard, on ClientDashboardPage), so the card says so.
 *
 * Only for a client on that plan: for anyone else this renders nothing.
 * The plan is picked on the add form or on Client tiers.
 *
 * One month at a time: pick it, type the numbers we track for them, leave
 * the rest blank, and add a line about what we did. Saving a month again
 * replaces it. It writes through client_scorecard_save, which checks every
 * number; the rules are in src/lib/scorecard.js.
 */

const INPUT = 'w-full rounded-lg border border-slate-300 px-3 py-2 text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-400'
const blank = () => Object.fromEntries(SCORECARD_KEYS.map((k) => [k, '']))
const filled = (numbers) => Object.fromEntries(SCORECARD_KEYS.map((k) => [k, numbers?.[k] === undefined || numbers?.[k] === null ? '' : String(numbers[k])]))

export default function ScorecardPanel({ client }) {
  const on = onFoundation(client)
  const choices = useMemo(() => scorecardMonthChoices(), [])
  // Last month is the one that is due, so the form opens on it.
  const [month, setMonth] = useState(choices[1].month)
  const [rows, setRows] = useState(null)
  const [values, setValues] = useState(blank)
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState('')

  // The form for a month opens with what is already saved for it.
  const fill = (m, list) => {
    const row = (list || []).find((r) => String(r.month).slice(0, 10) === m)
    setValues(row ? filled(row.numbers) : blank())
    setNote(row?.note || '')
  }
  const open = (m) => {
    setMonth(m)
    fill(m, rows)
    setSaved('')
    setError('')
  }

  useEffect(() => {
    if (!on) return undefined
    let alive = true
    supabase
      .from('client_scorecard')
      .select('month, numbers, note')
      .eq('client_id', client.id)
      .order('month', { ascending: false })
      .then(({ data, error: err }) => {
        if (!alive) return
        if (err) setError(err.message)
        setRows(data || [])
        // The month the form opened on, with what is already saved for it.
        fill(choices[1].month, data || [])
      })
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, client.id])

  const logged = useMemo(() => scorecardRows(rows || []), [rows])
  const status = useMemo(() => scorecardStatus(rows || []), [rows])

  if (!on) return null

  const save = async (e) => {
    e.preventDefault()
    const problem = scorecardEntryProblem(values)
    if (problem) {
      setError(problem)
      return
    }
    setSaving(true)
    setError('')
    setSaved('')
    const { data, error: err } = await supabase.rpc('client_scorecard_save', { p_client: client.id, p_month: month, p_numbers: scorecardNumbers(values), p_note: note })
    setSaving(false)
    if (err) {
      setError(err.message)
      return
    }
    setRows((list) => [{ month: data.month, numbers: data.numbers, note: data.note }, ...(list || []).filter((r) => String(r.month).slice(0, 10) !== data.month)])
    setSaved(`${choices.find((c) => c.month === month)?.label || 'That month'} is saved. It is on their page now.`)
  }

  return (
    <Card id="scorecard" padding="none" className="mb-6 scroll-mt-28 p-4 md:mb-8 md:scroll-mt-32 md:p-6" data-scorecard-panel>
      <div className="mb-1 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-lg font-bold text-slate-900 md:text-xl">Scorecard</h2>
          <Badge tone="info">{FOUNDATION.name}</Badge>
          {rows &&
            (status.lastMonthLogged ? <Badge tone="success">{status.lastMonthLabel} is in</Badge> : <Badge tone="warning">{status.lastMonthLabel} not logged</Badge>)}
        </div>
        {client.dashboard_token && (
          <a href={dashboardLink(client.dashboard_token)} target="_blank" rel="noreferrer" className="text-sm font-medium text-blue-700 hover:underline" data-scorecard-open>
            Open their page
          </a>
        )}
      </div>
      <p className="mb-4 text-sm text-slate-600">
        This client has no ads, so the first tab of their link shows this scorecard. Log last month after it ends. Fill in what we track for them and leave the rest blank: a blank number is not shown.
      </p>

      <form onSubmit={save} className="space-y-4" data-scorecard-form>
        <label className="block max-w-xs">
          <span className="mb-1 block text-sm font-medium text-slate-700">Month</span>
          <select value={month} onChange={(e) => open(e.target.value)} className={INPUT} data-scorecard-month-pick>
            {choices.map((c) => (
              <option key={c.month} value={c.month}>
                {c.label}
              </option>
            ))}
          </select>
        </label>

        <div className="grid gap-4 md:grid-cols-2">
          {SCORECARD_GROUPS.map((g) => (
            <fieldset key={g.key} className="rounded-lg border border-slate-200 p-3" data-scorecard-fields={g.key}>
              <legend className="px-1 text-sm font-semibold text-slate-900">{g.label.replace(/^Your /, 'Their ')}</legend>
              <p className="mb-2 text-xs text-slate-500">{g.where}</p>
              <div className="grid grid-cols-2 gap-3">
                {g.metrics.map((m) => (
                  <label key={m.key} className="block">
                    <span className="mb-1 block text-xs font-medium text-slate-700">{m.label}</span>
                    <input
                      className={INPUT}
                      inputMode={m.kind === 'rating' ? 'decimal' : 'numeric'}
                      value={values[m.key]}
                      onChange={(e) => setValues((v) => ({ ...v, [m.key]: e.target.value }))}
                      placeholder={m.kind === 'rating' ? '4.8' : ''}
                      aria-label={`${g.label.replace(/^Your /, '')}: ${m.label}`}
                      data-scorecard-input={m.key}
                    />
                  </label>
                ))}
              </div>
            </fieldset>
          ))}
        </div>

        <label className="block">
          <span className="mb-1 block text-sm font-medium text-slate-700">
            What we did this month <span className="font-normal text-slate-500">(the client reads this)</span>
          </span>
          <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={600} className={INPUT} placeholder="Rebuilt the home page, added 12 photos to the profile, sent the winter tune-up email." data-scorecard-note-input />
        </label>

        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" size="sm" disabled={saving}>
            {saving ? 'Saving…' : 'Save this month'}
          </Button>
          {error && <p className="text-sm font-medium text-red-700" data-scorecard-error>{error}</p>}
          {saved && <p className="text-sm font-medium text-green-700" data-scorecard-saved>{saved}</p>}
        </div>
      </form>

      {logged.length > 0 && (
        <div className="mt-5 border-t border-slate-200 pt-4" data-scorecard-logged>
          <p className="mb-2 text-sm font-semibold text-slate-900">Logged so far</p>
          <ul className="divide-y divide-slate-200">
            {logged.map((r) => (
              <li key={r.month} className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 py-2">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-slate-900">
                    {r.label}
                    {r.running && <span className="font-normal text-slate-500"> (so far)</span>}
                  </p>
                  <p className="text-sm text-slate-600">{scorecardLine(r.numbers) || 'No numbers, only the note.'}</p>
                  {r.note && <p className="mt-0.5 text-xs text-slate-500">{r.note}</p>}
                </div>
                {choices.some((c) => c.month === r.month) && (
                  <button type="button" onClick={() => open(r.month)} className="text-sm font-medium text-blue-700 hover:underline">
                    Edit
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  )
}
