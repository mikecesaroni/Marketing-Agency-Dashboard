// The onboarding call sheet: the master question list, and the launch gate.
//
// Pure on purpose. scripts/check-call-sheet.mjs imports this file, so it
// must not touch the DOM, React or supabaseClient. The panel draws it and
// writes what these functions return.
//
// Where an answer lives:
//   column   a real column on client_call_sheet (the gate, and the blocks
//            ads are built from: financing, the advertised phone, hours,
//            claims, the service fee, memberships)
//   intake   a column that already exists on onboarding_intake
//   ghl      a column that already exists on ghl_setup
//   answers  client_call_sheet.answers, keyed by the master question number
//   contact  one row of client_contacts
//   offers   client_offers
//   landing  landing_pages (already the home for question 162)
//
// A value the client typed on the signup form, or that we copied from the
// website, shows up here as a prefill. It does not count as confirmed, and
// it does not satisfy the launch gate, until the scribe accepts it or types
// over it. The gate reads only what was saved on the call sheet, the
// contacts table, the offers table and landing_pages. When the caller passes
// an access array, it also reads the access tracker (src/lib/accessTracker.js).

import { accessGateMissing, requiredAccessPlatforms } from './accessTracker.js'
import { checkupAnswerCount } from './marketingCheckup.js'

export const SECTIONS = [
  { n: 1, title: 'Contacts, roles and 2FA', from: 1, to: 17, blurb: 'Who gets the Meta and Google codes, first. Then everyone else we will call.' },
  { n: 2, title: 'Legal and business basics', from: 18, to: 29, blurb: 'Capture the legal name and address once. The EIN stays in this record, not in chat.' },
  { n: 3, title: 'Licenses, insurance, guarantees', from: 30, to: 36, blurb: 'Only claim what is written here.' },
  { n: 4, title: 'Services and jobs', from: 37, to: 43, blurb: 'What we push, and what we never send them.' },
  { n: 5, title: 'Service area', from: 44, to: 49, blurb: 'Where the trucks actually go.' },
  { n: 6, title: 'Hours and emergency service', from: 50, to: 53, blurb: '24/7 goes on an ad only when they say yes.' },
  { n: 7, title: 'Pricing, offers, memberships', from: 54, to: 66, blurb: 'The offer is what gets a stranger to call. Record what they will and will not run.' },
  { n: 8, title: 'Financing', from: 67, to: 72, blurb: 'Ask this early. Financing ads run only when this is yes and the provider and terms are filled in.' },
  { n: 9, title: 'Reviews, customers, competition', from: 73, to: 82, blurb: 'Confirm the public numbers. Do not invent a rating.' },
  { n: 10, title: 'Marketing history, goals, tools', from: 83, to: 97, blurb: 'Where leads come from today, and what a win looks like.' },
  { n: 11, title: 'Brand, creative, assets', from: 98, to: 110, blurb: 'Claims not written here do not go on an ad.' },
  { n: 12, title: 'Phone, texting, call handling', from: 111, to: 122, blurb: 'The advertised number is the one on the website. The owner cell is never used on ads.' },
  { n: 13, title: 'Meta', from: 123, to: 132, blurb: 'What we saw on the screen share. Billing is yes or no, never a card number.' },
  { n: 14, title: 'Google Ads, LSA, GBP, analytics', from: 133, to: 143, blurb: 'Access notes and the facts those accounts have to match.' },
  { n: 15, title: 'Website, domain, hosting', from: 144, to: 151, blurb: 'Delegate access where we can. If a password is the only way, name the password manager, not the password.' },
  { n: 16, title: 'GoHighLevel and landing pages', from: 152, to: 162, blurb: 'Every ad needs a landing page that is already saved on this client.' },
]

const column = (key, label, type, extra = {}) => ({ key, label, type, home: 'column', ...extra })
const intake = (key, label, type, extra = {}) => ({ key, label, type, home: 'intake', ...extra })
const ghl = (key, label, type, extra = {}) => ({ key, label, type, home: 'ghl', ...extra })
const answer = (key, label, type, extra = {}) => ({ key, label, type, home: 'answers', ...extra })
const contact = (role, key, label, type, extra = {}) => ({ key, label, type, home: 'contact', role, ...extra })

function q(n, section, prompt, extra) {
  return { n, section, prompt, fresh: false, gate: false, type: 'fields', ...extra }
}

export const QUESTIONS = [
  q(1, 1, 'Owner name', { parts: [contact('owner', 'name', 'Name', 'text', { mirror: ['intake', 'owner_name'] })] }),
  q(2, 1, 'Owner personal cell', {
    help: 'Usually their personal cell. Never put this number on an ad, a landing page or a business profile.',
    parts: [contact('owner', 'cell', 'Cell', 'tel', { mirror: ['intake', 'contact_phone'] })],
  }),
  q(3, 1, 'Owner email', { parts: [contact('owner', 'email', 'Email', 'email', { mirror: ['intake', 'contact_email'] })] }),
  q(4, 1, 'Day-to-day contact', {
    fresh: true,
    parts: ['name', 'cell', 'email', 'best_method', 'best_time'].map((key) => contact('day_to_day', key, labelFor(key), key === 'cell' ? 'tel' : key === 'email' ? 'email' : 'text')),
  }),
  q(5, 1, 'Who approves ads and creative, and their turnaround', {
    fresh: true,
    parts: [
      contact('approver', 'name', 'Name', 'text'),
      contact('approver', 'cell', 'Cell', 'tel'),
      contact('approver', 'email', 'Email', 'email'),
      contact('approver', 'turnaround_hours', 'Turnaround (hours)', 'number'),
    ],
  }),
  q(6, 1, 'Billing contact', {
    fresh: true,
    parts: [contact('billing', 'name', 'Name', 'text'), contact('billing', 'email', 'Email', 'email'), contact('billing', 'cell', 'Cell', 'tel')],
  }),
  q(7, 1, 'Office manager / dispatcher', {
    fresh: true,
    parts: [contact('dispatcher', 'name', 'Name', 'text'), contact('dispatcher', 'cell', 'Cell', 'tel')],
  }),
  q(8, 1, 'Who receives Meta 2FA codes', {
    fresh: true,
    gate: true,
    help: 'Name and phone only. Never type the code. Write "credential is in the password manager" if a login had to be shared.',
    parts: [contact('meta_2fa', 'name', 'Name', 'text'), contact('meta_2fa', 'cell', 'Phone that receives the code', 'tel')],
  }),
  q(9, 1, 'Who receives Google 2FA codes', {
    fresh: true,
    gate: true,
    help: 'Name and phone only. Never type the code. One named Meta or Google contact is enough to pass the launch gate.',
    parts: [contact('google_2fa', 'name', 'Name', 'text'), contact('google_2fa', 'cell', 'Phone that receives the code', 'tel')],
  }),
  q(10, 1, 'Backup 2FA person, and how we reach them live', {
    fresh: true,
    parts: [
      contact('backup_2fa', 'name', 'Name', 'text'),
      contact('backup_2fa', 'cell', 'Cell', 'tel'),
      contact('backup_2fa', 'reach_method', 'How we reach them during setup', 'text'),
    ],
  }),
  q(11, 1, 'Which email gets Meta and Google security emails', { fresh: true, parts: [answer('security_email', 'Email', 'email')] }),
  q(12, 1, 'Tech / web person, if any', {
    fresh: true,
    parts: [contact('web_person', 'name', 'Name', 'text'), contact('web_person', 'email', 'Email', 'email'), contact('web_person', 'cell', 'Cell', 'tel')],
  }),
  q(13, 1, 'OK to text? Preferred way to send updates', { fresh: true, parts: [answer('comms', 'Preference', 'text')] }),
  q(14, 1, 'How often do they want reporting?', { fresh: true, parts: [answer('reporting_frequency', 'Frequency', 'choice', { options: ['Weekly', 'Bi-weekly', 'Monthly'] })] }),
  q(15, 1, 'Who answers new leads', { parts: [intake('who_answers_leads', 'Names', 'text')] }),
  q(16, 1, 'Lead alert recipients and how the alert should arrive', {
    fresh: true,
    help: 'Phones for SMS, emails, and whether they want text, email or the app. The alert workflow stays off until the owner turns it on.',
    parts: [answer('lead_alerts', 'Recipients', 'long')],
  }),
  q(17, 1, 'Target response time to a new lead', { parts: [intake('response_time_to_lead', 'Response time', 'text')] }),

  q(18, 2, 'Legal business name, exactly as on the EIN letter', { fresh: true, parts: [ghl('legal_business_name', 'Legal name', 'text')] }),
  q(19, 2, 'DBA / brand name customers see', { parts: [intake('business_name', 'Brand name', 'text')] }),
  q(20, 2, 'EIN', { fresh: true, help: 'Shown as the last 4 digits. The full number stays on the GoHighLevel setup form. Do not paste it into chat, Slack or a doc.', parts: [ghl('ein', 'EIN', 'text')] }),
  q(21, 2, 'Business type', {
    fresh: true,
    parts: [ghl('business_entity_type', 'Type', 'choice', { options: ['Sole Proprietorship', 'Partnership', 'Limited Liability Company (LLC)', 'Corporation', 'Non-Profit', 'Other'] })],
  }),
  q(22, 2, 'Business address as on the EIN', {
    fresh: true,
    parts: [
      ghl('business_address', 'Street', 'text'),
      ghl('business_city', 'City', 'text'),
      ghl('business_state', 'State', 'text'),
      ghl('business_postal_code', 'ZIP', 'text'),
    ],
  }),
  q(23, 2, 'Storefront customers visit, or a service-area business with the address hidden?', {
    fresh: true,
    parts: [answer('is_service_area_business', 'Hide the address on Google?', 'yesno')],
  }),
  q(24, 2, 'Mailing address, if it is different', { fresh: true, parts: [answer('mailing_address', 'Mailing address', 'text')] }),
  q(25, 2, 'Website', { parts: [intake('website', 'Website', 'text')] }),
  q(26, 2, 'Years in business / year founded', { parts: [intake('years_in_business', 'Years', 'text')] }),
  q(27, 2, 'Number of trucks / techs', { fresh: true, parts: [answer('team_size_techs', 'Trucks / techs', 'text')] }),
  q(28, 2, 'Trade', { parts: [intake('industry_trade', 'Trade', 'text')] }),
  q(29, 2, 'Privacy policy URL and SMS terms', {
    fresh: true,
    help: 'Lead forms need a privacy page. Write "need one created" if the site does not have it.',
    parts: [ghl('privacy_policy_url', 'Privacy policy URL', 'text'), ghl('terms_url', 'SMS terms URL', 'text')],
  }),

  q(30, 3, 'License number, state and trade', { parts: [intake('license_number', 'License', 'text')] }),
  q(31, 3, 'What we may say about licensed, insured or certified', { parts: [intake('licensed_insured_certified', 'Summary', 'text')] }),
  q(32, 3, 'Insurance carrier, policy and COI expiry', {
    fresh: true,
    help: 'The certificate file goes in the client Drive folder, not here.',
    parts: [answer('coi', 'Carrier, policy, expiry', 'text')],
  }),
  q(33, 3, 'Bonded?', { fresh: true, parts: [answer('is_bonded', 'Bonded', 'yesno')] }),
  q(34, 3, 'Warranties and guarantees', { parts: [intake('current_offers_guarantees', 'Warranties', 'long')] }),
  q(35, 3, 'Certifications and manufacturer dealer status', { fresh: true, parts: [answer('certifications', 'Certifications', 'text')] }),
  q(36, 3, 'Awards, BBB, associations', { fresh: true, parts: [answer('awards_associations', 'Awards', 'text')] }),

  q(37, 4, 'Full service list', { parts: [intake('services_offered', 'Services', 'long')] }),
  q(38, 4, 'Top 3 most profitable services', { help: 'The jobs the ads push first. A list of three.', parts: [intake('most_profitable_service', 'Top services', 'long')] }),
  q(39, 4, 'Services they want more of', { parts: [intake('service_want_more', 'Want more', 'text')] }),
  q(40, 4, 'Jobs they do not want', { parts: [intake('jobs_to_avoid', 'Exclude', 'long')] }),
  q(41, 4, 'Residential, commercial, or both?', { fresh: true, parts: [answer('customer_segment', 'Segment', 'choice', { options: ['Residential', 'Commercial', 'Both'] })] }),
  q(42, 4, 'Brands they install, or will not touch', { fresh: true, parts: [answer('brands_installed', 'Brands', 'text')] }),
  q(43, 4, 'Most common jobs, with a rough price and time (Field Services, optional)', { fresh: true, parts: [answer('fs_job_catalog', 'Jobs', 'long')] }),

  q(44, 5, 'Home base city', {
    parts: [
      column('home_base_city', 'Home base city', 'text'),
      intake('service_area', 'Cities you cover', 'text'),
    ],
  }),
  q(45, 5, 'Cities to target, and areas to skip', { parts: [intake('target_cities', 'Cities', 'long')] }),
  q(46, 5, 'Zip codes served', { fresh: true, parts: [answer('service_zips', 'Zips', 'long')] }),
  q(47, 5, 'Service radius in miles', { parts: [intake('service_radius_miles', 'Miles', 'number')] }),
  q(48, 5, 'Areas they want to grow into', { fresh: true, parts: [answer('growth_areas', 'Growth areas', 'text')] }),
  q(49, 5, 'Travel fee, if any', { fresh: true, parts: [answer('travel_fee', 'Travel fee', 'text')] }),

  q(50, 6, 'Office hours and field hours', {
    fresh: true,
    parts: [column('hours_office', 'Office hours (Mon–Sun)', 'text'), column('hours_field', 'Field hours', 'text')],
  }),
  q(51, 6, 'Truly 24/7 emergency service?', {
    fresh: true,
    gate: true,
    help: 'Yes or no. Ads may say 24/7 only when this is yes.',
    parts: [column('offers_247', '24/7', 'yesno')],
  }),
  q(52, 6, 'After-hours / weekend fee', { fresh: true, parts: [answer('after_hours_fee', 'Fee', 'text')] }),
  q(53, 6, 'Holidays closed', { fresh: true, parts: [answer('holidays_closed', 'Holidays', 'text')] }),

  q(54, 7, 'Service call / diagnostic fee', {
    fresh: true,
    parts: [column('service_call_fee', 'Fee', 'text'), column('service_call_fee_waived', 'Waived if they do the work?', 'yesno')],
  }),
  q(55, 7, 'Free estimates? For which jobs?', { fresh: true, parts: [answer('free_estimates', 'Free estimates', 'text')] }),
  q(56, 7, 'Current specials, coupons and discounts', {
    fresh: true,
    type: 'offers',
    help: 'One row each. Tick "OK to advertise" only for an offer we may put on an ad.',
  }),
  q(57, 7, 'Discounts (seniors, military, first responders, teachers)', { fresh: true, parts: [answer('discounts', 'Discounts', 'text')] }),
  q(58, 7, 'Membership or maintenance plan', {
    fresh: true,
    parts: [
      column('membership_offered', 'Do they sell one?', 'yesno'),
      column('membership_name', 'Name', 'text'),
      column('membership_price', 'Price', 'text'),
      column('membership_includes', 'What it includes', 'long'),
    ],
  }),
  q(59, 7, 'Offers they are OK running in ads', {
    fresh: true,
    gate: true,
    help: 'Write the offers, or "none". A special above ticked OK to advertise also counts.',
    parts: [column('offers_ok_to_advertise', 'OK to advertise', 'long')],
  }),
  q(60, 7, 'Offers they will not run', { fresh: true, parts: [column('offers_never_run', 'Do not run', 'long')] }),
  q(61, 7, 'Typical price range by service', { parts: [intake('typical_price_range', 'Prices', 'long')] }),
  q(62, 7, 'Average job value', { help: 'Team only. Hidden from bots.', parts: [intake('average_job_value', 'Average job', 'number')] }),
  q(63, 7, 'Close rate on leads / estimates', { fresh: true, help: 'Team only.', parts: [answer('close_rate_pct', 'Close rate', 'text')] }),
  q(64, 7, 'Jobs per week they can handle now, and how many they want', { fresh: true, parts: [answer('capacity_jobs_per_week', 'Capacity', 'text')] }),
  q(65, 7, 'Rough customer lifetime value or repeat rate', { fresh: true, help: 'Team only.', parts: [answer('ltv_estimate', 'Lifetime value', 'text')] }),
  q(66, 7, 'Sales tax rules (Field Services, optional)', { fresh: true, parts: [answer('fs_sales_tax', 'Sales tax', 'text')] }),

  q(67, 8, 'Do they offer financing?', {
    fresh: true,
    gate: true,
    help: 'Required yes or no. If no, we do not run financing ads.',
    parts: [column('financing_available', 'Financing', 'yesno', { prefill: ['intake', 'financing_available'] })],
  }),
  q(68, 8, 'Financing provider', {
    fresh: true,
    gate: true,
    help: 'Required when financing is yes. GreenSky, Synchrony, Wells Fargo, Service Finance, Hearth, GoodLeap, or whoever they use.',
    parts: [column('financing_provider', 'Provider', 'text')],
  }),
  q(69, 8, 'Terms we may advertise, in their words', {
    fresh: true,
    gate: true,
    help: 'Required when financing is yes. The exact wording, such as "as low as $X/mo" or "0% for N months".',
    parts: [column('financing_terms', 'Terms', 'long')],
  }),
  q(70, 8, 'Minimum job size for financing', { fresh: true, parts: [column('financing_min_job', 'Minimum job', 'text')] }),
  q(71, 8, 'Financing application link', { fresh: true, parts: [column('financing_apply_url', 'Apply link', 'text')] }),
  q(72, 8, 'Legal disclaimer the provider requires', { fresh: true, parts: [column('financing_disclaimer', 'Disclaimer', 'long')] }),

  q(73, 9, 'Google rating', { parts: [intake('reviews_star_rating', 'Stars', 'text')] }),
  q(74, 9, 'Google review count', { parts: [intake('reviews_count', 'Count', 'text')] }),
  q(75, 9, 'Other review sites and counts', { fresh: true, parts: [answer('other_reviews', 'Other reviews', 'text')] }),
  q(76, 9, 'Ideal customer', { parts: [intake('ideal_customer', 'Ideal customer', 'long')] }),
  q(77, 9, 'Customer age range', { parts: [intake('customer_age_min', 'From', 'number'), intake('customer_age_max', 'To', 'number')] }),
  q(78, 9, 'Customer they do not want', { fresh: true, parts: [answer('customer_not_wanted', 'Not a fit', 'text')] }),
  q(79, 9, 'Top 3 competitors, name and website', { parts: [intake('competitors_to_beat', 'Competitors', 'long')] }),
  q(80, 9, 'Why customers pick them', { parts: [intake('why_people_choose', 'Why them', 'long')] }),
  q(81, 9, 'Most common objection', { parts: [intake('most_common_objection', 'Objection', 'text')] }),
  q(82, 9, 'Busy season, slow months, and whether the budget changes', { parts: [intake('busy_season', 'Season', 'text')] }),

  q(83, 10, 'Where leads come from today', { parts: [intake('leads_go_to', 'Lead sources', 'text')] }),
  q(84, 10, 'Past agencies: what worked, what did not, why they left', { parts: [intake('bad_experience_past_marketers', 'History', 'long')] }),
  q(85, 10, 'Does a past agency still have access that must be removed?', { fresh: true, parts: [answer('past_agency_access', 'Past access', 'text')] }),
  q(86, 10, 'What is working in current ads', { parts: [intake('current_ads_what_works', 'Working now', 'long')] }),
  q(87, 10, 'Main goal, and what success looks like in 90 days', { parts: [intake('main_goal', '90-day win', 'long'), intake('success_90_days', 'Success looks like', 'long')] }),
  q(88, 10, 'Leads needed per month', { parts: [intake('leads_needed_per_month', 'Leads / month', 'text')] }),
  q(89, 10, 'CRM or system they use today', { parts: [intake('crm_system', 'CRM', 'text')] }),
  q(90, 10, 'Field service software, and when it renews', { fresh: true, parts: [answer('field_software', 'Software and renewal', 'text')] }),
  q(91, 10, 'Other integrations (QuickBooks, Zapier, calendar)', { fresh: true, parts: [answer('integrations', 'Integrations', 'text')] }),
  q(92, 10, 'Meta budget per day', { parts: [intake('meta_ad_budget_per_day', 'Meta $/day', 'number')] }),
  q(93, 10, 'LSA budget', { parts: [intake('lsa_ad_budget_per_day', 'LSA budget', 'number')] }),
  q(94, 10, 'Google Ads budget per month', { fresh: true, parts: [answer('google_budget_month', 'Google $/month', 'text')] }),
  q(95, 10, 'Who pays the ad spend?', {
    fresh: true,
    parts: [answer('ad_spend_payment_model', 'Payment', 'choice', { options: ['Client card on the ad platform', 'Agency bills ad spend plus the fee'] })],
  }),
  q(96, 10, 'Agreement signed, and first payment received', { fresh: true, help: 'A note. The payment itself is recorded on Payments.', parts: [answer('agreement_note', 'Status', 'text')] }),
  q(97, 10, 'Marketing checkup (the answers behind the 90-day roadmap)', {
    type: 'checkup',
    help: 'Filled on the roadmap panel. This line shows whether it is in.',
  }),

  q(98, 11, 'Brand voice', { fresh: true, parts: [answer('brand_voice', 'Voice', 'text')] }),
  q(99, 11, 'Words they love, and words to avoid', {
    parts: [answer('words_love', 'Words they love', 'text'), intake('words_to_avoid', 'Words to avoid', 'text')],
  }),
  q(100, 11, 'Claims we can make, and claims we never say', {
    fresh: true,
    gate: true,
    help: 'Both are required. Write "none" when there is nothing to ban, or nothing extra we may claim.',
    parts: [column('approved_claims', 'DO say (verified)', 'long'), column('banned_claims', 'Never say', 'long')],
  }),
  q(101, 11, 'Family-owned, veteran-owned or locally owned', { fresh: true, parts: [answer('ownership_story', 'Story', 'text')] }),
  q(102, 11, 'Spanish or other-language ads needed?', { fresh: true, parts: [answer('languages', 'Languages', 'text')] }),
  q(103, 11, 'Logo files', { parts: [intake('has_logo', 'Logo on file?', 'yesno'), answer('logo_location', 'Where the file is', 'text')] }),
  q(104, 11, 'Brand colors, fonts and tagline', {
    fresh: true,
    parts: [intake('brand_color_primary', 'Primary color', 'text'), intake('brand_color_secondary', 'Second color', 'text'), answer('tagline', 'Tagline and fonts', 'text')],
  }),
  q(105, 11, 'Photos of real work, the team, the trucks, the shop', { parts: [intake('has_before_after_photos', 'Before/after on file?', 'yesno'), answer('photo_location', 'Folder link', 'text')] }),
  q(106, 11, 'Videos', { parts: [intake('has_video_footage', 'Footage on file?', 'yesno'), answer('video_location', 'Folder link', 'text')] }),
  q(107, 11, 'Testimonials, and permission to use names or photos', { fresh: true, parts: [answer('testimonial_permission', 'Permission', 'text')] }),
  q(108, 11, 'Will the owner or techs film, and when?', { fresh: true, parts: [answer('filming_availability', 'Filming', 'text')] }),
  q(109, 11, 'Ad styles they like or hate', { fresh: true, parts: [answer('creative_prefs', 'Styles', 'long')] }),
  q(110, 11, 'Preferred call to action', { help: 'Meta statics use Get Quote or Get Offer, never Call now.', parts: [intake('cta_offering', 'CTA', 'text')] }),

  q(111, 12, 'Advertised business number', {
    fresh: true,
    gate: true,
    help: 'The number on the website, trucks and Google profile. Not the owner cell. Check it against the page, and keep the page URL.',
    parts: [
      column('advertised_phone', 'Number', 'tel', { prefill: ['intake', 'phone_for_ads'] }),
      column('advertised_phone_source_url', 'Page we checked', 'text', { prefill: ['intake', 'website'] }),
      column('advertised_phone_verified', 'Verified against the website', 'check'),
      column('advertised_phone_verified_on', 'Verified on', 'date'),
    ],
  }),
  q(112, 12, 'Owner personal cell, kept off ads', {
    type: 'note',
    note: 'This is question 2. It is stored as the owner cell and is not the advertised number.',
  }),
  q(113, 12, 'Phone plan', {
    fresh: true,
    parts: [answer('phone_plan', 'Plan', 'choice', { options: ['Port the advertised number into HighLevel', 'New tracking number that forwards', 'Keep as-is'] })],
  }),
  q(114, 12, 'Port status', {
    fresh: true,
    type: 'vault',
    help: 'Carrier, account holder and account number stay in the password manager. Write only where that share lives, and whether the port is requested, submitted or done.',
    parts: [answer('port_status', 'Where the port credential lives, and the status', 'text')],
  }),
  q(115, 12, 'Port-out PIN location', {
    fresh: true,
    type: 'vault',
    help: 'Never type the PIN. Write where the share lives, such as "credential is in the password manager".',
    parts: [answer('port_pin_location', 'Where it lives', 'text')],
  }),
  q(116, 12, 'Recent phone bill and signed letter of authorization received?', {
    fresh: true,
    help: 'The file goes in the client Drive folder. This is only whether we have it.',
    parts: [answer('port_docs_received', 'Received', 'yesno')],
  }),
  q(117, 12, 'A2P contact: name, title, email, phone, and opt-in method', { fresh: true, parts: [answer('a2p_contact', 'A2P contact', 'long')] }),
  q(118, 12, 'Call forwarding, ring order, and routing hours', { fresh: true, parts: [answer('call_routing_note', 'Routing', 'long')] }),
  q(119, 12, 'After-hours handling and voicemail greeting', { fresh: true, parts: [answer('after_hours_handling', 'After hours', 'long')] }),
  q(120, 12, 'Is call recording OK?', { fresh: true, parts: [answer('call_recording_ok', 'Recording', 'yesno')] }),
  q(121, 12, 'Call tracking numbers in use', { fresh: true, parts: [answer('call_tracking_numbers', 'Numbers', 'text')] }),
  q(122, 12, 'Missed-call text-back, and who is told when they reply', { fresh: true, parts: [answer('mctb_text', 'Text-back', 'long')] }),

  q(123, 13, 'Meta Business Portfolio: id, admins, old agency to remove', { fresh: true, parts: [answer('meta_portfolio', 'Portfolio', 'long')] }),
  q(124, 13, 'Facebook Page name, URL and the access we were given', { fresh: true, parts: [answer('facebook_page', 'Page', 'long')] }),
  q(125, 13, 'Instagram handle, and whether partner access is on', { fresh: true, parts: [answer('instagram_handle', 'Instagram', 'text')] }),
  q(126, 13, 'Ad account id, time zone, currency, restrictions', { fresh: true, parts: [answer('meta_ad_account', 'Ad account', 'long')] }),
  q(127, 13, 'Is Meta billing OK?', {
    fresh: true,
    help: 'Yes or no only. Do not type a card number, last 4, or the name on the card.',
    parts: [answer('meta_billing_ok', 'Billing OK', 'yesno')],
  }),
  q(128, 13, 'Pixel / dataset, and whether Conversions API is needed', { fresh: true, parts: [answer('pixel', 'Pixel', 'text')] }),
  q(129, 13, 'Domain verification method and date', { fresh: true, parts: [answer('meta_domain_verified', 'Domain verification', 'text')] }),
  q(130, 13, 'Do they already have Meta access?', { parts: [intake('has_meta_access', 'Has access', 'yesno')] }),
  q(131, 13, 'Lead form questions and disqualifiers', { help: 'Multiple choice only when the form is built. This is the list to build from.', parts: [intake('lead_form_questions', 'Questions', 'long')] }),
  q(132, 13, 'Lead form thank-you: the call button uses the advertised number, and the link is a saved landing page', {
    fresh: true,
    parts: [answer('thank_you', 'Thank-you screen', 'text')],
  }),

  q(133, 14, 'Google Ads customer id, and whether the MCC invite was accepted', { fresh: true, parts: [answer('google_ads_account', 'Google Ads', 'text')] }),
  q(134, 14, 'Is Google Ads billing OK, with nothing past due?', {
    fresh: true,
    help: 'Yes or no. Do not type a card number.',
    parts: [answer('google_billing_ok', 'Billing OK', 'yesno')],
  }),
  q(135, 14, 'Conversions to track', { fresh: true, parts: [answer('conversions_to_track', 'Conversions', 'text')] }),
  q(136, 14, 'GA4 property, Tag Manager container, Search Console', { fresh: true, parts: [answer('analytics_ids', 'Ids', 'text')] }),
  q(137, 14, 'Local Services Ads account, and whether manager access was accepted', { fresh: true, parts: [answer('lsa_account', 'LSA', 'text')] }),
  q(138, 14, 'LSA categories, job types, areas and hours', { fresh: true, parts: [answer('lsa_categories', 'LSA setup', 'long')] }),
  q(139, 14, 'LSA license and insurance uploaded?', { fresh: true, parts: [answer('lsa_docs', 'Uploaded', 'text')] }),
  q(140, 14, 'LSA background checks: names and emails Google should invite', { fresh: true, parts: [answer('lsa_bg_checks', 'People', 'long')] }),
  q(141, 14, 'Google Guaranteed / Screened status, and who handles LSA leads', { fresh: true, parts: [answer('lsa_badge', 'Badge and owner', 'text')] }),
  q(142, 14, 'Google Business Profile owner, access and verification', { parts: [intake('has_google_business', 'We have access?', 'yesno'), answer('gbp_details', 'Profile, owner email, status', 'long')] }),
  q(143, 14, 'GBP categories, and who replies to reviews', {
    fresh: true,
    help: 'The phone on the profile has to be the advertised number from question 111.',
    parts: [answer('gbp_categories', 'Categories and review replies', 'text')],
  }),

  q(144, 15, 'Domains, registrar, who owns the account, renewal', { fresh: true, parts: [answer('domain', 'Domain', 'long')] }),
  q(145, 15, 'How we get registrar / DNS access', {
    fresh: true,
    type: 'vault',
    help: 'Delegate access, or name the password-manager share. Never the password.',
    parts: [answer('registrar_access', 'Access', 'text')],
  }),
  q(146, 15, 'Email provider on the domain', { fresh: true, help: 'So a DNS change does not break their mail.', parts: [answer('domain_email_provider', 'Email provider', 'text')] }),
  q(147, 15, 'Website platform, host, and who maintains it', { fresh: true, parts: [answer('website_platform', 'Platform and host', 'text')] }),
  q(148, 15, 'Website admin access', { parts: [intake('has_website_access', 'We have access?', 'yesno')] }),
  q(149, 15, 'Rebuild the site, landing pages only, or neither?', { fresh: true, parts: [answer('web_scope', 'Scope', 'choice', { options: ['Rebuild the site', 'Landing pages only', 'Neither'] })] }),
  q(150, 15, 'Citations and directories still to claim', { fresh: true, parts: [answer('citations', 'Directories', 'long')] }),
  q(151, 15, 'Old phone numbers or addresses to fix', { fresh: true, parts: [answer('nap_issues', 'NAP issues', 'text')] }),

  q(152, 16, 'GoHighLevel sub-account name, id and time zone', { fresh: true, parts: [answer('ghl_location', 'Sub-account', 'text'), ghl('timezone', 'Time zone', 'text')] }),
  q(153, 16, 'GoHighLevel users to add', { fresh: true, parts: [answer('ghl_users', 'Users', 'long')] }),
  q(154, 16, 'Calendars, appointment length, booking hours, self-booking', { fresh: true, parts: [answer('calendar_plan', 'Calendars', 'long')] }),
  q(155, 16, 'Pipeline changes off the default', { fresh: true, parts: [answer('pipeline_changes', 'Pipeline', 'text')] }),
  q(156, 16, 'From-address for CRM emails', { fresh: true, parts: [answer('crm_email_from', 'From', 'text')] }),
  q(157, 16, 'Inbox connections, and who answers them', { fresh: true, parts: [answer('inbox_connections', 'Inboxes', 'long')] }),
  q(158, 16, 'Google review link, and who sends review requests', { parts: [ghl('review_link', 'Review link', 'text'), answer('review_requests', 'Who sends them', 'text')] }),
  q(159, 16, 'Print: mailers, list source, offer, ship-to', { fresh: true, parts: [answer('print_request', 'Print', 'long')] }),
  q(160, 16, 'Customer list, open jobs, unsold estimates (Field Services, optional)', {
    fresh: true,
    help: 'The spreadsheet goes in the client Drive folder. This is only whether we have it.',
    parts: [answer('customer_list', 'Status', 'text')],
  }),
  q(161, 16, 'Stripe set up in the client name? (Field Services, optional)', {
    fresh: true,
    help: 'Status only. Never an account number or a key.',
    parts: [answer('fs_stripe_status', 'Status', 'text')],
  }),
  q(162, 16, 'Landing page the ads will use', {
    gate: true,
    type: 'landing',
    help: 'Saved under Landing pages on this client. The main website does not count unless it is listed there.',
  }),
]

function labelFor(key) {
  return (
    {
      name: 'Name',
      cell: 'Cell',
      email: 'Email',
      best_method: 'Best method',
      best_time: 'Best time',
      title: 'Title',
    }[key] || key
  )
}

export const QUESTION_BY_NUMBER = new Map(QUESTIONS.map((item) => [item.n, item]))

/** The words the database trigger uses. scripts/check-call-sheet.mjs reads them back out of the SQL. */
export const GATE_MESSAGES = [
  'financing yes/no',
  'financing provider and terms',
  'advertised phone verified against the website',
  'offers ok to advertise',
  'approved and banned claims',
  '24/7 yes/no',
  'a landing page',
  'a named 2FA contact',
]

const TEXT_COLUMNS = [
  'financing_provider',
  'financing_terms',
  'financing_min_job',
  'financing_apply_url',
  'financing_disclaimer',
  'advertised_phone',
  'advertised_phone_source_url',
  'service_call_fee',
  'offers_ok_to_advertise',
  'offers_never_run',
  'approved_claims',
  'banned_claims',
  'hours_office',
  'hours_field',
  'home_base_city',
  'membership_name',
  'membership_price',
  'membership_includes',
]

const NULLABLE_BOOLS = ['financing_available', 'offers_247', 'service_call_fee_waived', 'membership_offered']

export function blankSheet() {
  return {
    financing_available: null,
    financing_provider: '',
    financing_terms: '',
    financing_min_job: '',
    financing_apply_url: '',
    financing_disclaimer: '',
    advertised_phone: '',
    advertised_phone_source_url: '',
    advertised_phone_verified: false,
    advertised_phone_verified_on: '',
    offers_247: null,
    service_call_fee: '',
    service_call_fee_waived: null,
    offers_ok_to_advertise: '',
    offers_never_run: '',
    approved_claims: '',
    banned_claims: '',
    hours_office: '',
    hours_field: '',
    home_base_city: '',
    membership_offered: null,
    membership_name: '',
    membership_price: '',
    membership_includes: '',
    answers: {},
  }
}

export function blankContact() {
  return { name: '', title: '', cell: '', email: '', best_method: '', best_time: '', turnaround_hours: '', reach_method: '', notes: '' }
}

export function blankOffer(id) {
  return {
    id: id || '',
    kind: 'special',
    name: '',
    terms: '',
    starts_on: '',
    ends_on: '',
    ok_to_advertise: false,
    price: '',
    includes: '',
  }
}

export function blankState() {
  return { sheet: blankSheet(), intake: {}, ghl: {}, contacts: {}, offers: [], landingPages: [] }
}

export function sheetFromRow(row) {
  const sheet = blankSheet()
  if (!row) return sheet
  for (const key of Object.keys(sheet)) {
    if (key === 'answers') continue
    if (row[key] != null) sheet[key] = row[key]
  }
  sheet.answers = row.answers && typeof row.answers === 'object' ? row.answers : {}
  if (sheet.advertised_phone_verified_on) sheet.advertised_phone_verified_on = String(sheet.advertised_phone_verified_on).slice(0, 10)
  for (const key of TEXT_COLUMNS) if (sheet[key] == null) sheet[key] = ''
  return sheet
}

export function contactsFromRows(rows) {
  const out = {}
  for (const row of rows || []) {
    out[row.role] = { ...blankContact(), ...row }
    if (out[row.role].turnaround_hours == null) out[row.role].turnaround_hours = ''
  }
  return out
}

export function text(value) {
  return String(value ?? '').trim()
}

export function todayISO(date = new Date()) {
  const z = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${z(date.getMonth() + 1)}-${z(date.getDate())}`
}

/** Same rule as call_sheet_rejects_secret in supabase/call-sheet.sql. */
export function containsSecret(value) {
  if (value == null) return false
  if (typeof value === 'object') return Object.values(value).some((item) => containsSecret(item))
  return /\b(password|passcode|passwd|pin|2fa)\b\s*[:=]|\b(password|passcode|pin)\b\s+is\s+\S/i.test(String(value))
}

export const SECRET_MESSAGE = 'Leave the password, PIN or code out. Write where the credential lives, such as "credential is in the password manager".'

function scalarOrFlat(value) {
  if (value == null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return true
  if (typeof value !== 'object' || Array.isArray(value)) return false
  return Object.entries(value).every(([key, item]) => /^[a-z][a-z0-9_]{0,40}$/.test(key) && !['password', 'secret', 'code', 'pin', 'passcode'].includes(key) && (item == null || ['string', 'number', 'boolean'].includes(typeof item)))
}

export function answersOk(answers) {
  if (!answers || typeof answers !== 'object' || Array.isArray(answers)) return false
  for (const [key, entry] of Object.entries(answers)) {
    if (!/^[0-9]{1,3}$/.test(key) || Number(key) < 1 || Number(key) > 162) return false
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return false
    if (Object.keys(entry).some((name) => name !== 'value' && name !== 'confirmed')) return false
    if ('confirmed' in entry && typeof entry.confirmed !== 'boolean') return false
    if ('value' in entry && !scalarOrFlat(entry.value)) return false
    if (containsSecret(entry.value)) return false
  }
  return true
}

function presentValue(value, type) {
  if (type === 'yesno') return value === true || value === false
  if (type === 'check') return value === true
  if (value == null) return false
  if (typeof value === 'number') return !Number.isNaN(value)
  return text(value) !== ''
}

function asBool(value) {
  if (value === true || value === false) return value
  const s = text(value).toLowerCase()
  if (['yes', 'true', 'y'].includes(s)) return true
  if (['no', 'false', 'n'].includes(s)) return false
  return null
}

function readBag(ctx, table) {
  if (table === 'intake') return ctx.intake || {}
  if (table === 'ghl') return ctx.ghl || {}
  return {}
}

function prefillOf(part, ctx) {
  if (!part.prefill) return null
  const [table, key] = part.prefill
  const bag = readBag(ctx, table)
  // The form stores yes / no / not sure as words. "Not sure" is not a yes
  // and not a no, so it must not fall through to an older checkbox.
  if (key === 'financing_available' && text(bag.financing_answer)) return asBool(bag.financing_answer)
  const raw = bag[key]
  if (part.type === 'yesno') return asBool(raw)
  if (!presentValue(raw, part.type)) return null
  return raw
}

/** A client answer waiting on Confirm. confirmed:false is the flag; a missing flag is a scribe answer. */
function pendingAnswer(ctx, question, part) {
  const entry = answerEntry(ctx, question.n)
  if (!entry || entry.confirmed !== false) return null
  const value = entry.value
  const parts = question.parts || []
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return Object.prototype.hasOwnProperty.call(value, part.key) ? value[part.key] : null
  }
  if (parts.length === 1 && parts[0].key === part.key) return value
  return null
}

function answerEntry(ctx, n) {
  return ctx.sheet?.answers?.[String(n)] || null
}

function confirmedFlag(ctx, n) {
  return answerEntry(ctx, n)?.confirmed === true
}

export function partValue(part, ctx, question) {
  const confirmed = confirmedFlag(ctx, question.n)
  if (part.home === 'column') {
    const stored = ctx.sheet?.[part.key]
    if (part.type === 'check') {
      return stored === true
        ? { value: true, present: true, confirmed: true, prefilled: false }
        : { value: false, present: false, confirmed: false, prefilled: false }
    }
    if (presentValue(stored, part.type)) return { value: stored, present: true, confirmed: true, prefilled: false }
    const pending = pendingAnswer(ctx, question, part)
    if (presentValue(pending, part.type)) return { value: pending, present: true, confirmed: false, prefilled: true }
    const pre = prefillOf(part, ctx)
    if (presentValue(pre, part.type)) return { value: pre, present: true, confirmed: false, prefilled: true }
    return { value: part.type === 'yesno' ? null : '', present: false, confirmed: false, prefilled: false }
  }
  if (part.home === 'contact') {
    const row = ctx.contacts?.[part.role] || {}
    const stored = row[part.key]
    if (presentValue(stored, part.type === 'number' ? 'text' : part.type)) {
      return { value: stored, present: true, confirmed: true, prefilled: false }
    }
    const pending = pendingAnswer(ctx, question, part)
    if (presentValue(pending, part.type === 'number' ? 'text' : part.type)) {
      return { value: pending, present: true, confirmed: false, prefilled: true }
    }
    const mirror = part.mirror
    const mirrored = mirror ? readBag(ctx, mirror[0])[mirror[1]] : null
    if (presentValue(mirrored, 'text') && !text(row.name) && !text(row.cell) && !text(row.email)) {
      return { value: mirrored, present: true, confirmed: false, prefilled: true }
    }
    return { value: '', present: false, confirmed: false, prefilled: false }
  }
  if (part.home === 'intake' || part.home === 'ghl') {
    const stored = readBag(ctx, part.home)[part.key]
    const present = presentValue(stored, part.type)
    return { value: present ? stored : part.type === 'yesno' ? null : '', present, confirmed: present && confirmed, prefilled: present && !confirmed }
  }
  const entry = answerEntry(ctx, question.n)
  const answerParts = (question.parts || []).filter((item) => item.home === 'answers')
  let stored = entry?.value
  if (answerParts.length > 1) stored = stored && typeof stored === 'object' ? stored[part.key] : null
  if (presentValue(stored, part.type)) {
    if (entry?.confirmed === false) return { value: stored, present: true, confirmed: false, prefilled: true }
    return { value: stored, present: true, confirmed: confirmed || entry?.confirmed !== false, prefilled: false }
  }
  return { value: part.type === 'yesno' ? null : '', present: false, confirmed: false, prefilled: false }
}

export function questionView(question, ctx) {
  if (question.type === 'note') {
    const cell = partValue({ key: 'cell', type: 'tel', home: 'contact', role: 'owner', mirror: ['intake', 'contact_phone'] }, ctx, QUESTIONS[1])
    return { parts: [], filled: cell.present, confirmed: cell.confirmed, prefilled: cell.prefilled }
  }
  if (question.type === 'offers') {
    const rows = (ctx.offers || []).filter((row) => text(row.name))
    return { parts: [], filled: rows.length > 0, confirmed: rows.length > 0, prefilled: false }
  }
  if (question.type === 'landing') {
    const pages = (ctx.landingPages || []).filter((page) => text(page.url))
    return { parts: [], filled: pages.length > 0, confirmed: pages.length > 0, prefilled: false }
  }
  if (question.type === 'checkup') {
    const filled = checkupAnswerCount(ctx.intake?.checkup) > 0
    return { parts: [], filled, confirmed: filled, prefilled: false }
  }
  const parts = (question.parts || []).map((part) => ({ part, ...partValue(part, ctx, question) }))
  const prefilled = parts.some((item) => item.prefilled)
  const filled = parts.some((item) => item.present)
  const confirmed = filled && !prefilled && parts.some((item) => item.confirmed)
  return { parts, filled, confirmed, prefilled }
}

export function sheetProgress(ctx) {
  let filled = 0
  let confirmed = 0
  for (const question of QUESTIONS) {
    const view = questionView(question, ctx)
    if (view.filled) filled += 1
    if (view.confirmed) confirmed += 1
  }
  const missing = launchGateMissing(ctx)
  const required = Array.isArray(ctx.access) ? requiredAccessPlatforms(ctx.client, { answers: ctx.sheet?.answers, intake: ctx.intake }) : []
  const gateTotal = 7 + required.length
  return {
    total: QUESTIONS.length,
    filled,
    confirmed,
    gateTotal,
    gateDone: gateTotal - missing.length,
    missing,
  }
}

export function launchGateMissing(ctx = {}) {
  const sheet = ctx.sheet || {}
  const missing = []
  const fin = sheet.financing_available
  if (fin !== true && fin !== false) missing.push('financing yes/no')
  else if (fin === true && (!text(sheet.financing_provider) || !text(sheet.financing_terms))) missing.push('financing provider and terms')

  const phoneOk =
    text(sheet.advertised_phone) &&
    text(sheet.advertised_phone_source_url) &&
    sheet.advertised_phone_verified === true &&
    text(sheet.advertised_phone_verified_on)
  if (!phoneOk) missing.push('advertised phone verified against the website')

  const offerRow = (ctx.offers || []).some((row) => row.ok_to_advertise === true && text(row.name))
  if (!offerRow && !text(sheet.offers_ok_to_advertise)) missing.push('offers ok to advertise')

  if (!text(sheet.approved_claims) || !text(sheet.banned_claims)) missing.push('approved and banned claims')
  if (sheet.offers_247 !== true && sheet.offers_247 !== false) missing.push('24/7 yes/no')

  const hasPage = (ctx.landingPages || []).some((page) => text(typeof page === 'string' ? page : page.url))
  if (!hasPage) missing.push('a landing page')

  const named = ['meta_2fa', 'google_2fa'].some((role) => text(ctx.contacts?.[role]?.name))
  if (!named) missing.push('a named 2FA contact')

  // Absent (the table is not loaded, or not created yet) leaves the original
  // gate alone. An array, even an empty one, means access is in force.
  if (Array.isArray(ctx.access)) {
    missing.push(...accessGateMissing(ctx.client, ctx.sheet?.answers, ctx.intake, ctx.access))
  }
  return missing
}

function cloneState(state) {
  return {
    sheet: { ...state.sheet, answers: { ...(state.sheet?.answers || {}) } },
    intake: { ...(state.intake || {}) },
    ghl: { ...(state.ghl || {}) },
    contacts: Object.fromEntries(Object.entries(state.contacts || {}).map(([role, row]) => [role, { ...row }])),
    offers: [...(state.offers || [])],
    landingPages: [...(state.landingPages || [])],
  }
}

function setAnswer(state, n, value, confirmed = true) {
  const prev = state.sheet.answers[String(n)] || {}
  state.sheet.answers[String(n)] = { ...prev, value, confirmed }
}

function coerce(part, raw) {
  if (part.type === 'yesno' || part.type === 'check') {
    if (raw === true || raw === false) return raw
    return asBool(raw)
  }
  if (part.type === 'number') {
    const s = text(raw)
    if (!s) return ''
    const n = Number(s)
    return Number.isFinite(n) ? n : s
  }
  return raw == null ? '' : String(raw)
}

export function applyPartEdit(state, question, part, raw, { today = todayISO() } = {}) {
  const value = coerce(part, raw)
  if (containsSecret(value)) {
    const error = new Error(SECRET_MESSAGE)
    error.code = 'secret'
    throw error
  }
  const next = cloneState(state)
  if (part.home === 'column') {
    next.sheet[part.key] = value == null ? (part.type === 'yesno' ? null : '') : value
    if ((part.key === 'advertised_phone' || part.key === 'advertised_phone_source_url') && text(value) !== text(state.sheet?.[part.key])) {
      next.sheet.advertised_phone_verified = false
      next.sheet.advertised_phone_verified_on = ''
    }
    if (part.key === 'advertised_phone_verified') {
      next.sheet.advertised_phone_verified_on = value === true ? text(next.sheet.advertised_phone_verified_on) || today : ''
    }
    return next
  }
  if (part.home === 'contact') {
    const row = { ...blankContact(), ...(next.contacts[part.role] || {}) }
    row[part.key] = value == null ? '' : value
    if (containsSecret(row.notes) || containsSecret(row.reach_method) || containsSecret(row.best_method)) {
      const error = new Error(SECRET_MESSAGE)
      error.code = 'secret'
      throw error
    }
    next.contacts[part.role] = row
    if (part.mirror) next[part.mirror[0]][part.mirror[1]] = value == null ? '' : value
    next.sheet.answers[String(question.n)] = { confirmed: true }
    return next
  }
  if (part.home === 'intake' || part.home === 'ghl') {
    next[part.home][part.key] = part.type === 'number' && value === '' ? null : value
    const prev = next.sheet.answers[String(question.n)] || {}
    next.sheet.answers[String(question.n)] = { ...prev, confirmed: true }
    return next
  }
  const answerParts = (question.parts || []).filter((item) => item.home === 'answers')
  if (answerParts.length > 1) {
    const prev = answerEntry(next, question.n)?.value
    const bag = prev && typeof prev === 'object' ? { ...prev } : {}
    bag[part.key] = value
    setAnswer(next, question.n, bag, true)
  } else {
    setAnswer(next, question.n, value, true)
  }
  return next
}

/** Accept a prefilled value without retyping it. Copies it into its real home. */
export function confirmQuestion(state, question, { today = todayISO() } = {}) {
  let next = cloneState(state)
  if (question.type === 'note' || question.type === 'offers' || question.type === 'landing' || question.type === 'checkup') return next
  for (const part of question.parts || []) {
    const view = partValue(part, state, question)
    if (!view.prefilled) continue
    next = applyPartEdit(next, question, part, view.value, { today })
  }
  const prev = next.sheet.answers[String(question.n)] || {}
  next.sheet.answers[String(question.n)] = { ...prev, confirmed: true }
  return next
}

export function buildSheetRow(clientId, sheet) {
  const answers = sheet?.answers || {}
  if (!answersOk(answers)) {
    const error = new Error(containsSecret(answers) ? SECRET_MESSAGE : 'That answer is not in a shape the call sheet can store.')
    error.code = containsSecret(answers) ? 'secret' : 'shape'
    throw error
  }
  const row = { client_id: clientId, answers, updated_at: new Date().toISOString() }
  for (const key of TEXT_COLUMNS) row[key] = text(sheet?.[key]) || null
  for (const key of NULLABLE_BOOLS) {
    const value = sheet?.[key]
    row[key] = value === true || value === false ? value : null
  }
  row.advertised_phone_verified = sheet?.advertised_phone_verified === true
  row.advertised_phone_verified_on = text(sheet?.advertised_phone_verified_on) || null
  return row
}

export function contactRows(clientId, contacts) {
  const rows = []
  for (const [role, row] of Object.entries(contacts || {})) {
    const notes = text(row?.notes)
    const reach = text(row?.reach_method)
    const method = text(row?.best_method)
    if (containsSecret(notes) || containsSecret(reach) || containsSecret(method)) {
      const error = new Error(SECRET_MESSAGE)
      error.code = 'secret'
      throw error
    }
    const keep = ['name', 'title', 'cell', 'email', 'best_method', 'best_time', 'reach_method', 'notes'].some((key) => text(row?.[key])) || text(row?.turnaround_hours)
    if (!keep) continue
    const hours = text(row.turnaround_hours)
    rows.push({
      client_id: clientId,
      role,
      name: text(row.name) || null,
      title: text(row.title) || null,
      cell: text(row.cell) || null,
      email: text(row.email) || null,
      best_method: method || null,
      best_time: text(row.best_time) || null,
      turnaround_hours: hours && Number.isFinite(Number(hours)) ? Number(hours) : null,
      reach_method: reach || null,
      notes: notes || null,
      updated_at: new Date().toISOString(),
    })
  }
  return rows
}

export const CONTACT_ROLES = ['owner', 'day_to_day', 'approver', 'billing', 'dispatcher', 'web_person', 'meta_2fa', 'google_2fa', 'backup_2fa']

const TWO_FA_ROLES = new Set(['meta_2fa', 'google_2fa', 'backup_2fa'])
const SECRET_KEYS = new Set(['password', 'secret', 'code', 'pin', 'passcode'])

/** Last 4 digits of an EIN. The full number stays on the GoHighLevel form. */
export function einLast4(value) {
  const digits = String(value ?? '').replace(/\D/g, '')
  return digits ? digits.slice(-4) : ''
}

function maskEinText(value) {
  if (typeof value !== 'string') return value
  return value.replace(/\b\d{2}-\d{7}\b/g, (match) => einLast4(match))
}

/** Intake and GoHighLevel columns the call sheet writes. The EIN is not one of them. */
export function sheetWriteKeys() {
  const intake = []
  const ghl = []
  for (const question of QUESTIONS) {
    for (const part of question.parts || []) {
      if (part.home === 'intake') intake.push(part.key)
      if (part.mirror?.[0] === 'intake') intake.push(part.mirror[1])
      if (part.home === 'ghl' && part.key !== 'ein') ghl.push(part.key)
    }
  }
  return { intake: [...new Set(intake)], ghl: [...new Set(ghl)] }
}

/**
 * The call sheet as a Bot is handed it.
 * Gate columns, answers keyed by master question number, contacts and offers.
 * The full EIN is never included. A 2FA contact is a name and a role: no
 * existing you_may switch grants the phone that receives the code, so it
 * stays off. A password, PIN or code is left out.
 */
export function callSheetForBot(ctx) {
  const sheet = ctx?.sheet || blankSheet()
  const gate = {}
  for (const key of Object.keys(blankSheet())) {
    if (key === 'answers') continue
    let value = sheet[key]
    if (typeof value === 'string') {
      const clean = maskEinText(text(value))
      value = !clean || containsSecret(clean) ? null : clean
    } else if (value === undefined) value = null
    gate[key] = value
  }

  const answers = {}
  for (const question of QUESTIONS) {
    if (question.type === 'note' || question.type === 'checkup') continue
    const view = questionView(question, ctx || {})
    if (!view.filled) continue
    const value = botAnswerValue(question, view, ctx || {})
    if (value == null || value === '') continue
    if (typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0) continue
    if (containsSecret(value)) continue
    answers[String(question.n)] = { question: question.prompt, value, confirmed: view.confirmed === true }
  }

  const contacts = []
  for (const role of CONTACT_ROLES) {
    const row = ctx?.contacts?.[role]
    if (!row || !text(row.name)) continue
    const item = { role, name: text(row.name) }
    if (!TWO_FA_ROLES.has(role)) {
      for (const key of ['title', 'cell', 'email', 'best_method', 'best_time', 'turnaround_hours']) {
        const raw = row[key]
        if (raw == null || text(raw) === '' || containsSecret(raw)) continue
        item[key] = typeof raw === 'string' ? maskEinText(text(raw)) : raw
      }
    }
    contacts.push(item)
  }

  const offers = (ctx?.offers || [])
    .filter((row) => text(row.name) && !containsSecret(row.name))
    .map((row) => ({
      name: text(row.name),
      kind: row.kind || 'special',
      terms: secretOrText(row.terms),
      ok_to_advertise: row.ok_to_advertise === true,
      starts_on: text(row.starts_on) || null,
      ends_on: text(row.ends_on) || null,
      price: secretOrText(row.price),
      includes: secretOrText(row.includes),
    }))

  return { gate, answers, contacts, offers }
}

function secretOrText(value) {
  const clean = maskEinText(text(value))
  if (!clean || containsSecret(clean)) return null
  return clean
}

function botAnswerValue(question, view, ctx) {
  if (question.n === 20) {
    const last = einLast4(ctx.ghl?.ein)
    return last || null
  }
  if (question.type === 'offers') {
    const names = (ctx.offers || []).map((row) => text(row.name)).filter((name) => name && !containsSecret(name))
    return names.length ? names : null
  }
  if (question.type === 'landing') {
    const urls = (ctx.landingPages || []).map((page) => text(page.url)).filter(Boolean)
    return urls.length ? urls : null
  }
  const role = question.parts?.[0]?.role
  const twoFa = TWO_FA_ROLES.has(role)
  const parts = view.parts || []
  const kept = []
  for (const item of parts) {
    if (!item.present) continue
    if (twoFa && item.part.key !== 'name') continue
    if (item.part.key === 'ein') continue
    let value = item.value
    if (typeof value === 'string') value = maskEinText(text(value))
    if (value == null || value === '' || containsSecret(value)) continue
    kept.push([item.part.key, value])
  }
  if (!kept.length) return null
  if (kept.length === 1 && (question.parts || []).length === 1) return kept[0][1]
  return Object.fromEntries(kept)
}

export const EIN_PROPOSAL_REASON = 'The EIN is not filed from here. A person types it on the GoHighLevel setup form.'
export const NOTE_PROPOSAL_REASON = 'Question 112 is the owner cell. File it as question 2.'
export const CHECKUP_PROPOSAL_REASON = 'The checkup is filled on the roadmap, not from a draft.'

function clipProposal(value, n) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, n)
}

function flatProposalValue(value) {
  if (typeof value === 'string') {
    const clean = value.trim().slice(0, 2000)
    return clean ? { value: clean } : { bad: true }
  }
  if (typeof value === 'number') return Number.isFinite(value) ? { value } : { bad: true }
  if (typeof value === 'boolean') return { value }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const out = {}
    for (const key of Object.keys(value).slice(0, 20)) {
      if (!/^[a-z][a-z0-9_]{0,40}$/.test(key)) return { bad: true }
      if (SECRET_KEYS.has(key)) return { secret: true }
      const item = value[key]
      if (item == null || item === '') continue
      if (typeof item === 'string') out[key] = item.trim().slice(0, 2000)
      else if (typeof item === 'number' && Number.isFinite(item)) out[key] = item
      else if (typeof item === 'boolean') out[key] = item
      else return { bad: true }
    }
    return Object.keys(out).length ? { value: out } : { bad: true }
  }
  return { bad: true }
}

function locateProposal(item) {
  const field = clipProposal(item.field, 80)
  const rawN = item.question_number
  if (rawN != null && String(rawN).trim() !== '') {
    const n = Number(rawN)
    if (!Number.isInteger(n) || n < 1 || n > 162) return { reason: 'question_number has to be a master question from 1 to 162.' }
    const question = QUESTION_BY_NUMBER.get(n)
    if (!question) return { reason: `Question ${n} is not on the call sheet.` }
    return { question, field: field || null }
  }
  if (!field) return { reason: 'Each answer needs a question_number or a field.' }
  if (field === 'ein' || field.endsWith('.ein')) return { reason: EIN_PROPOSAL_REASON, code: 'ein' }
  if (field === 'offer') return { question: QUESTION_BY_NUMBER.get(56), field, via: 'offer' }
  if (field === 'landing' || field === 'landing_page') return { question: QUESTION_BY_NUMBER.get(162), field, via: 'landing' }
  if (field.includes('.')) {
    const [role, key] = field.split('.')
    if (!CONTACT_ROLES.includes(role) || !key) return { reason: `${field} is not a blank on the call sheet.` }
    for (const question of QUESTIONS) {
      const part = (question.parts || []).find((item) => item.home === 'contact' && item.role === role && item.key === key)
      if (part) return { question, part, field }
    }
    return { reason: `${field} is not a blank on the call sheet.` }
  }
  for (const question of QUESTIONS) {
    const part = (question.parts || []).find((item) => item.key === field)
    if (part) return { question, part, field }
  }
  return { reason: `${field} is not a blank on the call sheet.` }
}

function offerFromProposal(value) {
  if (typeof value === 'string') {
    return { kind: 'special', name: value, terms: '', starts_on: '', ends_on: '', ok_to_advertise: false, price: '', includes: '' }
  }
  if (!value || typeof value !== 'object') return null
  const name = text(value.name)
  if (!name) return null
  const kind = ['special', 'discount', 'membership'].includes(value.kind) ? value.kind : 'special'
  return {
    kind,
    name,
    terms: text(value.terms),
    starts_on: text(value.starts_on).slice(0, 10),
    ends_on: text(value.ends_on).slice(0, 10),
    ok_to_advertise: value.ok_to_advertise === true,
    price: text(value.price),
    includes: text(value.includes),
  }
}

/**
 * One draft a Bot wants filed. Returns the row to store, or { refused, code }.
 * Does not write anything. A secret is refused without being repeated.
 */
export function judgeIntakeAnswer(item) {
  const located = locateProposal(item || {})
  if (located.reason) return { refused: located.reason, code: located.code || 'shape' }
  const question = located.question
  if (question.n === 20 || located.part?.key === 'ein') return { refused: EIN_PROPOSAL_REASON, code: 'ein' }
  if (question.type === 'note') return { refused: NOTE_PROPOSAL_REASON, code: 'shape' }
  if (question.type === 'checkup') return { refused: CHECKUP_PROPOSAL_REASON, code: 'shape' }
  const flat = flatProposalValue(item.value)
  if (flat.secret || containsSecret(item.value) || containsSecret(item.source) || containsSecret(item.note)) {
    return { refused: SECRET_MESSAGE, code: 'secret' }
  }
  if (flat.bad) return { refused: 'A value is needed, as text, a yes or no, or one field per blank.', code: 'shape' }
  const source = clipProposal(item.source, 500)
  const note = clipProposal(item.note, 500)
  if (question.type === 'offers' || located.via === 'offer') {
    const offer = offerFromProposal(flat.value)
    if (!offer) return { refused: 'An offer needs a name.', code: 'shape' }
    if (containsSecret(offer)) return { refused: SECRET_MESSAGE, code: 'secret' }
    return { question_number: 56, field: located.field || 'offer', value: offer, source, note, kind: 'offer', offer }
  }
  if (question.type === 'landing' || located.via === 'landing') {
    const url = typeof flat.value === 'string' ? flat.value : ''
    if (!/^https?:\/\/\S+$/i.test(url)) return { refused: 'A landing page needs a full https address.', code: 'shape' }
    return { question_number: 162, field: located.field || 'landing', value: url, source, note, kind: 'landing' }
  }
  const parts = question.parts || []
  if (!parts.length) return { refused: 'That question is not filled from a draft.', code: 'shape' }
  let edits = []
  if (located.part) {
    const value = typeof flat.value === 'object' ? flat.value[located.part.key] : flat.value
    if (value == null || value === '') return { refused: 'A value is needed.', code: 'shape' }
    edits = [{ question, part: located.part, value }]
  } else if (parts.length === 1) {
    const value = typeof flat.value === 'object' ? flat.value[parts[0].key] : flat.value
    if (value == null || value === '') return { refused: 'A value is needed.', code: 'shape' }
    edits = [{ question, part: parts[0], value }]
  } else if (typeof flat.value === 'object') {
    for (const part of parts) {
      if (!(part.key in flat.value)) continue
      if (part.key === 'ein') return { refused: EIN_PROPOSAL_REASON, code: 'ein' }
      edits.push({ question, part, value: flat.value[part.key] })
    }
    if (!edits.length) return { refused: 'This question has more than one blank. Send an object with one value per blank.', code: 'shape' }
  } else {
    return { refused: 'This question has more than one blank. Send an object with one value per blank.', code: 'shape' }
  }
  for (const edit of edits) {
    if (containsSecret(edit.value)) return { refused: SECRET_MESSAGE, code: 'secret' }
  }
  const value = parts.length > 1 ? Object.fromEntries(edits.map((edit) => [edit.part.key, edit.value])) : edits[0].value
  return { question_number: question.n, field: located.field, value, source, note, kind: 'parts', edits }
}

/** Copy an accepted draft into the call sheet as confirmed. Throws code secret or shape. */
export function applyProposal(state, item, opts = {}) {
  const judged = judgeIntakeAnswer(item)
  if (judged.refused) {
    const error = new Error(judged.refused)
    error.code = judged.code || 'shape'
    throw error
  }
  if (judged.kind === 'landing') return { state, landingUrl: judged.value }
  if (judged.kind === 'offer') {
    const next = cloneState(state)
    next.offers = [...next.offers, { ...blankOffer(), ...judged.offer }]
    return { state: next }
  }
  let next = state
  for (const edit of judged.edits) next = applyPartEdit(next, edit.question, edit.part, edit.value, opts)
  return { state: next }
}
