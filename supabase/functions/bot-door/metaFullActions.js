// The Bot door: Meta end to end, on a client an admin has given full reins.
//
// Two gates, both required. clients.bot_full_meta is the client. The key
// switch run_meta_ads is the key. Full access does not turn the switch on
// (handsPowers, NOT_IN_FULL_ACCESS). The Bot door cannot set the client flag.
//
// create_ad_set makes one paused lead ad set. Targeting is copied from any
// ad set in this client's account, including one in another campaign.
// Advantage audience settings are copied with the rest of the targeting.
// An optional location replaces only the places (cities and ZIPs). Age,
// gender and interests still come from that ad set, so a location without
// copy_targeting_from_ad_set_id is refused. Cities and ZIPs are resolved
// to Meta’s own keys by meta-manage. When the ad set holds the budget, the
// new line is taken from fund_from_ad_set_id: that ad set is lowered by the
// same amount first and keeps at least $1. If the new ad set is not
// created, that budget is put back. new_daily_budget is the other way, on
// an abo lead ad set only: new spend, not taken from anywhere, at most $50
// in the call and $50 per client per Eastern day. When the campaign holds
// the budget, no ad set budget is set and the campaign budget is not
// touched. fund_from does not raise a budget. The 20 percent raise cap
// does not apply to new_daily_budget, because nothing that already exists
// is raised.
//
// A website ad set is the same copy with a landing page instead of a form:
// destination website, or no lead form and a sales or website campaign.
// A lead_form_id with no destination stays a lead form, including on a
// sales campaign. The copy source for a website ad set can be any ad set
// in this client's account, so a new empty campaign can use a live one.
// No lead form. The budget, when the ad set holds it, comes from fund_from
// and that source keeps at least $5. The lead-form fund_from path is unchanged.
//
// create_campaign makes one paused website campaign, leads or sales.
// cbo takes its daily budget from fund_from first (the source keeps at
// least $5). abo sets no campaign budget. Always paused. The pixel is the
// one stored on the client, or pixel_id when none is stored.
// special_ad_categories left off stays []. A declared category is passed
// through, and a missing country becomes ["US"]. The category is written
// on the action log.
// new_daily_budget instead of fund_from makes one paused lead campaign
// (objective leads, budget_mode cbo) on its own budget. No pixel is
// required. why, or reason when why is left off, is required. At most $50
// a day in the call, and $50 of new daily budget per client per Eastern
// day. A name already in the account is refused. The Team page pauses it.
//
// ad_set_targeting only reads one ad set’s places, age, location types,
// Advantage audience, platforms, interests and custom audiences. Any open key.
// It does not write bot_actions and it does not count toward the day.
//
// update_ad_set_targeting changes location, location_types, advantage_audience,
// placements, or custom audiences. location is the same include and exclude
// as create_ad_set. It replaces the places. With location and no
// location_types, it is ["home"]. Cities are written without a country list.
// Age, gender and interests stay, except on a housing, employment, or
// financial special ad category, where a narrowed age or a gender is not
// sent. A city of 15 miles or more is accepted there. A ZIP, an exclusion,
// or a shorter radius is refused. Custom audiences stay unless
// custom_audiences or excluded_custom_audiences is sent. [] clears that list.
// The before targeting is stored on bot_actions.
// The Team page puts it back. Meta can refuse advantage_audience 0.
//
// ad_lead_forms only reads which lead form and destination each ad uses.
// Any open key, including a paused client. It does not write bot_actions
// and it does not count toward the day.
//
// ad_placement_assets only reads one ad's images and which placement each
// one serves. Any open key, including a paused client. It does not write
// bot_actions and it does not count toward the day.
//
// ad_copy only reads the primary texts, headlines and descriptions on an
// ad, or on the ads in the account. Any open key, including a paused
// client. It does not write bot_actions and it does not count toward the day.
//
// update_ad_description changes only the description. Meta will not edit a
// creative, so meta-manage makes a new one and points the same ad at it.
// One description replaces every description option. The same text already
// on the ad is left alone. dry_run writes nothing and does not count.
//
// swap_ad_lead_form changes only the lead form id, the same way: a new
// creative, the same ad id. The form has to be on the creative's Page and
// ACTIVE. dry_run writes nothing.
//
// update_ad_copy replaces the named word lists. A list left off stays.
// update_ad_cta changes only the button. Both rebuild the creative the
// same way update_ad_description does. dry_run writes nothing.
//
// duplicate_ad makes one new ad from a creative rebuilt from a published
// ad. Default PAUSED. The copy stays in the source ad set unless
// target_ad_set_id names another ad set in this client's account.
// lead_form_id on a website ad rebuilds it as a lead ad. link on a lead
// ad rebuilds it as a website ad. One ad a call, inside the four-ads
// publish limit. pause_original pauses the source ad. Both are logged.
//
// ad_media only reads the pictures and video on one published ad. Any open
// key. It does not write bot_actions and it does not count toward the day.
//
// set_meta_status pauses or turns on an ad or an ad set in this client's
// account. Campaigns and budgets are refused. Pausing an old ad is how
// related media is turned off. Nothing is deleted.
//
// set_bid_strategy sets LOWEST_COST_WITHOUT_CAP on a campaign or an ad set
// in this account. That is the only strategy, and it clears a cap. The
// value from before is written down.
//
// return_funding puts a logged lowering back and deletes the empty paused
// campaign or ad set this door created with fund_from. The 20 percent raise
// limit does not apply. The result cannot go above the budget from before
// the lowering. An object this door did not create, one that is not still
// paused, one with an active child, or one that has an ad, is refused.
//
// The lead form is checked through lead-forms, the CRM's own read of the
// Page. Publishing attaches the form. The ad set names the Page.
//
// THE CRM MAKES THE CHANGE. Nothing here talks to Meta. Each change is
// handed to meta-manage or lead-forms, written to bot_actions, and counted
// toward the day's limit.
//
// Plain JavaScript with what it needs handed in, bundled into model.js
// (`npm run bot-model`) and run in Node by scripts/check-bot-door.mjs.

import { adCreativeSlack, adsForStatus, storedCreatives } from '../../../src/lib/adSlack.js'
import { checkPublishLink } from '../../../src/lib/landingPages.js'
import { audienceForCreate, judgeUpdate } from '../_shared/adSetTargeting.js'
import { createAdSetFromScratch } from './adsetScratchActions.js'
import { categoryAsk, categoryLog, copiedPlacesProblem, judgeSpecialAdCategories, restrictedSpecial, specialLocationProblem } from '../_shared/specialAdCategory.js'
import { MIN_BUDGET, handsLimits, handsPowers, pauseMarks, spendsAChange } from './handsActions.js'
import { isDryRun } from '../_shared/dryRun.js'
import { callNowCta, resolveCallPhone, storedClientPhone } from '../_shared/callNowPhone.js'

function categoryPhrase(special) {
  const names = (special?.special_ad_categories || []).filter((name) => name && name !== 'NONE')
  return names.length ? `, declared ${names.join(' and ')}` : ''
}

function withManageNote(note, sent) {
  const extra = String(sent?.data?.note || '').trim()
  return extra ? `${note} ${extra}` : note
}

const NOT_ON = 'This key can only propose. An admin turns on "Let it act on its own" for it on the Team page. Until then, use propose.'
const NOT_TICKED = 'This key cannot run Meta ads end to end. An admin ticks "Run Meta ads" on the Team page. Full access does not turn that on. The client also needs full Meta reins. Until then, use propose.'

const clip = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n)
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const dollars = (cents) => (cents == null ? null : Math.round(Number(cents)) / 100)

/**
 * Both gates. null when this key may run Meta on this client.
 * A paused client is refused. The flag is checked even when the switch is on.
 */
export function metaReinsBlock(key, client) {
  if (client?.paused_at) return { status: 400, body: { error: `${client.name} is paused, so their ads are left as they are.` } }
  const powers = handsPowers(key)
  if (!client?.bot_full_meta) {
    return { status: 403, body: { error: `${client.name} does not have full Meta reins on. An admin turns that on for the client. The Bot door cannot. Until then, use propose.`, you_may: { run_meta_ads: powers.run_meta_ads === true } } }
  }
  if (!powers.acting) return { status: 403, body: { error: NOT_ON, you_can_act: false, you_may: { run_meta_ads: false } } }
  if (!powers.run_meta_ads) return { status: 403, body: { error: NOT_TICKED, you_may: { run_meta_ads: false } } }
  return null
}

/** why is required, and it is not clipped down to fit. */
export function whyOf(value) {
  const why = String(value ?? '').replace(/\s+/g, ' ').trim()
  if (!why || why.length > 500) return { error: 'why is needed, in 500 characters or fewer.' }
  return { why }
}

const MIN_CENTS = 100

/**
 * The budget on a new ad set. dailyBudget is dollars, or left off.
 * Campaign cents come from Meta (daily or lifetime means the campaign
 * holds the budget). fundFromDailyCents is the ad set the dollars come
 * from. The new line is that amount, and the source keeps at least $1.
 * Nothing is added when the campaign holds the budget.
 */
export function judgeNewAdSet({ dailyBudget, fundFromDailyCents, campaignDailyCents, campaignLifetimeCents }) {
  const cbo = Number(campaignDailyCents) > 0 || Number(campaignLifetimeCents) > 0
  const sent = dailyBudget !== undefined && dailyBudget !== null && String(dailyBudget).trim() !== ''
  if (cbo) {
    if (sent) return { refused: 'This campaign holds the budget. Leave daily_budget off. The campaign’s budget is not changed, and a new ad set does not get one of its own.' }
    return { cbo: true, daily_budget_cents: null }
  }
  if (!sent) return { refused: 'daily_budget is needed, in dollars a day, taken from fund_from_ad_set_id. That ad set keeps at least $1.' }
  const n = Number(dailyBudget)
  if (!Number.isFinite(n)) return { refused: 'daily_budget has to be a number of dollars a day.' }
  const want = Math.round(n * 100)
  if (want < MIN_CENTS) return { refused: 'daily_budget has to be at least $1.' }
  const source = Math.round(Number(fundFromDailyCents))
  if (!Number.isFinite(source) || source < MIN_CENTS) return { refused: 'That ad set has no daily budget to give. Nothing was created.' }
  const room = source - MIN_CENTS
  if (want > room) {
    const sourceDollars = (source / 100).toFixed(2)
    return {
      refused: room < MIN_CENTS
        ? `That ad set is at $${sourceDollars} a day. It has to keep $1, so it cannot fund a new ad set. Nothing was created.`
        : `$${(want / 100).toFixed(2)} a day is more than this ad set can give. It is at $${sourceDollars} a day and has to keep $1, so the most is $${(room / 100).toFixed(2)}. Nothing was created.`,
    }
  }
  return { cbo: false, daily_budget_cents: want, source_before_cents: source, source_after_cents: source - want }
}

/** What a spend-flat source keeps. A lead-form ad set still keeps $1. */
export const SPEND_FLAT_FLOOR = 5

/**
 * The budget on a new website campaign (cbo) or a new website ad set (abo).
 * dailyBudget is dollars. sourceDailyCents is the campaign or ad set the
 * dollars come from. It keeps at least $5. The new amount also stays inside
 * the key’s daily budget ceiling. Nothing is raised.
 */
export function judgeSpendFlat({ dailyBudget, sourceDailyCents, maxBudget }) {
  const sent = dailyBudget !== undefined && dailyBudget !== null && String(dailyBudget).trim() !== ''
  if (!sent) return { refused: `daily_budget is needed, in dollars a day, taken from fund_from. That campaign or ad set keeps at least $${SPEND_FLAT_FLOOR}.` }
  const n = Number(dailyBudget)
  if (!Number.isFinite(n)) return { refused: 'daily_budget has to be a number of dollars a day.' }
  const want = Math.round(n * 100)
  if (want < MIN_BUDGET * 100) return { refused: `daily_budget has to be at least $${MIN_BUDGET}.` }
  const ceiling = Math.round(Number(maxBudget) * 100)
  if (Number.isFinite(ceiling) && ceiling > 0 && want > ceiling) {
    return { refused: `$${(want / 100).toFixed(2)} a day is over your limit of $${(ceiling / 100).toFixed(2)}. Propose it instead.` }
  }
  const source = Math.round(Number(sourceDailyCents))
  if (!Number.isFinite(source) || source <= 0) return { refused: 'That campaign or ad set has no daily budget to give. Nothing was created.' }
  const floor = SPEND_FLAT_FLOOR * 100
  const room = source - floor
  if (want > room) {
    const sourceDollars = (source / 100).toFixed(2)
    return {
      refused: room < MIN_BUDGET * 100
        ? `That budget is at $${sourceDollars} a day. It has to keep $${SPEND_FLAT_FLOOR}, so it cannot fund a new one. Nothing was created.`
        : `$${(want / 100).toFixed(2)} a day is more than this can give. It is at $${sourceDollars} a day and has to keep $${SPEND_FLAT_FLOOR}, so the most is $${(room / 100).toFixed(2)}. Nothing was created.`,
    }
  }
  return { daily_budget_cents: want, source_before_cents: source, source_after_cents: source - want }
}

/** The most new daily budget one call, or one client in one Eastern day, may add. */
export const NEW_BUDGET_CAP = 50

/** Calendar date in America/New_York, YYYY-MM-DD. */
export function etDateKey(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
}

/** Midnight at the start of the Eastern calendar day that holds now, as a Date. */
export function etDayStart(now = new Date()) {
  const date = etDateKey(now)
  const probe = new Date(`${date}T12:00:00Z`)
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', timeZoneName: 'shortOffset' }).formatToParts(probe)
  const name = parts.find((part) => part.type === 'timeZoneName')?.value || 'GMT-5'
  const match = /GMT([+-])(\d{1,2})(?::(\d{2}))?/.exec(name)
  const offsetMin = match ? (match[1] === '-' ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3] || 0)) : -300
  return new Date(new Date(`${date}T00:00:00Z`).getTime() - offsetMin * 60000)
}

/**
 * A brand-new daily budget, in dollars. Not taken from another campaign or
 * ad set, so the 20 percent raise cap does not apply. At least $1, at most
 * $50 in this call, and alreadyCents plus this call stays at most $50 for
 * the client’s Eastern day. The key’s own ceiling still applies when it is
 * tighter.
 */
export function judgeNewBudget(dailyBudget, { alreadyCents = 0, maxBudget } = {}) {
  const sent = dailyBudget !== undefined && dailyBudget !== null && String(dailyBudget).trim() !== ''
  if (!sent) return { refused: 'new_daily_budget is needed, in dollars a day.' }
  const n = Number(dailyBudget)
  if (!Number.isFinite(n)) return { refused: 'new_daily_budget has to be a number of dollars a day.' }
  const want = Math.round(n * 100)
  if (want < MIN_CENTS) return { refused: 'new_daily_budget has to be at least $1. Nothing was created.' }
  if (want > NEW_BUDGET_CAP * 100) {
    return { refused: `$${(want / 100).toFixed(2)} a day is over the $50 cap for new budget. Nothing was created.` }
  }
  const ceiling = Math.round(Number(maxBudget) * 100)
  if (Number.isFinite(ceiling) && ceiling > 0 && want > ceiling) {
    return { refused: `$${(want / 100).toFixed(2)} a day is over your limit of $${(ceiling / 100).toFixed(2)}. Propose it instead.` }
  }
  const used = Math.max(0, Math.round(Number(alreadyCents) || 0))
  if (used + want > NEW_BUDGET_CAP * 100) {
    const left = Math.max(0, NEW_BUDGET_CAP * 100 - used)
    return {
      refused: `That would put new daily budget at $${((used + want) / 100).toFixed(2)} for this client today (Eastern time). The cap is $50 a day. $${(left / 100).toFixed(2)} is left. Nothing was created.`,
    }
  }
  return { daily_budget_cents: want, daily_budget: want / 100 }
}

function freshBudgetSent(body) {
  return body?.new_daily_budget != null && String(body.new_daily_budget).trim() !== ''
}

/** why, or reason when a new budget is set and why was left off. */
function whyText(body) {
  const why = String(body?.why ?? '')
  if (why.replace(/\s+/g, ' ').trim()) return body.why
  if (freshBudgetSent(body) && body?.reason != null) return body.reason
  return body?.why
}

function agencyName(raw) {
  const clean = clip(raw, 200)
  if (!clean) return ''
  return clean.toUpperCase().startsWith('WC_') ? clean : `WC_${clean}`
}

function namedLike(list, raw) {
  const marked = agencyName(raw).toLowerCase()
  const plain = clip(raw, 200).toLowerCase()
  return (list || []).find((row) => {
    const n = clip(row?.name ?? row?.object_name, 200).toLowerCase()
    return Boolean(n) && (n === marked || n === plain)
  }) || null
}

/** Dollars of new budget this client already added today, Eastern time. Cents. */
export async function newBudgetSpent(supabase, clientId, now) {
  const start = etDayStart(now).toISOString()
  const day = etDateKey(now)
  const { data, error } = await supabase.from('bot_actions').select('after, status, kind, created_at').eq('client_id', clientId).in('kind', ['create_campaign', 'create_ad_set']).eq('status', 'done').gte('created_at', start)
  if (error) throw new Error(error.message)
  let cents = 0
  for (const row of data || []) {
    if (row.after?.new_budget !== true) continue
    if (etDateKey(new Date(row.created_at)) !== day) continue
    const amount = Number(row.after.daily_budget)
    if (Number.isFinite(amount) && amount > 0) cents += Math.round(amount * 100)
  }
  return cents
}

/** A campaign or ad set name already in the account, or already created through this door. */
export async function takenName(supabase, clientId, kind, list, raw) {
  const live = namedLike(list, raw)
  if (live) return String(live.name || agencyName(raw))
  const { data, error } = await supabase.from('bot_actions').select('object_name, status, kind').eq('client_id', clientId).eq('kind', kind).eq('status', 'done')
  if (error) throw new Error(error.message)
  const logged = namedLike(data || [], raw)
  return logged ? String(logged.object_name || agencyName(raw)) : ''
}

/** fund_from on a spend-flat create. missing when it was left off. */
export function fundFromOf(raw) {
  if (raw == null || raw === '') return { missing: true }
  if (typeof raw !== 'object' || Array.isArray(raw)) return { error: 'fund_from has to be { level: "campaign" or "ad_set", id }.' }
  const level = String(raw.level || '').trim()
  if (level !== 'campaign' && level !== 'ad_set') return { error: 'fund_from.level has to be campaign or ad_set.' }
  const id = String(raw.id || '').trim()
  if (!id || id.length > 64) return { error: 'fund_from.id is needed: a campaign or an ad set in this client’s ad account.' }
  return { level, id }
}

function objectiveOf(raw) {
  const v = String(raw || '').trim().toLowerCase()
  if (v === 'leads') return { objective: 'OUTCOME_LEADS' }
  if (v === 'sales') return { objective: 'OUTCOME_SALES' }
  return { error: 'objective has to be leads or sales.' }
}

function pixelOf(body, client, hinted) {
  const sent = String(body?.pixel_id || '').trim()
  const stored = String(client?.meta_pixel_id || hinted || '').trim()
  const id = sent || stored
  if (!id) return { error: 'pixel_id is needed. This client has no pixel stored in the CRM.' }
  if (!/^\d{5,20}$/.test(id)) return { error: 'pixel_id has to be the pixel’s id, digits only.' }
  return { pixel_id: id }
}

function budgetModeOf(raw) {
  const mode = String(raw || '').trim().toLowerCase()
  if (mode === 'cbo' || mode === 'abo') return { mode }
  return { error: 'budget_mode has to be cbo or abo. cbo sets the daily budget on the campaign. abo leaves it for the ad sets.' }
}

// US states, so “Meridian, MS” and “Meridian, Mississippi” name the same place.
const STATE_BY_CODE = {
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware', DC: 'District of Columbia', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming',
}
const STATE_BY_NAME = Object.fromEntries(Object.entries(STATE_BY_CODE).map(([code, name]) => [name.toLowerCase(), code]))
const MAX_PLACES = 25
const normPlace = (v) => String(v ?? '').toLowerCase().replace(/\./g, '').replace(/\s+/g, ' ').trim()

function usState(raw) {
  const text = String(raw ?? '').replace(/\./g, '').replace(/\s+/g, ' ').trim()
  if (/^[A-Za-z]{2}$/.test(text)) {
    const code = text.toUpperCase()
    return STATE_BY_CODE[code] ? { code, name: STATE_BY_CODE[code] } : null
  }
  const code = STATE_BY_NAME[text.toLowerCase()]
  return code ? { code, name: STATE_BY_CODE[code] } : null
}

function parseCity(raw) {
  const text = String(raw ?? '').replace(/\s+/g, ' ').trim()
  if (!text) return { error: 'A city is needed, like “Meridian, MS”.' }
  const comma = text.lastIndexOf(',')
  if (comma === -1) return { name: text, state: null, label: text }
  const name = text.slice(0, comma).trim()
  const stateRaw = text.slice(comma + 1).trim()
  if (!name) return { error: `“${clip(text, 80)}” needs a city name before the comma.` }
  const state = usState(stateRaw)
  if (!state) return { error: `“${clip(stateRaw, 40)}” is not a US state. Name the city like “Meridian, MS”.` }
  return { name, state, label: `${name}, ${state.code}` }
}

/** A city radius Meta will accept: 10 to 50 miles, or none for the city itself. Out of range is refused. */
function cityRadius(value, label) {
  if (value === undefined || value === null || String(value).trim() === '') return { radius_miles: null }
  const n = Number(value)
  if (!Number.isFinite(n) || Math.abs(n - Math.round(n)) > 1e-6) return { error: `radius_miles for ${label} has to be a whole number of miles.` }
  const miles = Math.round(n)
  if (miles !== 0 && (miles < 10 || miles > 50)) {
    const unit = miles === 1 ? 'mile' : 'miles'
    return { error: `A city radius has to be 10 to 50 miles, or 0 (or left off) for the city itself. ${miles} ${unit} is outside that. Nothing was created.` }
  }
  return { radius_miles: miles === 0 ? null : miles }
}

function parsePlace(item, side) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return { error: `Each place in location.${side} has to be { city } or { zip }.` }
  const hasCity = item.city != null && String(item.city).trim() !== ''
  const hasZip = item.zip != null && String(item.zip).trim() !== ''
  if (hasCity === hasZip) return { error: `Each place in location.${side} names a city or a ZIP, not both.` }
  const radiusSent = item.radius_miles !== undefined && item.radius_miles !== null && String(item.radius_miles).trim() !== ''
  if (hasZip) {
    const zip = String(item.zip).trim()
    if (!/^\d{5}$/.test(zip)) return { error: `A ZIP has to be 5 digits. “${clip(zip, 20)}” is not.` }
    if (radiusSent) return { error: `A ZIP has no radius. Leave radius_miles off ${zip}.` }
    return { type: 'zip', zip, label: zip }
  }
  const city = parseCity(item.city)
  if (city.error) return city
  const radius = cityRadius(item.radius_miles, city.label)
  if (radius.error) return radius
  return { type: 'city', name: city.name, state: city.state, label: city.label, radius_miles: radius.radius_miles }
}

function parsePlaceList(list, side, required) {
  if (list == null) return required ? { error: 'location.include needs at least one city or ZIP.' } : { places: [] }
  if (!Array.isArray(list)) return { error: `location.${side} has to be a list of { city } or { zip }.` }
  if (required && !list.length) return { error: 'location.include needs at least one city or ZIP.' }
  if (list.length > MAX_PLACES) return { error: `location.${side} takes ${MAX_PLACES} places at most.` }
  const places = []
  for (const item of list) {
    const place = parsePlace(item, side)
    if (place.error) return place
    places.push(place)
  }
  return { places }
}

/**
 * The optional location on create_ad_set. null when it was left off.
 * Radius is checked here, before any call to Meta. A bad one is refused.
 * The copy source is still required: this only names the places.
 */
export function judgeLocation(location) {
  if (location === undefined || location === null) return { off: true }
  if (typeof location !== 'object' || Array.isArray(location)) return { error: 'location has to be { include: [...], exclude: [...] }.' }
  const include = parsePlaceList(location.include, 'include', true)
  if (include.error) return include
  const exclude = parsePlaceList(location.exclude, 'exclude', false)
  if (exclude.error) return exclude
  return { off: false, include: include.places, exclude: exclude.places }
}

function candidateOf(row) {
  const out = {
    key: String(row.key || ''),
    name: String(row.name || ''),
    type: String(row.type || ''),
    region: String(row.region || ''),
    country_code: String(row.country_code || 'US'),
  }
  if (row.primary_city) out.primary_city = String(row.primary_city)
  return out
}

function regionMatches(row, state) {
  if (!state) return true
  const region = normPlace(row.region)
  return region === normPlace(state.name) || region === state.code.toLowerCase()
}

function pickCity(place, locations) {
  const rows = (locations || []).filter((r) => String(r.type || 'city') === 'city' && (!r.country_code || r.country_code === 'US'))
  const exact = rows.filter((r) => normPlace(r.name) === normPlace(place.name))
  const pool = place.state ? exact.filter((r) => regionMatches(r, place.state)) : exact
  const shown = (pool.length ? pool : exact.length ? exact : rows).slice(0, 8).map(candidateOf)
  if (pool.length === 1) return { hit: pool[0] }
  if (!pool.length) return { error: place.state ? `No city “${place.name}” in ${place.state.name}.` : `No city “${place.name}” was found in the US.`, candidates: shown }
  return {
    error: place.state ? `“${place.label}” matches more than one city.` : `“${place.name}” matches more than one city. Name the state, like “Meridian, MS”.`,
    candidates: shown,
  }
}

function pickZip(place, locations) {
  const rows = (locations || []).filter((r) => String(r.type || 'zip') === 'zip' && (!r.country_code || r.country_code === 'US'))
  const exact = rows.filter((r) => {
    const key = String(r.key || '')
    const name = String(r.name || '')
    return name === place.zip || key === place.zip || key === `US:${place.zip}`
  })
  const shown = (exact.length ? exact : rows).slice(0, 8).map(candidateOf)
  if (exact.length === 1) return { hit: exact[0] }
  if (!exact.length) return { error: `No ZIP ${place.zip} was found in the US.`, candidates: shown }
  return { error: `ZIP ${place.zip} matches more than one place.`, candidates: shown }
}

/** Ask meta-manage to resolve each place. The first miss stops the create. */
async function resolveLocation({ ask, client, spec }) {
  const resolved = []
  for (const place of [...spec.include.map((p) => ({ ...p, side: 'include' })), ...spec.exclude.map((p) => ({ ...p, side: 'exclude' }))]) {
    const found = await ask('meta-manage', {
      action: 'search_geolocation',
      client_id: client.id,
      location_type: place.type,
      q: place.type === 'zip' ? place.zip : place.name,
    })
    if (!found.ok) return { status: 502, error: `The CRM could not look up ${place.label}: ${clip(found.error, 300)}` }
    const pick = place.type === 'zip' ? pickZip(place, found.data?.locations) : pickCity(place, found.data?.locations)
    if (pick.error) return { status: 400, error: pick.error, candidates: pick.candidates || [] }
    resolved.push({ ...place, hit: pick.hit })
  }
  return { resolved }
}

function placesToGeo(resolved, side) {
  const cities = []
  const zips = []
  const echo = []
  for (const place of resolved.filter((p) => p.side === side)) {
    const hit = place.hit || {}
    if (place.type === 'city') {
      const city = { key: String(hit.key) }
      if (place.radius_miles) {
        city.radius = place.radius_miles
        city.distance_unit = 'mile'
      }
      cities.push(city)
      echo.push({
        type: 'city',
        key: String(hit.key),
        name: String(hit.name || place.name),
        region: String(hit.region || place.state?.name || ''),
        radius_miles: place.radius_miles || 0,
        ...(place.radius_miles ? { distance_unit: 'mile' } : {}),
      })
    } else {
      zips.push({ key: String(hit.key) })
      echo.push({ type: 'zip', key: String(hit.key), name: String(hit.name || place.zip), region: String(hit.region || '') })
    }
  }
  const geo = {}
  if (cities.length) geo.cities = cities
  if (zips.length) geo.zips = zips
  return { geo, echo }
}

function locatedFrom(resolved) {
  const include = placesToGeo(resolved, 'include')
  const exclude = placesToGeo(resolved, 'exclude')
  return {
    geo_locations: include.geo,
    ...(Object.keys(exclude.geo).length ? { excluded_geo_locations: exclude.geo } : {}),
    include: include.echo,
    exclude: exclude.echo,
  }
}

function ageSummary(min, max) {
  if (min == null && max == null) return null
  const bottom = min == null ? '18' : String(min)
  const top = max == null || Number(max) >= 65 ? '65+' : String(max)
  return `${bottom} to ${top}`
}

function genderSummary(genders) {
  const list = (Array.isArray(genders) ? genders : []).map(Number)
  const men = list.includes(1)
  const women = list.includes(2)
  if (men && !women) return 'men'
  if (women && !men) return 'women'
  return 'all'
}

/**
 * One ad set’s places, read off Meta. Any open key. The id has to be in
 * this client’s account, the same check set_meta_status uses. Nothing is
 * written and the day’s limit is not touched.
 */
async function readAdSetTargeting({ client, body, ask }) {
  if (!client.meta_ad_account_id) return { status: 400, body: { error: `${client.name} has no Meta ad account connected.` } }
  const id = String(body.ad_set_id || '').trim()
  if (!id) return { status: 400, body: { error: 'ad_set_id is needed: an ad set from the account action.' } }
  const read = await ask('meta-manage', { action: 'overview', client_id: client.id })
  if (!read.ok) return { status: 502, body: { error: `The CRM could not read this account from Meta: ${clip(read.error, 300)}` } }
  const found = (read.data?.adsets || []).find((s) => String(s.id) === id)
  if (!found) return { status: 400, body: { error: 'ad_set_id is not an ad set in this client’s ad account.' } }
  const detail = await ask('meta-manage', { action: 'adset_targeting', client_id: client.id, ad_set_id: id })
  if (!detail.ok) return { status: 502, body: { error: `The CRM could not read that ad set’s targeting: ${clip(detail.error, 300)}` } }
  const data = detail.data || {}
  return {
    status: 200,
    body: {
      ad_set: { id, name: String(found.name || id), campaign_id: String(found.campaign_id || ''), status: stateOf(found) },
      geo_locations: data.geo_locations || {},
      excluded_geo_locations: data.excluded_geo_locations || {},
      age: { min: data.age_min ?? null, max: data.age_max ?? null, summary: ageSummary(data.age_min, data.age_max) },
      gender: { summary: genderSummary(data.genders) },
      targeting_automation: {
        advantage_audience: data.targeting_automation?.advantage_audience === 0 || data.targeting_automation?.advantage_audience === 1
          ? data.targeting_automation.advantage_audience
          : null,
      },
      publisher_platforms: Array.isArray(data.publisher_platforms) ? data.publisher_platforms : [],
      facebook_positions: Array.isArray(data.facebook_positions) ? data.facebook_positions : [],
      instagram_positions: Array.isArray(data.instagram_positions) ? data.instagram_positions : [],
      messenger_positions: Array.isArray(data.messenger_positions) ? data.messenger_positions : [],
      audience_network_positions: Array.isArray(data.audience_network_positions) ? data.audience_network_positions : [],
      whatsapp_positions: Array.isArray(data.whatsapp_positions) ? data.whatsapp_positions : [],
      flexible_spec: Array.isArray(data.flexible_spec) ? data.flexible_spec : [],
      custom_audiences: Array.isArray(data.custom_audiences) ? data.custom_audiences : [],
      excluded_custom_audiences: Array.isArray(data.excluded_custom_audiences) ? data.excluded_custom_audiences : [],
      note: 'Read only. Nothing was changed, and this does not count toward the day’s limit.',
    },
  }
}

/** location_types, advantage_audience and custom audiences for a create, or an error. */
function audienceFields(body, location) {
  if (body.placements != null) return { error: 'placements is set with update_ad_set_targeting, not on a new ad set.' }
  const judged = audienceForCreate(body, { locationOn: location && !location.off })
  if (judged.error) return judged
  const fields = {}
  if (judged.location_types) fields.location_types = judged.location_types
  if (judged.advantage_audience === 0 || judged.advantage_audience === 1) {
    fields.targeting_automation = { advantage_audience: judged.advantage_audience }
  }
  if (judged.custom_audiences_set) fields.custom_audiences = judged.custom_audiences
  if (judged.excluded_custom_audiences_set) fields.excluded_custom_audiences = judged.excluded_custom_audiences
  return { fields }
}

/** Every supplied audience id has to be on this client's ad account. Empty lists are a clear, not a lookup. */
export async function audiencesAllowed(ask, client, fields) {
  const wanted = []
  for (const key of ['custom_audiences', 'excluded_custom_audiences']) {
    if (!Array.isArray(fields?.[key])) continue
    for (const item of fields[key]) wanted.push(String(item?.id || ''))
  }
  if (!wanted.length) return null
  const listed = await ask('meta-manage', { action: 'custom_audiences', client_id: client.id })
  if (!listed.ok) return { status: 502, body: { error: `The CRM could not read this account’s custom audiences: ${clip(listed.error, 300)}` } }
  const known = new Set((listed.data?.audiences || []).map((row) => String(row?.id || '')))
  const missing = wanted.find((id) => !known.has(id))
  if (!missing) return null
  const why = listed.data?.truncated
    ? `Custom audience ${missing} was not in the audiences read from ${client.name}'s ad account. Nothing was changed.`
    : `Custom audience ${missing} is not on ${client.name}'s ad account. Nothing was changed.`
  return { status: 400, body: { error: why } }
}

function metaSaid(sent) {
  const detail = sent.data?.detail || {}
  const code = [detail.code, detail.subcode].filter((n) => n !== undefined && n !== null && n !== '').join(' / ')
  const message = sent.error || sent.data?.error || 'Meta refused the change.'
  return code ? `Meta said no: ${message} (#${code})` : `Meta said no: ${message}`
}

const MAX_AD_IDS = 50

/** ad_ids from the Bot, or an error. An empty list means it was left off. */
function adIdsOf(raw) {
  if (raw == null || raw === '') return { ids: [] }
  if (!Array.isArray(raw)) return { error: 'ad_ids has to be a list of ad ids, 50 at most.' }
  if (raw.length > MAX_AD_IDS) return { error: 'ad_ids takes 50 ads at most.' }
  if (!raw.length) return { error: 'ad_ids needs at least one id, or leave it off to list the ads in the account.' }
  const ids = []
  const seen = new Set()
  for (const item of raw) {
    if (item == null || typeof item === 'object') return { error: 'Each entry in ad_ids has to be an ad id from the account action.' }
    const id = String(item).trim()
    if (!id || id.length > 64) return { error: 'Each entry in ad_ids has to be an ad id from the account action.' }
    if (!seen.has(id)) {
      seen.add(id)
      ids.push(id)
    }
  }
  return { ids }
}

/**
 * Which lead form and destination each ad uses. Any open key. Nothing is
 * written and the day’s limit is not touched. With no ad set and no ad ids,
 * meta-manage lists the account, 100 ads at most.
 */
async function readAdLeadForms({ client, body, ask }) {
  if (!client.meta_ad_account_id) return { status: 400, body: { error: `${client.name} has no Meta ad account connected.` } }
  const adSetId = String(body.ad_set_id || '').trim()
  const ids = adIdsOf(body.ad_ids)
  if (ids.error) return { status: 400, body: { error: ids.error } }
  if (adSetId || ids.ids.length) {
    const read = await ask('meta-manage', { action: 'overview', client_id: client.id })
    if (!read.ok) return { status: 502, body: { error: `The CRM could not read this account from Meta: ${clip(read.error, 300)}` } }
    if (adSetId && !(read.data?.adsets || []).some((s) => String(s.id) === adSetId)) {
      return { status: 400, body: { error: 'ad_set_id is not an ad set in this client’s ad account.' } }
    }
    for (const id of ids.ids) {
      const ad = (read.data?.ads || []).find((row) => String(row.id) === id)
      if (!ad) return { status: 400, body: { error: 'ad_ids includes an ad that is not in this client’s ad account.' } }
      if (adSetId && String(ad.adset_id || '') !== adSetId) return { status: 400, body: { error: 'ad_ids includes an ad that is not in that ad set.' } }
    }
  }
  const detail = await ask('meta-manage', {
    action: 'ad_lead_forms',
    client_id: client.id,
    ...(adSetId ? { ad_set_id: adSetId } : {}),
    ...(ids.ids.length ? { ad_ids: ids.ids } : {}),
  })
  if (!detail.ok) return { status: 502, body: { error: `The CRM could not read these ads’ lead forms: ${clip(detail.error, 300)}` } }
  const data = detail.data || {}
  return {
    status: 200,
    body: {
      ads: Array.isArray(data.ads) ? data.ads : [],
      ...(data.limit != null ? { limit: data.limit } : {}),
      ...(data.truncated ? { truncated: true } : {}),
      note: 'Read only. Nothing was changed, and this does not count toward the day’s limit.',
    },
  }
}

/** A form id from lead_forms, on this client's Page, not archived. */
export async function formOnPage({ ask, client, formId }) {
  const id = String(formId || '').trim()
  if (!/^\d{5,30}$/.test(id)) return { error: 'lead_form_id has to be the form’s id from lead_forms.' }
  if (!client.meta_page_id) return { error: `${client.name} has no Facebook Page set in the CRM. A lead form lives on the Page.` }
  const listed = await ask('lead-forms', { action: 'list', client_id: client.id })
  if (!listed.ok) return { error: `The CRM could not read this Page’s forms: ${clip(listed.error, 300)}` }
  const form = (listed.data?.forms || []).find((f) => String(f.id) === id)
  if (!form) return { error: 'That lead form is not on this client’s Facebook Page.' }
  if (String(form.status || '').toUpperCase() === 'ARCHIVED') return { error: 'That lead form is archived.' }
  return { form: { id: String(form.id), name: String(form.name || form.id) } }
}

const STAMP_IN_PATH = /\/(\d{10,})-/

/**
 * Marks this key's own unapproved statics approved, and writes one
 * bot_actions row per stamp. The caller has already checked both gates
 * and that this key dropped them.
 */
export async function approveOwnStatics({ supabase, client, bot, stamps, why }) {
  const want = new Set(stamps.map(String))
  const { data, error } = await supabase.from('client_files').select('storage_path').eq('client_id', client.id).eq('made_by_bot', bot).is('bot_approved_at', null)
  if (error) throw new Error(error.message)
  const paths = (data || []).map((f) => String(f.storage_path || '')).filter((p) => {
    const m = p.match(STAMP_IN_PATH)
    return m && want.has(m[1])
  })
  if (!paths.length) return { approved: 0 }
  const now = new Date().toISOString()
  const upd = await supabase.from('client_files').update({ bot_approved_at: now, bot_approved_by: bot }).eq('client_id', client.id).eq('made_by_bot', bot).is('bot_approved_at', null).in('storage_path', paths)
  if (upd.error) throw new Error(upd.error.message)
  for (const stamp of want) {
    const { error: logErr } = await supabase.from('bot_actions').insert({
      client_id: client.id,
      bot,
      kind: 'approve_static',
      level: 'ad',
      object_id: stamp,
      object_name: stamp,
      before: { bot_approved_at: null },
      after: { bot_approved_by: bot, stamp },
      summary: `Approved static ${stamp}, which this key dropped`,
      why,
      status: 'done',
    })
    if (logErr) throw new Error(logErr.message)
  }
  return { approved: want.size }
}

async function usedToday(supabase, bot, now) {
  const dayAgo = new Date(now.getTime() - 86400000).toISOString()
  const { data, error } = await supabase.from('bot_actions').select('kind, status').eq('bot', bot).gte('created_at', dayAgo)
  if (error) throw new Error(error.message)
  return (data || []).filter(spendsAChange).length
}

function sourceOf(image, found) {
  const hash = String(image?.hash || '')
  const byHash = hash
    ? (found.rows || []).find((row) => {
        const hashes = row?.meta_image_hashes
        if (!hashes || typeof hashes !== 'object') return false
        return Object.values(hashes).some((value) => String(value) === hash)
      })
    : null
  const row = byHash || found.byStamp
  if (!row) return null
  return { static_id: String(row.id || ''), stamp: String(row.stamp || ''), title: String(row.hook || '') }
}

/** The CRM static this ad was published from, if one is on record. Read only. */
async function staticForAd({ supabase, client, adId }) {
  try {
    const published = await supabase.from('published_ads').select('stamp, ad_id').eq('client_id', client.id).eq('ad_id', adId)
    if (published.error) return { byStamp: null, rows: [] }
    const stamp = (published.data || []).map((row) => String(row.stamp || '')).find(Boolean) || ''
    const saved = await supabase.from('saved_ads').select('id, stamp, hook, meta_image_hashes').eq('client_id', client.id)
    if (saved.error) return { byStamp: null, rows: [] }
    const rows = saved.data || []
    const byStamp = stamp ? rows.find((row) => String(row.stamp) === stamp) || null : null
    return { byStamp, rows }
  } catch {
    return { byStamp: null, rows: [] }
  }
}

/**
 * Which image serves Stories, Reels and the feed. Any open key. Nothing is
 * written and the day’s limit is not touched.
 */
async function readAdPlacementAssets({ supabase, client, body, ask }) {
  if (!client.meta_ad_account_id) return { status: 400, body: { error: `${client.name} has no Meta ad account connected.` } }
  const adId = String(body.ad_id || '').trim()
  if (!adId || adId.length > 64) return { status: 400, body: { error: 'ad_id is needed: an ad from the account action, in this client’s ad account.' } }
  const read = await ask('meta-manage', { action: 'overview', client_id: client.id })
  if (!read.ok) return { status: 502, body: { error: `The CRM could not read this account from Meta: ${clip(read.error, 300)}` } }
  const ad = (read.data?.ads || []).find((row) => String(row.id) === adId)
  if (!ad) return { status: 400, body: { error: 'ad_id is not an ad in this client’s ad account.' } }
  const detail = await ask('meta-manage', { action: 'ad_placement_assets', client_id: client.id, ad_id: adId })
  if (!detail.ok) return { status: 502, body: { error: `The CRM could not read this ad’s placements: ${clip(detail.error, 300)}` } }
  const data = detail.data || {}
  const images = Array.isArray(data.images) ? data.images : []
  const found = await staticForAd({ supabase, client, adId })
  return {
    status: 200,
    body: {
      ad_id: String(data.ad_id || adId),
      name: String(data.name || ad.name || ''),
      effective_status: String(data.effective_status || ''),
      ad_set_id: String(data.ad_set_id || ad.adset_id || ''),
      creative_id: data.creative_id ?? null,
      per_placement: Boolean(data.per_placement),
      placement_note: data.placement_note || null,
      images: images.map((image) => ({ ...image, source: sourceOf(image, found) })),
      videos: Array.isArray(data.videos) ? data.videos : [],
      rules: Array.isArray(data.rules) ? data.rules : [],
      serves: data.serves || { story: null, reels: null, feed: null },
      note: 'Read only. Nothing was changed, and this does not count toward the day’s limit.',
    },
  }
}

const stateOf = (o) => {
  const s = String(o?.effective_status || o?.status || '').toUpperCase()
  if (s === 'ACTIVE') return 'on'
  if (s === 'PAUSED') return 'paused'
  if (s === 'ARCHIVED') return 'archived'
  return s ? s.toLowerCase() : 'unknown'
}

function moneyRow(cents) {
  return dollars(cents)
}

export async function logAction(supabase, row) {
  const { error } = await supabase.from('bot_actions').insert(row)
  if (error) throw new Error(error.message)
}

/** A campaign or ad set in this client's overview, by id. */
function fundedRow(overview, fund) {
  const list = fund.level === 'campaign' ? overview.campaigns || [] : overview.adsets || []
  return list.find((row) => String(row.id) === fund.id) || null
}

/**
 * Website mode for create_ad_set. destination website always is. A
 * lead_form_id with no destination stays a lead form, including when the
 * campaign objective is sales, and that path does not read the log. With
 * no lead form, a sales campaign, a sibling ad set already aimed at a
 * website, or a website campaign this door created is website mode.
 */
async function websiteOf({ supabase, client, body, campaign, overview }) {
  const dest = String(body.destination || '').trim().toLowerCase()
  if (dest && dest !== 'website' && dest !== 'instant_form' && dest !== 'form' && dest !== 'lead_form') {
    return { error: 'destination has to be website, or left off for an instant form.' }
  }
  if (dest === 'instant_form' || dest === 'form' || dest === 'lead_form') return { website: false }
  const objective = String(campaign.objective || '').toUpperCase()
  const sales = objective === 'OUTCOME_SALES'
  if (dest === 'website') return { website: true, sales }
  if (String(body.lead_form_id || body.form_id || '').trim()) return { website: false }
  if (sales) return { website: true, sales: true }
  const siblings = (overview.adsets || []).filter((row) => String(row.campaign_id || '') === String(campaign.id))
  if (siblings.some((row) => String(row.optimization_goal || '').toUpperCase() === 'OFFSITE_CONVERSIONS' || String(row.destination_type || '').toUpperCase() === 'WEBSITE')) {
    return { website: true, sales }
  }
  const { data, error } = await supabase.from('bot_actions').select('after, object_id, status, kind, created_at').eq('client_id', client.id).eq('kind', 'create_campaign').eq('object_id', String(campaign.id)).eq('status', 'done')
  if (error) throw new Error(error.message)
  const prior = (data || [])
    .filter((row) => row.after && row.after.destination === 'website')
    .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')))[0]
  if (!prior) return { website: false }
  return {
    website: true,
    sales: prior.after.objective === 'OUTCOME_SALES',
    pixel_id: prior.after.pixel_id || '',
    event: prior.after.custom_event_type || '',
  }
}

/**
 * One paused lead campaign on its own daily budget. Nothing else is
 * lowered. The 20 percent raise cap does not apply. Always paused.
 */
async function createFreshLeadCampaign({ supabase, client, body, bot, ask, post, why, limits, used, now, name, objective, mode, special }) {
  if (body.fund_from != null && body.fund_from !== '') {
    return { status: 400, body: { error: 'Send new_daily_budget or fund_from, not both. Nothing was created.' } }
  }
  if (body.daily_budget != null && String(body.daily_budget).trim() !== '') {
    return { status: 400, body: { error: 'new_daily_budget is the new spend, in dollars a day. Leave daily_budget off. Nothing was created.' } }
  }
  if (objective.objective !== 'OUTCOME_LEADS') {
    return { status: 400, body: { error: 'new_daily_budget creates a lead campaign. objective has to be leads. Nothing was created.' } }
  }
  if (mode.mode !== 'cbo') {
    return { status: 400, body: { error: 'new_daily_budget sits on the campaign, so budget_mode has to be cbo. Nothing was created.' } }
  }
  const sentPixel = String(body.pixel_id || '').trim()
  if (sentPixel && !/^\d{5,20}$/.test(sentPixel)) return { status: 400, body: { error: 'pixel_id has to be the pixel’s id, digits only.' } }
  const read = await ask('meta-manage', { action: 'overview', client_id: client.id })
  if (!read.ok) return { status: 502, body: { error: `The CRM could not read this account from Meta: ${clip(read.error, 300)}` } }
  const taken = await takenName(supabase, client.id, 'create_campaign', read.data?.campaigns || [], name)
  if (taken) return { status: 400, body: { error: `A campaign named "${clip(taken, 80)}" is already in this account. Nothing was created.` } }
  const judged = judgeNewBudget(body.new_daily_budget, { alreadyCents: await newBudgetSpent(supabase, client.id, now), maxBudget: limits.max_budget })
  if (judged.refused) return { status: 400, body: { error: judged.refused } }
  const dry = isDryRun(body.dry_run)
  if (!dry && used + 1 > limits.max_per_day) {
    return { status: 400, body: { error: `This takes 1 change and you have ${limits.max_per_day - used} left today. Propose it instead.`, changes_left_today: limits.max_per_day - used } }
  }
  const payload = {
    action: 'create_funded_campaign',
    client_id: client.id,
    name,
    objective: 'OUTCOME_LEADS',
    budget_mode: 'cbo',
    new_budget: true,
    daily_budget_cents: judged.daily_budget_cents,
    ...categoryAsk(special),
    ...(dry ? { dry_run: true } : {}),
  }
  const sent = await ask('meta-manage', payload)
  if (dry) {
    if (!sent.ok) return { status: 400, body: { dry_run: true, error: clip(sent.error, 300), payload: sent.data?.payload || payload } }
    return { status: 200, body: { dry_run: true, payload: sent.data?.payload || payload, note: 'Checked and nothing was made. Meta was only read.' } }
  }
  const madeId = sent.ok ? String(sent.data?.campaign_id || '') : ''
  const madeName = String(sent.data?.name || name)
  const dollarsADay = judged.daily_budget
  const declared = categoryPhrase(special)
  const summary = sent.ok && madeId
    ? `Created the paused leads campaign "${clip(madeName, 120)}" for an instant form, at $${dollarsADay.toFixed(2)} a day of new budget${declared}`
    : `Tried to create a lead campaign "${clip(name, 120)}" on a new budget`
  await logAction(supabase, {
    client_id: client.id,
    bot,
    kind: 'create_campaign',
    level: 'campaign',
    object_id: madeId || null,
    object_name: clip(madeName, 200),
    before: { status: null, daily_budget: null },
    after: {
      status: 'paused',
      objective: 'OUTCOME_LEADS',
      destination: 'instant_form',
      budget_mode: 'cbo',
      daily_budget: sent.ok && madeId ? dollarsADay : null,
      ...(sent.ok && madeId ? { new_budget: true, undo: 'pause' } : {}),
      ...categoryLog(special),
    },
    summary,
    why,
    status: sent.ok && madeId ? 'done' : 'failed',
    result: sent.ok && madeId ? null : clip(sent.error || 'Meta did not say which campaign it made.', 500),
  })
  if (!sent.ok || !madeId) return { status: 502, body: { error: `Meta said no: ${clip(sent.error || 'no campaign id came back', 300)}` } }
  try {
    await post(`:robot_face: *${bot}* created a paused lead campaign for *${String(client.name).replace(/[<>&]/g, '')}*: *${madeName.replace(/[<>&]/g, '')}*.`)
  } catch {
    // written down either way
  }
  return {
    status: 200,
    body: {
      campaign_id: madeId,
      campaign: {
        id: madeId,
        name: madeName,
        status: 'paused',
        objective: 'OUTCOME_LEADS',
        destination: 'instant_form',
        budget_mode: 'cbo',
        daily_budget: dollarsADay,
        new_budget: true,
        ...categoryLog(special),
      },
      changes_left_today: limits.max_per_day - used - 1,
      note: `Created paused, at lowest cost without a cap, on its own $${dollarsADay.toFixed(2)} a day. No other campaign was lowered. The 20 percent raise limit does not apply, because this budget is new. $50 a day is the most in one call, and $50 of new daily budget per client per Eastern day. Pause it from the Team page to undo. It stays paused until somebody turns it on.`,
    },
  }
}

/**
 * One paused lead ad set on its own daily budget, in a campaign that does
 * not hold the budget. Targeting is copied. Nothing else is lowered.
 */
async function createFreshLeadAdSet({ supabase, client, body, bot, ask, post, why, limits, used, now, campaign, source, sourceId, location, audience, adsets, name, campaignId, formId }) {
  if (String(body.fund_from_ad_set_id || '').trim() || (body.fund_from != null && body.fund_from !== '')) {
    return { status: 400, body: { error: 'Send new_daily_budget or fund_from_ad_set_id, not both. Nothing was created.' } }
  }
  if (body.daily_budget != null && String(body.daily_budget).trim() !== '') {
    return { status: 400, body: { error: 'new_daily_budget is the new spend, in dollars a day. Leave daily_budget off. Nothing was created.' } }
  }
  const taken = await takenName(supabase, client.id, 'create_ad_set', adsets, name)
  if (taken) return { status: 400, body: { error: `An ad set named "${clip(taken, 80)}" is already in this account. Nothing was created.` } }
  const judged = judgeNewBudget(body.new_daily_budget, { alreadyCents: await newBudgetSpent(supabase, client.id, now), maxBudget: limits.max_budget })
  if (judged.refused) return { status: 400, body: { error: judged.refused } }
  if (used + 1 > limits.max_per_day) {
    return { status: 400, body: { error: `This takes 1 change and you have ${limits.max_per_day - used} left today. Propose it instead.`, changes_left_today: limits.max_per_day - used } }
  }
  const form = await formOnPage({ ask, client, formId })
  if (form.error) return { status: 400, body: { error: form.error } }
  let located = null
  if (!location.off) {
    const resolved = await resolveLocation({ ask, client, spec: location })
    if (resolved.error) return { status: resolved.status || 400, body: { error: resolved.error, ...(resolved.candidates ? { candidates: resolved.candidates } : {}) } }
    located = locatedFrom(resolved.resolved)
  }
  const copyPayload = {
    action: 'create_adset_copy',
    client_id: client.id,
    campaign_id: campaignId,
    copy_targeting_from_ad_set_id: sourceId,
    name,
    lead_form_id: form.form.id,
    new_budget: true,
    daily_budget_cents: judged.daily_budget_cents,
    status: 'PAUSED',
    ...audience,
    ...(located ? { replace_geo: true, geo_locations: located.geo_locations, excluded_geo_locations: located.excluded_geo_locations || {} } : {}),
  }
  if (isDryRun(body.dry_run)) {
    return { status: 200, body: { dry_run: true, payload: copyPayload, note: 'Checked and nothing was made. Meta was only read.' } }
  }
  const sent = await ask('meta-manage', copyPayload)
  const madeId = sent.ok ? String(sent.data?.adset_id || '') : ''
  const madeName = String(sent.data?.name || name)
  const dollarsADay = judged.daily_budget
  const placeNote = located ? `, aimed at ${located.include.map((p) => (p.type === 'city' && p.radius_miles ? `${p.name} (${p.radius_miles} mi)` : p.name)).join(', ')}` : ''
  const summary = sent.ok && madeId
    ? `Created the paused lead ad set "${clip(madeName, 120)}" in "${clip(campaign.name || campaignId, 80)}", targeting copied from "${clip(source.name || sourceId, 80)}"${placeNote}, at $${dollarsADay.toFixed(2)} a day of new budget`
    : `Tried to create a lead ad set "${clip(name, 120)}" on a new budget`
  await logAction(supabase, {
    client_id: client.id,
    bot,
    kind: 'create_ad_set',
    level: 'adset',
    object_id: madeId || null,
    object_name: clip(madeName, 200),
    before: { status: null, daily_budget: null },
    after: {
      status: 'paused',
      daily_budget: sent.ok && madeId ? dollarsADay : null,
      campaign_id: campaignId,
      copy_of: sourceId,
      lead_form_id: form.form.id,
      ...(sent.ok && madeId ? { new_budget: true, undo: 'pause' } : {}),
      ...(located ? { location: located } : {}),
      ...audience,
    },
    summary,
    why,
    status: sent.ok && madeId ? 'done' : 'failed',
    result: sent.ok && madeId ? null : clip(sent.error || 'Meta did not say which ad set it made.', 500),
  })
  if (!sent.ok || !madeId) return { status: 502, body: { error: `Meta said no: ${clip(sent.error || 'no ad set id came back', 300)}` } }
  try {
    await post(`:robot_face: *${bot}* created a paused lead ad set for *${String(client.name).replace(/[<>&]/g, '')}*: *${madeName.replace(/[<>&]/g, '')}*.`)
  } catch {
    // written down either way
  }
  return {
    status: 200,
    body: {
      ad_set: {
        id: madeId,
        name: madeName,
        status: 'paused',
        daily_budget: dollarsADay,
        campaign_id: campaignId,
        copy_of: sourceId,
        lead_form_id: form.form.id,
        new_budget: true,
        ...(located ? { location: located } : {}),
        ...audience,
      },
      changes_left_today: limits.max_per_day - used - 1,
      ...(sent.data?.age_min_clamped ? { age_min_clamped: sent.data.age_min_clamped } : {}),
      note: withManageNote(`Created paused, on its own $${dollarsADay.toFixed(2)} a day. No other ad set was lowered. The 20 percent raise limit does not apply, because this budget is new. Pause it from the Team page to undo. Publish into it to attach the lead form.`, sent),
    },
  }
}

async function createCampaignAction({ supabase, client, body, bot, ask, post, why, limits, used, now = new Date() }) {
  if (body.daily_budget_cents != null || body.lifetime_budget != null || body.lifetime_budget_cents != null) {
    return { status: 400, body: { error: 'daily_budget is dollars a day. A lifetime budget is not set here.' } }
  }
  if (body.status != null && String(body.status).trim() && String(body.status).trim().toUpperCase() !== 'PAUSED') {
    return { status: 400, body: { error: 'A new campaign is created paused. Turn it on afterwards.' } }
  }
  const special = judgeSpecialAdCategories(body.special_ad_categories, body.special_ad_category_country)
  if (special.error) return { status: 400, body: { error: special.error } }
  const objective = objectiveOf(body.objective)
  if (objective.error) return { status: 400, body: { error: objective.error } }
  const mode = budgetModeOf(body.budget_mode)
  if (mode.error) return { status: 400, body: { error: mode.error } }
  const name = clip(body.name, 150)
  if (!name) return { status: 400, body: { error: 'name is needed.' } }
  if (freshBudgetSent(body)) {
    return createFreshLeadCampaign({ supabase, client, body, bot, ask, post, why, limits, used, now, name, objective, mode, special })
  }
  const pixel = pixelOf(body, client)
  if (pixel.error) return { status: 400, body: { error: pixel.error } }
  const read = await ask('meta-manage', { action: 'overview', client_id: client.id })
  if (!read.ok) return { status: 502, body: { error: `The CRM could not read this account from Meta: ${clip(read.error, 300)}` } }
  const overview = read.data || {}
  const cbo = mode.mode === 'cbo'
  const fund = fundFromOf(body.fund_from)
  if (fund.error) return { status: 400, body: { error: fund.error } }
  if (!cbo && (!fund.missing || (body.daily_budget != null && String(body.daily_budget).trim() !== ''))) {
    return { status: 400, body: { error: 'An abo campaign holds no budget. Leave daily_budget and fund_from off. Budgets go on the ad sets.' } }
  }
  let source = null
  let judged = null
  if (cbo) {
    if (fund.missing) return { status: 400, body: { error: 'fund_from is needed: { level: "campaign" or "ad_set", id }. The new campaign’s budget is taken from that daily budget, which keeps at least $5.' } }
    source = fundedRow(overview, fund)
    const what = fund.level === 'campaign' ? 'a campaign' : 'an ad set'
    if (!source) return { status: 400, body: { error: `fund_from.id is not ${what} in this client’s ad account.` } }
    judged = judgeSpendFlat({ dailyBudget: body.daily_budget, sourceDailyCents: source.daily_budget, maxBudget: limits.max_budget })
    if (judged.refused) return { status: 400, body: { error: judged.refused } }
  }
  const slots = cbo ? 2 : 1
  const dry = isDryRun(body.dry_run)
  if (!dry && used + slots > limits.max_per_day) {
    return { status: 400, body: { error: `This takes ${slots} changes and you have ${limits.max_per_day - used} left today. Propose it instead.`, changes_left_today: limits.max_per_day - used } }
  }
  const payload = {
    action: 'create_funded_campaign',
    client_id: client.id,
    name,
    objective: objective.objective,
    budget_mode: mode.mode,
    pixel_id: pixel.pixel_id,
    ...(cbo ? { daily_budget_cents: judged.daily_budget_cents, fund_from: { level: fund.level, id: fund.id } } : {}),
    ...categoryAsk(special),
    ...(dry ? { dry_run: true } : {}),
  }
  const sent = await ask('meta-manage', payload)
  if (dry) {
    if (!sent.ok) return { status: 400, body: { dry_run: true, error: clip(sent.error, 300), payload: sent.data?.payload || payload } }
    return { status: 200, body: { dry_run: true, payload: sent.data?.payload || payload, note: 'Checked and nothing was made. Meta was only read.' } }
  }
  const madeId = sent.ok ? String(sent.data?.campaign_id || '') : ''
  const moved = sent.data?.funded_from
  const lowerStuck = cbo && ((sent.ok && madeId) || Boolean(sent.data?.budget_still_lowered))
  const movedBefore = moneyRow(moved?.before_cents ?? judged?.source_before_cents)
  const movedAfter = moneyRow(moved?.after_cents ?? judged?.source_after_cents)
  const metaLevel = fund.level === 'ad_set' ? 'adset' : 'campaign'
  const sourceName = moved?.name || source?.name || fund.id
  if (lowerStuck) {
    await logAction(supabase, {
      client_id: client.id,
      bot,
      kind: 'set_budget',
      level: metaLevel,
      object_id: String(moved?.id || fund.id),
      object_name: clip(sourceName, 200),
      before: { daily_budget: movedBefore },
      after: { daily_budget: movedAfter },
      summary: `Lowered the ${fund.level === 'ad_set' ? 'ad set' : 'campaign'} "${clip(sourceName, 80)}" from $${Number(movedBefore).toFixed(2)} a day to $${Number(movedAfter).toFixed(2)} a day to fund a new campaign`,
      why,
      status: 'done',
    })
  }
  const fundedBefore = lowerStuck ? { level: fund.level, id: String(moved?.id || fund.id), name: sourceName, daily_budget: movedBefore } : null
  const fundedAfter = lowerStuck ? { level: fund.level, id: String(moved?.id || fund.id), name: sourceName, daily_budget: movedAfter, before: movedBefore, after: movedAfter } : null
  const madeName = String(sent.data?.name || name)
  const declared = categoryPhrase(special)
  const summary = sent.ok && madeId
    ? `Created the paused ${objective.objective === 'OUTCOME_SALES' ? 'sales' : 'leads'} campaign "${clip(madeName, 120)}" for the website${cbo ? `, at $${(judged.daily_budget_cents / 100).toFixed(2)} a day taken from "${clip(sourceName, 80)}"` : ', with the budget on the ad sets'}${declared}`
    : `Tried to create a campaign "${clip(name, 120)}"`
  await logAction(supabase, {
    client_id: client.id,
    bot,
    kind: 'create_campaign',
    level: 'campaign',
    object_id: madeId || null,
    object_name: clip(madeName, 200),
    before: cbo ? { status: null, daily_budget: null, funded_from: fundedBefore } : { status: null, daily_budget: null },
    after: {
      status: 'paused',
      objective: objective.objective,
      destination: 'website',
      budget_mode: mode.mode,
      daily_budget: cbo ? dollars(judged.daily_budget_cents) : null,
      pixel_id: pixel.pixel_id,
      ...(fundedAfter ? { funded_from: fundedAfter } : {}),
      ...categoryLog(special),
    },
    summary,
    why,
    status: sent.ok && madeId ? 'done' : 'failed',
    result: sent.ok && madeId ? null : clip(sent.error || 'Meta did not say which campaign it made.', 500),
  })
  if (!sent.ok || !madeId) return { status: 502, body: { error: `Meta said no: ${clip(sent.error || 'no campaign id came back', 300)}` } }
  try {
    await post(`:robot_face: *${bot}* created a paused website campaign for *${String(client.name).replace(/[<>&]/g, '')}*: *${madeName.replace(/[<>&]/g, '')}*.`)
  } catch {
    // written down either way
  }
  return {
    status: 200,
    body: {
      campaign_id: madeId,
      campaign: {
        id: madeId,
        name: madeName,
        status: 'paused',
        objective: objective.objective,
        destination: 'website',
        budget_mode: mode.mode,
        daily_budget: cbo ? dollars(judged.daily_budget_cents) : null,
        pixel_id: pixel.pixel_id,
        ...categoryLog(special),
      },
      funded_from: fundedAfter,
      changes_left_today: limits.max_per_day - used - slots,
      note: cbo
        ? 'Created paused, at lowest cost without a cap. The funding campaign or ad set was lowered by the same amount, and it kept at least $5. If the next ad set is not created, return_funding puts that budget back and deletes this campaign while it is still paused and has no ads. It stays paused until somebody turns it on.'
        : 'Created paused, with no campaign budget. Set each ad set’s budget when you create it, from fund_from, so the spend stays flat. If that ad set is not created, return_funding puts the budget back.',
    },
  }
}

/**
 * One paused website ad set. Targeting is still copied. The landing page
 * link is stored on the log so a later publish can open it. An ad set
 * budget uses fund_from and keeps $5 on the source. A campaign that holds
 * the budget is not touched.
 */
async function createWebsiteAdSet({ supabase, client, body, bot, ask, post, why, limits, used, campaign, source, sourceId, location, audience = {}, overview, sales, pixelHint }) {
  if (String(body.lead_form_id || body.form_id || '').trim()) {
    return { status: 400, body: { error: 'A website ad set does not take a lead form. Leave lead_form_id off.' } }
  }
  if (String(body.fund_from_ad_set_id || '').trim()) {
    return { status: 400, body: { error: 'A website ad set is funded with fund_from: { level: "campaign" or "ad_set", id }. Leave fund_from_ad_set_id off.' } }
  }
  const link = checkPublishLink(body.link)
  if (!link.url) return { status: 400, body: { error: link.error || 'link is needed: an https landing page the ads open.' } }
  const sentEvent = String(body.custom_event_type || '').trim().toUpperCase()
  if (sentEvent && sentEvent !== 'LEAD' && sentEvent !== 'PURCHASE') {
    return { status: 400, body: { error: 'custom_event_type has to be LEAD, or PURCHASE on a sales campaign.' } }
  }
  if (sentEvent === 'PURCHASE' && !sales) {
    return { status: 400, body: { error: 'custom_event_type PURCHASE is only for a sales campaign. A leads campaign uses LEAD.' } }
  }
  const event = sentEvent || 'LEAD'
  const pixel = pixelOf(body, client, pixelHint)
  if (pixel.error) return { status: 400, body: { error: pixel.error } }
  const campaignId = String(campaign.id)
  const name = clip(body.name, 150)
  const cbo = Number(campaign.daily_budget) > 0 || Number(campaign.lifetime_budget) > 0
  const fund = fundFromOf(body.fund_from)
  if (fund.error) return { status: 400, body: { error: fund.error } }
  let sourceFund = null
  let judged = { cbo: true, daily_budget_cents: null }
  if (cbo) {
    if (!fund.missing || (body.daily_budget != null && String(body.daily_budget).trim() !== '')) {
      return { status: 400, body: { error: 'This campaign holds the budget. Leave daily_budget and fund_from off. No ad set budget is moved.' } }
    }
  } else {
    if (fund.missing) return { status: 400, body: { error: 'fund_from is needed: { level: "campaign" or "ad_set", id }. The new ad set’s budget is taken from that daily budget, which keeps at least $5.' } }
    sourceFund = fundedRow(overview, fund)
    const what = fund.level === 'campaign' ? 'a campaign' : 'an ad set'
    if (!sourceFund) return { status: 400, body: { error: `fund_from.id is not ${what} in this client’s ad account.` } }
    judged = judgeSpendFlat({ dailyBudget: body.daily_budget, sourceDailyCents: sourceFund.daily_budget, maxBudget: limits.max_budget })
    if (judged.refused) return { status: 400, body: { error: judged.refused } }
    judged.cbo = false
  }
  const slots = judged.cbo ? 1 : 2
  if (used + slots > limits.max_per_day) {
    return { status: 400, body: { error: `This takes ${slots} changes and you have ${limits.max_per_day - used} left today. Propose it instead.`, changes_left_today: limits.max_per_day - used } }
  }
  let located = null
  if (!location.off) {
    const resolved = await resolveLocation({ ask, client, spec: location })
    if (resolved.error) return { status: resolved.status || 400, body: { error: resolved.error, ...(resolved.candidates ? { candidates: resolved.candidates } : {}) } }
    located = locatedFrom(resolved.resolved)
  }
  const websitePayload = {
    action: 'create_adset_copy',
    client_id: client.id,
    campaign_id: campaignId,
    copy_targeting_from_ad_set_id: sourceId,
    name,
    destination: 'website',
    link: link.url,
    promoted_pixel_id: pixel.pixel_id,
    custom_event_type: event,
    ...(judged.cbo ? {} : { fund_from: { level: fund.level, id: fund.id }, daily_budget_cents: judged.daily_budget_cents }),
    status: 'PAUSED',
    ...audience,
    ...(located ? { replace_geo: true, geo_locations: located.geo_locations, excluded_geo_locations: located.excluded_geo_locations || {} } : {}),
  }
  if (isDryRun(body.dry_run)) {
    return { status: 200, body: { dry_run: true, payload: websitePayload, note: 'Checked and nothing was made. Meta was only read.' } }
  }
  const sent = await ask('meta-manage', websitePayload)
  const madeId = sent.ok ? String(sent.data?.adset_id || '') : ''
  const moved = sent.data?.funded_from
  const lowerStuck = !judged.cbo && ((sent.ok && madeId) || Boolean(sent.data?.budget_still_lowered))
  const movedBefore = moneyRow(moved?.before_cents ?? judged.source_before_cents)
  const movedAfter = moneyRow(moved?.after_cents ?? judged.source_after_cents)
  const metaLevel = fund.level === 'ad_set' ? 'adset' : 'campaign'
  const sourceName = moved?.name || sourceFund?.name || fund.id
  if (lowerStuck) {
    await logAction(supabase, {
      client_id: client.id,
      bot,
      kind: 'set_budget',
      level: metaLevel,
      object_id: String(moved?.id || fund.id),
      object_name: clip(sourceName, 200),
      before: { daily_budget: movedBefore },
      after: { daily_budget: movedAfter },
      summary: `Lowered the ${fund.level === 'ad_set' ? 'ad set' : 'campaign'} "${clip(sourceName, 80)}" from $${Number(movedBefore).toFixed(2)} a day to $${Number(movedAfter).toFixed(2)} a day to fund a new ad set`,
      why,
      status: 'done',
    })
  }
  const fundedBefore = lowerStuck ? { level: fund.level, id: String(moved?.id || fund.id), name: sourceName, daily_budget: movedBefore } : null
  const fundedAfter = lowerStuck ? { level: fund.level, id: String(moved?.id || fund.id), name: sourceName, daily_budget: movedAfter, before: movedBefore, after: movedAfter } : null
  const placeNote = located ? `, aimed at ${located.include.map((p) => (p.type === 'city' && p.radius_miles ? `${p.name} (${p.radius_miles} mi)` : p.name)).join(', ')}` : ''
  const budgetNote = judged.cbo ? ', on the campaign’s budget' : `, at $${(judged.daily_budget_cents / 100).toFixed(2)} a day taken from "${clip(sourceName, 80)}"`
  const summary = sent.ok
    ? `Created the paused website ad set "${clip(sent.data?.name || name, 120)}" in "${clip(campaign.name || campaignId, 80)}", targeting copied from "${clip(source.name || sourceId, 80)}"${placeNote}${budgetNote}`
    : `Tried to create a website ad set "${clip(name, 120)}" in "${clip(campaign.name || campaignId, 80)}"`
  await logAction(supabase, {
    client_id: client.id,
    bot,
    kind: 'create_ad_set',
    level: 'adset',
    object_id: madeId || null,
    object_name: clip(sent.data?.name || name, 200),
    before: judged.cbo ? { status: null, daily_budget: null } : { status: null, daily_budget: null, funded_from: fundedBefore },
    after: {
      status: 'paused',
      daily_budget: dollars(judged.daily_budget_cents),
      campaign_id: campaignId,
      copy_of: sourceId,
      destination: 'website',
      link: link.url,
      pixel_id: pixel.pixel_id,
      custom_event_type: event,
      optimization_goal: 'OFFSITE_CONVERSIONS',
      ...(fundedAfter ? { funded_from: fundedAfter } : {}),
      ...(located ? { location: located } : {}),
      ...audience,
    },
    summary,
    why,
    status: sent.ok && madeId ? 'done' : 'failed',
    result: sent.ok && madeId ? null : clip(sent.error || 'Meta did not say which ad set it made.', 500),
  })
  if (!sent.ok || !madeId) return { status: 502, body: { error: `Meta said no: ${clip(sent.error || 'no ad set id came back', 300)}` } }
  try {
    await post(`:robot_face: *${bot}* created a paused website ad set for *${String(client.name).replace(/[<>&]/g, '')}*: *${String(sent.data?.name || name).replace(/[<>&]/g, '')}*.`)
  } catch {
    // written down either way
  }
  return {
    status: 200,
    body: {
      ad_set: {
        id: madeId,
        name: String(sent.data?.name || name),
        status: 'paused',
        daily_budget: dollars(judged.daily_budget_cents),
        campaign_id: campaignId,
        copy_of: sourceId,
        destination: 'website',
        link: link.url,
        pixel_id: pixel.pixel_id,
        custom_event_type: event,
        ...(fundedAfter ? { funded_from: fundedAfter } : {}),
        ...(located ? { location: located } : {}),
        ...audience,
      },
      funded_from: fundedAfter,
      changes_left_today: limits.max_per_day - used - slots,
      ...(sent.data?.age_min_clamped ? { age_min_clamped: sent.data.age_min_clamped } : {}),
      note: withManageNote(judged.cbo
        ? 'Created paused, on the campaign’s budget. No budget was changed. Publish into it to open the landing page.'
        : 'Created paused. The funding campaign or ad set was lowered by the same amount, and it kept at least $5. Turn the new one on with set_meta_status. Publish into it to open the landing page.', sent),
    },
  }
}

function fundingOf(row) {
  const from = row?.before?.funded_from
  const before = Number(from?.daily_budget)
  const after = Number(row?.after?.funded_from?.daily_budget)
  if (!from?.id || !Number.isFinite(before) || !Number.isFinite(after) || before <= after) return null
  return {
    level: from.level === 'campaign' ? 'campaign' : 'ad_set',
    id: String(from.id),
    name: String(from.name || from.id),
    originalCents: Math.round(before * 100),
    restoreCents: Math.round((before - after) * 100),
  }
}

async function fundedCreateRow(supabase, client, kind, objectId) {
  const { data, error } = await supabase.from('bot_actions').select('before, after, object_id, status, kind, created_at').eq('client_id', client.id).eq('kind', kind).eq('object_id', objectId).eq('status', 'done')
  if (error) throw new Error(error.message)
  return (data || [])
    .filter((row) => fundingOf(row))
    .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')))[0] || null
}

/**
 * Change the places, location types, Advantage audience, placements, or
 * custom audiences on one ad set. The current targeting is read and only
 * those fields are replaced. A location replaces the places. Cities are
 * written without a country list, because Meta rejects the two together.
 * Age, gender and interests stay. Custom audience lists stay unless they
 * were sent. [] clears that list. The before targeting is stored.
 */
async function updateAdSetTargeting({ supabase, client, body, bot, ask, post, why, limits, used }) {
  const location = judgeLocation(body.location)
  if (location.error) return { status: 400, body: { error: location.error } }
  const change = judgeUpdate(body)
  if (change.error) return { status: 400, body: { error: change.error } }
  const id = String(body.ad_set_id || '').trim()
  if (!id || id.length > 64) return { status: 400, body: { error: 'ad_set_id is needed: an ad set from the account action.' } }
  const read = await ask('meta-manage', { action: 'overview', client_id: client.id })
  if (!read.ok) return { status: 502, body: { error: `The CRM could not read this account from Meta: ${clip(read.error, 300)}` } }
  const found = (read.data?.adsets || []).find((s) => String(s.id) === id)
  if (!found) return { status: 400, body: { error: 'ad_set_id is not an ad set in this client’s ad account.' } }
  const campaign = (read.data?.campaigns || []).find((c) => String(c.id) === String(found.campaign_id))
  const restricted = restrictedSpecial(campaign?.special_ad_categories)
  if (restricted) {
    const placeProblem = specialLocationProblem(location, 'changed')
    if (placeProblem) return { status: 400, body: { error: placeProblem } }
  }
  const allowed = await audiencesAllowed(ask, client, {
    ...(change.custom_audiences_set ? { custom_audiences: change.custom_audiences } : {}),
    ...(change.excluded_custom_audiences_set ? { excluded_custom_audiences: change.excluded_custom_audiences } : {}),
  })
  if (allowed) return allowed
  let located = null
  if (!location.off) {
    const resolved = await resolveLocation({ ask, client, spec: location })
    if (resolved.error) return { status: resolved.status || 400, body: { error: resolved.error, ...(resolved.candidates ? { candidates: resolved.candidates } : {}) } }
    located = locatedFrom(resolved.resolved)
  }
  const payload = {
    action: 'update_ad_set_targeting',
    client_id: client.id,
    ad_set_id: id,
  }
  if (change.location_types) payload.location_types = change.location_types
  if (change.advantage_audience === 0 || change.advantage_audience === 1) {
    payload.targeting_automation = { advantage_audience: change.advantage_audience }
  }
  if (change.placements) payload.placements = change.placements
  if (change.custom_audiences_set) payload.custom_audiences = change.custom_audiences
  if (change.excluded_custom_audiences_set) payload.excluded_custom_audiences = change.excluded_custom_audiences
  if (located) {
    payload.replace_geo = true
    payload.geo_locations = located.geo_locations
    if (located.excluded_geo_locations) payload.excluded_geo_locations = located.excluded_geo_locations
  }
  if (isDryRun(body.dry_run)) {
    return { status: 200, body: { dry_run: true, payload, note: 'Checked and nothing was made. Meta was only read.' } }
  }
  const sent = await ask('meta-manage', payload)
  const beforeTargeting = sent.data?.before_targeting && typeof sent.data.before_targeting === 'object' && !Array.isArray(sent.data.before_targeting)
    ? sent.data.before_targeting
    : null
  const after = {}
  if (located) after.location = { include: located.include, exclude: located.exclude }
  if (change.location_types) after.location_types = change.location_types
  if (change.advantage_audience === 0 || change.advantage_audience === 1) after.targeting_automation = { advantage_audience: change.advantage_audience }
  if (change.placements) after.placements = change.placements
  if (change.custom_audiences_set) after.custom_audiences = change.custom_audiences
  if (change.excluded_custom_audiences_set) after.excluded_custom_audiences = change.excluded_custom_audiences
  const name = String(found.name || id)
  const bits = []
  if (located) bits.push(`places ${located.include.map((p) => (p.type === 'city' && p.radius_miles ? `${p.name} (${p.radius_miles} mi)` : p.name)).join(', ')}`)
  if (change.location_types) bits.push(`location types ${change.location_types.join(' and ')}`)
  if (change.advantage_audience === 0) bits.push('Advantage audience off')
  if (change.advantage_audience === 1) bits.push('Advantage audience on')
  if (change.placements) bits.push('placements')
  if (change.custom_audiences_set) bits.push(change.custom_audiences.length ? 'custom audiences' : 'custom audiences cleared')
  if (change.excluded_custom_audiences_set) bits.push(change.excluded_custom_audiences.length ? 'excluded custom audiences' : 'excluded custom audiences cleared')
  const summary = sent.ok
    ? `Set ${bits.join(', ')} on the ad set "${clip(name, 120)}"`
    : `Tried to change targeting on the ad set "${clip(name, 120)}"`
  const metaRefused = sent.data?.detail?.code != null || sent.data?.detail?.subcode != null
  await logAction(supabase, {
    client_id: client.id,
    bot,
    kind: 'update_ad_set_targeting',
    level: 'adset',
    object_id: id,
    object_name: clip(name, 200),
    before: { targeting: beforeTargeting },
    after,
    summary,
    why,
    status: sent.ok ? 'done' : 'failed',
    result: sent.ok ? null : clip(sent.error || 'Meta refused the change.', 500),
  })
  if (!sent.ok) {
    return {
      status: metaRefused ? 502 : 400,
      body: {
        error: metaRefused ? metaSaid(sent) : clip(sent.error || 'That targeting was not changed.', 500),
        ...(sent.data?.detail ? { detail: sent.data.detail } : {}),
        ...(beforeTargeting ? { before: { targeting: beforeTargeting } } : {}),
      },
    }
  }
  try {
    await post(`:robot_face: *${bot}* updated targeting on the ad set *${name.replace(/[<>&]/g, '')}* for *${String(client.name).replace(/[<>&]/g, '')}*.`)
  } catch {
    // written down either way
  }
  return {
    status: 200,
    body: {
      ad_set: {
        id,
        name,
        campaign_id: String(found.campaign_id || ''),
        status: stateOf(found),
        ...(located ? { location: { include: located.include, exclude: located.exclude }, location_types: change.location_types } : {}),
      },
      before: { targeting: beforeTargeting },
      after,
      changes_left_today: limits.max_per_day - used - 1,
      ...(sent.data?.age_min_clamped ? { age_min_clamped: sent.data.age_min_clamped } : {}),
      note: withManageNote(located
        ? restricted
          ? `The places were replaced. Age was opened to 18–65 and gender was cleared, because this campaign is in a special ad category. Interests were left as they were.${change.custom_audiences_set || change.excluded_custom_audiences_set ? ' Custom audience lists you sent were replaced. An empty list clears that side.' : ' Custom audiences were left as they were.'} Cities are sent without a country list. ZIP codes and location exclusions are not added. The before targeting is in the log. Put it back from the Team page.`
          : `The places were replaced. Age, gender and interests were left as they were.${change.custom_audiences_set || change.excluded_custom_audiences_set ? ' Custom audience lists you sent were replaced. An empty list clears that side.' : ' Custom audiences were left as they were.'} Cities are sent without a country list. The before targeting is in the log. Put it back from the Team page.`
        : restricted
          ? 'Only the fields you sent were changed. Age was opened to 18–65 and gender was cleared, because this campaign is in a special ad category. An empty custom audience list clears that side. The before targeting is in the log. Put it back from the Team page.'
          : 'Only the fields you sent were changed. The rest of the targeting was left as it was. An empty custom audience list clears that side. The before targeting is in the log. Put it back from the Team page.', sent),
    },
  }
}

/**
 * Lowest cost without a cap, on a campaign or an ad set in this account.
 * A campaign that holds the budget owns the strategy, so an ad set under
 * one is refused. The before value is what the Team page puts back.
 */
async function setBidStrategyAction({ supabase, client, body, bot, ask, post, why, limits, used }) {
  const level = String(body.level || '').trim()
  if (level !== 'campaign' && level !== 'ad_set') return { status: 400, body: { error: 'level has to be campaign or ad_set.' } }
  if (String(body.bid_strategy || '').trim() !== 'LOWEST_COST_WITHOUT_CAP') {
    return { status: 400, body: { error: 'bid_strategy has to be LOWEST_COST_WITHOUT_CAP. That clears a bid cap or a cost cap. Nothing else is set here.' } }
  }
  const id = String(body.id || '').trim()
  if (!id || id.length > 64) return { status: 400, body: { error: 'id is needed: a campaign or an ad set from the account action, in this client’s ad account.' } }
  const read = await ask('meta-manage', { action: 'overview', client_id: client.id })
  if (!read.ok) return { status: 502, body: { error: `The CRM could not read this account from Meta: ${clip(read.error, 300)}` } }
  const overview = read.data || {}
  const list = level === 'campaign' ? overview.campaigns || [] : overview.adsets || []
  const found = list.find((row) => String(row.id) === id)
  if (!found) return { status: 400, body: { error: `id is not ${level === 'campaign' ? 'a campaign' : 'an ad set'} in this client’s ad account.` } }
  if (level === 'ad_set') {
    const parent = (overview.campaigns || []).find((row) => String(row.id) === String(found.campaign_id))
    if (parent && (Number(parent.daily_budget) > 0 || Number(parent.lifetime_budget) > 0)) {
      return { status: 400, body: { error: 'This campaign holds the budget, so the bid strategy is set on the campaign. Pass level "campaign" and that campaign’s id. Nothing was changed.' } }
    }
  }
  const metaLevel = level === 'campaign' ? 'campaign' : 'adset'
  if (isDryRun(body.dry_run)) {
    return { status: 200, body: { dry_run: true, payload: { action: 'set_bid_strategy', client_id: client.id, level: metaLevel, object_id: id, bid_strategy: 'LOWEST_COST_WITHOUT_CAP' }, note: 'Checked and nothing was made. Meta was only read.' } }
  }
  const sent = await ask('meta-manage', { action: 'set_bid_strategy', client_id: client.id, level: metaLevel, object_id: id, bid_strategy: 'LOWEST_COST_WITHOUT_CAP' })
  const before = sent.data?.before || {}
  const beforeAmount = before.bid_amount_cents == null ? null : Math.round(Number(before.bid_amount_cents)) / 100
  const name = String(sent.data?.name || found.name || id)
  const summary = sent.ok
    ? `Set the ${level === 'campaign' ? 'campaign' : 'ad set'} "${clip(name, 120)}" to lowest cost without a cap`
    : `Tried to set the bid strategy on "${clip(name, 120)}"`
  await logAction(supabase, {
    client_id: client.id,
    bot,
    kind: 'set_bid_strategy',
    level: metaLevel,
    object_id: id,
    object_name: clip(name, 200),
    before: { bid_strategy: before.bid_strategy || null, bid_amount: Number.isFinite(beforeAmount) ? beforeAmount : null, ...(before.bid_constraints ? { bid_constraints: before.bid_constraints } : {}) },
    after: { bid_strategy: 'LOWEST_COST_WITHOUT_CAP', bid_amount: null },
    summary,
    why,
    status: sent.ok ? 'done' : 'failed',
    result: sent.ok ? null : clip(sent.error, 500),
  })
  if (!sent.ok) return { status: 502, body: { error: `Meta said no: ${clip(sent.error, 300)}` } }
  try {
    await post(`:robot_face: *${bot}* set *${name.replace(/[<>&]/g, '')}* for *${String(client.name).replace(/[<>&]/g, '')}* to lowest cost without a cap.`)
  } catch {
    // written down either way
  }
  return {
    status: 200,
    body: {
      level,
      id,
      name,
      bid_strategy: 'LOWEST_COST_WITHOUT_CAP',
      before: { bid_strategy: before.bid_strategy || null, bid_amount: Number.isFinite(beforeAmount) ? beforeAmount : null },
      after: { bid_strategy: 'LOWEST_COST_WITHOUT_CAP' },
      changes_left_today: limits.max_per_day - used - 1,
      note: 'Lowest cost without a cap. No bid amount was sent, so a bid cap or a cost cap on this object is cleared.',
    },
  }
}

/**
 * Put a logged lowering back and delete the empty paused object this door
 * created. The raise limit is not applied: the result cannot go above the
 * logged original, and meta-manage checks that against the live budget.
 */
async function returnFundingAction({ supabase, client, body, bot, ask, post, why, limits, used }) {
  const campaignId = String(body.campaign_id || '').trim()
  const adSetId = String(body.ad_set_id || '').trim()
  if (Boolean(campaignId) === Boolean(adSetId)) {
    return { status: 400, body: { error: 'Send campaign_id or ad_set_id, the one this door created with fund_from. Not both.' } }
  }
  const kind = campaignId ? 'create_campaign' : 'create_ad_set'
  const objectId = campaignId || adSetId
  const madeLevel = campaignId ? 'campaign' : 'ad_set'
  const row = await fundedCreateRow(supabase, client, kind, objectId)
  const fund = fundingOf(row)
  if (!fund) return { status: 400, body: { error: 'This was not created by the Bot door with fund_from, so the budget was not put back and nothing was deleted.' } }
  const read = await ask('meta-manage', { action: 'overview', client_id: client.id })
  if (!read.ok) return { status: 502, body: { error: `The CRM could not read this account from Meta: ${clip(read.error, 300)}` } }
  const overview = read.data || {}
  const madeList = madeLevel === 'campaign' ? overview.campaigns || [] : overview.adsets || []
  const made = madeList.find((item) => String(item.id) === objectId)
  if (!made) return { status: 400, body: { error: `That ${madeLevel === 'campaign' ? 'campaign' : 'ad set'} is not in this client’s ad account.` } }
  if (stateOf(made) !== 'paused') return { status: 400, body: { error: 'It is not paused, so the budget was not put back and nothing was deleted.' } }
  const childSets = madeLevel === 'campaign' ? (overview.adsets || []).filter((item) => String(item.campaign_id) === objectId) : []
  const childAds = (overview.ads || []).filter((item) => madeLevel === 'campaign'
    ? String(item.campaign_id) === objectId || childSets.some((set) => String(set.id) === String(item.adset_id))
    : String(item.adset_id) === objectId)
  if (childSets.some((item) => stateOf(item) === 'on') || childAds.some((item) => stateOf(item) === 'on')) {
    return { status: 400, body: { error: 'It has something on, so the budget was not put back and nothing was deleted.' } }
  }
  if (childAds.length) return { status: 400, body: { error: 'It has ads, so it was not deleted and the budget was not put back.' } }
  const sourceList = fund.level === 'campaign' ? overview.campaigns || [] : overview.adsets || []
  const source = sourceList.find((item) => String(item.id) === fund.id)
  if (!source) return { status: 400, body: { error: 'The campaign or ad set the budget came from is not in this client’s ad account. Nothing was changed.' } }
  const currentCents = Math.round(Number(source.daily_budget) || 0)
  const willMove = currentCents < fund.originalCents
  const slots = willMove ? 2 : 1
  if (used + slots > limits.max_per_day) {
    return { status: 400, body: { error: `This takes ${slots} ${slots === 1 ? 'change' : 'changes'} and you have ${limits.max_per_day - used} left today. Propose it instead.`, changes_left_today: limits.max_per_day - used } }
  }
  const sourceLevel = fund.level === 'campaign' ? 'campaign' : 'adset'
  const fundingPayload = {
    action: 'return_funding',
    client_id: client.id,
    made_level: madeLevel === 'campaign' ? 'campaign' : 'adset',
    made_id: objectId,
    source_level: sourceLevel,
    source_id: fund.id,
    restore_cents: fund.restoreCents,
    original_daily_budget_cents: fund.originalCents,
  }
  if (isDryRun(body.dry_run)) {
    return { status: 200, body: { dry_run: true, payload: fundingPayload, note: 'Checked and nothing was made. Meta was only read.' } }
  }
  const sent = await ask('meta-manage', fundingPayload)
  const moved = Boolean(sent.data?.budget_changed || sent.data?.budget_restored)
  const beforeDollars = moneyRow(sent.data?.source_before_cents ?? currentCents)
  const afterDollars = moneyRow(sent.data?.source_after_cents ?? (willMove ? Math.min(currentCents + fund.restoreCents, fund.originalCents) : currentCents))
  const sourceName = String(sent.data?.source_name || source.name || fund.name)
  if (moved) {
    await logAction(supabase, {
      client_id: client.id,
      bot,
      kind: 'set_budget',
      level: sourceLevel,
      object_id: fund.id,
      object_name: clip(sourceName, 200),
      before: { daily_budget: beforeDollars },
      after: { daily_budget: afterDollars },
      summary: `Put the ${fund.level === 'campaign' ? 'campaign' : 'ad set'} "${clip(sourceName, 80)}" back to $${Number(afterDollars).toFixed(2)} a day`,
      why,
      status: 'done',
    })
  }
  const madeName = String(sent.data?.name || made.name || objectId)
  const deleted = sent.ok && sent.data?.status === 'DELETED'
  await logAction(supabase, {
    client_id: client.id,
    bot,
    kind: 'return_funding',
    level: madeLevel === 'campaign' ? 'campaign' : 'adset',
    object_id: objectId,
    object_name: clip(madeName, 200),
    before: { status: 'paused', funded_from: { level: fund.level, id: fund.id, name: sourceName, daily_budget: moneyRow(fund.originalCents) } },
    after: { status: deleted ? 'deleted' : 'paused', funded_from: { level: fund.level, id: fund.id, daily_budget: afterDollars } },
    summary: deleted
      ? `Deleted the empty paused ${madeLevel === 'campaign' ? 'campaign' : 'ad set'} "${clip(madeName, 120)}" and put the funding back`
      : `Tried to put the funding back on "${clip(madeName, 120)}"`,
    why,
    status: deleted ? 'done' : 'failed',
    result: deleted ? null : clip(sent.error || 'It was not deleted.', 500),
  })
  if (!deleted) return { status: sent.status && sent.status < 500 ? sent.status : 502, body: { error: `Meta said no: ${clip(sent.error || 'the budget was not put back', 300)}` } }
  try {
    await post(`:robot_face: *${bot}* put the funding back and deleted the empty paused ${madeLevel === 'campaign' ? 'campaign' : 'ad set'} *${madeName.replace(/[<>&]/g, '')}* for *${String(client.name).replace(/[<>&]/g, '')}*.`)
  } catch {
    // written down either way
  }
  return {
    status: 200,
    body: {
      [madeLevel === 'campaign' ? 'campaign_id' : 'ad_set_id']: objectId,
      name: madeName,
      status: 'deleted',
      funded_from: { level: fund.level, id: fund.id, name: sourceName, before: beforeDollars, after: afterDollars },
      changes_left_today: limits.max_per_day - used - (moved ? 2 : 1),
      note: 'The logged lowering was put back, and it was not raised above the budget from before that lowering. The empty paused campaign or ad set was deleted.',
    },
  }
}

/**
 * Who paused this ad in the CRM, and Meta's own activity log for it.
 * Read only. Any open key, including a paused client. No bot_actions row
 * and it does not count toward the day. A token that cannot read the
 * activity log still returns the CRM pause fields, with a note.
 */
async function readAdActivity({ supabase, client, body, ask }) {
  if (!client?.meta_ad_account_id) return { status: 400, body: { error: `${client.name} has no Meta ad account connected.` } }
  const adId = String(body?.ad_id || '').trim()
  if (!adId) return { status: 400, body: { error: 'ad_id is needed: an ad from the account action.' } }
  const sent = await ask('meta-manage', { action: 'ad_activity', client_id: client.id, ad_id: adId })
  if (!sent.ok) return { status: 502, body: { error: clip(sent.error || 'Meta’s activity log could not be read.', 400) } }
  const logged = await supabase.from('bot_actions').select('bot, kind, level, object_id, after, why, status, created_at').eq('client_id', client.id).eq('level', 'ad').eq('object_id', adId).eq('status', 'done')
  if (logged.error) throw new Error(logged.error.message)
  const mark = pauseMarks(logged.data).get(adId) || { paused_by: null, paused_at: null, paused_why: null }
  return {
    status: 200,
    body: {
      ad_id: adId,
      ...mark,
      activities: Array.isArray(sent.data?.activities) ? sent.data.activities : [],
      ...(sent.data?.note ? { note: sent.data.note } : {}),
    },
  }
}

const DESC_ADS = 10
const DESCRIPTION_NOTE = 'The ad id stays the same. Meta cannot edit a creative, so a new creative is made with this description and the ad points at it. Images, primary text, headlines, the lead form, the button, the Page, Instagram and the ad status are copied and not changed. One description replaces every description option. Meta may review the ad again. Likes and comments stay on the old post.'

function descriptionAdIds(body) {
  const raw = []
  if (body?.ad_ids != null) {
    if (!Array.isArray(body.ad_ids)) return { error: `ad_ids has to be a list of ad ids, ${DESC_ADS} at most.` }
    raw.push(...body.ad_ids)
  }
  if (Array.isArray(body?.ad_id)) raw.push(...body.ad_id)
  else if (body?.ad_id != null && String(body.ad_id).trim()) raw.push(body.ad_id)
  if (!raw.length) return { error: 'ad_id is needed: an ad from the account action.' }
  const ids = []
  const seen = new Set()
  for (const item of raw) {
    if (item == null || typeof item === 'object') return { error: 'Each ad id has to be an id from this client’s ad account.' }
    const id = String(item).trim()
    if (!/^[A-Za-z0-9_]{1,40}$/.test(id)) return { error: 'Each ad id has to be an id from this client’s ad account.' }
    if (!seen.has(id)) {
      seen.add(id)
      ids.push(id)
    }
  }
  if (ids.length > DESC_ADS) return { error: `${DESC_ADS} ads at most in one call.` }
  return { ids }
}

function manageRefusal(sent) {
  const message = clip(sent.error || 'Meta refused the change.', 400)
  if (/does not belong/.test(message)) return { status: 400, body: { error: message } }
  return { status: sent.status && sent.status < 500 ? sent.status : 502, body: { error: message.startsWith('Meta said no') ? message : `Meta said no: ${message}` } }
}

function publicDescriptionAd(row) {
  return {
    ad_id: row.ad_id,
    name: row.name || row.ad_id,
    ...(row.status ? { status: row.status } : {}),
    unchanged: row.unchanged === true,
    ...(row.refused ? { refused: true } : {}),
    creative_id: row.creative_id || null,
    ...(row.new_creative_id ? { new_creative_id: row.new_creative_id } : {}),
    descriptions_before: row.descriptions_before || [],
    descriptions_after: row.descriptions_after || row.descriptions_before || [],
    ...(row.kept ? { kept: row.kept } : {}),
    ...(row.error ? { error: clip(row.error, 400) } : {}),
  }
}

/** Ads this call left alone because the creative cannot take a description. */
function refusedAds(rows) {
  return (rows || []).filter((row) => row && row.refused === true)
}

function refusalNote(rows, changed) {
  const refused = refusedAds(rows)
  if (!refused.length) return ''
  const named = refused.map((row) => `${row.ad_id}: ${clip(row.error || 'Refused.', 180)}`).join(' ')
  const left = `${plural(refused.length, 'ad was', 'ads were')} refused and left unchanged.`
  const rest = changed ? ' The other ads in this call were still changed.' : ''
  return `${left}${rest} ${named}`
}

/**
 * The words on one ad, or on the ads in the account. Any open key, including
 * a paused client. Nothing is written and the day’s limit is not touched.
 */
async function readAdCopy({ client, body, ask }) {
  if (!client?.meta_ad_account_id) return { status: 400, body: { error: `${client.name} has no Meta ad account connected.` } }
  const sentId = body?.ad_id == null ? '' : String(body.ad_id).trim()
  if (sentId && !/^[A-Za-z0-9_]{1,40}$/.test(sentId)) {
    return { status: 400, body: { error: 'ad_id has to be an ad id from this client’s ad account.' } }
  }
  const sent = await ask('meta-manage', { action: 'ad_copy', client_id: client.id, ...(sentId ? { ad_id: sentId } : {}) })
  if (!sent.ok) return manageRefusal(sent)
  const ads = (Array.isArray(sent.data?.ads) ? sent.data.ads : []).map((ad) => ({
    ad_id: ad.ad_id,
    name: ad.name || null,
    adset_id: ad.adset_id || null,
    status: ad.status || null,
    creative_id: ad.creative_id || null,
    primary_texts: Array.isArray(ad.primary_texts) ? ad.primary_texts : [],
    headlines: Array.isArray(ad.headlines) ? ad.headlines : [],
    descriptions: Array.isArray(ad.descriptions) ? ad.descriptions : [],
    call_to_action_types: Array.isArray(ad.call_to_action_types) ? ad.call_to_action_types : [],
  }))
  return {
    status: 200,
    body: {
      ads,
      note: 'Read only. Nothing was changed, and this does not count toward the day’s limit.',
    },
  }
}

async function logDescription(supabase, row) {
  const { error } = await supabase.from('bot_actions').insert(row)
  if (error) throw new Error(error.message)
}

/**
 * Replace the description on one or more existing ads. Both gates, why,
 * and the daily limit. dry_run shows the plan and writes nothing.
 */
async function updateAdDescription({ supabase, client, body, bot, key, ask, post, now }) {
  const gate = metaReinsBlock(key, client)
  if (gate) return gate
  const why = whyOf(body?.why)
  if (why.error) return { status: 400, body: { error: why.error } }
  if (!client.meta_ad_account_id) return { status: 400, body: { error: `${client.name} has no Meta ad account connected.` } }
  const description = String(body?.description ?? '').trim()
  if (!description) return { status: 400, body: { error: 'description is needed.' } }
  if (description.length > 255) return { status: 400, body: { error: 'description has to be 255 characters or fewer.' } }
  const ids = descriptionAdIds(body)
  if (ids.error) return { status: 400, body: { error: ids.error } }
  const dry = isDryRun(body.dry_run)
  const preview = await ask('meta-manage', {
    action: 'update_ad_description',
    client_id: client.id,
    ad_ids: ids.ids,
    description,
    dry_run: true,
  })
  if (!preview.ok) return manageRefusal(preview)
  const previewAds = Array.isArray(preview.data?.ads) ? preview.data.ads : []
  const willChange = previewAds.filter((row) => row && row.ok && !row.unchanged)
  const refusedOf = (rows) => refusedAds(rows).map((row) => ({ ad_id: String(row.ad_id), error: clip(row.error || 'Refused.', 400) }))
  if (dry) {
    const refused = refusedOf(previewAds)
    return {
      status: 200,
      body: {
        ok: previewAds.every((row) => row.ok),
        dry_run: true,
        description,
        ads: previewAds.map(publicDescriptionAd),
        ...(refused.length ? { refused } : {}),
        note: [`Nothing was written.`, refusalNote(previewAds, false), DESCRIPTION_NOTE].filter(Boolean).join(' '),
      },
    }
  }
  if (!willChange.length) {
    const refused = previewAds.filter((row) => row && !row.ok)
    if (refused.length) {
      return {
        status: 400,
        body: {
          error: clip(refused[0].error || 'Nothing was changed.', 400),
          refused: refusedOf(previewAds),
          ads: previewAds.map(publicDescriptionAd),
        },
      }
    }
    return {
      status: 200,
      body: {
        ok: true,
        unchanged: true,
        description,
        ads: previewAds.map(publicDescriptionAd),
        note: 'The description already matches. Nothing was changed.',
      },
    }
  }
  const limits = handsLimits(key)
  const used = await usedToday(supabase, bot, now)
  if (used + willChange.length > limits.max_per_day) {
    const left = limits.max_per_day - used
    return { status: 400, body: { error: `This takes ${plural(willChange.length, 'change')} and you have ${left} left today. Propose it instead.`, changes_left_today: left } }
  }
  const sent = await ask('meta-manage', {
    action: 'update_ad_description',
    client_id: client.id,
    ad_ids: ids.ids,
    description,
  })
  if (!sent.ok) {
    for (const row of willChange) {
      await logDescription(supabase, {
        client_id: client.id,
        bot,
        kind: 'update_ad_description',
        level: 'ad',
        object_id: String(row.ad_id),
        object_name: clip(row.name || row.ad_id, 200),
        before: { creative_id: row.creative_id || null, descriptions: row.descriptions_before || [], status: row.status || null },
        after: { creative_id: row.creative_id || null, descriptions: row.descriptions_before || [], status: row.status || null },
        summary: `Tried to change the description on the ad "${clip(row.name || row.ad_id, 120)}"`,
        why: why.why,
        status: 'failed',
        result: clip(sent.error, 500),
      })
    }
    return manageRefusal(sent)
  }
  const ads = Array.isArray(sent.data?.ads) ? sent.data.ads : []
  const done = []
  for (const row of ads) {
    if (!row || row.refused || row.unchanged) continue
    const landed = row.ok && row.new_creative_id
    await logDescription(supabase, {
      client_id: client.id,
      bot,
      kind: 'update_ad_description',
      level: 'ad',
      object_id: String(row.ad_id),
      object_name: clip(row.name || row.ad_id, 200),
      before: { creative_id: row.creative_id || null, descriptions: row.descriptions_before || [], status: row.status || null },
      after: {
        creative_id: landed ? row.new_creative_id : row.creative_id || null,
        descriptions: landed ? row.descriptions_after || [description] : row.descriptions_before || [],
        status: row.status || null,
      },
      summary: landed
        ? `Changed only the description on the ad "${clip(row.name || row.ad_id, 120)}". The ad id stayed the same.`
        : `Tried to change the description on the ad "${clip(row.name || row.ad_id, 120)}"`,
      why: why.why,
      status: landed ? 'done' : 'failed',
      result: landed ? null : clip(row.error || 'The ad was not changed.', 500),
    })
    if (landed) done.push(row)
  }
  if (done.length) {
    try {
      const safe = (value) => String(value || '').replace(/[<>&]/g, '')
      const line = done.length === 1
        ? `:robot_face: *${safe(bot)}* changed the description on the ad *${safe(done[0].name)}* for *${safe(client.name)}*. The ad id stayed the same.`
        : `:robot_face: *${safe(bot)}* changed the description on ${done.length} ads for *${safe(client.name)}*. The ad ids stayed the same.`
      await post(line)
    } catch {
      // written down either way
    }
  }
  const failed = ads.filter((row) => row && !row.ok && !row.refused && !row.unchanged)
  const refused = refusedOf(ads)
  return {
    status: failed.length ? 502 : 200,
    body: {
      ok: failed.length === 0 && refused.length === 0,
      description,
      ads: ads.map(publicDescriptionAd),
      ...(refused.length ? { refused } : {}),
      changes_left_today: limits.max_per_day - used - done.length,
      ...(failed.length ? { error: clip(failed[0].error || 'Meta said no.', 300) } : {}),
      note: [refusalNote(ads, done.length > 0), DESCRIPTION_NOTE].filter(Boolean).join(' '),
    },
  }
}

const LEAD_FORM_NOTE = 'The ad id stays the same. Meta cannot edit a creative, so a new creative is made with this lead form and the ad points at it. Images, video, primary text, headlines, the button, the Page, Instagram and the ad status are copied and not changed. Meta may review the ad again. Likes and comments stay on the old post.'
const DUPLICATE_NOTE = 'A new ad is made from a creative rebuilt from the original. The copy stays in the source ad set unless target_ad_set_id names another ad set in this account. Meta may review the new ad. Likes and comments stay on the original post. One call makes one ad, inside the four-ads publish limit. The new ad is paused unless status is ACTIVE.'

function publicLeadFormAd(row) {
  return {
    ad_id: row.ad_id,
    name: row.name || row.ad_id,
    ...(row.status ? { status: row.status } : {}),
    unchanged: row.unchanged === true,
    ...(row.refused ? { refused: true } : {}),
    creative_id: row.creative_id || null,
    ...(row.new_creative_id ? { new_creative_id: row.new_creative_id } : {}),
    lead_form_id_before: row.lead_form_id_before || null,
    lead_form_id_after: row.lead_form_id_after || row.lead_form_id_before || null,
    ...(row.kept ? { kept: row.kept } : {}),
    ...(row.error ? { error: clip(row.error, 400) } : {}),
  }
}

async function readAdMedia({ client, body, ask }) {
  if (!client?.meta_ad_account_id) return { status: 400, body: { error: `${client.name} has no Meta ad account connected.` } }
  const sentId = body?.ad_id == null ? '' : String(body.ad_id).trim()
  if (!sentId || !/^[A-Za-z0-9_]{1,40}$/.test(sentId)) {
    return { status: 400, body: { error: 'ad_id has to be an ad id from this client’s ad account.' } }
  }
  const sent = await ask('meta-manage', { action: 'ad_media', client_id: client.id, ad_id: sentId })
  if (!sent.ok) return manageRefusal(sent)
  const data = sent.data || {}
  return {
    status: 200,
    body: {
      ad_id: data.ad_id || sentId,
      name: data.name || null,
      status: data.status || null,
      adset_id: data.adset_id || null,
      creative_id: data.creative_id || null,
      images: Array.isArray(data.images) ? data.images : [],
      videos: Array.isArray(data.videos) ? data.videos : [],
      note: 'Read only. Nothing was changed, and this does not count toward the day’s limit.',
    },
  }
}

async function swapAdLeadForm({ supabase, client, body, bot, key, ask, post, now }) {
  const gate = metaReinsBlock(key, client)
  if (gate) return gate
  const why = whyOf(body?.why)
  if (why.error) return { status: 400, body: { error: why.error } }
  if (!client.meta_ad_account_id) return { status: 400, body: { error: `${client.name} has no Meta ad account connected.` } }
  const formId = String(body?.lead_form_id ?? '').trim()
  if (!/^\d{5,30}$/.test(formId)) return { status: 400, body: { error: 'lead_form_id has to be the form’s id from lead_forms.' } }
  const ids = descriptionAdIds(body)
  if (ids.error) return { status: 400, body: { error: ids.error } }
  const dry = isDryRun(body.dry_run)
  const preview = await ask('meta-manage', {
    action: 'swap_ad_lead_form',
    client_id: client.id,
    ad_ids: ids.ids,
    lead_form_id: formId,
    dry_run: true,
  })
  if (!preview.ok) return manageRefusal(preview)
  const previewAds = Array.isArray(preview.data?.ads) ? preview.data.ads : []
  const willChange = previewAds.filter((row) => row && row.ok && !row.unchanged)
  const refusedOf = (rows) => refusedAds(rows).map((row) => ({ ad_id: String(row.ad_id), error: clip(row.error || 'Refused.', 400) }))
  if (dry) {
    const refused = refusedOf(previewAds)
    return {
      status: 200,
      body: {
        ok: previewAds.every((row) => row.ok),
        dry_run: true,
        lead_form_id: formId,
        ads: previewAds.map(publicLeadFormAd),
        ...(refused.length ? { refused } : {}),
        note: [`Nothing was written.`, refusalNote(previewAds, false), LEAD_FORM_NOTE].filter(Boolean).join(' '),
      },
    }
  }
  if (!willChange.length) {
    const refused = previewAds.filter((row) => row && !row.ok)
    if (refused.length) {
      return {
        status: 400,
        body: {
          error: clip(refused[0].error || 'Nothing was changed.', 400),
          refused: refusedOf(previewAds),
          ads: previewAds.map(publicLeadFormAd),
        },
      }
    }
    return {
      status: 200,
      body: {
        ok: true,
        unchanged: true,
        lead_form_id: formId,
        ads: previewAds.map(publicLeadFormAd),
        note: 'The lead form already matches. Nothing was changed.',
      },
    }
  }
  const limits = handsLimits(key)
  const used = await usedToday(supabase, bot, now)
  if (used + willChange.length > limits.max_per_day) {
    const left = limits.max_per_day - used
    return { status: 400, body: { error: `This takes ${plural(willChange.length, 'change')} and you have ${left} left today. Propose it instead.`, changes_left_today: left } }
  }
  const sent = await ask('meta-manage', {
    action: 'swap_ad_lead_form',
    client_id: client.id,
    ad_ids: ids.ids,
    lead_form_id: formId,
  })
  if (!sent.ok) {
    for (const row of willChange) {
      await logDescription(supabase, {
        client_id: client.id,
        bot,
        kind: 'swap_ad_lead_form',
        level: 'ad',
        object_id: String(row.ad_id),
        object_name: clip(row.name || row.ad_id, 200),
        before: { creative_id: row.creative_id || null, lead_form_id: row.lead_form_id_before || null, status: row.status || null },
        after: { creative_id: row.creative_id || null, lead_form_id: row.lead_form_id_before || null, status: row.status || null },
        summary: `Tried to change the lead form on the ad "${clip(row.name || row.ad_id, 120)}"`,
        why: why.why,
        status: 'failed',
        result: clip(sent.error, 500),
      })
    }
    return manageRefusal(sent)
  }
  const ads = Array.isArray(sent.data?.ads) ? sent.data.ads : []
  const done = []
  for (const row of ads) {
    if (!row || row.refused || row.unchanged) continue
    const landed = row.ok && row.new_creative_id
    await logDescription(supabase, {
      client_id: client.id,
      bot,
      kind: 'swap_ad_lead_form',
      level: 'ad',
      object_id: String(row.ad_id),
      object_name: clip(row.name || row.ad_id, 200),
      before: { creative_id: row.creative_id || null, lead_form_id: row.lead_form_id_before || null, status: row.status || null },
      after: {
        creative_id: landed ? row.new_creative_id : row.creative_id || null,
        lead_form_id: landed ? row.lead_form_id_after || formId : row.lead_form_id_before || null,
        status: row.status || null,
      },
      summary: landed
        ? `Changed only the lead form on the ad "${clip(row.name || row.ad_id, 120)}". The ad id stayed the same.`
        : `Tried to change the lead form on the ad "${clip(row.name || row.ad_id, 120)}"`,
      why: why.why,
      status: landed ? 'done' : 'failed',
      result: landed ? null : clip(row.error || 'The ad was not changed.', 500),
    })
    if (landed) done.push(row)
  }
  if (done.length) {
    try {
      const safe = (value) => String(value || '').replace(/[<>&]/g, '')
      const line = done.length === 1
        ? `:robot_face: *${safe(bot)}* changed the lead form on the ad *${safe(done[0].name)}* for *${safe(client.name)}*. The ad id stayed the same.`
        : `:robot_face: *${safe(bot)}* changed the lead form on ${done.length} ads for *${safe(client.name)}*. The ad ids stayed the same.`
      await post(line)
    } catch {
      // written down either way
    }
  }
  const failed = ads.filter((row) => row && !row.ok && !row.refused && !row.unchanged)
  const refused = refusedOf(ads)
  return {
    status: failed.length ? 502 : 200,
    body: {
      ok: failed.length === 0 && refused.length === 0,
      lead_form_id: formId,
      ads: ads.map(publicLeadFormAd),
      ...(refused.length ? { refused } : {}),
      changes_left_today: limits.max_per_day - used - done.length,
      ...(failed.length ? { error: clip(failed[0].error || 'Meta said no.', 300) } : {}),
      note: [refusalNote(ads, done.length > 0), LEAD_FORM_NOTE].filter(Boolean).join(' '),
    },
  }
}

const COPY_NOTE = 'The ad id stays the same. Meta cannot edit a creative, so a new creative is made with these words and the ad points at it. Images, the button, the lead form, the link, the Page, Instagram and the ad status are copied. A list left off stays as it is. Meta may review the ad again. Likes and comments stay on the old post.'
const CTA_NOTE = 'The ad id stays the same. Meta cannot edit a creative, so a new creative is made with this button and the ad points at it. Images, words, the lead form or link, the Page, Instagram and the ad status are copied. Meta may review the ad again. Likes and comments stay on the old post.'

function publicCopyAd(row) {
  return {
    ad_id: row.ad_id,
    name: row.name || row.ad_id,
    ...(row.status ? { status: row.status } : {}),
    unchanged: row.unchanged === true,
    ...(row.refused ? { refused: true } : {}),
    creative_id: row.creative_id || null,
    ...(row.new_creative_id ? { new_creative_id: row.new_creative_id } : {}),
    primary_texts_before: row.primary_texts_before || [],
    headlines_before: row.headlines_before || [],
    descriptions_before: row.descriptions_before || [],
    primary_texts_after: row.primary_texts_after || row.primary_texts_before || [],
    headlines_after: row.headlines_after || row.headlines_before || [],
    descriptions_after: row.descriptions_after || row.descriptions_before || [],
    ...(row.kept ? { kept: row.kept } : {}),
    ...(row.error ? { error: clip(row.error, 400) } : {}),
  }
}

function publicCtaAd(row) {
  return {
    ad_id: row.ad_id,
    name: row.name || row.ad_id,
    ...(row.status ? { status: row.status } : {}),
    unchanged: row.unchanged === true,
    ...(row.refused ? { refused: true } : {}),
    creative_id: row.creative_id || null,
    ...(row.new_creative_id ? { new_creative_id: row.new_creative_id } : {}),
    cta_type_before: row.cta_type_before || null,
    cta_type_after: row.cta_type_after || row.cta_type_before || null,
    ...(row.destination ? { destination: row.destination } : {}),
    ...(row.kept ? { kept: row.kept } : {}),
    ...(row.error ? { error: clip(row.error, 400) } : {}),
  }
}

async function updateAdCopy({ supabase, client, body, bot, key, ask, post, now }) {
  const gate = metaReinsBlock(key, client)
  if (gate) return gate
  const why = whyOf(body?.why)
  if (why.error) return { status: 400, body: { error: why.error } }
  if (!client.meta_ad_account_id) return { status: 400, body: { error: `${client.name} has no Meta ad account connected.` } }
  const lists = {}
  if (body?.primary_texts != null) lists.primary_texts = body.primary_texts
  if (body?.headlines != null) lists.headlines = body.headlines
  if (body?.descriptions != null) lists.descriptions = body.descriptions
  if (!('primary_texts' in lists) && !('headlines' in lists) && !('descriptions' in lists)) {
    return { status: 400, body: { error: 'Send primary_texts, headlines or descriptions. At least one list is needed.' } }
  }
  const ids = descriptionAdIds(body)
  if (ids.error) return { status: 400, body: { error: ids.error } }
  const dry = isDryRun(body.dry_run)
  const preview = await ask('meta-manage', {
    action: 'update_ad_copy',
    client_id: client.id,
    ad_ids: ids.ids,
    ...lists,
    dry_run: true,
  })
  if (!preview.ok) return manageRefusal(preview)
  const previewAds = Array.isArray(preview.data?.ads) ? preview.data.ads : []
  const willChange = previewAds.filter((row) => row && row.ok && !row.unchanged)
  const refusedOf = (rows) => refusedAds(rows).map((row) => ({ ad_id: String(row.ad_id), error: clip(row.error || 'Refused.', 400) }))
  if (dry) {
    const refused = refusedOf(previewAds)
    return {
      status: 200,
      body: {
        ok: previewAds.every((row) => row.ok),
        dry_run: true,
        ads: previewAds.map(publicCopyAd),
        ...(refused.length ? { refused } : {}),
        note: [`Nothing was written.`, refusalNote(previewAds, false), COPY_NOTE].filter(Boolean).join(' '),
      },
    }
  }
  if (!willChange.length) {
    const refused = previewAds.filter((row) => row && !row.ok)
    if (refused.length) {
      return { status: 400, body: { error: clip(refused[0].error || 'Nothing was changed.', 400), refused: refusedOf(previewAds), ads: previewAds.map(publicCopyAd) } }
    }
    return { status: 200, body: { ok: true, unchanged: true, ads: previewAds.map(publicCopyAd), note: 'The words already match. Nothing was changed.' } }
  }
  const limits = handsLimits(key)
  const used = await usedToday(supabase, bot, now)
  if (used + willChange.length > limits.max_per_day) {
    const left = limits.max_per_day - used
    return { status: 400, body: { error: `This takes ${plural(willChange.length, 'change')} and you have ${left} left today. Propose it instead.`, changes_left_today: left } }
  }
  const sent = await ask('meta-manage', { action: 'update_ad_copy', client_id: client.id, ad_ids: ids.ids, ...lists })
  if (!sent.ok) {
    for (const row of willChange) {
      await logDescription(supabase, {
        client_id: client.id, bot, kind: 'update_ad_copy', level: 'ad', object_id: String(row.ad_id), object_name: clip(row.name || row.ad_id, 200),
        before: { creative_id: row.creative_id || null, primary_texts: row.primary_texts_before || [], headlines: row.headlines_before || [], descriptions: row.descriptions_before || [], status: row.status || null },
        after: { creative_id: row.creative_id || null, primary_texts: row.primary_texts_before || [], headlines: row.headlines_before || [], descriptions: row.descriptions_before || [], status: row.status || null },
        summary: `Tried to change the words on the ad "${clip(row.name || row.ad_id, 120)}"`, why: why.why, status: 'failed', result: clip(sent.error, 500),
      })
    }
    return manageRefusal(sent)
  }
  const ads = Array.isArray(sent.data?.ads) ? sent.data.ads : []
  const done = []
  for (const row of ads) {
    if (!row || row.refused || row.unchanged) continue
    const landed = row.ok && row.new_creative_id
    await logDescription(supabase, {
      client_id: client.id, bot, kind: 'update_ad_copy', level: 'ad', object_id: String(row.ad_id), object_name: clip(row.name || row.ad_id, 200),
      before: { creative_id: row.creative_id || null, primary_texts: row.primary_texts_before || [], headlines: row.headlines_before || [], descriptions: row.descriptions_before || [], status: row.status || null },
      after: {
        creative_id: landed ? row.new_creative_id : row.creative_id || null,
        primary_texts: landed ? row.primary_texts_after || [] : row.primary_texts_before || [],
        headlines: landed ? row.headlines_after || [] : row.headlines_before || [],
        descriptions: landed ? row.descriptions_after || [] : row.descriptions_before || [],
        status: row.status || null,
      },
      summary: landed ? `Changed the words on the ad "${clip(row.name || row.ad_id, 120)}". The ad id stayed the same.` : `Tried to change the words on the ad "${clip(row.name || row.ad_id, 120)}"`,
      why: why.why, status: landed ? 'done' : 'failed', result: landed ? null : clip(row.error || 'The ad was not changed.', 500),
    })
    if (landed) done.push(row)
  }
  if (done.length) {
    try {
      const safe = (value) => String(value || '').replace(/[<>&]/g, '')
      const line = done.length === 1
        ? `:robot_face: *${safe(bot)}* changed the words on the ad *${safe(done[0].name)}* for *${safe(client.name)}*. The ad id stayed the same.`
        : `:robot_face: *${safe(bot)}* changed the words on ${done.length} ads for *${safe(client.name)}*. The ad ids stayed the same.`
      await post(line)
    } catch {
      // written down either way
    }
  }
  const failed = ads.filter((row) => row && !row.ok && !row.refused && !row.unchanged)
  const refused = refusedOf(ads)
  return {
    status: failed.length ? 502 : 200,
    body: {
      ok: failed.length === 0 && refused.length === 0,
      ads: ads.map(publicCopyAd),
      ...(refused.length ? { refused } : {}),
      changes_left_today: limits.max_per_day - used - done.length,
      ...(failed.length ? { error: clip(failed[0].error || 'Meta said no.', 300) } : {}),
      note: [refusalNote(ads, done.length > 0), COPY_NOTE].filter(Boolean).join(' '),
    },
  }
}

async function updateAdCta({ supabase, client, body, bot, key, ask, post, now }) {
  const gate = metaReinsBlock(key, client)
  if (gate) return gate
  const why = whyOf(body?.why)
  if (why.error) return { status: 400, body: { error: why.error } }
  if (!client.meta_ad_account_id) return { status: 400, body: { error: `${client.name} has no Meta ad account connected.` } }
  const ctaType = String(body?.cta_type ?? '').trim().toUpperCase()
  if (!ctaType) return { status: 400, body: { error: 'cta_type is needed.' } }
  const ids = descriptionAdIds(body)
  if (ids.error) return { status: 400, body: { error: ids.error } }
  const dry = isDryRun(body.dry_run)
  const preview = await ask('meta-manage', { action: 'update_ad_cta', client_id: client.id, ad_ids: ids.ids, cta_type: ctaType, dry_run: true })
  if (!preview.ok) return manageRefusal(preview)
  const previewAds = Array.isArray(preview.data?.ads) ? preview.data.ads : []
  const willChange = previewAds.filter((row) => row && row.ok && !row.unchanged)
  const refusedOf = (rows) => refusedAds(rows).map((row) => ({ ad_id: String(row.ad_id), error: clip(row.error || 'Refused.', 400) }))
  if (dry) {
    const refused = refusedOf(previewAds)
    return {
      status: 200,
      body: {
        ok: previewAds.every((row) => row.ok),
        dry_run: true,
        cta_type: ctaType,
        ads: previewAds.map(publicCtaAd),
        ...(refused.length ? { refused } : {}),
        note: [`Nothing was written.`, refusalNote(previewAds, false), CTA_NOTE].filter(Boolean).join(' '),
      },
    }
  }
  if (!willChange.length) {
    const refused = previewAds.filter((row) => row && !row.ok)
    if (refused.length) {
      return { status: 400, body: { error: clip(refused[0].error || 'Nothing was changed.', 400), refused: refusedOf(previewAds), ads: previewAds.map(publicCtaAd) } }
    }
    return { status: 200, body: { ok: true, unchanged: true, cta_type: ctaType, ads: previewAds.map(publicCtaAd), note: 'The button already matches. Nothing was changed.' } }
  }
  const limits = handsLimits(key)
  const used = await usedToday(supabase, bot, now)
  if (used + willChange.length > limits.max_per_day) {
    const left = limits.max_per_day - used
    return { status: 400, body: { error: `This takes ${plural(willChange.length, 'change')} and you have ${left} left today. Propose it instead.`, changes_left_today: left } }
  }
  const sent = await ask('meta-manage', { action: 'update_ad_cta', client_id: client.id, ad_ids: ids.ids, cta_type: ctaType })
  if (!sent.ok) {
    for (const row of willChange) {
      await logDescription(supabase, {
        client_id: client.id, bot, kind: 'update_ad_cta', level: 'ad', object_id: String(row.ad_id), object_name: clip(row.name || row.ad_id, 200),
        before: { creative_id: row.creative_id || null, cta_type: row.cta_type_before || null, status: row.status || null },
        after: { creative_id: row.creative_id || null, cta_type: row.cta_type_before || null, status: row.status || null },
        summary: `Tried to change the button on the ad "${clip(row.name || row.ad_id, 120)}"`, why: why.why, status: 'failed', result: clip(sent.error, 500),
      })
    }
    return manageRefusal(sent)
  }
  const ads = Array.isArray(sent.data?.ads) ? sent.data.ads : []
  const done = []
  for (const row of ads) {
    if (!row || row.refused || row.unchanged) continue
    const landed = row.ok && row.new_creative_id
    await logDescription(supabase, {
      client_id: client.id, bot, kind: 'update_ad_cta', level: 'ad', object_id: String(row.ad_id), object_name: clip(row.name || row.ad_id, 200),
      before: { creative_id: row.creative_id || null, cta_type: row.cta_type_before || null, status: row.status || null },
      after: { creative_id: landed ? row.new_creative_id : row.creative_id || null, cta_type: landed ? row.cta_type_after || ctaType : row.cta_type_before || null, status: row.status || null },
      summary: landed ? `Changed the button on the ad "${clip(row.name || row.ad_id, 120)}". The ad id stayed the same.` : `Tried to change the button on the ad "${clip(row.name || row.ad_id, 120)}"`,
      why: why.why, status: landed ? 'done' : 'failed', result: landed ? null : clip(row.error || 'The ad was not changed.', 500),
    })
    if (landed) done.push(row)
  }
  if (done.length) {
    try {
      const safe = (value) => String(value || '').replace(/[<>&]/g, '')
      const line = done.length === 1
        ? `:robot_face: *${safe(bot)}* changed the button on the ad *${safe(done[0].name)}* for *${safe(client.name)}*. The ad id stayed the same.`
        : `:robot_face: *${safe(bot)}* changed the button on ${done.length} ads for *${safe(client.name)}*. The ad ids stayed the same.`
      await post(line)
    } catch {
      // written down either way
    }
  }
  const failed = ads.filter((row) => row && !row.ok && !row.refused && !row.unchanged)
  const refused = refusedOf(ads)
  return {
    status: failed.length ? 502 : 200,
    body: {
      ok: failed.length === 0 && refused.length === 0,
      cta_type: ctaType,
      ads: ads.map(publicCtaAd),
      ...(refused.length ? { refused } : {}),
      changes_left_today: limits.max_per_day - used - done.length,
      ...(failed.length ? { error: clip(failed[0].error || 'Meta said no.', 300) } : {}),
      note: [refusalNote(ads, done.length > 0), CTA_NOTE].filter(Boolean).join(' '),
    },
  }
}

async function duplicateAd({ supabase, client, body, bot, key, ask, post, now }) {
  const gate = metaReinsBlock(key, client)
  if (gate) return gate
  const why = whyOf(body?.why)
  if (why.error) return { status: 400, body: { error: why.error } }
  if (!client.meta_ad_account_id) return { status: 400, body: { error: `${client.name} has no Meta ad account connected.` } }
  const adId = String(body?.ad_id ?? '').trim()
  if (!adId || !/^[A-Za-z0-9_]{1,40}$/.test(adId)) {
    return { status: 400, body: { error: 'ad_id has to be an ad id from this client’s ad account.' } }
  }
  const statusAsked = body?.status == null || String(body.status).trim() === '' ? 'PAUSED' : String(body.status).trim().toUpperCase()
  if (statusAsked !== 'ACTIVE' && statusAsked !== 'PAUSED') return { status: 400, body: { error: 'status has to be ACTIVE or PAUSED.' } }
  const formAsked = body?.lead_form_id == null || String(body.lead_form_id).trim() === '' ? '' : String(body.lead_form_id).trim()
  if (formAsked && !/^\d{5,30}$/.test(formAsked)) return { status: 400, body: { error: 'lead_form_id has to be the form’s id from lead_forms.' } }
  const linkAsked = body?.link == null || String(body.link).trim() === '' ? '' : String(body.link).trim()
  if (linkAsked) {
    const checked = checkPublishLink(linkAsked)
    if (!checked.url) return { status: 400, body: { error: checked.error || 'link has to be an https address, like https://example.com/your-page.' } }
  }
  if (formAsked && linkAsked) return { status: 400, body: { error: 'Pass lead_form_id or link, not both.' } }
  const targetAsked = body?.target_ad_set_id == null || String(body.target_ad_set_id).trim() === '' ? '' : String(body.target_ad_set_id).trim()
  const ctaAsked = body?.cta_type == null || String(body.cta_type).trim() === '' ? '' : String(body.cta_type).trim().toUpperCase()
  const pixelAsked = body?.pixel_id == null || String(body.pixel_id).trim() === '' ? '' : String(body.pixel_id).trim()
  if (pixelAsked && !/^\d{5,20}$/.test(pixelAsked)) return { status: 400, body: { error: 'pixel_id has to be the pixel’s id, digits only.' } }
  const pauseOriginal = body?.pause_original === true
  const dry = isDryRun(body?.dry_run)
  let phoneAsked = ''
  if (ctaAsked === 'CALL_NOW') {
    const [{ data: intake }, { data: ghl }] = await Promise.all([
      supabase.from('onboarding_intake').select('phone_for_ads, contact_phone').eq('client_id', client.id).maybeSingle(),
      supabase.from('ghl_setup').select('main_phone').eq('client_id', client.id).maybeSingle(),
    ])
    const resolvedPhone = resolveCallPhone(body?.phone, storedClientPhone(intake, ghl))
    if (resolvedPhone.error) return { status: 400, body: { error: resolvedPhone.error } }
    phoneAsked = resolvedPhone.e164
  } else if (body?.phone != null && String(body.phone).trim() !== '') {
    const resolvedPhone = resolveCallPhone(body.phone, '')
    if (resolvedPhone.error) return { status: 400, body: { error: resolvedPhone.error } }
    phoneAsked = resolvedPhone.e164
  }
  const copyBody = {
    action: 'copy_published_ad',
    client_id: client.id,
    ad_id: adId,
    status: statusAsked,
    pause_original: pauseOriginal,
    ...(formAsked ? { lead_form_id: formAsked } : {}),
    ...(linkAsked ? { link: checkPublishLink(linkAsked).url } : {}),
    ...(targetAsked ? { target_ad_set_id: targetAsked } : {}),
    ...(ctaAsked ? { cta_type: ctaAsked } : {}),
    ...(phoneAsked ? { phone: phoneAsked } : {}),
    ...(pixelAsked ? { pixel_id: pixelAsked } : {}),
    ...(body?.name ? { name: String(body.name) } : {}),
  }
  const preview = await ask('meta-manage', { ...copyBody, dry_run: true })
  if (!preview.ok) return manageRefusal(preview)
  const plan = preview.data || {}
  if (dry) {
    return {
      status: 200,
      body: {
        ok: true,
        dry_run: true,
        ad_id: plan.ad_id || adId,
        name: plan.name || adId,
        adset_id: plan.adset_id || null,
        source_adset_id: plan.source_adset_id || plan.adset_id || null,
        creative_id: plan.creative_id || null,
        lead_form_id_before: plan.lead_form_id_before || null,
        lead_form_id_after: plan.lead_form_id_after || null,
        kept: plan.kept || null,
        destination: plan.destination || null,
        creative_summary: plan.creative_summary || null,
        target_ad_set: plan.target_ad_set || null,
        pixel_id: plan.pixel_id || null,
        new_name: plan.new_name || null,
        new_status: plan.new_status || statusAsked,
        pause_original: pauseOriginal,
        ...(plan.phone ? { phone: plan.phone } : {}),
        ...(plan.call_to_action ? { call_to_action: plan.call_to_action } : ctaAsked === 'CALL_NOW' && phoneAsked ? { call_to_action: callNowCta(`tel:${phoneAsked}`) } : {}),
        note: `Nothing was written. ${DUPLICATE_NOTE}`,
      },
    }
  }
  const pauseNeeded = pauseOriginal && String(plan.status || '').toUpperCase() !== 'PAUSED'
  const takes = 1 + (pauseNeeded ? 1 : 0)
  const limits = handsLimits(key)
  const used = await usedToday(supabase, bot, now)
  if (used + takes > limits.max_per_day) {
    const left = limits.max_per_day - used
    return { status: 400, body: { error: `This takes ${plural(takes, 'change')} and you have ${left} left today. Propose it instead.`, changes_left_today: left } }
  }
  const sent = await ask('meta-manage', copyBody)
  if (!sent.ok || !sent.data?.new_ad_id) {
    await logDescription(supabase, {
      client_id: client.id,
      bot,
      kind: 'duplicate_ad',
      level: 'ad',
      object_id: adId,
      object_name: clip(plan.name || adId, 200),
      before: { ad_id: adId, creative_id: plan.creative_id || null, status: plan.status || null },
      after: { ad_id: adId, creative_id: plan.creative_id || null, status: plan.status || null },
      summary: `Tried to duplicate the ad "${clip(plan.name || adId, 120)}"`,
      why: why.why,
      status: 'failed',
      result: clip(sent.error || sent.data?.error || 'The ad was not created.', 500),
    })
    return manageRefusal({ ok: false, error: sent.error || sent.data?.error || 'The ad was not created.', status: sent.status })
  }
  const made = sent.data
  await logDescription(supabase, {
    client_id: client.id,
    bot,
    kind: 'duplicate_ad',
    level: 'ad',
    object_id: String(made.new_ad_id),
    object_name: clip(made.new_name || made.new_ad_id, 200),
    before: { from_ad_id: adId, creative_id: plan.creative_id || null, status: plan.status || null },
    after: { ad_id: made.new_ad_id, creative_id: made.new_creative_id || null, status: made.new_status || statusAsked, lead_form_id: made.lead_form_id_after || null },
    summary: `Duplicated the ad "${clip(plan.name || adId, 120)}" into ad set ${clip(made.adset_id || plan.adset_id || 'the source ad set', 40)}, ${statusAsked === 'ACTIVE' ? 'on' : 'paused'}.`,
    why: why.why,
    status: 'done',
    result: null,
  })
  let pausedLogged = false
  if (made.original_paused) {
    await logDescription(supabase, {
      client_id: client.id,
      bot,
      kind: 'set_meta_status',
      level: 'ad',
      object_id: adId,
      object_name: clip(plan.name || adId, 200),
      before: { status: String(plan.status || '').toUpperCase() === 'ACTIVE' ? 'on' : 'paused' },
      after: { status: 'paused' },
      summary: `Paused the original ad "${clip(plan.name || adId, 120)}" after duplicating it`,
      why: why.why,
      status: 'done',
      result: null,
    })
    pausedLogged = true
  }
  try {
    const safe = (value) => String(value || '').replace(/[<>&]/g, '')
    await post(`:robot_face: *${safe(bot)}* duplicated the ad *${safe(plan.name || adId)}* for *${safe(client.name)}*. The new ad is ${statusAsked === 'ACTIVE' ? 'on' : 'paused'}.`)
  } catch {
    // written down either way
  }
  const spent = 1 + (pausedLogged ? 1 : 0)
  return {
    status: made.ok === false ? 502 : 200,
    body: {
      ok: made.ok !== false,
      ad_id: adId,
      name: plan.name || adId,
      adset_id: made.adset_id || plan.adset_id || null,
      source_adset_id: made.source_adset_id || plan.source_adset_id || null,
      creative_id: plan.creative_id || null,
      destination: made.destination || plan.destination || null,
      creative_summary: made.creative_summary || plan.creative_summary || null,
      target_ad_set: made.target_ad_set || plan.target_ad_set || null,
      new_ad_id: made.new_ad_id,
      new_creative_id: made.new_creative_id || null,
      new_name: made.new_name || plan.new_name || null,
      new_status: made.new_status || statusAsked,
      lead_form_id_before: made.lead_form_id_before || plan.lead_form_id_before || null,
      lead_form_id_after: made.lead_form_id_after || plan.lead_form_id_after || null,
      kept: made.kept || plan.kept || null,
      pause_original: pauseOriginal,
      original_paused: made.original_paused === true,
      changes_left_today: limits.max_per_day - used - spent,
      ...(made.error ? { error: clip(made.error, 300) } : {}),
      note: DUPLICATE_NOTE,
    },
  }
}

/**
 * create_ad_set, create_campaign, update_ad_set_targeting, set_meta_status,
 * set_bid_strategy and return_funding. Refused unless both gates are on.
 * The reads above are not, including ad_activity, ad_copy and ad_media.
 */
export async function metaFullActions({ supabase, supabaseUrl = '', action, body, bot, key, client, ask, post, now = new Date() }) {
  // A read of this client's own account. Same door as account: any open key,
  // including a paused client. Full reins and the daily limit are not involved.
  if (action === 'ad_set_targeting') return readAdSetTargeting({ client, body, ask })
  if (action === 'ad_lead_forms') return readAdLeadForms({ client, body, ask })
  if (action === 'ad_placement_assets') return readAdPlacementAssets({ supabase, client, body, ask })
  if (action === 'ad_activity') return readAdActivity({ supabase, client, body, ask })
  if (action === 'ad_copy') return readAdCopy({ client, body, ask })
  if (action === 'ad_media') return readAdMedia({ client, body, ask })
  if (action === 'update_ad_description') return updateAdDescription({ supabase, client, body, bot, key, ask, post, now })
  if (action === 'update_ad_copy') return updateAdCopy({ supabase, client, body, bot, key, ask, post, now })
  if (action === 'update_ad_cta') return updateAdCta({ supabase, client, body, bot, key, ask, post, now })
  if (action === 'swap_ad_lead_form') return swapAdLeadForm({ supabase, client, body, bot, key, ask, post, now })
  if (action === 'duplicate_ad') return duplicateAd({ supabase, client, body, bot, key, ask, post, now })
  const blocked = metaReinsBlock(key, client)
  if (blocked) return blocked
  const why = whyOf(whyText(body))
  if (why.error) return { status: 400, body: { error: why.error } }
  if (!client.meta_ad_account_id) return { status: 400, body: { error: `${client.name} has no Meta ad account connected.` } }

  const limits = handsLimits(key)
  const used = await usedToday(supabase, bot, now)
  if (used >= limits.max_per_day) return { status: 400, body: { error: `You have made ${plural(limits.max_per_day, 'change')} in the last day, which is your limit. Propose the rest.` } }

  if (action === 'set_meta_status') {
    const type = String(body.object_type || '').trim()
    if (type !== 'ad' && type !== 'ad_set') return { status: 400, body: { error: 'object_type has to be ad or ad_set. Campaigns and budgets are left as they are.' } }
    if (body.daily_budget != null || body.daily_budget_cents != null || body.lifetime_budget != null || body.lifetime_budget_cents != null) {
      return { status: 400, body: { error: 'set_meta_status does not change a budget.' } }
    }
    const status = String(body.status || '').trim().toUpperCase()
    if (status !== 'ACTIVE' && status !== 'PAUSED') return { status: 400, body: { error: 'status has to be ACTIVE or PAUSED.' } }
    const id = String(body.object_id || '').trim()
    if (!id) return { status: 400, body: { error: 'object_id is needed: an ad or an ad set from the account action.' } }
    const read = await ask('meta-manage', { action: 'overview', client_id: client.id })
    if (!read.ok) return { status: 502, body: { error: `The CRM could not read this account from Meta: ${clip(read.error, 300)}` } }
    const overview = read.data || {}
    const level = type === 'ad' ? 'ad' : 'adset'
    const list = type === 'ad' ? overview.ads || [] : overview.adsets || []
    const found = list.find((o) => String(o.id) === id)
    if (!found) return { status: 400, body: { error: `object_id is not ${type === 'ad' ? 'an ad' : 'an ad set'} in this client’s ad account.` } }
    const before = stateOf(found)
    if (before === 'archived') return { status: 400, body: { error: 'It is archived, so it cannot be changed from here.' } }
    const after = status === 'ACTIVE' ? 'on' : 'paused'
    if (before === after) return { status: 400, body: { error: after === 'on' ? 'It is already on.' : 'It is already paused.' } }
    const name = String(found.name || id)
    if (isDryRun(body.dry_run)) {
      return { status: 200, body: { dry_run: true, payload: { action: 'update', client_id: client.id, level, object_id: id, status }, object_type: type, object_id: id, name, before: { status: before }, after: { status: after }, note: 'Checked and nothing was made. Meta was only read.' } }
    }
    const sent = await ask('meta-manage', { action: 'update', client_id: client.id, level, object_id: id, status })
    const summary = sent.ok ? `${after === 'on' ? 'Turned on' : 'Paused'} the ${level === 'ad' ? 'ad' : 'ad set'} "${clip(name, 120)}"` : `Tried to set the ${level === 'ad' ? 'ad' : 'ad set'} "${clip(name, 120)}" to ${after}`
    const { error } = await supabase.from('bot_actions').insert({
      client_id: client.id,
      bot,
      kind: 'set_meta_status',
      level,
      object_id: id,
      object_name: clip(name, 200),
      before: { status: before },
      after: { status: after },
      summary,
      why: why.why,
      status: sent.ok ? 'done' : 'failed',
      result: sent.ok ? null : clip(sent.error, 500),
    })
    if (error) throw new Error(error.message)
    if (!sent.ok) return { status: 502, body: { error: `Meta said no: ${clip(sent.error, 300)}` } }
    try {
      const summary = `:robot_face: *${bot}* ${after === 'on' ? 'turned on' : 'paused'} the ${level === 'ad' ? 'ad' : 'ad set'} *${name.replace(/[<>&]/g, '')}* for *${String(client.name).replace(/[<>&]/g, '')}*.`
      // A pause is the sentence alone. A switch-on keeps the picture.
      if (after !== 'on') {
        await post(adCreativeSlack({ summary, images: false }))
      } else {
        let cards = adsForStatus({ level, id, name, ads: overview.ads, adsets: overview.adsets, clientName: client.name, accountId: client.meta_ad_account_id })
        try {
          cards = await storedCreatives({ supabase, supabaseUrl, clientId: client.id, clientName: client.name, accountId: client.meta_ad_account_id, ads: cards })
        } catch {
          // the names from the account read are enough when the CRM rows cannot be read
        }
        await post(cards.length ? adCreativeSlack({ summary, ads: cards }) : summary)
      }
    } catch {
      // written down either way
    }
    return { status: 200, body: { object_type: type, object_id: id, name, before: { status: before }, after: { status: after }, changes_left_today: limits.max_per_day - used - 1 } }
  }

  if (action === 'set_bid_strategy') {
    return setBidStrategyAction({ supabase, client, body, bot, ask, post, why: why.why, limits, used })
  }

  if (action === 'return_funding') {
    return returnFundingAction({ supabase, client, body, bot, ask, post, why: why.why, limits, used })
  }

  if (action === 'create_campaign') {
    return createCampaignAction({ supabase, client, body, bot, ask, post, why: why.why, limits, used, now })
  }

  if (action === 'update_ad_set_targeting') {
    return updateAdSetTargeting({ supabase, client, body, bot, ask, post, why: why.why, limits, used })
  }

  // create_ad_set
  if (body.daily_budget_cents != null || body.lifetime_budget != null || body.lifetime_budget_cents != null) {
    return { status: 400, body: { error: 'daily_budget is dollars a day. A lifetime budget is not set here, and the campaign’s budget is not changed.' } }
  }
  if (body.status != null && String(body.status).trim() && String(body.status).trim().toUpperCase() !== 'PAUSED') {
    return { status: 400, body: { error: 'A new ad set is created paused. Turn it on with set_meta_status.' } }
  }
  const namedScratchId = String(body.copy_targeting_from_ad_set_id || '').trim()
  const aliasScratch = String(body.copy_targeting || '').trim()
  // From scratch when asked, or when there is no ad set to copy. Copy mode
  // below is unchanged when a source is named and from_scratch is not true.
  if (body.from_scratch === true || (!namedScratchId && !aliasScratch)) {
    return createAdSetFromScratch({
      supabase, client, body, bot, ask, post, why: why.why, limits, used, now,
      judgeNewBudget, newBudgetSpent, takenName, audiencesAllowed, logAction,
    })
  }
  // Shape and radius only. A miss here never calls Meta. The places themselves
  // are resolved later, after the budget and the form check out.
  const location = judgeLocation(body.location)
  if (location.error) return { status: 400, body: { error: location.error } }
  const audience = audienceFields(body, location)
  if (audience.error) return { status: 400, body: { error: audience.error } }
  const allowedAudiences = await audiencesAllowed(ask, client, audience.fields)
  if (allowedAudiences) return allowedAudiences
  const campaignId = String(body.campaign_id || '').trim()
  const namedId = String(body.copy_targeting_from_ad_set_id || '').trim()
  const alias = String(body.copy_targeting || '').trim()
  const name = clip(body.name, 150)
  if (!campaignId) return { status: 400, body: { error: 'campaign_id is needed: a campaign from the account action.' } }
  if (namedId && alias && namedId !== alias) return { status: 400, body: { error: 'copy_targeting and copy_targeting_from_ad_set_id name different ad sets. Send one.' } }
  if (!namedId && !alias) return { status: 400, body: { error: 'copy_targeting_from_ad_set_id is needed: an ad set in this client’s ad account whose targeting to copy.' } }
  if (!name) return { status: 400, body: { error: 'name is needed.' } }
  const formSent = String(body.lead_form_id || '').trim()
  const formAlias = String(body.form_id || '').trim()
  if (formSent && formAlias && formSent !== formAlias) return { status: 400, body: { error: 'lead_form_id and form_id name different forms. Send one.' } }
  const leadFormId = formSent || formAlias
  const read = await ask('meta-manage', { action: 'overview', client_id: client.id })
  if (!read.ok) return { status: 502, body: { error: `The CRM could not read this account from Meta: ${clip(read.error, 300)}` } }
  const overview = read.data || {}
  const campaign = (overview.campaigns || []).find((c) => String(c.id) === campaignId)
  if (!campaign) return { status: 400, body: { error: 'campaign_id is not a campaign in this client’s ad account.' } }
  const sourceKey = namedId || alias
  let source = (overview.adsets || []).find((s) => String(s.id) === sourceKey)
  if (!source && !namedId && alias) {
    const named = (overview.adsets || []).filter((s) => clip(s.name, 200).toLowerCase() === alias.toLowerCase())
    if (named.length > 1) return { status: 400, body: { error: `More than one ad set is named "${clip(alias, 80)}". Pass copy_targeting_from_ad_set_id.` } }
    source = named[0] || null
  }
  if (!source) return { status: 400, body: { error: 'copy_targeting_from_ad_set_id is not an ad set in this client’s ad account.' } }
  const sourceId = String(source.id)
  if (restrictedSpecial(campaign.special_ad_categories)) {
    const placeProblem = specialLocationProblem(location, 'created')
    if (placeProblem) return { status: 400, body: { error: placeProblem } }
    if (location.off) {
      const detail = await ask('meta-manage', { action: 'adset_targeting', client_id: client.id, ad_set_id: sourceId })
      if (!detail.ok) return { status: 502, body: { error: `The CRM could not read that ad set’s targeting: ${clip(detail.error, 300)}` } }
      const copied = copiedPlacesProblem(detail.data, 'created')
      if (copied) return { status: 400, body: { error: copied } }
    }
  }
  const mode = await websiteOf({ supabase, client, body, campaign, overview })
  if (mode.error) return { status: 400, body: { error: mode.error } }
  // A lead form copies any ad set in this account. A website ad set does too.
  if (mode.website && freshBudgetSent(body)) {
    return { status: 400, body: { error: 'A website ad set is funded with fund_from. new_daily_budget is for a lead campaign or a lead ad set. Nothing was created.' } }
  }
  if (mode.website) {
    return createWebsiteAdSet({
      supabase, client, body, bot, ask, post, why: why.why, limits, used, campaign, source, sourceId, location, audience: audience.fields, overview, sales: mode.sales, pixelHint: mode.pixel_id,
    })
  }
  const cbo = Number(campaign.daily_budget) > 0 || Number(campaign.lifetime_budget) > 0
  if (freshBudgetSent(body)) {
    if (cbo) return { status: 400, body: { error: 'This campaign holds the budget. Leave new_daily_budget off. The campaign’s budget is not changed.' } }
    return createFreshLeadAdSet({
      supabase, client, body, bot, ask, post, why: why.why, limits, used, now, campaign, source, sourceId, location, audience: audience.fields, adsets: overview.adsets || [], name, campaignId, formId: leadFormId,
    })
  }
  const fundId = String(body.fund_from_ad_set_id || '').trim()
  if (cbo && fundId) return { status: 400, body: { error: 'This campaign holds the budget. Leave fund_from_ad_set_id off. No ad set budget is moved.' } }
  let fund = null
  if (!cbo) {
    if (!fundId) return { status: 400, body: { error: 'fund_from_ad_set_id is needed: an ad set in this campaign whose daily budget funds the new one. It keeps at least $1.' } }
    fund = (overview.adsets || []).find((s) => String(s.id) === fundId)
    if (!fund) return { status: 400, body: { error: 'fund_from_ad_set_id is not an ad set in this client’s ad account.' } }
    if (String(fund.campaign_id || '') !== campaignId) return { status: 400, body: { error: 'fund_from_ad_set_id has to be an ad set in that campaign.' } }
  }
  const judged = judgeNewAdSet({
    dailyBudget: body.daily_budget,
    fundFromDailyCents: fund ? fund.daily_budget : null,
    campaignDailyCents: campaign.daily_budget,
    campaignLifetimeCents: campaign.lifetime_budget,
  })
  if (judged.refused) return { status: 400, body: { error: judged.refused } }
  const slots = judged.cbo ? 1 : 2
  if (used + slots > limits.max_per_day) {
    return { status: 400, body: { error: `This takes ${slots} changes and you have ${limits.max_per_day - used} left today. Propose it instead.`, changes_left_today: limits.max_per_day - used } }
  }
  const form = await formOnPage({ ask, client, formId: leadFormId })
  if (form.error) return { status: 400, body: { error: form.error } }

  // Places replace only geo_locations and excluded_geo_locations. Age, gender
  // and interests stay on the copied ad set. A location with no copy source
  // was already refused above. A place Meta cannot pin down refuses the create
  // before any budget moves.
  let located = null
  if (!location.off) {
    const resolved = await resolveLocation({ ask, client, spec: location })
    if (resolved.error) return { status: resolved.status || 400, body: { error: resolved.error, ...(resolved.candidates ? { candidates: resolved.candidates } : {}) } }
    located = locatedFrom(resolved.resolved)
  }

  const leadCopyPayload = {
    action: 'create_adset_copy',
    client_id: client.id,
    campaign_id: campaignId,
    copy_targeting_from_ad_set_id: sourceId,
    name,
    lead_form_id: form.form.id,
    ...(judged.cbo ? {} : { fund_from_ad_set_id: fundId, daily_budget_cents: judged.daily_budget_cents }),
    status: 'PAUSED',
    ...audience.fields,
    ...(located ? { replace_geo: true, geo_locations: located.geo_locations, excluded_geo_locations: located.excluded_geo_locations || {} } : {}),
  }
  if (isDryRun(body.dry_run)) {
    return { status: 200, body: { dry_run: true, payload: leadCopyPayload, note: 'Checked and nothing was made. Meta was only read.' } }
  }
  const sent = await ask('meta-manage', leadCopyPayload)
  const madeId = sent.ok ? String(sent.data?.adset_id || '') : ''
  const moved = sent.data?.funded_from
  const lowerStuck = !judged.cbo && ((sent.ok && madeId) || Boolean(sent.data?.budget_still_lowered))
  const movedBefore = dollars(moved?.before_cents ?? judged.source_before_cents)
  const movedAfter = dollars(moved?.after_cents ?? judged.source_after_cents)
  const write = async (row) => {
    const { error } = await supabase.from('bot_actions').insert(row)
    if (error) throw new Error(error.message)
  }
  // A clean failure puts the source back inside meta-manage, so that row is not written.
  if (lowerStuck) {
    await write({
      client_id: client.id,
      bot,
      kind: 'set_budget',
      level: 'adset',
      object_id: String(moved?.id || fundId),
      object_name: clip(moved?.name || fund?.name || fundId, 200),
      before: { daily_budget: movedBefore },
      after: { daily_budget: movedAfter },
      summary: `Lowered the ad set "${clip(moved?.name || fund?.name || fundId, 80)}" from $${Number(movedBefore).toFixed(2)} a day to $${Number(movedAfter).toFixed(2)} a day to fund a new one`,
      why: why.why,
      status: 'done',
    })
  }
  const budgetNote = judged.cbo ? ', on the campaign’s budget' : `, at $${(judged.daily_budget_cents / 100).toFixed(2)} a day taken from "${clip(fund?.name || fundId, 80)}"`
  const placeNote = located ? `, aimed at ${located.include.map((p) => (p.type === 'city' && p.radius_miles ? `${p.name} (${p.radius_miles} mi)` : p.name)).join(', ')}` : ''
  const summary = sent.ok
    ? `Created the paused lead ad set "${clip(sent.data?.name || name, 120)}" in "${clip(campaign.name || campaignId, 80)}", targeting copied from "${clip(source.name || sourceId, 80)}"${placeNote}${budgetNote}`
    : `Tried to create a lead ad set "${clip(name, 120)}" in "${clip(campaign.name || campaignId, 80)}"`
  const fundedBefore = lowerStuck ? { id: String(moved?.id || fundId), name: moved?.name || fund?.name || fundId, daily_budget: movedBefore } : null
  const fundedAfter = lowerStuck ? { id: String(moved?.id || fundId), name: moved?.name || fund?.name || fundId, daily_budget: movedAfter } : null
  await write({
    client_id: client.id,
    bot,
    kind: 'create_ad_set',
    level: 'adset',
    object_id: madeId || null,
    object_name: clip(sent.data?.name || name, 200),
    before: judged.cbo ? { status: null, daily_budget: null } : { status: null, daily_budget: null, funded_from: fundedBefore },
    after: { status: 'paused', daily_budget: dollars(judged.daily_budget_cents), campaign_id: campaignId, copy_of: sourceId, lead_form_id: form.form.id, ...(fundedAfter ? { funded_from: fundedAfter } : {}), ...(located ? { location: located } : {}), ...audience.fields },
    summary,
    why: why.why,
    status: sent.ok && madeId ? 'done' : 'failed',
    result: sent.ok && madeId ? null : clip(sent.error || 'Meta did not say which ad set it made.', 500),
  })
  if (!sent.ok || !madeId) return { status: 502, body: { error: `Meta said no: ${clip(sent.error || 'no ad set id came back', 300)}` } }
  try {
    await post(`:robot_face: *${bot}* created a paused lead ad set for *${String(client.name).replace(/[<>&]/g, '')}*: *${String(sent.data?.name || name).replace(/[<>&]/g, '')}*.`)
  } catch {
    // written down either way
  }
  return {
    status: 200,
    body: {
      ad_set: {
        id: madeId,
        name: String(sent.data?.name || name),
        status: 'paused',
        daily_budget: dollars(judged.daily_budget_cents),
        campaign_id: campaignId,
        copy_of: sourceId,
        lead_form_id: form.form.id,
        ...(fundedAfter ? { funded_from: fundedAfter } : {}),
        ...(located ? { location: located } : {}),
        ...audience.fields,
      },
      changes_left_today: limits.max_per_day - used - slots,
      ...(sent.data?.age_min_clamped ? { age_min_clamped: sent.data.age_min_clamped } : {}),
      note: withManageNote(judged.cbo
        ? 'Created paused, on the campaign’s budget. No budget was changed.'
        : 'Created paused. The source ad set was lowered by the same amount, and it kept at least $1. Turn the new one on with set_meta_status. Publish into it to attach the lead form.', sent),
    },
  }
}
