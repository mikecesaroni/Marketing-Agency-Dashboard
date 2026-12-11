// Call taps already stored on ad_daily.contacts, added up for a page.
//
// The count itself is decided at sync time (supabase/functions/sync-meta-kpis/contacts.js).
// Nothing here treats a call tap as a lead. Cost per call tap is Meta spend
// in the same window divided by call taps. Cost per lead stays spend / leads,
// computed by the caller from leads, not from this.

const r2 = (n) => Math.round(Number(n || 0) * 100) / 100

function shift(iso, days) {
  const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  dt.setUTCDate(dt.getUTCDate() + days)
  return dt.toISOString().slice(0, 10)
}

/** Add contacts and the Meta spend beside them. since/until bound the days. */
export function tallyContacts(rows, since, until) {
  let contacts = 0
  let spend = 0
  for (const r of rows || []) {
    const date = String(r.date || '')
    if (since && date < since) continue
    if (until && date > until) continue
    contacts += Number(r.contacts) || 0
    spend += Number(r.spend) || 0
  }
  contacts = Math.round(contacts)
  return { contacts, spend: r2(spend), cost: contacts > 0 ? r2(spend / contacts) : 0 }
}

/**
 * Last 7 days (today and the six days before it) and every day on file.
 * `today` is YYYY-MM-DD. Pass it in so a check can pin the window.
 */
export function callTapWindows(rows, today) {
  const end = String(today).slice(0, 10)
  return {
    last7: tallyContacts(rows, shift(end, -6), end),
    allTime: tallyContacts(rows),
  }
}

/** The same two windows, one entry per client id. */
export function callTapsByClient(rows, today) {
  const by = new Map()
  for (const r of rows || []) {
    const id = r.client_id
    if (!id) continue
    if (!by.has(id)) by.set(id, [])
    by.get(id).push(r)
  }
  const out = new Map()
  for (const [id, list] of by) out.set(id, callTapWindows(list, today))
  return out
}
