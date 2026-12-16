// One Local Services number per client-week, from the sync when it has that
// week and from a hand-logged weekly_kpis row when it does not.
//
// The sync writes channel 'LSA Synced' (notes 'Synced from Google Ads') and
// leaves channel 'LSA' alone, so a week typed by hand is never overwritten.
// A client-week that has both counts the synced row. A week Google has not
// synced keeps the hand-logged row.
//
// Live KPIs (/reports) applies that same precedence to campaign days and
// lead rows (handWeeksWithoutSync): a hand week is not added on top of a
// week that already has Local Services spend or a lead. Those pages do not
// also read channel 'LSA Synced', because that weekly row is the same spend
// as the campaign days. The dashboard and the clients list only have
// weekly_kpis, so weeklyKpiTotals asks pickLsaWeeks for the one LSA row.

import { isLsaCampaign } from './lsaReport.js'

export const LSA_HAND_CHANNEL = 'LSA'
export const LSA_SYNCED_CHANNEL = 'LSA Synced'

const day = (v) => String(v || '').slice(0, 10)

/** The Monday on or before a 'YYYY-MM-DD'. Same week the sync files under. */
export function weekOfDay(iso) {
  const [y, m, d] = day(iso).split('-').map(Number)
  if (!y || !m || !d) return ''
  const dt = new Date(y, m - 1, d)
  if (Number.isNaN(dt.getTime())) return ''
  const shift = (dt.getDay() + 6) % 7
  dt.setDate(dt.getDate() - shift)
  const p = (n) => String(n).padStart(2, '0')
  return `${dt.getFullYear()}-${p(dt.getMonth() + 1)}-${p(dt.getDate())}`
}

export function isSyncedLsaRow(row) {
  return row?.channel === LSA_SYNCED_CHANNEL || row?.source === 'synced' || row?.synced === true
}

/**
 * One row per client-week. A synced row wins over a hand-logged row for
 * that same client and week. Rows with no client id still collapse by week,
 * which is how a single client's history is read. Rows keep their own
 * fields (id, notes, ad_spend). spend is filled from ad_spend when the row
 * came from weekly_kpis.
 */
export function pickLsaWeeks(rows) {
  const by = new Map()
  for (const r of rows || []) {
    const week = day(r?.week_of)
    if (!week) continue
    const synced = isSyncedLsaRow(r)
    const key = `${r?.client_id || ''}|${week}`
    const prev = by.get(key)
    if (prev && (prev.synced || !synced)) continue
    const spend = Number(r.spend ?? r.ad_spend ?? 0) || 0
    by.set(key, { ...r, week_of: week, spend, leads: Number(r.leads || 0) || 0, synced })
  }
  return [...by.values()]
}

/**
 * Spend and leads for the dashboard home card and the clients list.
 * Every Meta row is added, the way those pages already counted Meta.
 * Local Services is one row per client-week: the synced row when that
 * week has one, otherwise the hand-logged row. Google Search and any
 * other channel stay out of this total.
 */
export function weeklyKpiTotals(rows) {
  let metaSpend = 0
  let metaLeads = 0
  const lsa = []
  for (const r of rows || []) {
    if (r?.channel === 'Meta') {
      metaSpend += r.ad_spend || 0
      metaLeads += r.leads || 0
    } else if (r?.channel === LSA_HAND_CHANNEL || r?.channel === LSA_SYNCED_CHANNEL) {
      lsa.push(r)
    }
  }
  let lsaSpend = 0
  let lsaLeads = 0
  for (const r of pickLsaWeeks(lsa)) {
    lsaSpend += r.spend
    lsaLeads += r.leads
  }
  return {
    metaSpend,
    metaLeads,
    lsaSpend,
    lsaLeads,
    spend: metaSpend + lsaSpend,
    leads: metaLeads + lsaLeads,
  }
}

/**
 * Weekly KPI History lines: Meta and Google Search stay as stored. Local
 * Services is one line per client-week, labelled LSA, synced when that week
 * was written by the sync and the hand-logged row otherwise.
 */
export function weeklyKpiLines(rows) {
  const other = []
  const lsa = []
  for (const r of rows || []) {
    if (r?.channel === LSA_HAND_CHANNEL || r?.channel === LSA_SYNCED_CHANNEL) lsa.push(r)
    else other.push(r)
  }
  const lines = pickLsaWeeks(lsa).map((r) => ({ ...r, channel: LSA_HAND_CHANNEL }))
  return [...other, ...lines].sort((a, b) => day(b.week_of).localeCompare(day(a.week_of)) || String(a.channel).localeCompare(String(b.channel)) || String(a.id || '').localeCompare(String(b.id || '')))
}

/**
 * Client-weeks that already have synced Local Services worth showing.
 * A campaign day with no spend does not count: the weekly rollup writes no
 * row for that week, and the hand-logged number stays. Conversions count
 * only for a client with no lead records (the same fallback as the report).
 * A lead record always counts, including a week with no spend.
 */
export function syncedLsaWeekKeys(campaignRows = [], leadRows = []) {
  const clientsWithLeads = new Set()
  for (const l of leadRows || []) if (l?.client_id) clientsWithLeads.add(l.client_id)
  const keys = new Set()
  for (const r of campaignRows || []) {
    if (!r?.client_id || !isLsaCampaign(r.campaign_type, r.campaign_name)) continue
    const spend = Number(r.cost ?? r.spend ?? 0) || 0
    const conv = Number(r.conversions || 0) || 0
    if (spend === 0 && (clientsWithLeads.has(r.client_id) || conv === 0)) continue
    const week = weekOfDay(r.date)
    if (week) keys.add(`${r.client_id}|${week}`)
  }
  for (const l of leadRows || []) {
    if (!l?.client_id) continue
    const week = weekOfDay(l.created_date)
    if (week) keys.add(`${l.client_id}|${week}`)
  }
  return keys
}

/**
 * Hand-logged LSA weeks that do not already have synced Local Services in
 * that same week. Those are the only hand weeks safe to add to a total.
 */
export function handWeeksWithoutSync(handRows = [], campaignRows = [], leadRows = []) {
  const synced = syncedLsaWeekKeys(campaignRows, leadRows)
  return (handRows || []).filter((h) => {
    const week = day(h?.week_of)
    if (!h?.client_id || !week) return false
    return !synced.has(`${h.client_id}|${week}`)
  })
}
