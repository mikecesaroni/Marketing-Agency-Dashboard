import { useEffect, useMemo, useState } from 'react'
import { Badge, Button, Card } from './ui'
import { copyText } from '../lib/intakeSummary'
import { CHECKUP, CHECKUP_GROUPS, cleanCheckup, formatCheckup, toggleAnswer } from '../lib/marketingCheckup'
import { LEVELS, ROADMAP_NEEDS, buildRoadmap, dayLabel } from '../lib/roadmap'
import { emailAddress, emailStatus } from '../lib/roadmapEmail'
import { downloadRoadmapPdf } from '../lib/roadmapPdfDownload'
import { emailRoadmap, handOutRoadmap, lastRoadmapEmail, roadmapHandOut, saveCheckup } from '../lib/roadmapStore'

/**
 * THE 90-DAY ROADMAP on a client's page.
 *
 * Built from the marketing checkup: the tap-to-answer questions on their
 * onboarding form about what they already have in place
 * (src/lib/marketingCheckup.js). It shows where they stand across twelve
 * parts of their marketing, the three phases of what we do about it, and
 * hands over the whole thing as a designed PDF to send them
 * (src/lib/roadmap.js decides, src/lib/roadmapPdf.js draws).
 *
 * THE CLIENT IS EMAILED IT BY ITSELF the moment their form comes in
 * ("make it so it automatically emails it to the client after it's made");
 * the card says whether that happened, and "Email to client" sends it again,
 * for a client answered for here or one whose answers have changed.
 *
 * Nothing here is saved but the answers. A client who has not filled in the
 * form, or whose answers a call has corrected, can be answered for here:
 * "Fill in the checkup" opens the same questions.
 *
 * `onIntake` is handed the answers row after a save, so the page it sits on
 * shows the same thing everywhere.
 */

const TONE_BAR = { danger: 'bg-red-500', warning: 'bg-amber-500', success: 'bg-emerald-500', dim: 'bg-slate-300' }
const today = () => new Date().toISOString().slice(0, 10)

function Answer({ field, value, onChange }) {
  if (field.type === 'textarea')
    return <textarea value={value || ''} onChange={(e) => onChange(e.target.value)} rows={2} placeholder={field.placeholder} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400" />
  const many = field.type === 'multi'
  const picked = many ? (Array.isArray(value) ? value : []) : value
  const isOn = (v) => (many ? picked.includes(v) : picked === v)
  return (
    <div className="flex flex-wrap gap-1.5" role={many ? 'group' : 'radiogroup'} aria-label={field.label} data-checkup-question={field.key}>
      {field.options.map((o) => (
        <button
          key={o.value}
          type="button"
          role={many ? 'checkbox' : 'radio'}
          aria-checked={isOn(o.value)}
          onClick={() => onChange(many ? toggleAnswer(picked, o.value) : picked === o.value ? '' : o.value)}
          className={`max-w-full rounded-lg border px-2.5 py-1.5 text-left text-xs font-medium leading-snug transition ${isOn(o.value) ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-300 bg-white text-slate-700 hover:border-slate-500'}`}
          data-checkup-answer={o.value}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

export default function RoadmapPanel({ client, intake, onIntake }) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState({})
  const [reviews, setReviews] = useState({ count: '', rating: '' })
  const [start, setStart] = useState(today)
  const [saving, setSaving] = useState(false)
  const [making, setMaking] = useState(false)
  const [note, setNote] = useState({ tone: '', text: '' })
  // The newest attempt to email it to them: undefined while loading, null when none.
  const [emailed, setEmailed] = useState(undefined)
  const [sending, setSending] = useState(false)
  const [handing, setHanding] = useState(false)
  const to = emailAddress(intake?.contact_email)

  // Who has each step, once a Bot has handed them out as tasks: { step id: { to, due, done } }.
  const [handed, setHanded] = useState({})

  const loadEmailed = () =>
    lastRoadmapEmail(client.id)
      .then(setEmailed)
      .catch(() => setEmailed(null))
  useEffect(() => {
    setEmailed(undefined)
    setHanded({})
    if (client?.id) {
      loadEmailed()
      roadmapHandOut(client.id)
        .then(setHanded)
        .catch(() => {})
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client?.id])

  // The editor opens on what is saved.
  const open = () => {
    setDraft(cleanCheckup(intake?.checkup))
    setReviews({ count: intake?.reviews_count || '', rating: intake?.reviews_star_rating || '' })
    setNote({ tone: '', text: '' })
    setEditing(true)
  }
  // A different client: close the editor and forget the last message.
  useEffect(() => {
    setEditing(false)
    setNote({ tone: '', text: '' })
  }, [client?.id])

  const roadmap = useMemo(() => buildRoadmap({ client, intake, start }), [client, intake, start])
  const { progress } = roadmap

  const save = async () => {
    setSaving(true)
    setNote({ tone: '', text: '' })
    try {
      const row = await saveCheckup(client, { checkup: draft, reviewsCount: reviews.count, reviewsRating: reviews.rating })
      onIntake?.(row)
      setEditing(false)
      setNote({ tone: 'ok', text: 'Saved. The roadmap is rebuilt from the new answers.' })
    } catch (err) {
      setNote({ tone: 'bad', text: err.message || 'That did not save.' })
    } finally {
      setSaving(false)
    }
  }

  // Their answers as plain text, to paste into a note or a message.
  const copyAnswers = async () => {
    const ok = await copyText(formatCheckup(intake?.checkup))
    setNote(ok ? { tone: 'ok', text: 'Their checkup answers are copied.' } : { tone: 'bad', text: 'That did not copy.' })
  }

  const email = async () => {
    if (!window.confirm(`Email the roadmap to ${to} now? It is built from the answers as they are saved.`)) return
    setSending(true)
    setNote({ tone: '', text: '' })
    try {
      const said = await emailRoadmap(client.id)
      setNote(said.sent ? { tone: 'ok', text: `Emailed to ${said.to}.` } : { tone: 'bad', text: `Not emailed: ${said.reason || 'no reason was given.'}` })
    } catch (err) {
      setNote({ tone: 'bad', text: `Not emailed: ${err.message || 'unknown reason'}` })
    } finally {
      setSending(false)
      loadEmailed()
    }
  }

  // Grok is asked who should do each open step, and the tasks are made.
  const handOut = async () => {
    setHanding(true)
    setNote({ tone: '', text: '' })
    try {
      const said = await handOutRoadmap(client.id)
      const who = {}
      for (const s of said.handed_out || []) for (const p of s.to || []) who[p] = (who[p] || 0) + 1
      const names = Object.entries(who).map(([n, c]) => `${n} ${c}`).join(', ')
      setNote(
        said.handed
          ? { tone: 'ok', text: `Grok handed out ${said.handed} ${said.handed === 1 ? 'step' : 'steps'}: ${names}.${said.left ? ` ${said.left} still open.` : ''} They are on the Tasks tab.` }
          : { tone: 'bad', text: `Nothing was handed out: ${said.reason || (said.refused?.[0]?.reason ? `Grok's picks were refused (${said.refused[0].reason})` : 'no reason was given.')}` }
      )
      setHanded(await roadmapHandOut(client.id).catch(() => handed))
    } catch (err) {
      setNote({ tone: 'bad', text: `Nothing was handed out: ${err.message || 'unknown reason'}` })
    } finally {
      setHanding(false)
    }
  }

  const download = async () => {
    setMaking(true)
    setNote({ tone: '', text: '' })
    try {
      const file = await downloadRoadmapPdf(roadmap, { prepared: today() })
      setNote({ tone: 'ok', text: `Downloaded ${file.name}.` })
    } catch (err) {
      setNote({ tone: 'bad', text: `The PDF could not be made: ${err.message || 'unknown reason'}` })
    } finally {
      setMaking(false)
    }
  }

  return (
    <Card id="roadmap" padding="none" className="mb-6 scroll-mt-28 p-4 md:mb-8 md:scroll-mt-32 md:p-6" data-roadmap-panel data-roadmap-ready={roadmap.ready ? 'yes' : 'no'}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-bold text-slate-900 md:text-xl">90-day roadmap</h2>
            {roadmap.ready ? <Badge tone={roadmap.score >= 70 ? 'success' : roadmap.score >= 40 ? 'warning' : 'danger'}>{roadmap.score} out of 100</Badge> : <Badge tone="dim">Not enough answers yet</Badge>}
            <Badge tone="neutral" data-roadmap-progress>
              {progress.answered} of {progress.total} checkup answers
            </Badge>
          </div>
          <p className="mt-1 text-sm text-slate-600">
            {roadmap.ready
              ? `${roadmap.headline}. Built from their checkup answers: where they stand, and what we do about it in three phases.`
              : `Built from the marketing checkup on their onboarding form. It needs ${ROADMAP_NEEDS} of the ${progress.requiredTotal} key answers; ${progress.required} ${progress.required === 1 ? 'is' : 'are'} in. Send them the form, or fill it in here from a call.`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!editing && progress.answered > 0 && (
            <Button variant="ghost" onClick={copyAnswers} data-roadmap-copy>
              Copy answers
            </Button>
          )}
          {!editing && (
            <Button variant="outline" onClick={open} data-roadmap-edit>
              {progress.answered ? 'Edit the checkup' : 'Fill in the checkup'}
            </Button>
          )}
          {roadmap.ready && !editing && (
            <Button variant="outline" onClick={handOut} disabled={handing} title="Grok picks who on the team does each step and by when; the tasks land on the Tasks tab" data-roadmap-hand-out>
              {handing ? 'Handing out…' : 'Hand out the steps'}
            </Button>
          )}
          {roadmap.ready && !editing && (
            <Button variant="outline" onClick={email} disabled={sending || !to} title={to ? `Sends it to ${to}` : 'There is no email address on their form'} data-roadmap-email>
              {sending ? 'Emailing…' : 'Email to client'}
            </Button>
          )}
          {roadmap.ready && !editing && (
            <Button variant="dark" onClick={download} disabled={making} data-roadmap-download>
              {making ? 'Making the PDF…' : 'Download PDF'}
            </Button>
          )}
        </div>
      </div>

      {emailed !== undefined && (roadmap.ready || emailed) && (
        <p className={`mt-2 text-xs ${emailStatus(emailed).tone === 'ok' ? 'text-green-700' : emailStatus(emailed).tone === 'bad' ? 'text-red-700' : 'text-slate-500'}`} data-roadmap-emailed={emailed?.status || 'never'}>
          {emailStatus(emailed).text}
        </p>
      )}

      {note.text && (
        <p className={`mt-3 rounded-lg px-3 py-2 text-sm ${note.tone === 'bad' ? 'border border-red-200 bg-red-50 text-red-700' : 'border border-green-200 bg-green-50 text-green-800'}`} data-roadmap-note>
          {note.text}
        </p>
      )}

      {editing ? (
        <div className="mt-4 space-y-5" data-roadmap-editor>
          <p className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-600">
            The same questions their form asks. Answer what you know and leave the rest; an unanswered part is left out of the score, never guessed. Saving here changes the answers on their form too.
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm font-medium text-slate-700">
              Number of Google reviews
              <input value={reviews.count} onChange={(e) => setReviews((r) => ({ ...r, count: e.target.value }))} placeholder="e.g. 48" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400" data-roadmap-reviews />
            </label>
            <label className="block text-sm font-medium text-slate-700">
              Google star rating
              <input value={reviews.rating} onChange={(e) => setReviews((r) => ({ ...r, rating: e.target.value }))} placeholder="e.g. 4.7" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400" />
            </label>
          </div>
          {CHECKUP_GROUPS.map((g) => (
            <fieldset key={g.key}>
              <legend className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500">{g.title}</legend>
              <div className="space-y-3">
                {g.keys.map((k) => (
                  <div key={k}>
                    <p className="mb-1 text-sm font-medium text-slate-800">{CHECKUP[k].label}</p>
                    <Answer field={CHECKUP[k]} value={draft[k]} onChange={(v) => setDraft((d) => ({ ...d, [k]: v }))} />
                  </div>
                ))}
              </div>
            </fieldset>
          ))}
          <div className="sticky bottom-0 -mx-4 flex flex-wrap gap-2 border-t border-slate-200 bg-white px-4 py-3 md:-mx-6 md:px-6">
            <Button variant="dark" onClick={save} disabled={saving} data-roadmap-save>
              {saving ? 'Saving…' : 'Save the checkup'}
            </Button>
            <Button variant="ghost" onClick={() => setEditing(false)} disabled={saving}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <>
          {/* WHERE THEY STAND: the twelve parts, scored. Shown as soon as anything is answered. */}
          {progress.answered > 0 && (
            <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3" data-roadmap-areas>
              {roadmap.areas.map((x) => {
                const tone = LEVELS[x.level].tone
                return (
                  <div key={x.key} className="rounded-lg border border-slate-200 p-3" data-roadmap-area={x.key} data-level={x.level}>
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-sm font-semibold text-slate-900">{x.name}</p>
                      <span className="text-sm font-bold tabular-nums text-slate-900">{x.score === null ? '?' : x.score}</span>
                    </div>
                    <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-100">
                      <div className={`h-full rounded-full ${TONE_BAR[tone]}`} style={{ width: `${x.score || 0}%` }} />
                    </div>
                    <p className="mt-1.5 text-xs text-slate-600">
                      <span className="font-semibold text-slate-700">{x.levelLabel}.</span> {x.finding || 'Not answered on the form yet.'}
                    </p>
                  </div>
                )
              })}
            </div>
          )}

          {roadmap.ready && (
            <>
              {/* THE THREE PHASES. */}
              <div className="mt-5 flex flex-wrap items-end justify-between gap-2">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">The plan</p>
                <label className="flex items-center gap-2 text-xs text-slate-600">
                  Day one
                  <input type="date" value={start} onChange={(e) => setStart(e.target.value || today())} className="rounded-lg border border-slate-300 px-2 py-1 text-xs" data-roadmap-start />
                </label>
              </div>
              <div className="mt-2 grid gap-3 lg:grid-cols-3" data-roadmap-phases>
                {roadmap.phases.map((p) => (
                  <div key={p.key} className="rounded-xl border border-slate-200" data-roadmap-phase={p.key}>
                    <div className="rounded-t-xl bg-slate-900 px-3 py-2.5 text-white">
                      <p className="text-[10px] font-semibold uppercase tracking-wide text-amber-300">
                        Phase {p.key} · {p.dates}
                      </p>
                      <p className="text-sm font-bold">{p.name}</p>
                    </div>
                    <ol className="divide-y divide-slate-100 px-3">
                      {p.steps.map((s, i) => (
                        <li key={s.id} className="py-2 text-sm" data-roadmap-step={s.id} title={`${s.us}${s.you ? `\n\nThey do: ${s.you}` : ''}\n\nDone when: ${s.done}`}>
                          <span className="mr-1.5 font-bold text-amber-600">{i + 1}</span>
                          <span className="font-medium text-slate-900">{s.title}</span>
                          {s.addon && (
                            <span className="ml-1.5 rounded border border-amber-400 px-1 text-[10px] font-semibold uppercase tracking-wide text-amber-700" data-roadmap-addon>
                              Add-on
                            </span>
                          )}
                          {handed[s.id] && (
                            <span className={`mt-0.5 block text-xs ${handed[s.id].done ? 'text-green-700' : 'text-slate-500'}`} data-roadmap-handed={s.id}>
                              {handed[s.id].done ? 'Done by ' : 'With '}
                              {handed[s.id].to.join(', ') || 'nobody yet'}
                              {!handed[s.id].done && handed[s.id].due ? ` · due ${dayLabel(handed[s.id].due)}` : ''}
                            </span>
                          )}
                        </li>
                      ))}
                      {p.steps.length === 0 && <li className="py-2 text-sm text-slate-500">Nothing new to build in this phase.</li>}
                    </ol>
                  </div>
                ))}
              </div>

              {/* FOR US, NOT FOR THE PDF: where a new offer fits this client. */}
              {roadmap.openings.length > 0 && (
                <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3" data-roadmap-openings>
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-amber-800">Openings (only we see this)</p>
                  <ul className="mt-1.5 list-disc space-y-1 pl-5 text-sm text-amber-900">
                    {roadmap.openings.map((o) => (
                      <li key={o}>{o}</li>
                    ))}
                  </ul>
                </div>
              )}
              {!roadmap.planKnown && <p className="mt-3 text-xs text-slate-500">Their plan is not set, so no step is marked as an add-on. Pick the plan on Client tiers and steps outside it are marked.</p>}
            </>
          )}
        </>
      )}
    </Card>
  )
}
