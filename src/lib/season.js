// What a home-services customer is thinking about right now, by trade, by
// climate and by the calendar. Feeds the chat's Refill button, so a batch of
// video scripts written in late September talks about the first cold night in
// Rhode Island and about humidity and hurricane season in Fort Myers.
//
// Pure on purpose: scripts/check-season.mjs imports it.

import { SCRIPT_FRAMEWORK, WORDS_PER_SECOND } from '../../supabase/functions/_shared/scriptStudio.js'

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

/** 'YYYY-MM-DD' or a Date, read as a calendar day (no timezone drift). */
function parts(day) {
  const s = typeof day === 'string' ? day.slice(0, 10) : isoOf(day || new Date())
  const [y, m, d] = s.split('-').map(Number)
  return { y, m, d }
}

function isoOf(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

/** Which trade a free-typed industry is, for picking seasonal angles. */
export function tradeOf(industry = '') {
  const s = String(industry).toLowerCase()
  if (/hvac|heat|cool|air cond|furnace|mechanic/.test(s) && /plumb/.test(s)) return 'hvac_plumbing'
  if (/hvac|heat|cool|air cond|furnace|a\/c|\bac\b|mechanic/.test(s)) return 'hvac'
  if (/plumb|drain|sewer|water heater/.test(s)) return 'plumbing'
  if (/water (treat|test|filt|soft)|softener|well water/.test(s)) return 'water'
  if (/roof|gutter|siding/.test(s)) return 'roofing'
  if (/electric/.test(s)) return 'electrical'
  if (/pressure|power wash|soft wash/.test(s)) return 'washing'
  if (/lawn|landscap|tree|irrigation|sprinkler/.test(s)) return 'lawn'
  if (/pool|spa|hot tub/.test(s)) return 'pool'
  if (/pest|termite|exterminat/.test(s)) return 'pest'
  if (/applian/.test(s)) return 'appliance'
  if (/construct|remodel|contract|kitchen|bath|basement|deck/.test(s)) return 'remodel'
  return 'general'
}

// Markets where winter barely arrives: summer runs long, the cold is a few
// nights, and hurricane season matters.
const HOT = /\b(fl|florida|swfl|miami|tampa|orlando|naples|fort myers|lee county|collier|sarasota|jacksonville|tx|texas|houston|dallas|austin|san antonio|fort worth|az|arizona|phoenix|tucson|scottsdale|nv|nevada|las vegas|la|louisiana|new orleans|baton rouge|ms|mississippi|gulfport|biloxi|al|alabama|mobile|hawaii|palm springs|san diego)\b/i
// In between: real summers, a short winter.
const MIXED = /\b(nc|north carolina|raleigh|charlotte|durham|sc|south carolina|ga|georgia|atlanta|tn|tennessee|nashville|memphis|ok|oklahoma|ar|arkansas|va|virginia|california|ca|los angeles|sacramento|kentucky|ky)\b/i

/** 'hot', 'mixed' or 'cold', from the service area as typed. */
export function climateOf(market = '') {
  const s = String(market)
  if (HOT.test(s)) return 'hot'
  if (MIXED.test(s)) return 'mixed'
  return s.trim() ? 'cold' : 'mixed'
}

// Each climate's year, by month. A hot market (Florida, Texas, Arizona, the
// Gulf) has a five-month summer and a two-month fall: late October in West
// Palm Beach is early fall with the AC still running most days, not summer
// (a batch written on October 30 opened "Third repair this summer"; "the
// season was wrong, it gave me summer when it is mid fall"). Cold and mixed
// markets follow the meteorological seasons.
const SEASON_MONTHS = {
  hot: { winter: [12, 1, 2], spring: [3, 4], summer: [5, 6, 7, 8, 9], fall: [10, 11] },
  mixed: { winter: [12, 1, 2], spring: [3, 4, 5], summer: [6, 7, 8], fall: [9, 10, 11] },
  cold: { winter: [12, 1, 2], spring: [3, 4, 5], summer: [6, 7, 8], fall: [9, 10, 11] },
}

// How long heating and cooling actually run in each kind of market: Texas
// has a few weeks of heating, New York has seven months ("make sure the
// system knows the location and seasonality for that business").
const CLIMATE_YEAR = {
  hot: 'Their market runs hot: the AC runs most days from April into October, the heat lingers into the fall, and the heating season is a handful of cold nights between December and February. Cooling is the business there; heating is a few weeks a year.',
  mixed: 'Their market has a real summer and a short winter: cooling runs May to September, heating November to March, with a few weeks either side when nothing is on.',
  cold: 'Their market has a long heating season, October into April, and a short summer: June to August is when the AC matters. The first hard freeze lands in late October or November.',
}

/** The season for a day in a market: 'winter', 'spring', 'summer' or 'fall'. */
export function seasonOf(day, climate = 'mixed') {
  const { m } = parts(day)
  const table = SEASON_MONTHS[climate] || SEASON_MONTHS.mixed
  return Object.keys(table).find((s) => table[s].includes(m)) || 'fall'
}

/** Early, mid or late in the season, by where the month falls in that market's season. */
function stageOf(m, climate = 'mixed') {
  const table = SEASON_MONTHS[climate] || SEASON_MONTHS.mixed
  const months = table[seasonOf(`2000-${String(m).padStart(2, '0')}-15`, climate)] || []
  const i = Math.max(0, months.indexOf(m))
  const pos = months.length <= 1 ? 1 : Math.min(2, Math.floor((i * 3) / months.length))
  return ['early', 'mid', 'late'][pos]
}

/** How heating and cooling run in a market, one sentence for the prompt. */
export function climateYear(climate = 'mixed') {
  return CLIMATE_YEAR[climate] || CLIMATE_YEAR.mixed
}

// What homeowners are thinking about, per trade and season. Short phrases the
// model can build hooks from, not finished copy.
const FOCUS = {
  hvac: {
    winter: 'no heat on the coldest nights, high heating bills, a furnace that keeps short cycling, carbon monoxide safety, replacing an old system before it dies in a freeze',
    spring: 'AC tune-up before the first hot week, replacing an old AC before the summer rush, allergy season and indoor air, tax refund money for a new system',
    summer: 'AC not keeping up in a heatwave, emergency repairs, high electric bills, swapping out a 10+ year old unit instead of patching it again',
    fall: 'furnace or heat pump tune-up before the first cold night, the burning dust smell on first start, carbon monoxide safety, off-season pricing on a new system',
  },
  hvac_hot: {
    summer: 'AC running nonstop, humidity and sticky air, electric bills at their peak, hurricane season and power surges, an old unit that will not survive another summer',
    fall: 'the AC finally getting a break, a check-up after a brutal summer, humidity, off-peak pricing on a replacement before next summer',
    winter: 'off-season AC replacement deals, heat strip or heat pump check for the few cold nights, tax refund season',
    spring: 'pre-summer AC tune-up, beating the summer rush on replacements, allergy season and indoor air',
  },
  plumbing: {
    winter: 'frozen and burst pipes, a water heater that quits in the cold, holiday-guest clogs, sewer backups',
    spring: 'sump pump checks before the rain, outdoor spigots, slab and yard leaks showing up, water heater flushes',
    summer: 'sprinkler and outdoor leaks, sewer line roots, high water bills from hidden leaks, vacation-home checks',
    fall: 'water heater before winter, winterizing outdoor lines, holiday guests and kitchen drains, frozen pipe prevention',
  },
  water: {
    winter: 'dry skin and hair from hard water, stained fixtures, a water test for the new year',
    spring: 'well water after the thaw, spring water testing, taste and smell changes',
    summer: 'family home all summer drinking tap water, pool and garden water, bottled water costs',
    fall: 'fall water testing, softener service before winter, new-home buyers testing their water',
  },
  roofing: {
    winter: 'ice dams, leaks showing up in snow and rain, emergency tarps, planning a spring replacement',
    spring: 'storm and hail damage checks, insurance claims, missing shingles after winter',
    summer: 'storm season, hail, heat-cracked shingles, replacement before fall',
    fall: 'get the roof done before winter, gutter cleaning and guards, leaf damage, storm damage inspections',
  },
  electrical: {
    winter: 'generators and power outages, overloaded circuits from space heaters, holiday lights tripping breakers',
    spring: 'panel upgrades, EV chargers, outdoor lighting and outlets',
    summer: 'AC tripping breakers, surge protection in storm season, pool and hot tub wiring',
    fall: 'generator before winter storms, holiday lighting, smoke and CO detector checks',
  },
  washing: {
    winter: 'booking early for spring, gutter and roof stains, commercial storefronts',
    spring: 'spring clean of siding and driveways, pollen, getting the deck ready',
    summer: 'decks and patios for cookouts, selling a house, fences and pool decks',
    fall: 'clean it before the holidays and guests, gutters before winter, leaf and mildew stains',
  },
  lawn: {
    winter: 'booking spring service early, snow removal, tree work while leaves are down',
    spring: 'spring cleanup, first cuts, weeds, mulch and new plantings',
    summer: 'brown patches, irrigation, weekly mowing so they get their weekends back',
    fall: 'leaf cleanup, aeration and overseeding, winterizing sprinklers, fall plantings',
  },
  pool: {
    winter: 'booking spring openings early, equipment upgrades in the off season',
    spring: 'pool opening, green water, pump and filter problems after winter',
    summer: 'weekly service, cloudy or green water, equipment breakdowns at the worst time',
    fall: 'pool closing, leaves in the pool, heater service for a longer swim season',
  },
  pest: {
    winter: 'mice and rodents moving inside, holiday guests',
    spring: 'ants, termite swarms, wasps starting nests',
    summer: 'mosquitoes, wasps, ants, backyard cookouts',
    fall: 'mice and spiders moving indoors, stink bugs, sealing the house before winter',
  },
  appliance: {
    winter: 'heater and dryer problems, holiday cooking breakdowns',
    spring: 'fridge and washer tune-ups, spring cleaning',
    summer: 'fridges and freezers working hard in the heat, AC appliances',
    fall: 'oven and range before holiday cooking, dryer vent fires, fridge before hosting',
  },
  remodel: {
    winter: 'planning spring projects, indoor remodels, basements and kitchens',
    spring: 'decks, additions, outdoor projects, getting on the schedule before summer',
    summer: 'outdoor living, decks and patios, projects before the kids go back',
    fall: 'finish it before the holidays, kitchens and bathrooms before guests arrive, booking winter work',
  },
  general: {
    winter: 'emergency repairs in the cold, holiday guests, planning the new year',
    spring: 'spring projects and tune-ups, getting on the schedule early',
    summer: 'the busy season, emergencies in the heat, projects before fall',
    fall: 'getting the house ready for winter, holiday guests, booking before the rush',
  },
}

/** The seasonal phrase for a trade, combining HVAC and plumbing when both. */
export function seasonalFocus(trade, season, climate) {
  if (trade === 'hvac_plumbing') return `${seasonalFocus('hvac', season, climate)}; on the plumbing side, ${FOCUS.plumbing[season]}`
  if (trade === 'hvac' && climate === 'hot') return FOCUS.hvac_hot[season]
  return (FOCUS[trade] || FOCUS.general)[season]
}

function nthWeekday(y, m, weekday, n) {
  const first = new Date(y, m - 1, 1).getDay()
  return 1 + ((weekday - first + 7) % 7) + (n - 1) * 7
}

function lastWeekday(y, m, weekday) {
  const last = new Date(y, m, 0)
  return last.getDate() - ((last.getDay() - weekday + 7) % 7)
}

// Dates that give a script a reason to exist this week.
function momentsFor(y, climate) {
  const at = (m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
  const list = [
    { date: at(1, 1), name: 'New Year', note: 'fresh-start and fix-it-this-year angles' },
    { date: at(2, 1), name: 'Tax refund season', note: 'refund money for a replacement, runs to mid April' },
    { date: at(3, nthWeekday(y, 3, 0, 2)), name: 'Clocks spring forward', note: 'change the filter and test the detectors when you change the clocks' },
    { date: at(5, lastWeekday(y, 5, 1)), name: 'Memorial Day', note: 'start of summer, veterans and military thank-you offers' },
    { date: at(7, 4), name: 'Fourth of July', note: 'cookouts and a full house' },
    { date: at(8, 15), name: 'Back to school', note: 'routines restart, get the house sorted' },
    { date: at(9, nthWeekday(y, 9, 1, 1)), name: 'Labor Day', note: 'end of summer' },
    { date: at(10, 31), name: 'Halloween', note: 'a light seasonal hook, not a theme' },
    { date: at(11, nthWeekday(y, 11, 0, 1)), name: 'Clocks fall back', note: 'change the smoke and CO detector batteries, check the heat' },
    { date: at(11, 11), name: 'Veterans Day', note: 'a veterans discount if they offer one' },
    { date: at(11, nthWeekday(y, 11, 4, 4)), name: 'Thanksgiving', note: 'a house full of guests, the worst time for a breakdown' },
    { date: at(12, 25), name: 'Christmas', note: 'holiday guests and year-end' },
  ]
  if (climate === 'cold') list.push({ date: at(10, 20), name: 'First hard freeze (roughly)', note: 'late October into November across the north' })
  if (climate === 'hot') {
    list.push({ date: at(6, 1), name: 'Hurricane season starts', note: 'surge protection, storm prep' })
    list.push({ date: at(11, 30), name: 'Hurricane season ends', note: 'post-season checks' })
  }
  return list
}

/** Moments falling within `days` after today (and a week back, still fresh). */
export function upcomingMoments(day, climate = 'mixed', days = 45) {
  const { y, m, d } = parts(day)
  const today = new Date(`${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}T12:00:00`)
  const all = [...momentsFor(y, climate), ...momentsFor(y + 1, climate)]
  return all
    .map((x) => ({ ...x, days: Math.round((new Date(`${x.date}T12:00:00`) - today) / 86400000) }))
    .filter((x) => x.days >= -3 && x.days <= days)
    .sort((a, b) => a.days - b.days)
}

/** Everything the Refill prompt says about the time of year. */
export function seasonContext({ industry, market, today }) {
  const { y, m, d } = parts(today)
  const climate = climateOf(market)
  const trade = tradeOf(industry)
  const season = seasonOf(today, climate)
  const weekday = new Date(y, m - 1, d).toLocaleDateString('en-US', { weekday: 'long' })
  return {
    dateLabel: `${weekday}, ${MONTHS[m - 1]} ${d}, ${y}`,
    trade,
    climate,
    season,
    seasonLabel: `${stageOf(m, climate)} ${season}`,
    climateLine: climateYear(climate),
    focus: seasonalFocus(trade, season, climate),
    moments: upcomingMoments(today, climate),
  }
}

const TRADE_WORDS = {
  hvac: 'heating and cooling',
  hvac_plumbing: 'heating, cooling and plumbing',
  plumbing: 'plumbing',
  water: 'water treatment',
  roofing: 'roofing',
  electrical: 'electrical',
  washing: 'pressure washing',
  lawn: 'lawn and landscaping',
  pool: 'pool',
  pest: 'pest control',
  appliance: 'appliance',
  remodel: 'construction and remodeling',
  general: 'home services',
}

export const REFILL_MARKER = 'REFILL:'

/**
 * The script buttons in the chat. The first is the seasonal refill; the
 * rest each take one angle, so a person can ask for exactly the kind of
 * script the week needs without typing the brief out. `ask` replaces the
 * "mix the angles" paragraph of the prompt; the layout stays the same so
 * the cards render.
 */
export const SCRIPT_ANGLES = [
  { key: 'season', label: '3 for the season', short: 'Refill', count: 3, tone: 'orange', ask: '' },
  {
    key: 'offer',
    label: 'Offer',
    count: 3,
    ask: 'Every script leads with their current offer, exactly as they run it (price, free item, financing, guarantee). Make the offer the reason to call this week; say what it is worth and why it is on now. If they have no offer on record, write them around the strongest guarantee or proof they do have and say so in the Angle line.',
  },
  {
    key: 'proof',
    label: 'Reviews & proof',
    count: 3,
    ask: 'Every script is built on proof: their star rating and review count, years in business, a real review line or a real job they did. Make the owner sound like a neighbour telling a true story, not an ad. No invented reviews or numbers: use what is in the brief or leave it out. It still says the offer by second ten: in our videos, review talk got clicks but dearer leads, so proof backs the offer and never replaces it.',
  },
  {
    key: 'emergency',
    label: 'Emergency / repair',
    count: 3,
    ask: 'Every script speaks to someone whose system just broke today: no heat, no AC, a leak, a backup, no hot water. Short and calm: how fast they come, what happens on the visit, what it costs to come out, and the one thing to do before the tech arrives. The CTA is call now.',
  },
  {
    key: 'maintenance',
    label: 'Maintenance plan',
    count: 3,
    ask: 'Every script sells the tune-up or maintenance plan: what is included, the price if known, and the one problem it prevents at this time of year. Speak to the homeowner whose system is working fine today and who sees no reason to call.',
  },
  {
    key: 'objection',
    label: 'Top objection',
    count: 3,
    ask: 'Every script meets their top objection head on (price, trust, being upsold, a bad past experience, not knowing if they need a repair or a replacement). The owner names the worry in the first line, then answers it with how they actually work. One objection per script; use the one from the brief first.',
  },
  {
    key: 'story',
    label: 'Owner story',
    count: 3,
    ask: 'Every script is the owner on camera talking about why they do this: how the business started, what they refuse to do, a job that stuck with them, what the team is like. Plain, warm, first person. Still ends with a clear offer and CTA.',
  },
]

export const scriptAngle = (key) => SCRIPT_ANGLES.find((a) => a.key === key) || SCRIPT_ANGLES[0]

/**
 * The message the Refill button sends. The chat already carries the client's
 * brief (intake, website, ad results, memory), so this only adds the time of
 * year and the exact layout the scripts come back in.
 */
export function buildRefillPrompt({ client, intake, today, count, angle = 'season' }) {
  const a = scriptAngle(angle)
  const n = count || a.count
  const i = intake || {}
  const name = i.business_name || client?.name || 'this client'
  const industry = i.industry_trade || client?.industry || ''
  const market = i.service_area || client?.market || ''
  const ctx = seasonContext({ industry, market, today })
  const where = market.trim() ? ` in ${market.trim()}` : ''
  const owner = String(i.owner_name || '').trim()
  const moments = ctx.moments.length
    ? ctx.moments.map((x) => `${x.name} (${x.days <= 0 ? 'this week' : `in ${x.days} day${x.days === 1 ? '' : 's'}`}): ${x.note}`).join('; ')
    : 'nothing big on the calendar'

  const headline = a.key === 'season' ? `${n} new owner video scripts for ${name}, ${ctx.seasonLabel}.` : `${n} new owner video scripts for ${name}: ${a.label.toLowerCase()}.`
  const angleAsk = a.key === 'season'
    ? 'Mix the angles: the season right now, what is coming up, their proof, their offer, and their top objection, each on a different hook pattern and every one with the offer by second ten. If an angle needs an offer they do not have, pick another angle rather than inventing one.'
    : a.ask

  return `${REFILL_MARKER} ${headline}

Today is ${ctx.dateLabel}. For a ${TRADE_WORDS[ctx.trade]} business${where}, that is ${ctx.seasonLabel}. ${ctx.climateLine} Write to that date and that market: never call a late-October script "summer", never sell heating in a hot market as if winter were long there, and never sell AC in a cold market in November. What homeowners there are thinking about right now: ${ctx.focus}.
Coming up: ${moments}.

Use everything you know about them: the intake, their website, their offers, reviews and guarantees, what is running in the ad account and what has won or lost. Use their real offer, real proof and real town names. Do not reuse a hook from an ad already running or from a script you already wrote in this chat. Never put a licence number, registration number, insurance policy number or any other ID number in a script; "licensed and insured" is as far as it goes, and only if that is true of them.
${
  i.financing_available === true
    ? 'They offer financing. Say it out loud in every script that sells a replacement, an install or a big job: low monthly payments, nothing down when that is true, and the real monthly number when one is on file. The monthly payment is the offer on a big job, never the total.'
    : 'Promise financing, payments or "nothing down" only if their intake says they offer financing.'
}

${angleAsk}

${SCRIPT_FRAMEWORK}

The script goes straight to the owner, who reads it into a phone.${owner ? ` The owner on camera is ${owner}.` : ''} So every spoken line (HOOK, OFFER, PROBLEM, PROOF, INTRO, CTA, OTHER OPENERS) is in the first person, the owner talking: "I", "we", "my crew", "our trucks". Never about the owner in the third person ("he", "his", "the owner", "${name} has"). Anything that is a direction rather than a line (Film it) speaks to the owner as "you" and "your". No on-screen text or caption line, even if scripts earlier in this chat had one: the owner just talks, and any words on the video are added in the edit. The layout below is the whole layout; add nothing to it.

Write every script exactly like this, as plain text with no markdown, no asterisks and no brackets:

SCRIPT 1: short title
Angle: one line: the script type, the hook pattern, and why it works now
Length: about 30 seconds (about ${30 * WORDS_PER_SECOND} spoken words)
HOOK (0-3s): the first line out of the owner's mouth, one of the hook patterns, 14 words at most, no greeting and no name
OFFER (by 10s): the offer in the owner's words with the company name riding in it ("Right now at ${name} we're ..."): the deal on file, a free visit or estimate, the monthly payment on a big job
PROBLEM: why now and why it matters in their house, one or two lines, naming the season or the weather
PROOF: one line: the years, the guarantee, the owner shows up, a real job
INTRO: the owner's own name in one breath${owner ? ` ("I'm ${owner}, I own ${name}")` : ''}, right before the ask
CTA: one line: tap the button under the video, or the phone number on file
OTHER OPENERS: two more first lines on different hook patterns, separated by " | ", each able to run straight into the OFFER line
Film it: where to stand (by the truck, by the system) and what to show, one line

Put a line of dashes between scripts. Nothing before script 1 and nothing after the last one.`
}

/** True for a message the Refill button sent, so the chat can show it short. */
export function isRefillPrompt(text) {
  return String(text || '').startsWith(REFILL_MARKER)
}

/** The first line of a Refill message, without the marker. */
export function refillLabel(text) {
  return String(text || '').split('\n')[0].replace(REFILL_MARKER, '').trim()
}

// A line the layout no longer has. The writer sometimes copies it from the
// scripts earlier in the same chat ("this came up in a script still: On
// screen text: This Was Behind The Drywall"), so it is dropped on the way
// in, and the card never shows it.
const DROPPED_LINE = /^\s*\**\s*on[- ]screen text\s*\**\s*:/i

/** A reply with the dropped lines taken out, for showing one as plain text. */
export function withoutDroppedLines(text) {
  return String(text || '')
    .split('\n')
    .filter((l) => !DROPPED_LINE.test(l))
    .join('\n')
}

function parseScripts(text) {
  const lines = String(text || '').split('\n').filter((l) => !DROPPED_LINE.test(l))
  const blocks = []
  const extra = []
  let cur = null
  for (const line of lines) {
    const head = line.match(/^\s*\**\s*SCRIPT\s+(\d+)\s*[:.-]\s*(.*?)\**\s*$/i)
    if (head) {
      if (cur) blocks.push(cur)
      cur = { n: Number(head[1]), title: head[2].trim(), lines: [line.replace(/\*/g, '').trim()] }
      continue
    }
    if (/^\s*[-_=]{3,}\s*$/.test(line)) {
      if (cur) blocks.push(cur)
      cur = null
      continue
    }
    if (cur) cur.lines.push(line)
    else extra.push(line)
  }
  if (cur) blocks.push(cur)
  const scripts = blocks
    .map((b) => ({ n: b.n, title: b.title, text: b.lines.join('\n').trim() }))
    .filter((b) => /^\s*HOOK\b/im.test(b.text))
  return { scripts, extra: extra.join('\n').trim() }
}

/**
 * Pull the scripts out of a reply so each gets its own card and copy button.
 * A script starts at a "SCRIPT n:" line and runs to the next one or a dash
 * divider.
 */
export function splitScripts(text) {
  return parseScripts(text).scripts
}

/** Whatever the reply said outside its scripts (a note, a question), or ''. */
export function outsideScripts(text) {
  return parseScripts(text).extra
}

// The lines the owner actually says, in the order they say them. Everything
// else in a script card (the title, Angle, Length, where to stand) is for
// us, not for the person reading it into a phone. "On screen text" came off
// the layout 2026-11-03 ("get rid of this in scripts"); it stays in the
// notes list so a script written before then still copies clean.
// OTHER OPENERS (2026-12-09): the two more first lines the owner films for
// the hook test. They are copied with the labels, after the CTA, and left
// out of the plain reading: they are not said in the run of the script.
const SPOKEN = ['HOOK', 'INTRO', 'PROBLEM', 'PROOF', 'OFFER', 'CTA', 'OTHER OPENERS']
const LABEL_WORD = { HOOK: 'Hook', INTRO: 'Intro', PROBLEM: 'Problem', PROOF: 'Proof', OFFER: 'Offer', CTA: 'CTA', 'OTHER OPENERS': 'Also film line 1 these ways' }
const OPENERS_LABEL = LABEL_WORD['OTHER OPENERS']
const NOTES = /^(angle|length|on screen text|film it)\b/i

/**
 * The spoken lines with their labels, in order: [{ label: 'Hook', say }].
 * Falls back to the whole script minus the notes, unlabelled, when a reply
 * did not keep the layout.
 */
export function spokenLines(text) {
  const lines = String(text || '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .filter((l) => !/^\s*SCRIPT\s+\d+/i.test(l))
  const spoken = []
  for (const line of lines) {
    const m = line.match(/^([A-Za-z][A-Za-z ]{1,24})(?:\([^)]*\))?\s*:\s*(.*)$/)
    if (!m) continue
    const label = m[1].trim().toUpperCase()
    if (SPOKEN.includes(label) && m[2].trim()) spoken.push({ label: LABEL_WORD[label], say: m[2].trim() })
  }
  if (spoken.length) return spoken
  return lines.filter((l) => !NOTES.test(l)).map((say) => ({ label: '', say }))
}

const tipsBlock = (tips) => (tips.length ? ['', '----------', '', 'HOW TO RECORD', ...tips.map((t) => `• ${t}`)] : [])

/**
 * The words to say. Plain: one line each, no labels (the teleprompter
 * reading). With `labels`, each line carries its label and a blank line
 * follows it ("Hook: ...", "CTA: ..."), so a paste into a notes app, Slack
 * or a text keeps the sections apart: single line breaks were being
 * swallowed and the sections ran together ("Third repair this summerIf you
 * have already paid..."). `tips` go at the end under HOW TO RECORD.
 */
export function spokenScript(text, { labels = false, tips = [] } = {}) {
  const lines = spokenLines(text)
  const body = labels ? lines.map((l) => (l.label ? `${l.label}: ${l.say}` : l.say)).join('\n\n') : lines.filter((l) => l.label !== OPENERS_LABEL).map((l) => l.say).join('\n')
  return [body, ...tipsBlock(tips)].join('\n')
}

/**
 * Every script under a one-line numbered title, labelled, a blank line
 * between sections and a divider between scripts, the recording tips once
 * at the end: what "Copy all" hands over ("I love the format, just fix the
 * spaces, add the hook and CTA labels, and the how-to-record tips at the end").
 */
export function spokenScripts(scripts, { tips = [] } = {}) {
  const body = (scripts || []).map((sc) => `${sc.n}. ${sc.title || `Script ${sc.n}`}\n\n${spokenScript(sc.text, { labels: true })}`).join('\n\n----------\n\n')
  return [body, ...tipsBlock(tips)].join('\n')
}
