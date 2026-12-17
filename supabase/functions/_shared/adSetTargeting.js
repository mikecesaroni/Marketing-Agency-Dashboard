// Location types and Advantage audience on an ad set.
//
// Meta's documented list for geo_locations.location_types is home and recent
// (Basic Targeting, updated June 2026). Leaving the field off means both.
// travel_in was removed. frequently_in is not a value you send: Graph API
// v18 rejects every location type other than home and recent. A write here
// accepts a non-empty subset of home and recent, always in that order.
// ["home"] is allowed because a new place list with no location_types means
// people who live there. Meta can still refuse that subset; the refusal is
// returned as Meta said it.
//
// A later read can still show ["frequently_in", "home"] after we wrote
// ["home"]. We read targeting.geo_locations.location_types, which is the
// field Meta stores, not a second "effective" field. Advantage+ audience
// does not expand location (it is a non-negotiable constraint). The switch
// that does is targeting_automation.individual_setting.geo, "reach people
// interested in selected cities and regions". An ad set that had Advantage
// audience on in this account also has geo set to 1, and this file used to
// copy that switch forward. Meta then adds frequently_in beside home on the
// next read. Setting location_types, or turning advantage_audience off,
// now sets geo to 0 and strips frequently_in from the write. If a re-read
// still has frequently_in, the caller says so: Meta kept it.
//
// age_range is only valid while Advantage audience is on. With it off, Meta
// error 1487079 says targeting_automation must be enabled to use age_range.
// The field is removed. age_min and age_max are kept when they are already
// a real range. When they are missing, or when Advantage had widened them
// to a floor of 18–25 and a ceiling of 65, they are taken from age_range.
//
// While Advantage+ audience stays on, Meta refuses age_min above 25
// ("the minimum age audience control can't be set to higher than 25").
// A copy or an update that leaves it on lowers age_min to 25 and reports
// age_min_clamped. advantage_audience false turns it off and keeps the
// higher age as a hard control. true and 1 turn it on. false and 0 turn it off.
//
// A copy keeps the source location_types and advantage_audience unless the
// caller sets them. A new place list with neither set uses ["home"].
// frequently_in already on a copy is left in place when location_types is
// not sent and advantage_audience is not turned off, including on the way
// back from an undo.

import { PLACEMENT_SPEC_KEYS } from './adPlacement.js'
import { audienceOverlap, namedAudiences, normalizeAudienceList } from './customAudiences.js'

export const LIVE_IN_ONLY = ['home']

const WRITABLE = ['home', 'recent']
const POSITION = /^[a-z0-9_]{1,40}$/

function plainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

export function judgeLocationTypes(raw) {
  if (!Array.isArray(raw) || !raw.length) {
    return { error: 'location_types has to be a non-empty list of "home", "recent", or both. travel_in was removed. frequently_in is not sent: Meta may add it on a read when both home and recent are set.' }
  }
  const seen = new Set()
  for (const item of raw) {
    const name = typeof item === 'string' ? item.trim() : ''
    if (!WRITABLE.includes(name)) {
      const shown = name || (typeof item === 'string' ? item : 'that value')
      return { error: `location_types only takes "home" and "recent". "${shown}" is not one Meta accepts here. travel_in was removed. frequently_in is not sent: Meta may add it on a read when both home and recent are set.` }
    }
    seen.add(name)
  }
  return { location_types: WRITABLE.filter((name) => seen.has(name)) }
}

/** true and 1 turn Advantage+ audience on. false and 0 turn it off. */
export function advantageFlag(raw) {
  if (raw === 0 || raw === false) return 0
  if (raw === 1 || raw === true) return 1
  return null
}

export function judgeAdvantage(raw) {
  if (!plainObject(raw)) return { error: 'targeting_automation has to be { advantage_audience: 0 or 1 }.' }
  const keys = Object.keys(raw)
  if (keys.length !== 1 || keys[0] !== 'advantage_audience') {
    return { error: 'targeting_automation has to be { advantage_audience: 0 or 1 } and nothing else.' }
  }
  const advantage = advantageFlag(raw.advantage_audience)
  if (advantage == null) {
    return { error: 'advantage_audience has to be true, false, 0 or 1.' }
  }
  return { advantage_audience: advantage }
}

// Targeting fields a caller can put on the action itself. None of them are
// applied: age, gender and interests stay on the copied ad set, and a
// placement list belongs under placements. Refusing them is safer than
// writing a change the caller thinks happened.
const UNAPPLIED_TARGETING_KEYS = [
  'age_min',
  'age_max',
  'age_range',
  'genders',
  'flexible_spec',
  'targeting',
  'interests',
  'behaviors',
  'locales',
  'publisher_platforms',
  'facebook_positions',
  'instagram_positions',
  'messenger_positions',
  'audience_network_positions',
  'whatsapp_positions',
  'device_platforms',
  'targeting_relaxation_types',
  'exclusions',
  'individual_setting',
]

/**
 * custom_audiences and excluded_custom_audiences, when the caller sent them.
 * Omitted means leave them. [] clears that list. The same id in both is refused.
 */
function audienceChoice(body) {
  const include = normalizeAudienceList(body.custom_audiences, 'custom_audiences')
  if (include.error) return include
  const exclude = normalizeAudienceList(body.excluded_custom_audiences, 'excluded_custom_audiences')
  if (exclude.error) return exclude
  if (!include.omitted && !exclude.omitted) {
    const clash = audienceOverlap(include.list, exclude.list)
    if (clash) return { error: `Audience ${clash} is in both custom_audiences and excluded_custom_audiences. Send it in one list.` }
  }
  const out = {}
  if (!include.omitted) {
    out.custom_audiences_set = true
    out.custom_audiences = include.list
  }
  if (!exclude.omitted) {
    out.excluded_custom_audiences_set = true
    out.excluded_custom_audiences = exclude.list
  }
  return out
}

function putAudiences(targeting, change) {
  if (change.custom_audiences_set) {
    if (change.custom_audiences.length) targeting.custom_audiences = change.custom_audiences.map((item) => ({ id: item.id }))
    else delete targeting.custom_audiences
  }
  if (change.excluded_custom_audiences_set) {
    if (change.excluded_custom_audiences.length) targeting.excluded_custom_audiences = change.excluded_custom_audiences.map((item) => ({ id: item.id }))
    else delete targeting.excluded_custom_audiences
  }
}

function unappliedTargeting(body) {
  if (!plainObject(body)) return null
  for (const key of UNAPPLIED_TARGETING_KEYS) {
    if (body[key] !== undefined && body[key] !== null) {
      return { error: `${key} is not changed by this call, so it was refused rather than ignored. Age, gender, interests and custom audiences stay as they are. Placements go under placements. Advantage audience is advantage_audience (true, false, 0 or 1) or targeting_automation.` }
    }
  }
  return null
}

/**
 * advantage_audience may sit on the action itself or inside
 * targeting_automation. true and 1 are on. false and 0 are off.
 * Different values refuse.
 */
function advantageChoice(body) {
  const topSet = body.advantage_audience !== undefined && body.advantage_audience !== null
  const nestedSet = body.targeting_automation !== undefined && body.targeting_automation !== null
  if (!topSet && !nestedSet) return {}
  let nested = null
  if (nestedSet) {
    const judged = judgeAdvantage(body.targeting_automation)
    if (judged.error) return judged
    nested = judged.advantage_audience
  }
  let top = null
  if (topSet) {
    top = advantageFlag(body.advantage_audience)
    if (top == null) {
      return { error: 'advantage_audience has to be true, false, 0 or 1. It can sit on its own or inside targeting_automation.' }
    }
  }
  if (topSet && nestedSet && top !== nested) {
    return { error: 'advantage_audience and targeting_automation.advantage_audience disagree. Send one of them, or the same 0 or 1 in both.' }
  }
  return { advantage_audience: topSet ? top : nested }
}

export const AGE_RANGE_NOTE = 'age_range was removed because Advantage audience is off. Meta refuses that field unless targeting_automation is on (error 1487079). age_min and age_max were kept, or taken from age_range when they were missing or Advantage had widened them to 18–65.'

export const ADVANTAGE_AGE_FLOOR = 25

/**
 * Meta rejects age_min above 25 while Advantage+ audience is on.
 * When the resulting switch is on and age_min is higher, lower it to 25.
 * advantage_audience false leaves the switch off, so this does nothing
 * and the higher age stays a hard control. Mutates targeting.
 * Returns { from, to: 25 }, or null when nothing changed.
 */
export function clampAdvantageAgeMin(targeting) {
  if (!plainObject(targeting)) return null
  const auto = plainObject(targeting.targeting_automation) ? targeting.targeting_automation : {}
  if (auto.advantage_audience !== 1) return null
  const min = ageNumber(targeting.age_min)
  if (min == null || !(min > ADVANTAGE_AGE_FLOOR)) return null
  targeting.age_min = ADVANTAGE_AGE_FLOOR
  return { from: min, to: ADVANTAGE_AGE_FLOOR }
}

export function advantageAgeClampNote(clamped) {
  if (!clamped) return ''
  return `Advantage+ audience is on, so age_min was lowered from ${clamped.from} to ${clamped.to}. Meta refuses a minimum age above 25 while Advantage+ audience is on. Pass advantage_audience false to keep a higher minimum as a hard control.`
}

export const FREQUENTLY_IN_NOTE = 'Meta still reports location_types with frequently_in beside home. frequently_in is not a value the Marketing API accepts on a write (only home and recent). Advantage geo expansion (targeting_automation.individual_setting.geo) was turned off and frequently_in was not sent. Meta kept it, so it cannot be removed through the API.'

function ageNumber(value) {
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

/**
 * Drop age_range when Advantage audience is off. Keep age_min and age_max
 * when they are already set to something other than Advantage's widened
 * defaults. Otherwise take them from age_range. Mutates targeting.
 */
export function settleAgeRange(targeting) {
  if (!plainObject(targeting)) return { dropped: false }
  const auto = plainObject(targeting.targeting_automation) ? targeting.targeting_automation : {}
  if (auto.advantage_audience !== 0 || !('age_range' in targeting)) return { dropped: false }
  const range = Array.isArray(targeting.age_range) ? targeting.age_range : []
  const low = ageNumber(range[0])
  const high = ageNumber(range[1])
  const valid = low != null && high != null && low >= 13 && high >= low && high <= 65
  const min = ageNumber(targeting.age_min)
  const max = ageNumber(targeting.age_max)
  const hasMin = min != null
  const hasMax = max != null
  // Advantage+ resets the hard ages to a floor of 18–25 and a ceiling of 65
  // and keeps the asked-for range in age_range. Those widened ages are
  // replaced. A floor already above 25 is kept.
  const widened = hasMin && hasMax && min <= 25 && max >= 65 && valid && (low !== min || high !== max)
  if (valid && (!hasMin || widened)) targeting.age_min = low
  if (valid && (!hasMax || widened)) targeting.age_max = high
  delete targeting.age_range
  return { dropped: true, age_min: targeting.age_min ?? null, age_max: targeting.age_max ?? null }
}

/** What to tell the caller when age_range was removed on this write. */
export function ageRangeNote(before, after) {
  const had = plainObject(before) && 'age_range' in before
  const still = plainObject(after) && 'age_range' in after
  const off = plainObject(after?.targeting_automation) && after.targeting_automation.advantage_audience === 0
  return had && !still && off ? AGE_RANGE_NOTE : ''
}

/**
 * Opt out of Advantage geo expansion and drop frequently_in, which is not
 * a writable location type. Mutates targeting.
 */
export function lockLocationExpansion(targeting) {
  if (!plainObject(targeting)) return
  const auto = plainObject(targeting.targeting_automation) ? { ...targeting.targeting_automation } : {}
  const individual = plainObject(auto.individual_setting) ? { ...auto.individual_setting } : {}
  individual.geo = 0
  auto.individual_setting = individual
  targeting.targeting_automation = auto
  if (plainObject(targeting.geo_locations) && Array.isArray(targeting.geo_locations.location_types)) {
    const kept = targeting.geo_locations.location_types.filter((name) => name !== 'frequently_in')
    if (kept.length) targeting.geo_locations.location_types = kept
    else delete targeting.geo_locations.location_types
  }
}

export function judgePlacements(raw) {
  if (!plainObject(raw)) {
    return { error: 'placements has to be an object of placement lists, the same fields a placement creative uses.' }
  }
  const keys = Object.keys(raw)
  if (!keys.length) return { error: 'placements needs at least one field.' }
  const placements = {}
  for (const key of keys) {
    if (!PLACEMENT_SPEC_KEYS.includes(key)) {
      return { error: `placements.${key} is not a placement field. The fields are ${PLACEMENT_SPEC_KEYS.join(', ')}.` }
    }
    const names = raw[key]
    if (!Array.isArray(names) || !names.length || names.length > 20) {
      return { error: `placements.${key} has to be a list of 1 to 20 placement names.` }
    }
    const seen = new Set()
    const clean = []
    for (const item of names) {
      if (typeof item !== 'string' || !POSITION.test(item)) {
        return { error: `placements.${key} names have to be lowercase words like feed or stream.` }
      }
      if (seen.has(item)) return { error: `placements.${key} lists "${item}" twice.` }
      seen.add(item)
      clean.push(item)
    }
    placements[key] = clean
  }
  return { placements }
}

/**
 * What a create should set. locationOn means a new place list was given.
 * Omitted location_types then becomes people who live there. Omitted with
 * no new places means leave the copy's values alone.
 */
export function audienceForCreate(body, { locationOn = false } = {}) {
  const ignored = unappliedTargeting(body)
  if (ignored) return ignored
  if (body.placements != null) return { error: 'placements is set with update_ad_set_targeting, not on a new ad set.' }
  const advantage = advantageChoice(body)
  if (advantage.error) return advantage
  const audiences = audienceChoice(body)
  if (audiences.error) return audiences
  const out = {}
  if (audiences.custom_audiences_set) {
    out.custom_audiences_set = true
    out.custom_audiences = audiences.custom_audiences
  }
  if (audiences.excluded_custom_audiences_set) {
    out.excluded_custom_audiences_set = true
    out.excluded_custom_audiences = audiences.excluded_custom_audiences
  }
  if (body.location_types != null) {
    const judged = judgeLocationTypes(body.location_types)
    if (judged.error) return judged
    out.location_types = judged.location_types
  } else if (locationOn) {
    out.location_types = LIVE_IN_ONLY.slice()
  }
  if (advantage.advantage_audience === 0 || advantage.advantage_audience === 1) {
    out.advantage_audience = advantage.advantage_audience
  }
  return out
}

/** Writes the create's audience onto a copied targeting object. Mutates it. */
export function applyCreateAudience(targeting, body, { replacingGeo = false } = {}) {
  const judged = audienceForCreate(body, { locationOn: replacingGeo })
  if (judged.error) return judged
  if (judged.location_types) {
    if (!plainObject(targeting.geo_locations)) targeting.geo_locations = {}
    targeting.geo_locations.location_types = judged.location_types
  }
  if (judged.advantage_audience === 0 || judged.advantage_audience === 1) {
    const prev = plainObject(targeting.targeting_automation) ? targeting.targeting_automation : {}
    targeting.targeting_automation = { ...prev, advantage_audience: judged.advantage_audience }
  }
  settleAgeRange(targeting)
  if (judged.location_types || judged.advantage_audience === 0) lockLocationExpansion(targeting)
  putAudiences(targeting, judged)
  const clash = audienceOverlap(targeting.custom_audiences, targeting.excluded_custom_audiences)
  if (clash && (judged.custom_audiences_set || judged.excluded_custom_audiences_set)) {
    return { error: `Audience ${clash} is in both custom_audiences and excluded_custom_audiences. Send it in one list.` }
  }
  const age_min_clamped = clampAdvantageAgeMin(targeting)
  return age_min_clamped ? { age_min_clamped } : {}
}

/**
 * At least one of location, location_types, targeting_automation, or
 * placements. A location with no location_types means people who live there.
 * The places themselves are resolved by the caller; replace_geo carries the
 * Meta keys.
 */
export function judgeUpdate(body) {
  const ignored = unappliedTargeting(body)
  if (ignored) return ignored
  const advantage = advantageChoice(body)
  if (advantage.error) return advantage
  const sentTypes = body.location_types != null
  const sentAuto = advantage.advantage_audience === 0 || advantage.advantage_audience === 1
  const sentPlaces = body.placements != null
  const audiences = audienceChoice(body)
  if (audiences.error) return audiences
  const sentLocation = body.location != null
  const sentGeo = body.replace_geo === true || body.geo_locations != null
  const sentAudiences = Boolean(audiences.custom_audiences_set || audiences.excluded_custom_audiences_set)
  if (!sentTypes && !sentAuto && !sentPlaces && !sentLocation && !sentGeo && !sentAudiences) {
    return { error: 'Say what to change: location, location_types, advantage_audience, targeting_automation, placements, custom_audiences, or excluded_custom_audiences.' }
  }
  const out = {}
  if (sentTypes) {
    const judged = judgeLocationTypes(body.location_types)
    if (judged.error) return judged
    out.location_types = judged.location_types
  } else if (sentLocation || sentGeo) {
    out.location_types = LIVE_IN_ONLY.slice()
  }
  if (sentGeo) out.replacingGeo = true
  if (sentAuto) out.advantage_audience = advantage.advantage_audience
  if (sentPlaces) {
    const judged = judgePlacements(body.placements)
    if (judged.error) return judged
    out.placements = judged.placements
  }
  if (audiences.custom_audiences_set) {
    out.custom_audiences_set = true
    out.custom_audiences = audiences.custom_audiences
  }
  if (audiences.excluded_custom_audiences_set) {
    out.excluded_custom_audiences_set = true
    out.excluded_custom_audiences = audiences.excluded_custom_audiences
  }
  return out
}

/**
 * A copy of the current targeting with only the asked fields replaced.
 * Returns { targeting, age_min_clamped }. age_min_clamped is { from, to: 25 }
 * when Advantage+ audience stayed on and age_min was above 25, otherwise null.
 * The targeting object itself does not carry that note, so it can be posted as-is.
 */
export function applyUpdate(targeting, change) {
  const next = JSON.parse(JSON.stringify(plainObject(targeting) ? targeting : {}))
  if (change.replacingGeo && plainObject(change.geo_locations)) {
    const geo = JSON.parse(JSON.stringify(change.geo_locations))
    // Meta rejects a country list overlapping cities, regions or zips.
    if ((Array.isArray(geo.cities) && geo.cities.length) || (Array.isArray(geo.regions) && geo.regions.length) || (Array.isArray(geo.zips) && geo.zips.length)) {
      delete geo.countries
    }
    if (change.location_types) geo.location_types = change.location_types.slice()
    next.geo_locations = geo
    if (plainObject(change.excluded_geo_locations) && Object.keys(change.excluded_geo_locations).length) {
      next.excluded_geo_locations = JSON.parse(JSON.stringify(change.excluded_geo_locations))
    } else {
      delete next.excluded_geo_locations
    }
  } else if (change.location_types) {
    if (!plainObject(next.geo_locations)) next.geo_locations = {}
    next.geo_locations.location_types = change.location_types.slice()
  }
  if (change.advantage_audience === 0 || change.advantage_audience === 1) {
    const prev = plainObject(next.targeting_automation) ? next.targeting_automation : {}
    next.targeting_automation = { ...prev, advantage_audience: change.advantage_audience }
  }
  if (change.placements) {
    for (const [key, names] of Object.entries(change.placements)) next[key] = names.slice()
  }
  settleAgeRange(next)
  if (change.location_types || change.advantage_audience === 0) lockLocationExpansion(next)
  putAudiences(next, change)
  return { targeting: next, age_min_clamped: clampAdvantageAgeMin(next) }
}

const POSITION_FIELDS = [
  'publisher_platforms',
  'facebook_positions',
  'instagram_positions',
  'messenger_positions',
  'audience_network_positions',
  'whatsapp_positions',
]

/** The extra read fields, with empty lists when Meta left them off. */
export function readTargetingFields(targeting) {
  const t = plainObject(targeting) ? targeting : {}
  const auto = plainObject(t.targeting_automation) ? t.targeting_automation : {}
  const advantage = auto.advantage_audience
  const out = {
    targeting_automation: { advantage_audience: advantage === 0 || advantage === 1 ? advantage : null },
    flexible_spec: Array.isArray(t.flexible_spec) ? t.flexible_spec : [],
    custom_audiences: namedAudiences(t.custom_audiences),
    excluded_custom_audiences: namedAudiences(t.excluded_custom_audiences),
  }
  for (const key of POSITION_FIELDS) out[key] = Array.isArray(t[key]) ? t[key] : []
  return out
}
