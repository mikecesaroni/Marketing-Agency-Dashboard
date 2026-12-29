// The Bot door: create_ad_set from scratch, when there is no ad set to copy.
//
// Used when the caller passes from_scratch: true, or when no copy source is
// named. Copy-from-ad-set stays in metaFullActions.js and is unchanged.
// Targeting is never copied from another client's account.
//
// Same gates as create_ad_set: full Meta reins, run_meta_ads, a paused
// client is refused, why is required, the day's limit, and the budget caps.
// The new ad set is always PAUSED. dry_run returns the payload, writes
// nothing, and asks Meta only for reads.
//
// City geo uses Meta targeting search. A US state still names a US city.
// A Canadian province name or code, or country CA, names a Canadian city.
// The client's country is used when it is known, otherwise US.

import { pixelOnList } from '../_shared/accountPixels.js'
import { audienceForCreate, clampAdvantageAgeMin, judgeLocationTypes, LIVE_IN_ONLY } from '../_shared/adSetTargeting.js'
import { restrictedSpecial, specialGeoProblem } from '../_shared/specialAdCategory.js'
import { isDryRun } from '../_shared/dryRun.js'
import { checkPublishLink } from '../../../src/lib/landingPages.js'

const clip = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n)
const dollars = (cents) => (cents == null ? null : Math.round(Number(cents)) / 100)

const STATE_BY_CODE = {
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware', DC: 'District of Columbia', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming',
}
const STATE_BY_NAME = Object.fromEntries(Object.entries(STATE_BY_CODE).map(([code, name]) => [name.toLowerCase(), code]))
const PROVINCE_BY_CODE = {
  AB: 'Alberta', BC: 'British Columbia', MB: 'Manitoba', NB: 'New Brunswick', NL: 'Newfoundland and Labrador', NS: 'Nova Scotia', NT: 'Northwest Territories', NU: 'Nunavut', ON: 'Ontario', PE: 'Prince Edward Island', QC: 'Quebec', SK: 'Saskatchewan', YT: 'Yukon',
}
const PROVINCE_BY_NAME = Object.fromEntries(Object.entries(PROVINCE_BY_CODE).map(([code, name]) => [name.toLowerCase(), code]))
PROVINCE_BY_NAME['newfoundland'] = 'NL'
PROVINCE_BY_NAME['yukon territory'] = 'YT'
const COUNTRY_BY_NAME = { us: 'US', usa: 'US', 'united states': 'US', 'united states of america': 'US', ca: 'CA', can: 'CA', canada: 'CA' }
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

function caProvince(raw) {
  const text = String(raw ?? '').replace(/\./g, '').replace(/\s+/g, ' ').trim()
  if (/^[A-Za-z]{2}$/.test(text)) {
    const code = text.toUpperCase()
    return PROVINCE_BY_CODE[code] ? { code, name: PROVINCE_BY_CODE[code] } : null
  }
  const code = PROVINCE_BY_NAME[text.toLowerCase()]
  return code ? { code, name: PROVINCE_BY_CODE[code] } : null
}

function countryCode(raw, { anyTwoLetter = false } = {}) {
  const text = String(raw ?? '').replace(/\./g, '').replace(/\s+/g, ' ').trim()
  if (!text) return ''
  const named = COUNTRY_BY_NAME[text.toLowerCase()]
  if (named) return named
  if (anyTwoLetter && /^[A-Za-z]{2}$/.test(text)) return text.toUpperCase()
  return ''
}

function regionOf(raw, countryHint) {
  const us = usState(raw)
  const ca = caProvince(raw)
  if (countryHint === 'CA' && ca) return { ...ca, country: 'CA' }
  if (countryHint === 'US' && us) return { ...us, country: 'US' }
  if (us && !ca) return { ...us, country: 'US' }
  if (ca && !us) return { ...ca, country: 'CA' }
  if (us && ca) return countryHint === 'CA' ? { ...ca, country: 'CA' } : { ...us, country: 'US' }
  return null
}

function parseCity(raw, fallbackCountry = 'US') {
  const text = String(raw ?? '').replace(/\s+/g, ' ').trim()
  if (!text) return { error: 'A city is needed, like “Meridian, MS”.' }
  const parts = text.split(',').map((part) => part.trim()).filter(Boolean)
  if (!parts.length) return { error: 'A city is needed, like “Meridian, MS”.' }
  const name = parts[0]
  if (!name) return { error: `“${clip(text, 80)}” needs a city name before the comma.` }
  let country = countryCode(fallbackCountry) || 'US'
  let region = null
  if (parts.length === 1) {
    return { name, state: null, country, label: name }
  }
  const last = parts[parts.length - 1]
  const lastCountry = countryCode(last) || (parts.length >= 3 ? countryCode(last, { anyTwoLetter: true }) : '')
  if (lastCountry && (parts.length >= 3 || /^(canada|united states|usa|us)$/i.test(last) || last.toLowerCase() === 'ca' && parts.length >= 3)) {
    country = lastCountry
    const regionRaw = parts.length >= 3 ? parts[1] : ''
    if (regionRaw) {
      region = regionOf(regionRaw, country)
      if (!region) return { error: `“${clip(regionRaw, 40)}” is not a US state or a Canadian province.` }
    }
    return { name, state: region, country, label: region ? `${name}, ${region.code}` : `${name}, ${country}` }
  }
  if (parts.length === 2 && /^(canada|united states|usa)$/i.test(last)) {
    return { name, state: null, country: countryCode(last), label: `${name}, ${countryCode(last)}` }
  }
  const regionRaw = parts.slice(1).join(', ')
  region = regionOf(regionRaw, countryCode(fallbackCountry) || '')
  if (!region) {
    const asCountry = countryCode(regionRaw)
    if (asCountry) return { name, state: null, country: asCountry, label: `${name}, ${asCountry}` }
    return { error: `“${clip(regionRaw, 40)}” is not a US state or a Canadian province. Name the city like “Meridian, MS” or “Burnaby, BC”.` }
  }
  country = region.country
  return { name, state: region, country, label: `${name}, ${region.code}` }
}

function radiusMiles(value, label, { min = 10 } = {}) {
  const n = Number(value)
  if (!Number.isFinite(n) || Math.abs(n - Math.round(n)) > 1e-6) return { error: `radius_miles for ${label} has to be a whole number of miles.` }
  const miles = Math.round(n)
  if (miles < min || miles > 50) return { error: `A radius has to be ${min} to 50 miles. ${miles} is outside that. Nothing was created.` }
  return { radius_miles: miles }
}

function candidateOf(row) {
  return {
    key: String(row.key || ''),
    name: String(row.name || ''),
    type: String(row.type || ''),
    region: String(row.region || ''),
    country_code: String(row.country_code || ''),
  }
}

function regionMatches(row, state) {
  if (!state) return true
  const region = normPlace(row.region)
  return region === normPlace(state.name) || region === String(state.code || '').toLowerCase()
}

function pickCity(place, locations) {
  const country = place.country || 'US'
  const rows = (locations || []).filter((r) => String(r.type || 'city') === 'city' && (!r.country_code || r.country_code === country))
  const exact = rows.filter((r) => normPlace(r.name) === normPlace(place.name))
  const pool = place.state ? exact.filter((r) => regionMatches(r, place.state)) : exact
  const shown = (pool.length ? pool : exact.length ? exact : rows).slice(0, 8).map(candidateOf)
  if (pool.length === 1) return { hit: pool[0] }
  if (!pool.length) {
    const where = place.state ? place.state.name : country === 'US' ? 'the US' : country
    return { error: place.state ? `No city “${place.name}” in ${place.state.name}.` : `No city “${place.name}” was found in ${where}.`, candidates: shown }
  }
  const hint = country === 'CA' ? 'Name the province, like “Burnaby, BC”, or pass key.' : 'Name the state, like “Meridian, MS”, or pass key.'
  return {
    error: place.state ? `“${place.label}” matches more than one city. Pass key to pick one.` : `“${place.name}” matches more than one city. ${hint}`,
    candidates: shown,
  }
}

const US_ZIP = /^\d{5}$/
const CA_FSA = /^[ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTV-Z]$/i
const CA_FULL = /^[ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTV-Z][ ]?\d[ABCEGHJ-NPRSTV-Z]\d$/i

function postalKind(raw) {
  const text = String(raw ?? '').replace(/\s+/g, '').trim().toUpperCase()
  if (US_ZIP.test(text)) return { kind: 'us', zip: text, key: `US:${text}` }
  if (CA_FSA.test(text)) return { kind: 'ca_fsa', zip: text, key: `CA:${text}` }
  if (CA_FULL.test(text)) {
    const compact = text.replace(/\s+/g, '')
    return { kind: 'ca_full', zip: `${compact.slice(0, 3)} ${compact.slice(3)}`, fsa: compact.slice(0, 3), key: `CA:${compact.slice(0, 3)}` }
  }
  return { error: `“${clip(raw, 20)}” is not a 5-digit US ZIP, a Canadian FSA like V5H, or a Canadian postal code like V5H 1A1.` }
}

function pickZip(postal, locations) {
  const want = postalKind(postal.zip || postal)
  if (want.error) return want
  const country = want.kind === 'us' ? 'US' : 'CA'
  const rows = (locations || []).filter((r) => String(r.type || 'zip') === 'zip' && (!r.country_code || r.country_code === country))
  const names = new Set([want.zip, want.zip.replace(/\s+/g, ''), want.fsa, want.key, want.kind === 'us' ? want.zip : ''].filter(Boolean))
  const exact = rows.filter((r) => {
    const key = String(r.key || '')
    const name = String(r.name || '').replace(/\s+/g, '').toUpperCase()
    return names.has(String(r.name || '')) || names.has(key) || names.has(name) || key === want.key || (want.fsa && (key === `CA:${want.fsa}` || name === want.fsa))
  })
  const shown = (exact.length ? exact : rows).slice(0, 8).map(candidateOf)
  if (exact.length === 1) return { hit: exact[0] }
  if (!exact.length) {
    if (want.kind === 'ca_full') return { miss: true, fsa: want.fsa, error: `No postal code ${want.zip} was found in Canada.` }
    return { error: want.kind === 'us' ? `No ZIP ${want.zip} was found in the US.` : `No FSA ${want.zip} was found in Canada.`, candidates: shown }
  }
  return { error: `${want.kind === 'us' ? 'ZIP' : 'Postal code'} ${want.zip} matches more than one place. Pass key to pick one.`, candidates: shown }
}

function postalsFrom(raw) {
  const list = Array.isArray(raw) ? raw : String(raw ?? '').split(/[,;\n]/)
  const out = []
  const seen = new Set()
  for (const item of list) {
    const text = String(item ?? '').trim()
    if (!text) continue
    const parsed = postalKind(text)
    if (parsed.error) return parsed
    const id = parsed.kind === 'us' ? parsed.zip : (parsed.fsa || parsed.zip)
    if (seen.has(id)) continue
    seen.add(id)
    out.push(parsed)
  }
  return { postals: out }
}

function zipsFrom(raw) {
  const text = Array.isArray(raw) ? raw.join(' ') : String(raw ?? '')
  return [...new Set((text.match(/\b\d{5}\b/g) || []))]
}

function citiesFrom(raw) {
  return String(raw ?? '')
    .split(/[,;\n]/)
    .map((part) => part.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
}

/** Intake geo when the caller left geo off. Zips first, then cities, then the service area. */
export function intakeGeo(intake, sheet) {
  const answers = sheet?.answers && typeof sheet.answers === 'object' ? sheet.answers : {}
  const zipAnswer = answers['46']?.value ?? answers.service_zips ?? sheet?.service_zips
  const zips = zipsFrom(zipAnswer)
  if (zips.length) return { type: 'zips', zips }
  const cities = citiesFrom(intake?.target_cities)
  if (cities.length) {
    const radius = Number(intake?.service_radius_miles)
    return {
      type: 'cities',
      cities: cities.map((city) => ({ city, ...(Number.isFinite(radius) && radius > 0 ? { radius_miles: Math.round(radius) } : {}) })),
    }
  }
  const city = clip(intake?.home_base_city || intake?.service_area, 80)
  const radius = Number(intake?.service_radius_miles)
  if (city && Number.isFinite(radius) && radius > 0) return { type: 'radius', city, radius_miles: Math.round(radius) }
  if (city) return { type: 'radius', city, radius_miles: 25 }
  return null
}

function asList(geo) {
  if (geo == null) return []
  return Array.isArray(geo) ? geo : [geo]
}

async function clientCountryOf({ supabase, client, intake, setup }) {
  const fromSetup = countryCode(setup?.business_country)
  if (fromSetup) return fromSetup
  if (caProvince(setup?.business_state) && !usState(setup?.business_state)) return 'CA'
  if (usState(setup?.business_state)) return 'US'
  const fromIntake = countryCode(intake?.country || intake?.business_country)
  if (fromIntake) return fromIntake
  if (caProvince(intake?.home_base_state || intake?.business_state) && !usState(intake?.home_base_state || intake?.business_state)) return 'CA'
  const market = String(client?.market || '')
  if (/\bcanada\b/i.test(market) || caProvince(market.split(',').pop())) return 'CA'
  return 'US'
}

async function searchPlace({ ask, client, location_type, q, country }) {
  return ask('meta-manage', { action: 'search_geolocation', client_id: client.id, location_type, q, country_code: country || 'US' })
}

async function resolveCityRow({ ask, client, row, fallbackCountry, minRadius, special, exclusion }) {
  const named = typeof row === 'string' ? { city: row } : row || {}
  if (named.key && /^\d{1,20}$/.test(String(named.key))) {
    const city = { key: String(named.key) }
    const echo = { key: String(named.key), name: String(named.name || named.city || named.key), country_code: countryCode(named.country) || fallbackCountry }
    if (named.radius_miles != null && named.radius_miles !== '') {
      const radius = radiusMiles(named.radius_miles, named.city || named.name || named.key, { min: minRadius })
      if (radius.error) return radius
      city.radius = radius.radius_miles
      city.distance_unit = 'mile'
      echo.radius_miles = radius.radius_miles
    } else if (special && !exclusion) {
      return { error: 'A city in a housing, employment, or financial special ad category needs a radius of 15 to 50 miles. Nothing was created.' }
    }
    return { city, echo }
  }
  let parsed
  if (named.name) {
    const country = countryCode(named.country, { anyTwoLetter: true }) || fallbackCountry || 'US'
    const region = named.region != null && String(named.region).trim() !== '' ? regionOf(named.region, country) : null
    if (named.region != null && String(named.region).trim() !== '' && !region) {
      return { error: `“${clip(named.region, 40)}” is not a US state or a Canadian province.` }
    }
    parsed = { name: String(named.name).trim(), state: region, country, label: region ? `${named.name}, ${region.code}` : String(named.name).trim() }
  } else {
    parsed = parseCity(named.city, countryCode(named.country) || fallbackCountry)
    if (parsed.error) return parsed
    if (named.country) parsed.country = countryCode(named.country, { anyTwoLetter: true }) || parsed.country
    if (named.region && !parsed.state) {
      const region = regionOf(named.region, parsed.country)
      if (!region) return { error: `“${clip(named.region, 40)}” is not a US state or a Canadian province.` }
      parsed.state = region
      parsed.country = region.country
      parsed.label = `${parsed.name}, ${region.code}`
    }
  }
  const found = await searchPlace({ ask, client, location_type: 'city', q: parsed.name, country: parsed.country || fallbackCountry })
  if (!found.ok) return { status: 502, error: `The CRM could not look up ${parsed.label}: ${clip(found.error, 300)}` }
  const pick = pickCity(parsed, found.data?.locations)
  if (pick.error) return pick
  const city = { key: String(pick.hit.key) }
  const echo = { key: String(pick.hit.key), name: String(pick.hit.name || parsed.name), region: String(pick.hit.region || parsed.state?.name || ''), country_code: String(pick.hit.country_code || parsed.country || '') }
  if (named.radius_miles != null && named.radius_miles !== '') {
    const radius = radiusMiles(named.radius_miles, parsed.label, { min: minRadius })
    if (radius.error) return radius
    city.radius = radius.radius_miles
    city.distance_unit = 'mile'
    echo.radius_miles = radius.radius_miles
  } else if (special && !exclusion) {
    return { error: `A city in a housing, employment, or financial special ad category needs a radius of 15 to 50 miles. ${parsed.label} is the city itself. Nothing was created.` }
  }
  return { city, echo }
}

async function resolvePostal({ ask, client, postal }) {
  const parsed = typeof postal === 'object' && postal?.kind ? postal : postalKind(postal)
  if (parsed.error) return parsed
  const country = parsed.kind === 'us' ? 'US' : 'CA'
  const q = parsed.kind === 'ca_full' ? parsed.zip : parsed.zip
  const found = await searchPlace({ ask, client, location_type: 'zip', q, country })
  if (!found.ok) return { status: 502, error: `The CRM could not look up ${parsed.zip}: ${clip(found.error, 300)}` }
  let pick = pickZip(parsed, found.data?.locations)
  if (pick.miss && parsed.kind === 'ca_full') {
    const again = await searchPlace({ ask, client, location_type: 'zip', q: parsed.fsa, country: 'CA' })
    if (!again.ok) return { status: 502, error: `The CRM could not look up ${parsed.fsa}: ${clip(again.error, 300)}` }
    pick = pickZip({ ...parsed, kind: 'ca_fsa', zip: parsed.fsa, key: `CA:${parsed.fsa}` }, again.data?.locations)
  }
  if (pick.error) return pick
  return { zip: { key: String(pick.hit.key) }, echo: { key: String(pick.hit.key), name: String(pick.hit.name || parsed.zip), country_code: country } }
}

function pinOf(item, minRadius) {
  const radius = radiusMiles(item.radius_miles, item.city || item.address || 'that pin', { min: minRadius })
  if (radius.error) return radius
  const lat = Number(item.lat)
  const lng = Number(item.lng)
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    return { error: 'A radius pin needs lat and lng as numbers. Nothing was created.' }
  }
  return { pin: { latitude: lat, longitude: lng, radius: radius.radius_miles, distance_unit: 'mile' } }
}

function containsFully(include, exclude) {
  const inCities = new Set((include.cities || []).map((c) => String(c.key)))
  const exCities = new Set((exclude.cities || []).map((c) => String(c.key)))
  const inZips = new Set((include.zips || []).map((z) => String(z.key)))
  const exZips = new Set((exclude.zips || []).map((z) => String(z.key)))
  if (inCities.size && [...inCities].every((key) => exCities.has(key)) && !(include.zips || []).length && !(include.custom_locations || []).length) {
    return 'An exclusion includes every city this ad set would target. Nothing was created.'
  }
  if (inZips.size && [...inZips].every((key) => exZips.has(key)) && !(include.cities || []).length && !(include.custom_locations || []).length) {
    return 'An exclusion includes every ZIP this ad set would target. Nothing was created.'
  }
  for (const key of inCities) {
    if (exCities.has(key) && inCities.size === 1 && !(include.zips || []).length && !(include.custom_locations || []).length) {
      return 'An exclusion fully contains the included city. Nothing was created.'
    }
  }
  return null
}

/**
 * Turn the caller's geo into Meta geo_locations. Reads only.
 * The code does not geocode a street address: a city or a lat/lng pin is used.
 */
export async function resolveScratchGeo({ ask, client, geo, special, country = 'US', excluded }) {
  const items = asList(geo)
  if (!items.length) return { error: 'geo is needed: a radius, a ZIP list, a city, or the client’s intake service area. Nothing was created.' }
  const minRadius = special ? 15 : 10
  const cities = []
  const zips = []
  const pins = []
  const resolvedCities = []
  const resolvedZips = []
  for (const item of items) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { error: 'Each geo entry has to be a radius, a ZIP list, or a city. Nothing was created.' }
    }
    const kind = String(item.type || (item.zips ? 'zips' : item.city || item.address || item.name || item.key ? (item.radius_miles != null && !item.cities && item.type !== 'cities' && (item.city || item.address) && !item.name && !item.key ? 'radius' : item.cities || item.city || item.name || item.key ? 'cities' : '') : item.lat != null ? 'radius' : '')).trim().toLowerCase()
    const asCityObject = item.name || item.key || (item.city && item.type !== 'radius')
    if (kind === 'zips' || Array.isArray(item.zips)) {
      if (special) return { error: 'A housing, employment, or financial special ad category cannot target a ZIP code. Use a city with a radius of 15 miles or more. Nothing was created.' }
      const list = postalsFrom(item.zips)
      if (list.error) return { error: `${list.error} Nothing was created.` }
      if (!list.postals.length) return { error: 'geo.zips needs at least one 5-digit ZIP, Canadian FSA, or Canadian postal code. Nothing was created.' }
      for (const postal of list.postals) {
        const pick = await resolvePostal({ ask, client, postal })
        if (pick.error) return pick
        zips.push(pick.zip)
        resolvedZips.push(pick.echo)
      }
      continue
    }
    if (kind === 'cities' || Array.isArray(item.cities) || asCityObject) {
      const list = Array.isArray(item.cities) ? item.cities : [item]
      for (const row of list) {
        const resolved = await resolveCityRow({ ask, client, row, fallbackCountry: country, minRadius, special, exclusion: false })
        if (resolved.error) return resolved
        cities.push(resolved.city)
        resolvedCities.push(resolved.echo)
      }
      continue
    }
    if (kind === 'radius') {
      if (item.lat != null && item.lng != null) {
        const pin = pinOf(item, minRadius)
        if (pin.error) return pin
        pins.push(pin.pin)
        continue
      }
      const radius = radiusMiles(item.radius_miles, item.city || item.address || 'that pin', { min: minRadius })
      if (radius.error) return radius
      const place = item.city || item.address
      if (!place) return { error: 'A radius needs lat and lng, or a city. This CRM does not geocode a street address. Nothing was created.' }
      const parsed = parseCity(place, country)
      if (parsed.error) return { error: `${parsed.error} This CRM does not geocode a street address.` }
      const found = await searchPlace({ ask, client, location_type: 'city', q: parsed.name, country: parsed.country || country })
      if (!found.ok) return { status: 502, error: `The CRM could not look up ${parsed.label}: ${clip(found.error, 300)}` }
      const pick = pickCity(parsed, found.data?.locations)
      if (pick.error) return pick
      cities.push({ key: String(pick.hit.key), radius: radius.radius_miles, distance_unit: 'mile' })
      resolvedCities.push({ key: String(pick.hit.key), name: String(pick.hit.name || parsed.name), region: String(pick.hit.region || parsed.state?.name || ''), country_code: String(pick.hit.country_code || parsed.country), radius_miles: radius.radius_miles })
      continue
    }
    return { error: 'geo has to be a radius, a ZIP list, or a city. Nothing was created.' }
  }
  const geo_locations = {}
  if (cities.length) geo_locations.cities = cities
  if (zips.length) geo_locations.zips = zips
  if (pins.length) geo_locations.custom_locations = pins
  if (!Object.keys(geo_locations).length) return { error: 'geo is needed: a radius, a ZIP list, a city, or the client’s intake service area. Nothing was created.' }

  let excluded_geo_locations = null
  const resolvedExcluded = { cities: [], zips: [], custom_locations: [] }
  if (excluded != null) {
    if (special) return { error: 'A housing, employment, or financial special ad category cannot exclude locations. Send a city with a radius of 15 miles or more, and no exclusions. Nothing was created.' }
    const exItems = asList(excluded)
    if (!exItems.length) return { error: 'excluded_geo has to list at least one city, pin, ZIP, or FSA. Nothing was created.' }
    const exCities = []
    const exZips = []
    const exPins = []
    for (const item of exItems) {
      if (typeof item === 'string') {
        const postal = postalKind(item)
        if (!postal.error) {
          const pick = await resolvePostal({ ask, client, postal })
          if (pick.error) return pick
          exZips.push(pick.zip)
          resolvedExcluded.zips.push(pick.echo)
          continue
        }
        const resolved = await resolveCityRow({ ask, client, row: item, fallbackCountry: country, minRadius: 10, special: false, exclusion: true })
        if (resolved.error) return resolved
        exCities.push(resolved.city)
        resolvedExcluded.cities.push(resolved.echo)
        continue
      }
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        return { error: 'Each excluded_geo entry has to be a city, a pin, a ZIP, or an FSA. Nothing was created.' }
      }
      if (item.lat != null && item.lng != null) {
        const pin = pinOf(item, 10)
        if (pin.error) return pin
        exPins.push(pin.pin)
        resolvedExcluded.custom_locations.push(pin.pin)
        continue
      }
      if (item.zip || item.fsa || item.postal) {
        const pick = await resolvePostal({ ask, client, postal: item.zip || item.fsa || item.postal })
        if (pick.error) return pick
        exZips.push(pick.zip)
        resolvedExcluded.zips.push(pick.echo)
        continue
      }
      const resolved = await resolveCityRow({ ask, client, row: item.city && !item.name && !item.key ? { ...item, city: item.city } : item, fallbackCountry: country, minRadius: 10, special: false, exclusion: true })
      if (resolved.error) return resolved
      exCities.push(resolved.city)
      resolvedExcluded.cities.push(resolved.echo)
    }
    excluded_geo_locations = {}
    if (exCities.length) excluded_geo_locations.cities = exCities
    if (exZips.length) excluded_geo_locations.zips = exZips
    if (exPins.length) excluded_geo_locations.custom_locations = exPins
    if (!Object.keys(excluded_geo_locations).length) return { error: 'excluded_geo has to list at least one city, pin, ZIP, or FSA. Nothing was created.' }
    const contained = containsFully(geo_locations, excluded_geo_locations)
    if (contained) return { error: contained }
  }

  if (special) {
    const problem = specialGeoProblem(geo_locations, excluded_geo_locations, 'created')
    if (problem) return { error: problem }
  }
  return {
    geo_locations,
    excluded_geo_locations,
    resolved: { cities: resolvedCities, zips: resolvedZips, excluded: resolvedExcluded },
  }
}

function agesOf(body, intake) {
  const minSent = body.age_min !== undefined && body.age_min !== null && String(body.age_min).trim() !== ''
  const maxSent = body.age_max !== undefined && body.age_max !== null && String(body.age_max).trim() !== ''
  const min = minSent ? Number(body.age_min) : Number(intake?.customer_age_min)
  const max = maxSent ? Number(body.age_max) : Number(intake?.customer_age_max)
  const age_min = Number.isFinite(min) && min >= 13 && min <= 65 ? Math.round(min) : 25
  let age_max = Number.isFinite(max) && max >= age_min && max <= 65 ? Math.round(max) : 65
  if (age_max < age_min) age_max = 65
  return { age_min, age_max }
}

function optimizationOf(body, campaign) {
  const raw = String(body.optimization || body.destination || '').trim().toLowerCase()
  if (raw === 'lead_form' || raw === 'instant_form' || raw === 'form') return { lead: true }
  if (raw === 'website') return { lead: false }
  if (raw) return { error: 'optimization has to be lead_form or website. Nothing was created.' }
  if (String(campaign?.objective || '').toUpperCase() === 'OUTCOME_SALES') return { lead: false }
  return { lead: true }
}

async function pixelOnAccount({ ask, client, pixelId }) {
  const id = String(pixelId ?? '').trim()
  if (!id) return { error: 'pixel_id is needed for a website ad set. Nothing was created.' }
  if (!/^\d{5,20}$/.test(id)) return { error: 'pixel_id has to be the pixel’s id, digits only. Nothing was created.' }
  const listed = await ask('meta-manage', { action: 'ad_pixels', client_id: client.id })
  if (!listed.ok) return { status: 502, error: `The CRM could not read this account’s pixels: ${clip(listed.error, 300)}` }
  const pixels = Array.isArray(listed.data?.pixels) ? listed.data.pixels : []
  const hit = pixelOnList(pixels, id)
  if (!hit) {
    const known = pixels.some((row) => String(row?.id || ''))
    return { error: known ? `pixel_id ${id} is not a pixel on ${client.name}'s ad account. Nothing was created.` : `Unknown pixel ${id}. It is not on ${client.name}'s ad account. Nothing was created.` }
  }
  return { pixel_id: id }
}

/**
 * From-scratch create_ad_set. The caller has already passed the reins, why,
 * and the day's limit. dry_run writes nothing.
 */
export async function createAdSetFromScratch({
  supabase, client, body, bot, ask, post, why, limits, used, now = new Date(),
  judgeNewBudget, newBudgetSpent, takenName, audiencesAllowed, logAction,
}) {
  const dry = isDryRun(body.dry_run)
  const campaignId = String(body.campaign_id || '').trim()
  const name = clip(body.name, 150)
  if (!campaignId) return { status: 400, body: { error: 'campaign_id is needed: a campaign from the account action.' } }
  if (!name) return { status: 400, body: { error: 'name is needed.' } }
  if (body.copy_targeting_from_ad_set_id || body.copy_targeting) {
    return { status: 400, body: { error: 'from_scratch does not copy another ad set. Leave copy_targeting_from_ad_set_id off. Nothing was created.' } }
  }

  const read = await ask('meta-manage', { action: 'overview', client_id: client.id })
  if (!read.ok) return { status: 502, body: { error: `The CRM could not read this account from Meta: ${clip(read.error, 300)}` } }
  const overview = read.data || {}
  const campaign = (overview.campaigns || []).find((c) => String(c.id) === campaignId)
  if (!campaign) return { status: 400, body: { error: 'campaign_id is not a campaign in this client’s ad account.' } }

  const [{ data: intake }, { data: sheet }, setupRead] = await Promise.all([
    supabase.from('onboarding_intake').select('*').eq('client_id', client.id).maybeSingle(),
    supabase.from('client_call_sheet').select('answers').eq('client_id', client.id).maybeSingle(),
    supabase.from('ghl_setup').select('business_country, business_state').eq('client_id', client.id).maybeSingle(),
  ])
  const setup = setupRead?.data || null
  const country = await clientCountryOf({ supabase, client, intake, setup })
  const special = restrictedSpecial(campaign.special_ad_categories)
  const geo = body.geo !== undefined && body.geo !== null ? body.geo : intakeGeo(intake, sheet)
  const located = await resolveScratchGeo({ ask, client, geo, special, country, excluded: body.excluded_geo })
  if (located.error) return { status: located.status || 400, body: { error: located.error, ...(located.candidates ? { candidates: located.candidates } : {}) } }

  const types = body.location_types != null ? judgeLocationTypes(body.location_types) : { location_types: LIVE_IN_ONLY.slice() }
  if (types.error) return { status: 400, body: { error: types.error } }

  const audienceBody = { ...body }
  delete audienceBody.age_min
  delete audienceBody.age_max
  delete audienceBody.age_range
  if (audienceBody.advantage_audience == null && audienceBody.targeting_automation == null) audienceBody.advantage_audience = true
  const audience = audienceForCreate(audienceBody, { locationOn: true })
  if (audience.error) return { status: 400, body: { error: audience.error } }
  const allowed = await audiencesAllowed(ask, client, audience)
  if (allowed) return allowed

  const ages = agesOf(body, intake)
  const targeting = {
    geo_locations: { ...located.geo_locations, location_types: types.location_types },
    age_min: ages.age_min,
    age_max: ages.age_max,
    targeting_automation: { advantage_audience: audience.advantage_audience === 0 ? 0 : 1 },
  }
  if (located.excluded_geo_locations) targeting.excluded_geo_locations = located.excluded_geo_locations
  if (audience.custom_audiences_set) targeting.custom_audiences = (audience.custom_audiences || []).map((item) => ({ id: item.id }))
  if (audience.excluded_custom_audiences_set) targeting.excluded_custom_audiences = (audience.excluded_custom_audiences || []).map((item) => ({ id: item.id }))
  const age_min_clamped = clampAdvantageAgeMin(targeting)

  const mode = optimizationOf(body, campaign)
  if (mode.error) return { status: 400, body: { error: mode.error } }
  let pixel = null
  let link = null
  if (mode.lead) {
    if (!client.meta_page_id) return { status: 400, body: { error: `${client.name} has no Facebook Page set in the CRM. A lead form ad set names the Page.` } }
  } else {
    const wanted = String(body.pixel_id || client.meta_pixel_id || '').trim()
    pixel = await pixelOnAccount({ ask, client, pixelId: wanted })
    if (pixel.error) return { status: pixel.status || 400, body: { error: pixel.error } }
    const checked = checkPublishLink(body.link)
    if (!checked.url) return { status: 400, body: { error: checked.error || 'link is needed: an https landing page the ads open.' } }
    link = checked.url
  }

  const cbo = Number(campaign.daily_budget) > 0 || Number(campaign.lifetime_budget) > 0
  let budget = { cbo: true, daily_budget_cents: null, daily_budget: null }
  if (cbo) {
    if (body.daily_budget != null && String(body.daily_budget).trim() !== '') {
      return { status: 400, body: { error: 'This campaign holds the budget. Leave daily_budget off. The campaign’s budget is not changed, and a new ad set does not get one of its own.' } }
    }
  } else {
    const judged = judgeNewBudget(body.daily_budget, { alreadyCents: await newBudgetSpent(supabase, client.id, now), maxBudget: limits.max_budget })
    if (judged.refused) return { status: 400, body: { error: judged.refused.replace(/new_daily_budget/g, 'daily_budget') } }
    budget = { cbo: false, daily_budget_cents: judged.daily_budget_cents, daily_budget: judged.daily_budget }
  }

  const taken = await takenName(supabase, client.id, 'create_ad_set', overview.adsets || [], name)
  if (taken) return { status: 400, body: { error: `An ad set named "${clip(taken, 80)}" is already in this account. Nothing was created.` } }
  if (!dry && used + 1 > limits.max_per_day) {
    return { status: 400, body: { error: `This takes 1 change and you have ${limits.max_per_day - used} left today. Propose it instead.`, changes_left_today: limits.max_per_day - used } }
  }

  const payload = {
    action: 'create_adset_scratch',
    client_id: client.id,
    campaign_id: campaignId,
    name,
    targeting,
    optimization: mode.lead ? 'lead_form' : 'website',
    status: 'PAUSED',
    ...(cbo ? {} : { daily_budget_cents: budget.daily_budget_cents, new_budget: true }),
    ...(mode.lead ? { page_id: String(client.meta_page_id) } : { pixel_id: pixel.pixel_id, custom_event_type: 'LEAD', link }),
    ...(body.start_time ? { start_time: String(body.start_time) } : {}),
    ...(dry ? { dry_run: true } : {}),
  }
  const sent = await ask('meta-manage', payload)
  if (dry) {
    if (!sent.ok) return { status: 400, body: { dry_run: true, error: clip(sent.error, 300), payload: sent.data?.payload || payload } }
    return {
      status: 200,
      body: {
        dry_run: true,
        payload: sent.data?.payload || payload,
        targeting: sent.data?.targeting || targeting,
        resolved_geo: located.resolved,
        ...(age_min_clamped ? { age_min_clamped } : {}),
        note: 'Checked and nothing was made. Meta was only read.',
      },
    }
  }

  const madeId = sent.ok ? String(sent.data?.adset_id || '') : ''
  const madeName = String(sent.data?.name || name)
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
      daily_budget: sent.ok && madeId ? budget.daily_budget : null,
      campaign_id: campaignId,
      from_scratch: true,
      optimization: mode.lead ? 'lead_form' : 'website',
      ...(mode.lead ? { page_id: String(client.meta_page_id) } : { pixel_id: pixel.pixel_id, link }),
      ...(sent.ok && madeId && !cbo ? { new_budget: true, undo: 'pause' } : {}),
      targeting,
    },
    summary: sent.ok && madeId
      ? `Created the paused ${mode.lead ? 'lead' : 'website'} ad set "${clip(madeName, 120)}" from scratch in "${clip(campaign.name || campaignId, 80)}"`
      : `Tried to create an ad set "${clip(name, 120)}" from scratch`,
    why,
    status: sent.ok && madeId ? 'done' : 'failed',
    result: sent.ok && madeId ? null : clip(sent.error || 'Meta did not say which ad set it made.', 500),
  })
  if (!sent.ok || !madeId) return { status: 502, body: { error: `Meta said no: ${clip(sent.error || 'no ad set id came back', 300)}` } }
  try {
    await post(`:robot_face: *${bot}* created a paused ad set from scratch for *${String(client.name).replace(/[<>&]/g, '')}*: *${madeName.replace(/[<>&]/g, '')}*.`)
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
        daily_budget: budget.daily_budget,
        campaign_id: campaignId,
        from_scratch: true,
        optimization: mode.lead ? 'lead_form' : 'website',
        targeting,
        ...(mode.lead ? { page_id: String(client.meta_page_id) } : { pixel_id: pixel.pixel_id, link }),
      },
      payload,
      resolved_geo: located.resolved,
      changes_left_today: limits.max_per_day - used - 1,
      ...(age_min_clamped || sent.data?.age_min_clamped ? { age_min_clamped: sent.data?.age_min_clamped || age_min_clamped } : {}),
      note: 'Created paused, from scratch. Targeting was not copied from another ad set. Turn it on with set_meta_status.',
    },
  }
}
