// The Bot door's 7-day client summary: forms, calls, and Local Services.
//
// Spend already includes Local Services campaign days (they live on
// google_campaign_daily). The lead count did not read lsa_leads, so a
// client with LSA spend and charged leads showed too few leads and too
// high a cost per lead.
//
// Charged LSA leads are the ones that go into the total and into cost per
// lead, because Local Services spend is what Google billed for those
// charged leads. Every LSA lead, charged or not, is kept beside that as
// lsa_leads_all.
//
// Local Services campaign conversions are not form leads. When the client
// has lead rows in the window, those rows are the LSA leads and the
// conversions are left out, the same rule as googleAdDays. When the client
// has no lead rows at all, the conversions stand in, and charged cannot be
// known, so the conversion count is used for both LSA fields.
//
// Call leads stay Google Ads call_view, HighLevel, and Meta call-ad calls.
// lsa_leads is the local_services_lead record (a call, a message or a
// booking). Those rows store no phone number, and call_view stores no
// phone number, so an LSA lead is not the same row as a call lead and is
// not subtracted from call_leads.

import { isLsaCampaign } from './lsaReport.js'

const day10 = (v) => String(v || '').slice(0, 10)

export function emptyClientWeek() {
  return {
    spend: 0,
    leads: 0,
    meta_spend: 0,
    google_spend: 0,
    lsa_spend: 0,
    lsa_conversions: 0,
    lsa_charged: 0,
    lsa_all: 0,
    contacts: 0,
    calls: { google: 0, highlevel: 0, meta: 0, meta_taps: 0, meta_call_ads: 0 },
  }
}

/** Add one google_campaign_daily row. LSA spend stays in google_spend and spend. */
export function addGoogleDay(side, row) {
  const amount = Number(row?.cost) || 0
  const conversions = Number(row?.conversions) || 0
  side.spend += amount
  side.google_spend += amount
  if (isLsaCampaign(row?.campaign_type, row?.campaign_name)) {
    side.lsa_spend += amount
    side.lsa_conversions += conversions
    return
  }
  side.leads += conversions
}

/** Add one lsa_leads row. Charged leads are counted apart from the rest. */
export function addLsaLead(side, row) {
  side.lsa_all += 1
  if (row?.lead_charged) side.lsa_charged += 1
}

/**
 * Which window a day belongs to. `week` is the first day of the last 7 days.
 * Days before that, back to the read's start, are the 7 days before.
 */
export function clientWeekSide(sums, id, date, week) {
  const s = sums.get(id) || { now: emptyClientWeek(), before: emptyClientWeek() }
  sums.set(id, s)
  return day10(date) >= week ? s.now : s.before
}

/**
 * The numbers a clients row returns for one window.
 * `fromLeadRows` is true when this client has any lsa_leads row in the read.
 */
export function finishClientWeek(side, { fromLeadRows = false, round = (n) => n } = {}) {
  const calls = side.calls || { google: 0, highlevel: 0, meta: 0, meta_taps: 0, meta_call_ads: 0 }
  const callLeads = calls.google + calls.highlevel + calls.meta
  const forms = side.leads
  const lsaLeads = fromLeadRows ? side.lsa_charged : side.lsa_conversions
  const lsaAll = fromLeadRows ? side.lsa_all : side.lsa_conversions
  const total = forms + callLeads + lsaLeads
  return {
    spend: round(side.spend),
    leads: round(total, 1),
    form_leads: round(forms, 1),
    call_leads: round(callLeads, 1),
    lsa_leads: round(lsaLeads, 1),
    lsa_leads_all: round(lsaAll, 1),
    calls: {
      google: round(calls.google, 1),
      highlevel: round(calls.highlevel, 1),
      meta: round(calls.meta, 1),
      meta_taps: round(calls.meta_taps, 1),
      meta_call_ads: round(calls.meta_call_ads, 1),
    },
    cost_per_lead: total > 0 ? round(side.spend / total) : null,
    form_cost_per_lead: forms > 0 ? round(side.spend / forms) : null,
    meta_spend: round(side.meta_spend),
    google_spend: round(side.google_spend),
    lsa_spend: round(side.lsa_spend),
    meta_contacts: Math.round(side.contacts || 0),
    ...(calls.meta_taps > 0 || calls.meta_call_ads > 0 ? { meta_note: 'Call taps are not leads. Meta call-ad calls are counted as leads.' } : {}),
  }
}
