import { useMemo, useState } from 'react'
import { cn } from '../ui/cn'
import { money, parseMoney } from '../../lib/clientDashboard'
import { businessChart, businessEntryProblem, businessMonths, businessSummary, businessToLog, compactMoney, growthWords } from '../../lib/businessRevenue'
import { supabase } from '../../lib/supabaseClient'
import { Panel, SectionTitle } from './kit'

/**
 * Whole-business revenue on a client's Revenue Tracking tab.
 *
 * The tracker under it asks what the jobs from our ads were worth. This
 * asks the other number: everything the business brought in that month.
 * Ads are only part of what we do for a client (their content, their
 * profiles, their reviews), and the one figure that shows all of it working
 * is the whole business growing. So the client logs one number a month and
 * the page draws the growth: the last twelve months as a graph, the newest
 * month against the one before and against the same month last year, and
 * the last three months against where they were when they started with us.
 *
 * Only a finished month can be logged (a part month reads as a fall), and
 * a month nobody logged is a gap, never a zero. The rules are in
 * src/lib/businessRevenue.js. It writes through
 * client_business_revenue_save with the token from the link; there is no
 * table access.
 */

// The one series on the graph. Checked against the dark panel for contrast
// and lightness; text never wears it. A client's page sets --wc-bar to a
// gold that passes the same checks on its navy card (src/client-theme.css).
const BAR = 'var(--wc-bar, #0ea5e9)'
const plural = (n, one, many) => (Number(n) === 1 ? one : many)
const INPUT =
  'min-h-[44px] w-full rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:border-sky-400/60 focus:outline-none focus:ring-2 focus:ring-sky-400/30'

/** Up, down or level against a named month. Never colour alone: an arrow and the words. */
function Change({ change, short = false, className }) {
  if (!change || change.pct === null || change.pct === undefined) return null
  const up = change.pct > 0
  const level = change.pct === 0
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-xs font-semibold tabular-nums',
        level ? 'bg-white/5 text-slate-300' : up ? 'bg-emerald-400/10 text-emerald-300' : 'bg-rose-400/10 text-rose-300',
        className
      )}
      title={growthWords(change)}
    >
      <span aria-hidden="true">{level ? '±' : up ? '▲' : '▼'}</span>
      {short ? `${Math.abs(change.pct)}%` : growthWords(change)}
    </span>
  )
}

/** One box and the button. Used for the month being asked about and for any other. */
function EntryForm({ row, onSave, onCancel, autoFocus = false }) {
  const [value, setValue] = useState(row.logged ? String(row.revenue) : '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const submit = async (e) => {
    e.preventDefault()
    const problem = businessEntryProblem(value)
    if (problem) {
      setError(problem)
      return
    }
    setSaving(true)
    setError('')
    const failed = await onSave(row.month, parseMoney(value))
    setSaving(false)
    if (failed) setError(failed)
  }

  return (
    <form onSubmit={submit} className="space-y-2" data-business-form={row.month}>
      <div className="flex flex-wrap items-end gap-2">
        <label className="block min-w-[10rem] flex-1">
          <span className="mb-1 block text-xs text-slate-400">Total revenue for {row.label}</span>
          <input className={INPUT} inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} placeholder="$0" autoFocus={autoFocus} aria-label={`Total business revenue in ${row.label}`} />
        </label>
        <button type="submit" disabled={saving} className="min-h-[44px] rounded-xl bg-white px-4 py-2 text-sm font-semibold text-slate-900 transition hover:bg-slate-200 disabled:opacity-60">
          {saving ? 'Saving…' : 'Save'}
        </button>
        {onCancel && (
          <button type="button" onClick={onCancel} className="min-h-[44px] rounded-xl px-3 py-2 text-sm text-slate-400 transition hover:bg-white/5 hover:text-slate-200">
            Cancel
          </button>
        )}
      </div>
      {error && <p className="text-xs font-medium text-rose-300">{error}</p>}
    </form>
  )
}

/**
 * The growth graph: one column a month for the last twelve finished months
 * (the last six on a phone), on a round scale. The line above it names the
 * graph, and reads out a month when one is under the pointer or the
 * keyboard, or has been tapped. A tap stays put until another month is
 * tapped (a phone has no pointer to move away). The list under the graph
 * has every figure, so nothing is behind a hover.
 */
function GrowthChart({ chart, start }) {
  const [hover, setHover] = useState(null)
  const [picked, setPicked] = useState(null)
  const active = hover || picked
  const shown = chart.bars.find((b) => b.month === active) || null
  const n = chart.bars.length
  // The older half makes way on a phone, where twelve columns are slivers.
  const wide = (i) => (i < n - 6 ? 'hidden sm:flex' : 'flex')
  const describe = (b) => (b.logged ? `${b.label}: ${money(b.revenue)}${b.change && b.change.pct !== null ? `, ${growthWords(b.change).toLowerCase()}` : ''}` : `${b.label}: not logged`)

  return (
    <figure className="mb-5" data-business-chart>
      <figcaption className="mb-5 flex min-h-[28px] flex-wrap items-center gap-x-2.5 gap-y-1" aria-live="polite" data-business-readout>
        {!shown ? (
          <>
            <span className="text-sm font-semibold text-white">
              Revenue by month, last <span className="sm:hidden">6</span>
              <span className="hidden sm:inline">{n}</span> months
            </span>
            <span className="text-xs text-slate-500">Tap a month for its figure</span>
          </>
        ) : shown.logged ? (
          <>
            <span className="text-lg font-semibold tracking-tight text-white">{money(shown.revenue)}</span>
            <span className="text-sm text-slate-400">{shown.label}</span>
            <Change change={shown.change} />
          </>
        ) : (
          <span className="text-sm text-slate-400">{shown.label}: not logged yet</span>
        )}
      </figcaption>

      <div className="flex gap-2">
        {/* The scale. Its labels sit on the grid lines of the plot beside it. */}
        <div className="relative h-44 w-11 flex-shrink-0" aria-hidden="true">
          {chart.ticks.map((t) => (
            <span key={t.value} className="absolute right-0 translate-y-1/2 text-[11px] tabular-nums text-slate-500" style={{ bottom: `${t.pct}%` }}>
              {t.label}
            </span>
          ))}
        </div>

        <div className="min-w-0 flex-1">
          <div className="relative h-44">
            {chart.ticks.map((t) => (
              <span key={t.value} className={cn('absolute inset-x-0 border-t', t.value === 0 ? 'border-white/20' : 'border-white/[0.07]')} style={{ bottom: `${t.pct}%` }} aria-hidden="true" />
            ))}
            {/* Where they were when they started with us. Named under the graph, where no column can cover the words. */}
            {chart.startPct !== null && <span className="pointer-events-none absolute inset-x-0 border-t border-slate-300/70" style={{ bottom: `${chart.startPct}%` }} aria-hidden="true" data-business-start-line />}
            <div className="absolute inset-0 flex items-end gap-[2px]">
              {chart.bars.map((b, i) => (
                <button
                  key={b.month}
                  type="button"
                  aria-label={describe(b)}
                  aria-pressed={picked === b.month}
                  onMouseEnter={() => setHover(b.month)}
                  onMouseLeave={() => setHover(null)}
                  onFocus={() => setHover(b.month)}
                  onBlur={() => setHover(null)}
                  onClick={() => setPicked((p) => (p === b.month ? null : b.month))}
                  className={cn('group relative h-full min-w-0 flex-1 items-end justify-center rounded-t focus:outline-none focus-visible:bg-white/[0.06]', wide(i), active === b.month && 'bg-white/[0.04]')}
                  data-business-bar={b.month}
                  data-logged={b.logged ? 'yes' : 'no'}
                >
                  {b.logged ? (
                    <span
                      className="block w-full max-w-[24px] rounded-t-[4px] transition-[filter]"
                      style={{ height: `${b.pct}%`, minHeight: b.revenue > 0 ? 2 : 0, background: BAR, filter: active === b.month ? 'brightness(1.25)' : undefined }}
                    />
                  ) : (
                    // A month with no figure is a gap, drawn as a gap.
                    <span className="mb-px block h-[2px] w-full max-w-[24px] rounded-full bg-white/15" />
                  )}
                  {b.labelled && (
                    <span className="pointer-events-none absolute left-1/2 -translate-x-1/2 whitespace-nowrap text-[11px] font-semibold tabular-nums text-slate-200" style={{ bottom: `calc(${b.pct}% + 4px)` }}>
                      {compactMoney(b.revenue)}
                    </span>
                  )}
                </button>
              ))}
            </div>
          </div>

          {/* The months under the columns, with the year where it turns. */}
          <div className="mt-1.5 flex gap-[2px]" aria-hidden="true">
            {chart.bars.map((b, i) => {
              const turn = i === 0 || b.short === 'Jan'
              return (
                <span key={b.month} className={cn('min-w-0 flex-1 flex-col items-center text-center text-[11px] leading-tight text-slate-400', wide(i))}>
                  {b.short}
                  <span className={cn('text-[10px] text-slate-500', !turn && i === n - 6 && 'sm:invisible')}>{turn || i === n - 6 ? b.year : ' '}</span>
                </span>
              )
            })}
          </div>
        </div>
      </div>
      {chart.startPct !== null && (
        <p className="mt-2 flex items-center gap-2 pl-[52px] text-xs text-slate-400" data-business-start-key>
          <span className="inline-block w-5 flex-shrink-0 border-t border-slate-300/70" aria-hidden="true" />
          About {money(Math.round(Number(start.revenue)))} a month when we started
        </p>
      )}
    </figure>
  )
}

export default function BusinessRevenue({ months, start = null, leadRows, token, onSaved }) {
  const rows = useMemo(() => businessMonths(months, new Date(), leadRows), [months, leadRows])
  const summary = useMemo(() => businessSummary(rows, start), [rows, start])
  const chart = useMemo(() => businessChart(rows, start), [rows, start])
  const ask = businessToLog(rows)
  const [editing, setEditing] = useState(null)
  const [savedMonth, setSavedMonth] = useState(null)
  const [showAll, setShowAll] = useState(false)
  const shown = showAll ? rows : rows.slice(0, 6)

  const save = async (month, revenue) => {
    const { data, error } = await supabase.rpc('client_business_revenue_save', { p_token: token, p_month: month, p_revenue: revenue })
    if (error) return error.message
    if (!data) return 'This link is no longer active. Ask us for a new one.'
    onSaved({ month, revenue })
    setEditing(null)
    setSavedMonth(month)
    return ''
  }

  const latest = summary.latest
  const since = summary.sinceStart

  return (
    <Panel className="p-5" data-business-revenue>
      <SectionTitle title="Your whole business" sub="Everything the business brought in each month, not only the jobs from our ads" />

      {/* THE ASK: last month, until it is in. */}
      {ask && (
        <div className="mb-5 rounded-xl border border-sky-400/30 bg-sky-400/10 p-4" data-business-ask={ask.month}>
          <p className="text-sm font-semibold text-white">What did the business bring in during {ask.label}?</p>
          <p className="mt-1 text-sm text-slate-300">Everything that came in that month, from every job and every source. A rough number from your books is fine.</p>
          <div className="mt-3">
            <EntryForm key={ask.month} row={ask} onSave={save} />
          </div>
          <p className="mt-2 text-xs text-slate-400">One number, once a month. You can change it later.</p>
        </div>
      )}

      {savedMonth && (
        <p className="mb-4 rounded-lg border border-emerald-400/20 bg-emerald-400/10 px-3 py-2 text-sm text-emerald-200" role="status">
          Saved {rows.find((r) => r.month === savedMonth)?.label || 'that month'}. Thank you.
        </p>
      )}

      {/* THE HEADLINES, once anything is logged. */}
      {latest ? (
        <div className="mb-5 grid gap-4 sm:grid-cols-3" data-business-totals>
          <div>
            <p className="text-xs text-slate-400">{latest.label}</p>
            <p className="mt-0.5 text-3xl font-semibold tracking-tight text-white sm:text-4xl">{money(latest.revenue)}</p>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              <Change change={latest.change} />
              <Change change={latest.yoy} />
              {!latest.change && !latest.yoy && <span className="text-xs text-slate-400">Log another month to see the change</span>}
            </div>
          </div>
          <div>
            <p className="text-xs text-slate-400">Average month</p>
            <p className="mt-0.5 text-3xl font-semibold tracking-tight text-white sm:text-4xl">{money(Math.round(summary.average))}</p>
            <p className="mt-1 text-xs text-slate-400">
              over {summary.months} {plural(summary.months, 'month', 'months')} logged
            </p>
          </div>
          {since && since.pct !== null ? (
            <div data-business-since-start>
              <p className="text-xs text-slate-400">Since we started</p>
              <p className={cn('mt-0.5 text-3xl font-semibold tracking-tight sm:text-4xl', since.pct > 0 ? 'text-emerald-300' : since.pct < 0 ? 'text-rose-300' : 'text-white')}>
                <span aria-hidden="true">{since.pct > 0 ? '▲ ' : since.pct < 0 ? '▼ ' : ''}</span>
                {Math.abs(since.pct)}%<span className="sr-only">{since.pct > 0 ? ' up' : since.pct < 0 ? ' down' : ''}</span>
              </p>
              <p className="mt-1 text-xs text-slate-400">
                {since.over > 1 ? `Your last ${since.over} months average ${money(Math.round(since.recent))}` : `${latest.label} was ${money(Math.round(since.recent))}`}, from about {money(Math.round(since.start))} a month
                when we started
              </p>
            </div>
          ) : (
            summary.best && (
              <div>
                <p className="text-xs text-slate-400">Best month</p>
                <p className="mt-0.5 text-3xl font-semibold tracking-tight text-white sm:text-4xl">{money(summary.best.revenue)}</p>
                <p className="mt-1 text-xs text-slate-400">{summary.best.label}</p>
              </div>
            )
          )}
        </div>
      ) : (
        <div className="mb-5 space-y-2 text-sm leading-relaxed text-slate-300">
          <p>Ads are one part of what we do for you. The rest is your content, your profiles and your reviews, and that work shows up in one place: the whole business growing.</p>
          <p>Log each month’s total here and this page draws the growth, month by month, so we can both see it. Add a few past months too and the picture starts today instead of next year.</p>
        </div>
      )}

      {/* THE GRAPH, once there are two months to compare. */}
      {chart.count >= 2 ? (
        <GrowthChart chart={chart} start={start} />
      ) : (
        chart.count === 1 && <p className="mb-5 rounded-lg border border-white/[0.07] bg-white/[0.03] px-3 py-2 text-sm text-slate-300">Log one more month and your growth graph appears here.</p>
      )}

      {/* MONTH BY MONTH: every figure the graph draws, and where it is changed. */}
      <ul className="space-y-2" data-business-list>
        {shown.map((row) => (
          <li key={row.month} className="rounded-xl border border-white/[0.07] bg-white/[0.03] px-3 py-2">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <div className="min-w-0">
                <span className="text-sm font-semibold text-white">{row.label}</span>
                {row.fromAds !== null && <span className="block text-xs text-slate-400">{money(row.fromAds)} of it from ad leads</span>}
              </div>
              <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
                {row.logged ? (
                  <>
                    <Change change={row.change} short />
                    <span className="text-sm font-semibold tabular-nums text-white">{money(row.revenue)}</span>
                  </>
                ) : (
                  <span className="text-xs text-slate-400">not logged</span>
                )}
                {editing !== row.month && ask?.month !== row.month && (
                  <button type="button" onClick={() => setEditing(row.month)} className="min-h-[44px] min-w-[4rem] text-right text-sm font-medium text-sky-300 hover:text-sky-200">
                    {row.logged ? 'Change' : 'Log'}
                  </button>
                )}
              </div>
            </div>
            {editing === row.month && (
              <div className="mt-2 pb-1">
                <EntryForm row={row} onSave={save} onCancel={() => setEditing(null)} autoFocus />
              </div>
            )}
          </li>
        ))}
      </ul>
      {rows.length > 6 && (
        <button type="button" onClick={() => setShowAll((v) => !v)} className="mt-2 min-h-[44px] text-sm font-medium text-sky-300 hover:text-sky-200" data-business-more>
          {showAll ? 'Show fewer months' : `Show all ${rows.length} months`}
        </button>
      )}

      <p className="mt-3 text-xs leading-relaxed text-slate-500">
        Use the total that came in for the month, before expenses. A month is added once it is over, and a month you have not logged is left out, never counted as zero. Logging the same
        months from last year lets this page compare like with like, which matters in a seasonal trade.
      </p>
    </Panel>
  )
}
