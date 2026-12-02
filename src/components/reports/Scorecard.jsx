import { useMemo } from 'react'
import { cn } from '../ui/cn'
import { scorecardView } from '../../lib/scorecard'
import { Eyebrow, Panel, SectionTitle } from './kit'

/**
 * The monthly scorecard on the first tab of a client's link, for a client
 * on The Foundation (the plan with no ads): what their website, their
 * Google profile, their reviews and their emails did in the newest month
 * logged, each number against the last finished month that has it, with
 * the last six months as a row of small columns and the months before in
 * a list underneath.
 *
 * The team logs the numbers in the CRM (ScorecardPanel on the client's
 * page). Nothing here can change anything. Only what was logged is drawn:
 * a number nobody tracks for this client has no box. The rules are in
 * src/lib/scorecard.js.
 */

// The one colour of the columns: the same one as the growth graph on the
// Revenue Tracking tab, checked there against the card it sits on.
const BAR = 'var(--wc-bar, #0ea5e9)'

/** Up, down or level against a named month. Never colour alone: an arrow and the words. */
function Moved({ change, words, shortWords }) {
  if (!change) return null
  const up = change.amount > 0
  const level = change.amount === 0
  return (
    <span
      className={cn(
        'inline-flex max-w-full items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-semibold tabular-nums',
        level ? 'bg-white/5 text-slate-300' : up ? 'bg-emerald-400/10 text-emerald-300' : 'bg-rose-400/10 text-rose-300'
      )}
      data-scorecard-change
    >
      <span aria-hidden="true">{level ? '±' : up ? '▲' : '▼'}</span>
      <span className="sm:hidden">{shortWords}</span>
      <span className="hidden sm:inline">{words}</span>
    </span>
  )
}

/** The last six months of one number as small columns, oldest on the left. Shape only: the months are in the list under the cards. */
function Columns({ metric }) {
  const values = metric.series.map((s) => s.value)
  if (metric.kind === 'rating' || values.filter((v) => v !== null).length < 2) return null
  const max = Math.max(1, ...values.map((v) => v || 0))
  const spoken = metric.series.map((s) => `${s.short} ${s.value === null ? 'not logged' : metric.kind === 'rating' ? s.value : s.value.toLocaleString('en-US')}`).join(', ')
  return (
    <div className="mt-2 flex h-7 items-end gap-[3px]" role="img" aria-label={`${metric.label}, last ${metric.series.length} months: ${spoken}`} data-scorecard-columns>
      {metric.series.map((s) =>
        s.value === null ? (
          <span key={s.month} className="h-[2px] w-3 rounded-full bg-white/15" />
        ) : (
          <span key={s.month} className="w-3 rounded-t-[2px]" style={{ height: `${Math.max(s.value > 0 ? 10 : 0, Math.round((s.value / max) * 100))}%`, minHeight: 2, background: BAR }} />
        )
      )}
    </div>
  )
}

function Tile({ metric }) {
  return (
    <div className="min-w-0" data-scorecard-metric={metric.key}>
      <p className="text-sm font-semibold text-slate-200">{metric.label}</p>
      <p className="text-[11px] leading-snug text-slate-500">{metric.hint}</p>
      <p className="mt-1.5 text-3xl font-semibold tracking-tight text-white tabular-nums">{metric.text}</p>
      <div className="mt-1.5 min-h-[22px]">
        <Moved change={metric.change} words={metric.words} shortWords={metric.shortWords} />
      </div>
      <Columns metric={metric} />
    </div>
  )
}

export default function Scorecard({ months, today }) {
  const view = useMemo(() => scorecardView(months, today), [months, today])

  if (!view) {
    return (
      <section data-scorecard="empty">
        <SectionTitle title="Your scorecard" />
        <Panel className="p-5 text-sm leading-relaxed text-slate-300">
          Your first scorecard lands here after your first month with us. It shows what your website, your Google profile, your reviews and your emails did, and how each one moved on the month before.
        </Panel>
      </section>
    )
  }

  return (
    <section data-scorecard={view.month}>
      <SectionTitle
        title={`Your scorecard: ${view.label}`}
        sub={view.running ? 'This month so far. The full month takes its place when the month ends.' : 'Each number is set against the last month we have for it.'}
      />
      {view.note && (
        <Panel className="mb-3 p-5" data-scorecard-note>
          <Eyebrow>What we did this month</Eyebrow>
          <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-slate-200">{view.note}</p>
        </Panel>
      )}
      <div className="grid gap-3 md:grid-cols-2">
        {view.groups.map((g) => (
          <Panel key={g.key} className="p-5" data-scorecard-group={g.key}>
            <Eyebrow>{g.label}</Eyebrow>
            <div className="mt-3 grid grid-cols-2 gap-x-5 gap-y-6">
              {g.metrics.map((m) => (
                <Tile key={m.key} metric={m} />
              ))}
            </div>
          </Panel>
        ))}
      </div>
      {view.earlier.length > 0 && (
        <Panel className="mt-3" data-scorecard-earlier>
          <details>
            <summary className="flex min-h-[48px] cursor-pointer items-center px-5 text-sm font-semibold text-white">Earlier months ({view.earlier.length})</summary>
            <ul className="border-t border-white/[0.06]">
              {view.earlier.map((r) => (
                <li key={r.month} className="border-b border-white/[0.06] px-5 py-3 last:border-b-0" data-scorecard-month={r.month}>
                  <p className="text-sm font-semibold text-white">{r.label}</p>
                  {r.line && <p className="mt-0.5 text-sm leading-relaxed text-slate-300">{r.line}</p>}
                  {r.note && <p className="mt-1 text-xs leading-relaxed text-slate-500">{r.note}</p>}
                </li>
              ))}
            </ul>
          </details>
        </Panel>
      )}
    </section>
  )
}
