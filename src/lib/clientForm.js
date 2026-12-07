// The client onboarding form: the short list a new client fills from their
// token link before the onboarding call, plus the account step that an older
// "?form=ghl" link still opens.
//
// WHY IT IS SHORT. The call sheet is where the team asks everything else,
// live, with a scribe. The link only asks what a client can answer in a few
// minutes without looking anything up. Sending it in still stamps
// onboarding_links.intake_submitted_at, which is what starts the roadmap.
//
// NOTHING ALREADY ANSWERED IS DROPPED. Columns stay. A save writes only the
// keys on this form, so an older answer (the checkup, the email, the revenue
// figure) is left as it was. Those answers still show on the client page and
// still pre-fill the call sheet.
//
// The two notes that are not call-sheet questions (best time for the call,
// anything else) live inside onboarding_intake.checkup under signup_call_time
// and signup_notes. That column already exists. A checkup save copies them
// through. They are not checkup answers, and they do not make the roadmap ready.
//
// Pure data plus small helpers, so scripts/check-client-form.mjs can pin
// it, and so the page and the link message never disagree about what the
// form asks.

import { cleanCheckup } from './marketingCheckup.js'

export const RADIUS_CHIPS = [15, 25, 40, 60]

/**
 * Best time and "anything else" are stored in onboarding_intake.checkup.
 * They are not checkup questions. checkupAnswerCount ignores them.
 */
export const SIGNUP_EXTRA_KEYS = ['signup_call_time', 'signup_notes']

/**
 * Short-form answers that already have a call-sheet question. The save
 * writes the same column the sheet reads, so the sheet shows Confirm.
 * question is the master question number.
 */
export const SIGNUP_PREFILL = [
  { key: 'business_name', question: 19 },
  { key: 'owner_name', question: 1 },
  { key: 'contact_phone', question: 2 },
  { key: 'phone_for_ads', question: 111 },
  { key: 'website', question: 25 },
  { key: 'service_area', question: 44 },
  { key: 'services_offered', question: 37 },
]

/**
 * Each step: key, title, blurb, and fields. Each field:
 *   key        the column, on onboarding_intake (table 'intake') or ghl_setup
 *              ('ghl'); a checkup question key (table 'checkup'); or one of
 *              SIGNUP_EXTRA_KEYS (table 'signup')
 *   label      the question, in the client's words
 *   type       text | textarea | number | email | tel | select | radius, and
 *              for the checkup: choice (tap one) | multi (tap all that apply)
 *   help       one line under the label, when the question needs one
 *   placeholder
 *   required   blocks Continue on that step
 *   options    for select (strings), choice and multi ({ value, label })
 *   half       sits side by side with its neighbour on a wide screen
 */
export const SIGNUP_STEPS = [
  {
    key: 'before',
    title: 'Before your call',
    blurb: 'A few things we need before we talk. Everything else we will ask on the call.',
    fields: [
      { key: 'business_name', table: 'intake', label: 'Business name', type: 'text', required: true, placeholder: 'As customers know it' },
      { key: 'owner_name', table: 'intake', label: 'Owner name', type: 'text', required: true, placeholder: 'Who we will be talking to', half: true },
      { key: 'contact_phone', table: 'intake', label: 'Owner personal cell', type: 'tel', required: true, placeholder: '(555) 123-4567', help: 'Your personal cell. We never put this number on ads.', half: true },
      { key: 'phone_for_ads', table: 'intake', label: 'Advertised business phone', type: 'tel', placeholder: 'The number on your website, trucks and Google listing', help: 'The number customers call. Leave it blank if it is the same as the cell above. We confirm it on the call.', half: true },
      { key: 'website', table: 'intake', label: 'Website', type: 'text', placeholder: 'www.company.com', help: 'Leave blank if you do not have one.', half: true },
      { key: 'service_area', table: 'intake', label: 'Service area', type: 'text', required: true, placeholder: 'Cities you cover, e.g. Round Rock, Georgetown, Pflugerville', help: 'Where the trucks go. We will pin the home base on the call.' },
      { key: 'services_offered', table: 'intake', label: 'Main services', type: 'textarea', required: true, placeholder: 'AC repair, AC install, furnace tune-ups...' },
      { key: 'signup_call_time', table: 'signup', label: 'Best time for the onboarding call', type: 'text', placeholder: 'e.g. Tue or Thu after 2pm' },
      { key: 'signup_notes', table: 'signup', label: 'Anything else we should know?', type: 'textarea', placeholder: 'Optional' },
    ],
  },
]

// The account step is not on the link a new client is sent. An older
// "?form=ghl" link still opens it, and the fields are the same columns.
export const ACCOUNT_STEP = {
  key: 'account',
  title: 'Your account',
  blurb: 'This sets up your CRM and registers your business to send text messages. Most of it is off your business registration; the EIN and legal name have to match it exactly.',
  fields: [
    { key: 'legal_business_name', table: 'ghl', label: 'Legal business name', type: 'text', required: true, placeholder: 'Exactly as registered with the IRS', prefillFrom: 'business_name' },
    { key: 'business_entity_type', table: 'ghl', label: 'Business type', type: 'select', required: true, options: ['Sole Proprietorship', 'Partnership', 'Limited Liability Company (LLC)', 'Corporation', 'Non-Profit'], half: true },
    { key: 'ein', table: 'ghl', label: 'EIN (federal tax ID)', type: 'text', required: true, placeholder: '12-3456789', help: 'Needed by the carriers before any text can be sent. Approval takes about a week.', half: true },
    { key: 'business_address', table: 'ghl', label: 'Street address', type: 'text', required: true, placeholder: '123 Main St' },
    { key: 'business_city', table: 'ghl', label: 'City', type: 'text', required: true, half: true },
    { key: 'business_state', table: 'ghl', label: 'State', type: 'text', required: true, placeholder: 'TX', half: true },
    { key: 'business_postal_code', table: 'ghl', label: 'ZIP', type: 'text', required: true, half: true },
    { key: 'timezone', table: 'ghl', label: 'Time zone', type: 'select', required: true, options: ['America/New_York', 'America/Chicago', 'America/Denver', 'America/Phoenix', 'America/Los_Angeles', 'America/Anchorage', 'Pacific/Honolulu'], half: true },
    { key: 'main_phone', table: 'ghl', label: 'Main business phone', type: 'tel', required: true, placeholder: '(555) 123-4567', prefillFrom: 'contact_phone', half: true },
    { key: 'support_email', table: 'ghl', label: 'Email for the account', type: 'email', required: true, placeholder: 'you@company.com', prefillFrom: 'contact_email', half: true },
    { key: 'preferred_area_code', table: 'ghl', label: 'Area code for your texting number', type: 'text', placeholder: 'e.g. 512', help: 'We match it if numbers are free there.', half: true },
    { key: 'website_url', table: 'ghl', label: 'Website', type: 'text', placeholder: 'https://company.com', prefillFrom: 'website', half: true },
    { key: 'authorized_rep_name', table: 'ghl', label: 'Authorised representative', type: 'text', placeholder: 'Usually the owner', prefillFrom: 'owner_name', help: 'The person the carriers can name on the registration.', half: true },
    { key: 'authorized_rep_email', table: 'ghl', label: 'Their email', type: 'email', prefillFrom: 'contact_email', half: true },
    { key: 'authorized_rep_phone', table: 'ghl', label: 'Their phone', type: 'tel', prefillFrom: 'contact_phone', half: true },
    { key: 'sms_opt_in_method', table: 'ghl', label: 'How do customers agree to be texted?', type: 'select', options: ['They call or text us first', 'A tick box on our website form', 'They tell us in person or on the phone', 'We ask in the booking confirmation'], help: 'The carriers ask. Pick the closest.', half: true },
    { key: 'review_link', table: 'ghl', label: 'Google review link', type: 'text', placeholder: 'The link that opens the review box', help: 'Goes in the "how did we do" text after a job. Blank is fine; we can find it.', half: true },
    { key: 'booking_url', table: 'ghl', label: 'Online booking link', type: 'text', placeholder: 'Leave blank if you do not have one', half: true },
    { key: 'privacy_policy_url', table: 'ghl', label: 'Privacy policy page', type: 'text', placeholder: 'https://company.com/privacy', help: 'Optional. Helps the text registration go through first time.', half: true },
    { key: 'notes', table: 'ghl', label: 'Anything else about the account?', type: 'textarea', placeholder: 'Optional' },
  ],
}

/** The form a client opens from the signup link or a plain onboarding link. */
export const FORM_STEPS = SIGNUP_STEPS

export const FORM_FIELDS = [...SIGNUP_STEPS.flatMap((s) => s.fields), ...ACCOUNT_STEP.fields]
export const INTAKE_FORM_KEYS = SIGNUP_STEPS.flatMap((s) => s.fields).filter((f) => f.table === 'intake').map((f) => f.key)
export const GHL_FORM_KEYS = ACCOUNT_STEP.fields.map((f) => f.key)
export const CHECKUP_FORM_KEYS = FORM_FIELDS.filter((f) => f.table === 'checkup').map((f) => f.key)

/** Steps for a link: the short form, or the account step for an older ghl link. */
export function stepsFor(only = '') {
  if (only === 'ghl') return [ACCOUNT_STEP]
  return SIGNUP_STEPS
}

const textOf = (v) => (v == null ? '' : String(v).trim())

/** The two signup notes, trimmed. Empty strings when they were not answered. */
export function signupExtras(checkup) {
  const bag = checkup && typeof checkup === 'object' && !Array.isArray(checkup) ? checkup : {}
  return {
    callTime: textOf(bag.signup_call_time).slice(0, 500),
    notes: textOf(bag.signup_notes).slice(0, 2000),
  }
}

/**
 * Put the signup notes back onto a checkup object a save is about to replace.
 * `cleaned` is the checkup questions only. The notes are copied from `existing`.
 */
export function withSignupExtras(existing, cleaned) {
  const out = { ...(cleaned && typeof cleaned === 'object' && !Array.isArray(cleaned) ? cleaned : {}) }
  const extras = signupExtras(existing)
  if (extras.callTime) out.signup_call_time = extras.callTime
  if (extras.notes) out.signup_notes = extras.notes
  return out
}

/** Nothing answered: '' for a typed or one-answer question, an empty list for a tap-all one. */
export function emptyAnswers() {
  const out = {}
  for (const f of FORM_FIELDS) out[f.key] = f.type === 'multi' ? [] : ''
  return out
}

/**
 * Saved rows in, form state out. Only keys the form owns; nulls stay
 * unanswered. Checkup taps are not form fields any more, so they are not
 * copied into the form. The two signup notes are.
 */
export function mergeAnswers(base, intakeRow, ghlRow) {
  const out = { ...base }
  const checkup = cleanCheckup(intakeRow?.checkup)
  for (const f of FORM_FIELDS) {
    if (f.table === 'signup') continue
    const v = f.table === 'checkup' ? checkup[f.key] : (f.table === 'intake' ? intakeRow : ghlRow)?.[f.key]
    if (v !== null && v !== undefined) out[f.key] = typeof v === 'number' ? String(v) : v
  }
  const extras = signupExtras(intakeRow?.checkup)
  if (extras.callTime) out.signup_call_time = extras.callTime
  if (extras.notes) out.signup_notes = extras.notes
  // Not asked on the short form. Kept in state so an older account link can
  // still pre-fill the account email from it, and a save of the short form
  // does not write the column (it is not one of the short-form keys).
  if (intakeRow?.contact_email) out.contact_email = intakeRow.contact_email
  return out
}

const blank = (v) => v === null || v === undefined || (Array.isArray(v) ? v.length === 0 : String(v).trim() === '')

/** The required fields on one step still empty, in order. */
export function missingOnStep(step, answers) {
  return step.fields.filter((f) => f.required && blank(answers[f.key])).map((f) => f.key)
}

/** The account step's fields carried over from earlier answers, where blank. */
export function prefillAccount(answers) {
  const out = { ...answers }
  for (const f of FORM_FIELDS) {
    if (!f.prefillFrom || !blank(out[f.key])) continue
    if (!blank(answers[f.prefillFrom])) out[f.key] = answers[f.prefillFrom]
  }
  return out
}

/**
 * Split form state into the two payloads the save functions take.
 *
 * Only keys this form owns are included, and a blank becomes null. Columns
 * the client is no longer asked are absent, so the save cannot clear them.
 *
 * `checkupBase` is the checkup object already on the row. The two signup
 * notes are written into it only when the client changed them, and every
 * other key on that object is copied through unchanged. When the notes did
 * not change, `checkup` is left out of the payload.
 */
export function splitAnswers(answers, { checkupBase = null } = {}) {
  const intake = {}
  const ghl = {}
  const checkup = {}
  for (const f of FORM_FIELDS) {
    const raw = answers[f.key]
    if (f.table === 'signup') continue
    if (f.table === 'checkup') {
      if (!blank(raw)) checkup[f.key] = raw
      continue
    }
    let v = blank(raw) ? null : raw
    if (v !== null && (f.type === 'number' || f.type === 'radius')) {
      const n = Number(v)
      v = Number.isFinite(n) ? n : null
    }
    ;(f.table === 'intake' ? intake : ghl)[f.key] = v
  }
  const next = {
    signup_call_time: textOf(answers.signup_call_time).slice(0, 500),
    signup_notes: textOf(answers.signup_notes).slice(0, 2000),
  }
  const prev = signupExtras(checkupBase)
  if (next.signup_call_time !== prev.callTime || next.signup_notes !== prev.notes) {
    const merged = checkupBase && typeof checkupBase === 'object' && !Array.isArray(checkupBase) ? { ...checkupBase } : {}
    delete merged.signup_call_time
    delete merged.signup_notes
    if (next.signup_call_time) merged.signup_call_time = next.signup_call_time
    if (next.signup_notes) merged.signup_notes = next.signup_notes
    const cleaned = cleanCheckup(checkup)
    for (const key of Object.keys(cleaned)) merged[key] = cleaned[key]
    intake.checkup = merged
  }
  return { intake, ghl }
}

/** How much of the form is answered: required fields, and everything. */
export function progress(answers, steps = FORM_STEPS) {
  const fields = steps.flatMap((s) => s.fields)
  const required = fields.filter((f) => f.required)
  return {
    required: required.filter((f) => !blank(answers[f.key])).length,
    requiredTotal: required.length,
    answered: fields.filter((f) => !blank(answers[f.key])).length,
    total: fields.length,
  }
}
