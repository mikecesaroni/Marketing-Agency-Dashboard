// The 90-day roadmap: a client's checkup answers in, a scored picture of
// where they stand and a three-phase plan out.
//
// "Make a plan on what areas we need to optimise based on if they do or do
// not have the basic stuff set up... so we can get a 90 day roadmap for each
// client that is beautifully designed into a PDF... the best 90 day roadmap
// for that business to grow in all marketing aspects." (2026-12-04)
//
// HOW IT DECIDES.
//
// 1. Twelve areas are scored 0 to 100 from the checkup answers
//    (src/lib/marketingCheckup.js) and the review numbers on the form. An
//    area nobody answered has no score; it is never guessed.
// 2. Every gap becomes a step. Each step says what we do, what the client
//    does, and how anybody can tell it is done.
// 3. The order is the argument. CATCH EVERY LEAD comes first (the phone,
//    the missed call, the five-minute reply, the follow-up), because every
//    dollar spent bringing people in is wasted on a call nobody answers.
//    GET FOUND is second (Google profile, reviews, Local Services Ads, the
//    website, search). SCALE WHAT WORKS is third (budget behind the winners,
//    past customers, the next towns over, offline). Inside a phase the
//    bigger, cheaper step goes first, and what the client said they want
//    most is pulled forward. A phase holds six steps; the rest move on.
// 4. A step outside the client's plan is still on the roadmap, marked as an
//    add-on, so the roadmap is the whole picture and nobody is promised
//    work they are not paying for.
//
// THE NUMBERS IT QUOTES are in EVIDENCE below, each with where it came from.
// They were read from search results on 2026-12-04, not from the opened
// pages, so check one against its link before leaning on it. A step never
// needs its number: take a line out of EVIDENCE and the step still reads.
//
// REVIEWS: every customer is asked. The roadmap never promises to send only
// the happy ones to Google ("review gating"); Google's rules and the FTC's
// forbid it, and a profile can lose its reviews over it.
//
// Pure: scripts/check-roadmap.mjs runs it, and the PDF (roadmapPdf.js) and
// the panel on the client page draw the same object.

import { CHECKUP, checkupProgress, cleanCheckup } from './marketingCheckup.js'
import { onFoundation, tierOf } from './clientTiers.js'

/** What we promise to aim for, in leads a week ("our standard is 5-7 leads per week at least"). */
export const LEAD_STANDARD = '5 to 7'

/** How many steps a phase holds before the rest move to the next one. */
export const PHASE_SIZE = 6

/** The facts a step can quote. Each one names its source; the PDF lists the ones it used. */
export const EVIDENCE = {
  gbp_complete: { text: 'Google says people are 2.7 times more likely to see a business as reputable when its profile is complete, and 70 percent more likely to visit it.', source: 'Google Business Profile Help', url: 'https://support.google.com/business/answer/10515606' },
  local_rank: { text: 'Google ranks local results on relevance, distance and prominence, and says more reviews and positive ratings can help.', source: 'Google Business Profile Help', url: 'https://support.google.com/business/answer/7091' },
  photos: { text: 'Google says businesses that add photos get 42 percent more requests for directions and 35 percent more clicks to their website.', source: 'Google Business Profile best practices', url: 'https://services.google.com/fh/files/helpcenter/services_gbp_best_practices_playbook_2026.pdf' },
  reviews_bar: { text: '68 percent of people only use a business with 4 stars or more, and 47 percent will not use one with fewer than 20 reviews.', source: 'BrightLocal Local Consumer Review Survey 2026', url: 'https://www.brightlocal.com/research/local-consumer-review-survey/' },
  reviews_fresh: { text: '74 percent of people want to see reviews from the last three months.', source: 'BrightLocal Local Consumer Review Survey 2026', url: 'https://www.brightlocal.com/research/local-consumer-review-survey/' },
  speed: { text: 'Companies that reach a new lead within an hour are nearly seven times as likely to qualify it as those that take longer.', source: 'Harvard Business Review, 2011', url: 'https://hbr.org/2011/03/the-short-life-of-online-sales-leads' },
  lsa_rank: { text: 'Google ranks Local Services Ads on your rating, your number of reviews and how fast you respond, and says missed calls can count against you.', source: 'Google Local Services Help', url: 'https://support.google.com/localservices/answer/7527305' },
  mobile_speed: { text: 'Google found 53 percent of mobile visits are likely to be abandoned when a page takes longer than 3 seconds to load.', source: 'Google, 2016', url: 'https://blog.google/products/admanager/the-need-for-mobile-speed/' },
  retention: { text: 'Bain found that a 5 percent rise in customer retention lifts profit by more than 25 percent.', source: 'Bain & Company', url: 'https://media.bain.com/Images/MM_Loyalty_prescription_cutting_costs.pdf' },
}

/**
 * The twelve areas, in the order they are shown, and how much each counts
 * toward the overall score (the weights add up to 100). `service` is what
 * the agency sells that covers it (PLAN_COVERS).
 */
export const AREAS = [
  { key: 'response', name: 'Phone and lead response', weight: 14, service: 'crm' },
  { key: 'followup', name: 'Lead follow-up', weight: 10, service: 'crm' },
  { key: 'reviews', name: 'Reviews', weight: 12, service: 'reviews' },
  { key: 'gbp', name: 'Google Business Profile', weight: 12, service: 'gbp' },
  { key: 'website', name: 'Website', weight: 10, service: 'website' },
  { key: 'seo', name: 'Local SEO', weight: 7, service: 'seo' },
  { key: 'lsa', name: 'Local Services Ads', weight: 8, service: 'lsa' },
  { key: 'search', name: 'Google Search ads', weight: 4, service: 'search' },
  { key: 'meta', name: 'Facebook and Instagram ads', weight: 8, service: 'meta' },
  { key: 'content', name: 'Photos, video and social', weight: 5, service: 'content' },
  { key: 'customers', name: 'Past customers', weight: 7, service: 'past' },
  { key: 'print', name: 'Offline and print', weight: 3, service: 'print' },
]
const AREA = Object.fromEntries(AREAS.map((a) => [a.key, a]))

/** The words for a score. */
export const LEVELS = {
  unknown: { label: 'Not answered', tone: 'dim' },
  missing: { label: 'Fix first', tone: 'danger' },
  weak: { label: 'Needs work', tone: 'warning' },
  solid: { label: 'Solid', tone: 'success' },
  strong: { label: 'Strong', tone: 'success' },
}
export function levelOf(score) {
  if (score === null || score === undefined) return 'unknown'
  if (score < 35) return 'missing'
  if (score < 70) return 'weak'
  if (score < 90) return 'solid'
  return 'strong'
}

/**
 * What each plan covers. A step whose service is not on the client's plan is
 * marked an add-on. Every plan includes the CRM build. A client whose plan
 * is not known gets no marks at all.
 */
export const PLAN_COVERS = {
  foundation: ['crm', 'website', 'seo', 'gbp', 'reviews', 'past', 'lsa'],
  1: ['crm', 'meta', 'content'],
  2: ['crm', 'meta', 'content', 'search', 'lsa', 'gbp', 'reviews', 'past'],
  3: ['crm', 'meta', 'content', 'search', 'lsa', 'gbp', 'reviews', 'past'],
}

/** The services a client's plan covers, or null when the plan is not known. */
export function planCovers(client) {
  if (!client) return null
  if (onFoundation(client)) return PLAN_COVERS.foundation
  return PLAN_COVERS[tierOf(client).tier] || null
}

export const PHASES = [
  { key: 1, name: 'Catch every lead', from: 1, to: 30, goal: 'Before we send more people your way, make sure none of them slip through.' },
  { key: 2, name: 'Get found', from: 31, to: 60, goal: 'With the leaks closed, show up everywhere your customers look.' },
  { key: 3, name: 'Scale what works', from: 61, to: 90, goal: 'Put more behind what the numbers say is working, and bring old customers back.' },
]

// ------------------------------------------------------------------ helpers

const text = (v) => String(v ?? '').trim()
const firstNumber = (v) => {
  const m = text(v).replace(/,/g, '').match(/\d+(\.\d+)?/)
  return m ? Number(m[0]) : null
}
/** The first line of a typed answer, cut to a length that fits a sentence. */
const short = (v, max = 70) => {
  const line = text(v).split(/[\n.;]/)[0].trim()
  return line.length > max ? `${line.slice(0, max - 1).trim()}…` : line
}
const list = (items) => (items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`)
const dollars = (n) => `$${Math.round(n).toLocaleString('en-US')}`

/** Points earned over points possible, across the parts that were answered. null when none were. */
function scoreOf(parts) {
  const answered = parts.filter((p) => p && p[0] !== null && p[0] !== undefined)
  if (!answered.length) return null
  const got = answered.reduce((n, p) => n + p[0], 0)
  const max = answered.reduce((n, p) => n + p[1], 0)
  return Math.round((got / max) * 100)
}
const pick = (answer, table) => (answer in table ? table[answer] : null)

const SITE_FEATURES = [
  ['call', 'a tap-to-call button', 9],
  ['form', 'a quote form', 9],
  ['reviews', 'your reviews', 6],
  ['photos', 'photos of your own jobs', 6],
  ['services', 'a page for each service', 6],
  ['cities', 'a page for each city', 4],
  ['booking', 'online booking', 3],
  ['chat', 'a text or chat box', 2],
]

/** The next review count worth aiming for. */
export function reviewTarget(count) {
  const n = Number(count) || 0
  for (const step of [25, 50, 75, 100, 150, 200]) if (n < step - 4) return step
  return Math.ceil((n + 30) / 50) * 50
}

// ------------------------------------------------------------------ scoring

/** Every area's score and what was found, from the answers. */
function scoreAreas(a, intake) {
  const count = firstNumber(intake?.reviews_count)
  const rating = firstNumber(intake?.reviews_star_rating)
  const hasSite = a.site === 'good' || a.site === 'dated'
  const siteHas = a.site_has || []
  const missingOnSite = hasSite && a.site_has ? SITE_FEATURES.filter(([k]) => !siteHas.includes(k)) : []
  const out = {}

  // Phone and lead response
  {
    const said = []
    if (a.missed_call) said.push({ auto: 'Missed calls get a text back automatically.', callback: 'Missed calls wait for a call back.', voicemail: 'Missed calls go to voicemail.', nothing: 'Nothing happens when a call is missed.' }[a.missed_call])
    if (a.reply_speed) said.push({ five: 'New leads hear back within 5 minutes.', hour: 'New leads hear back within the hour.', day: 'New leads wait until later the same day.', later: 'New leads wait a day or more.' }[a.reply_speed])
    if (a.phone_line === 'personal') said.push('The business runs on a personal cell.')
    if (a.inbox === 'many') said.push('Messages are spread across several apps.')
    out.response = {
      score: scoreOf([
        [pick(a.phone_line, { business: 20, personal: 5 }), 20],
        [pick(a.missed_call, { auto: 30, callback: 12, voicemail: 5, nothing: 0 }), 30],
        [pick(a.reply_speed, { five: 30, hour: 18, day: 8, later: 0 }), 30],
        [pick(a.inbox, { one: 20, many: 5 }), 20],
        [pick(a.after_hours, { live: 10, auto: 8, voicemail: 0 }), 10],
      ]),
      finding: said.slice(0, 2).join(' '),
    }
  }

  // Lead follow-up
  {
    const said = []
    if (a.follow_up) said.push({ auto: 'Leads who do not book are followed up automatically.', manual: 'Follow-up happens by hand, when somebody remembers.', none: 'A lead who does not book never hears from you again.' }[a.follow_up])
    if (a.estimate_chase && a.estimate_chase !== 'auto') said.push(a.estimate_chase === 'none' ? 'Open estimates are not chased.' : 'Open estimates are chased by hand.')
    else if (a.crm) said.push({ software: 'Customers and jobs live in job software.', sheet: 'Customers and jobs live in a spreadsheet.', paper: 'Customers and jobs live on paper.' }[a.crm])
    out.followup = {
      score: scoreOf([
        [pick(a.follow_up, { auto: 50, manual: 20, none: 0 }), 50],
        [pick(a.estimate_chase, { auto: 20, manual: 8, none: 0 }), 20],
        [pick(a.crm, { software: 30, sheet: 14, paper: 0 }), 30],
      ]),
      finding: said.join(' '),
    }
  }

  // Reviews
  {
    const said = []
    if (count !== null && rating !== null) said.push(`${count} Google reviews at ${rating} stars.`)
    else if (count !== null) said.push(`${count} Google reviews.`)
    if (a.review_ask) said.push({ auto: 'A request goes out after every job.', manual: 'Review links are sent by hand.', verbal: 'Customers are asked in person, sometimes.', none: 'Nobody is asked for a review.' }[a.review_ask])
    out.reviews = {
      score: scoreOf([
        [count === null ? null : count >= 100 ? 40 : count >= 50 ? 32 : count >= 25 ? 22 : count >= 10 ? 12 : 0, 40],
        [rating === null ? null : rating >= 4.8 ? 20 : rating >= 4.5 ? 15 : rating >= 4 ? 8 : 0, 20],
        [pick(a.review_ask, { auto: 30, manual: 18, verbal: 8, none: 0 }), 30],
        [pick(a.review_reply, { all: 10, some: 5, none: 0 }), 10],
      ]),
      finding: said.join(' '),
      count,
      rating,
    }
  }

  // Google Business Profile
  {
    const have = a.gbp === 'yes_access' || a.gbp === 'yes_locked'
    const said = []
    if (a.gbp) said.push({ yes_access: 'Claimed, and in your hands.', yes_locked: 'There is a profile, but nobody can get into it.', unsure: 'Not sure there is a profile at all.', no: 'No profile, so the business is not on Google Maps.' }[a.gbp])
    if (have && a.maps_rank) said.push({ yes: 'Showing in the top 3 on the map.', sometimes: 'In the top 3 on the map some of the time.', no: 'Not in the top 3 on the map.', unsure: 'Nobody has checked where it ranks.' }[a.maps_rank])
    else if (have && a.gbp_upkeep === 'never') said.push('Nothing new has gone on it.')
    out.gbp = {
      score: scoreOf([
        [pick(a.gbp, { yes_access: 55, yes_locked: 28, unsure: 8, no: 0 }), 55],
        [have ? pick(a.gbp_upkeep, { often: 20, rare: 8, never: 0 }) : null, 20],
        [have ? pick(a.maps_rank, { yes: 25, sometimes: 12, no: 0, unsure: 4 }) : null, 25],
      ]),
      finding: said.join(' '),
    }
  }

  // Website
  {
    const said = []
    if (a.site) said.push({ good: 'A website you are happy with.', dated: 'A website you are not proud of.', social: 'A Facebook page is standing in for a website.', none: 'No website, so ads and searches have nowhere to send people.' }[a.site])
    if (missingOnSite.length) said.push(`Missing ${list(missingOnSite.slice(0, 3).map(([, label]) => label))}.`)
    else if (hasSite && a.site_tracking === 'no') said.push('Nobody knows how many calls it brings in.')
    out.website = {
      score: scoreOf([
        [pick(a.site, { good: 40, dated: 20, social: 4, none: 0 }), 40],
        [hasSite && a.site_has ? SITE_FEATURES.filter(([k]) => siteHas.includes(k)).reduce((n, [, , pts]) => n + pts, 0) : null, 45],
        [hasSite ? pick(a.site_tracking, { yes: 15, rough: 7, no: 0 }) : null, 15],
      ]),
      finding: said.join(' '),
      missing: missingOnSite.map(([k]) => k),
    }
  }

  // Local SEO
  {
    const said = []
    if (a.seo) said.push({ now: 'Someone is working on it now.', past: 'Done in the past, nothing since.', never: 'None has been done.', unsure: 'Not sure any has been done.' }[a.seo])
    if (hasSite && a.site_has && !siteHas.includes('services')) said.push('The site has no page for each service.')
    out.seo = {
      score: scoreOf([
        [pick(a.seo, { now: 45, past: 20, never: 0, unsure: 5 }), 45],
        [pick(a.maps_rank, { yes: 30, sometimes: 15, no: 0, unsure: 4 }), 30],
        [hasSite && a.site_has ? (siteHas.includes('services') ? 15 : 0) + (siteHas.includes('cities') ? 10 : 0) : null, 25],
      ]),
      finding: said.join(' '),
    }
  }

  // Local Services Ads
  out.lsa = {
    score: scoreOf([[pick(a.lsa, { running: 100, paused: 55, pending: 45, none: 8, unsure: 0 }), 100]]),
    finding: a.lsa ? { running: 'Running.', paused: 'Set up, but switched off.', pending: 'Applied, waiting on Google.', none: 'Not set up. The very top of Google is going to someone else.', unsure: 'Not set up. The very top of Google is going to someone else.' }[a.lsa] : '',
  }

  // Google Search ads
  out.search = {
    score: scoreOf([[pick(a.google_ads, { running: 100, stopped: 35, never: 10 }), 100]]),
    finding: a.google_ads ? { running: 'Running.', stopped: 'Tried before, then stopped.', never: 'Never run.' }[a.google_ads] : '',
  }

  // Facebook and Instagram ads
  out.meta = {
    score: scoreOf([
      [pick(a.meta_ads, { running: 85, boost: 35, stopped: 25, never: 8 }), 85],
      [a.meta_ads === 'running' ? pick(a.content, { lots: 15, some: 8, few: 0 }) : null, 15],
    ]),
    finding: a.meta_ads ? { running: 'Running now.', boost: 'Boosted posts only, which is not a campaign.', stopped: 'Tried before, then stopped.', never: 'Never run.' }[a.meta_ads] : '',
  }

  // Photos, video and social
  {
    const said = []
    if (a.content) said.push({ lots: 'Plenty of job photos, with more every week.', some: 'Some job photos.', few: 'Hardly any photos of your own work.' }[a.content])
    if (a.on_camera) said.push({ yes: 'Happy to go on camera.', maybe: 'Might go on camera.', no: 'Nobody will go on camera.' }[a.on_camera])
    const social = a.socials || null
    out.content = {
      score: scoreOf([
        [pick(a.content, { lots: 55, some: 30, few: 5 }), 55],
        [pick(a.on_camera, { yes: 20, maybe: 10, no: 0 }), 20],
        [social ? (social.includes('facebook') ? 13 : 0) + (social.includes('instagram') ? 12 : 0) : null, 25],
      ]),
      finding: said.join(' '),
    }
  }

  // Past customers
  {
    const size = { big: 'more than 500', mid: '100 to 500', small: 'under 100' }[a.past_list]
    let finding = ''
    if (a.past_list === 'none') finding = 'No list of past customers yet.'
    else if (size) finding = `A list of ${size} past customers${{ monthly: ' who hear from you every month.', yearly: ' who hear from you a few times a year.', never: ' who never hear from you.' }[a.past_touch] || '.'}`
    out.customers = {
      score: scoreOf([
        [pick(a.past_list, { big: 45, mid: 36, small: 22, none: 0 }), 45],
        [a.past_list && a.past_list !== 'none' ? pick(a.past_touch, { monthly: 55, yearly: 22, never: 0 }) : a.past_list === 'none' ? 0 : null, 55],
      ]),
      finding,
    }
  }

  // Offline and print
  {
    const used = (a.print || []).filter((k) => k !== 'none')
    const names = { wraps: 'wrapped trucks', signs: 'yard signs', hangers: 'door hangers', mail: 'mailers', cards: 'business cards', shirts: 'shirts' }
    const pts = { wraps: 35, signs: 22, hangers: 15, mail: 13, cards: 10, shirts: 5 }
    out.print = {
      score: a.print ? Math.min(100, used.reduce((n, k) => n + pts[k], 0)) : null,
      finding: !a.print ? '' : used.length ? `Using ${list(used.slice(0, 3).map((k) => names[k]))}.` : 'Nothing offline yet.',
    }
  }

  return AREAS.map((area) => {
    const got = out[area.key]
    return { ...area, ...got, level: levelOf(got.score), levelLabel: LEVELS[levelOf(got.score)].label }
  })
}

// ------------------------------------------------------------------ the steps

/** What the client said they want most pulls these areas forward. */
const GOAL_PULL = {
  leads: ['meta', 'lsa', 'search'],
  quality: ['followup', 'search', 'lsa'],
  found: ['gbp', 'seo', 'lsa', 'reviews'],
  reviews: ['reviews', 'gbp'],
  slow: ['customers', 'meta'],
  leaks: ['response', 'followup'],
}

/** Every step the answers call for, before they are ordered and fitted to phases. */
function stepsFor(a, intake, areas, covers) {
  const by = Object.fromEntries(areas.map((x) => [x.key, x]))
  const has = (service) => !covers || covers.includes(service)
  const steps = []
  const add = (step) => steps.push({ effort: 2, ...step })

  const job = short(intake?.most_profitable_service, 48) || 'the job you want most'
  const base = short(intake?.service_area, 40)
  const radius = firstNumber(intake?.service_radius_miles)
  const where = base ? `${radius ? `within ${radius} miles of ` : 'around '}${base}` : 'across your service area'
  const trade = short(intake?.industry_trade, 30).toLowerCase()
  const cities = short(intake?.target_cities, 60)
  const count = by.reviews.count
  const hasSite = a.site === 'good' || a.site === 'dated'
  const haveGbp = a.gbp === 'yes_access' || a.gbp === 'yes_locked'
  const noOffer = !text(intake?.current_offers_guarantees)

  // ---------------------------------------------- 1. Catch every lead
  // The lead desk: the number, the inbox, the board and the tracking are one
  // piece of work in the first fortnight, so they are one step, and it says
  // only the parts this business is missing. Tracking is always in it.
  {
    const parts = []
    const yours = []
    if (a.phone_line === 'personal') {
      parts.push('a local business number that rings the phones you choose')
      yours.push('Tell us the area code you want.')
    }
    if (a.inbox === 'many') {
      parts.push('one inbox for calls, texts, Facebook, Instagram and website forms')
      yours.push('Put the app on every phone that answers leads.')
    }
    if (a.crm && a.crm !== 'software') {
      parts.push('a board every lead lands on, from New to Won')
      yours.push('Mark each lead won or lost.')
    }
    const names = [a.phone_line === 'personal' && 'one number', a.inbox === 'many' && 'one inbox', a.crm && a.crm !== 'software' && 'one board'].filter(Boolean)
    add({
      id: 'lead_desk',
      phase: 1,
      area: parts.length ? 'response' : 'tracking',
      areaName: parts.length ? '' : 'Tracking',
      service: 'crm',
      impact: parts.length ? 4 : 3,
      effort: 1,
      always: true,
      title: names.length ? `Set up ${list(names)} for every lead` : 'Measure every call and every form',
      us: `${parts.length ? `Set up ${list(parts)}. ` : ''}Every call and form is tracked to its source, on a live dashboard and a weekly report.`,
      you: yours.slice(0, 2).join(' '),
      done: 'Every lead shows where it came from, and nothing arrives anywhere you are not looking.',
    })
  }

  if (a.missed_call && a.missed_call !== 'auto')
    add({
      id: 'missed_call',
      phase: 1,
      area: 'response',
      service: 'crm',
      impact: 5,
      effort: 1,
      title: 'Turn on missed call text back',
      why: 'A caller who gets no answer calls the next name on the list. A text inside a minute keeps them talking to you.',
      us: `Any call you cannot pick up gets a text within seconds asking how you can help${a.after_hours === 'voicemail' ? ', nights and weekends included' : ''}. Their reply lands in your inbox.`,
      done: 'A test call nobody answers gets a text back in under a minute.',
    })
  else if (a.after_hours === 'voicemail')
    add({ id: 'after_hours', phase: 1, area: 'response', service: 'crm', impact: 3, effort: 1, title: 'Answer nights and weekends', us: 'After-hours callers get a text straight away that takes down what they need and when they want you, ready for the morning.', done: 'A test call at 8pm gets a text back and shows in your inbox.' })

  if (a.reply_speed && a.reply_speed !== 'five')
    add({ id: 'speed', phase: 1, area: 'response', service: 'crm', impact: 5, effort: 1, title: 'Reply to every new lead inside 5 minutes', evidence: 'speed', us: 'Every new lead gets a text and an email the second it arrives, and whoever answers leads gets an alert on their phone.', you: 'Call new leads back within 5 minutes in working hours.', done: 'First reply inside 5 minutes, shown on your weekly report.' })

  if (a.follow_up && a.follow_up !== 'auto')
    add({ id: 'follow_up', phase: 1, area: 'followup', service: 'crm', impact: 5, title: 'Follow up automatically until they answer', why: 'Most people do not book on the first try. The business that keeps asking, politely, gets the job.', us: 'Every lead who has not booked gets texts, emails and a call reminder for you, spread over two weeks, and it stops the moment they answer.', done: 'No open lead sits for more than a day without a touch.' })

  if (a.gbp === 'no' || a.gbp === 'unsure')
    add({ id: 'gbp_claim', phase: 1, area: 'gbp', service: 'gbp', impact: 5, title: 'Create and verify your Google Business Profile', evidence: 'gbp_complete', us: 'Build the profile with the right categories, services, hours and service area, and walk you through verifying it.', you: 'Do the short video check Google asks for. It takes about ten minutes.', done: 'The profile is verified and shows when someone searches your name.' })
  else if (a.gbp === 'yes_locked')
    add({ id: 'gbp_claim', phase: 1, area: 'gbp', service: 'gbp', impact: 5, title: 'Get back into your Google Business Profile', us: 'Find who holds the profile and file the ownership request with Google.', you: 'Approve the request when Google emails you, or point us to whoever set it up.', done: 'You own the profile and we manage it.' })

  if (a.review_ask && a.review_ask !== 'auto')
    add({ id: 'review_ask', phase: 1, area: 'reviews', service: 'crm', impact: 4, effort: 1, title: 'Ask every customer for a review, automatically', evidence: 'reviews_fresh', us: 'A text with your Google review link goes out after every finished job. Every customer is asked, and each one also gets a direct line to you if something was not right.', you: 'Mark the job finished, or send us the week’s finished jobs.', done: 'Every finished job gets its request within a day.' })

  if (hasSite && by.website.missing?.some((k) => k === 'call' || k === 'form'))
    add({ id: 'site_quick', phase: 1, area: 'website', service: 'website', impact: 4, effort: 1, title: `Add ${list(by.website.missing.filter((k) => k === 'call' || k === 'form').map((k) => (k === 'call' ? 'tap-to-call' : 'a quote form')))} to your website`, us: 'Put it at the top of every page, where a thumb reaches it, and send what comes in straight to your inbox.', you: a.accounts && !a.accounts.includes('domain') ? 'Help us reach whoever can log in to the website.' : 'Add us to the website with the link we send.', done: 'A test from a phone reaches you in one tap.' })

  if (a.meta_ads && a.meta_ads !== 'running')
    add({ id: 'meta_launch', phase: 1, area: 'meta', service: 'meta', impact: 5, title: 'Launch your Facebook and Instagram ads', us: `Build your first campaign around ${job}, ${where}: three to five ads from your own job photos and a short lead form.${noOffer ? ' We bring three offers that fit your trade and write your pick into every ad.' : ''}`, you: noOffer ? 'Pick the offer you are happy to honour, and approve the ads from the link we send.' : 'Approve the ads from the link we send.', done: 'Ads live, and the first leads in your inbox.' })
  else if (a.meta_ads === 'running')
    add({ id: 'meta_launch', phase: 1, area: 'meta', service: 'meta', impact: 4, title: 'Rebuild your Facebook and Instagram ads around what works', us: `Go through what is running, keep what brings leads at a fair price, and rebuild the rest around ${job}.`, you: 'Add us to your ad account, and approve the new ads.', done: 'Every ad running has a reason to be, and a cost per lead beside it.' })

  if (a.content && a.content !== 'lots')
    add({ id: 'content', phase: 1, area: 'content', service: 'content', impact: 3, effort: 1, title: 'Start a photo habit on every job', evidence: 'photos', us: 'Send the crew a one-page shot list, and turn the best of what comes back into ads and posts.', you: 'Five photos or one short video on every job: before, during, after, and the crew. Drop them in your shared folder.', done: 'Twenty new photos or clips in the folder every month.' })

  // ---------------------------------------------- 2. Get found
  if (a.estimate_chase && a.estimate_chase !== 'auto')
    add({ id: 'estimates', phase: 2, area: 'followup', service: 'crm', impact: 4, effort: 1, title: 'Chase every open estimate', why: 'An estimate with no answer is the warmest lead you have. They already wanted the work.', us: 'Every estimate without a yes gets a reminder at 2, 5 and 10 days, and the big ones get a call reminder for you.', you: 'Mark each estimate sent, won or lost.', done: 'No open estimate older than two weeks without a follow-up.' })

  if (a.call_booking === 'low' || a.call_booking === 'unsure')
    add({ id: 'calls', phase: 2, area: 'response', service: 'crm', impact: 4, effort: 1, title: 'Book more of the calls you already get', why: 'A lead that calls and does not get booked cost the same as one that did.', us: 'Record the calls on your business number, with the notice your state asks for, listen to ten a month with you, and write a one-page script for whoever answers.', you: 'Twenty minutes a month to listen with us.', done: 'Eight of every ten calls from new customers end with a booking.' })

  if (a.gbp && (by.gbp.score ?? 100) < 90)
    add({ id: 'gbp_tune', phase: 2, area: 'gbp', service: 'gbp', impact: 5, title: 'Tune your Google Business Profile to rank', evidence: haveGbp ? 'gbp_complete' : 'local_rank', us: `Set the right main category and every other one that fits, list each service with its own description, set your service area and hours, and post a job photo and an update every week.`, you: 'Keep the photos coming.', done: 'The profile is complete, every service is listed, and something new goes up each week.' })

  if (a.review_ask && (count === null || count < 100 || (by.reviews.rating !== null && by.reviews.rating < 4.5) || a.review_reply !== 'all')) {
    const target = reviewTarget(count)
    add({ id: 'review_push', phase: 2, area: 'reviews', service: 'reviews', impact: 5, title: `Reach ${target} Google reviews`, evidence: 'reviews_bar', us: `Ask your customers from the last twelve months for a review, a few at a time so it looks like what it is, and reply to every review within two days.`, you: a.past_list === 'none' ? 'Ask in person at the end of every job.' : 'Send us your customer list, and ask in person at the end of every job.', done: `${target} reviews at 4.7 stars or better, and every one answered.` })
  }

  if (a.lsa === 'none' || a.lsa === 'unsure' || a.lsa === 'pending')
    add({ id: 'lsa', phase: 2, area: 'lsa', service: 'lsa', impact: 4, title: 'Get on Local Services Ads', evidence: 'lsa_rank', us: 'Apply for you and see the checks through: licence, insurance and background. Then set your job types, your area, your hours and a weekly budget.', you: 'Upload your licence and proof of insurance, and do the background check Google emails you.', done: 'Approved, taking leads, and every lead answered live.' })
  else if (a.lsa === 'paused')
    add({ id: 'lsa', phase: 2, area: 'lsa', service: 'lsa', impact: 4, effort: 1, title: 'Switch Local Services Ads back on, tuned', evidence: 'lsa_rank', us: 'Tighten the job types and the area to the work you want, set a weekly budget, and dispute the leads that were never real.', you: 'Answer every Local Services call live. Google watches it.', done: 'Leads coming in at a cost you are happy with.' })
  else if (a.lsa === 'running')
    add({ id: 'lsa', phase: 2, area: 'lsa', service: 'lsa', impact: 3, effort: 1, title: 'Get more from your Local Services Ads', evidence: 'lsa_rank', us: 'Dispute every junk lead, tighten the job types to the work you want, and raise the budget in the weeks it pays.', you: 'Answer every Local Services call live. Google watches it.', done: 'Cost per booked job from Local Services on your report.' })

  if (a.site === 'none' || a.site === 'social')
    add({ id: 'site_build', phase: 2, area: 'website', service: 'website', impact: 5, effort: 3, title: 'Build a website that turns visitors into calls', evidence: 'mobile_speed', us: 'A page for each service, your own photos and reviews, a tap-to-call button on every screen and a short quote form. Built to load in under 3 seconds on a phone.', you: 'Send photos, and read each page once before it goes live.', done: 'Live, and its calls and forms show on your dashboard.' })
  else if (a.site === 'dated')
    add({ id: 'site_build', phase: 2, area: 'website', service: 'website', impact: 4, effort: 3, title: 'Rebuild your website around getting the call', evidence: 'mobile_speed', us: 'Keep what is true, lose what is dated: a page for each service, your own photos and reviews, tap-to-call on every screen, and a load time under 3 seconds on a phone.', you: 'Read each page once before it goes live.', done: 'Live, and its calls and forms show on your dashboard.' })
  else if (a.site === 'good' && by.website.missing?.filter((k) => ['reviews', 'photos', 'services'].includes(k)).length)
    add({ id: 'site_build', phase: 2, area: 'website', service: 'website', impact: 3, title: 'Tighten your website', us: `Add ${list(SITE_FEATURES.filter(([k]) => ['reviews', 'photos', 'services'].includes(k) && by.website.missing.includes(k)).map(([, label]) => label))}, and check it loads fast on a phone.`, done: 'The changes are live and tracked.' })

  if (a.seo && (a.seo !== 'now' || a.maps_rank === 'no'))
    add({ id: 'seo', phase: 2, area: 'seo', service: 'seo', impact: 4, effort: 3, title: 'Lay the local SEO groundwork', evidence: 'local_rank', us: `Make your name, address and phone match on every directory that counts${a.listings && !a.listings.includes('none') && a.listings.length < 4 ? ', claim the listings you are not on yet,' : ''} give each core service a page that says what you do and where, and track your ten most valuable searches.`, done: 'Listings match, service pages are live, and your rankings are on a chart.' })

  if (a.google_ads && a.google_ads !== 'running')
    add({ id: 'search', phase: 2, area: 'search', service: 'search', impact: 4, title: 'Launch Google Search ads for people ready to book', us: `Campaigns on the searches worth the most to you${trade ? ` (${trade} near me, emergency calls)` : ''}, with the junk searches blocked and a number to call on every ad.`, done: 'Ads live, every call tracked, and the search terms read every week.' })
  else if (a.google_ads === 'running')
    add({ id: 'search', phase: 2, area: 'search', service: 'search', impact: 3, title: 'Clean up your Google Search ads', us: 'Read the last 90 days of search terms, block what was never a customer, and move the budget to the searches that booked jobs.', you: 'Add us to your Google Ads account.', done: 'Money going only to searches that have brought a call.' })

  if (a.meta_ads)
    add({ id: 'meta_tune', phase: 2, area: 'meta', service: 'meta', impact: 4, title: 'Find your winning ads', us: 'New angles and offers every two weeks. What costs too much per lead is switched off, and the budget goes to what works. People who looked but did not call see you again.', you: 'Tell us which leads were good. It takes two minutes a week.', done: `Cost per lead falling, and ${LEAD_STANDARD} leads a week or better.` })

  if ((a.on_camera === 'yes' || a.on_camera === 'maybe') && has('content'))
    add({ id: 'video', phase: 2, area: 'content', service: 'content', impact: 3, title: 'Put a face on the business', us: 'Write three short videos for you: who you are, a job from start to finish, and a customer story. You film on a phone, we edit.', you: 'An hour with your phone and the scripts.', done: 'Three videos running as ads and on your profiles.' })

  // ---------------------------------------------- 3. Scale what works
  if (a.past_list && a.past_list !== 'none' && a.past_touch !== 'monthly') {
    const big = a.past_list === 'big' || a.past_list === 'mid'
    add({ id: 'past', phase: big ? 2 : 3, area: 'customers', service: 'past', impact: big ? 5 : 3, effort: 1, title: 'Wake up your past customers', evidence: 'retention', us: `Load your list into the CRM and send a text and an email with a reason to book now${short(intake?.busy_season, 40) ? ', timed for your slow season' : ''}. One campaign a month after that.`, you: 'Export your customers: name, phone, email and last job.', done: 'The first campaign is out and the jobs it booked are counted.' })
  } else if (a.past_list === 'none')
    add({ id: 'past', phase: 3, area: 'customers', service: 'past', impact: 2, effort: 1, title: 'Start your customer list', us: 'Every lead and every finished job is saved in your CRM from day one, so in 90 days you have a list worth writing to.', done: 'Everyone you have worked for since the start is on the list, with a phone number.' })

  if (a.meta_ads || a.lsa || a.google_ads)
    add({ id: 'scale', phase: 3, area: 'meta', areaName: 'Ad budget', service: 'meta', impact: 4, effort: 1, title: 'Put more behind what is working', us: 'Sit down with 60 days of numbers: cost per lead and booked jobs, by source. The best one gets more, 20 percent at a time, and the worst gets cut.', you: 'Tell us which leads turned into paid jobs.', done: 'The budget is set by what a booked job costs, not by a guess.' })

  if (hasSite || a.site === 'none' || a.site === 'social') {
    if (!(a.site_has || []).includes('cities'))
      add({ id: 'cities', phase: 3, area: 'seo', service: 'seo', impact: 3, title: 'Go after the next towns over', us: `A page for each town you want more work in${cities ? ` (${cities})` : ''}, with Google posts aimed at each one.`, done: 'A page live for each target town, and its ranking on the chart.' })
  }

  if (a.print && !['signs', 'hangers'].every((k) => a.print.includes(k)))
    add({ id: 'print', phase: 3, area: 'print', service: 'print', impact: 2, title: 'Make every job advertise the next one', us: `Design yard signs and door hangers${a.print.includes('wraps') ? '' : ', and a wrap for the truck,'} with a tracked number and a code to scan, so you can see what they bring in.`, you: 'A sign in every yard you work in, and ten hangers on the doors around it.', done: 'Signs out on every job, and their calls on your dashboard.' })

  if (a.review_ask)
    add({ id: 'referrals', phase: 3, area: 'customers', service: 'crm', impact: 2, effort: 1, title: 'Turn happy customers into referrals', us: 'A thank-you goes out after each finished job with a reason to send a neighbour your way.', you: 'Decide what a referral is worth to you.', done: 'Every finished job gets the ask, and referrals are counted.' })

  add({ id: 'review', phase: 3, area: 'tracking', areaName: 'Review', service: 'crm', impact: 1, effort: 1, always: true, last: true, title: 'Day 90: the numbers, and the next 90', us: 'Go through every number against this roadmap with you, and build the next 90 days from what it shows.', you: 'An hour on a call.', done: 'A new roadmap, built on real numbers.' })

  // What they want most is pulled forward, then the bigger, cheaper step first.
  const pull = GOAL_PULL[a.top_goal] || []
  for (const s of steps) s.priority = s.impact * 10 - s.effort * 3 + (pull.includes(s.area) ? 7 : 0)
  return steps.map((s) => {
    const area = AREA[s.area]
    const ev = s.evidence ? EVIDENCE[s.evidence] : null
    return {
      ...s,
      areaName: s.areaName || area?.name || '',
      why: s.why || ev?.text || '',
      source: ev?.source || '',
      addon: Boolean(covers) && !has(s.service),
    }
  })
}

/** How many add-on steps a phase shows. The rest are listed apart, so paid-for work is never crowded out. */
export const ADDONS_PER_PHASE = 2

/**
 * Fits the steps to the three phases. The best steps of a phase are picked
 * first: six to a phase, no more than two of them add-ons. A step in the
 * plan that did not fit is carried to the next phase and, after the third,
 * to `later`. An add-on that did not fit goes to `extras`. What is picked is
 * then shown in working order, the order the steps were written in above.
 */
function fitPhases(steps) {
  const indexed = steps.map((s, i) => ({ ...s, seq: i }))
  const best = (x, y) => y.priority - x.priority || x.seq - y.seq
  const phases = []
  const extras = []
  let carried = []
  for (const phase of PHASES) {
    const pinned = indexed.filter((s) => s.phase === phase.key && s.last)
    const queue = [...carried, ...indexed.filter((s) => s.phase === phase.key && !s.last)].sort(best)
    const picked = []
    carried = []
    let addons = 0
    for (const s of queue) {
      const room = picked.length < PHASE_SIZE - pinned.length
      if (s.addon) {
        if (room && addons < ADDONS_PER_PHASE) {
          picked.push(s)
          addons++
        } else extras.push(s)
      } else if (room) picked.push(s)
      else carried.push(s)
    }
    phases.push({ ...phase, steps: [...picked.sort((x, y) => x.seq - y.seq), ...pinned] })
  }
  return { phases, later: carried.sort(best), extras: extras.sort(best) }
}

// ------------------------------------------------------------------ the rest

const JOB_VALUE = { v1: 300, v2: 1200, v3: 5000, v4: 12000 }
const CLOSE_RATE = { low: 0.15, mid: 0.35, good: 0.55, high: 0.75 }

/** What one more lead a week is worth, from their own answers. null without both numbers. */
export function leadMath(a) {
  const value = JOB_VALUE[a.job_value]
  const rate = CLOSE_RATE[a.close_rate]
  if (!value || !rate) return null
  const monthly = Math.round((value * rate * 52) / 12 / 100) * 100
  return {
    monthly,
    text: `Rough math from your own answers, not a promise: at about ${CHECKUP.close_rate.options.find((o) => o.value === a.close_rate).label} out of 10 estimates won and an average job of ${CHECKUP.job_value.options.find((o) => o.value === a.job_value).label.toLowerCase()}, one more lead a week that reaches an estimate is worth about ${dollars(monthly)} a month.`,
  }
}

function targetsFor(a, areas) {
  const reviews = areas.find((x) => x.key === 'reviews')
  const out = []
  out.push({
    label: 'New leads a week',
    from: a.leads_now ? CHECKUP.leads_now.options.find((o) => o.value === a.leads_now).label : 'Not counted',
    to: { l0: `${LEAD_STANDARD} or more`, l3: '7 to 10', l6: '12 or more', l11: 'Up by a quarter', unsure: `${LEAD_STANDARD}, every one counted` }[a.leads_now] || `${LEAD_STANDARD} or more`,
  })
  out.push({ label: 'First reply to a new lead', from: a.reply_speed ? CHECKUP.reply_speed.options.find((o) => o.value === a.reply_speed).label : 'Not known', to: 'Inside 5 minutes' })
  out.push({ label: 'Google reviews', from: reviews.count === null ? 'Not counted' : `${reviews.count}${reviews.rating ? ` at ${reviews.rating}` : ''}`, to: `${reviewTarget(reviews.count)} at 4.7 or better` })
  out.push({ label: 'Missed calls answered by text', from: a.missed_call === 'auto' ? 'All of them' : 'None', to: 'All of them' })
  return out
}

/** What we need from the client to start, built from what they said they can get into. */
function needsFor(a, phases, covers) {
  const has = (service) => !covers || covers.includes(service)
  const used = new Set(phases.flatMap((p) => p.steps).map((s) => s.id))
  const can = a.accounts || null
  const need = []
  const access = (key, name, wanted) => {
    if (!wanted) return
    need.push(can && !can.includes(key) ? `Help us find who can log in to ${name}. You told us you cannot get into it.` : `Add us to ${name}. We send the link; it takes a minute.`)
  }
  access('fb_page', 'your Facebook page', has('meta'))
  access('ad_account', 'your Facebook ad account', has('meta') && (a.meta_ads === 'running' || a.meta_ads === 'stopped' || a.meta_ads === 'boost'))
  access('gbp', 'your Google Business Profile', has('gbp') && (a.gbp === 'yes_access' || a.gbp === 'yes_locked'))
  access('google_ads', 'your Google Ads account', has('search') && (a.google_ads === 'running' || a.google_ads === 'stopped'))
  access('domain', 'your website', (used.has('site_quick') || used.has('site_build') || used.has('seo')) && (a.site === 'good' || a.site === 'dated'))
  if (a.content !== 'lots') need.push('Twenty or more photos of your own jobs in your shared folder.')
  if (used.has('past') && a.past_list !== 'none') need.push('Your customer list as a spreadsheet: name, phone, email, last job.')
  if (used.has('lsa') && a.lsa !== 'running') need.push('Your licence and proof of insurance, for Google.')
  need.push('Two minutes a week telling us which leads became jobs.')
  return need
}

/** Short lines for the team only: where a new offer fits this client. Never printed for the client. */
function openingsFor(a, phases, extras) {
  const out = []
  const addons = [...phases.flatMap((p) => p.steps), ...extras].filter((s) => s.addon)
  if (addons.length) out.push(`${addons.length} ${addons.length === 1 ? 'step is' : 'steps are'} outside their plan: ${list([...new Set(addons.map((s) => s.areaName))])}.`)
  if (a.hiring === 'now' || a.hiring === 'soon') out.push(`Hiring ${a.hiring === 'now' ? 'now' : 'in the next few months'}: a hiring campaign fits.`)
  if (a.after_hours === 'voicemail') out.push('After-hours calls go to voicemail: an answering assistant fits.')
  if (a.membership === 'no' || a.membership === 'quiet') out.push(a.membership === 'no' ? 'No maintenance plan: recurring revenue to build and market.' : 'A maintenance plan almost nobody is on: a campaign to past customers fits.')
  if (a.financing === 'no' && (a.job_value === 'v3' || a.job_value === 'v4')) out.push('Big jobs and no financing: a monthly-payment offer would lift the close rate.')
  if (a.spanish === 'served') out.push('Spanish-speaking customers and someone to answer them: ads in Spanish fit.')
  if (a.spanish === 'unserved') out.push('Customers ask for Spanish and nobody answers in it: a Spanish follow-up sequence would catch them.')
  if ((a.lead_sources || []).includes('lead_sites')) out.push('Buying leads from lead sites: their own leads would cost less and not be shared.')
  if (a.capacity === 'c2' && (a.hiring === 'no' || !a.hiring)) out.push('Room for only 1 or 2 more jobs a week: aim for better jobs, not more of them.')
  return out
}

function headline(score) {
  if (score === null) return 'Not enough answers yet'
  if (score < 40) return 'A lot of room to grow'
  if (score < 60) return 'The basics need building'
  if (score < 80) return 'A solid base, with clear gaps'
  return 'Strong. Time to scale'
}

const pad = (n) => String(n).padStart(2, '0')
const addDays = (iso, days) => {
  const [y, m, d] = iso.split('-').map(Number)
  const t = new Date(Date.UTC(y, m - 1, d + days))
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`
}
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** "Dec 4" from 2026-12-04. */
export const dayLabel = (iso) => `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8, 10))}`

/** How many of the questions a roadmap leans on have to be in before one is built. */
export const ROADMAP_NEEDS = 8

/**
 * The roadmap for one client.
 *
 *   client  the clients row (name, tier, foundation, monthly_fee)
 *   intake  their onboarding_intake row, with `checkup`
 *   start   the first day of the 90, YYYY-MM-DD (today when left out)
 *
 * `ready` is false until enough of the checkup is answered; the areas and
 * the progress still come back, so the page can say what is missing.
 */
export function buildRoadmap({ client = null, intake = null, start = '' } = {}) {
  const a = cleanCheckup(intake?.checkup)
  const progress = checkupProgress(a)
  const covers = planCovers(client)
  const areas = scoreAreas(a, intake)

  const scored = areas.filter((x) => x.score !== null)
  const weight = scored.reduce((n, x) => n + x.weight, 0)
  const score = weight ? Math.round(scored.reduce((n, x) => n + x.score * x.weight, 0) / weight) : null
  const ready = progress.required >= ROADMAP_NEEDS

  const from = /^\d{4}-\d{2}-\d{2}$/.test(start) ? start : new Date().toISOString().slice(0, 10)
  const { phases, later, extras } = ready ? fitPhases(stepsFor(a, intake, areas, covers)) : { phases: PHASES.map((p) => ({ ...p, steps: [] })), later: [], extras: [] }
  const dated = phases.map((p) => ({ ...p, starts: addDays(from, p.from - 1), ends: addDays(from, p.to - 1), dates: `${dayLabel(addDays(from, p.from - 1))} to ${dayLabel(addDays(from, p.to - 1))}` }))
  const used = dated.flatMap((p) => p.steps)

  return {
    ready,
    progress,
    name: text(client?.name) || text(intake?.business_name),
    start: from,
    end: addDays(from, 89),
    score,
    headline: headline(score),
    areas,
    // The three that cost the most: how far short, times how much it counts.
    leaks: scored
      .filter((x) => x.score < 70)
      .sort((x, y) => y.weight * (100 - y.score) - x.weight * (100 - x.score))
      .slice(0, 3),
    strengths: scored.filter((x) => x.score >= 70).sort((x, y) => y.score - x.score),
    phases: dated,
    // In the plan, but more than 90 days holds.
    later,
    // Worth doing, outside the plan, and not on the three phases.
    extras,
    targets: ready ? targetsFor(a, areas) : [],
    math: ready ? leadMath(a) : null,
    needs: ready ? needsFor(a, dated, covers) : [],
    openings: ready ? openingsFor(a, dated, extras) : [],
    sources: [...new Map(used.filter((s) => s.evidence).map((s) => [EVIDENCE[s.evidence].source, EVIDENCE[s.evidence]])).values()],
    planKnown: Boolean(covers),
    goal: a.top_goal ? CHECKUP.top_goal.options.find((o) => o.value === a.top_goal).label : '',
    win: short(intake?.main_goal, 160),
  }
}
