// The onboarding roadmap: one setup step per team, created once when the
// signup form is submitted (supabase/onboarding-roadmap.sql).
//
// This is not the 90-day plan. That one is rebuilt from the checkup every
// time and is never stored. These steps are stored, with an owner, a status
// and a client-facing milestone, so a client update can go out when a step
// is done.
//
// Which steps. The channel steps use the same package rule as the access
// tracker (requiredAccessPlatforms in src/lib/accessTracker.js):
//
//   No package and no channel clue: every step. The access tracker's own
//   "no data" list is narrower (Meta, Business Profile, the website and
//   GoHighLevel). Here, unknown means the whole setup, including Google Ads,
//   Local Services and the creative.
//   When the CRM does know the package, a channel step is included only when
//   that platform is required for this client.
//   Static ads and video follow Meta, and are left off The Foundation, which
//   has no ads even though Meta access is required for the portfolio.
//   GoHighLevel, the business phone, missed-call text, the inbox, the review
//   funnel, the landing page and booking the onboarding call are on every
//   package. The business phone is the number in the CRM build, not the LC
//   Phone access row: that row is required only when the call sheet says the
//   number is moving into HighLevel.
//
// The set is chosen once. A later package change does not add or remove
// steps, and a second submit does not make a second roadmap.
//
// Pure, so scripts/check-onboarding-roadmap.mjs runs it in Node.

import { channelSignals, requiredAccessPlatforms } from './accessTracker.js'
import { TASK_STATUSES } from './tasks.js'

export const ONBOARDING_STATUSES = TASK_STATUSES

/**
 * The full catalog, in call order. `rule` is always, platform or creative.
 * `platform` is an access-tracker key. Owners are role names, the same shape
 * as a task's assignees. `milestone` is the client-facing line.
 */
export const ONBOARDING_STEPS = [
  {
    key: 'ghl',
    title: 'GoHighLevel sub-account from the master snapshot and A2P registration',
    owners: ['GoHighLevel Specialist'],
    milestone: 'GoHighLevel connected',
    rule: 'always',
    platform: '',
    sort: 10,
  },
  {
    key: 'phone',
    title: 'Business phone',
    owners: ['Business Phone Specialist'],
    milestone: 'Business phone connected',
    rule: 'always',
    platform: '',
    sort: 20,
  },
  {
    key: 'missed_call',
    title: 'Missed call text back',
    owners: ['Missed Call Text Back Specialist'],
    milestone: 'Missed call text back connected',
    rule: 'always',
    platform: '',
    sort: 30,
  },
  {
    key: 'inbox',
    title: 'All-in-one inbox',
    owners: ['Inbox Manager'],
    milestone: 'Inbox connected',
    rule: 'always',
    platform: '',
    sort: 40,
  },
  {
    key: 'reviews',
    title: 'Review funnel',
    owners: ['Reviews Manager'],
    milestone: 'Review funnel connected',
    rule: 'always',
    platform: '',
    sort: 50,
  },
  {
    key: 'gbp',
    title: 'Google Business Profile',
    owners: ['GBP Optimizer'],
    milestone: 'Google Business Profile connected',
    rule: 'platform',
    platform: 'gbp',
    sort: 60,
  },
  {
    key: 'lsa',
    title: 'Google LSA',
    owners: ['Google LSA Manager'],
    milestone: 'Google LSA connected',
    rule: 'platform',
    platform: 'google_lsa',
    sort: 70,
  },
  {
    key: 'google_ads',
    title: 'Google Ads',
    owners: ['Google Ads Manager'],
    milestone: 'Google Ads connected',
    rule: 'platform',
    platform: 'google_ads',
    sort: 80,
  },
  {
    key: 'meta',
    title: 'Meta business portfolio, page and lead forms',
    owners: ['Meta Ads Manager'],
    milestone: 'Meta connected',
    rule: 'platform',
    platform: 'meta',
    sort: 90,
  },
  {
    key: 'landing',
    title: 'Landing page',
    owners: ['Website Builder'],
    milestone: 'Landing page connected',
    rule: 'always',
    platform: '',
    sort: 100,
  },
  {
    key: 'creative',
    title: 'Static ads and video',
    owners: ['Static Ads Designer', 'Video Editor'],
    milestone: 'Static ads and video connected',
    rule: 'creative',
    platform: 'meta',
    sort: 110,
  },
  {
    key: 'call',
    title: 'Onboarding call booking',
    owners: ['Client Success Manager'],
    milestone: 'Onboarding call booked',
    rule: 'always',
    platform: '',
    sort: 120,
  },
]

const ALWAYS = ['ghl', 'phone', 'missed_call', 'inbox', 'reviews', 'landing', 'call']

function included(step, { unknown, platforms, foundation }) {
  if (unknown) return true
  if (step.rule === 'always') return true
  if (step.rule === 'platform') return platforms.has(step.platform)
  if (step.rule === 'creative') return platforms.has('meta') && !foundation
  return false
}

/**
 * The steps to create for this client, in catalog order.
 * `answers` is the call sheet. `intake` is the onboarding form.
 */
export function onboardingStepsFor(client = {}, { answers = {}, intake = {} } = {}) {
  const signals = channelSignals(client, intake)
  const platforms = new Set(requiredAccessPlatforms(client, { answers, intake }))
  const ctx = { unknown: !signals.hasChannelData, platforms, foundation: signals.foundation }
  return ONBOARDING_STEPS.filter((step) => included(step, ctx))
}

/** One line under the button, so staff can see why the list is this long. */
export function onboardingRoadmapNote(client = {}, intake = {}) {
  if (!channelSignals(client, intake).hasChannelData) {
    return 'No package is on file, so every setup step is included.'
  }
  return 'Only the steps this package includes. GoHighLevel, the phone, missed-call text, the inbox, reviews, the landing page and the onboarding call are on every package.'
}

export function onboardingStepKeys(client, extra) {
  return onboardingStepsFor(client, extra).map((step) => step.key)
}

export { ALWAYS }
