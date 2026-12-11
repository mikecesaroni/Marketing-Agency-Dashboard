import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import Layout from '../components/Layout'
import UnmappedAccountsPanel from '../components/UnmappedAccountsPanel'
import MonthlyReportsPanel from '../components/MonthlyReportsPanel'
import WeeklyReportsPanel from '../components/WeeklyReportsPanel'
import ClientDashboardsPanel from '../components/ClientDashboardsPanel'
import GoogleAdsIdInput from '../components/GoogleAdsIdInput'
import { dashedId, explainSyncError, isAccessError } from '../lib/googleAdsId'
import { ourBusinessRows } from '../lib/ourBusinesses'
import { fetchAdRowsForRange, formatDate, getMonday, isLive, money } from '../lib/queries'
import { fetchAllRows } from '../lib/pagedQuery'
import { callTapsByClient } from '../lib/metaContacts'
import { buildDailySeries, daysAgo, pctChange, totals as sumSeries } from '../lib/dailySeries'
import ChannelDailyChart from '../components/reports/ChannelDailyChart'
import { ChannelDot, DTable, DTd, DTh, DTr, DarkButton, Delta, Eyebrow, MixBar, Panel, SectionTitle, Segmented, Sparkline } from '../components/reports/kit'
import { CHANNELS, GOOGLE_PARTS, channelMix, compactMoney, mergeDaily, rangeLabel } from '../lib/channels'
import { dailyRows as googleDailyRows, inRange, kpis as googleKpis } from '../lib/googleSearchReport'
import { budgetText, isLsaCampaign, leadsInRange, lsaDailyRows, lsaKpis } from '../lib/lsaReport'
import { pplByClient, pplWho } from '../lib/googleSplit'
import { handWeeksWithoutSync } from '../lib/lsaWeeks'
import { runMetaSync, summariseSync } from '../lib/metaSync'
import { supabase } from '../lib/supabaseClient'

/**
 * Every channel, every client, over time. The "how are we doing" page.
 *
 * Top to bottom: all channels blended, each channel on its own card, the
 * daily split between Meta and Google, and every client with their channel
 * split. Meta and Google Ads each have a full page of their own; their cards
 * are the door.
 *
 * Meta comes from ad_daily (per ad, so Live ads can be filtered on status),
 * Google from google_campaign_daily. Google is ONE card with two parts
 * (2026-11-17: "make it so Google is all one and we can see search ad data
 * and pay per lead data"): Search, every campaign but Local Services, and
 * pay per lead, the Local Services campaigns in that same table (Google
 * moved LSA into Google Ads as Performance Max with pay-per-lead goals) with
 * the leads themselves from lsa_leads, counted the way the pay-per-lead
 * report counts them, plus weeks logged by hand for clients not connected.
 * Our own businesses are kept out of every total and shown on their own at
 * the bottom.
 */
const SCOPES = [
  { value: 'live', label: 'Live ads' },
  { value: 'all', label: 'All ads' },
]

const RANGES = [
  { value: 7, label: '7d' },
  { value: 14, label: '14d' },
  { value: 30, label: '30d' },
  { value: 90, label: '90d' },
]

// Leads first and by default (asked for 2026-09-29), to match the headline.
const STACK_METRICS = [
  { value: 'leads', label: 'Leads', format: (v) => String(Math.round(v * 10) / 10), axis: (v) => String(v) },
  { value: 'spend', label: 'Spend', format: (v) => money(v), axis: (v) => compactMoney(v) },
]

const cplText = (v) => (v > 0 ? `$${v.toFixed(2)}` : '—')


export default function ReportsPage() {
  const navigate = useNavigate()
  const [adRows, setAdRows] = useState([])
  const [googleRows, setGoogleRows] = useState([])
  const [lsaRows, setLsaRows] = useState([])
  // The pay-per-lead leads themselves, and who is set up for pay per lead.
  const [pplLeads, setPplLeads] = useState([])
  const [lsaClients, setLsaClients] = useState([])
  // Our own businesses (is_internal), for the My businesses rows. Their
  // numbers are in every total on this page since 2026-11-19 ("on the live
  // KPIs make it part of the total numbers"); the rows stay for the Google
  // Ads connect box.
  const [ourClients, setOurClients] = useState([])
  const [scope, setScope] = useState('live')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [days, setDays] = useState(30)
  const [stackKey, setStackKey] = useState('leads')
  const [syncing, setSyncing] = useState(false)
  const [syncResult, setSyncResult] = useState('')
  // Call taps for every day on file. Separate from the range above, and not
  // added into leads: cost per lead stays spend / leads.
  const [tapRows, setTapRows] = useState([])

  const windowStart = daysAgo(days - 1)
  const prevStart = daysAgo(days * 2 - 1)
  const prevEnd = daysAgo(days)

  // Twice the range, so every number has the window before it to compare
  // with. Google and LSA fail soft: a missing table must not blank Meta.
  const load = async () => {
    const since = daysAgo(days * 2 - 1)
    const [meta, google, lsa, ours, leadRows, setUp] = await Promise.all([
      fetchAdRowsForRange(since),
      supabase
        .from('google_campaign_daily')
        .select('client_id, date, cost, conversions, clicks, impressions, conversion_value, campaign_type, campaign_name, clients(name, is_internal, archived)')
        .gte('date', since)
        .then(({ data }) => data || [], () => []),
      supabase
        .from('weekly_kpis')
        .select('client_id, week_of, ad_spend, leads, clients(name, is_internal, archived)')
        .eq('channel', 'LSA')
        .gte('week_of', formatDate(getMonday(new Date(`${since}T00:00:00`))))
        .then(({ data }) => data || [], () => []),
      // Our own businesses, as rows of their own (src/lib/ourBusinesses.js):
      // the connect box for Google Ads lives on the row, so a business with
      // nothing spent yet still has to be there.
      supabase
        .from('clients')
        .select('id, name, is_internal, archived, meta_ad_account_id, google_ads_customer_id, google_ads_sync_error')
        .eq('is_internal', true)
        .eq('archived', false)
        .order('name')
        .then(({ data }) => data || [], () => []),
      // Each pay-per-lead lead Google reported (a call, a message, a
      // booking), so the card counts leads the way the pay-per-lead report
      // does, charged ones included.
      supabase
        .from('lsa_leads')
        .select('client_id, created_date, lead_charged, credit_state, lead_status, lead_type, clients(name, is_internal, archived)')
        .gte('created_date', since)
        .then(({ data }) => data || [], () => []),
      // Who is set up for pay per lead, spending or not: the campaigns the
      // sync found (lsa_campaigns) and the clients marked LSA live.
      supabase
        .from('clients')
        .select('id, name, is_internal, archived, paused_at, lsa_active, lsa_campaigns')
        .eq('archived', false)
        .or('lsa_active.eq.true,lsa_campaigns.not.is.null')
        .then(({ data }) => data || [], () => []),
    ])
    setAdRows(meta)
    setGoogleRows(google)
    setLsaRows(lsa)
    setOurClients(ours)
    setPplLeads(leadRows)
    setLsaClients(setUp)
  }

  useEffect(() => {
    let cancelled = false
    fetchAllRows(() =>
      supabase
        .from('ad_daily')
        .select('id, client_id, date, spend, contacts')
        .order('date', { ascending: true })
        .order('id', { ascending: true })
    )
      .then((rows) => { if (!cancelled) setTapRows(rows) })
      .catch(() => { if (!cancelled) setTapRows([]) })
    return () => { cancelled = true }
  }, [])

  useEffect(() => {
    setLoading(true)
    load()
      .then(() => setError(''))
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [days])

  const handleSync = async () => {
    setSyncing(true)
    setSyncResult('')
    setError('')
    try {
      setSyncResult(summariseSync(await runMetaSync()))
      await load()
    } catch (err) {
      setError(err.message)
    } finally {
      setSyncing(false)
    }
  }

  // ---- Meta ---------------------------------------------------------------
  const scopedRows = useMemo(
    () => (scope === 'live' ? adRows.filter((r) => isLive(r.effective_status)) : adRows),
    [adRows, scope]
  )
  // Every business, our own included (2026-11-19). They were left out of
  // every total here until then.
  const clientMeta = scopedRows
  const metaNowRows = useMemo(() => clientMeta.filter((r) => r.date >= windowStart), [clientMeta, windowStart])
  const metaPrevRows = useMemo(() => clientMeta.filter((r) => r.date >= prevStart && r.date <= prevEnd), [clientMeta, prevStart, prevEnd])
  const metaDaily = useMemo(() => buildDailySeries(metaNowRows, windowStart, daysAgo(0)), [metaNowRows, windowStart])
  const metaPrevDaily = useMemo(() => buildDailySeries(metaPrevRows, prevStart, prevEnd), [metaPrevRows, prevStart, prevEnd])
  const meta = useMemo(() => sumSeries(metaDaily), [metaDaily])
  const metaBefore = useMemo(() => sumSeries(metaPrevDaily), [metaPrevDaily])

  // ---- Google -------------------------------------------------------------
  // The Local Services campaigns in the same table are LSA, not Google
  // Search: they go to the LSA card (since 2026-11-12), the rest stays here.
  const clientGoogleAll = useMemo(() => googleRows.filter((r) => !r.clients?.archived), [googleRows])
  const clientGoogle = useMemo(() => clientGoogleAll.filter((r) => !isLsaCampaign(r.campaign_type, r.campaign_name)), [clientGoogleAll])
  const clientLsaSynced = useMemo(() => clientGoogleAll.filter((r) => isLsaCampaign(r.campaign_type, r.campaign_name)), [clientGoogleAll])
  const googleNowRows = useMemo(() => inRange(clientGoogle, windowStart), [clientGoogle, windowStart])
  const googlePrevRows = useMemo(() => inRange(clientGoogle, prevStart, prevEnd), [clientGoogle, prevStart, prevEnd])
  const googleDaily = useMemo(() => buildDailySeries(googleDailyRows(googleNowRows), windowStart, daysAgo(0)), [googleNowRows, windowStart])
  const google = useMemo(() => googleKpis(googleNowRows), [googleNowRows])
  const googleBefore = useMemo(() => googleKpis(googlePrevRows), [googlePrevRows])

  // ---- Google pay per lead: synced campaigns and their leads, plus a ------
  // hand-logged week only when that week has no synced Local Services.
  // Channel 'LSA Synced' is the weekly line for the client page. It is the
  // same spend as these campaign days, so it is not added here.
  const windowMonday = formatDate(getMonday(new Date(`${windowStart}T00:00:00`)))
  const clientLeads = useMemo(() => pplLeads.filter((l) => !l.clients?.archived), [pplLeads])
  const clientLsa = useMemo(
    () => handWeeksWithoutSync(lsaRows.filter((r) => !r.clients?.archived), clientLsaSynced, clientLeads),
    [lsaRows, clientLsaSynced, clientLeads],
  )
  const lsaNowRows = useMemo(() => inRange(clientLsaSynced, windowStart), [clientLsaSynced, windowStart])
  const lsaPrevRows = useMemo(() => inRange(clientLsaSynced, prevStart, prevEnd), [clientLsaSynced, prevStart, prevEnd])
  const leadsNow = useMemo(() => leadsInRange(clientLeads, windowStart), [clientLeads, windowStart])
  const leadsPrev = useMemo(() => leadsInRange(clientLeads, prevStart, prevEnd), [clientLeads, prevStart, prevEnd])
  // Spend from the campaigns, leads from the lead rows: the pay-per-lead
  // report's own daily rows, so the two pages agree day for day.
  const lsaDaily = useMemo(() => buildDailySeries(lsaDailyRows(lsaNowRows, leadsNow), windowStart, daysAgo(0)), [lsaNowRows, leadsNow, windowStart])
  // The pay-per-lead report's KPIs (leads, charged, cost per charged lead)
  // plus the hand-logged weeks.
  const lsaSum = (dayRows, leadRows, weekRows) => {
    const k = lsaKpis(dayRows, leadRows)
    const spend = k.spend + weekRows.reduce((s, r) => s + Number(r.ad_spend || 0), 0)
    const leads = k.leads + weekRows.reduce((s, r) => s + Number(r.leads || 0), 0)
    return { spend, leads, charged: k.charged, cpcl: k.cpcl, fromLeadRows: k.fromLeadRows, cpl: leads > 0 ? spend / leads : 0 }
  }
  const lsa = useMemo(() => lsaSum(lsaNowRows, leadsNow, clientLsa.filter((r) => r.week_of >= windowMonday)), [lsaNowRows, leadsNow, clientLsa, windowMonday])
  const lsaBefore = useMemo(() => lsaSum(lsaPrevRows, leadsPrev, clientLsa.filter((r) => r.week_of < windowMonday)), [lsaPrevRows, leadsPrev, clientLsa, windowMonday])
  // Google as one: Search and pay per lead together.
  const googleAll = { spend: google.spend + lsa.spend, leads: google.leads + lsa.leads }
  googleAll.cpl = googleAll.leads > 0 ? googleAll.spend / googleAll.leads : 0
  const googleAllBefore = { spend: googleBefore.spend + lsaBefore.spend, leads: googleBefore.leads + lsaBefore.leads }
  googleAllBefore.cpl = googleAllBefore.leads > 0 ? googleAllBefore.spend / googleAllBefore.leads : 0
  // Who runs pay per lead, who is set up and quiet, who is still to connect.
  const who = useMemo(
    () => pplWho({ clients: lsaClients, campaignRows: lsaNowRows, handRows: clientLsa.filter((r) => r.week_of >= windowMonday) }),
    [lsaClients, lsaNowRows, clientLsa, windowMonday]
  )

  // ---- All channels -------------------------------------------------------
  const all = {
    spend: meta.spend + google.spend + lsa.spend,
    leads: meta.leads + google.leads + lsa.leads,
  }
  all.cpl = all.leads > 0 ? all.spend / all.leads : 0
  const allBefore = {
    spend: metaBefore.spend + googleBefore.spend + lsaBefore.spend,
    leads: metaBefore.leads + googleBefore.leads + lsaBefore.leads,
  }
  allBefore.cpl = allBefore.leads > 0 ? allBefore.spend / allBefore.leads : 0
  const spendMix = channelMix({ meta: meta.spend, google: google.spend, lsa: lsa.spend })
  const leadMix = channelMix({ meta: meta.leads, google: google.leads, lsa: lsa.leads })
  const cplBy = [
    { key: 'meta', cpl: meta.leads > 0 ? meta.spend / meta.leads : 0 },
    { key: 'google', cpl: google.cpl },
    { key: 'lsa', cpl: lsa.leads > 0 ? lsa.spend / lsa.leads : 0 },
  ].filter((c) => c.cpl > 0)
  const cplMax = Math.max(...cplBy.map((c) => c.cpl), 1)
  // Meta, Google Search and Google pay per lead, stacked by day.
  const stacked = useMemo(() => mergeDaily(metaDaily, googleDaily, stackKey, lsaDaily), [metaDaily, googleDaily, stackKey, lsaDaily])
  const stackMetric = STACK_METRICS.find((m) => m.value === stackKey)

  // ---- Every client, every channel ----------------------------------------
  // A client's row opens their ad page on the channel that carried the most
  // spend in this range, with the same range; the switch there flips it.
  const adsLink = (r) => `/reports/client/${r.id}?channel=${r.google + r.lsa > r.meta ? 'google' : 'meta'}&days=${days}`
  const today = daysAgo(0)
  const tapsByClient = useMemo(() => callTapsByClient(tapRows, today), [tapRows, today])
  const clientTable = useMemo(() => {
    const by = new Map()
    const row = (id, name) => {
      if (!by.has(id)) by.set(id, { id, name, meta: 0, google: 0, lsa: 0, leads: 0 })
      return by.get(id)
    }
    for (const r of metaNowRows) {
      const x = row(r.client_id, r.clients?.name || 'Unknown')
      x.meta += Number(r.spend) || 0
      x.leads += Number(r.leads) || 0
    }
    for (const r of googleNowRows) {
      const x = row(r.client_id, r.clients?.name || 'Unknown')
      x.google += Number(r.cost) || 0
      x.leads += Number(r.conversions) || 0
    }
    // Pay per lead: spend from the campaigns, leads from the lead rows where
    // the client has any, as the pay-per-lead report counts them.
    for (const [id, p] of pplByClient({ campaignRows: lsaNowRows, leadRows: leadsNow })) {
      const x = row(id, p.name)
      x.lsa += p.spend
      x.leads += p.leads
    }
    for (const r of clientLsa.filter((k) => k.week_of >= windowMonday)) {
      const x = row(r.client_id, r.clients?.name || 'Unknown')
      x.lsa += Number(r.ad_spend) || 0
      x.leads += Number(r.leads) || 0
    }
    return [...by.values()]
      .map((r) => {
        const spend = r.meta + r.google + r.lsa
        const taps = tapsByClient.get(r.id)
        return {
          ...r,
          spend,
          leads: Math.round(r.leads * 10) / 10,
          cpl: r.leads > 0 ? spend / r.leads : 0,
          taps7: taps?.last7.contacts || 0,
          tapCost7: taps?.last7.cost || 0,
          tapsAll: taps?.allTime.contacts || 0,
          tapCostAll: taps?.allTime.cost || 0,
        }
      })
      .filter((r) => r.spend > 0 || r.leads > 0)
      .sort((a, b) => b.spend - a.spend || a.name.localeCompare(b.name))
  }, [metaNowRows, googleNowRows, lsaNowRows, leadsNow, clientLsa, windowMonday, tapsByClient])
  const topSpend = Math.max(...clientTable.map((r) => r.spend), 1)

  // Our own businesses on their own: Meta and Google, with the Google Ads
  // connect box on the row (there is no client card to reach them from).
  // The same numbers are in the totals and the client table above.
  const internalRows = useMemo(() => ourBusinessRows({ clients: ourClients, metaRows: scopedRows, googleRows, windowStart }), [ourClients, scopedRows, googleRows, windowStart])

  const actions = (
    <div className="flex min-w-0 max-w-full items-center gap-2 overflow-x-auto pb-1">
      <DarkButton onClick={handleSync} disabled={syncing}>{syncing ? 'Syncing…' : '↻ Sync Meta'}</DarkButton>
      <Segmented options={SCOPES} value={scope} onChange={setScope} />
      <Segmented options={RANGES} value={days} onChange={setDays} />
    </div>
  )

  const channelCards = [
    {
      key: 'meta',
      spend: meta.spend,
      leads: meta.leads,
      cpl: meta.cpl,
      delta: pctChange(meta.spend, metaBefore.spend),
      spark: metaDaily.map((d) => d.spend),
      to: '/reports/meta',
      cta: 'Open full report →',
      note: scope === 'live' ? 'Live ads only · every client, ad, placement' : 'All ads · every client, ad, placement',
    },
  ]
  // Google, one card: the total, then Search and pay per lead side by side.
  const googleCard = {
    total: googleAll,
    delta: pctChange(googleAll.spend, googleAllBefore.spend),
    spark: googleDaily.map((d, i) => d.spend + (lsaDaily[i]?.spend || 0)),
    search: { ...google, delta: pctChange(google.spend, googleBefore.spend) },
    ppl: { ...lsa, delta: pctChange(lsa.spend, lsaBefore.spend) },
    who,
  }

  return (
    <Layout
      tone="dark"
      title="Performance"
      subtitle={`Last ${days} days · every channel · ${money(all.spend)} spend · ${Math.round(all.leads)} leads`}
      actions={actions}
    >
      {error && <div className="mb-4 rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-200">Error: {error}</div>}
      {syncResult && <div className="mb-4 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-sm text-emerald-200">{syncResult}</div>}

      {/* THREE DOORS (2026-11-16): "3 clear distinct big buttons where we can
          click Meta, Google Search ads, or Google pay per lead and it takes us
          to that KPI page. Make it so we can click the entire button." */}
      <nav aria-label="Open a channel's KPI page" className="mb-6 grid gap-3 sm:grid-cols-3" data-channel-doors>
        <ChannelDoor channel="meta" name="Meta Ads" to="/reports/meta" stats={loading ? null : meta} />
        <ChannelDoor channel="google" name="Google Search Ads" to="/reports/google-search" stats={loading ? null : google} />
        <ChannelDoor channel="lsa" name="Google Pay Per Lead" to="/reports/lsa" stats={loading ? null : lsa} />
      </nav>

      {loading ? (
        <div className="grid gap-4 md:grid-cols-3">
          {[0, 1, 2].map((i) => <div key={i} className="h-40 animate-pulse rounded-2xl bg-white/[0.04]" />)}
        </div>
      ) : (
        <div className="space-y-6">
          {/* ALL CHANNELS: leads first (asked for 2026-09-29), then spend and cost per lead, then how it splits. */}
          <div className="grid gap-4 lg:grid-cols-3">
            <Panel className="p-5 lg:col-span-2">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <Eyebrow>All channels · leads · last {days} days</Eyebrow>
                  <p className="mt-2 text-5xl font-semibold tracking-tight text-white md:text-6xl">
                    {Math.round(all.leads).toLocaleString('en-US')}
                    <span className="ml-2 text-2xl font-medium text-slate-400 md:text-3xl">{Math.round(all.leads) === 1 ? 'lead' : 'leads'}</span>
                  </p>
                  <p className="mt-1 text-xs text-slate-500">{rangeLabel(windowStart, daysAgo(0))}</p>
                  <Delta value={pctChange(all.leads, allBefore.leads)} />
                </div>
                <div className="grid grid-cols-2 gap-6 text-right">
                  <div>
                    <Eyebrow>Ad spend</Eyebrow>
                    <p className="mt-2 text-3xl font-semibold text-white">{money(all.spend)}</p>
                    <Delta value={pctChange(all.spend, allBefore.spend)} align="right" />
                  </div>
                  <div>
                    <Eyebrow>Blended cost / lead</Eyebrow>
                    <p className="mt-2 text-3xl font-semibold text-white">{cplText(all.cpl)}</p>
                    <Delta value={pctChange(all.cpl, allBefore.cpl)} lowerIsBetter align="right" />
                  </div>
                </div>
              </div>
              <div className="mt-6">
                <Eyebrow className="mb-2">Leads by channel</Eyebrow>
                <MixBar mix={leadMix} format={(v) => String(Math.round(v))} names={GOOGLE_PARTS} />
              </div>
            </Panel>

            <Panel className="p-5">
              <Eyebrow>Spend by channel</Eyebrow>
              <div className="mt-3">
                <MixBar mix={spendMix} format={money} names={GOOGLE_PARTS} />
              </div>
              <Eyebrow className="mb-2 mt-6">Cost per lead · lower is better</Eyebrow>
              {cplBy.length === 0 ? (
                <p className="text-sm text-slate-500">No leads in this range yet.</p>
              ) : (
                <ul className="space-y-2.5">
                  {cplBy.map((c) => (
                    <li key={c.key}>
                      <div className="mb-1 flex items-center justify-between text-xs">
                        <span className="flex items-center gap-1.5 text-slate-300"><ChannelDot channel={c.key} />{GOOGLE_PARTS[c.key] || CHANNELS[c.key].long}</span>
                        <span className="tabular-nums text-white">{cplText(c.cpl)}</span>
                      </div>
                      <div className="h-1.5 rounded-full bg-white/5">
                        <span className="block h-full rounded-full" style={{ width: `${(c.cpl / cplMax) * 100}%`, background: CHANNELS[c.key].color }} />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </div>

          {/* ONE CARD PER CHANNEL: Meta, and Google as one card with Search
              and pay per lead side by side (2026-11-17). */}
          <div className="grid gap-4 md:grid-cols-3">
            {channelCards.map((c) => {
              const body = (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2 text-sm font-semibold text-white">
                      <ChannelDot channel={c.key} size="md" />
                      {CHANNELS[c.key].long}
                    </span>
                    {c.cta && <span className="text-xs font-medium" style={{ color: CHANNELS[c.key].color }}>{c.cta}</span>}
                  </div>
                  <div className="mt-4 grid grid-cols-3 gap-2">
                    <Stat label="Spend" value={money(c.spend)} />
                    <Stat label="Leads" value={Math.round(c.leads)} />
                    <Stat label="Cost/lead" value={cplText(c.cpl)} />
                  </div>
                  <div className="mt-3">
                    {c.spark ? <Sparkline values={c.spark} channel={c.key} height={40} /> : <div className="h-10" />}
                  </div>
                  <div className="mt-2 flex items-center justify-between text-[11px]">
                    <span className="text-slate-500">{c.note}</span>
                    <Delta value={c.delta} compact />
                  </div>
                </>
              )
              if (c.to?.startsWith('/')) {
                return (
                  <Link key={c.key} to={c.to} className="block rounded-2xl transition hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2" style={{ '--tw-ring-color': CHANNELS[c.key].color }} aria-label={`${CHANNELS[c.key].long}: open full report`}>
                    <Panel channel={c.key} className="h-full p-5 transition hover:border-white/15">{body}</Panel>
                  </Link>
                )
              }
              if (c.to) {
                return (
                  <a key={c.key} href={c.to} className="block rounded-2xl transition hover:-translate-y-0.5">
                    <Panel channel={c.key} className="h-full p-5 transition hover:border-white/15">{body}</Panel>
                  </a>
                )
              }
              return <Panel key={c.key} channel={c.key} className="p-5">{body}</Panel>
            })}
            <GoogleCard card={googleCard} />
          </div>

          {/* THE DAILY SPLIT. */}
          <Panel className="p-5">
            <SectionTitle
              title={`${stackMetric.label} by day, by channel`}
              sub="Meta, Google Search and Google pay per lead stacked"
              right={<Segmented size="sm" options={STACK_METRICS} value={stackKey} onChange={setStackKey} />}
            />
            <ChannelDailyChart series={stacked} format={stackMetric.format} axis={stackMetric.axis} keys={['meta', 'google', 'lsa']} names={GOOGLE_PARTS} />
          </Panel>

          {/* EVERY CLIENT, EVERY CHANNEL. */}
          <section>
            <SectionTitle title="Every client" sub="Spend split by channel · biggest first · click a client for their ads · call taps are phone-button taps, last 7 days and all time, and are not leads" />
            {clientTable.length === 0 ? (
              <Panel className="p-8 text-center text-sm text-slate-500">No spend or leads from any channel in this range.</Panel>
            ) : (
              <DTable>
                <thead>
                  <tr>
                    <DTh>Client</DTh>
                    <DTh className="w-[28%]">Channel split</DTh>
                    <DTh numeric><span className="inline-flex items-center gap-1.5"><ChannelDot channel="meta" />Meta</span></DTh>
                    <DTh numeric><span className="inline-flex items-center gap-1.5"><ChannelDot channel="google" />Google Search</span></DTh>
                    <DTh numeric><span className="inline-flex items-center gap-1.5"><ChannelDot channel="lsa" />Pay per lead</span></DTh>
                    <DTh numeric>Total</DTh>
                    <DTh numeric>Leads</DTh>
                    <DTh numeric>Cost/lead</DTh>
                    <DTh numeric>Call taps · 7d</DTh>
                    <DTh numeric>Call taps · all</DTh>
                  </tr>
                </thead>
                <tbody>
                  {clientTable.map((r) => (
                    <DTr key={r.id} className="cursor-pointer" onClick={(e) => { if (!e.target.closest('a')) navigate(adsLink(r)) }}>
                      <DTd className="whitespace-nowrap">
                        <Link to={adsLink(r)} className="font-medium text-white hover:text-sky-300">{r.name}</Link>
                      </DTd>
                      <DTd>
                        {/* Bar length is the client's total against the
                            biggest client; the segments are its channels. */}
                        <div className="flex h-2 gap-[2px] overflow-hidden rounded-full bg-white/5" style={{ width: `${Math.max(6, (r.spend / topSpend) * 100)}%` }} title={`Meta ${money(r.meta)} · Google Search ${money(r.google)} · Google pay per lead ${money(r.lsa)}`}>
                          {['meta', 'google', 'lsa'].map((k) => r[k] > 0 && (
                            <span key={k} className="h-full first:rounded-l-full last:rounded-r-full" style={{ width: `${(r[k] / r.spend) * 100}%`, background: CHANNELS[k].color }} />
                          ))}
                        </div>
                      </DTd>
                      <DTd numeric muted={!r.meta}>{r.meta ? money(r.meta) : '—'}</DTd>
                      <DTd numeric muted={!r.google}>{r.google ? money(r.google) : '—'}</DTd>
                      <DTd numeric muted={!r.lsa}>{r.lsa ? money(r.lsa) : '—'}</DTd>
                      <DTd numeric className="font-semibold text-white">{money(r.spend)}</DTd>
                      <DTd numeric>{Math.round(r.leads * 10) / 10}</DTd>
                      <DTd numeric>{cplText(r.cpl)}</DTd>
                      <DTd numeric title="Meta phone-button taps in the last 7 days. Not leads. The small number is Meta spend divided by those taps.">
                        {r.taps7 || '—'}
                        {r.taps7 > 0 && r.tapCost7 > 0 ? <span className="block text-[10px] font-normal text-slate-500">{cplText(r.tapCost7)} each</span> : null}
                      </DTd>
                      <DTd numeric title="Meta phone-button taps for every day on file. Not leads." muted={!r.tapsAll}>
                        {r.tapsAll || '—'}
                        {r.tapsAll > 0 && r.tapCostAll > 0 ? <span className="block text-[10px] font-normal text-slate-500">{cplText(r.tapCostAll)} each</span> : null}
                      </DTd>
                    </DTr>
                  ))}
                </tbody>
              </DTable>
            )}
          </section>

          {internalRows.length > 0 && (
            <section data-our-businesses>
              <SectionTitle title="My businesses" sub="Our own · Meta, Google and Local Services · already counted in every total above · connect a Google Ads account on the row" />
              <DTable>
                <thead>
                  <tr>
                    <DTh>Business</DTh>
                    <DTh numeric>Meta spend</DTh>
                    <DTh numeric>Leads</DTh>
                    <DTh numeric>Cost/lead</DTh>
                    <DTh numeric>Google spend</DTh>
                    <DTh numeric>Leads</DTh>
                    <DTh numeric>Cost/lead</DTh>
                    <DTh numeric><span className="inline-flex items-center gap-1.5"><ChannelDot channel="lsa" />LSA spend</span></DTh>
                    <DTh numeric>Leads</DTh>
                    <DTh>Google Ads</DTh>
                  </tr>
                </thead>
                <tbody>
                  {internalRows.map((r) => (
                    <DTr key={r.id} data-our-business={r.name}>
                      <DTd className="whitespace-nowrap"><Link to={`/client/${r.id}#ad-performance`} className="font-medium text-white hover:text-sky-300">{r.name}</Link></DTd>
                      <DTd numeric>{money(r.metaSpend)}</DTd>
                      <DTd numeric>{r.metaLeads}</DTd>
                      <DTd numeric>{cplText(r.metaCpl)}</DTd>
                      <DTd numeric>{r.googleConnected ? money(r.googleSpend) : <span className="text-slate-600">not connected</span>}</DTd>
                      <DTd numeric>{r.googleConnected ? r.googleLeads : ''}</DTd>
                      <DTd numeric>{r.googleConnected ? cplText(r.googleCpl) : ''}</DTd>
                      {/* Local Services, from the same account: the Local
                          Services campaigns the nightly sync reads. */}
                      <DTd numeric muted={!r.lsaSpend}>{r.lsaSpend ? money(r.lsaSpend) : '—'}</DTd>
                      <DTd numeric muted={!r.lsaLeads}>{r.lsaSpend ? r.lsaLeads : ''}</DTd>
                      <DTd>
                        {/* The same box the Google Search report puts beside a
                            client still to connect: paste the customer ID,
                            it saves and syncs on the spot. A connected
                            business shows its ID and a link to its report;
                            one Google refuses keeps the box, with the reason. */}
                        {r.client && r.googleConnected && !isAccessError(r.googleError) ? (
                          <span className="whitespace-nowrap text-xs text-slate-300" data-google-connected>
                            {dashedId(r.googleId)} ·{' '}
                            <Link to={`/reports/google-search/${r.id}`} className="text-emerald-300 hover:underline">
                              Google report
                            </Link>
                          </span>
                        ) : r.client ? (
                          <div className="min-w-[14rem]">
                            <GoogleAdsIdInput client={r.client} onSaved={load} compact dark />
                            {r.googleError && <p className="mt-1 text-[11px] text-amber-300/90">{explainSyncError(r.googleError)}</p>}
                          </div>
                        ) : (
                          <span className="text-xs text-slate-600">loading</span>
                        )}
                      </DTd>
                    </DTr>
                  ))}
                </tbody>
              </DTable>
              <p className="mt-2 text-[11px] text-slate-500">
                Our own accounts, so no access request to send: read the customer ID off the top right of that Google Ads account (or off our manager account under Accounts) and paste it here.
                The nightly sync then reads it like any client's.
              </p>
            </section>
          )}

          {/* EACH CLIENT'S OWN DASHBOARD: the link to send them. */}
          <ClientDashboardsPanel />

          {/* HOUSEKEEPING: things to act on, not numbers. */}
          <section>
            <SectionTitle title="Housekeeping" sub="Unclaimed ad accounts, the weekly client reports and the monthly report log" />
            <UnmappedAccountsPanel />
            <WeeklyReportsPanel />
            <MonthlyReportsPanel />
          </section>
        </div>
      )}
    </Layout>
  )
}

function Stat({ label, value }) {
  return (
    <div>
      <p className="text-lg font-semibold text-white">{value}</p>
      <p className="text-[11px] text-slate-500">{label}</p>
    </div>
  )
}

/** A smaller number for the two halves of the Google card. */
function MiniStat({ label, value }) {
  return (
    <div>
      <p className="text-base font-semibold tabular-nums text-white">{value}</p>
      <p className="text-[10px] text-slate-500">{label}</p>
    </div>
  )
}

/**
 * Google as one channel (2026-11-17: "make it so Google is all one and we can
 * see search ad data and pay per lead data"). The total on top, then the two
 * parts side by side, each with its own report: Search (every campaign but
 * Local Services) and pay per lead (Local Services, which Google moved into
 * Google Ads as Performance Max with pay-per-lead goals). An empty pay-per-
 * lead half says who is set up, who is paused and who is still to connect,
 * never a row of zeros on its own.
 */
/**
 * A big button into one channel's KPI page. The whole button is the link,
 * in the channel's colour, with the range's spend and leads on it.
 */
function ChannelDoor({ channel, name, to, stats }) {
  const c = CHANNELS[channel]
  const leads = stats ? Math.round(stats.leads) : null
  return (
    <Link
      to={to}
      data-channel-door={channel}
      aria-label={`${name}: open its KPI page`}
      className="group flex min-h-[96px] items-center justify-between gap-4 rounded-2xl border-2 px-5 py-4 transition hover:-translate-y-0.5 hover:brightness-125 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-offset-[#070b14]"
      style={{ borderColor: c.color, background: c.soft, '--tw-ring-color': c.color }}
    >
      <span className="min-w-0">
        <span className="flex items-center gap-2.5 text-lg font-semibold tracking-tight text-white md:text-xl">
          <ChannelDot channel={channel} size="md" />
          <span className="truncate">{name}</span>
        </span>
        <span className="mt-1.5 block text-sm tabular-nums text-slate-300">
          {stats ? `${money(stats.spend)} spend · ${leads} ${leads === 1 ? 'lead' : 'leads'}` : 'Loading…'}
        </span>
      </span>
      <span
        aria-hidden="true"
        className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full text-xl font-semibold text-white transition group-hover:translate-x-1"
        style={{ background: c.color }}
      >
        →
      </span>
    </Link>
  )
}

function GoogleCard({ card }) {
  const { total, delta, spark, search, ppl, who } = card
  const pplEmpty = !(ppl.spend > 0) && !(ppl.leads > 0)
  const half = (channel) => ({ borderColor: CHANNELS[channel].ring, background: CHANNELS[channel].soft })
  return (
    <Panel channel="google" className="h-full p-5 md:col-span-2" data-google-card>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex items-center gap-2 text-sm font-semibold text-white">
          <ChannelDot channel="google" size="md" />
          Google Ads
          <span className="text-xs font-normal text-slate-500">Search and pay per lead</span>
        </span>
        <Link to="/reports/google-search" className="text-xs font-medium hover:underline" style={{ color: CHANNELS.google.color }}>
          Open Google Ads report →
        </Link>
      </div>
      <div className="mt-4 grid grid-cols-3 gap-2">
        <Stat label="Spend" value={money(total.spend)} />
        <Stat label="Leads" value={Math.round(total.leads)} />
        <Stat label="Cost/lead" value={cplText(total.cpl)} />
      </div>
      <div className="mt-3">
        <Sparkline values={spark} channel="google" height={36} />
      </div>
      <div className="mt-1 flex justify-end text-[11px]">
        <Delta value={delta} compact />
      </div>

      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <div className="rounded-xl border p-3" style={half('google')} data-google-part="search">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 text-xs font-semibold text-white">
              <ChannelDot channel="google" />
              Search ads
            </span>
            <Delta value={search.delta} compact />
          </div>
          <p className="mt-0.5 text-[10px] text-slate-500">Search, Performance Max and the rest, by keyword</p>
          <div className="mt-2 grid grid-cols-3 gap-2">
            <MiniStat label="Spend" value={money(search.spend)} />
            <MiniStat label="Leads" value={Math.round(search.leads)} />
            <MiniStat label="Cost/lead" value={cplText(search.cpl)} />
          </div>
          <Link to="/reports/google-search" className="mt-2 inline-block text-[11px] font-medium hover:underline" style={{ color: CHANNELS.google.color }}>
            Keywords and search terms →
          </Link>
        </div>

        <div className="rounded-xl border p-3" style={half('lsa')} data-google-part="pay-per-lead">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 text-xs font-semibold text-white">
              <ChannelDot channel="lsa" />
              Pay per lead
            </span>
            {!pplEmpty && <Delta value={ppl.delta} compact />}
          </div>
          <p className="mt-0.5 text-[10px] text-slate-500">Local Services, now inside Google Ads · billed per lead</p>
          {pplEmpty ? (
            <div className="mt-2 space-y-1 text-[11px] text-slate-400" data-ppl-empty>
              <p className="text-slate-300">No client ran pay per lead in this range.</p>
              {who.setUp.length > 0 && (
                <p>
                  Set up, not spending: <span className="text-slate-200">{who.setUp.map((s) => `${s.name}${s.paused ? ' (paused in Google)' : s.noBudget != null ? ` (budget ${budgetText(s.noBudget)}, set a real one)` : ''}`).join(', ')}</span>
                </p>
              )}
              {who.toConnect.length > 0 && (
                <p>
                  Marked LSA, not found in Google Ads yet: <span className="text-slate-200">{who.toConnect.join(', ')}</span>
                </p>
              )}
            </div>
          ) : (
            <>
              <div className="mt-2 grid grid-cols-4 gap-2">
                <MiniStat label="Spend" value={money(ppl.spend)} />
                <MiniStat label="Leads" value={Math.round(ppl.leads)} />
                <MiniStat label="Charged" value={ppl.fromLeadRows ? ppl.charged : '—'} />
                <MiniStat label={ppl.fromLeadRows ? 'Per charged lead' : 'Cost/lead'} value={cplText(ppl.fromLeadRows ? ppl.cpcl : ppl.cpl)} />
              </div>
              {who.running.length > 0 && <p className="mt-1.5 truncate text-[10px] text-slate-500" title={who.running.join(', ')}>Running: {who.running.join(', ')}</p>}
            </>
          )}
          <Link to="/reports/lsa" className="mt-2 inline-block text-[11px] font-medium hover:underline" style={{ color: CHANNELS.lsa.color }}>
            {pplEmpty ? 'Who is connected →' : 'Leads, charged and credited →'}
          </Link>
        </div>
      </div>
    </Panel>
  )
}

