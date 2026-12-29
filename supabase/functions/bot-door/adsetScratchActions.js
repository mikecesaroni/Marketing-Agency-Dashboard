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

import { pixelOnList } from '../_shared/accountPixels.js'
import { audienceForCreate, clampAdvantageAgeMin, judgeLocationTypes, LIVE_IN_ONLY } from '../_shared/adSetTargeting.js'
import { restrictedSpecial, specialGeoProblem } from '../_shared/specialAdCategory.js'
import { checkPublishLink } from '../../../src/lib/landingPages.js'

const clip = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n)
const dollars = (cents) => (cents == null ? null : Math.round(Number(cents)) / 100)

const STATE_BY_CODE = {
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware', DC: 'District of Columbia', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming',
}
const STATE_BY_NAME = Object.fromEntries(Object.entries(STATE_BY_CODE).map(([code, name]) => [name.toLowerCase(), code]))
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

function radiusMiles(value, label, { min = 10 } = {}) {
  const n = Number(value)
  if (!Number.isFinite(n) || Math.abs(n - Math.round(n)) > 1e-6) return { error: `radius_miles for ${label} has to be a whole number of miles.` }
  const miles = Math.round(n)
  if (miles < min || miles > 50) return { error: `A radius has to be ${min} to 50 miles. ${miles} is outside that. Nothing was created.` }
  return { radius_miles: miles }
}

function pickCity(place, locations) {
  const rows = (locations || []).filter((r) => String(r.type || 'city') === 'city' && (!r.country_code || r.country_code === 'US'))
  const exact = rows.filter((r) => normPlace(r.name) === normPlace(place.name))
  const pool = place.state ? exact.filter((r) => {
    const region = normPlace(r.region)
    return region === normPlace(place.state.name) || region === place.state.code.toLowerCase()
  }) : exact
  if (pool.length === 1) return { hit: pool[0] }
  if (!pool.length) return { error: place.state ? `No city “${place.name}” in ${place.state.name}.` : `No city “${place.name}” was found in the US.` }
  return { error: place.state ? `“${place.label}” matches more than one city.` : `“${place.name}” matches more than one city. Name the state, like “Meridian, MS”.` }
}

function pickZip(zip, locations) {
  const rows = (locations || []).filter((r) => String(r.type || 'zip') === 'zip' && (!r.country_code || r.country_code === 'US'))
  const exact = rows.filter((r) => {
    const key = String(r.key || '')
    const name = String(r.name || '')
    return name === zip || key === zip || key === `US:${zip}`
  })
  if (exact.length === 1) return { hit: exact[0] }
  if (!exact.length) return { error: `No ZIP ${zip} was found in the US.` }
  return { error: `ZIP ${zip} matches more than one place.` }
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

/**
 * Turn the caller's geo into Meta geo_locations. Reads only.
 * The code does not geocode a street address: a city or a lat/lng pin is used.
 */
export async function resolveScratchGeo({ ask, client, geo, special }) {
  const items = asList(geo)
  if (!items.length) return { error: 'geo is needed: a radius, a ZIP list, a city, or the client’s intake service area. Nothing was created.' }
  const minRadius = special ? 15 : 10
  const cities = []
  const zips = []
  const pins = []
  for (const item of items) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { error: 'Each geo entry has to be a radius, a ZIP list, or a city. Nothing was created.' }
    }
    const kind = String(item.type || (item.zips ? 'zips' : item.city || item.address ? 'radius' : item.lat != null ? 'radius' : '')).trim().toLowerCase()
    if (kind === 'zips' || Array.isArray(item.zips)) {
      if (special) return { error: 'A housing, employment, or financial special ad category cannot target a ZIP code. Use a city with a radius of 15 miles or more. Nothing was created.' }
      const list = zipsFrom(item.zips)
      if (!list.length) return { error: 'geo.zips needs at least one 5-digit ZIP. Nothing was created.' }
      for (const zip of list) {
        const found = await ask('meta-manage', { action: 'search_geolocation', client_id: client.id, location_type: 'zip', q: zip })
        if (!found.ok) return { status: 502, error: `The CRM could not look up ZIP ${zip}: ${clip(found.error, 300)}` }
        const pick = pickZip(zip, found.data?.locations)
        if (pick.error) return { error: pick.error }
        zips.push({ key: String(pick.hit.key) })
      }
      continue
    }
    if (kind === 'cities' || Array.isArray(item.cities) || (item.city && kind !== 'radius')) {
      const list = Array.isArray(item.cities) ? item.cities : [item]
      for (const row of list) {
        const named = typeof row === 'string' ? { city: row } : row || {}
        if (named.key && /^\d{1,20}$/.test(String(named.key))) {
          const city = { key: String(named.key) }
          if (named.radius_miles != null && named.radius_miles !== '') {
            const radius = radiusMiles(named.radius_miles, named.city || named.key, { min: minRadius })
            if (radius.error) return radius
            city.radius = radius.radius_miles
            city.distance_unit = 'mile'
          } else if (special) {
            return { error: `A city in a housing, employment, or financial special ad category needs a radius of 15 to 50 miles. Nothing was created.` }
          }
          cities.push(city)
          continue
        }
        const parsed = parseCity(named.city)
        if (parsed.error) return parsed
        const found = await ask('meta-manage', { action: 'search_geolocation', client_id: client.id, location_type: 'city', q: parsed.name })
        if (!found.ok) return { status: 502, error: `The CRM could not look up ${parsed.label}: ${clip(found.error, 300)}` }
        const pick = pickCity(parsed, found.data?.locations)
        if (pick.error) return pick
        const city = { key: String(pick.hit.key) }
        if (named.radius_miles != null && named.radius_miles !== '') {
          const radius = radiusMiles(named.radius_miles, parsed.label, { min: minRadius })
          if (radius.error) return radius
          city.radius = radius.radius_miles
          city.distance_unit = 'mile'
        } else if (special) {
          return { error: `A city in a housing, employment, or financial special ad category needs a radius of 15 to 50 miles. ${parsed.label} is the city itself. Nothing was created.` }
        }
        cities.push(city)
      }
      continue
    }
    if (kind === 'radius') {
      const radius = radiusMiles(item.radius_miles, item.city || item.address || 'that pin', { min: minRadius })
      if (radius.error) return radius
      if (item.lat != null && item.lng != null) {
        const lat = Number(item.lat)
        const lng = Number(item.lng)
        if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
          return { error: 'A radius pin needs lat and lng as numbers. Nothing was created.' }
        }
        pins.push({ latitude: lat, longitude: lng, radius: radius.radius_miles, distance_unit: 'mile' })
        continue
      }
      const place = item.city || item.address
      if (!place) return { error: 'A radius needs lat and lng, or a city. This CRM does not geocode a street address. Nothing was created.' }
      const parsed = parseCity(place)
      if (parsed.error) return { error: `${parsed.error} This CRM does not geocode a street address.` }
      const found = await ask('meta-manage', { action: 'search_geolocation', client_id: client.id, location_type: 'city', q: parsed.name })
      if (!found.ok) return { status: 502, error: `The CRM could not look up ${parsed.label}: ${clip(found.error, 300)}` }
      const pick = pickCity(parsed, found.data?.locations)
      if (pick.error) return pick
      cities.push({ key: String(pick.hit.key), radius: radius.radius_miles, distance_unit: 'mile' })
      continue
    }
    return { error: 'geo has to be a radius, a ZIP list, or a city. Nothing was created.' }
  }
  const geo_locations = {}
  if (cities.length) geo_locations.cities = cities
  if (zips.length) geo_locations.zips = zips
  if (pins.length) geo_locations.custom_locations = pins
  if (!Object.keys(geo_locations).length) return { error: 'geo is needed: a radius, a ZIP list, a city, or the client’s intake service area. Nothing was created.' }
  if (special) {
    const problem = specialGeoProblem(geo_locations, null, 'created')
    if (problem) return { error: problem }
  }
  return { geo_locations }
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
  const dry = body.dry_run === true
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

  const [{ data: intake }, { data: sheet }] = await Promise.all([
    supabase.from('onboarding_intake').select('*').eq('client_id', client.id).maybeSingle(),
    supabase.from('client_call_sheet').select('answers').eq('client_id', client.id).maybeSingle(),
  ])
  const special = restrictedSpecial(campaign.special_ad_categories)
  const geo = body.geo !== undefined && body.geo !== null ? body.geo : intakeGeo(intake, sheet)
  const located = await resolveScratchGeo({ ask, client, geo, special })
  if (located.error) return { status: located.status || 400, body: { error: located.error } }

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
      changes_left_today: limits.max_per_day - used - 1,
      ...(age_min_clamped || sent.data?.age_min_clamped ? { age_min_clamped: sent.data?.age_min_clamped || age_min_clamped } : {}),
      note: 'Created paused, from scratch. Targeting was not copied from another ad set. Turn it on with set_meta_status.',
    },
  }
}
