import { useEffect, useState } from 'react'
import { ChannelDot, DarkButton, Panel, Pill, SectionTitle } from './reports/kit'
import { businessBook, businessLogSummary, growthWords } from '../lib/businessRevenue'
import { dashboardLink, money, newToken, revenueLogSummary } from '../lib/clientDashboard'
import { cleanPublicUrl, getPublicAppUrl, publicLink } from '../lib/publicSite'
import { CANONICAL_APP_URL } from '../lib/publicUrl'
import { portalPath } from '../lib/clientPortal'
import { contentMessage } from '../lib/clientContent'
import { onFoundation } from '../lib/clientTiers'
import { scorecardStatus } from '../lib/scorecard'
import { loadPublicAppUrl, savePublicAppUrl } from '../lib/publicSiteStore'
import { supabase } from '../lib/supabaseClient'

/**
 * A client's whole-business revenue for the last twelve finished months as
 * a row of little columns, oldest on the left. Shape only: the line beside
 * it carries the figure. A month they did not log is a faint mark, never a
 * column of nothing.
 */
function MiniBars({ series }) {
  const max = Math.max(1, ...series.map((v) => v || 0))
  const logged = series.filter((v) => v !== null).length
  return (
    <div className="mt-1.5 flex h-6 items-end gap-[2px]" role="img" aria-label={`Whole-business revenue, last 12 months: ${logged} logged`} data-business-mini>
      {series.map((v, i) =>
        v === null ? (
          <span key={i} className="h-[2px] w-1.5 rounded-full bg-white/15" />
        ) : (
          <span key={i} className="w-1.5 rounded-t-[2px]" style={{ height: `${Math.max(v > 0 ? 8 : 0, Math.round((v / max) * 100))}%`, minHeight: 2, background: '#0ea5e9' }} title={money(v)} />
        )
      )}
    </div>
  )
}

/**
 * The address every client link goes out on ("can we change the URL of
 * this CRM when we send out links"). Saved in app_settings; the dashboard,
 * report, approval, onboarding, scripts and videos links the CRM makes, and
 * the weekly report emails, carry it from then on. The domain itself has
 * to be added to the site in Netlify first; that is the one step this box
 * cannot do.
 */
function LinkAddressRow({ onChange }) {
  const [saved, setSaved] = useState(getPublicAppUrl())
  const [draft, setDraft] = useState(getPublicAppUrl())
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')

  useEffect(() => {
    loadPublicAppUrl()
      .then((v) => {
        setSaved(v)
        setDraft(v)
      })
      .catch(() => {})
  }, [])

  const save = async () => {
    setBusy(true)
    setNote('')
    try {
      const v = await savePublicAppUrl(draft)
      setSaved(v)
      setDraft(v)
      setEditing(false)
      setNote(v ? `Saved. Every link copied from now on starts with ${v}.` : `Cleared. Links use ${CANONICAL_APP_URL} until a domain is saved.`)
      onChange?.(v)
    } catch (err) {
      setNote(err.message)
    } finally {
      setBusy(false)
    }
  }
  const preview = cleanPublicUrl(draft)

  return (
    <Panel className="mb-3 p-4" data-link-address>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
        <span className="text-slate-400">Links go out on</span>
        {editing ? (
          <>
            <input
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && !busy && save()}
              placeholder="clients.yourdomain.com"
              aria-label="The address client links go out on"
              className="w-72 max-w-full rounded-lg border border-white/15 bg-white/[0.04] px-2.5 py-1.5 font-mono text-xs text-white placeholder:text-slate-600 focus:outline-none focus:ring-2 focus:ring-sky-400/60"
              data-link-address-input
            />
            <DarkButton onClick={save} disabled={busy}>
              {busy ? 'Saving…' : 'Save'}
            </DarkButton>
            <button
              type="button"
              onClick={() => {
                setDraft(saved)
                setEditing(false)
                setNote('')
              }}
              className="text-xs text-slate-400 hover:text-white"
            >
              Cancel
            </button>
            {draft.trim() && !preview && <span className="text-xs text-amber-300">Not a web address yet.</span>}
          </>
        ) : (
          <>
            <span className="font-mono text-xs text-white" data-link-address-value>
              {saved || CANONICAL_APP_URL}
            </span>
            {!saved && <span className="text-xs text-slate-500">(default, until a domain is saved)</span>}
            <DarkButton onClick={() => setEditing(true)}>{saved ? 'Change' : 'Use our own domain'}</DarkButton>
          </>
        )}
      </div>
      {note && <p className="mt-2 text-xs text-emerald-300" data-link-address-note>{note}</p>}
      <details className="mt-2 text-xs text-slate-500">
        <summary className="cursor-pointer hover:text-slate-300">How to put the links on our own domain</summary>
        <ol className="mt-2 list-decimal space-y-1 pl-5">
          <li>In Netlify, open this site, Domain management, add the domain (clients.yourdomain.com or the like) and point its DNS where Netlify says. Wait for the padlock.</li>
          <li>Open the domain in a browser: the CRM should load there too (it is the same site).</li>
          <li>Put the domain here and Save. Every link copied from then on, every onboarding message and every weekly report email uses it. Links already sent keep working on the old address.</li>
        </ol>
        <p className="mt-2">To make the new domain serve only the client pages (no CRM there at all), say so and the domain goes into the site’s edge rules as well.</p>
      </details>
    </Panel>
  )
}

/**
 * One card per client with their private dashboard link. Lives on the
 * Reports page. Open it, copy it, or make a new one (the old link stops
 * working, for when a link has gone somewhere it should not have).
 */
export default function ClientDashboardsPanel() {
  const [clients, setClients] = useState([])
  const [error, setError] = useState('')
  const [copied, setCopied] = useState('')
  const [confirmId, setConfirmId] = useState('')
  // What each client has logged on their dashboard's revenue tracker, by
  // client id. Empty until it loads, and the cards say nothing until then.
  const [revenue, setRevenue] = useState(null)
  // What each client has logged for the business as a whole, by client id:
  // the growth we are after. Empty until it loads.
  const [business, setBusiness] = useState(null)
  // Scorecard months by client, for the clients on The Foundation. null until read.
  const [scores, setScores] = useState(null)
  // Bumped when the link address changes, so the cards re-read their links.
  const [, setLinkBase] = useState('')
  // The owner's name from the onboarding form, by client id, for the
  // greeting on the content message.
  const [owners, setOwners] = useState({})

  useEffect(() => {
    supabase
      .from('clients')
      .select('id, name, archived, is_internal, paused_at, dashboard_token, meta_ad_account_id, google_ads_customer_id, foundation')
      .eq('archived', false)
      .eq('is_internal', false)
      .order('name')
      .then(({ data, error: err }) => {
        if (err) setError(err.message)
        else setClients(data || [])
      })
    supabase
      .from('client_revenue_months')
      .select('client_id, month, jobs, revenue')
      .then(({ data, error: err }) => {
        // A missing table (the migration not run yet) just leaves the cards
        // without the line; it is not worth an error across the panel.
        if (err) return
        const by = {}
        for (const r of data || []) (by[r.client_id] ||= []).push(r)
        setRevenue(by)
      })
    supabase
      .from('client_business_revenue')
      .select('client_id, month, revenue')
      .then(({ data, error: err }) => {
        if (err) return
        const by = {}
        for (const r of data || []) (by[r.client_id] ||= []).push(r)
        setBusiness(by)
      })
    // The scorecard months, for the clients on The Foundation.
    supabase
      .from('client_scorecard')
      .select('client_id, month, numbers, note')
      .then(({ data }) => {
        const by = {}
        for (const r of data || []) (by[r.client_id] ||= []).push(r)
        setScores(by)
      })
    supabase
      .from('onboarding_intake')
      .select('client_id, owner_name')
      .then(({ data }) => setOwners(Object.fromEntries((data || []).map((r) => [r.client_id, r.owner_name || '']))))
  }, [])

  const copy = async (c) => {
    const link = dashboardLink(c.dashboard_token)
    try {
      await navigator.clipboard.writeText(link)
    } catch {
      window.prompt('Copy this link', link)
    }
    setCopied(c.id)
    setTimeout(() => setCopied(''), 1800)
  }

  // The note that tells a client how to reach their Content tab and why to
  // post what is there, with their own link and first name filled in.
  const copyContentMessage = async (c) => {
    const text = contentMessage({ firstName: owners[c.id], url: publicLink(portalPath('videos', c.dashboard_token)) })
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      window.prompt('Copy this message', text)
    }
    setCopied(`msg:${c.id}`)
    setTimeout(() => setCopied(''), 1800)
  }

  // A missing token (a client added before the column existed) and a
  // replaced one are the same write.
  const setToken = async (c) => {
    const token = newToken()
    const { error: err } = await supabase.from('clients').update({ dashboard_token: token }).eq('id', c.id)
    if (err) {
      setError(err.message)
      return
    }
    setConfirmId('')
    setClients((cs) => cs.map((x) => (x.id === c.id ? { ...x, dashboard_token: token } : x)))
  }

  // Across the book: how many clients have logged anything, and how much.
  const logging = revenue ? clients.filter((c) => (revenue[c.id] || []).length > 0) : []
  const loggedTotal = logging.reduce((s, c) => s + revenueLogSummary(revenue[c.id]).revenue, 0)
  // And for the business as a whole: who logs it, and which way their newest month went.
  const book = business ? businessBook(clients.map((c) => businessLogSummary(business[c.id]))) : null

  return (
    <section data-client-dashboards>
      <SectionTitle title="Client dashboards" sub="One private link per client: every number, what it means, and a tracker where they log what each month's jobs were worth. Send it once; it stays live." />
      <LinkAddressRow onChange={setLinkBase} />
      {error && <p className="mb-3 text-sm text-rose-300">{error}</p>}
      {revenue && (
        <p className="mb-3 text-sm text-slate-300" data-revenue-logged-summary>
          {logging.length > 0
            ? `${logging.length} of ${clients.length} clients have logged revenue from their leads: ${money(loggedTotal)} so far.`
            : 'No client has logged revenue from their leads yet. Open a client’s dashboard on your next call and fill last month in with them: the tracker is on the page.'}
        </p>
      )}
      {book && (
        <p className="mb-3 text-sm text-slate-300" data-business-book>
          {book.logging > 0
            ? `${book.logging} of ${clients.length} clients log their whole-business revenue. Newest month: ${book.up} up, ${book.down} down${book.level ? `, ${book.level} level` : ''}.`
            : 'No client has logged their whole-business revenue yet. It is the first thing on their Revenue Tracking tab: one total a month, and the page draws their growth.'}
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {clients.map((c) => {
          const link = c.dashboard_token ? dashboardLink(c.dashboard_token) : ''
          return (
            <Panel key={c.id} className="p-4" data-dashboard-card={c.name}>
              <div className="flex items-start justify-between gap-2">
                <p className="font-semibold text-white">{c.name}</p>
                {c.paused_at && <Pill tone="warning">Paused</Pill>}
              </div>
              <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-300">
                {c.meta_ad_account_id && (
                  <span className="inline-flex items-center gap-1.5">
                    <ChannelDot channel="meta" />
                    Meta
                  </span>
                )}
                {c.google_ads_customer_id && (
                  <span className="inline-flex items-center gap-1.5">
                    <ChannelDot channel="google" />
                    Google
                  </span>
                )}
                {!c.meta_ad_account_id && !c.google_ads_customer_id && <span className="text-slate-500">{onFoundation(c) ? 'The Foundation: no ads' : 'No ad account linked yet'}</span>}
              </div>
              {onFoundation(c) &&
                scores &&
                (() => {
                  const s = scorecardStatus(scores[c.id])
                  return (
                    <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-300" data-scorecard-logged>
                      <span>Scorecard: {s.months > 0 ? `${s.months} ${s.months === 1 ? 'month' : 'months'} logged` : 'nothing logged yet'}</span>
                      {s.lastMonthLogged ? <Pill tone="success">{s.lastMonthLabel} in</Pill> : <Pill tone="warning">{s.lastMonthLabel} not logged</Pill>}
                    </div>
                  )
                })()}
              {revenue &&
                (() => {
                  const r = revenueLogSummary(revenue[c.id])
                  return r.months > 0 ? (
                    <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-300" data-revenue-logged>
                      <span>
                        <span className="font-semibold text-emerald-300">{money(r.revenue)}</span> logged over {r.months} {r.months === 1 ? 'month' : 'months'}
                      </span>
                      {r.lastMonthLogged ? <Pill tone="success">{r.lastMonthLabel} in</Pill> : <Pill tone="warning">{r.lastMonthLabel} not logged</Pill>}
                    </div>
                  ) : (
                    <p className="mt-2 text-xs text-slate-500" data-revenue-logged>
                      No revenue logged yet
                    </p>
                  )
                })()}
              {business &&
                (() => {
                  const b = businessLogSummary(business[c.id])
                  return b.months > 0 ? (
                    <div className="mt-2" data-business-logged>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-300">
                        <span>
                          Whole business: <span className="font-semibold text-white">{money(b.latest.revenue)}</span> in {b.latest.label}
                        </span>
                        {b.latest.change && b.latest.change.pct !== null && (
                          <Pill tone={b.latest.change.pct > 0 ? 'success' : b.latest.change.pct < 0 ? 'danger' : 'neutral'}>
                            {b.latest.change.pct > 0 ? '▲ ' : b.latest.change.pct < 0 ? '▼ ' : ''}
                            {growthWords(b.latest.change)}
                          </Pill>
                        )}
                        {!b.lastMonthLogged && <Pill tone="warning">{b.lastMonthLabel} not logged</Pill>}
                      </div>
                      <MiniBars series={b.series} />
                    </div>
                  ) : (
                    <p className="mt-1 text-xs text-slate-500" data-business-logged>
                      No whole-business revenue logged yet
                    </p>
                  )
                })()}
              {link ? (
                <p className="mt-3 truncate font-mono text-[11px] text-slate-500" title={link}>
                  {link}
                </p>
              ) : (
                <p className="mt-3 text-[11px] text-slate-500">No link yet.</p>
              )}
              <div className="mt-3 flex flex-wrap items-center gap-2">
                {link && (
                  <a href={link} target="_blank" rel="noreferrer" className="whitespace-nowrap rounded-xl bg-white px-3 py-1.5 text-sm font-medium text-slate-900 transition hover:bg-slate-200">
                    Open
                  </a>
                )}
                {link && <DarkButton onClick={() => copy(c)}>{copied === c.id ? '✓ Copied' : 'Copy link'}</DarkButton>}
                {link && (
                  <DarkButton onClick={() => copyContentMessage(c)} data-content-message>
                    {copied === `msg:${c.id}` ? '✓ Copied' : 'Copy content message'}
                  </DarkButton>
                )}
                {!link ? (
                  <DarkButton onClick={() => setToken(c)}>Make link</DarkButton>
                ) : confirmId === c.id ? (
                  <span className="flex flex-wrap items-center gap-2 text-xs text-amber-200">
                    The old link stops working.
                    <DarkButton onClick={() => setToken(c)} aria-label={`Make a new dashboard link for ${c.name}`}>
                      Yes, new link
                    </DarkButton>
                    <button type="button" onClick={() => setConfirmId('')} className="text-slate-400 hover:text-white">
                      Keep it
                    </button>
                  </span>
                ) : (
                  <DarkButton onClick={() => setConfirmId(c.id)} title="Replace the link; the old one stops working">
                    New link
                  </DarkButton>
                )}
              </div>
            </Panel>
          )
        })}
      </div>
    </section>
  )
}
