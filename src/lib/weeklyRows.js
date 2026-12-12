// The ad days behind the weekly status: four complete weeks of Meta and
// Google days plus the LSA weeks logged by hand, for every client, with the
// Supabase client passed in so the browser and the team-digest Edge
// Function run the same query.

import { fetchAllRows } from './pagedQuery.js'
import { addDays, today } from './dates.js'
import { reportWeeks } from './weeklyStatus.js'
import { legacySet, withoutLegacy } from './ourAds.js'
import { ourLeadRows } from './pplDays.js'

export async function fetchWeeklyRows(supabase, { day = today(), weeksBack = 0 } = {}) {
  const weeks = reportWeeks(day, weeksBack)
  const from = weeks[0]
  const to = addDays(weeks[weeks.length - 1], 6)
  const [metaRows, googleRows, lsaRows, legacyRows, leadRows, callRows, metaCallRows] = await Promise.all([
    fetchAllRows(() => supabase.from('ad_daily').select('id, client_id, campaign_id, date, leads, spend').gte('date', from).lte('date', to).order('id')).catch(() => []),
    fetchAllRows(() => supabase.from('google_campaign_daily').select('id, client_id, campaign_id, campaign_type, campaign_name, date, conversions, cost').gte('date', from).lte('date', to).order('id')).catch(() => []),
    supabase
      .from('weekly_kpis')
      .select('client_id, week_of, leads, ad_spend')
      .eq('channel', 'LSA')
      .gte('week_of', from)
      .lte('week_of', to)
      .then((r) => r.data || []),
    supabase.from('legacy_ad_campaigns').select('client_id, channel, campaign_id').then((r) => r.data || []).catch(() => []),
    // Google pay per lead: the leads Google reported (src/lib/pplDays.js).
    fetchAllRows(() => supabase.from('lsa_leads').select('id, client_id, created_date, lead_charged').gte('created_date', from).lte('created_date', to).order('id')).catch(() => []),
    fetchAllRows(() => supabase.from('call_leads').select('id, client_id, source, occurred_at, tally, counts_as_lead').eq('counts_as_lead', true).gte('occurred_at', `${from}T00:00:00Z`).lte('occurred_at', `${to}T23:59:59Z`).order('id')).catch(() => []),
    // contacts are call taps (not leads). call_ad_calls are Meta call-ad calls and do count.
    fetchAllRows(() => supabase.from('ad_daily').select('id, client_id, date, contacts, call_ad_calls').gte('date', from).lte('date', to).order('id')).catch(() => []),
  ])
  // Our ads only (src/lib/ourAds.js): a campaign the client was running
  // before the account was connected is not a week of our ads.
  const legacy = legacySet(legacyRows)
  return { day, weeksBack, metaRows: withoutLegacy(metaRows, legacy, 'meta'), googleRows: withoutLegacy(googleRows, legacy, 'google'), lsaRows, leadRows: ourLeadRows(leadRows, googleRows, legacy), callRows, metaCallRows }
}
