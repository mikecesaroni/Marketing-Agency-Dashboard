// Whole-business revenue: what a client's business brought in each month,
// from every source, logged by them on the Revenue tab, and the growth it
// shows. Pure functions; the page, the team's cards and the checks share them.
//
// "I also want them to be able to track entire business revenue so we can
// see they are growing. We can have a graph too to see monthly growth"
// (2026-11-30). docs/client-dashboards.md, supabase/client-business-revenue.sql.
//
// The rules, pinned in scripts/check-business-revenue.mjs:
//   - ONLY A FINISHED MONTH COUNTS. A month still running is a part month,
//     and on a growth graph a part month reads as a fall.
//   - A MONTH IS LOGGED OR IT IS NOT. $0 is an answer; a month nobody
//     touched is a gap, never a zero, and never counts against the client.
//   - GROWTH IS ALWAYS AGAINST A NAMED MONTH: the logged month before it, or
//     the same month a year earlier. Nothing is compared with a gap.

import { isoDay, money, monthLabel, monthStart, parseMoney } from './clientDashboard.js'

const pad = (n) => String(n).padStart(2, '0')
const r2 = (n) => Math.round(n * 100) / 100

/** How far back the list reaches, and how many months the graph draws. */
export const BUSINESS_BACK = 24
export const CHART_MONTHS = 12

/** The month n months from another: ('2026-10-01', -1) is '2026-09-01'. */
export function addMonths(iso, n) {
  const [y, m] = String(iso).split('-').map(Number)
  const t = y * 12 + (m - 1) + n
  return `${Math.floor(t / 12)}-${pad((t % 12) + 1)}-01`
}

/** How far `to` is above or below `from`, as a whole percent. null when there is nothing to grow from. */
export function growthPct(from, to) {
  const a = Number(from)
  const b = Number(to)
  if (!(a > 0) || !Number.isFinite(b)) return null
  return Math.round(((b - a) / a) * 100)
}

/** A change in words, with the month it is measured against: "Up 12% on September 2026". */
export function growthWords(change) {
  if (!change || change.pct === null || change.pct === undefined) return ''
  if (change.pct === 0) return `Level with ${change.from}`
  return `${change.pct > 0 ? 'Up' : 'Down'} ${Math.abs(change.pct)}% on ${change.from}`
}

/**
 * The months the Revenue tab shows, newest first: the last 24 finished
 * months, logged or not. `months` is what client_business_revenue_load
 * returns; `leadRows` are the lead tracker's rows (revenueMonths), so a
 * month can say how much of its total came from the ads.
 */
export function businessMonths(months, today = new Date(), leadRows = []) {
  const thisMonth = monthStart(typeof today === 'string' ? today : isoDay(today))
  const last = addMonths(thisMonth, -1)
  const by = new Map()
  for (const m of months || []) {
    const k = monthStart(m.month)
    const v = Number(m.revenue)
    if (k <= last && m.revenue !== null && m.revenue !== undefined && Number.isFinite(v) && v >= 0) by.set(k, r2(v))
  }
  const fromAds = new Map((leadRows || []).filter((r) => r.logged).map((r) => [r.month, r.revenue]))
  const logged = [...by.keys()].sort()
  const out = []
  for (let i = 0; i < BUSINESS_BACK; i++) {
    const k = addMonths(last, -i)
    const has = by.has(k)
    const revenue = has ? by.get(k) : null
    // The logged month before this one, however far back it is.
    const before = has ? logged.filter((x) => x < k).pop() : null
    const yearAgo = addMonths(k, -12)
    const ads = has && fromAds.has(k) ? fromAds.get(k) : null
    out.push({
      month: k,
      label: monthLabel(k),
      short: monthLabel(k, true).split(' ')[0],
      year: k.slice(0, 4),
      logged: has,
      revenue,
      change: before ? { pct: growthPct(by.get(before), revenue), from: monthLabel(before), amount: r2(revenue - by.get(before)) } : null,
      yoy: has && by.has(yearAgo) ? { pct: growthPct(by.get(yearAgo), revenue), from: monthLabel(yearAgo), amount: r2(revenue - by.get(yearAgo)) } : null,
      // Shown only when it reads: more from the ads than the business made
      // in total is one of the two numbers typed wrong.
      fromAds: ads !== null && ads > 0 && ads <= revenue ? ads : null,
    })
  }
  return out
}

/**
 * Everything logged, summed up: the newest month, the average month, the
 * best one, and how the last three months compare with the monthly revenue
 * the client gave when they started with us (`start`, from the onboarding
 * form), when they gave one.
 */
export function businessSummary(rows, start = null) {
  const logged = (rows || []).filter((r) => r.logged)
  if (!logged.length) return { months: 0, latest: null, total: 0, average: null, best: null, recent: null, sinceStart: null }
  const total = r2(logged.reduce((s, r) => s + r.revenue, 0))
  const recentRows = logged.slice(0, 3)
  const recent = r2(recentRows.reduce((s, r) => s + r.revenue, 0) / recentRows.length)
  const startRevenue = Number(start?.revenue) > 0 ? r2(Number(start.revenue)) : null
  return {
    months: logged.length,
    latest: logged[0],
    total,
    average: r2(total / logged.length),
    best: logged.filter((r) => r.revenue > 0).sort((a, b) => b.revenue - a.revenue)[0] || null,
    recent,
    sinceStart: startRevenue ? { pct: growthPct(startRevenue, recent), start: startRevenue, recent, over: recentRows.length } : null,
  }
}

/** The month to ask about: last month, when it has no figure. */
export function businessToLog(rows) {
  const last = (rows || [])[0]
  return last && !last.logged ? last : null
}

/** "$84.2K", "$1.2M"; in full under $10,000. For labels with no room for a whole figure. */
export function compactMoney(n) {
  const v = Number(n) || 0
  const trim = (x) => String(Math.round(x * 10) / 10).replace(/\.0$/, '')
  if (Math.abs(v) >= 1000000) return `$${trim(v / 1000000)}M`
  if (Math.abs(v) >= 10000) return `$${trim(v / 1000)}K`
  return money(Math.round(v))
}

/** A scale that ends on a round number, with four or five round steps up to it. */
export function axisScale(max, steps = 4) {
  if (!(max > 0)) return { top: 0, ticks: [0] }
  const rough = max / steps
  const pow = 10 ** Math.floor(Math.log10(rough))
  const n = rough / pow
  const step = (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * pow
  const count = Math.ceil(max / step - 1e-9)
  const ticks = []
  for (let i = 0; i <= count; i++) ticks.push(r2(i * step))
  return { top: r2(count * step), ticks }
}

/**
 * The growth graph: the last twelve finished months, oldest first, each
 * with its height on a round scale. Two bars carry their figure (the newest
 * logged and the best); the rest are read off the axis, the readout and the
 * list under the graph. The starting line is drawn only when it sits inside
 * the scale the months make, so one odd answer cannot flatten the bars.
 */
export function businessChart(rows, start = null, n = CHART_MONTHS) {
  const span = (rows || []).slice(0, n).reverse()
  const logged = span.filter((r) => r.logged)
  const scale = axisScale(Math.max(0, ...logged.map((r) => r.revenue)))
  const newest = logged[logged.length - 1] || null
  const best = logged.filter((r) => r.revenue > 0).sort((a, b) => b.revenue - a.revenue || b.month.localeCompare(a.month))[0] || null
  const startRevenue = Number(start?.revenue) > 0 ? Number(start.revenue) : null
  return {
    count: logged.length,
    top: scale.top,
    ticks: scale.ticks.map((v) => ({ value: v, pct: scale.top > 0 ? (v / scale.top) * 100 : 0, label: scale.top >= 10000 ? (v === 0 ? '$0' : compactMoney(v)) : money(v) })),
    bars: span.map((r) => ({
      ...r,
      pct: r.logged && scale.top > 0 ? Math.round((r.revenue / scale.top) * 1000) / 10 : 0,
      labelled: Boolean(r.logged && (r.month === newest?.month || r.month === best?.month)),
    })),
    newest,
    startPct: startRevenue && scale.top > 0 && startRevenue <= scale.top ? Math.round((startRevenue / scale.top) * 1000) / 10 : null,
  }
}

/** Why a month's total cannot be saved yet, or '' when it can. */
export function businessEntryProblem(text) {
  const v = parseMoney(text)
  if (v === null) return 'Enter the total for the month in dollars. A rough number is fine.'
  if (v > 1000000000) return 'That number does not look right.'
  return ''
}

/** The loaded months with one month just saved folded in, so the page shows it without reloading. */
export function mergeBusinessMonth(months, saved) {
  const key = monthStart(saved.month)
  const list = (months || []).filter((m) => monthStart(m.month) !== key)
  list.push({ month: key, revenue: saved.revenue })
  return list.sort((a, b) => String(b.month).localeCompare(String(a.month)))
}

/**
 * What one client has logged, for the team's card in the CRM: the newest
 * month and how it moved, whether last month is in, and the last twelve
 * months as a little series (null where a month is not logged).
 * rows: that client's client_business_revenue rows [{ month, revenue }].
 */
export function businessLogSummary(rows, today = new Date()) {
  const list = businessMonths(rows, today)
  const s = businessSummary(list)
  return {
    months: s.months,
    latest: s.latest,
    lastMonthLabel: list[0].label,
    lastMonthLogged: list[0].logged,
    series: list.slice(0, CHART_MONTHS).reverse().map((r) => r.revenue),
  }
}

/** Across the book: how many clients log it, and which way their newest month went. */
export function businessBook(summaries) {
  const logging = (summaries || []).filter((s) => s.months > 0)
  const moved = logging.map((s) => s.latest?.change?.pct).filter((p) => p !== null && p !== undefined)
  return { logging: logging.length, up: moved.filter((p) => p > 0).length, down: moved.filter((p) => p < 0).length, level: moved.filter((p) => p === 0).length }
}
