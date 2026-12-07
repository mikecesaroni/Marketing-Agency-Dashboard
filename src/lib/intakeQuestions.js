// The 10 sections of the client intake form.
//
// Question numbers follow the design (section 4). 7.9 and 8.7 are the same
// checkup question, shown twice, stored once. Wording of the 16 key checkup
// questions is the wording in marketingCheckup.js, not a second copy.
//
// table says where a save is allowed to write:
//   intake, ghl, checkup   a column that already exists
//   sheet                  an unconfirmed call-sheet answer (Confirm on the call)
//   offer, membership      the form's own rows, never a gate tick
//   hours                  the hours grid, plus a readable line for question 50
//   upload                 a file, already in storage before the save
//   address, rep, group    one card that writes several real columns
//   echo                   shown again, not stored again

import { CHECKUP } from './marketingCheckup.js'

export const TRADES = ['HVAC', 'Plumbing', 'Electrical', 'Roofing', 'Water treatment', 'Pressure washing', 'Other']

export const TRADE_SERVICES = {
  HVAC: ['AC repair', 'AC install/replacement', 'Furnace repair', 'Furnace install', 'Heat pumps', 'Ductless mini-splits', 'Tune-ups/maintenance', 'Duct cleaning', 'Indoor air quality', 'Thermostats'],
  Plumbing: ['Drain cleaning', 'Water heaters', 'Tankless', 'Sewer line', 'Leak detection', 'Repiping', 'Fixtures', 'Gas lines'],
  Electrical: ['Panel upgrades', 'Rewiring', 'Outlets and switches', 'Lighting', 'Ceiling fans', 'EV chargers', 'Generators', 'Troubleshooting'],
  Roofing: ['Repair', 'Replacement', 'Inspections', 'Gutters', 'Storm damage'],
  'Water treatment': ['Water softeners', 'Reverse osmosis', 'Whole-home filtration', 'Salt delivery', 'Well pumps', 'Water testing'],
  'Pressure washing': ['House wash', 'Roof wash', 'Driveway and concrete', 'Deck and fence', 'Fleet and equipment'],
  Other: [],
}

export const HOUR_DAYS = [
  ['mon', 'Monday'],
  ['tue', 'Tuesday'],
  ['wed', 'Wednesday'],
  ['thu', 'Thursday'],
  ['fri', 'Friday'],
  ['sat', 'Saturday'],
  ['sun', 'Sunday'],
]

const chips = (items) => items.map((label) => ({ value: label, label }))
const tap = (key, qid, extra = {}) => ({ ...CHECKUP[key], qid, keyCheckup: Boolean(CHECKUP[key].required), ...extra })

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export const INTAKE_SECTIONS = [
  {
    key: 'about',
    title: 'About you and your business',
    blurb: 'The basics. Most of this is already on your trucks and your website.',
    fields: [
      { qid: '1.1', key: 'business_name', table: 'intake', type: 'text', required: true, label: 'Business name (as customers know it)', example: 'Paradise Home Services', placeholder: 'As customers know it' },
      { qid: '1.2', key: 'owner_name', table: 'intake', type: 'text', required: true, label: 'Your name', placeholder: 'Who we will be talking to' },
      { qid: '1.3', key: 'contact_phone', table: 'intake', type: 'tel', required: true, label: 'Owner personal cell', help: 'Your personal cell. We never put this on ads.', example: '(555) 123-4567' },
      { qid: '1.4', key: 'contact_email', table: 'intake', type: 'email', required: true, label: 'Your email', example: 'you@yourcompany.com' },
      { qid: '1.5', key: 'phone_for_ads', table: 'intake', type: 'tel', required: true, sameAs: 'contact_phone', label: 'The phone number customers call', help: 'The one on your website, trucks and Google. We will check it against your website.', example: '(555) 123-4567' },
      { qid: '1.6', key: 'website', table: 'intake', type: 'url', label: 'Website', help: 'Leave blank if you do not have one.', example: 'https://yourcompany.com' },
      { qid: '1.7', key: 'industry_trade', table: 'intake', type: 'choice', required: true, label: 'What trade are you?', options: chips(TRADES), help: 'This picks the service list on the next step.' },
      { qid: '1.7', key: 'industry_other', table: 'note', type: 'text', label: 'Your trade', showIf: { key: 'industry_trade', equals: 'Other' }, placeholder: 'What you do' },
      { qid: '1.8', key: 'years_in_business', table: 'intake', type: 'number', label: 'Year you started', example: '2009', placeholder: '2009' },
      tap('team_size', '1.9'),
      { qid: '1.10', key: 'team_size_techs', table: 'sheet', type: 'text', label: 'How many trucks or techs go out to jobs?', sheet: { n: 27 }, example: '4 trucks, 6 techs' },
      tap('customer_mix', '1.11', { required: true }),
      { qid: '1.12', key: 'is_service_area_business', table: 'sheet', type: 'choice', label: 'Do you have a storefront customers visit, or do you go to them?', sheet: { n: 23 }, options: [{ value: 'false', label: 'Storefront' }, { value: 'true', label: 'We go to the customer (hide our address on Google)' }] },
    ],
  },
  {
    key: 'services',
    title: 'Services and pricing',
    blurb: 'What you do, and what you would rather not be called for.',
    fields: [
      { qid: '2.1', key: 'services_offered', table: 'intake', type: 'chips', required: true, allowOther: true, optionsFrom: 'trade', label: 'Which services do you offer?', help: 'Tap all that apply.' },
      { qid: '2.2', key: 'most_profitable_service', table: 'intake', type: 'chips', required: true, max: 3, optionsFrom: 'services', label: 'Which 3 services make you the most money?', help: 'We will push these first.' },
      { qid: '2.3', key: 'service_want_more', table: 'intake', type: 'chips', optionsFrom: 'services', label: 'Which services do you want more of?' },
      { qid: '2.4', key: 'jobs_to_avoid', table: 'intake', type: 'chips', allowOther: true, label: 'Any jobs you do not want?', help: 'We keep these out of ads and targeting.', options: chips(['Small repairs', 'Rentals', 'Commercial', 'New construction', 'Specific brands']) },
      { qid: '2.5', key: 'brands_installed', table: 'sheet', type: 'text', label: 'Brands you install or service', sheet: { n: 42 }, example: 'Carrier, Trane, Lennox' },
      { qid: '2.6', key: 'service_fee', table: 'group', type: 'fee', label: 'Do you charge a service call or diagnostic fee?', example: '$89 diagnostic, waived with repair', sheetParts: [{ key: 'service_call_fee', n: 54 }, { key: 'service_call_fee_waived', n: 54 }] },
      { qid: '2.7', key: 'free_estimates', table: 'sheet', type: 'choice', label: 'Do you offer free estimates?', sheet: { n: 55 }, options: chips(['Yes, all jobs', 'Yes, installs and replacements only', 'No']) },
      tap('job_value', '2.8'),
      { qid: '2.9', key: 'typical_price_range', table: 'intake', type: 'text', label: 'Typical price range for your main service', example: 'AC replacement $6,000 to $12,000' },
      tap('membership', '2.10'),
      { qid: '2.10', key: 'membership_plans', table: 'membership', type: 'repeat', label: 'The plan', showIf: { key: 'membership', oneOf: ['active', 'quiet'] }, example: '$19/mo: 2 tune-ups, 15% off repairs', columns: [{ key: 'name', label: 'Name' }, { key: 'price', label: 'Price' }, { key: 'includes', label: 'What it includes' }] },
    ],
  },
  {
    key: 'offers',
    title: 'Offers, guarantees and financing',
    blurb: 'What gets a stranger to call, and what we are allowed to put on an ad.',
    fields: [
      { qid: '3.1', key: 'cta_offering', table: 'intake', type: 'text', required: true, label: 'What are you offering to get people to call?', example: '$50 off any repair' },
      { qid: '3.2', key: 'offer_headline', table: 'intake', type: 'text', label: 'The offer in a few words (goes big on the ad)', example: 'FREE TUNE-UP', maxLength: 40 },
      { qid: '3.3', key: 'offer_fine_print', table: 'intake', type: 'text', label: 'Any conditions on the offer (small print)?', example: 'New customers only. Expires 12/31.' },
      { qid: '3.4', key: 'offers', table: 'offer', type: 'repeat', label: 'Current specials, coupons and discounts', example: '$25 off for seniors, military, first responders', columns: [{ key: 'name', label: 'Name' }, { key: 'terms', label: 'Terms' }, { key: 'ends_on', label: 'End date' }, { key: 'client_ok', label: 'OK to advertise', type: 'check' }] },
      { qid: '3.5', key: 'offers_ok', table: 'sheet', type: 'choice', required: true, label: 'Which offers are you OK running in ads?', sheet: { n: 59 }, help: 'A person on our team confirms this before any ad uses it.', options: [{ value: 'ok', label: 'The ones I ticked above are OK on ads' }, { value: 'not_in_ads', label: 'Do not put these on ads' }, { value: 'none', label: 'None right now' }] },
      { qid: '3.6', key: 'offers_never_run', table: 'sheet', type: 'text', label: 'Any offers you never want to run?', sheet: { n: 60 }, example: "No 'cheapest in town'." },
      { qid: '3.7', key: 'guarantee', table: 'intake', type: 'text', label: 'Your guarantee in one line', example: '100% satisfaction or we make it right.' },
      { qid: '3.8', key: 'current_offers_guarantees', table: 'intake', type: 'chips', allowOther: true, label: 'Warranties you give', options: chips(['Parts', 'Labor', 'Manufacturer', 'Satisfaction', 'None']), example: '10-year parts, 2-year labor' },
      { qid: '3.9', key: 'financing_answer', table: 'intake', type: 'choice', required: true, label: 'Do you offer financing or payment plans?', help: 'Financing ads only run if you say yes. Not sure is not a no.', options: [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }, { value: 'not sure', label: 'Not sure' }] },
      { qid: '3.10', key: 'financing_provider', table: 'sheet', type: 'chips', allowOther: true, requiredIf: { key: 'financing_answer', equals: 'yes' }, showIf: { key: 'financing_answer', equals: 'yes' }, label: 'Who is your financing provider?', sheet: { n: 68 }, options: chips(['GreenSky', 'Synchrony', 'Wells Fargo', 'Service Finance', 'Hearth', 'GoodLeap']) },
      { qid: '3.11', key: 'financing_terms', table: 'sheet', type: 'text', requiredIf: { key: 'financing_answer', equals: 'yes' }, showIf: { key: 'financing_answer', equals: 'yes' }, label: 'What financing terms can we advertise, in your words?', sheet: { n: 69 }, example: 'As low as $99/mo' },
      {
        qid: '3.12',
        key: 'financing_more',
        table: 'group',
        type: 'group',
        showIf: { key: 'financing_answer', equals: 'yes' },
        label: 'Minimum job, application link and the disclaimer',
        example: 'Jobs over $1,500',
        parts: [
          { key: 'min', label: 'Minimum job for financing', type: 'text', sheet: { n: 70 } },
          { key: 'url', label: 'Application link', type: 'url', sheet: { n: 71 } },
          { key: 'disclaimer', label: 'Disclaimer the provider requires', type: 'textarea', sheet: { n: 72 } },
        ],
      },
    ],
  },
  {
    key: 'proof',
    title: 'Proof and trust',
    blurb: 'We only say what you tell us we can say.',
    fields: [
      { qid: '4.1', key: 'licensed_insured_certified', table: 'intake', type: 'chips', allowOther: true, required: true, label: 'What can we say about you being licensed, insured or certified?', options: chips(['Licensed', 'Insured', 'Bonded', 'Certified']), example: 'Licensed and insured in TX' },
      { qid: '4.2', key: 'license_number', table: 'intake', type: 'text', label: 'License number, state and trade', example: 'TACLA12345C, TX, HVAC' },
      { qid: '4.3', key: 'coi', table: 'upload', type: 'upload', uploadKind: 'coi', label: 'Upload your insurance certificate', help: 'PDF or a photo. Needed for Local Services Ads. It stays private.' },
      { qid: '4.4', key: 'certifications', table: 'sheet', type: 'chips', allowOther: true, label: 'Certifications or dealer status', sheet: { n: 35 }, options: chips(['Carrier', 'Trane', 'Lennox', 'GAF', 'Owens Corning', 'NATE', 'BBB Accredited']) },
      { qid: '4.5', key: 'awards_associations', table: 'sheet', type: 'text', label: 'Awards or associations', sheet: { n: 36 }, example: 'Angi Super Service Award 2025' },
      { qid: '4.6', key: 'reviews', table: 'reviews', type: 'reviews', label: 'Your Google rating and number of reviews', help: 'Leave blank if you are not sure. We will not invent a number.' },
      { qid: '4.7', key: 'approved_claims', table: 'sheet', type: 'chips', required: true, label: 'Claims we can make', help: 'Only ticked claims may appear on ads.', sheet: { n: 100, part: 'approved_claims' }, options: chips(['Licensed', 'Insured', 'Family-owned', 'Veteran-owned', '24/7', 'Financing', 'Free estimates', 'Same-day']) },
      { qid: '4.8', key: 'words_to_avoid', table: 'intake', type: 'chips', allowOther: true, required: true, label: 'Things we must never say', sheet: { n: 100, part: 'banned_claims' }, options: chips(['Cheapest', 'Lowest price', '24/7', 'Licensed', '#1']) },
    ],
  },
  {
    key: 'area',
    title: 'Where you work and when',
    blurb: 'Where the trucks go, and when someone answers.',
    fields: [
      { qid: '5.1', key: 'home_base_city', table: 'sheet', type: 'text', required: true, label: 'Home base city', sheet: { n: 44, part: 'home_base_city' }, example: 'Round Rock, TX' },
      { qid: '5.2', key: 'service_area', table: 'intake', type: 'text', required: true, label: 'Cities or areas you serve', example: 'Round Rock, Georgetown, Pflugerville, Austin north' },
      { qid: '5.3', key: 'target_cities', table: 'intake', type: 'textarea', label: 'Cities to target first in ads' },
      { qid: '5.4', key: 'service_zips', table: 'sheet', type: 'textarea', label: 'Zip codes you serve', sheet: { n: 46 }, placeholder: 'Paste a list' },
      { qid: '5.5', key: 'service_radius_miles', table: 'intake', type: 'radius', label: 'How far out do you travel?' },
      { qid: '5.6', key: 'areas_skip_grow', table: 'pair', type: 'pair', label: 'Areas to skip, and areas you want to grow into', parts: [{ key: 'skip', label: 'Skip these' }, { key: 'grow', label: 'Grow into these', sheet: { n: 48 } }] },
      { qid: '5.7', key: 'hours_grid', table: 'hours', type: 'hours', required: true, label: 'Office hours', help: 'Open and close, or closed. Copy Monday across the weekdays if they match.', sheet: { n: 50, part: 'hours_office' } },
      { qid: '5.8', key: 'offers_247', table: 'sheet', type: 'choice', required: true, label: 'Do you offer true 24/7 emergency service?', help: 'We only say 24/7 in ads if yes.', sheet: { n: 51 }, options: [{ value: 'true', label: 'Yes, a person answers day or night' }, { value: 'false', label: 'No' }] },
      { qid: '5.9', key: 'after_hours_fee', table: 'sheet', type: 'text', label: 'After-hours or weekend fee', sheet: { n: 52 }, example: '$150 after 6pm' },
      tap('after_hours', '5.10'),
    ],
  },
  {
    key: 'customers',
    title: 'Your customers and competition',
    blurb: 'Who the ads are for, and why they pick you.',
    fields: [
      { qid: '6.1', key: 'ideal_customer', table: 'intake', type: 'textarea', required: true, label: 'Describe your ideal customer', example: 'Homeowners 35 to 65 in homes 15 or more years old' },
      { qid: '6.2', key: 'customer_ages', table: 'ages', type: 'ages', label: 'Typical customer age range', example: '35 to 65' },
      { qid: '6.3', key: 'customer_not_wanted', table: 'sheet', type: 'text', label: 'Customers you do not want', sheet: { n: 78 }, example: 'Renters, price shoppers' },
      { qid: '6.4', key: 'competitors_to_beat', table: 'intake', type: 'textarea', label: 'Top 3 competitors (name and website)' },
      { qid: '6.5', key: 'why_people_choose', table: 'intake', type: 'textarea', required: true, label: 'Why do customers pick you over them?', example: 'We show up on time, give upfront pricing, and our techs are employees, not subcontractors.' },
      { qid: '6.6', key: 'most_common_objection', table: 'intake', type: 'chips', allowOther: true, label: 'What do customers worry about or push back on most?', options: chips(['Price', 'Trust', 'Timing', 'Need to ask a spouse', 'Bad past experience']) },
    ],
  },
  {
    key: 'brand',
    title: 'Your brand, photos and videos',
    blurb: 'What the ads are made from. Real jobs, not stock photos.',
    fields: [
      { qid: '7.1', key: 'logo', table: 'upload', type: 'upload', uploadKind: 'logo', required: true, skipKey: 'logo_later', skipLabel: "I'll send it later", label: 'Upload your logo', help: 'Transparent PNG or a vector is best. Several files are fine. Or tell us you will send it later.' },
      { qid: '7.2', key: 'brand_colors', table: 'colors', type: 'colors', label: 'Brand colors' },
      { qid: '7.3', key: 'tagline', table: 'sheet', type: 'text', label: 'Tagline or slogan', sheet: { n: 104 }, example: 'Comfort you can count on' },
      { qid: '7.4', key: 'brand_voice', table: 'sheet', type: 'chips', label: 'How should your brand sound?', sheet: { n: 98 }, options: chips(['Friendly and local', 'Family-owned', 'No-nonsense', 'Premium', 'Fast and reliable', 'Fun']) },
      { qid: '7.5', key: 'ownership_story', table: 'sheet', type: 'chips', allowOther: true, label: 'Are you family-owned, veteran-owned or locally owned?', sheet: { n: 101 }, options: chips(['Family-owned', 'Veteran-owned', 'Locally owned']), example: 'Family-owned since 2009, father and son' },
      tap('spanish', '7.6'),
      { qid: '7.7', key: 'photos', table: 'upload', type: 'upload', uploadKind: 'photo', label: 'Upload photos of your work, team, trucks and shop', help: 'Real jobs, not stock photos. Before and after is welcome.' },
      { qid: '7.8', key: 'videos', table: 'upload', type: 'upload', uploadKind: 'video', label: 'Upload videos', help: 'Job sites, walk-throughs, you talking. Phone video is fine.' },
      tap('content', '7.9', { keyCheckup: true }),
      tap('on_camera', '7.10'),
      { qid: '7.10', key: 'filming_availability', table: 'sheet', type: 'text', label: 'Best days to film', sheet: { n: 108 }, placeholder: 'Optional' },
      { qid: '7.11', key: 'testimonial_permission', table: 'sheet', type: 'choice', label: 'Can we use customer testimonials with their names or photos?', sheet: { n: 107 }, options: chips(['Yes', 'First names only', 'No']) },
    ],
  },
  {
    key: 'goals',
    title: 'Leads, reviews and your 90-day goals',
    blurb: 'These answers are what your 90-day plan is built from. Tap the closest one.',
    fields: [
      tap('gbp', '8.1'),
      tap('review_ask', '8.2'),
      tap('lsa', '8.3'),
      tap('seo', '8.4'),
      tap('site', '8.5'),
      tap('meta_ads', '8.6'),
      { qid: '8.7', key: 'content_echo', table: 'echo', type: 'echo', echo: true, echoOf: 'content', label: CHECKUP.content.label, help: 'Same answer as the photos question. Change it there if this is wrong.' },
      tap('phone_line', '8.8'),
      tap('missed_call', '8.9'),
      tap('reply_speed', '8.10'),
      tap('inbox', '8.11'),
      tap('follow_up', '8.12'),
      tap('crm', '8.13'),
      tap('past_list', '8.14'),
      tap('leads_now', '8.15'),
      tap('top_goal', '8.16'),
      tap('listings', '8.17'),
      tap('lead_sources', '8.18'),
      tap('capacity', '8.19'),
      tap('close_rate', '8.20'),
      { qid: '8.21', key: 'busy_season', table: 'busy', type: 'busy', label: 'Busy months and slow months', options: chips(MONTHS) },
      tap('tried_before', '8.22'),
      tap('hiring', '8.23'),
      { qid: '8.24', key: 'lead_alerts', table: 'alerts', type: 'repeat', label: 'Who answers new leads, and who should get lead alerts?', help: 'Alerts stay off until you turn them on with us.', columns: [{ key: 'name', label: 'Name' }, { key: 'phone', label: 'Phone' }, { key: 'email', label: 'Email' }] },
      { qid: '8.25', key: 'lead_form_questions', table: 'intake', type: 'chips', allowOther: true, label: 'What should we ask leads before they come to you?', options: chips(['Service needed', 'How soon', 'Home or business', 'Own or rent', 'ZIP']) },
      { qid: '8.26', key: 'lead_disqualifiers', table: 'note', type: 'chips', label: 'Answers that mean "not a fit"', options: chips(['Renter', 'Outside our area', 'Just pricing', 'Commercial']) },
    ],
  },
  {
    key: 'account',
    title: 'Business registration and texting',
    blurb: 'This lets us set up your business phone and texting in your CRM before our call. Copy it from your IRS letter so it matches exactly.',
    fields: [
      { qid: '9.1', key: 'legal_business_name', table: 'ghl', type: 'text', required: true, label: 'Legal business name, exactly as registered with the IRS', prefillFrom: 'business_name', example: 'PARADISE HOME SERVICES LLC' },
      { qid: '9.2', key: 'dba_name', table: 'ghl', type: 'text', label: 'DBA or trade name, if different' },
      { qid: '9.3', key: 'business_entity_type', table: 'ghl', type: 'select', required: true, label: 'Business type', options: ['Sole Proprietorship', 'Partnership', 'Limited Liability Company (LLC)', 'Corporation', 'Non-Profit'] },
      { qid: '9.4', key: 'ein', table: 'ghl', type: 'ein', required: true, label: 'EIN (federal tax ID)', help: 'We only use this to register your texting. You will only see the last 4 after you save.', example: '12-3456789' },
      { qid: '9.5', key: 'legal_address', table: 'address', type: 'address', required: true, label: 'Legal business address, as on the EIN letter' },
      { qid: '9.6', key: 'timezone', table: 'ghl', type: 'select', required: true, label: 'Time zone', options: ['America/New_York', 'America/Chicago', 'America/Denver', 'America/Phoenix', 'America/Los_Angeles', 'America/Anchorage', 'Pacific/Honolulu'] },
      { qid: '9.7', key: 'website_url', table: 'ghl', type: 'url', required: true, label: 'Website for the registration', prefillFrom: 'website', help: 'Must load and show your business.' },
      { qid: '9.8', key: 'main_phone', table: 'ghl', type: 'tel', required: true, label: 'Main business phone', prefillFrom: 'phone_for_ads', help: 'The number on your ads and in your CRM.' },
      { qid: '9.8', key: 'support_email', table: 'ghl', type: 'email', required: true, label: 'Email for the account', prefillFrom: 'contact_email' },
      { qid: '9.8', key: 'authorized_rep', table: 'rep', type: 'rep', required: true, label: 'Authorized contact for the texting registration', help: 'Usually the owner. The carriers may send this person a verification text or email.' },
      { qid: '9.9', key: 'sms_opt_in_method', table: 'ghl', type: 'select', required: true, label: 'How do customers agree to be texted?', options: ['They call or text us first', 'A tick box on our website form', 'They tell us in person or on the phone', 'We ask in the booking confirmation', 'Meta lead form'] },
      { qid: '9.10', key: 'policy_pages', table: 'policies', type: 'policies', label: 'Privacy policy page and SMS terms page', help: 'Or say you do not have one and we will make it.' },
      { qid: '9.11', key: 'preferred_area_code', table: 'ghl', type: 'text', label: 'Preferred area code for your texting number', example: '512' },
      { qid: '9.12', key: 'review_link', table: 'ghl', type: 'url', label: 'Google review link', help: 'The link that opens the review box. Blank is fine.' },
      { qid: '9.12', key: 'booking_url', table: 'ghl', type: 'url', label: 'Online booking link', help: 'Leave blank if you do not have one.' },
    ],
  },
  {
    key: 'team',
    title: 'Your team and booking your call',
    blurb: 'Who we call when a login asks for a code, and a time to connect the accounts.',
    fields: [
      { qid: '10.1', key: 'ghl_users', table: 'users', type: 'repeat', label: 'Who should have a login to your CRM?', help: 'Owner, office manager, lead tech.', sheet: { n: 153 }, columns: [{ key: 'name', label: 'Name' }, { key: 'email', label: 'Email' }, { key: 'phone', label: 'Phone' }, { key: 'device', label: 'iPhone or Android' }] },
      { qid: '10.2', key: 'approver', table: 'contact', type: 'contact', label: 'Who approves ads and creative, and how fast can they reply?', sheet: { n: 5 }, roles: ['name', 'cell', 'email', 'speed'] },
      { qid: '10.3', key: 'billing_contact', table: 'contact', type: 'contact', label: 'Who pays invoices?', sheet: { n: 6 }, roles: ['name', 'email', 'cell'] },
      { qid: '10.4', key: 'meta_2fa', table: 'contact', type: 'contact', required: true, label: 'Who gets the Meta login and verification codes?', help: 'Name and phone only. Never a code. We will ask them to be on the access call.', sheet: { n: 8 }, roles: ['name', 'cell'] },
      { qid: '10.5', key: 'google_2fa', table: 'contact', type: 'contact', label: 'Who gets the Google codes?', help: 'Or the same person as Meta. One named person is enough.', sheet: { n: 9 }, sameAs: 'meta_2fa', roles: ['name', 'cell'] },
      { qid: '10.6', key: 'backup_2fa', table: 'contact', type: 'contact', label: 'Backup person for codes', sheet: { n: 10 }, roles: ['name', 'cell'] },
      tap('accounts', '10.7'),
      { qid: '10.7', key: 'web_person', table: 'sheet', type: 'text', label: 'Who manages your website and domain?', sheet: { n: 144 }, placeholder: 'Name, and how to reach them' },
      { qid: '10.8', key: 'past_agency_access', table: 'sheet', type: 'choice', label: 'Does a past agency still have access to your accounts?', sheet: { n: 85 }, options: chips(['Yes', 'No', 'Not sure']) },
      { qid: '10.9', key: 'access_call', table: 'call', type: 'calendar', required: true, label: 'Book your access call', help: 'On this call we connect your accounts and show you your new CRM.' },
    ],
  },
]
