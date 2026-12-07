// The marketing checkup: what a client already has in place, asked as
// tap-to-answer questions on the onboarding form.
//
// "Revamp the questions on the onboarding form so you can make a plan on what
// areas we need to optimise based on if they do or do not have the basic
// stuff set up. Google Business Profile, LSA, Meta, website looks good, have
// they done SEO" and the nine systems in the picture they sent (a working
// website, missed call text back, printing, one inbox, a business phone,
// local SEO, a review funnel, marketing campaigns to past customers,
// automatic lead follow-up). "Research what else we should be asking for on
// top of what I said." (2026-12-04)
//
// WHY TAPS AND NOT BOXES. Sixteen intakes in, the optional typed questions
// were the ones almost nobody answered (src/lib/clientForm.js has the
// count). A plan cannot be built from a blank, and it cannot be built from
// "pretty good I think" either. So every checkup question is a short list
// to tap, each answer is a fixed key, and the 90-day roadmap
// (src/lib/roadmap.js) reads those keys. Every list has a "not sure" where
// a client could honestly not know.
//
// The answers are kept together in onboarding_intake.checkup as
// { question key: answer }: a string for a one-answer question, a list for a
// tap-all-that-apply one. Adding a question is a line here and its place in
// a step in clientForm.js; nothing in the database changes.
//
// Pure, with no imports: scripts/check-roadmap.mjs runs it.

const opts = (pairs) => pairs.map(([value, label]) => ({ value, label }))
const one = (key, label, pairs, extra = {}) => ({ key, table: 'checkup', type: 'choice', label, options: opts(pairs), ...extra })
const many = (key, label, pairs, extra = {}) => ({ key, table: 'checkup', type: 'multi', label, help: 'Tap all that are true.', options: opts([...pairs, ['none', 'None of these']]), ...extra })
const typed = (key, label, extra = {}) => ({ key, table: 'checkup', type: 'textarea', label, ...extra })

/** Every checkup question, by key. The form's steps place them (clientForm.js). */
export const CHECKUP = {
  // ------------------------------------------------------------ the business
  team_size: one('team_size', 'How many people work in the business?', [['solo', 'Just me'], ['small', '2 to 5'], ['mid', '6 to 10'], ['large', 'More than 10']], { half: true }),
  customer_mix: one('customer_mix', 'Who do you mostly work for?', [['homes', 'Homeowners'], ['business', 'Businesses'], ['both', 'Both']]),
  job_value: one('job_value', 'What is an average job worth?', [['v1', 'Under $500'], ['v2', '$500 to $2,000'], ['v3', '$2,000 to $10,000'], ['v4', 'Over $10,000']], { help: 'Roughly. It tells us what a lead is worth to you.' }),
  membership: one('membership', 'Do you sell a maintenance plan or membership?', [['active', 'Yes, and customers are on it'], ['quiet', 'Yes, but hardly anyone is on it'], ['no', 'No']]),
  financing: one('financing', 'Do you offer financing or payment plans?', [['yes', 'Yes'], ['no', 'No']]),
  spanish: one('spanish', 'Do customers ask for Spanish?', [['served', 'Yes, and someone here speaks it'], ['unserved', 'Yes, but nobody here speaks it'], ['no', 'Rarely or never']]),

  // ------------------------------------------------------------ Google
  gbp: one('gbp', 'Do you have a Google Business Profile?', [['yes_access', 'Yes, and I can log in to it'], ['yes_locked', 'Yes, but I cannot get into it'], ['unsure', 'Not sure'], ['no', 'No']], {
    required: true,
    help: 'The listing with your name, hours and reviews that shows on Google and Google Maps.',
  }),
  review_ask: one('review_ask', 'How do you ask customers for reviews?', [['auto', 'A text or email goes out after every job, automatically'], ['manual', 'We send a link by hand'], ['verbal', 'We ask in person, when we remember'], ['none', 'We do not ask']], { required: true }),
  review_reply: one('review_reply', 'Do you reply to your reviews?', [['all', 'Every one'], ['some', 'Some of them'], ['none', 'No']]),
  gbp_upkeep: one('gbp_upkeep', 'How often do new photos or posts go on your Google profile?', [['often', 'Every week or two'], ['rare', 'Every few months'], ['never', 'Never']]),
  maps_rank: one('maps_rank', 'Search your main service and your city on Google. Are you in the top 3 on the map?', [['yes', 'Yes, most of the time'], ['sometimes', 'Sometimes'], ['no', 'No'], ['unsure', 'Never checked']]),
  lsa: one('lsa', 'Local Services Ads', [['running', 'Running now'], ['paused', 'Set up, but switched off'], ['pending', 'Applied, not approved yet'], ['none', 'Never set up'], ['unsure', 'Not sure what that is']], {
    required: true,
    help: 'The listings at the very top of Google with a green check, where you pay per lead and not per click.',
  }),
  google_ads: one('google_ads', 'Google Search ads', [['running', 'Running now'], ['stopped', 'Tried them and stopped'], ['never', 'Never']], { help: 'The text ads above the search results.' }),
  listings: many('listings', 'Where else is the business listed?', [['yelp', 'Yelp'], ['nextdoor', 'Nextdoor'], ['angi', 'Angi'], ['thumbtack', 'Thumbtack'], ['bbb', 'Better Business Bureau'], ['apple', 'Apple Maps']], { help: 'Tap all you know of. People check more than one place before they call.' }),
  seo: one('seo', 'Has anyone done SEO on your website?', [['now', 'Yes, someone is doing it now'], ['past', 'In the past'], ['never', 'Never'], ['unsure', 'Not sure']], {
    required: true,
    help: 'Work that gets your site to show up when people search, without paying for the click.',
  }),

  // ------------------------------------------------------------ website, social, ads
  site: one('site', 'Your website today', [['good', 'I have one and I am happy with it'], ['dated', 'I have one, but it is dated or I am not proud of it'], ['social', 'Only a Facebook page or a free listing'], ['none', 'No website']], { required: true }),
  site_has: many('site_has', 'What is on your website?', [['call', 'A button that calls you with one tap'], ['form', 'A quote or contact form'], ['booking', 'Online booking'], ['reviews', 'Your reviews'], ['photos', 'Photos of your own jobs'], ['services', 'A page for each service'], ['cities', 'A page for each city you serve'], ['chat', 'A text or chat box']]),
  site_tracking: one('site_tracking', 'Do you know how many calls and forms your website brings in?', [['yes', 'Yes, it is tracked'], ['rough', 'Roughly'], ['no', 'No idea']]),
  accounts: many('accounts', 'Which of these can you log in to yourself?', [['domain', 'Your website and domain name'], ['fb_page', 'Your Facebook page'], ['ad_account', 'Your Facebook ad account'], ['gbp', 'Your Google Business Profile'], ['google_ads', 'Your Google Ads account']], {
    help: 'Tap all you can get into. It tells us what you can add us to today and what we need to track down.',
  }),
  socials: many('socials', 'Where is the business active?', [['facebook', 'Facebook'], ['instagram', 'Instagram'], ['tiktok', 'TikTok'], ['youtube', 'YouTube'], ['nextdoor', 'Nextdoor']]),
  meta_ads: one('meta_ads', 'Facebook and Instagram ads', [['running', 'Running now'], ['boost', 'Only boosted posts'], ['stopped', 'Tried them and stopped'], ['never', 'Never']], { required: true }),
  ad_spend: one('ad_spend', 'What do you spend on all advertising in a month right now?', [['none', '$0'], ['low', 'Under $500'], ['mid', '$500 to $1,500'], ['high', '$1,500 to $3,000'], ['top', 'Over $3,000']]),
  content: one('content', 'Photos and videos of your work', [['lots', 'Plenty, and we take more every week'], ['some', 'Some'], ['few', 'Hardly any']], { required: true, help: 'Your own jobs, not stock photos. They are what the ads are made from.' }),
  on_camera: one('on_camera', 'Will you or someone on the crew go on camera?', [['yes', 'Yes'], ['maybe', 'Maybe'], ['no', 'No']], { help: 'A face on the business beats a logo. Phone video is fine.' }),

  // ------------------------------------------------------------ when a lead comes in
  phone_line: one('phone_line', 'The number customers call', [['business', 'A business line, separate from my own phone'], ['personal', 'My personal cell']], { required: true }),
  missed_call: one('missed_call', 'You miss a call. What happens?', [['auto', 'They get a text back right away, automatically'], ['callback', 'We call back when we can'], ['voicemail', 'It goes to voicemail'], ['nothing', 'Nothing']], { required: true }),
  after_hours: one('after_hours', 'Someone calls at 8pm or on a Sunday. What happens?', [['live', 'A person answers, day or night'], ['auto', 'They get a text or an answering service'], ['voicemail', 'Voicemail until morning']]),
  call_booking: one('call_booking', 'Out of 10 calls from new customers, how many end with a job or an estimate booked?', [['high', '8 or more'], ['mid', '5 to 7'], ['low', 'Fewer than 5'], ['unsure', 'Not sure']]),
  reply_speed: one('reply_speed', 'How fast does a new lead hear back from you?', [['five', 'Within 5 minutes'], ['hour', 'Within the hour'], ['day', 'Same day'], ['later', 'Next day or later']], { required: true, help: 'A form, a Facebook message, a missed call. The honest answer.' }),
  inbox: one('inbox', 'Where do messages from customers land?', [['one', 'One inbox for everything'], ['many', 'All over: texts, Facebook, email, voicemail']], { required: true }),
  follow_up: one('follow_up', 'A new lead does not book. What happens next?', [['auto', 'Texts and emails go out automatically until they answer'], ['manual', 'We follow up by hand, when we remember'], ['none', 'Nothing']], { required: true }),
  estimate_chase: one('estimate_chase', 'You give an estimate and they do not say yes. What happens?', [['auto', 'Reminders go out automatically'], ['manual', 'We call or text, when we remember'], ['none', 'Nothing']]),
  crm: one('crm', 'Where do you keep customers and jobs?', [['software', 'Job software (ServiceTitan, Jobber, Housecall Pro or similar)'], ['sheet', 'A spreadsheet or QuickBooks'], ['paper', 'Paper, or in my head']], { required: true }),
  past_list: one('past_list', 'Do you have a list of past customers with phone numbers or emails?', [['big', 'Yes, more than 500'], ['mid', 'Yes, 100 to 500'], ['small', 'Yes, under 100'], ['none', 'No list']], { required: true }),
  past_touch: one('past_touch', 'How often do past customers hear from you?', [['monthly', 'Every month or so'], ['yearly', 'A few times a year'], ['never', 'Never']]),

  // ------------------------------------------------------------ where they are headed
  lead_sources: many('lead_sources', 'Where do most of your jobs come from today?', [['referrals', 'Word of mouth and referrals'], ['repeat', 'Repeat customers'], ['google', 'Google'], ['social', 'Facebook or Instagram'], ['signs', 'Trucks and signs'], ['nextdoor', 'Nextdoor'], ['lead_sites', 'Lead sites (Angi, Thumbtack, HomeAdvisor, Yelp)']]),
  leads_now: one('leads_now', 'How many new leads come in a week right now?', [['l0', '0 to 2'], ['l3', '3 to 5'], ['l6', '6 to 10'], ['l11', 'More than 10'], ['unsure', 'No idea']], { required: true }),
  capacity: one('capacity', 'How many more jobs a week could you take on right now?', [['c2', '1 or 2'], ['c5', '3 to 5'], ['c10', '6 to 10'], ['c11', 'More than 10']]),
  close_rate: one('close_rate', 'Out of 10 estimates, how many turn into jobs?', [['low', '1 or 2'], ['mid', '3 or 4'], ['good', '5 or 6'], ['high', '7 or more'], ['unsure', 'Not sure']]),
  print: many('print', 'What do you use offline?', [['wraps', 'Truck or van wraps'], ['signs', 'Yard signs'], ['hangers', 'Door hangers'], ['mail', 'Mailers or postcards'], ['cards', 'Business cards'], ['shirts', 'Shirts or uniforms']]),
  hiring: one('hiring', 'Are you hiring?', [['now', 'Yes, I need people now'], ['soon', 'In the next few months'], ['no', 'No']]),
  top_goal: one('top_goal', 'The one thing you want most in the next 90 days', [['leads', 'More leads'], ['quality', 'Better leads'], ['found', 'Show up on Google'], ['reviews', 'More 5-star reviews'], ['slow', 'Fill the slow season'], ['leaks', 'Stop losing the leads I already get']], { required: true }),
  tried_before: typed('tried_before', 'What have you tried before that did not work?', { placeholder: 'e.g. Paid a company $2k a month for SEO and never saw a call from it', help: 'Optional. So we do not sell you the same thing twice.' }),
}

export const CHECKUP_KEYS = Object.keys(CHECKUP)

/**
 * The checkup in the order the team reads and edits it on the client page,
 * under the headings the roadmap uses.
 */
export const CHECKUP_GROUPS = [
  { key: 'google', title: 'Google', keys: ['gbp', 'review_ask', 'review_reply', 'gbp_upkeep', 'maps_rank', 'lsa', 'google_ads', 'seo', 'listings'] },
  { key: 'online', title: 'Website, social and ads', keys: ['site', 'site_has', 'site_tracking', 'accounts', 'socials', 'meta_ads', 'ad_spend', 'content', 'on_camera'] },
  { key: 'leads', title: 'When a lead comes in', keys: ['phone_line', 'missed_call', 'after_hours', 'call_booking', 'reply_speed', 'inbox', 'follow_up', 'estimate_chase', 'crm', 'past_list', 'past_touch'] },
  { key: 'business', title: 'The business and where it is headed', keys: ['team_size', 'customer_mix', 'job_value', 'membership', 'financing', 'spanish', 'lead_sources', 'leads_now', 'capacity', 'close_rate', 'print', 'hiring', 'top_goal', 'tried_before'] },
]

const isBlank = (v) => v === null || v === undefined || (Array.isArray(v) ? v.length === 0 : String(v).trim() === '')

/**
 * The saved checkup, cleaned: only questions that exist, only answers that
 * are on a question's list. A key or an answer the form no longer has is
 * left out, so an old answer can never steer a roadmap.
 */
export function cleanCheckup(saved) {
  const out = {}
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return out
  for (const key of CHECKUP_KEYS) {
    const q = CHECKUP[key]
    const v = saved[key]
    if (isBlank(v)) continue
    if (q.type === 'choice') {
      if (q.options.some((o) => o.value === v)) out[key] = v
    } else if (q.type === 'multi') {
      const picked = (Array.isArray(v) ? v : [v]).filter((x) => q.options.some((o) => o.value === x))
      // "None of these" stands alone.
      const kept = picked.includes('none') && picked.length > 1 ? picked.filter((x) => x !== 'none') : picked
      if (kept.length) out[key] = q.options.map((o) => o.value).filter((x) => kept.includes(x))
    } else {
      out[key] = String(v).trim().slice(0, 2000)
    }
  }
  return out
}

/** Tapping one answer of a tap-all question: on or off, and "None of these" stands alone. */
export function toggleAnswer(current, value) {
  const now = Array.isArray(current) ? current : []
  if (now.includes(value)) return now.filter((x) => x !== value)
  if (value === 'none') return ['none']
  return [...now.filter((x) => x !== 'none'), value]
}

/** An answer in the words the client tapped. A list reads "A, B, C". '' when unanswered. */
export function answerLabel(key, value) {
  const q = CHECKUP[key]
  if (!q || isBlank(value)) return ''
  if (q.type === 'textarea') return String(value).trim()
  const label = (v) => q.options.find((o) => o.value === v)?.label || ''
  return Array.isArray(value) ? value.map(label).filter(Boolean).join(', ') : label(value)
}

/** How many real checkup answers are stored. Signup notes inside the same column do not count. */
export function checkupAnswerCount(saved) {
  return Object.keys(cleanCheckup(saved)).length
}

/** How much of the checkup is answered: { answered, total, required, requiredTotal }. */
export function checkupProgress(saved) {
  const a = cleanCheckup(saved)
  const required = CHECKUP_KEYS.filter((k) => CHECKUP[k].required)
  return {
    answered: Object.keys(a).length,
    total: CHECKUP_KEYS.length,
    required: required.filter((k) => k in a).length,
    requiredTotal: required.length,
  }
}

/** The checkup as plain text, for the pasteable summary of a client's answers. */
export function formatCheckup(saved) {
  const a = cleanCheckup(saved)
  const blocks = []
  for (const g of CHECKUP_GROUPS) {
    const lines = g.keys.filter((k) => k in a).map((k) => `${CHECKUP[k].label}: ${answerLabel(k, a[k])}`)
    if (lines.length) blocks.push(`${g.title.toUpperCase()}\n${lines.join('\n')}`)
  }
  return blocks.join('\n\n')
}
