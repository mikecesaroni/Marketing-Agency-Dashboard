import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Badge, Button, Card } from './ui'
import { ACTION_STATUS, HANDS_USUAL, NO_DAILY_LIMIT, PROPOSAL_KINDS, PROPOSAL_STATUS, botJobText, botLaunchJobText, botRoadmapJobText, doorUrl, handsLine, handsOf, handsProblem, keyNameProblem, keyStatus, powersProblem, proposalCounts, sortProposals, undoOf } from '../lib/bots'
import { approveProposal, createBotKey, declineProposal, listBotActions, listBotKeys, listBotRuns, listProposals, revokeBotKey, setBotDropVideos, setBotFullAccess, setBotGhlJob, setBotEditLandingPages, setBotGoogleIds, setBotHands, setBotLeadForms, setBotLinkDrive, setBotPauseClients, setBotPowers, setBotProposeIntake, setBotReadFullEin, setBotRunMetaAds, setBotUploadMedia, setBotWake, setBotWithdrawProposals, undoBotAction } from '../lib/botsStore'
import { grokStatus } from '../lib/roadmapStore'
import { copyText } from '../lib/intakeSummary'

/**
 * BOTS, on the Team page. An AI agent (a Grok Bot, or any other) works with
 * the CRM through one door: it reads the clients and the Ad Doctor's
 * verdicts, proposes changes, and reports what it did. This is where an
 * admin makes the key a Bot comes in with, hands it its job, and says yes
 * or no to what it proposes.
 *
 * A key only proposes until an admin lets it act on its own, here, with
 * limits. Then it pauses, turns on, moves budgets and publishes what is
 * waiting, through the CRM, and every change it makes is listed here with a
 * button that puts it back. supabase/bot-door.sql, supabase/bot-hands.sql,
 * docs/bot-door.md.
 */

const when = (iso) => (iso ? new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '')

export default function BotsPanel({ by = '' }) {
  const [keys, setKeys] = useState(null)
  const [proposals, setProposals] = useState([])
  const [runs, setRuns] = useState([])
  const [error, setError] = useState('')
  const [name, setName] = useState('')
  const [made, setMade] = useState(null)
  const [busy, setBusy] = useState('')
  const [copied, setCopied] = useState('')
  const [showAll, setShowAll] = useState(false)
  // The wake address being typed for one key: { id, url, secret }, or null.
  const [wake, setWake] = useState(null)
  // What the last "Check the connection" said about the Grok API: { connected, say }, or null.
  const [grok, setGrok] = useState(null)
  const [actions, setActions] = useState([])
  // The key whose hands are being set: { id, on, max_budget, max_raise_pct, max_per_day }.
  const [hands, setHands] = useState(null)

  const load = useCallback(async () => {
    try {
      const [k, p, r, a] = await Promise.all([listBotKeys(), listProposals(), listBotRuns(), listBotActions()])
      setKeys(k)
      setProposals(p)
      setRuns(r)
      setActions(a)
      setError('')
    } catch (err) {
      setError(err.message)
      setKeys((had) => had || [])
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const url = doorUrl(import.meta.env.VITE_SUPABASE_URL)
  const job = useMemo(() => botJobText({ url }), [url])
  const roadmapJob = useMemo(() => botRoadmapJobText({ url }), [url])
  const launchJob = useMemo(() => botLaunchJobText({ url }), [url])
  const sorted = useMemo(() => sortProposals(proposals), [proposals])
  const counts = useMemo(() => proposalCounts(proposals), [proposals])
  const shown = showAll ? sorted : sorted.filter((p) => p.status === 'waiting')

  const checkGrok = async () => {
    setBusy('grok')
    try {
      setGrok(await grokStatus())
    } catch (err) {
      setGrok({ connected: false, say: err.message || 'That check did not go through.' })
    } finally {
      setBusy('')
    }
  }

  const saveWake = async () => {
    setBusy(`wake-${wake.id}`)
    setError('')
    try {
      await setBotWake(wake.id, wake.url.trim(), wake.secret.trim())
      setWake(null)
      await load()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy('')
    }
  }

  const saveHands = async (on) => {
    const limits = { max_budget: Number(hands.max_budget), max_raise_pct: Number(hands.max_raise_pct), max_per_day: Number(hands.max_per_day) }
    const problem = handsProblem(limits)
    if (problem) return setError(problem)
    const k = (keys || []).find((x) => x.id === hands.id)
    // Asked once, when it is turned on. Changing the limits of one already on is not asked again.
    if (on && !hands.on && !window.confirm(`Let ${k?.name || 'this Bot'} change Meta ad accounts on its own? It will pause, turn on, move budgets and publish without waiting for you, inside these limits. You can take it back here at any time.`)) return
    setBusy(`hands-${hands.id}`)
    setError('')
    try {
      await setBotHands(hands.id, on, limits)
      setHands(null)
      await load()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy('')
    }
  }

  // The extras on a key whose hands are on, and Full access, which turns every one on.
  const savePowers = async () => {
    const powers = { google: Boolean(hands.google), adsets: Boolean(hands.adsets), lead_forms: Boolean(hands.lead_forms), upload_media: Boolean(hands.upload_media), propose_intake: Boolean(hands.propose_intake), link_drive: Boolean(hands.link_drive), ghl_job: Boolean(hands.ghl_job), withdraw_proposals: Boolean(hands.withdraw_proposals), pause_clients: Boolean(hands.pause_clients), set_google_ids: Boolean(hands.set_google_ids), edit_landing_pages: Boolean(hands.edit_landing_pages), drop_videos: Boolean(hands.drop_videos), read_full_ein: Boolean(hands.read_full_ein), run_meta_ads: Boolean(hands.run_meta_ads), full_access: Boolean(hands.full_access), max_adset_budget: Number(hands.max_adset_budget), max_adsets_week: Number(hands.max_adsets_week) }
    const problem = powersProblem(powers)
    if (problem) return setError(problem)
    const k = (keys || []).find((x) => x.id === hands.id)
    const was = handsOf(k).powers
    if (powers.full_access && !was.full_access && !window.confirm(`Give ${k?.name || 'this Bot'} full access? It may act on its own, and every permission is on, including ones added later, except the full EIN and running Meta ads end to end, which stay off until they are ticked here. The limits above still apply. You can take this off here.`)) return
    const adding = [!powers.full_access && powers.google && !was.google ? 'change Google Ads (pause and turn on campaigns and ad groups, move budgets, block search terms)' : '', !powers.full_access && powers.adsets && !was.adsets ? `start trial ad sets on Meta, up to $${powers.max_adset_budget} a day each` : '', !powers.full_access && powers.lead_forms && !was.lead_forms ? 'make new instant forms on a client’s Facebook Page' : '', !powers.full_access && powers.upload_media && !was.upload_media ? 'upload images and video into a client’s Meta media library, with no ad made' : '', !powers.full_access && powers.propose_intake && !was.propose_intake ? 'file intake drafts for a person to accept' : '', !powers.full_access && powers.link_drive && !was.link_drive ? 'link a Google Drive folder onto a client' : '', !powers.full_access && powers.ghl_job && !was.ghl_job ? 'claim, mark built or blocked, and save a location id on the GHL build queue' : '', !powers.full_access && powers.withdraw_proposals && !was.withdraw_proposals ? 'withdraw its own waiting proposals' : '', !powers.full_access && powers.pause_clients && !was.pause_clients ? 'pause and resume clients in the CRM' : '', !powers.full_access && powers.set_google_ids && !was.set_google_ids ? 'save a Google Ads or Local Services customer id on a client' : '', !powers.full_access && powers.edit_landing_pages && !was.edit_landing_pages ? 'add and edit a client’s landing pages' : '', !powers.full_access && powers.drop_videos && !was.drop_videos ? 'drop finished videos onto the Content page' : '', powers.read_full_ein && !was.read_full_ein ? 'see the full EIN on a GoHighLevel setup form for A2P prep' : '', powers.run_meta_ads && !was.run_meta_ads ? 'run Meta ads end to end on clients with full reins: approve its own statics, publish them, create a paused lead ad set, and pause or turn on an ad or ad set' : ''].filter(Boolean)
    // Asked once, when something is added. Taking one away, or changing a number, is not asked.
    if (adding.length && !window.confirm(`Let ${k?.name || 'this Bot'} also ${adding.join(', and ')} on its own?`)) return
    setBusy(`powers-${hands.id}`)
    setError('')
    try {
      // Full access on first, so the key may act before the other ticks are saved.
      if (powers.full_access && !was.full_access) await setBotFullAccess(hands.id, true)
      await setBotPowers(hands.id, powers)
      await setBotLeadForms(hands.id, powers.lead_forms)
      await setBotUploadMedia(hands.id, powers.upload_media)
      await setBotProposeIntake(hands.id, powers.propose_intake)
      await setBotLinkDrive(hands.id, powers.link_drive)
      await setBotGhlJob(hands.id, powers.ghl_job)
      await setBotWithdrawProposals(hands.id, powers.withdraw_proposals)
      await setBotPauseClients(hands.id, powers.pause_clients)
      await setBotGoogleIds(hands.id, powers.set_google_ids)
      await setBotEditLandingPages(hands.id, powers.edit_landing_pages)
      // Missing stays missing, so a save does not write the false that would
      // now turn drops off on a full-access key. An explicit true or false is written.
      if (hands.drop_videos === true || hands.drop_videos === false) await setBotDropVideos(hands.id, hands.drop_videos)
      await setBotReadFullEin(hands.id, powers.read_full_ein)
      await setBotRunMetaAds(hands.id, powers.run_meta_ads)
      if (!powers.full_access && was.full_access) await setBotFullAccess(hands.id, false)
      setHands(null)
      await load()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy('')
    }
  }

  const putBack = async (a) => {
    setBusy(a.id)
    setError('')
    try {
      await undoBotAction(a, by)
      await load()
    } catch (err) {
      setError(`That could not be put back: ${err.message}`)
    } finally {
      setBusy('')
    }
  }

  const copy = async (key, text) => {
    if (await copyText(text)) {
      setCopied(key)
      setTimeout(() => setCopied((c) => (c === key ? '' : c)), 1600)
    }
  }

  const make = async (e) => {
    e.preventDefault()
    const problem = keyNameProblem(name)
    if (problem) return setError(problem)
    setBusy('make')
    setError('')
    try {
      setMade(await createBotKey(name.trim()))
      setName('')
      await load()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy('')
    }
  }

  const shut = async (k) => {
    if (!window.confirm(`Shut the key for ${k.name}? That Bot is refused from its next call.`)) return
    setBusy(k.id)
    try {
      await revokeBotKey(k.id)
      if (made?.id === k.id) setMade(null)
      await load()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy('')
    }
  }

  const decide = async (p, yes) => {
    setBusy(p.id)
    setError('')
    try {
      if (yes) await approveProposal(p, by)
      else await declineProposal(p, by)
      await load()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy('')
    }
  }

  return (
    <Card data-bots-panel>
      <div className="mb-1 flex flex-wrap items-center gap-2">
        <h2 className="text-base font-semibold text-slate-900">Bots</h2>
        {counts.waiting > 0 && <Badge tone="warning">{counts.waiting} waiting for you</Badge>}
      </div>
      <p className="mb-4 text-xs text-slate-500">
        An AI agent works with the CRM through one door. It reads the clients and the verdicts on their ads, proposes changes and reports what it did. A key only proposes until you let it act on its own, under Keys. Then it makes
        changes itself, through the CRM and inside the limits you set, and each one is listed here with a way to put it back.
      </p>
      {error && <p className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      {/* WHAT THE BOTS PROPOSED */}
      <div className="mb-5" data-bot-proposals>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-semibold text-slate-900">What they proposed</p>
          {sorted.length > counts.waiting && (
            <button type="button" onClick={() => setShowAll((v) => !v)} className="text-xs font-medium text-blue-700 hover:underline">
              {showAll ? 'Only what is waiting' : `Show the ${sorted.length - counts.waiting} already decided`}
            </button>
          )}
        </div>
        {shown.length === 0 ? (
          <p className="rounded-lg border border-dashed border-slate-300 px-3 py-4 text-sm text-slate-500">Nothing waiting. A Bot&rsquo;s proposals land here, and the channel is told when they do.</p>
        ) : (
          <ul className="space-y-2">
            {shown.map((p) => {
              const kind = PROPOSAL_KINDS[p.kind] || PROPOSAL_KINDS.note
              const status = PROPOSAL_STATUS[p.status] || PROPOSAL_STATUS.waiting
              return (
                <li key={p.id} className="rounded-lg border border-slate-200 p-3" data-bot-proposal={p.status}>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
                    <Link to={`/client/${p.client_id}`} className="text-sm font-semibold text-slate-900 hover:underline">
                      {p.clients?.name || 'A client'}
                    </Link>
                    <Badge tone={kind.acts ? 'info' : 'neutral'}>{kind.label}</Badge>
                    {p.status !== 'waiting' && <Badge tone={status.tone}>{status.label}</Badge>}
                    <span>
                      {p.bot} · {when(p.created_at)}
                    </span>
                  </div>
                  <p className="mt-1.5 text-sm font-medium text-slate-900">{p.summary}</p>
                  {p.ad_name && p.kind === 'pause_ad' && <p className="text-xs text-slate-500">Ad: {p.ad_name}</p>}
                  {p.why && <p className="mt-1 whitespace-pre-line text-sm text-slate-600">{p.why}</p>}
                  {p.result && <p className={`mt-1 text-xs ${p.status === 'failed' ? 'text-red-700' : 'text-slate-500'}`}>{p.result}</p>}
                  {p.status === 'waiting' ? (
                    <div className="mt-2.5 flex flex-wrap gap-2">
                      <Button size="sm" disabled={busy === p.id} onClick={() => decide(p, true)} data-bot-approve>
                        {busy === p.id ? 'Working…' : kind.approve}
                      </Button>
                      <Button size="sm" variant="outline" disabled={busy === p.id} onClick={() => decide(p, false)} data-bot-decline>
                        {kind.decline}
                      </Button>
                    </div>
                  ) : (
                    p.decided_by && <p className="mt-1 text-[11px] text-slate-400">{p.decided_by} · {when(p.decided_at)}</p>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </div>

      {/* WHAT A BOT DID ON ITS OWN */}
      {actions.length > 0 && (
        <div className="mb-5 border-t border-slate-200 pt-4" data-bot-actions>
          <p className="mb-2 text-sm font-semibold text-slate-900">What they did on their own</p>
          <ul className="space-y-2">
            {actions.slice(0, 15).map((a) => {
              const st = ACTION_STATUS[a.status] || ACTION_STATUS.done
              const undo = undoOf(a)
              return (
                <li key={a.id} className="rounded-lg border border-slate-200 p-3" data-bot-action={a.status}>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900">{a.summary}</p>
                      <p className="text-xs text-slate-500">
                        {a.client_id ? (
                          <Link to={`/clients/${a.client_id}`} className="hover:underline">
                            {a.clients?.name || 'A client'}
                          </Link>
                        ) : null}
                        {` · ${a.bot} · ${when(a.created_at)}`}
                        {a.status === 'undone' && a.undone_by ? ` · put back by ${a.undone_by}` : ''}
                      </p>
                      {a.why && <p className="mt-1 text-xs text-slate-600">{a.why}</p>}
                      {a.result && <p className={`mt-1 text-xs ${a.status === 'failed' ? 'text-red-700' : 'text-slate-500'}`}>{a.result}</p>}
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge tone={st.tone}>{st.label}</Badge>
                      {undo?.cannot ? (
                        <p className="max-w-48 text-right text-xs text-slate-500" data-bot-undo-blocked>{undo.label}</p>
                      ) : undo ? (
                        <Button size="sm" variant="outline" disabled={busy === a.id} onClick={() => putBack(a)} data-bot-undo>
                          {busy === a.id ? 'Working…' : undo.label}
                        </Button>
                      ) : null}
                    </div>
                  </div>
                </li>
              )
            })}
          </ul>
        </div>
      )}

      {/* THE KEYS */}
      <div className="mb-5 border-t border-slate-200 pt-4" data-bot-keys>
        <p className="mb-2 text-sm font-semibold text-slate-900">Keys</p>
        {made && (
          <div className="mb-3 rounded-lg border border-amber-300 bg-amber-50 p-3" data-bot-key-made>
            <p className="text-sm font-semibold text-amber-900">The key for {made.name}. Copy it now: it is shown once and is not kept anywhere.</p>
            <p className="mt-2 break-all rounded bg-white px-2 py-1.5 font-mono text-xs text-slate-900" data-bot-key-value>
              {made.key}
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Button size="sm" onClick={() => copy('key', made.key)}>
                {copied === 'key' ? '✓ Copied' : 'Copy the key'}
              </Button>
              <Button size="sm" variant="outline" onClick={() => setMade(null)}>
                I have saved it
              </Button>
            </div>
            <p className="mt-2 text-xs text-amber-900">Put it in the Bot&rsquo;s own vault or secret store, never in a chat message, an email or a document.</p>
          </div>
        )}
        {keys === null ? (
          <p className="text-sm text-slate-500">Loading…</p>
        ) : keys.length === 0 ? (
          <p className="mb-3 text-sm text-slate-500">No key yet, so the door is shut to everyone.</p>
        ) : (
          <ul className="mb-3 divide-y divide-slate-200">
            {keys.map((k) => {
              const st = keyStatus(k)
              return (
                <li key={k.id} className="flex flex-wrap items-center justify-between gap-2 py-2" data-bot-key={k.revoked_at ? 'shut' : 'open'}>
                  <div className="min-w-0">
                    <p className={`text-sm font-medium ${k.revoked_at ? 'text-slate-400' : 'text-slate-900'}`}>
                      {k.name} <span className="font-mono text-xs font-normal text-slate-400">…{k.hint}</span>
                    </p>
                    <p className="text-xs text-slate-500">
                      Made {when(k.created_at)}
                      {k.last_used_at ? ` · last used ${when(k.last_used_at)}` : ''}
                      {!k.revoked_at && k.wake_url ? ' · woken when a roadmap is ready' : ''}
                    </p>
                    {!k.revoked_at && (
                      <p className={`text-xs ${handsOf(k).on ? 'font-medium text-amber-700' : 'text-slate-500'}`} data-bot-hands-line={handsOf(k).on ? 'on' : 'off'}>
                        {handsLine(k)}
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge tone={st.tone}>{st.label}</Badge>
                    {!k.revoked_at && (
                      <Button size="sm" variant="ghost" onClick={() => setHands(hands?.id === k.id ? null : { id: k.id, on: handsOf(k).on, ...handsOf(k).limits, google: k.act_limits?.google === true, adsets: k.act_limits?.adsets === true, lead_forms: k.act_limits?.lead_forms === true, upload_media: k.act_limits?.upload_media === true, propose_intake: k.act_limits?.propose_intake === true, link_drive: k.act_limits?.link_drive === true, ghl_job: k.act_limits?.ghl_job === true, withdraw_proposals: k.act_limits?.withdraw_proposals === true, pause_clients: k.act_limits?.pause_clients === true, set_google_ids: k.act_limits?.set_google_ids === true, edit_landing_pages: k.act_limits?.edit_landing_pages === true, drop_videos: k.act_limits?.drop_videos === true || k.act_limits?.drop_videos === false ? k.act_limits.drop_videos : undefined, read_full_ein: k.act_limits?.read_full_ein === true, run_meta_ads: k.act_limits?.run_meta_ads === true, full_access: k.act_limits?.full_access === true, max_adset_budget: handsOf(k).powers.max_adset_budget, max_adsets_week: handsOf(k).powers.max_adsets_week })} data-bot-hands-open>
                        {handsOf(k).on ? 'Its limits' : 'Let it act on its own'}
                      </Button>
                    )}
                    {!k.revoked_at && (
                      <Button size="sm" variant="ghost" onClick={() => setWake(wake?.id === k.id ? null : { id: k.id, url: k.wake_url || '', secret: '' })} data-bot-wake-open>
                        {k.wake_url ? 'Wake address' : 'Add a wake address'}
                      </Button>
                    )}
                    {!k.revoked_at && (
                      <Button size="sm" variant="outline" disabled={busy === k.id} onClick={() => shut(k)}>
                        Shut
                      </Button>
                    )}
                  </div>
                  {hands?.id === k.id && (
                    <div className="w-full rounded-lg border border-amber-200 bg-amber-50 p-3" data-bot-hands>
                      <p className="text-xs text-slate-700">
                        With this on, {k.name} does not wait for you. It pauses ads, turns them on, moves budgets and publishes what is waiting on the drop boards, through the CRM. Pausing and lowering a budget are never limited. Raising one is held to the numbers below, and the same budget can go up once every 3 days. New campaigns are always proposed to you. Google Ads changes, new ad sets and new lead forms are proposed too, unless you tick them below once this is on.
                      </p>
                      <div className="mt-2 grid gap-2 sm:grid-cols-3">
                        <label className="block text-xs text-slate-600">
                          Highest daily budget it may set or switch on ($)
                          <input type="number" min="1" max="5000" value={hands.max_budget} onChange={(e) => setHands({ ...hands, max_budget: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" data-bot-hands-budget />
                        </label>
                        <label className="block text-xs text-slate-600">
                          Most a budget can go up at once (%)
                          <input type="number" min="1" max="100" value={hands.max_raise_pct} onChange={(e) => setHands({ ...hands, max_raise_pct: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" data-bot-hands-raise />
                        </label>
                        <div className="text-xs text-slate-600">
                          <label className="block">
                            Changes a day
                            {Number(hands.max_per_day) >= NO_DAILY_LIMIT ? (
                              <span className="mt-1 block w-full rounded-lg border border-slate-200 bg-white/60 px-3 py-2 text-sm text-slate-500">No limit</span>
                            ) : (
                              <input type="number" min="1" value={hands.max_per_day} onChange={(e) => setHands({ ...hands, max_per_day: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" data-bot-hands-day />
                            )}
                          </label>
                          <label className="mt-1 flex items-center gap-1.5">
                            <input type="checkbox" checked={Number(hands.max_per_day) >= NO_DAILY_LIMIT} onChange={(e) => setHands({ ...hands, max_per_day: e.target.checked ? NO_DAILY_LIMIT : HANDS_USUAL.max_per_day })} data-bot-hands-no-day-limit />
                            No daily limit
                          </label>
                        </div>
                      </div>
                      {/* The reason a save was refused, beside the button that was
                          clicked: at the top of the panel it was off screen, and
                          the click looked like it did nothing. */}
                      {error && <p className="mt-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700" data-bot-hands-error>{error}</p>}
                      <div className="mt-2 flex flex-wrap gap-2">
                        <Button size="sm" disabled={busy === `hands-${k.id}`} onClick={() => saveHands(true)} data-bot-hands-on>
                          {busy === `hands-${k.id}` ? 'Saving…' : hands.on ? 'Save the limits' : 'Let it act on its own'}
                        </Button>
                        {hands.on && (
                          <Button size="sm" variant="outline" disabled={busy === `hands-${k.id}`} onClick={() => saveHands(false)} data-bot-hands-off>
                            Back to proposing only
                          </Button>
                        )}
                        <Button size="sm" variant="ghost" onClick={() => setHands(null)}>
                          Cancel
                        </Button>
                      </div>
                      {hands.on && (
                        <div className="mt-3 border-t border-amber-200 pt-3" data-bot-powers>
                          <p className="text-xs font-semibold text-slate-800">It may also, on its own:</p>
                          <label className="mt-2 flex items-start gap-2 text-xs text-slate-700">
                            <input type="checkbox" checked={Boolean(hands.full_access)} onChange={(e) => setHands({ ...hands, full_access: e.target.checked })} className="mt-0.5" data-bot-power-full-access />
                            <span>
                              <span className="font-medium">Full access.</span> Every permission is on, including ones added later, and this key may act on its own. See full EIN stays off until it is ticked on this key. The limits above still hold. A paused client is still refused, and a static it hands in still waits for a person. Back to proposing only clears this along with the ticks below.
                            </span>
                          </label>
                          <label className="mt-2 flex items-start gap-2 text-xs text-slate-700">
                            <input type="checkbox" checked={Boolean(hands.full_access || hands.google)} disabled={Boolean(hands.full_access)} onChange={(e) => setHands({ ...hands, google: e.target.checked })} className="mt-0.5" data-bot-power-google />
                            <span>
                              <span className="font-medium">Change Google Ads.</span> Pause and turn on campaigns and ad groups, take a budget down any time, put one up inside the limits above, and block search terms. It can only block a search term the CRM itself lists for that client.
                            </span>
                          </label>
                          <label className="mt-2 flex items-start gap-2 text-xs text-slate-700">
                            <input type="checkbox" checked={Boolean(hands.full_access || hands.adsets)} disabled={Boolean(hands.full_access)} onChange={(e) => setHands({ ...hands, adsets: e.target.checked })} className="mt-0.5" data-bot-power-adsets />
                            <span>
                              <span className="font-medium">Start trial ad sets on Meta.</span> A copy of an ad set the client already runs (same audience, form and placements), paused, with copies of ads from that campaign in it. No new campaign and no new audience.
                            </span>
                          </label>
                          <label className="mt-2 flex items-start gap-2 text-xs text-slate-700">
                            <input type="checkbox" checked={Boolean(hands.full_access || hands.lead_forms)} disabled={Boolean(hands.full_access)} onChange={(e) => setHands({ ...hands, lead_forms: e.target.checked })} className="mt-0.5" data-bot-power-lead-forms />
                            <span>
                              <span className="font-medium">Make lead forms on Meta.</span> A new instant form on the client’s Facebook Page, from a full spec or a copy of another client’s form. It cannot change or delete a form that is already there. Putting one back archives the new form. Meta does not delete it.
                            </span>
                          </label>
                          <label className="mt-2 flex items-start gap-2 text-xs text-slate-700">
                            <input type="checkbox" checked={Boolean(hands.full_access || hands.upload_media)} disabled={Boolean(hands.full_access)} onChange={(e) => setHands({ ...hands, upload_media: e.target.checked })} className="mt-0.5" data-bot-power-upload-media />
                            <span>
                              <span className="font-medium">Upload to the Meta library.</span> Pictures and a video go into the client’s ad account media library as soon as the Bot sends them. No ad, ad set or campaign is made. Putting one back does not remove it from Meta.
                            </span>
                          </label>
                          <label className="mt-2 flex items-start gap-2 text-xs text-slate-700">
                            <input type="checkbox" checked={Boolean(hands.full_access || hands.propose_intake)} disabled={Boolean(hands.full_access)} onChange={(e) => setHands({ ...hands, propose_intake: e.target.checked })} className="mt-0.5" data-bot-power-propose-intake />
                            <span>
                              <span className="font-medium">File intake drafts.</span> Answers land in a queue on the client page. A person accepts or rejects each one. Accept copies it onto the call sheet. Nothing is written there until then. Full access turns this on.
                            </span>
                          </label>
                          <label className="mt-2 flex items-start gap-2 text-xs text-slate-700">
                            <input type="checkbox" checked={Boolean(hands.full_access || hands.link_drive)} disabled={Boolean(hands.full_access)} onChange={(e) => setHands({ ...hands, link_drive: e.target.checked })} className="mt-0.5" data-bot-power-link-drive />
                            <span>
                              <span className="font-medium">Link a Drive folder.</span> Saves a Google Drive folder link onto a client. It will not replace a folder already linked unless the Bot asks to. Full access turns this on.
                            </span>
                          </label>
                          <label className="mt-2 flex items-start gap-2 text-xs text-slate-700">
                            <input type="checkbox" checked={Boolean(hands.full_access || hands.ghl_job)} disabled={Boolean(hands.full_access)} onChange={(e) => setHands({ ...hands, ghl_job: e.target.checked })} className="mt-0.5" data-bot-power-ghl-job />
                            <span>
                              <span className="font-medium">Update the GHL build queue.</span> Claim a job, mark it built or blocked, or save the sub-account location id. Marking it built moves the onboarding stage. Full access turns this on. It counts as a change and can be put back.
                            </span>
                          </label>
                          <label className="mt-2 flex items-start gap-2 text-xs text-slate-700">
                            <input type="checkbox" checked={Boolean(hands.full_access || hands.withdraw_proposals)} disabled={Boolean(hands.full_access)} onChange={(e) => setHands({ ...hands, withdraw_proposals: e.target.checked })} className="mt-0.5" data-bot-power-withdraw-proposals />
                            <span>
                              <span className="font-medium">Withdraw its own proposals.</span> Takes back waiting proposals this Bot filed. It does not pause an ad, and it cannot touch another Bot’s proposals. Full access turns this on.
                            </span>
                          </label>
                          <label className="mt-2 flex items-start gap-2 text-xs text-slate-700">
                            <input type="checkbox" checked={Boolean(hands.full_access || hands.pause_clients)} disabled={Boolean(hands.full_access)} onChange={(e) => setHands({ ...hands, pause_clients: e.target.checked })} className="mt-0.5" data-bot-power-pause-clients />
                            <span>
                              <span className="font-medium">Pause clients.</span> Marks a client paused or active in the CRM. It does not pause their ads and it sends nothing. Full access turns this on. Put it back by asking again with the opposite value.
                            </span>
                          </label>
                          <label className="mt-2 flex items-start gap-2 text-xs text-slate-700">
                            <input type="checkbox" checked={Boolean(hands.full_access || hands.set_google_ids)} disabled={Boolean(hands.full_access)} onChange={(e) => setHands({ ...hands, set_google_ids: e.target.checked })} className="mt-0.5" data-bot-power-set-google-ids />
                            <span>
                              <span className="font-medium">Save Google customer ids.</span> Saves a Google Ads or Local Services customer id on a client, the same columns the Google page writes. It does not call Google. Full access turns this on. A Local Services id is put back by asking again with the previous id.
                            </span>
                          </label>
                          <label className="mt-2 flex items-start gap-2 text-xs text-slate-700">
                            <input type="checkbox" checked={Boolean(hands.full_access || hands.edit_landing_pages)} disabled={Boolean(hands.full_access)} onChange={(e) => setHands({ ...hands, edit_landing_pages: e.target.checked })} className="mt-0.5" data-bot-power-edit-landing-pages />
                            <span>
                              <span className="font-medium">Edit landing pages.</span> Adds and edits a client’s landing pages, the same rows as Content &gt; Landing pages. It does not delete one. Full access turns this on. Put a change back by asking again, or a person removes an added page.
                            </span>
                          </label>
                          <label className="mt-2 flex items-start gap-2 text-xs text-slate-700">
                            <input type="checkbox" checked={hands.drop_videos === false ? false : Boolean(hands.full_access || hands.drop_videos)} onChange={(e) => setHands({ ...hands, drop_videos: e.target.checked })} className="mt-0.5" data-bot-power-drop-videos />
                            <span>
                              <span className="font-medium">Drop videos.</span> A finished MP4 lands on the Content page the same way a person drops one. The sweep sends it to Meta and the words are written. This does not publish it. Full access turns this on. An explicit off on the key overrides full access. Put it back before it is published.
                            </span>
                          </label>
                          <label className="mt-2 flex items-start gap-2 text-xs text-slate-700">
                            <input type="checkbox" checked={Boolean(hands.read_full_ein)} onChange={(e) => setHands({ ...hands, read_full_ein: e.target.checked })} className="mt-0.5" data-bot-power-read-full-ein />
                            <span>
                              <span className="font-medium">See full EIN (A2P prep).</span> The full federal tax ID from the GoHighLevel setup form, and only when the Bot also passes a2p_prep. The last 4 digits are readable without this. A full read is written down and cannot be put back. Full access does not turn this on. It has to be ticked on this key.
                            </span>
                          </label>
                          <label className="mt-2 flex items-start gap-2 text-xs text-slate-700">
                            <input type="checkbox" checked={Boolean(hands.run_meta_ads)} onChange={(e) => setHands({ ...hands, run_meta_ads: e.target.checked })} className="mt-0.5" data-bot-power-run-meta-ads />
                            <span>
                              <span className="font-medium">Run Meta ads.</span> On a client with full Meta reins, this key may approve a static it dropped, publish it, create a paused lead ad set, and pause or turn on an ad or ad set. It cannot raise a budget or delete anything. Full access does not turn this on. It has to be ticked on this key. A new client starts with full Meta reins on. An admin can turn that off for one client. The Bot door cannot.
                            </span>
                          </label>
                          <div className="mt-2 grid gap-2 sm:grid-cols-3">
                            <label className="block text-xs text-slate-600">
                              Most a new ad set may spend a day ($)
                              <input type="number" min="1" max="500" value={hands.max_adset_budget} onChange={(e) => setHands({ ...hands, max_adset_budget: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" data-bot-power-adset-budget />
                            </label>
                            <label className="block text-xs text-slate-600">
                              New ad sets per client a week
                              <input type="number" min="1" max="20" value={hands.max_adsets_week} onChange={(e) => setHands({ ...hands, max_adsets_week: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" data-bot-power-adset-week />
                            </label>
                          </div>
                          <Button size="sm" className="mt-2" disabled={busy === `powers-${k.id}`} onClick={savePowers} data-bot-powers-save>
                            {busy === `powers-${k.id}` ? 'Saving…' : 'Save these'}
                          </Button>
                          {error && <p className="mt-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p>}
                        </div>
                      )}
                      {k.can_act && k.can_act_by && <p className="mt-2 text-xs text-slate-500">Turned on by {k.can_act_by}, {when(k.can_act_at)}.</p>}
                    </div>
                  )}
                  {wake?.id === k.id && (
                    <div className="w-full rounded-lg bg-slate-50 p-3" data-bot-wake>
                      <p className="text-xs text-slate-600">
                        When a client&rsquo;s 90-day roadmap is ready, the CRM calls this address so the Bot starts its roadmap job at once and does not wait for its schedule. In the Bot, make the routine startable by a web call and paste the address and key it gives you. The call says which client and nothing else. Leave the address empty to stop.
                      </p>
                      <div className="mt-2 grid gap-2 sm:grid-cols-2">
                        <input value={wake.url} onChange={(e) => setWake({ ...wake, url: e.target.value })} placeholder="https://… the routine's web address" className="rounded-lg border border-slate-300 px-3 py-2 text-sm" data-bot-wake-url />
                        <input value={wake.secret} onChange={(e) => setWake({ ...wake, secret: e.target.value })} placeholder={k.wake_url ? 'Its key (type it again to keep it)' : 'Its key, if it has one'} type="password" autoComplete="off" className="rounded-lg border border-slate-300 px-3 py-2 text-sm" data-bot-wake-key />
                      </div>
                      <p className="mt-1 text-xs text-slate-500">The key is kept where nobody can read it back, so saving with the key box empty sends the call with no key.</p>
                      <div className="mt-2 flex gap-2">
                        <Button size="sm" disabled={busy === `wake-${k.id}`} onClick={saveWake} data-bot-wake-save>
                          {busy === `wake-${k.id}` ? 'Saving…' : 'Save'}
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setWake(null)}>
                          Cancel
                        </Button>
                      </div>
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        )}
        <form onSubmit={make} className="flex flex-wrap items-end gap-2">
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-600">New key for</span>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ads Bot" className="w-56 rounded-lg border border-slate-300 px-3 py-2 text-sm" data-bot-key-name />
          </label>
          <Button type="submit" size="sm" disabled={busy === 'make'}>
            {busy === 'make' ? 'Making…' : 'Make a key'}
          </Button>
        </form>
      </div>

      {/* THE GROK API: the CRM asks Grok itself, with the agency's own key. */}
      <div className="mb-5 border-t border-slate-200 pt-4" data-grok-api>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-semibold text-slate-900">Grok API</p>
          <Button size="sm" variant="outline" disabled={busy === 'grok'} onClick={checkGrok} data-grok-check>
            {busy === 'grok' ? 'Checking…' : 'Check the connection'}
          </Button>
        </div>
        <p className="mt-1 text-sm text-slate-600">
          With your xAI key saved, the CRM asks Grok who should do each step of a new 90-day roadmap and puts the tasks on the Tasks tab, the moment the roadmap is emailed. No Bot to set up. The key goes in Supabase, under Edge Functions, Secrets, as XAI_API_KEY. Never paste it here or in a message.
        </p>
        {grok && (
          <p className={`mt-2 rounded-lg px-3 py-2 text-sm ${grok.connected ? 'border border-green-200 bg-green-50 text-green-800' : 'border border-amber-200 bg-amber-50 text-amber-900'}`} data-grok-status={grok.connected ? 'connected' : 'not'}>
            {grok.say}
          </p>
        )}
      </div>

      {/* HOW TO CONNECT ONE */}
      <details className="mb-5 border-t border-slate-200 pt-4" data-bot-connect>
        <summary className="cursor-pointer text-sm font-semibold text-slate-900">Connect a Bot</summary>
        <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm text-slate-700">
          <li>Make a key above and copy it.</li>
          <li>In the Bot, save the key as a secret named WC_CRM_KEY (its vault or saved secrets, not a message).</li>
          <li>Give the Bot its job: copy the text below into a new skill, and run it once while you watch.</li>
          <li>Put it on a schedule (a routine), for example every morning at 7:30.</li>
          <li>Each morning, say yes or no to what it proposed, here.</li>
          <li>To have it make changes without waiting for you: press &ldquo;Let it act on its own&rdquo; on its key above and set its limits.</li>
          <li>To have it publish what the team drops in: give it the launch job at the bottom.</li>
          <li>For roadmaps: give it the second job below too. It reads each new 90-day roadmap and hands the steps out to the team as tasks. To have it start the moment a roadmap is ready, add a wake address on its key above.</li>
        </ol>
        <p className="mt-3 text-xs font-medium text-slate-600">The door</p>
        <p className="break-all rounded bg-slate-50 px-2 py-1.5 font-mono text-xs text-slate-800" data-bot-door-url>
          {url || 'The Supabase address is not set in this build.'}
        </p>
        <div className="mt-3 flex items-center justify-between gap-2">
          <p className="text-xs font-medium text-slate-600">The job, to paste into the Bot</p>
          <Button size="sm" variant="outline" onClick={() => copy('job', job)}>
            {copied === 'job' ? '✓ Copied' : 'Copy the job'}
          </Button>
        </div>
        <pre className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap rounded bg-slate-50 p-3 text-xs leading-relaxed text-slate-800" data-bot-job>
          {job}
        </pre>
        <div className="mt-3 flex items-center justify-between gap-2">
          <p className="text-xs font-medium text-slate-600">The roadmap job: read each new 90-day roadmap and hand out its steps</p>
          <Button size="sm" variant="outline" onClick={() => copy('roadmap-job', roadmapJob)} data-bot-roadmap-job-copy>
            {copied === 'roadmap-job' ? '✓ Copied' : 'Copy the job'}
          </Button>
        </div>
        <pre className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap rounded bg-slate-50 p-3 text-xs leading-relaxed text-slate-800" data-bot-roadmap-job>
          {roadmapJob}
        </pre>
        <div className="mt-3 flex items-center justify-between gap-2">
          <p className="text-xs font-medium text-slate-600">The launch job: publish what the team dropped in</p>
          <Button size="sm" variant="outline" onClick={() => copy('launch-job', launchJob)} data-bot-launch-job-copy>
            {copied === 'launch-job' ? '✓ Copied' : 'Copy the job'}
          </Button>
        </div>
        <pre className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap rounded bg-slate-50 p-3 text-xs leading-relaxed text-slate-800" data-bot-launch-job>
          {launchJob}
        </pre>
      </details>

      {/* WHAT THEY DID */}
      <div className="border-t border-slate-200 pt-4" data-bot-runs>
        <p className="mb-2 text-sm font-semibold text-slate-900">What they did</p>
        {runs.length === 0 ? (
          <p className="text-sm text-slate-500">No runs reported yet.</p>
        ) : (
          <ul className="divide-y divide-slate-200">
            {runs.map((r) => (
              <li key={r.id} className="py-2">
                <p className="text-sm font-medium text-slate-900">
                  {r.job} <span className="font-normal text-slate-500">· {r.bot} · {when(r.created_at)}</span>
                </p>
                <p className="whitespace-pre-line text-sm text-slate-600">{r.summary}</p>
                {r.numbers && Object.keys(r.numbers).length > 0 && (
                  <p className="mt-0.5 text-xs text-slate-500">
                    {Object.entries(r.numbers)
                      .map(([k, v]) => `${k.replace(/_/g, ' ')}: ${v}`)
                      .join(' · ')}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  )
}
