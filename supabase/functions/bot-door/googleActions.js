// The Bot door: a client's Google Ads, with the CRM's own verdicts.
//
// Grok's first real run said it (2026-12-04): "Your CRM's ads data only
// returned Meta, so none of the 11 clients with Google turned on got Google
// verdicts." The door only ever handed a Bot Meta. This hands it Google too.
//
// THE VERDICTS ARE THE CRM'S OWN, the ones the Google section of a client's
// page shows (src/lib/googleSearchRules.js): which keywords are wasting
// money, which are too dear, which are winning, and which search terms
// should be blocked. A Bot is handed the answer; it does not work the
// numbers out again.
//
// Search wastes money differently from Meta. A campaign's total looks fine
// while a long tail of searches that were never going to call eats the
// budget. So what a Bot gets is not "pause this campaign" but the keywords
// and the search terms, worst first, with the dollars.
//
// ONLY WHAT IS STILL RUNNING IS HANDED OVER AS WORK. Most of these accounts
// have more Search campaigns switched off than on, and a keyword somebody
// already paused is not a finding. So a keyword or a search term is listed
// only while its campaign is running (and, for a keyword, while it is on);
// the rest are counted, and their money is left out of the totals.
//
// A WHOLE CAMPAIGN GETS A FLAG, because the keyword rules miss two things.
// Performance Max and Local Services have no keywords at all, and a Search
// campaign can spend real money across many keywords that are each too
// small to judge (the live data on 2026-12-04 had three running Search
// campaigns like that: spending, no conversions, no keyword marked waste).
// So the same two lines a keyword is held to are held to a running
// campaign's total: spending with no conversions, or too dear a conversion.
//
// THE CRM CANNOT CHANGE GOOGLE ADS. There is nothing here to approve into a
// change the way a Meta pause is: a Bot proposes a note naming what to block
// and what to pause, and a person does it in Google Ads.
//
// Plain JavaScript with the database handed in, bundled into model.js
// (`npm run bot-model`) and run in Node by scripts/check-bot-door.mjs.

import { RULES, diagnoseKeywords, negativeCandidates, wasteSummary } from '../../../src/lib/googleSearchRules.js'

/** How far back the Google numbers go, the same as the Meta ones. */
export const GOOGLE_DAYS = 30
/** How many keywords and search terms one answer lists. The rest are counted. */
export const GOOGLE_LISTED = 40

const round = (n) => Math.round(Number(n || 0) * 100) / 100
const isoDay = (d) => d.toISOString().slice(0, 10)
const KINDS = { SEARCH: 'Search', PERFORMANCE_MAX: 'Performance Max', LOCAL_SERVICES: 'Local Services', PAY_PER_LEAD: 'Local Services (pay per lead)', DISPLAY: 'Display', VIDEO: 'Video' }

/** Every row of a query, a thousand at a time (the API's page size). */
async function every(make) {
  const out = []
  for (let from = 0; from < 60000; from += 1000) {
    const { data, error } = await make().range(from, from + 999)
    if (error) throw new Error(error.message)
    out.push(...(data || []))
    if (!data || data.length < 1000) break
  }
  return out
}

/** One row per campaign over the window: what it spent and brought in, biggest first. */
export function campaignTotals(rows) {
  const by = new Map()
  for (const r of rows || []) {
    const id = String(r.campaign_id || r.campaign_name || '')
    const c = by.get(id) || { id, campaign: r.campaign_name || '(unnamed)', kind: '', status: '', day: '', spend: 0, clicks: 0, conversions: 0 }
    c.spend += Number(r.cost) || 0
    c.clicks += Number(r.clicks) || 0
    c.conversions += Number(r.conversions) || 0
    // What it is called and whether it is running are read off its newest day.
    if (String(r.date) >= c.day) {
      c.day = String(r.date)
      c.campaign = r.campaign_name || c.campaign
      c.kind = KINDS[String(r.campaign_type || '').toUpperCase()] || String(r.campaign_type || '')
      c.status = String(r.campaign_status || '').toUpperCase() === 'ENABLED' ? 'running' : String(r.campaign_status || '').toLowerCase() || 'unknown'
    }
    by.set(id, c)
  }
  return [...by.values()]
    .map(({ day: _day, ...c }) => ({ ...c, spend: round(c.spend), conversions: Math.round(c.conversions * 10) / 10, cost_per_conversion: c.conversions > 0 ? round(c.spend / c.conversions) : null }))
    .sort((a, b) => b.spend - a.spend)
}

/** The campaigns (ids) a search term showed in, the one it cost most in first. */
const showedIn = (terms, term) => {
  const cost = new Map()
  for (const r of terms || []) {
    if (String(r.search_term || '').toLowerCase() !== term || !r.campaign_id) continue
    cost.set(String(r.campaign_id), (cost.get(String(r.campaign_id)) || 0) + (Number(r.cost) || 0))
  }
  return [...cost.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id)
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const dollars = (n) => `$${round(n).toLocaleString('en-US')}`

/** What is wrong with a running campaign as a whole, by the lines a keyword is held to. Or null. */
export function campaignFlag(c, rules = RULES) {
  if (c.status !== 'running') return null
  if (c.conversions === 0 && c.spend >= rules.deadSpend) return `${dollars(c.spend)} spent with no conversions`
  if (c.cost_per_conversion !== null && c.cost_per_conversion > rules.badCpl) return `${dollars(c.cost_per_conversion)} a conversion, over the $${rules.badCpl} line`
  return null
}

/** A client's Google Ads as a Bot is handed them, from the three tables' rows. */
export function googleForBot({ campaigns, keywords, terms }) {
  if (!campaigns.length && !keywords.length && !terms.length) return { connected: true, note: `No Google Ads numbers in the last ${GOOGLE_DAYS} days.`, campaigns: [], keywords: [], search_terms_to_block: [] }
  const list = campaignTotals(campaigns)
  // A campaign the numbers do not name is taken as running: better looked at than missed.
  const off = new Set(list.filter((c) => c.status !== 'running').map((c) => c.id))
  const campaignOn = (r) => !off.has(String(r.campaign_id || r.campaign_name || ''))

  // Whether a keyword is on is read off its newest day, like a campaign.
  const newest = new Map()
  for (const r of keywords) {
    const key = `${r.ad_group_id}|${r.criterion_id}`
    const was = newest.get(key)
    if (!was || String(r.date) >= was.day) newest.set(key, { day: String(r.date), on: String(r.status || '').toUpperCase() === 'ENABLED' && campaignOn(r) })
  }
  const verdicts = diagnoseKeywords(keywords).map((k) => ({ ...k, running: newest.get(k.key)?.on !== false }))
  const live = verdicts.filter((k) => k.running)
  const block = negativeCandidates(terms.filter(campaignOn))
  const waste = wasteSummary(live, block)
  const count = (v) => live.filter((k) => k.verdict === v).length
  const acted = live.filter((k) => ['waste', 'expensive', 'winner'].includes(k.verdict))
  const stopped = verdicts.filter((k) => !k.running && ['waste', 'expensive'].includes(k.verdict)).length

  const spend = list.reduce((n, c) => n + c.spend, 0)
  const conversions = list.reduce((n, c) => n + c.conversions, 0)
  const flagged = list.map((c) => ({ ...c, flag: campaignFlag(c) }))
  const dead = flagged.filter((c) => c.flag && c.conversions === 0)
  const dear = flagged.filter((c) => c.flag && c.conversions > 0)
  const running = list.length - off.size
  const findings = [
    dead.length ? `${plural(dead.length, 'running campaign')} with no conversions, ${dollars(dead.reduce((n, c) => n + c.spend, 0))} spent` : '',
    dear.length ? `${plural(dear.length, 'running campaign')} over $${RULES.badCpl} a conversion` : '',
    waste.deadKeywords ? `${dollars(waste.wasted)} on ${plural(waste.deadKeywords, 'running keyword')} with no conversions` : '',
    count('expensive') ? `${plural(count('expensive'), 'keyword')} over $${RULES.badCpl} a conversion` : '',
    block.length ? `${plural(block.length, 'search term')} to block, ${dollars(waste.savable)} spent on them` : '',
  ].filter(Boolean)

  return {
    connected: true,
    window: `the last ${GOOGLE_DAYS} days, Google Ads`,
    in_a_line: !running ? 'No Google campaign is running.' : findings.length ? `${findings.join('; ')}.` : 'Nothing obviously wasted on what is running.',
    account: { spend: round(spend), clicks: list.reduce((n, c) => n + c.clicks, 0), conversions: Math.round(conversions * 10) / 10, cost_per_conversion: conversions > 0 ? round(spend / conversions) : null, campaigns_running: running },
    campaigns: flagged.map(({ id, ...c }) => ({ campaign_id: id, ...c })),
    wasted_on_running_keywords: waste.wasted,
    spent_on_search_terms_to_block: waste.savable,
    keywords: acted.slice(0, GOOGLE_LISTED).map((k) => ({ keyword: k.keyword, match: String(k.matchType).toLowerCase(), campaign: k.campaign, ad_group: k.adGroup, verdict: k.verdict, why: k.signal, spend: k.cost, clicks: k.clicks, conversions: k.conversions, cost_per_conversion: k.cpl })),
    keyword_counts: { waste: count('waste'), expensive: count('expensive'), winner: count('winner'), ok: count('ok'), too_young_to_judge: count('young'), waste_or_expensive_but_already_off: stopped },
    search_terms_to_block: block.slice(0, GOOGLE_LISTED).map((t) => ({ search_term: t.term, campaign_id: showedIn(terms, t.term)[0] || null, sure: t.certain, why: t.why.replace(' \u2014 ', ': '), spend: t.cost, clicks: t.clicks, campaign: t.campaign, matched_keyword: t.matchedKeyword })),
    search_terms_to_block_in_all: block.length,
    the_rules: {
      waste: `$${RULES.deadSpend} spent or ${RULES.deadClicks} clicks on one keyword, with no conversions`,
      expensive: `over $${RULES.badCpl} a conversion`,
      winner: `${RULES.winnerConversions} or more conversions`,
      a_search_term_to_block: `$${RULES.termDeadSpend} with no conversions, or $${RULES.junkTermSpend} on a search that is plainly not a customer (sure: true)`,
      a_campaign_flag: `the same two lines held to a whole running campaign: $${RULES.deadSpend} or more spent with no conversions, or over $${RULES.badCpl} a conversion`,
      a_conversion: 'whatever the account counts as one in Google Ads: a call, a form, a booked lead',
      listed: 'only keywords that are on, in campaigns that are running. Local Services and Performance Max have no keywords, so those are judged on the campaign line and its flag.',
    },
    what_to_do: 'If google_account says you may change Google Ads: pause a flagged campaign, or take its budget down, and block the search terms listed here, with google_act. Otherwise propose one note for this client naming them, with the dollars, and a person makes the change. If no campaign is running, say so in your report.',
  }
}

/**
 * Every search term the CRM would block for a client, and the campaigns each
 * showed in: what a Bot is allowed to add as a negative, and where
 * (googleHands.js). A Map of term => { campaigns: [ids], sure, spend }.
 */
export async function googleBlockList({ supabase, clientId, now = new Date() }) {
  const since = isoDay(new Date(now.getTime() - GOOGLE_DAYS * 86400000))
  const terms = await every(() => supabase.from('google_search_term_daily').select('id, client_id, date, campaign_id, campaign_name, ad_group_id, search_term, keyword_text, match_type, status, impressions, clicks, cost, conversions').eq('client_id', clientId).gte('date', since).order('id'))
  return new Map(negativeCandidates(terms).map((t) => [t.term, { campaigns: showedIn(terms, t.term), sure: t.certain, spend: t.cost }]))
}

/** A client's Google Ads over the last 30 days, with the verdicts. */
export async function googleAds({ supabase, clientId, now = new Date() }) {
  const since = isoDay(new Date(now.getTime() - GOOGLE_DAYS * 86400000))
  const [campaigns, keywords, terms] = await Promise.all([
    every(() => supabase.from('google_campaign_daily').select('id, campaign_id, campaign_name, campaign_type, campaign_status, date, clicks, cost, conversions').eq('client_id', clientId).gte('date', since).order('id')),
    every(() => supabase.from('google_keyword_daily').select('id, client_id, date, campaign_id, campaign_name, ad_group_id, ad_group_name, criterion_id, keyword_text, match_type, status, impressions, clicks, cost, conversions').eq('client_id', clientId).gte('date', since).order('id')),
    every(() => supabase.from('google_search_term_daily').select('id, client_id, date, campaign_id, campaign_name, ad_group_id, search_term, keyword_text, match_type, status, impressions, clicks, cost, conversions').eq('client_id', clientId).gte('date', since).order('id')),
  ])
  return googleForBot({ campaigns, keywords, terms })
}
