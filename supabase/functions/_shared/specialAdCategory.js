// Special ad categories on a Meta campaign.
//
// Meta rejects a financing ad that is not declared. The category is chosen
// by the caller and passed through. It is never guessed. An omitted list
// stays [], which is what campaign creates have always sent.
//
// Housing, employment, credit, and financial products and services cannot
// use a ZIP code, a location exclusion, a city radius under 15 miles, a
// narrowed age, or a gender. Those are not copied onto a campaign that
// declares one of those categories. A city with a radius of 15 to 50 miles
// is accepted. Other campaigns keep the 10 to 50 mile band.
//
// ISSUES_ELECTIONS_POLITICS and ONLINE_GAMBLING_AND_GAMING are declared the
// same way. They do not get the housing-style place and age rules, because
// Meta's limits for those two are different. CREDIT is the older name for
// financial products. Meta still accepts it.

export const SPECIAL_AD_CATEGORIES = [
  'FINANCIAL_PRODUCTS_SERVICES',
  'CREDIT',
  'EMPLOYMENT',
  'HOUSING',
  'ISSUES_ELECTIONS_POLITICS',
  'ONLINE_GAMBLING_AND_GAMING',
  'NONE',
]

const RESTRICTED = new Set(['FINANCIAL_PRODUCTS_SERVICES', 'CREDIT', 'EMPLOYMENT', 'HOUSING'])

export const SPECIAL_CITY_RADIUS_MIN = 15

const ALLOWED = new Set(SPECIAL_AD_CATEGORIES)

function endOf(stopped) {
  return stopped === 'changed' ? 'Nothing was changed.' : 'Nothing was created.'
}

function categoryList(raw) {
  if (!Array.isArray(raw)) return []
  return raw.map((item) => String(item ?? '').trim().toUpperCase()).filter(Boolean)
}

/** True when the campaign declares housing, employment, credit, or financial products. */
export function restrictedSpecial(raw) {
  return categoryList(raw).some((name) => RESTRICTED.has(name))
}

/**
 * special_ad_categories and special_ad_category_country on create_campaign.
 * Omitted, or [], stays an empty category list and is not sent as a country.
 * A real category with no country uses ["US"]. NONE is not a declaration.
 */
export function judgeSpecialAdCategories(raw, countryRaw) {
  const countrySent = countryRaw !== undefined && countryRaw !== null && !(Array.isArray(countryRaw) && countryRaw.length === 0)
  if (raw === undefined || raw === null) {
    if (countrySent) return { error: 'special_ad_category_country needs a special ad category. Nothing was created.' }
    return { omitted: true, special_ad_categories: [] }
  }
  if (!Array.isArray(raw)) {
    return { error: 'special_ad_categories has to be a list, such as ["FINANCIAL_PRODUCTS_SERVICES"]. Nothing was created.' }
  }
  if (!raw.length) {
    if (countrySent) return { error: 'special_ad_category_country needs a special ad category. Nothing was created.' }
    return { omitted: true, special_ad_categories: [] }
  }
  if (raw.length > SPECIAL_AD_CATEGORIES.length) {
    return { error: `special_ad_categories takes ${SPECIAL_AD_CATEGORIES.length} values at most. Nothing was created.` }
  }
  const categories = []
  const seen = new Set()
  for (const item of raw) {
    if (typeof item !== 'string') {
      return { error: 'Each special_ad_categories value has to be one of the category names. Nothing was created.' }
    }
    const name = item.trim().toUpperCase()
    if (!ALLOWED.has(name)) {
      return { error: `"${name.slice(0, 80)}" is not a special ad category Meta accepts. Use ${SPECIAL_AD_CATEGORIES.join(', ')}. Nothing was created.` }
    }
    if (seen.has(name)) return { error: `special_ad_categories lists ${name} twice. Nothing was created.` }
    seen.add(name)
    categories.push(name)
  }
  if (categories.includes('NONE') && categories.length > 1) {
    return { error: 'NONE cannot be combined with another special ad category. Nothing was created.' }
  }
  const declared = categories.some((name) => name !== 'NONE')
  if (!declared) {
    if (countrySent) return { error: 'NONE does not take a special_ad_category_country. Leave the country off. Nothing was created.' }
    return { omitted: false, special_ad_categories: categories, restricted: false }
  }
  const country = judgeCountry(countryRaw)
  if (country.error) return country
  return {
    omitted: false,
    special_ad_categories: categories,
    special_ad_category_country: country.countries,
    restricted: categories.some((name) => RESTRICTED.has(name)),
  }
}

function judgeCountry(raw) {
  if (raw === undefined || raw === null || (Array.isArray(raw) && raw.length === 0)) {
    return { countries: ['US'] }
  }
  if (!Array.isArray(raw)) {
    return { error: 'special_ad_category_country has to be a list of country codes, such as ["US"]. Nothing was created.' }
  }
  if (raw.length > 25) return { error: 'special_ad_category_country takes 25 countries at most. Nothing was created.' }
  const countries = []
  const seen = new Set()
  for (const item of raw) {
    if (typeof item !== 'string') return { error: 'Each special_ad_category_country value has to be a 2-letter country code. Nothing was created.' }
    const code = item.trim().toUpperCase()
    if (!/^[A-Z]{2}$/.test(code)) {
      return { error: `"${code.slice(0, 20)}" is not a 2-letter country code. special_ad_category_country looks like ["US"]. Nothing was created.` }
    }
    if (seen.has(code)) return { error: `special_ad_category_country lists ${code} twice. Nothing was created.` }
    seen.add(code)
    countries.push(code)
  }
  return { countries }
}

/** What create_campaign sends to meta-manage. Omitted stays off the call. */
export function categoryAsk(special) {
  if (!special || special.omitted) return {}
  return {
    special_ad_categories: special.special_ad_categories,
    ...(special.special_ad_category_country ? { special_ad_category_country: special.special_ad_category_country } : {}),
  }
}

/** What the action log stores. An omitted category is recorded as []. */
export function categoryLog(special) {
  const categories = Array.isArray(special?.special_ad_categories) ? special.special_ad_categories : []
  return {
    special_ad_categories: categories,
    ...(special?.special_ad_category_country ? { special_ad_category_country: special.special_ad_category_country } : {}),
  }
}

/**
 * A location the caller sent, for a restricted special ad category.
 * location.off means they did not send one. A city of 15 miles or more,
 * with no ZIP and no exclusion, is accepted. Anything else is an error.
 */
export function specialLocationProblem(location, stopped = 'created') {
  if (!location || location.off) return null
  const end = endOf(stopped)
  if (Array.isArray(location.exclude) && location.exclude.length) {
    return `A housing, employment, or financial special ad category cannot exclude locations. Leave location.exclude off. ${end}`
  }
  for (const place of location.include || []) {
    if (place.type === 'zip') {
      return `A housing, employment, or financial special ad category cannot target a ZIP code. Use a city with a radius of 15 miles or more. ${end}`
    }
    const miles = place.radius_miles
    if (miles == null || miles < SPECIAL_CITY_RADIUS_MIN) {
      const shown = miles == null ? 'the city itself' : `${miles} ${miles === 1 ? 'mile' : 'miles'}`
      return `A city in a housing, employment, or financial special ad category needs a radius of 15 to 50 miles. ${place.label || 'That city'} is ${shown}. ${end}`
    }
  }
  return null
}

function hasPlaces(side) {
  if (!side || typeof side !== 'object' || Array.isArray(side)) return false
  return Object.values(side).some((value) => (Array.isArray(value) ? value.length > 0 : Boolean(value)))
}

/**
 * Places copied from another ad set. A ZIP, a location exclusion, or a city
 * under 15 miles cannot go onto a restricted special ad category. A country
 * or a region can. Returns an error string, or null.
 */
export function copiedPlacesProblem(targeting, stopped = 'created') {
  const end = endOf(stopped)
  const geo = targeting?.geo_locations && typeof targeting.geo_locations === 'object' ? targeting.geo_locations : {}
  if (hasPlaces(targeting?.excluded_geo_locations)) {
    return `The ad set being copied excludes locations. A housing, employment, or financial special ad category cannot. Send a city with a radius of 15 miles or more, and no exclusions. ${end}`
  }
  if (Array.isArray(geo.zips) && geo.zips.length) {
    return `The ad set being copied targets ZIP codes. A housing, employment, or financial special ad category cannot. Send a city with a radius of 15 miles or more, and no ZIP codes. ${end}`
  }
  for (const city of Array.isArray(geo.cities) ? geo.cities : []) {
    const radius = city?.radius == null || city?.radius === '' ? null : Number(city.radius)
    if (radius == null || !Number.isFinite(radius) || radius < SPECIAL_CITY_RADIUS_MIN) {
      const name = String(city?.name || 'A city')
      return `${name} on the ad set being copied is under a 15 mile radius. A housing, employment, or financial special ad category needs 15 to 50 miles. ${end}`
    }
  }
  for (const pin of Array.isArray(geo.custom_locations) ? geo.custom_locations : []) {
    const radius = Number(pin?.radius)
    if (!Number.isFinite(radius) || radius < SPECIAL_CITY_RADIUS_MIN) {
      return `A dropped pin on the ad set being copied is under a 15 mile radius. A housing, employment, or financial special ad category needs 15 to 50 miles. ${end}`
    }
  }
  return null
}

/** The replacement geo on a write, same rules as a copied place list. */
export function specialGeoProblem(geo, excluded, stopped = 'created') {
  return copiedPlacesProblem({ geo_locations: geo || {}, excluded_geo_locations: excluded || null }, stopped)
}

const SPECIAL_NOTE = 'This campaign is in a special ad category, so age was set to 18–65 and gender was cleared. Meta rejects a narrower age or a gender on housing, employment, and financial ads. ZIP codes and location exclusions were not added.'

/**
 * Drop age, gender, and detailed-targeting exclusions Meta rejects for a
 * restricted special ad category. Mutates targeting. When auditPlaces is
 * set and the places were not replaced, a ZIP, an exclusion, or a short
 * radius is an error instead of a silent rewrite.
 */
export function prepareRestrictedTargeting(targeting, { auditPlaces = false, stopped = 'created' } = {}) {
  if (!targeting || typeof targeting !== 'object' || Array.isArray(targeting)) return {}
  if (auditPlaces) {
    const problem = copiedPlacesProblem(targeting, stopped)
    if (problem) return { error: problem }
  }
  delete targeting.genders
  delete targeting.age_range
  delete targeting.exclusions
  targeting.age_min = 18
  targeting.age_max = 65
  return { note: SPECIAL_NOTE }
}
