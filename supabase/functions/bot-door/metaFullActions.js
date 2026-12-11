// The Bot door: Meta end to end, on a client an admin has given full reins.
//
// Two gates, both required. clients.bot_full_meta is the client. The key
// switch run_meta_ads is the key. Full access does not turn the switch on
// (handsPowers, NOT_IN_FULL_ACCESS). The Bot door cannot set the client flag.
//
// create_ad_set makes one paused lead ad set. Targeting is copied from an
// ad set already in that campaign. An optional location replaces only the
// places (cities and ZIPs). Age, gender and interests still come from that
// ad set, so a location without copy_targeting_from_ad_set_id is refused.
// Cities and ZIPs are resolved to Meta’s own keys by meta-manage. When the
// ad set holds the budget, the new line is taken from fund_from_ad_set_id:
// that ad set is lowered by the same amount first and keeps at least $1.
// If the new ad set is not created, that budget is put back. When the
// campaign holds the budget, no ad set budget is set and the campaign
// budget is not touched. Nothing here raises a budget.
//
// ad_set_targeting only reads one ad set’s places and age. Any open key.
// It does not write bot_actions and it does not count toward the day.
//
// ad_lead_forms only reads which lead form and destination each ad uses.
// Any open key, including a paused client. It does not write bot_actions
// and it does not count toward the day.
//
// ad_placement_assets only reads one ad's images and which placement each
// one serves. Any open key, including a paused client. It does not write
// bot_actions and it does not count toward the day.
//
// set_meta_status pauses or turns on an ad or an ad set in this client's
// account. Campaigns and budgets are refused. Pausing an old ad is how
// related media is turned off. Nothing is deleted.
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
import { handsLimits, handsPowers, spendsAChange } from './handsActions.js'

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
      note: 'Read only. Nothing was changed, and this does not count toward the day’s limit.',
    },
  }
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

/**
 * create_ad_set and set_meta_status. Refused unless both gates are on.
 */
export async function metaFullActions({ supabase, supabaseUrl = '', action, body, bot, key, client, ask, post, now = new Date() }) {
  // A read of this client's own account. Same door as account: any open key,
  // including a paused client. Full reins and the daily limit are not involved.
  if (action === 'ad_set_targeting') return readAdSetTargeting({ client, body, ask })
  if (action === 'ad_lead_forms') return readAdLeadForms({ client, body, ask })
  if (action === 'ad_placement_assets') return readAdPlacementAssets({ supabase, client, body, ask })
  const blocked = metaReinsBlock(key, client)
  if (blocked) return blocked
  const why = whyOf(body.why)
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

  // create_ad_set
  if (body.daily_budget_cents != null || body.lifetime_budget != null || body.lifetime_budget_cents != null) {
    return { status: 400, body: { error: 'daily_budget is dollars a day. A lifetime budget is not set here, and the campaign’s budget is not changed.' } }
  }
  if (body.status != null && String(body.status).trim() && String(body.status).trim().toUpperCase() !== 'PAUSED') {
    return { status: 400, body: { error: 'A new ad set is created paused. Turn it on with set_meta_status.' } }
  }
  // Shape and radius only. A miss here never calls Meta. The places themselves
  // are resolved later, after the budget and the form check out.
  const location = judgeLocation(body.location)
  if (location.error) return { status: 400, body: { error: location.error } }
  const campaignId = String(body.campaign_id || '').trim()
  const sourceId = String(body.copy_targeting_from_ad_set_id || '').trim()
  const name = clip(body.name, 150)
  if (!campaignId) return { status: 400, body: { error: 'campaign_id is needed: a campaign from the account action.' } }
  if (!sourceId) return { status: 400, body: { error: 'copy_targeting_from_ad_set_id is needed: an ad set in that campaign whose targeting to copy.' } }
  if (!name) return { status: 400, body: { error: 'name is needed.' } }
  const read = await ask('meta-manage', { action: 'overview', client_id: client.id })
  if (!read.ok) return { status: 502, body: { error: `The CRM could not read this account from Meta: ${clip(read.error, 300)}` } }
  const overview = read.data || {}
  const campaign = (overview.campaigns || []).find((c) => String(c.id) === campaignId)
  if (!campaign) return { status: 400, body: { error: 'campaign_id is not a campaign in this client’s ad account.' } }
  const source = (overview.adsets || []).find((s) => String(s.id) === sourceId)
  if (!source) return { status: 400, body: { error: 'copy_targeting_from_ad_set_id is not an ad set in this client’s ad account.' } }
  if (String(source.campaign_id || '') !== campaignId) return { status: 400, body: { error: 'copy_targeting_from_ad_set_id has to be an ad set in that campaign.' } }
  const cbo = Number(campaign.daily_budget) > 0 || Number(campaign.lifetime_budget) > 0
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
  const form = await formOnPage({ ask, client, formId: body.lead_form_id })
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

  const sent = await ask('meta-manage', {
    action: 'create_adset_copy',
    client_id: client.id,
    campaign_id: campaignId,
    copy_targeting_from_ad_set_id: sourceId,
    name,
    lead_form_id: form.form.id,
    ...(judged.cbo ? {} : { fund_from_ad_set_id: fundId, daily_budget_cents: judged.daily_budget_cents }),
    status: 'PAUSED',
    ...(located ? { replace_geo: true, geo_locations: located.geo_locations, excluded_geo_locations: located.excluded_geo_locations || {} } : {}),
  })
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
    after: { status: 'paused', daily_budget: dollars(judged.daily_budget_cents), campaign_id: campaignId, copy_of: sourceId, lead_form_id: form.form.id, ...(fundedAfter ? { funded_from: fundedAfter } : {}), ...(located ? { location: located } : {}) },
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
      },
      changes_left_today: limits.max_per_day - used - slots,
      note: judged.cbo
        ? 'Created paused, on the campaign’s budget. No budget was changed.'
        : 'Created paused. The source ad set was lowered by the same amount, and it kept at least $1. Turn the new one on with set_meta_status. Publish into it to attach the lead form.',
    },
  }
}
