import { useEffect, useMemo } from 'react'
import { useParams } from 'react-router-dom'
import PortalTabs from '../components/PortalTabs'
import PortalSidebar from '../components/PortalSidebar'
import { Panel } from '../components/reports/kit'
import { buildClientRoadmap, easternDay } from '../lib/clientRoadmap'
import { ROADMAP_NEEDS, dayLabel } from '../lib/roadmap'
import { portalRead } from '../lib/portalData'
import { useCachedRead } from '../lib/useCachedRead'

/**
 * A client's 90-day roadmap, from the private token in their link. The
 * Roadmap tab. It is drawn from the same buildRoadmap() the PDF is, through
 * client_roadmap_load, which returns only the inputs the PDF prints. Read
 * only: nothing on this page writes.
 */

const AGENCY = 'The Working Class Marketing'
const LEVEL = {
  missing: 'text-rose-300',
  weak: 'text-amber-300',
  solid: 'text-emerald-300',
  strong: 'text-emerald-300',
  unknown: 'text-slate-400',
}
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

function longDay(iso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso || '')) return ''
  return `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8, 10))}, ${iso.slice(0, 4)}`
}

export default function ClientRoadmapPage() {
  const { token } = useParams()
  const read = portalRead('roadmap', token)
  const { data, error } = useCachedRead(read.key, read.loader)

  useEffect(() => {
    const was = document.body.style.background
    const title = document.title
    document.body.style.background = '#f8f7f5'
    document.title = data?.client?.name ? `90-day roadmap for ${data.client.name}` : '90-day roadmap'
    return () => {
      document.body.style.background = was
      document.title = title
    }
  }, [data])

  const roadmap = useMemo(() => (data ? buildClientRoadmap({ client: data.client, intake: data.intake, start: data.start }) : null), [data])

  if (data === undefined) return <div data-portal-page className="min-h-screen bg-[#070b14] p-6 text-sm text-slate-400">Opening your roadmap…</div>
  if (data === null || !roadmap)
    return (
      <div data-portal-page className="min-h-screen bg-[#070b14] p-6">
        <div className="mx-auto max-w-md rounded-2xl border border-white/10 bg-[#0f1626] p-6 text-sm text-slate-300">
          This link is not valid or has been replaced. Reply to your weekly email and we will send a fresh one.
          {error && <p className="mt-2 text-xs text-slate-500">{error}</p>}
        </div>
      </div>
    )

  const name = roadmap.name || 'your company'
  const prepared = data.generated_at ? longDay(easternDay(data.generated_at)) : ''

  return (
    <div data-portal-page className="min-h-screen bg-[#070b14] text-slate-200 lg:pl-64" data-client-roadmap data-roadmap-ready={roadmap.ready ? 'yes' : 'no'}>
      <PortalSidebar token={token} active="roadmap" name={name} />
      <div className="mx-auto max-w-5xl px-4 pb-6 pt-2 md:px-8 md:pb-8 md:pt-3 lg:pt-6">
        <PortalTabs token={token} active="roadmap" dark />
        <header className="mt-5">
          <div className="mb-4 flex items-center gap-2.5">
            <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center overflow-hidden rounded-lg bg-[#f8f7f5]">
              <img src="/brand/wc-mark.jpg" alt="The Working Class" className="h-10 w-10 object-contain" />
            </span>
            <span className="text-sm font-semibold tracking-tight text-slate-200">{AGENCY}</span>
          </div>
          <p className="text-[12px] font-bold uppercase tracking-[0.18em] text-orange-400">90-day roadmap</p>
          <h1 className="mt-1 break-words text-2xl font-semibold tracking-tight text-white sm:text-3xl">{name}</h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-400">Where your marketing stands today, and what we do about it over the next 90 days, in order.</p>
          <p className="mt-2 text-xs text-slate-500">
            {prepared ? `Prepared ${prepared}. ` : ''}
            {dayLabel(roadmap.start)} to {dayLabel(roadmap.end)}
          </p>
        </header>

        <section className="mt-6 grid gap-4 lg:grid-cols-[220px_1fr]">
          <Panel className="p-5 text-center">
            <p className="text-5xl font-semibold tracking-tight text-white">{roadmap.score === null ? '?' : roadmap.score}</p>
            <p className="mt-1 text-[11px] font-bold uppercase tracking-[0.16em] text-slate-500">out of 100</p>
            <p className="mt-3 text-sm font-semibold text-slate-200">{roadmap.headline}</p>
            {roadmap.goal ? <p className="mt-2 text-xs text-slate-400">You want most: {roadmap.goal.toLowerCase()}</p> : null}
          </Panel>
          <Panel className="p-5">
            <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-orange-400">{roadmap.leaks.length ? 'What is costing you most' : 'Nothing is leaking'}</p>
            {roadmap.leaks.length ? (
              <ol className="mt-3 space-y-3">
                {roadmap.leaks.map((leak, i) => (
                  <li key={leak.key} className="flex gap-3">
                    <span className="text-lg font-semibold text-orange-400">{i + 1}</span>
                    <span>
                      <span className="block text-sm font-semibold text-white">{leak.name}</span>
                      <span className="mt-0.5 block text-sm leading-relaxed text-slate-400">{leak.finding}</span>
                    </span>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="mt-3 text-sm leading-relaxed text-slate-300">Every part that was answered scores 70 or better. This roadmap is about scaling what already works.</p>
            )}
            {roadmap.strengths.length ? (
              <p className="mt-4 border-t border-white/10 pt-3 text-sm text-slate-300">
                <span className="font-semibold text-slate-400">Already working. </span>
                {roadmap.strengths.slice(0, 6).map((item) => item.name).join(', ')}
              </p>
            ) : null}
          </Panel>
        </section>

        <section className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {roadmap.areas.map((area) => (
            <Panel key={area.key} className="p-4">
              <div className="flex items-start justify-between gap-3">
                <p className="text-sm font-semibold text-white">{area.name}</p>
                <p className="text-lg font-semibold text-white">{area.score === null ? '?' : area.score}</p>
              </div>
              <p className={`mt-1 text-[11px] font-bold uppercase tracking-[0.14em] ${LEVEL[area.level] || LEVEL.unknown}`}>{area.levelLabel}</p>
              <div className="mt-2 h-1 bg-white/10">
                <div className="h-1 bg-orange-400" style={{ width: `${area.score || 0}%` }} />
              </div>
              <p className="mt-2 text-sm leading-relaxed text-slate-400">{area.finding || 'Not answered on the form yet.'}</p>
            </Panel>
          ))}
        </section>

        {!roadmap.ready ? (
          <Panel className="mt-6 p-5">
            <p className="text-sm font-semibold text-white">The step-by-step plan is not ready yet.</p>
            <p className="mt-2 text-sm leading-relaxed text-slate-400">
              {roadmap.progress.required} of the {roadmap.progress.requiredTotal} key answers are in. We need {ROADMAP_NEEDS} of them before the 90 days are laid out. The scores above are from what you have already told us.
            </p>
          </Panel>
        ) : (
          <>
            {roadmap.phases.map((phase) => (
              <section key={phase.key} className="mt-8" data-roadmap-phase={phase.key}>
                <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-orange-400">
                  Phase {phase.key}. Days {phase.from} to {phase.to}. {phase.dates}
                </p>
                <h2 className="mt-1 text-2xl font-semibold text-white">{phase.name}</h2>
                <p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-400">{phase.goal}</p>
                {phase.steps.length ? (
                  <ol className="mt-4 space-y-3">
                    {phase.steps.map((step, index) => (
                      <li key={step.id} data-roadmap-step={step.id}>
                        <Panel className="p-4">
                          <div className="flex items-start gap-3">
                            <span className="text-lg font-semibold text-orange-400">{index + 1}</span>
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <h3 className="text-base font-semibold text-white">{step.title}</h3>
                                {step.areaName ? <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-amber-300">{step.areaName}</span> : null}
                                {step.addon ? <span className="rounded-full bg-orange-400/15 px-2 py-0.5 text-[11px] font-bold uppercase tracking-[0.12em] text-orange-300">Add-on</span> : null}
                              </div>
                              {step.why ? (
                                <p className="mt-1 text-sm leading-relaxed text-slate-400">
                                  {step.why}
                                  {step.source ? ` (${step.source})` : ''}
                                </p>
                              ) : null}
                              <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                                <div>
                                  <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-slate-500">We do</p>
                                  <p className="mt-1 text-sm leading-relaxed text-slate-300">{step.us}</p>
                                </div>
                                {step.you ? (
                                  <div>
                                    <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-slate-500">You do</p>
                                    <p className="mt-1 text-sm leading-relaxed text-slate-300">{step.you}</p>
                                  </div>
                                ) : null}
                              </div>
                              <p className="mt-3 border-t border-white/10 pt-3 text-sm text-slate-200">Done when: {step.done}</p>
                            </div>
                          </div>
                        </Panel>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p className="mt-3 text-sm text-slate-400">Nothing new to build in this phase. The time goes into the phases either side of it.</p>
                )}
              </section>
            ))}

            {roadmap.targets.length ? (
              <section className="mt-8">
                <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-orange-400">Where we are aiming by day 90</p>
                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {roadmap.targets.map((target) => (
                    <Panel key={target.label} className="border-t-2 border-t-orange-400 p-4">
                      <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-slate-500">{target.label}</p>
                      <p className="mt-2 text-xl font-semibold text-white">{target.to}</p>
                      <p className="mt-1 text-sm text-slate-400">Today: {target.from}</p>
                    </Panel>
                  ))}
                </div>
              </section>
            ) : null}

            {roadmap.math?.text ? (
              <Panel className="mt-4 border-l-4 border-l-orange-400 p-4">
                <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-amber-300">What a lead is worth to you</p>
                <p className="mt-2 text-sm leading-relaxed text-slate-200">{roadmap.math.text}</p>
              </Panel>
            ) : null}

            {roadmap.win ? (
              <Panel className="mt-3 p-4">
                <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-orange-400">A win, in your words</p>
                <p className="mt-2 text-sm leading-relaxed text-white">&ldquo;{roadmap.win}&rdquo;</p>
              </Panel>
            ) : null}

            <p className="mt-3 text-xs leading-relaxed text-slate-500">
              These are targets, not guarantees. They move with your budget, the season and how fast leads are answered.
              {roadmap.phases.some((phase) => phase.steps.some((step) => step.addon)) ? ' A step marked add-on is outside your current plan: ask us about adding it.' : ''}
            </p>

            <section className="mt-8">
              <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-orange-400">To get started</p>
              <h2 className="mt-1 text-2xl font-semibold text-white">What we need from you</h2>
              <p className="mt-2 max-w-2xl text-sm text-slate-400">A short list. Most of it takes a minute, and the sooner it is in, the sooner day one starts.</p>
              <Panel className="mt-4 p-4">
                <ul className="space-y-3">
                  {roadmap.needs.map((need) => (
                    <li key={need} className="flex gap-3 text-sm leading-relaxed text-slate-200">
                      <span className="mt-1 h-2.5 w-2.5 flex-shrink-0 border border-slate-400" aria-hidden="true" />
                      <span>{need}</span>
                    </li>
                  ))}
                </ul>
              </Panel>
            </section>

            <section className="mt-6">
              <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-orange-400">How we keep score</p>
              <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
                {[
                  ['A report every week', 'What was spent, what it brought in, what each lead cost, and what we changed.'],
                  ['A live dashboard', 'Your own link. Open it any time, on your phone, with no login.'],
                  ['A review at day 90', 'Every number against this roadmap, and the next 90 days built from what it shows.'],
                ].map(([title, line]) => (
                  <Panel key={title} className="p-4">
                    <p className="text-sm font-semibold text-white">{title}</p>
                    <p className="mt-2 text-sm leading-relaxed text-slate-400">{line}</p>
                  </Panel>
                ))}
              </div>
            </section>

            {roadmap.later.length || roadmap.extras.length ? (
              <section className="mt-6">
                <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-orange-400">Also worth doing</p>
                <ul className="mt-3 space-y-2">
                  {roadmap.later.map((step) => (
                    <li key={`later-${step.id}`} className="text-sm text-slate-300">
                      <span className="font-semibold text-slate-400">After day 90. </span>
                      {step.title}
                    </li>
                  ))}
                  {roadmap.extras.map((step) => (
                    <li key={`extra-${step.id}`} className="text-sm text-slate-300">
                      <span className="font-semibold text-slate-400">Add-on. </span>
                      {step.title}
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            {roadmap.sources.length ? (
              <section className="mt-6">
                <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-orange-400">Sources</p>
                <ul className="mt-3 space-y-2">
                  {roadmap.sources.map((source) => (
                    <li key={source.source} className="text-sm leading-relaxed text-slate-400">
                      <a href={source.url} className="font-semibold text-orange-300" target="_blank" rel="noreferrer">
                        {source.source}
                      </a>
                      . {source.text}
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
          </>
        )}

        <footer className="mt-8 px-1 pb-6 text-xs leading-relaxed text-slate-500">
          Only you and our team see this plan. Questions? Reply to your Monday email and a real person answers.
          <div className="mt-1 text-slate-600">{AGENCY}</div>
        </footer>
      </div>
    </div>
  )
}
