// The 90-day roadmap a client is allowed to see, and the link to it.
//
// The PDF (src/lib/roadmapPdfCore.js) and this page are both drawn from
// buildRoadmap() in src/lib/roadmap.js. A roadmap is never saved. This file
// is the shared cut of the inputs: the fields the PDF prints, and nothing
// the PDF does not (no team-only checkup answers, no monthly fee, no
// openings). The public page and the Bot door both call it, so the link and
// the PDF cannot disagree.
//
// Plain JavaScript. The Bot door bundles it, and the checks load it in Node.

import { tierOf } from './clientTiers.js'
import { CHECKUP_KEYS, cleanCheckup } from './marketingCheckup.js'
import { buildRoadmap } from './roadmap.js'
import { cleanPublicUrl } from './publicSite.js'

/** Checkup answers the PDF never prints. openingsFor() reads these, and the PDF does not print openings. */
export const TEAM_ONLY_CHECKUP_KEYS = ['hiring', 'membership', 'financing', 'spanish', 'capacity', 'lead_sources', 'ad_spend', 'tried_before', 'team_size', 'customer_mix']

/** Checkup answers the score, the findings and the steps are built from. */
export const PUBLIC_CHECKUP_KEYS = CHECKUP_KEYS.filter((key) => !TEAM_ONLY_CHECKUP_KEYS.includes(key))

const CLIP = 200
const clip = (value) => String(value ?? '').trim().slice(0, CLIP)

/** The checkup a client page may hold: real answers only, and only the public ones. */
export function publicCheckup(saved) {
  const clean = cleanCheckup(saved)
  const out = {}
  for (const key of PUBLIC_CHECKUP_KEYS) if (key in clean) out[key] = clean[key]
  return out
}

/**
 * The client row buildRoadmap reads, with the package already resolved.
 * monthly_fee is used to resolve the tier and is not returned.
 */
export function roadmapClient(row) {
  const resolved = tierOf(row || {})
  return {
    name: String(row?.name || '').trim(),
    tier: resolved.tier,
    foundation: row?.foundation === true,
  }
}

/** Truthiness is all the PDF uses for an offer and a busy season. The words stay behind. */
function yesNo(flag, raw) {
  if (flag === true || flag === false) return flag ? 'yes' : ''
  return String(raw ?? '').trim() ? 'yes' : ''
}

/**
 * The intake buildRoadmap reads. Text the steps quote is clipped. An offer
 * and a busy season become yes or empty. The checkup is the public one.
 * Pass has_offer / has_busy_season (from the public read) or the raw columns.
 */
export function roadmapIntake(row) {
  const r = row || {}
  return {
    business_name: clip(r.business_name),
    reviews_count: clip(r.reviews_count).slice(0, 40),
    reviews_star_rating: clip(r.reviews_star_rating).slice(0, 40),
    most_profitable_service: clip(r.most_profitable_service),
    service_area: clip(r.service_area),
    service_radius_miles: clip(r.service_radius_miles),
    industry_trade: clip(r.industry_trade),
    target_cities: clip(r.target_cities),
    current_offers_guarantees: yesNo(r.has_offer, r.current_offers_guarantees),
    busy_season: yesNo(r.has_busy_season, r.busy_season),
    main_goal: clip(r.main_goal),
    checkup: publicCheckup(r.checkup),
  }
}

/** The roadmap the PDF would draw from these rows. */
export function buildClientRoadmap({ client, intake, start } = {}) {
  return buildRoadmap({
    client: roadmapClient(client),
    intake: roadmapIntake(intake),
    start: start || '',
  })
}

/** Steps on the three phases. Add-ons the PDF shows are included. 0 until the plan is ready. */
export function roadmapStepCount(roadmap) {
  if (!roadmap?.ready) return 0
  return (roadmap.phases || []).reduce((n, phase) => n + (phase.steps || []).length, 0)
}

/** A calendar day in Eastern time, YYYY-MM-DD. The PDF's day one is that day. */
export function easternDay(value) {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(date)
}

/**
 * Day one of the plan a client was sent: the Eastern day of the latest sent
 * roadmap email (the PDF is dated that morning), else the Eastern day their
 * form came in, else today Eastern.
 */
export function roadmapPdfStart({ emailedAt = null, submittedAt = null, now = new Date() } = {}) {
  if (emailedAt) return easternDay(emailedAt)
  if (submittedAt) return easternDay(submittedAt)
  return easternDay(now)
}

/** Where a client link starts: the saved public address, else the fallback, else the CRM. */
export function clientLinkBase(saved, fallback = '') {
  return cleanPublicUrl(saved) || String(fallback || '').replace(/\/+$/, '') || 'https://crm.workingclassgroup.com'
}

/** The Roadmap tab, or null when the token is missing or too short to be a real link. */
export function roadmapLinkUrl(base, token) {
  const value = String(token || '')
  if (value.length < 20) return null
  return `${String(base || '').replace(/\/+$/, '')}/roadmap/${value}`
}
