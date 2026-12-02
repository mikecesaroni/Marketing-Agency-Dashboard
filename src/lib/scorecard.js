// The monthly scorecard for a client on The Foundation, the plan with no
// ads: what their website, their Google profile, their reviews and their
// emails did each month. The team logs the numbers on the client's page in
// the CRM; the client sees them on the first tab of their link, where an
// ads client sees leads and spend. Pure functions; the client's page, the
// team's form and the checks share them.
//
// "Build it in CRM", "and only make that for clients who are on that plan"
// (2026-12-02). docs/client-scorecard.md, supabase/client-scorecard.sql.
//
// The rules, pinned in scripts/check-scorecard.mjs:
//   - ONLY WHAT WAS LOGGED IS SHOWN. A number left blank is not tracked for
//     that client; it is never a zero and never an empty box on their page.
//   - A MONTH STILL RUNNING IS "SO FAR". It is shown, and it is never
//     compared with a full month: a part month reads as a fall.
//   - A CHANGE IS ALWAYS AGAINST A NAMED MONTH: the newest finished month
//     before it that has the same number.
//   - EVERY NUMBER HERE IS BETTER WHEN IT IS HIGHER, so up is good.

import { isoDay, monthLabel, monthStart } from './clientDashboard.js'
import { addMonths } from './businessRevenue.js'

/**
 * The numbers, in the order they are shown and asked for. `where` tells the
 * team where to read each one off; the client never sees it. The keys are
 * the ones client_scorecard_save accepts.
 */
export const SCORECARD_GROUPS = [
  {
    key: 'site',
    label: 'Your website',
    where: 'From GoHighLevel: calls and form submissions for the month',
    metrics: [
      { key: 'site_calls', label: 'Calls', hint: 'Calls that came from your website' },
      { key: 'site_forms', label: 'Form fills', hint: 'Forms sent in from your website' },
    ],
  },
  {
    key: 'gbp',
    label: 'Google profile',
    where: 'From their Google Business Profile: Performance, for the month',
    metrics: [
      { key: 'gbp_views', label: 'Profile views', hint: 'People who saw your profile on Google Search and Maps' },
      { key: 'gbp_calls', label: 'Calls', hint: 'Calls made from your profile' },
      { key: 'gbp_clicks', label: 'Website clicks', hint: 'People who went from your profile to your website' },
      { key: 'gbp_directions', label: 'Direction requests', hint: 'People who asked Google for directions to you' },
    ],
  },
  {
    key: 'reviews',
    label: 'Reviews',
    where: 'From their Google Business Profile: Reviews',
    metrics: [
      { key: 'reviews_new', label: 'New reviews', hint: 'Reviews left during the month' },
      { key: 'reviews_total', label: 'Total reviews', hint: 'Every review on your profile' },
      { key: 'rating', label: 'Star rating', hint: 'Your average on Google', kind: 'rating' },
    ],
  },
  {
    key: 'email',
    label: 'Email',
    where: 'From GoHighLevel: the email campaign statistics for the month',
    metrics: [
      { key: 'emails_sent', label: 'Emails sent', hint: 'Emails that went out to your customer list' },
      { key: 'email_replies', label: 'Replies', hint: 'Customers who wrote back' },
    ],
  },
]

export const SCORECARD_METRICS = SCORECARD_GROUPS.flatMap((g) => g.metrics.map((m) => ({ ...m, group: g.key })))
export const SCORECARD_KEYS = SCORECARD_METRICS.map((m) => m.key)
const METRIC = Object.fromEntries(SCORECARD_METRICS.map((m) => [m.key, m]))

/** How many months the client's page looks back, and how many the little columns draw. */
export const SCORECARD_BACK = 24
export const SCORECARD_BARS = 6
const MAX_COUNT = 100000000

/**
 * One typed value, cleaned: a whole number (a star rating: 1 to 5, one
 * decimal), null for a blank, or undefined when it is not a number that
 * could be right.
 */
export function cleanScore(key, raw) {
  const m = METRIC[key]
  if (!m) return undefined
  if (raw === null || raw === undefined) return null
  const text = String(raw).replace(/[,\s]/g, '')
  if (text === '') return null
  if (!/^\d+(\.\d+)?$/.test(text)) return undefined
  const n = Number(text)
  if (!Number.isFinite(n)) return undefined
  if (m.kind === 'rating') return n >= 1 && n <= 5 ? Math.round(n * 10) / 10 : undefined
  return n <= MAX_COUNT ? Math.round(n) : undefined
}

/** What is wrong with a form's values, in words for the person typing, or '' when nothing is. */
export function scorecardEntryProblem(values) {
  for (const m of SCORECARD_METRICS) {
    if (cleanScore(m.key, values?.[m.key]) !== undefined) continue
    const group = SCORECARD_GROUPS.find((g) => g.key === m.group).label
    return m.kind === 'rating' ? 'The star rating is a number from 1 to 5, like 4.8.' : `${m.label} (${group}) needs a whole number, or leave it blank.`
  }
  return ''
}

/** A form's values as what gets stored: only the numbers that were filled in. */
export function scorecardNumbers(values) {
  const out = {}
  for (const m of SCORECARD_METRICS) {
    const v = cleanScore(m.key, values?.[m.key])
    if (v !== null && v !== undefined) out[m.key] = v
  }
  return out
}

/** A number as it is shown: 1,840, or 4.8 for a star rating. */
export function formatScore(key, value) {
  if (value === null || value === undefined) return ''
  return METRIC[key]?.kind === 'rating' ? Number(value).toFixed(1) : Math.round(Number(value)).toLocaleString('en-US')
}

/** A change in words, with the month it is measured against: "Up 12 on October 2026". */
export function scoreChangeWords(key, change) {
  if (!change) return ''
  if (change.amount === 0) return `Level with ${change.from}`
  const by = METRIC[key]?.kind === 'rating' ? Math.abs(change.amount).toFixed(1) : Math.abs(change.amount).toLocaleString('en-US')
  return `${change.amount > 0 ? 'Up' : 'Down'} ${by} on ${change.from}`
}

/**
 * The months that have anything logged, newest first, cleaned: nothing
 * after this month, nothing older than the look-back, and only the numbers
 * we know. `months` is what client_scorecard_load returns (or the table's
 * rows, in the CRM).
 */
export function scorecardRows(months, today = new Date()) {
  const thisMonth = monthStart(typeof today === 'string' ? today : isoDay(today))
  const oldest = addMonths(thisMonth, -SCORECARD_BACK)
  const by = new Map()
  for (const r of months || []) {
    if (!r || !r.month) continue
    const k = monthStart(String(r.month).slice(0, 10))
    if (k > thisMonth || k < oldest) continue
    const numbers = scorecardNumbers(r.numbers || {})
    const note = String(r.note || '').trim()
    if (!Object.keys(numbers).length && !note) continue
    by.set(k, { month: k, label: monthLabel(k), short: monthLabel(k, true).split(' ')[0], running: k === thisMonth, numbers, note })
  }
  return [...by.values()].sort((a, b) => (a.month < b.month ? 1 : -1))
}

/**
 * What the client's page draws: the newest month with numbers, grouped,
 * each number with how it moved and the last six months as a row of
 * columns; the line we wrote about the month; and the months before it.
 * null when nothing has been logged.
 */
export function scorecardView(months, today = new Date()) {
  const rows = scorecardRows(months, today).filter((r) => Object.keys(r.numbers).length > 0)
  if (!rows.length) return null
  const head = rows[0]
  const finished = rows.filter((r) => !r.running)
  const groups = []
  for (const g of SCORECARD_GROUPS) {
    const metrics = []
    for (const m of g.metrics) {
      const value = head.numbers[m.key]
      if (value === undefined) continue
      // Never a part month against a full one.
      const before = head.running ? null : finished.find((r) => r.month < head.month && r.numbers[m.key] !== undefined)
      const amount = before ? Math.round((value - before.numbers[m.key]) * 10) / 10 : null
      const change = before ? { amount, from: before.label } : null
      // The same, for a phone, where two numbers share the width: "Oct", with the year only when it is another one.
      const near = before ? { amount, from: before.month.slice(0, 4) === head.month.slice(0, 4) ? before.short : `${before.short} ${before.month.slice(0, 4)}` } : null
      const series = []
      for (let i = SCORECARD_BARS - 1; i >= 0; i--) {
        const k = addMonths(head.month, -i)
        const row = rows.find((r) => r.month === k)
        const v = row && row.numbers[m.key] !== undefined ? row.numbers[m.key] : null
        series.push({ month: k, label: monthLabel(k), short: monthLabel(k, true).split(' ')[0], value: v })
      }
      metrics.push({ key: m.key, label: m.label, hint: m.hint, kind: m.kind || 'count', value, text: formatScore(m.key, value), change, words: scoreChangeWords(m.key, change), shortWords: scoreChangeWords(m.key, near), series })
    }
    if (metrics.length) groups.push({ key: g.key, label: g.label, metrics })
  }
  return {
    month: head.month,
    label: head.label,
    running: head.running,
    note: head.note,
    groups,
    earlier: rows.slice(1).map((r) => ({ month: r.month, label: r.label, note: r.note, line: scorecardLine(r.numbers) })),
  }
}

/** A month's numbers in one line: "Calls 12 · Form fills 5 · Profile views 1,840". A group's name is added where two numbers share a label. */
export function scorecardLine(numbers) {
  const parts = []
  for (const g of SCORECARD_GROUPS) {
    for (const m of g.metrics) {
      if (numbers?.[m.key] === undefined || numbers?.[m.key] === null) continue
      const shared = SCORECARD_METRICS.filter((x) => x.label === m.label).length > 1
      parts.push(`${shared ? `${g.label.replace(/^Your /, '')} ${m.label.toLowerCase()}` : m.label} ${formatScore(m.key, numbers[m.key])}`)
    }
  }
  return parts.map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join(' · ')
}

/** The months the team can log, newest first: this month ("so far") and the eleven before it. */
export function scorecardMonthChoices(today = new Date(), count = 12) {
  const thisMonth = monthStart(typeof today === 'string' ? today : isoDay(today))
  return Array.from({ length: count }, (_, i) => {
    const k = addMonths(thisMonth, -i)
    return { month: k, label: i === 0 ? `${monthLabel(k)} (so far)` : monthLabel(k), running: i === 0 }
  })
}

/**
 * Where a client's scorecard stands, for the team: how many months are in,
 * whether last month is one of them (the month that is due), and the
 * newest month logged.
 */
export function scorecardStatus(months, today = new Date()) {
  const thisMonth = monthStart(typeof today === 'string' ? today : isoDay(today))
  const last = addMonths(thisMonth, -1)
  const rows = scorecardRows(months, today).filter((r) => Object.keys(r.numbers).length > 0)
  return {
    months: rows.length,
    lastMonth: last,
    lastMonthLabel: monthLabel(last),
    lastMonthLogged: rows.some((r) => r.month === last),
    latestLabel: rows[0]?.label || '',
  }
}
