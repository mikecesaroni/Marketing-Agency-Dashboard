import { useEffect, useMemo, useState } from 'react'
import { Link, Navigate, useParams, useSearchParams } from 'react-router-dom'
import ChannelDailyChart from '../components/reports/ChannelDailyChart'
import Scorecard from '../components/reports/Scorecard'
import PortalTabs from '../components/PortalTabs'
import PortalSidebar from '../components/PortalSidebar'
import { ChannelDot, Delta, Eyebrow, MixBar, Panel, Pill, SectionTitle, Segmented, Sparkline } from '../components/reports/kit'
import { cn } from '../components/ui/cn'
import { CHANNELS, channelMix, compactMoney, rangeLabel } from '../lib/channels'
import { DEFAULT_DAYS, METRIC_GUIDE, RANGES, VERDICT_LEGEND, adVerdict, adsFor, between, dailySeries, guideFor, landingLabel, lsaFor, money, pctChange, perDay, previewFrame, revenueMonths, revenueTotals, sumDays, windowFor } from '../lib/clientDashboard'
import { META_CALL_NOTE, leadSplit } from '../lib/callLeads'
import { portalPath } from '../lib/clientPortal'
import { downloadName, mergeClientVideos } from '../lib/clientVideos'
import { downloadUrl } from '../lib/clientVideoStore'
import { SIGNED_LINK_AGE, portalRead } from '../lib/portalData'
import { useCachedRead } from '../lib/useCachedRead'
import { supabase } from '../lib/supabaseClient'

/**
 * A client's own dashboard, from the private token in their link. The same
 * dark surface and pieces as the agency's Reports page, cut down to what an
 * owner needs: the numbers for 7, 30 or 90 days against the period before,
 * by day and by channel, the best ads, and under every number the reason
 * it matters. No login and no agency chrome. The one thing the page can
 * change, the revenue tracker, has a tab of its own (ClientRevenuePage);
 * a card near the foot of this page points there.
 *
 * A client on The Foundation (the plan with no ads) has no ad numbers, so
 * this tab is their monthly scorecard: what the website, the Google
 * profile, the reviews and the emails did (Scorecard, src/lib/scorecard.js).
 * The ad sections stay away unless there are ad numbers to show. Nobody
 * else gets a scorecard.
 */

const AGENCY = 'The Working Class Marketing'

const STACK_METRICS = [
  { value: 'leads', label: 'Leads', format: (v) => String(Math.round(v * 10) / 10), axis: (v) => String(v) },
  { value: 'spend', label: 'Spend', format: (v) => money(v), axis: (v) => compactMoney(v) },
]

const fmtLeads = (n) => (Number.isInteger(Number(n)) ? String(n) : Number(n).toFixed(1))

/** "Oct 9", or "Oct 9, 2025" once it is not this year. A date-only string is read as a date, not midnight UTC. */
function publishedLabel(iso) {
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso}T12:00:00` : iso)
  if (Number.isNaN(d.getTime())) return ''
  const sameYear = d.getFullYear() === new Date().getFullYear()
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) })
}
const fmtInt = (n) => Number(n || 0).toLocaleString('en-US')
const cplText = (v) => (v > 0 ? money(v) : 'n/a')

/**
 * How a video ad's clip can be had: our file as a download under its own
 * name when the CRM published it, else Meta's copy (a signed link, opened in
 * a new tab and saved from the player), else nothing. `file` is the ad's
 * row from client_videos_load, `creative` what Meta said about it.
 */
function videoLink(file, creative) {
  if (file?.path) {
    const name = downloadName(file)
    return { href: downloadUrl(file.path, name), label: 'Download video', download: name }
  }
  if (creative?.video) return { href: creative.video, label: 'Open video file', blank: true }
  return null
}

function DownloadIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 4v11M7 10l5 5 5-5M4 19h16" />
    </svg>
  )
}

/** The download (or open) link for a video ad, sized for a thumb. */
function VideoLink({ link, className = '' }) {
  if (!link) return null
  return (
    <a
      href={link.href}
      download={link.download}
      target={link.blank ? '_blank' : undefined}
      rel={link.blank ? 'noreferrer' : undefined}
      className={cn('inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/[0.04] px-3 text-sm font-semibold text-white hover:bg-white/10', className)}
      data-ad-download
    >
      <DownloadIcon />
      {link.label}
    </a>
  )
}
const plural = (n, one, many) => (Number(n) === 1 ? one : many)

function GuideBits({ guide }) {
  return (
    <div className="grid gap-4 md:grid-cols-2">
      {[
        ['What it is', guide.what],
        ['Why it matters', guide.why],
        ['What good looks like', guide.good],
        ['What we do with it', guide.we],
      ].map(([title, text]) => (
        <div key={title}>
          <Eyebrow>{title}</Eyebrow>
          <p className="mt-1 text-sm leading-relaxed text-slate-300">{text}</p>
        </div>
      ))}
    </div>
  )
}

/** A number with its change, and a click that opens why it matters. */
function MetricTile({ tile, open, onToggle }) {
  const guide = guideFor(tile.key)
  return (
    <Panel
      as="button"
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      aria-controls="metric-guide"
      data-metric={tile.key}
      className={cn('w-full p-4 text-left transition hover:border-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400', open && 'border-sky-400/40')}
    >
      <Eyebrow>{guide.label}</Eyebrow>
      <p className="mt-2 text-2xl font-semibold tracking-tight text-white">{tile.value}</p>
      <Delta value={tile.delta} lowerIsBetter={tile.lowerIsBetter} neutral={tile.neutral} />
      <p className={cn('mt-2 text-xs font-medium', open ? 'text-sky-300' : 'text-slate-500')}>{open ? 'Hide' : 'Why it matters'}</p>
    </Panel>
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

function MiniStat({ label, value }) {
  return (
    <div>
      <p className="text-sm font-semibold tabular-nums text-white">{value}</p>
      <p className="text-[11px] uppercase tracking-wide text-slate-500">{label}</p>
    </div>
  )
}

/**
 * One ad: the creative (or the video's opening frame with a play button),
 * whether it is working, and its numbers. Tapping the picture opens it full
 * size or plays the video.
 */
function AdCard({ ad, creative, ready, verdict, onOpen, link }) {
  const image = creative?.image || creative?.thumb || null
  const canOpen = Boolean(image || creative?.video)
  const kind = creative?.kind === 'video' ? 'Video' : creative?.kind === 'image' ? 'Image' : ad.channel === 'google' ? 'Search ad' : ''
  return (
    <Panel className="overflow-hidden" data-ad-card={ad.name} data-verdict={verdict.key}>
      <button
        type="button"
        onClick={onOpen}
        disabled={!canOpen}
        aria-label={`${creative?.kind === 'video' ? 'Play' : 'View'} ${ad.name}`}
        className="relative block aspect-[4/5] w-full bg-[#0b1220] text-left disabled:cursor-default"
      >
        {/* The whole creative, whatever its shape: a square or a story ad
            sits inside the frame rather than being cropped to it. */}
        {image ? (
          <img src={image} alt="" loading="lazy" className="h-full w-full object-contain" />
        ) : (
          <div className={cn('flex h-full items-center justify-center px-4 text-center text-xs text-slate-500', !ready && 'animate-pulse')}>
            {!ready ? '' : ad.channel === 'google' ? 'A Google Search ad: words, no picture' : 'Preview not available'}
          </div>
        )}
        {creative?.kind === 'video' && (
          <span className="absolute inset-0 flex items-center justify-center" aria-hidden="true">
            <span className="flex h-14 w-14 items-center justify-center rounded-full bg-black/60 pl-1 text-2xl text-white ring-2 ring-white/70">▶</span>
          </span>
        )}
        <span className="absolute left-2 top-2">
          <Pill tone={verdict.tone} title={verdict.note}>
            {verdict.label}
          </Pill>
        </span>
      </button>
      <div className="p-3">
        {/* The whole name, wrapped. It was one line with an ellipsis, which
            on a phone cut "WC_Belk · Oct 14 · $99 heat check" down to the
            prefix and left every ad reading the same. */}
        <p className="break-words text-sm font-semibold leading-snug text-white" data-ad-name>
          {ad.name}
        </p>
        <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[11px] text-slate-500">
          <ChannelDot channel={ad.channel} />
          {CHANNELS[ad.channel]?.long}
          {kind ? ` · ${kind}` : ''}
          {ad.publishedOn && (
            <span data-ad-published>
              {' · '}Published {publishedLabel(ad.publishedOn)}
            </span>
          )}
        </p>
        {/* Where the ad sends people: the landing page, as a link, when it
            is a landing page ad; an instant-form ad says the form opens
            inside Facebook instead. Read off the creative at the moment
            the page opens, like the picture. */}
        {creative?.landing && landingLabel(creative.landing) && (
          <a href={creative.landing} target="_blank" rel="noreferrer" title={creative.landing} className="mt-1 block truncate text-[11px] text-sky-300 hover:underline" data-ad-landing={creative.landing}>
            Goes to {landingLabel(creative.landing)} ↗
          </a>
        )}
        {creative?.form && (
          <p className="mt-1 text-[11px] text-slate-500" data-ad-form>
            Form opens inside Facebook, no landing page
          </p>
        )}
        <div className="mt-3 grid grid-cols-4 gap-1">
          <MiniStat label="Leads" value={fmtLeads(ad.leads)} />
          <MiniStat label="Spend" value={money(ad.spend)} />
          <MiniStat label="Per lead" value={cplText(ad.cpl)} />
          <MiniStat label="Click rate" value={ad.impressions > 0 ? `${ad.ctr}%` : 'n/a'} />
        </div>
        <p className="mt-2 text-[11px] leading-snug text-slate-500">{verdict.note}</p>
        {/* A video ad is the client's to keep: the clip downloads here,
            under its own name, to post on their own pages. */}
        {link && <VideoLink link={link} className="mt-3 w-full" />}
      </div>
    </Panel>
  )
}

export default function ClientDashboardPage() {
  const { token } = useParams()
  const [params, setParams] = useSearchParams()
  const days = RANGES.some((r) => r.value === Number(params.get('days'))) ? Number(params.get('days')) : DEFAULT_DAYS
  const setDays = (d) => setParams({ days: String(d) }, { replace: true })

  // The numbers, through the cache (src/lib/portalCache.js): the page opens
  // on what was read last and reads again behind it, so coming back to this
  // tab does not wait.
  const dashRead = portalRead('dashboard', token)
  const { data, error } = useCachedRead(dashRead.key, dashRead.loader)
  const [openMetric, setOpenMetric] = useState(null)
  const [openTerm, setOpenTerm] = useState(null)
  const [stackKey, setStackKey] = useState('leads')
  // What the ads look like. Meta's picture and video links are signed and
  // expire, so they are never stored: they are asked for once the numbers
  // are in, kept in memory for ten minutes, then asked for again.
  const picsRead = portalRead('creatives', token)
  const { data: creativeList } = useCachedRead(data ? picsRead.key : null, picsRead.loader, { maxAge: SIGNED_LINK_AGE })
  const creatives = useMemo(() => new Map((creativeList || []).map((c) => [String(c.ad_id), c])), [creativeList])
  const creativesReady = Boolean(data) && creativeList !== undefined
  // The client's video ads by ad id (client_videos_load, the Content tab's
  // read): which ones have a clip of ours to download. Empty until it
  // lands; the cards manage.
  const clipsRead = portalRead('videos', token)
  const { data: clips } = useCachedRead(data ? clipsRead.key : null, clipsRead.loader)
  const videos = useMemo(() => new Map(mergeClientVideos(clips?.videos).map((v) => [v.adId, v])), [clips])
  // Whether this client is on The Foundation, and their scorecard months
  // when they are (client_scorecard_load). The page waits for it, so a
  // Foundation client never sees the ad layout go by first.
  const scoreRead = portalRead('scorecard', token)
  const { data: score } = useCachedRead(scoreRead.key, scoreRead.loader)
  const [lightbox, setLightbox] = useState(null)
  // Meta's rendered preview, asked for when a video's own file is not
  // readable: { adId, frame | null, loading }.
  const [preview, setPreview] = useState(null)

  useEffect(() => {
    if (!lightbox) return
    const onKey = (e) => {
      if (e.key === 'Escape') setLightbox(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [lightbox])

  useEffect(() => {
    const c = lightbox?.creative
    if (!lightbox || c?.kind !== 'video' || c?.video) {
      setPreview(null)
      return
    }
    const adId = String(lightbox.ad.key)
    let alive = true
    setPreview({ adId, frame: null, loading: true })
    supabase.functions
      .invoke('client-dashboard', { body: { token, action: 'preview', ad_id: adId } })
      .then(({ data: res }) => {
        if (alive) setPreview({ adId, frame: previewFrame(res?.iframe), loading: false })
      })
      .catch(() => {
        if (alive) setPreview({ adId, frame: null, loading: false })
      })
    return () => {
      alive = false
    }
  }, [lightbox, token])

  // The paper of the page to the edges, including the overscroll on a phone
  // (it was navy until the tabs went light, 2026-11-30), and
  // the tab is named for the client, not the CRM.
  useEffect(() => {
    const was = document.body.style.background
    const title = document.title
    document.body.style.background = '#f8f7f5'
    const scoreOnly = Boolean(score?.on) && !(data?.days || []).length && !(data?.lsa || []).length
    const what = scoreOnly ? 'Scorecard' : 'Live KPI Dashboard'
    document.title = data?.client?.name ? `${what} for ${data.client.name}` : what
    return () => {
      document.body.style.background = was
      document.title = title
    }
  }, [data, score])

  const win = useMemo(() => windowFor(days), [days])
  const rows = useMemo(() => data?.days || [], [data])
  const now = useMemo(() => sumDays(between(rows, win.from, win.to)), [rows, win])
  const before = useMemo(() => sumDays(between(rows, win.prevFrom, win.prevTo)), [rows, win])
  const lsa = useMemo(() => lsaFor(data?.lsa, win.from, win.to), [data, win])
  const lsaBefore = useMemo(() => lsaFor(data?.lsa, win.prevFrom, win.prevTo), [data, win])
  const series = useMemo(() => dailySeries(rows, win.from, win.to, stackKey), [rows, win, stackKey])
  const spendSeries = useMemo(() => dailySeries(rows, win.from, win.to, 'spend'), [rows, win])
  const ads = useMemo(() => adsFor(data?.ads, days), [data, days])
  // What the client has logged about their jobs, over the months they have
  // logged, for the one-line summary. The tracker itself is on the Revenue Tracking tab.
  const revenue = useMemo(() => revenueTotals(revenueMonths(data?.months)), [data])

  // Both reads, so a client on The Foundation never sees the ad layout go by first.
  // ?tab=roadmap is the short way onto the Roadmap tab. Hooks above always run.
  if (token && params.get('tab') === 'roadmap') return <Navigate to={portalPath('roadmap', token)} replace />
  if (data === undefined || (data !== null && score === undefined)) return <div data-portal-page className="min-h-screen bg-[#070b14] p-6 text-sm text-slate-400">Loading your dashboard…</div>
  if (data === null)
    return (
      <div data-portal-page className="min-h-screen bg-[#070b14] p-6">
        <div className="mx-auto max-w-md rounded-2xl border border-white/10 bg-[#0f1626] p-6 text-sm text-slate-300">
          This link is not valid or has been replaced. Reply to your weekly email and we will send a fresh one.
          {error && <p className="mt-2 text-xs text-slate-500">{error}</p>}
        </div>
      </div>
    )

  // LSA is weekly and has no impressions, so it joins spend, leads and cost
  // per lead but not the showings and clicks. Form leads stay visible beside
  // the total, which adds qualified calls and Meta call-ad calls. Call taps
  // are labeled on the split and are not in the total.
  // Same sentence as the morning brief. Meta form leads are the Meta ad
  // days. Google form leads are Search conversions plus Local Services.
  const formMeta = now.meta.leads
  const formGoogle = now.google.leads + lsa.leads
  const formLeads = formMeta + formGoogle
  const formBefore = before.meta.leads + before.google.leads + lsaBefore.leads
  const calls = leadSplit({ formLeads, forms: { meta: formMeta, google: formGoogle }, google: now.googleCalls, highlevel: now.ghlCalls, meta: now.metaCallAds, taps: now.metaTaps })
  const callsBefore = leadSplit({ formLeads: formBefore, forms: { meta: before.meta.leads, google: before.google.leads + lsaBefore.leads }, google: before.googleCalls, highlevel: before.ghlCalls, meta: before.metaCallAds, taps: before.metaTaps })
  const all = { spend: now.spend + lsa.spend, leads: calls.total, formLeads, callLeads: calls.callLeads }
  all.cpl = all.leads > 0 ? all.spend / all.leads : 0
  all.formCpl = formLeads > 0 ? all.spend / formLeads : 0
  const allBefore = { spend: before.spend + lsaBefore.spend, leads: callsBefore.total }
  allBefore.cpl = allBefore.leads > 0 ? allBefore.spend / allBefore.leads : 0
  const hasData = rows.length > 0 || (data.lsa || []).length > 0
  // On The Foundation the page is the scorecard. The ad sections stay away
  // unless there are ad numbers to show (a client who ran ads with us before).
  const onFoundation = Boolean(score?.on)
  const adsOff = onFoundation && !hasData

  const tiles = [
    { key: 'spend', value: money(all.spend), delta: pctChange(all.spend, allBefore.spend), neutral: true },
    { key: 'leads', value: fmtLeads(Math.round(all.leads * 10) / 10), delta: pctChange(all.leads, allBefore.leads) },
    { key: 'cpl', value: cplText(all.cpl), delta: all.cpl > 0 ? pctChange(all.cpl, allBefore.cpl) : null, lowerIsBetter: true },
    { key: 'impressions', value: fmtInt(now.impressions), delta: pctChange(now.impressions, before.impressions) },
    { key: 'clicks', value: fmtInt(now.clicks), delta: pctChange(now.clicks, before.clicks) },
    { key: 'ctr', value: `${now.ctr}%`, delta: pctChange(now.ctr, before.ctr) },
  ]
  const openGuide = openMetric ? guideFor(openMetric) : null

  const channelCards = [
    data.channels?.meta || now.meta.spend > 0
      ? { key: 'meta', spend: now.meta.spend, leads: now.meta.leads, cpl: now.meta.cpl, delta: pctChange(now.meta.spend, before.meta.spend), spark: spendSeries.map((d) => d.meta), note: 'Facebook and Instagram' }
      : null,
    data.channels?.google || now.google.spend > 0
      ? { key: 'google', spend: now.google.spend, leads: now.google.leads, cpl: now.google.cpl, delta: pctChange(now.google.spend, before.google.spend), spark: spendSeries.map((d) => d.google), note: 'Google Search' }
      : null,
    (data.lsa || []).length > 0 ? { key: 'lsa', spend: lsa.spend, leads: lsa.leads, cpl: lsa.cpl, delta: pctChange(lsa.spend, lsaBefore.spend), spark: null, note: (data.lsa || []).some((r) => r.source === 'synced') ? 'From Google' : 'Logged by the week' } : null,
  ].filter(Boolean)

  const dailyChannels = [
    data.channels?.meta || now.meta.spend > 0 ? { key: 'meta', spend: now.meta.spend } : null,
    data.channels?.google || now.google.spend > 0 ? { key: 'google', spend: now.google.spend } : null,
  ].filter(Boolean)
  const leadMix = channelMix({ meta: now.meta.leads, google: now.google.leads, lsa: lsa.leads })
  const spendMix = channelMix({ meta: now.meta.spend, google: now.google.spend, lsa: lsa.spend })
  const stackMetric = STACK_METRICS.find((m) => m.value === stackKey)
  return (
    <div data-portal-page className="min-h-screen bg-[#070b14] text-slate-200 lg:pl-64" data-client-dashboard>
      {/* One link, several tabs: this is the numbers tab. Down the left on
          a computer, stuck to the top on a phone, so the way to the scripts
          is always one tap away. */}
      <PortalSidebar token={token} active="numbers" name={data.client?.name} />
      <div className="mx-auto max-w-6xl px-4 pb-6 pt-2 md:px-8 md:pb-8 md:pt-3 lg:pt-6">
        <PortalTabs token={token} active="numbers" dark />
        <header className="mt-5 flex flex-wrap items-end justify-between gap-4">
          <div>
            {/* The WC mark at icon size with the agency's name beside it. The
                mark is dark on off-white by design, so it keeps its own small
                plate against the dark page. */}
            <div className="mb-4 flex items-center gap-2.5">
              <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center overflow-hidden rounded-lg bg-[#f8f7f5]">
                <img src="/brand/wc-mark.jpg" alt="The Working Class" className="h-10 w-10 object-contain" data-brand-logo />
              </span>
              <span className="text-sm font-semibold tracking-tight text-slate-200">The Working Class Marketing KPIs</span>
            </div>
            <div className="flex items-center gap-2.5">
              {/* The pill says it plainly: these numbers are live, not a sent
                  report. The dot pulses so it reads as live at a glance. */}
              {!adsOff && (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-400/10 px-2.5 py-1 text-[11px] font-bold uppercase tracking-[0.14em] text-emerald-300 ring-1 ring-inset ring-emerald-400/30" data-live-badge>
                  <span className="relative flex h-2 w-2" aria-hidden="true">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-70" />
                    <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" />
                  </span>
                  Live
                </span>
              )}
              <Eyebrow>{adsOff ? 'Monthly scorecard' : 'KPI dashboard'}</Eyebrow>
            </div>
            <h1 className="mt-1 text-3xl font-semibold tracking-tight text-white md:text-4xl">{data.client?.name}</h1>
            {adsOff ? (
              <p className="mt-1 max-w-2xl text-sm text-slate-400" data-scorecard-intro>
                What your website, your Google profile, your reviews and your emails did, month by month. We update it after each month ends.
              </p>
            ) : (
              <p className="mt-1 max-w-2xl text-sm text-slate-400">
                Live numbers from your ad accounts, refreshed every morning{data.last_day ? ` (data through ${rangeLabel(data.last_day, data.last_day).split(' to ')[0]})` : ''}. Showing{' '}
                {rangeLabel(win.from, win.to)}, compared with the {days} days before.
              </p>
            )}
          </div>
          {!adsOff && <Segmented options={RANGES} value={days} onChange={setDays} />}
        </header>

        {!hasData && !adsOff && (
          <Panel className="mt-6 p-5 text-sm text-slate-300">No ad data yet. Numbers appear here the morning after the first ad runs.</Panel>
        )}

        <div className="mt-6 space-y-6">
          {/* THE SCORECARD, for a client on The Foundation and nobody else. */}
          {onFoundation && <Scorecard months={score.months} />}

          {!adsOff && (
            <>
          {/* THE HEADLINE: leads, what they cost, how it splits, and the
              daily spend per channel. */}
          <div className="grid gap-4 lg:grid-cols-3 xl:grid-cols-4">
            <Panel className="p-5 lg:col-span-2">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <Eyebrow>Leads · last {days} days</Eyebrow>
                  <p className="mt-2 text-5xl font-semibold tracking-tight text-white md:text-6xl">
                    {fmtLeads(Math.round(all.leads * 10) / 10)}
                    <span className="ml-2 text-2xl font-medium text-slate-400 md:text-3xl">{plural(Math.round(all.leads), 'lead', 'leads')}</span>
                  </p>
                  <p className="mt-2 text-sm text-slate-300" data-lead-split title={META_CALL_NOTE}>
                    {calls.text}
                  </p>
                  <Delta value={pctChange(all.leads, allBefore.leads)} />
                </div>
                <div className="grid grid-cols-2 gap-6 text-right">
                  <div>
                    <Eyebrow>Ad spend</Eyebrow>
                    <p className="mt-2 text-3xl font-semibold text-white">{money(all.spend)}</p>
                    <Delta value={pctChange(all.spend, allBefore.spend)} align="right" neutral />
                  </div>
                  <div>
                    <Eyebrow>Cost per lead</Eyebrow>
                    <p className="mt-2 text-3xl font-semibold text-white">{cplText(all.cpl)}</p>
                    <Delta value={all.cpl > 0 ? pctChange(all.cpl, allBefore.cpl) : null} lowerIsBetter align="right" />
                    {formLeads > 0 && (
                      <p className="mt-1 text-xs text-slate-400" data-form-cpl>
                        Forms only {cplText(all.formCpl)}
                      </p>
                    )}
                  </div>
                </div>
              </div>
              <div className="mt-6">
                <Eyebrow className="mb-2">Leads by channel</Eyebrow>
                <MixBar mix={leadMix} format={(v) => String(Math.round(v))} />
              </div>
            </Panel>

            <Panel className="p-5">
              <Eyebrow>Spend by channel</Eyebrow>
              <div className="mt-3">
                <MixBar mix={spendMix} format={money} />
              </div>
              <Eyebrow className="mb-2 mt-6">In one line</Eyebrow>
              <p className="text-sm leading-relaxed text-slate-300">
                {all.leads > 0
                  ? `${fmtLeads(Math.round(all.leads * 10) / 10)} ${plural(Math.round(all.leads), 'lead', 'leads')} from ${money(all.spend)} in ads, ${cplText(all.cpl)} each. ${calls.text}.`
                  : `${money(all.spend)} in ads and no leads yet in this range.`}{' '}
                {(now.metaTaps > 0 || now.metaCallAds > 0) && <span className="mt-1 block text-xs text-slate-500">{META_CALL_NOTE}</span>}{' '}
                {revenue.months > 0 && revenue.back !== null
                  ? `Over the ${revenue.months} ${plural(revenue.months, 'month', 'months')} you have logged, the ads came back ${money(revenue.back)} for every $1.`
                  : 'Log what each month’s jobs were worth on the Revenue Tracking tab and this line shows your return on the ads.'}
              </p>
            </Panel>

            {/* AVERAGE DAILY AD SPEND, per channel: the number an owner has in
                their head when they think about the budget. */}
            <Panel className="p-5 lg:col-span-3 xl:col-span-1" data-daily-spend>
              <Eyebrow>Average daily ad spend</Eyebrow>
              {dailyChannels.length === 0 ? (
                <p className="mt-3 text-sm text-slate-500">No ad spend in this range.</p>
              ) : (
                <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-1">
                  {dailyChannels.map((c) => (
                    <div key={c.key} className="rounded-xl border border-white/[0.06] bg-white/[0.02] px-4 py-3" data-daily-channel={c.key}>
                      <span className="flex items-center gap-1.5 text-xs text-slate-400">
                        <ChannelDot channel={c.key} />
                        {CHANNELS[c.key].long}
                      </span>
                      <p className="mt-1 text-2xl font-semibold tabular-nums text-white">
                        {money(perDay(c.spend, days))}
                        <span className="ml-1 text-xs font-normal text-slate-500">a day</span>
                      </p>
                    </div>
                  ))}
                </div>
              )}
              <p className="mt-3 text-xs text-slate-500">
                {money(perDay(all.spend, days))} a day across everything, averaged over the last {days} days.
              </p>
            </Panel>
          </div>

          {/* EVERY NUMBER, with the reason it matters one click away. */}
          <section>
            <SectionTitle title="The numbers" sub="Click any number to see what it means and why it matters" />
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
              {tiles.map((t) => (
                <MetricTile key={t.key} tile={t} open={openMetric === t.key} onToggle={() => setOpenMetric(openMetric === t.key ? null : t.key)} />
              ))}
            </div>
            {openGuide && (
              <Panel id="metric-guide" className="mt-3 p-5" data-metric-guide={openGuide.key}>
                <div className="flex items-start justify-between gap-3">
                  <h3 className="text-lg font-semibold text-white">{openGuide.label}</h3>
                  <button type="button" onClick={() => setOpenMetric(null)} className="text-xs text-slate-400 hover:text-white">
                    Close
                  </button>
                </div>
                <div className="mt-4">
                  <GuideBits guide={openGuide} />
                </div>
              </Panel>
            )}
          </section>

          {/* BY DAY, BY CHANNEL. */}
          <Panel className="p-5">
            <SectionTitle
              title={`${stackMetric.label} by day`}
              sub="Meta and Google stacked, so each day shows which channel carried it"
              right={<Segmented size="sm" options={STACK_METRICS} value={stackKey} onChange={setStackKey} />}
            />
            <ChannelDailyChart series={series} format={stackMetric.format} axis={stackMetric.axis} />
          </Panel>

          {/* ONE CARD PER CHANNEL. */}
          {channelCards.length > 0 && (
            <div className="grid gap-4 md:grid-cols-3">
              {channelCards.map((c) => (
                <Panel key={c.key} channel={c.key} className="p-5" data-channel-card={c.key}>
                  <span className="flex items-center gap-2 text-sm font-semibold text-white">
                    <ChannelDot channel={c.key} size="md" />
                    {CHANNELS[c.key].long}
                  </span>
                  <div className="mt-4 grid grid-cols-3 gap-2">
                    <Stat label="Spend" value={money(c.spend)} />
                    <Stat label="Leads" value={fmtLeads(Math.round(c.leads * 10) / 10)} />
                    <Stat label="Cost per lead" value={cplText(c.cpl)} />
                  </div>
                  <div className="mt-3">{c.spark ? <Sparkline values={c.spark} channel={c.key} height={40} /> : <div className="h-10" />}</div>
                  <div className="mt-2 flex items-center justify-between text-[11px]">
                    <span className="text-slate-500">{c.note}</span>
                    <Delta value={c.delta} compact neutral />
                  </div>
                </Panel>
              ))}
            </div>
          )}

          {/* THE ADS THEMSELVES: the creative, whether it is working, the numbers. */}
          <section data-ads>
            <SectionTitle
              title="Your ads"
              sub={`Every ad that ran in the last ${days} days, most leads first. Tap one to see it full size or play it. A video ad downloads from its card.`}
              right={
                <Link to={portalPath('videos', token)} className="inline-flex min-h-[40px] items-center rounded-lg border border-white/15 px-3 text-xs font-semibold text-slate-200 hover:bg-white/10" data-all-videos>
                  All your content
                </Link>
              }
            />
            {ads.length === 0 ? (
              <Panel className="p-6 text-sm text-slate-400">No ads ran in this range.</Panel>
            ) : (
              <>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                  {ads.map((a) => (
                    <AdCard
                      key={`${a.channel}:${a.key}`}
                      ad={a}
                      creative={creatives.get(String(a.key))}
                      ready={creativesReady}
                      verdict={adVerdict(a, all.cpl)}
                      link={videoLink(videos.get(String(a.key)), creatives.get(String(a.key)))}
                      onOpen={() => setLightbox({ ad: a, creative: creatives.get(String(a.key)) })}
                    />
                  ))}
                </div>
                <p className="mt-3 text-xs text-slate-500">{VERDICT_LEGEND}</p>
              </>
            )}
          </section>
            </>
          )}

          {/* REVENUE FROM THE LEADS has a tab of its own now (ClientRevenuePage,
              2026-11-30). This is the way to it, with what is logged so far. */}
          <Panel className="p-5" data-revenue-pointer>
            {/* Panel wraps its children, so the row is laid out in here. */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-base font-semibold text-white">{adsOff ? 'Is the business growing?' : 'What did your leads turn into?'}</p>
                <p className="mt-1 text-sm leading-relaxed text-slate-400">
                  {adsOff
                    ? 'Log what the business brought in each month on the Revenue Tracking tab, and see your growth month by month.'
                    : revenue.months > 0
                    ? `${money(revenue.revenue)} logged over ${revenue.months} ${plural(revenue.months, 'month', 'months')}. Add this month on the Revenue Tracking tab.`
                    : 'Log what each month’s jobs were worth on the Revenue Tracking tab, and see what every ad dollar brought back.'}
                </p>
              </div>
              <Link to={portalPath('revenue', token)} className="inline-flex min-h-[44px] flex-shrink-0 items-center rounded-xl bg-orange-500 px-4 text-sm font-bold text-white shadow-lg shadow-orange-900/30 transition hover:bg-orange-400">
                Open Revenue Tracking
              </Link>
            </div>
          </Panel>

          {/* WHAT EACH NUMBER MEANS. */}
          {!adsOff && (
          <section data-glossary>
            <SectionTitle title="What each number means" sub="Click a term to open it" />
            <Panel>
              {METRIC_GUIDE.map((g) => {
                const open = openTerm === g.key
                return (
                  <div key={g.key} className="border-b border-white/[0.06] last:border-b-0">
                    <button
                      type="button"
                      onClick={() => setOpenTerm(open ? null : g.key)}
                      aria-expanded={open}
                      className="flex w-full items-center justify-between gap-3 px-5 py-3.5 text-left transition hover:bg-white/[0.03]"
                    >
                      <span className="text-sm font-semibold text-white">{g.label}</span>
                      <span className="text-xs text-slate-500">{open ? 'Hide' : 'Why it matters'}</span>
                    </button>
                    {open && (
                      <div className="px-5 pb-5">
                        <GuideBits guide={g} />
                      </div>
                    )}
                  </div>
                )
              })}
            </Panel>
          </section>
          )}

          <footer className="px-1 pb-6 text-xs leading-relaxed text-slate-500">
            {adsOff
              ? 'We read these numbers off your website, your Google profile and your email reports after each month ends. Questions? Call or text us and a real person answers.'
              : 'These numbers come straight from your ad accounts and refresh every morning. Questions? Reply to your Monday email and a real person answers.'}
            <div className="mt-1 text-slate-600">{AGENCY}</div>
          </footer>
        </div>
      </div>

      {/* FULL SIZE: the picture, or the video playing. */}
      {lightbox && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4" onClick={() => setLightbox(null)} role="dialog" aria-modal="true" aria-label={lightbox.ad.name} data-lightbox>
          <div className="max-h-full w-full max-w-3xl" onClick={(e) => e.stopPropagation()}>
            <div className="mb-2 flex items-center justify-between gap-3 text-sm text-slate-200">
              <span className="min-w-0 break-words font-semibold">
                {lightbox.ad.name}
                {lightbox.creative?.landing && landingLabel(lightbox.creative.landing) && (
                  <a href={lightbox.creative.landing} target="_blank" rel="noreferrer" className="ml-2 font-normal text-sky-300 hover:underline" data-lightbox-landing>
                    Goes to {landingLabel(lightbox.creative.landing)} ↗
                  </a>
                )}
              </span>
              <div className="flex flex-shrink-0 items-center gap-2">
                <VideoLink link={videoLink(videos.get(String(lightbox.ad.key)), lightbox.creative)} />
                <button type="button" onClick={() => setLightbox(null)} className="min-h-[44px] rounded-lg border border-white/20 px-4 py-2 text-sm hover:bg-white/10">
                  Close
                </button>
              </div>
            </div>
            {lightbox.creative?.video ? (
              <video src={lightbox.creative.video} poster={lightbox.creative.image || undefined} controls autoPlay playsInline className="max-h-[80vh] w-full rounded-xl bg-black" />
            ) : preview?.frame ? (
              <div className="flex max-h-[85vh] justify-center overflow-y-auto rounded-xl">
                {/* Meta's player at its own size; a short screen scrolls it
                    rather than cutting it off. */}
                <iframe
                  title={`${lightbox.ad.name} preview`}
                  src={preview.frame.src}
                  width={preview.frame.width}
                  height={preview.frame.height}
                  allow="autoplay; encrypted-media; fullscreen"
                  className="max-w-full rounded-xl border-0 bg-white"
                  data-preview-frame
                />
              </div>
            ) : (
              <img src={lightbox.creative?.image || lightbox.creative?.thumb} alt={lightbox.ad.name} className="max-h-[80vh] w-full rounded-xl object-contain" />
            )}
            {lightbox.creative?.kind === 'video' && !lightbox.creative?.video && preview?.loading && (
              <p className="mt-2 text-xs text-slate-400">Loading the player…</p>
            )}
            {lightbox.creative?.kind === 'video' && !lightbox.creative?.video && preview && !preview.loading && !preview.frame && (
              <p className="mt-2 text-xs text-slate-400">The video could not be fetched just now. This is its opening frame.</p>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
