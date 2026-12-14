// The Client status board: what each client is owed for their package, how
// far along it is, and what needs a call today.
//
// Pure. Everything comes in as rows the CRM already keeps: the launch
// pipeline (nextSteps), the video board's row for the client (videoDrops),
// the last two weeks of ad days, the delivery alert, the payments. This
// turns them into one list of FLAGS per client, worst first, and says
// whether any of them means somebody should contact the client.
//
// A flag is { key, severity, label, detail, href }:
//   red     something is broken or owed: ads off, no leads while spending,
//           no new ad in ten days, a payment overdue
//   amber   waiting on the client for a week or more, a sync failing
//   blue    housekeeping for us: a clip waiting, KPIs not logged, the tier
//           not confirmed
//
// scripts/check-client-status.mjs runs it in Node.

import { tierOf } from './clientTiers.js'

// The video promise: a new ad every ten days (STALE_DAYS in videoLaunch.js,
// repeated here so this file stays free of browser imports).
const STALE_DAYS = 10

export const SEVERITY_ORDER = { red: 0, amber: 1, blue: 2 }

/** Days from an ISO date (or date-time) to today's 'YYYY-MM-DD'; null when either is missing. */
function daysSince(when, today) {
  if (!when || !today) return null
  const a = new Date(String(when).slice(0, 10) + 'T00:00:00Z')
  const b = new Date(today + 'T00:00:00Z')
  if (Number.isNaN(a) || Number.isNaN(b)) return null
  return Math.max(0, Math.round((b - a) / 86400000))
}

const money = (n) => `$${Math.round(Number(n) || 0).toLocaleString()}`
const capital = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : '')

/** Which form bucket an ad day belongs in. Only a channel the row already carries. */
function formBucket(channel) {
  if (channel === 'meta' || channel === 'google') return channel
  return 'other'
}

/**
 * Leads and spend from the ad days: { leads7, leads14, spend7, spend14, lastLeadDate, forms7, forms14 }.
 * rows: [{ date, leads, spend, channel? }] for one client, any order, Meta and Google
 * together (Google's conversions count as leads).
 * forms7 and forms14 split those same leads by channel. A row with no channel
 * is Other, so the three parts add up to the lead total. Calls are not in here.
 */
export function leadTotals(rows = [], today) {
  const out = { leads7: 0, leads14: 0, spend7: 0, spend14: 0, spendDays7: 0, spendDays14: 0, lastLeadDate: '', forms7: { meta: 0, google: 0, other: 0 }, forms14: { meta: 0, google: 0, other: 0 } }
  const spentOn = new Set()
  const spentOn14 = new Set()
  for (const r of rows) {
    const age = daysSince(r.date, today)
    if (age === null || age > 13) continue
    const leads = Number(r.leads) || 0
    const spend = Number(r.spend) || 0
    const bucket = formBucket(r.channel)
    out.leads14 += leads
    out.spend14 += spend
    out.forms14[bucket] += leads
    // Days the ads actually ran, so "no leads" is said of a client whose ads
    // have run a week, not of a campaign that started on Friday.
    if (spend > 0) spentOn14.add(String(r.date).slice(0, 10))
    if (age <= 6) {
      out.leads7 += leads
      out.spend7 += spend
      out.forms7[bucket] += leads
      // Days the ads actually ran this week, so "two leads" on two days of
      // spend (a client who went live on Thursday) is not read as a bad week.
      if (spend > 0) spentOn.add(String(r.date).slice(0, 10))
    }
    if (leads > 0 && r.date > out.lastLeadDate) out.lastLeadDate = r.date
  }
  out.spendDays7 = spentOn.size
  out.spendDays14 = spentOn14.size
  return out
}

// A week of ads with this many leads or fewer is not delivering. Flagged
// for the morning (amber, not a call), so the brief's "running clean" is
// clients who actually got leads: "the clients that are only getting 1 or
// 2 leads a week in the running clean, we need to flag those as needs
// attention; that is where we identify delivering value and actual leads
// weekly". Only after the ads ran most of the week (LOW_LEADS_MIN_DAYS of
// spend), so a client live since Thursday is not flagged on Friday.
//
// THE STANDARD (2026-11-19): "our standard is 5-7 leads per week at least so
// let's keep that in mind for the brief". The flag was two leads or fewer;
// it is now anything under five, every channel counted (Meta, Google Search
// and Google pay per lead), and the label says the standard.
export const LEADS_STANDARD = 5
export const LEADS_STANDARD_WORDS = 'standard is 5 to 7'
export const LOW_LEADS_MAX = LEADS_STANDARD - 1
export const LOW_LEADS_MIN_DAYS = 5
// "No leads" is only said after a week of ads. Active air quality's Google
// Search campaign started on a Friday and the Sunday brief read "No leads in
// 14 days" ("we haven't even gone live with ads yet; it shouldn't be warning
// us"): three days and ten dollars of spend is a start, not a problem.
export const NO_LEADS_MIN_DAYS = 7
// Ads that started inside the last two weeks are still in Meta's learning
// phase (about a week, and around fifty leads an ad set, before the numbers
// settle), so one or two leads is not a verdict yet. The flag stays, with
// the phase said: "when you show clients that only have 1-2 leads but we
// just started their ads, make sure to add that it's still in learning
// phase" (2026-11-11). ctx.adsStart is the first day our ads spent anything
// (the client_ad_start view, supabase/ad-start.sql).
export const LEARNING_DAYS = 14

/**
 * Days each channel spent in the last seven: { meta, google }. rows are the
 * ad days tagged by channel (statusRows.js); an untagged row counts for
 * neither.
 */
export function channelDays(rows = [], today) {
  const meta = new Set()
  const google = new Set()
  for (const r of rows) {
    const age = daysSince(r.date, today)
    if (age === null || age > 6 || !(Number(r.spend) > 0)) continue
    if (r.channel === 'meta') meta.add(String(r.date).slice(0, 10))
    if (r.channel === 'google') google.add(String(r.date).slice(0, 10))
  }
  return { meta: meta.size, google: google.size }
}

/**
 * Why the leads may be low, from the channels: which one spent this week
 * and which the package still owes. "Only Google live, Meta not yet" is the
 * usual answer ("this looks bad; make sure it states that only Google is
 * live and not Meta yet; we want to know why the leads are so low, and
 * typically it is because it is new, or not fully live on both platforms,
 * or still learning", 2026-11-12).
 *
 * Live is spend in the last seven days on OUR ads (channelDays), not the
 * switch: Active air quality had two ads published and Meta off, which the
 * plan read as "left Meta" (nextSteps), when they had simply not gone live
 * on Meta yet. Owed is the package (Whole Chain and up is Meta and Google)
 * or an open go-live / google-publish step. A channel that spent before and
 * is quiet now reads "not running"; one that never spent, "not yet"; a
 * client who ran Meta and switched it off while running elsewhere has left
 * it, and nothing is said of Meta. Empty when nothing is owed or nothing
 * runs (then the other flags speak).
 *
 * channels: { meta, google } days with spend this week, plus metaEver and
 * googleEver (the client_ad_start view).
 */
export function channelWords({ result, channels, tier = 0 } = {}) {
  const ch = channels || {}
  const on = [ch.meta > 0 && 'Meta', ch.google > 0 && 'Google'].filter(Boolean)
  if (!on.length) return ''
  const steps = Array.isArray(result?.steps) ? result.steps : []
  const open = (key) => steps.some((s) => s?.key === key && !s.done)
  const both = Number(tier) >= 2
  const off = []
  if (!(ch.meta > 0) && (both || open('go-live')) && !(result?.leftMeta && ch.metaEver)) off.push(ch.metaEver ? 'Meta not running' : 'Meta not yet')
  if (!(ch.google > 0) && (both || open('google-publish'))) off.push(ch.googleEver ? 'Google not running' : 'Google not yet')
  if (!off.length) return ''
  return `only ${on.join(' and ')} live, ${off.join(', ')}`
}

/**
 * ctx:
 *   client    the clients row
 *   result    nextSteps() for the client
 *   drop      the videoDrops() row for the client, or null
 *   leads     leadTotals() for the client
 *   adsStart  'YYYY-MM-DD' the first day our ads spent anything, or null
 *   channels  { meta, google, metaEver, googleEver } days each channel spent this week, and whether it ever has
 *   alert     the adDeliveryAlerts() entry for the client, or null
 *   payments  payments rows for the client [{ payment_type, status, due_date, amount, failure_count }]
 *   today     'YYYY-MM-DD'
 */
export function clientFlags(ctx) {
  const c = ctx.client || {}
  const result = ctx.result || { steps: [], ours: [], theirs: [], launched: false }
  const drop = ctx.drop || null
  const leads = ctx.leads || leadTotals([], ctx.today)
  const today = ctx.today || new Date().toISOString().slice(0, 10)
  const { tier } = tierOf(c)
  // Live on any channel (the pipeline knows Google and Local Services too),
  // and live on Meta in particular, which is what the video promise and the
  // Meta delivery alert are about. A client who left Meta for Google is live
  // without being live on Meta.
  const metaLive = (result.live ? Boolean(result.live.meta) : Boolean(c.meta_ads_active)) && !c.paused_at
  const live = (Boolean(result.launched) || metaLive) && !c.paused_at
  // One of our own businesses (is_internal), in the morning brief since
  // 2026-11-19 ("can we include both Horizons in the morning brief"): its ads
  // are watched like a client's (the account, the spend, the leads, a new
  // ad), and nothing else applies. It pays nobody, has no package, and there
  // is no client to wait on.
  const ours = Boolean(c.is_internal)
  const flags = []
  const add = (f) => flags.push(f)

  // Nothing is expected of a paused client, and the pause itself is the only
  // news: no ads, no leads, no chase, and no money flag either. A paused
  // subscription's invoices fail by design ("MBD is a paused client; it is
  // normal for their card to fail"), so a card failing on a paused client is
  // not a call, and the Slack channel never hears about it.
  if (c.paused_at) {
    add({ key: 'paused', severity: 'blue', label: 'On pause', detail: `Since ${String(c.paused_at).slice(0, 10)}. No ads expected until they are resumed.`, href: `/client/${c.id}` })
    return flags
  }

  if (ctx.alert) {
    const a = ctx.alert
    add({
      key: a.kind === 'account' ? 'account' : 'ads-off',
      severity: 'red',
      label: a.kind === 'account' ? a.headline : `Meta ads stopped${a.quietDays ? `: ${a.quietDays} days without spend` : ''}`,
      detail: a.detail || 'Nothing has spent lately. Check Ads Manager.',
      href: `/client/${c.id}#meta`,
    })
  }

  // Spending with nothing to show for it. Seven quiet days on a running
  // account is a call, not a wait. Only once the ads have run a week: a
  // campaign a few days old has not had its chance yet.
  // The channels, for the why on either leads flag: "only Google live, Meta
  // not yet" says at once that this is one channel's leads.
  const channels = channelWords({ result, channels: ctx.channels, tier })
  if (live && !ctx.alert && leads.spend14 > 0 && leads.spendDays14 >= NO_LEADS_MIN_DAYS) {
    const since = leads.lastLeadDate ? daysSince(leads.lastLeadDate, today) : null
    if (leads.leads14 === 0 || (since !== null && since >= 7)) {
      const base = since === null ? (leads.spendDays14 >= 14 ? 'No leads in 14 days' : `No leads in ${leads.spendDays14} days of ads`) : `No leads for ${since} days`
      add({
        key: 'no-leads',
        severity: 'red',
        label: channels ? `${base}: ${channels}` : base,
        detail: `${money(leads.spend14)} spent over ${leads.spendDays14} days for ${leads.leads14} lead${leads.leads14 === 1 ? '' : 's'}.${channels ? ` ${capital(channels)}, so this is one channel's leads.` : ''} Look at the ads, the offer and the form before they ask.`,
        href: `/client/${c.id}#ad-performance`,
      })
    }
  }

  // A full week of spend for fewer leads than the standard (five): not
  // delivering what we promise. Not when
  // the stronger "no leads" flag is already up, and not on a week the ads
  // only ran a day or two.
  const noLeadsUp = flags.some((f) => f.key === 'no-leads')
  if (live && !ctx.alert && !noLeadsUp && leads.spendDays7 >= LOW_LEADS_MIN_DAYS && leads.leads7 <= LOW_LEADS_MAX) {
    const n = leads.leads7
    const started = ctx.adsStart ? daysSince(ctx.adsStart, today) : null
    const learning = started !== null && started < LEARNING_DAYS
    const base = `${n === 0 ? 'No leads this week' : `Only ${n} lead${n === 1 ? '' : 's'} this week`} (${LEADS_STANDARD_WORDS})`
    // The why, in the label itself, because the brief shows only the label:
    // the channels first (one platform's leads), then the learning phase.
    const why = [channels, learning ? `still in learning phase (ads started ${started} days ago)` : ''].filter(Boolean)
    add({
      key: 'low-leads',
      severity: 'amber',
      label: why.length ? `${base}: ${why.join('; ')}` : base,
      detail: `${money(leads.spend7)} spent over ${leads.spendDays7} days${n ? ` for ${money(leads.spend7 / n)} a lead` : ''}.${channels ? ` ${capital(channels)}, so this is one channel's leads.` : ''} ${
        learning
          ? `Ads started ${String(ctx.adsStart).slice(0, 10)}: Meta's learning phase runs about a week and wants around 50 leads an ad set before the numbers mean much, so this is not a verdict yet. Leave the ads alone (edits reset learning) and judge on the 7 to 14 day trend.`
          : `Under ${LEADS_STANDARD} in a week is below our standard of 5 to 7: look at the ads, the offer and the form.`
      }`,
      href: `/client/${c.id}#ad-performance`,
    })
  }

  // The video promise: a new ad every ten days (src/lib/videoLaunch.js).
  // Only once their Meta ads are live: a client added this afternoon with an
  // ad account and no ad on record is not behind, they are onboarding, and
  // "No ad has gone out yet" in the Slack channel was a false alarm.
  if (drop && metaLive && drop.hasMeta && (drop.state === 'stale' || drop.state === 'never' || (drop.state === 'ready' && drop.behind))) {
    add({
      key: 'video-stale',
      severity: 'red',
      label: drop.lastAdAt ? `No new video or ad in ${drop.daysSince} days` : 'No ad has gone out yet',
      detail: drop.lastAdAt ? `Last one ${String(drop.lastAdAt).slice(0, 10)}${drop.lastAdName ? ` (${drop.lastAdName})` : ''}. The promise is one every ${STALE_DAYS} days.` : 'A Meta account and nothing published to it.',
      href: '/content',
    })
  }
  if (drop && drop.state === 'ready' && drop.waiting?.length) {
    add({
      key: 'clip-waiting',
      severity: 'blue',
      label: `${drop.waiting.length} new clip${drop.waiting.length === 1 ? '' : 's'} waiting to go out`,
      detail: ['Edited and dropped in, not published yet.', ...drop.waiting.filter((w) => w.note).map((w) => `${w.name}: “${w.note}”`)].join(' '),
      href: '/content',
    })
  }

  // Money: an unpaid invoice past its date, or a card that keeps failing.
  const owed = ours ? [] : (ctx.payments || []).filter((p) => p.status !== 'paid' && ((p.due_date && p.due_date < today) || p.status === 'overdue' || Number(p.failure_count) > 0))
  if (owed.length) {
    const total = owed.reduce((n, p) => n + (Number(p.amount) || 0), 0)
    const failing = owed.some((p) => Number(p.failure_count) > 0)
    add({
      key: 'payment',
      severity: 'red',
      label: failing ? 'Card failing' : `Payment overdue: ${money(total)}`,
      detail: owed.map((p) => `${p.payment_type === 'setup' ? 'Setup' : 'Monthly'} ${money(p.amount)}${p.due_date ? ` due ${p.due_date}` : ''}`).join(' · '),
      href: '/payments',
    })
  }

  // Waiting on them for a week or more: the chase is overdue.
  const stale = ours ? [] : (result.theirs || []).filter((s) => (s.waitingDays || 0) >= 7)
  if (stale.length) {
    const longest = stale.reduce((m, s) => (s.waitingDays > m.waitingDays ? s : m), stale[0])
    add({
      key: 'waiting',
      severity: 'amber',
      label: `Waiting on them ${longest.waitingDays} days`,
      detail: stale.map((s) => s.title).join(' · '),
      href: `/client/${c.id}`,
    })
  }

  if ((tier >= 2 || ours) && c.google_ads_customer_id && c.google_ads_sync_error) {
    add({ key: 'google-sync', severity: 'amber', label: 'Google Ads sync failing', detail: String(c.google_ads_sync_error).slice(0, 140), href: `/client/${c.id}#google-search` })
  }

  if (live && !ours && Number(ctx.counts?.kpisThisWeek || 0) === 0) {
    add({ key: 'kpis', severity: 'blue', label: 'KPIs not logged this week', detail: 'Meta syncs itself; LSA and the rest are logged by hand.', href: `/client/${c.id}?open=kpis` })
  }

  if (!tier && !ours) {
    add({ key: 'tier', severity: 'blue', label: 'No package set', detail: 'Pick their tier on this card so the checklist knows what they are owed.', href: `/client/${c.id}` })
  }
  // A package read from the fee is the package: no "guessed" flag, no
  // question mark ("get rid of the question marks"). The card can change it.

  flags.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity])
  return flags
}

/** One client's row on the board. */
export function clientStatus(ctx) {
  const flags = clientFlags(ctx)
  const { tier, guessed } = tierOf(ctx.client)
  const red = flags.filter((f) => f.severity === 'red').length
  const amber = flags.filter((f) => f.severity === 'amber').length
  return {
    client: ctx.client,
    intake: ctx.intake || null,
    result: ctx.result,
    drop: ctx.drop || null,
    leads: ctx.leads || leadTotals([], ctx.today),
    // The editor's dropped statics waiting to publish (src/lib/staticDrops.js
    // waitingStatics), for the channel and the brief.
    statics: Array.isArray(ctx.statics) ? ctx.statics : [],
    tier,
    guessed,
    flags,
    red,
    amber,
    // A call today: something is broken, owed, or waited on too long.
    needsContact: red + amber > 0,
  }
}

/** Worst first: red flags, then amber, then the most of our steps open, then the name. */
export function statusOrder(a, b) {
  return b.red - a.red || b.amber - a.amber || (b.result?.ours?.length || 0) - (a.result?.ours?.length || 0) || String(a.client?.name || '').localeCompare(String(b.client?.name || ''))
}

/** The buckets: one per package, and one for clients with no package yet. */
export function bucketRows(rows) {
  const by = { 1: [], 2: [], 3: [], 0: [] }
  for (const r of rows) (by[r.tier] || by[0]).push(r)
  for (const k of Object.keys(by)) by[k].sort(statusOrder)
  return by
}
