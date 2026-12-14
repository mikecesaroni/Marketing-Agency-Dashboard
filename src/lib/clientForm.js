// The client onboarding form: ten sections, filled from the token link.
//
// A save writes only keys this form owns. An older answer (revenue, the
// team's call notes, a checkup tap this form does not ask) is left as it
// was. Gate facts are not written onto the call sheet. They land as
// unconfirmed answers, so the sheet shows Confirm and the launch gate stays
// closed until a person ticks them.
//
// The 16 key checkup questions are on the form. Sending it in stamps
// onboarding_links.intake_submitted_at once, which is what starts the
// roadmap email.

import { containsSecret, einLast4, SECRET_MESSAGE } from './callSheet.js'
import { cleanCheckup } from './marketingCheckup.js'
import { HOUR_DAYS, INTAKE_SECTIONS, TRADE_SERVICES } from './intakeQuestions.js'

export { SECRET_MESSAGE }
export const RADIUS_CHIPS = [15, 25, 40, 60]
export const SIGNUP_EXTRA_KEYS = ['signup_call_time', 'signup_notes', 'logo_later']

// The owner phone keeps the call-sheet wording, label: 'Owner personal cell'
/** Answers the short form used to write, still mapped onto the call sheet. */
export const SIGNUP_PREFILL = [
  { key: 'business_name', question: 19 },
  { key: 'owner_name', question: 1 },
  { key: 'contact_phone', question: 2 },
  { key: 'phone_for_ads', question: 111 },
  { key: 'website', question: 25 },
  { key: 'service_area', question: 44 },
  { key: 'services_offered', question: 37 },
]

export const FORM_STEPS = INTAKE_SECTIONS
export const ACCOUNT_STEP = INTAKE_SECTIONS.find((step) => step.key === 'account')

const ALL_FIELDS = INTAKE_SECTIONS.flatMap((step) => step.fields)
export const FORM_FIELDS = ALL_FIELDS.filter((field) => !field.echo)
export const INTAKE_FORM_KEYS = [
  ...new Set(FORM_FIELDS.filter((field) => field.table === 'intake' && field.key !== 'financing_answer').map((field) => field.key)),
  'financing_answer',
  'reviews_star_rating',
  'reviews_count',
  'customer_age_min',
  'customer_age_max',
  'brand_color_primary',
  'brand_color_secondary',
  'who_answers_leads',
  'busy_season',
]
export const GHL_FORM_KEYS = [
  'legal_business_name',
  'dba_name',
  'business_entity_type',
  'ein',
  'business_address',
  'business_city',
  'business_state',
  'business_postal_code',
  'business_country',
  'timezone',
  'website_url',
  'main_phone',
  'support_email',
  'authorized_rep_name',
  'authorized_rep_title',
  'authorized_rep_email',
  'authorized_rep_phone',
  'sms_opt_in_method',
  'privacy_policy_url',
  'terms_url',
  'preferred_area_code',
  'review_link',
  'booking_url',
]
export const CHECKUP_FORM_KEYS = FORM_FIELDS.filter((field) => field.table === 'checkup').map((field) => field.key)
export const KEY_CHECKUP_KEYS = FORM_FIELDS.filter((field) => field.keyCheckup).map((field) => field.key)

const LIST_TYPES = new Set(['chips', 'multi'])
const textOf = (value) => (value == null ? '' : String(value).trim())
const blank = (value) => value === null || value === undefined || (Array.isArray(value) ? value.length === 0 : String(value).trim() === '')

export function stepsFor(only = '') {
  if (only === 'ghl') return [ACCOUNT_STEP]
  return FORM_STEPS
}

export function signupExtras(checkup) {
  const bag = checkup && typeof checkup === 'object' && !Array.isArray(checkup) ? checkup : {}
  return {
    callTime: textOf(bag.signup_call_time).slice(0, 500),
    notes: textOf(bag.signup_notes).slice(0, 2000),
    logoLater: textOf(bag.logo_later) === 'yes',
  }
}

/** Put notes the form does not treat as checkup answers back onto a checkup save. */
export function withSignupExtras(existing, cleaned) {
  const out = { ...(cleaned && typeof cleaned === 'object' && !Array.isArray(cleaned) ? cleaned : {}) }
  const extras = signupExtras(existing)
  if (extras.callTime) out.signup_call_time = extras.callTime
  if (extras.notes) out.signup_notes = extras.notes
  if (extras.logoLater) out.logo_later = 'yes'
  return out
}

function emptyHours() {
  return Object.fromEntries(HOUR_DAYS.map(([day]) => [day, { closed: false, open: '', close: '' }]))
}

function hoursAnswered(grid) {
  return HOUR_DAYS.some(([day]) => {
    const row = grid?.[day]
    return row && !row.closed && textOf(row.open) && textOf(row.close)
  })
}

function emptyFor(field) {
  if (LIST_TYPES.has(field.type)) return []
  if (field.type === 'hours') return emptyHours()
  if (field.type === 'address') return { street: '', city: '', state: '', zip: '', country: 'US' }
  if (field.type === 'rep') return { name: '', title: '', email: '', phone: '' }
  if (field.type === 'repeat') return []
  if (field.type === 'fee') return { kind: '', amount: '' }
  if (field.type === 'reviews') return { stars: '', count: '' }
  if (field.type === 'colors') return { primary: '', secondary: '' }
  if (field.type === 'ages') return { min: '', max: '' }
  if (field.type === 'pair') return { skip: '', grow: '' }
  if (field.type === 'group') return {}
  if (field.type === 'policies') return { privacy: '', terms: '', make: false }
  if (field.type === 'busy') return { busy: [], slow: [] }
  if (field.type === 'contact') return {}
  if (field.type === 'calendar') return { choice: '', note: '' }
  if (field.key === 'logo_later') return false
  return ''
}

export function emptyAnswers() {
  const out = { phone_same: false, logo_later: false, ein_on_file: '' }
  for (const field of FORM_FIELDS) out[field.key] = emptyFor(field)
  return out
}

function matchRule(rule, answers) {
  if (!rule) return true
  const value = answers[rule.key]
  if (rule.equals !== undefined) return value === rule.equals
  if (rule.oneOf) return rule.oneOf.includes(value)
  return true
}

export function fieldVisible(field, answers) {
  return matchRule(field.showIf, answers)
}

export function optionsFor(field, answers) {
  if (field.optionsFrom === 'trade') {
    const list = TRADE_SERVICES[answers.industry_trade] || []
    return list.map((label) => ({ value: label, label }))
  }
  if (field.optionsFrom === 'services') {
    const list = Array.isArray(answers.services_offered) ? answers.services_offered : []
    return list.map((label) => ({ value: label, label }))
  }
  return field.options || []
}

function listText(value) {
  const items = Array.isArray(value) ? value : textOf(value).split('\n')
  return items.map((item) => textOf(item)).filter(Boolean).join('\n')
}

function hoursSummary(grid) {
  if (!grid || typeof grid !== 'object') return ''
  return HOUR_DAYS.map(([day, label]) => {
    const row = grid[day] || {}
    if (row.closed || (!textOf(row.open) && !textOf(row.close))) return `${label} closed`
    return `${label} ${textOf(row.open)}-${textOf(row.close)}`
  }).join('; ')
}

function boolChoice(value) {
  if (value === true || value === 'true') return true
  if (value === false || value === 'false') return false
  return null
}

function contactValue(raw, field) {
  const src = raw && typeof raw === 'object' ? raw : {}
  const out = {}
  if (textOf(src.name)) out.name = textOf(src.name)
  if (textOf(src.cell)) out.cell = textOf(src.cell)
  if (textOf(src.email)) out.email = textOf(src.email)
  if (field.roles?.includes('speed') && textOf(src.speed)) {
    const hours = { 'Same day': 8, '24 hours': 24, '2 to 3 days': 48 }[src.speed]
    if (hours) out.turnaround_hours = hours
  }
  return out
}

function feeValue(raw) {
  if (!raw || !raw.kind) return null
  if (raw.kind === 'none') return { service_call_fee: 'No fee', service_call_fee_waived: false }
  return {
    service_call_fee: textOf(raw.amount),
    service_call_fee_waived: raw.kind === 'waived',
  }
}

/** A required question still waiting on an answer. Hidden questions do not count. */
export function fieldSatisfied(field, answers, ctx = {}) {
  if (field.echo) return !blank(answers[field.echoOf])
  if (field.skipKey && answers[field.skipKey]) return true
  if (field.key === 'phone_for_ads' && answers.phone_same) return !blank(answers.contact_phone)
  if (field.key === 'ein' && textOf(answers.ein_on_file).length === 4 && blank(answers.ein)) return true
  if (field.type === 'calendar') return answers.access_call?.choice === 'booked' || answers.access_call?.choice === 'callback'
  if (field.type === 'address') {
    const a = answers.legal_address || {}
    return !blank(a.street) && !blank(a.city) && !blank(a.state) && !blank(a.zip)
  }
  if (field.type === 'rep') {
    const r = answers.authorized_rep || {}
    return !blank(r.name) && !blank(r.title) && !blank(r.email) && !blank(r.phone)
  }
  if (field.type === 'contact' && field.required) {
    const c = answers[field.key] || {}
    return !blank(c.name) && !blank(c.cell)
  }
  if (field.type === 'hours') return hoursAnswered(answers.hours_grid)
  if (field.type === 'upload') return (ctx.uploads || []).some((file) => file.kind === field.uploadKind)
  const value = answers[field.key]
  if (field.type === 'chips' && field.max) return Array.isArray(value) && value.length > 0 && value.length <= field.max
  if (value && typeof value === 'object') {
    return Object.values(value).some((item) => item === true || (typeof item === 'number' && !Number.isNaN(item)) || (typeof item === 'string' && item.trim() !== '') || (Array.isArray(item) && item.length > 0))
  }
  return !blank(value)
}

function isRequired(field, answers) {
  if (field.required) return true
  if (field.requiredIf) return matchRule(field.requiredIf, answers)
  return false
}

export function missingOnStep(step, answers, ctx = {}) {
  return step.fields
    .filter((field) => !field.echo && fieldVisible(field, answers) && isRequired(field, answers) && !fieldSatisfied(field, answers, ctx))
    .map((field) => field.key)
}

export function firstMissingSection(steps, answers, ctx = {}) {
  const index = steps.findIndex((step) => missingOnStep(step, answers, ctx).length > 0)
  return index === -1 ? 0 : index
}

/** Percent of required answers, and a minute estimate for what is left. */
export function progress(answers, steps = FORM_STEPS, ctx = {}) {
  const fields = steps.flatMap((step) => step.fields).filter((field) => fieldVisible(field, answers) && !field.echo)
  const required = fields.filter((field) => isRequired(field, answers))
  const requiredDone = required.filter((field) => fieldSatisfied(field, answers, ctx)).length
  const optionalLeft = fields.filter((field) => !isRequired(field, answers) && !fieldSatisfied(field, answers, ctx)).length
  const requiredLeft = required.length - requiredDone
  const minutesLeft = Math.ceil((requiredLeft * 20 + optionalLeft * 8) / 60)
  const pct = required.length ? Math.round((requiredDone / required.length) * 100) : 100
  return {
    required: requiredDone,
    requiredTotal: required.length,
    answered: fields.filter((field) => fieldSatisfied(field, answers, ctx)).length,
    total: fields.length,
    pct,
    minutesLeft,
    label: `${pct}% done · about ${minutesLeft} min left`,
  }
}

function linesOf(value) {
  if (Array.isArray(value)) return value.map((item) => textOf(item)).filter(Boolean)
  return textOf(value).split('\n').map((item) => item.trim()).filter(Boolean)
}

export function prefillAccount(answers) {
  const out = { ...answers }
  for (const field of FORM_FIELDS) {
    if (!field.prefillFrom || !blank(out[field.key])) continue
    if (!blank(answers[field.prefillFrom])) out[field.key] = answers[field.prefillFrom]
  }
  const rep = { ...(out.authorized_rep || {}) }
  if (!textOf(rep.name) && textOf(out.owner_name)) rep.name = out.owner_name
  if (!textOf(rep.email) && textOf(out.contact_email)) rep.email = out.contact_email
  if (!textOf(rep.phone) && textOf(out.contact_phone)) rep.phone = out.contact_phone
  out.authorized_rep = rep
  if (out.phone_same && textOf(out.contact_phone)) out.phone_for_ads = out.contact_phone
  return out
}

function putSheet(bags, field, value) {
  const targets = []
  if (field.sheet) targets.push(field.sheet)
  for (const part of field.sheetParts || []) targets.push(part)
  for (const part of field.parts || []) if (part.sheet) targets.push({ ...part.sheet, from: part.key })
  for (const target of targets) {
    const key = String(target.n)
    const piece = target.from ? value?.[target.from] : target.part ? value : value
    if (target.part) {
      bags[key] = bags[key] && typeof bags[key] === 'object' ? bags[key] : {}
      if (piece === null || piece === undefined || piece === '') delete bags[key][target.part]
      else bags[key][target.part] = piece
    } else if (target.from) {
      bags[key] = bags[key] && typeof bags[key] === 'object' ? bags[key] : {}
      if (piece === null || piece === undefined || piece === '') delete bags[key][target.from]
      else bags[key][target.from] = piece
    } else {
      bags[key] = piece
    }
  }
}

/**
 * Split form state into the two payloads the token functions take.
 * Intake carries `_extra` for the call-sheet prefills. onboarding_apply
 * drops that key because it is not a column.
 */
export function splitAnswers(answers, { checkupBase = null, loadedIntake = null, loadedGhl = null } = {}) {
  const filled = prefillAccount(answers)
  const intake = {}
  const ghl = {}
  const priorIntake = loadedIntake || {}
  const priorGhl = loadedGhl || {}
  const checkup = {}
  const bags = {}
  const extra = { prefills: {}, offers: [], memberships: [], hours_grid: null, last_section: textOf(filled.last_section), access_call_source: '' }

  // A blank the form has never saved is left out, so an autosave cannot wipe
  // a column this visit did not change. Clearing a value that was on the row
  // still writes null.
  const writeColumn = (bag, prior, key, value) => {
    if (blank(value)) {
      if (!blank(prior?.[key])) bag[key] = null
      return
    }
    bag[key] = value
  }
  const writeIntake = (key, value) => writeColumn(intake, priorIntake, key, value)
  const writeGhl = (key, value) => writeColumn(ghl, priorGhl, key, value)

  for (const field of FORM_FIELDS) {
    if (!fieldVisible(field, filled) && field.showIf) {
      if (field.table === 'sheet') putSheet(bags, field, null)
      continue
    }
    const raw = filled[field.key]
    if (field.table === 'intake') {
      if (field.key === 'financing_answer') {
        writeIntake('financing_answer', raw)
        continue
      }
      if (field.key === 'industry_trade') {
        const other = textOf(filled.industry_other)
        writeIntake('industry_trade', raw === 'Other' && other ? `Other: ${other}` : raw)
        continue
      }
      if (LIST_TYPES.has(field.type)) {
        let text = listText(raw)
        if (field.key === 'lead_form_questions') {
          const skip = listText(filled.lead_disqualifiers)
          if (skip) text = [text, skip ? `Not a fit: ${skip.replaceAll('\n', ', ')}` : ''].filter(Boolean).join('\n')
        }
        writeIntake(field.key, text)
        if (field.sheet) putSheet(bags, field, text)
        continue
      }
      writeIntake(field.key, field.type === 'number' || field.type === 'radius' ? (blank(raw) ? null : Number(raw)) : raw)
      continue
    }
    if (field.table === 'ghl') {
      if (field.key === 'ein') {
        const digits = String(raw || '').replace(/\D/g, '')
        if (digits.length === 9) ghl.ein = `${digits.slice(0, 2)}-${digits.slice(2)}`
        continue
      }
      writeGhl(field.key, blank(raw) ? null : textOf(raw).slice(0, field.maxLength || 2000))
      continue
    }
    if (field.table === 'checkup') {
      if (!blank(raw)) checkup[field.key] = raw
      continue
    }
    if (field.table === 'sheet') {
      let value = raw
      if (LIST_TYPES.has(field.type)) value = listText(raw)
      if (field.key === 'offers_247' || field.key === 'is_service_area_business') value = boolChoice(raw)
      if (field.key === 'offers_ok') {
        value = raw === 'none' ? 'none' : raw === 'ok' ? 'Client says the ticked offers are OK to advertise' : raw === 'not_in_ads' ? 'Do not put these offers on ads' : null
      }
      putSheet(bags, field, blank(value) && value !== false ? null : value)
      continue
    }
    if (field.table === 'offer') {
      extra.offers = (Array.isArray(raw) ? raw : [])
        .filter((row) => textOf(row.name) || textOf(row.terms))
        .map((row) => ({
          name: textOf(row.name).slice(0, 200),
          terms: textOf(row.terms).slice(0, 500),
          ends_on: textOf(row.ends_on).slice(0, 40),
          client_ok: row.client_ok === true,
        }))
    }
    if (field.table === 'membership') {
      extra.memberships = (Array.isArray(raw) ? raw : [])
        .filter((row) => textOf(row.name))
        .map((row) => ({ name: textOf(row.name).slice(0, 200), price: textOf(row.price).slice(0, 80), includes: textOf(row.includes).slice(0, 500) }))
    }
    if (field.table === 'hours') {
      extra.hours_grid = raw && typeof raw === 'object' ? raw : null
      putSheet(bags, field, hoursAnswered(raw) ? hoursSummary(raw) : null)
    }
    if (field.table === 'reviews') {
      writeIntake('reviews_star_rating', textOf(raw?.stars))
      writeIntake('reviews_count', textOf(raw?.count))
    }
    if (field.table === 'colors') {
      writeIntake('brand_color_primary', textOf(raw?.primary))
      writeIntake('brand_color_secondary', textOf(raw?.secondary))
    }
    if (field.table === 'ages') {
      writeIntake('customer_age_min', blank(raw?.min) ? null : Number(raw.min))
      writeIntake('customer_age_max', blank(raw?.max) ? null : Number(raw.max))
    }
    if (field.table === 'pair') {
      const skip = textOf(raw?.skip)
      const cities = textOf(intake.target_cities)
      const base = cities.replace(/\nAreas to skip:[\s\S]*$/, '')
      writeIntake('target_cities', skip ? `${base}${base ? '\n' : ''}Areas to skip: ${skip}` : base)
      putSheet(bags, { sheet: { n: 48 } }, textOf(raw?.grow) || null)
    }
    if (field.table === 'address') {
      const a = raw || {}
      writeGhl('business_address', textOf(a.street))
      writeGhl('business_city', textOf(a.city))
      writeGhl('business_state', textOf(a.state))
      writeGhl('business_postal_code', textOf(a.zip))
      writeGhl('business_country', textOf(a.country) || 'US')
    }
    if (field.table === 'rep') {
      const r = raw || {}
      writeGhl('authorized_rep_name', textOf(r.name))
      writeGhl('authorized_rep_title', textOf(r.title))
      writeGhl('authorized_rep_email', textOf(r.email))
      writeGhl('authorized_rep_phone', textOf(r.phone))
    }
    if (field.table === 'policies') {
      writeGhl('privacy_policy_url', raw?.make ? 'need one created' : textOf(raw?.privacy))
      writeGhl('terms_url', raw?.make ? 'need one created' : textOf(raw?.terms))
    }
    if (field.table === 'group') {
      for (const part of field.parts || []) putSheet(bags, { sheet: part.sheet }, textOf(raw?.[part.key]) || null)
    }
    if (field.table === 'contact') {
      let person = contactValue(raw, field)
      if (field.sameAs && raw?.same) person = contactValue(filled[field.sameAs], field)
      putSheet(bags, field, Object.keys(person).length ? person : null)
    }
    if (field.table === 'users' || field.table === 'alerts') {
      const lines = (Array.isArray(raw) ? raw : [])
        .filter((row) => textOf(row.name) || textOf(row.email) || textOf(row.phone))
        .map((row) => [row.name, row.email, row.phone, row.device].map((item) => textOf(item)).filter(Boolean).join(' · '))
      if (field.table === 'alerts') writeIntake('who_answers_leads', lines.map((line) => line.split(' · ')[0]).join(', '))
      putSheet(bags, field.sheet ? field : { sheet: { n: field.table === 'alerts' ? 16 : 153 } }, lines.join('\n') || null)
    }
    if (field.table === 'busy') {
      const busy = listText(raw?.busy)
      const slow = listText(raw?.slow)
      writeIntake('busy_season', [busy ? `Busy: ${busy.replaceAll('\n', ', ')}` : '', slow ? `Slow: ${slow.replaceAll('\n', ', ')}` : ''].filter(Boolean).join('\n'))
    }
    if (field.table === 'call') {
      extra.access_call_source = raw?.choice === 'booked' ? 'link' : raw?.choice === 'callback' ? 'callback' : ''
      extra.callback_note = textOf(raw?.note).slice(0, 500)
    }
    if (field.type === 'fee') {
      const fee = feeValue(raw)
      putSheet(bags, { sheet: { n: 54 } }, fee)
    }
  }

  if (textOf(filled.phone_for_ads)) ghl.main_phone = ghl.main_phone || textOf(filled.phone_for_ads)
  if (textOf(filled.contact_email)) ghl.support_email = ghl.support_email || textOf(filled.contact_email)

  const firstPlan = extra.memberships[0]
  const offered = filled.membership === 'active' || filled.membership === 'quiet'
  if (offered || filled.membership === 'no') {
    putSheet(bags, { sheet: { n: 58 } }, {
      membership_offered: offered,
      membership_name: firstPlan?.name || '',
      membership_price: firstPlan?.price || '',
      membership_includes: extra.memberships.length > 1 ? `${firstPlan?.includes || ''} (+${extra.memberships.length - 1} more)` : firstPlan?.includes || '',
    })
  }

  for (const [key, value] of Object.entries(bags)) {
    if (value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0) extra.prefills[key] = null
    else extra.prefills[key] = value === '' ? null : value
  }

  const nextLogo = filled.logo_later ? 'yes' : ''
  const prev = signupExtras(checkupBase)
  const cleaned = cleanCheckup(checkup)
  const merged = checkupBase && typeof checkupBase === 'object' && !Array.isArray(checkupBase) ? { ...checkupBase } : {}
  for (const key of SIGNUP_EXTRA_KEYS) delete merged[key]
  for (const key of CHECKUP_FORM_KEYS) delete merged[key]
  if (prev.callTime) merged.signup_call_time = prev.callTime
  if (prev.notes) merged.signup_notes = prev.notes
  if (nextLogo) merged.logo_later = nextLogo
  for (const key of Object.keys(cleaned)) merged[key] = cleaned[key]
  intake.checkup = merged
  intake._extra = extra
  return { intake, ghl }
}

function splitSkip(cities) {
  const raw = textOf(cities)
  const marker = '\nAreas to skip: '
  const at = raw.indexOf(marker)
  if (at === -1) return { cities: raw, skip: '' }
  return { cities: raw.slice(0, at), skip: raw.slice(at + marker.length) }
}

function splitBusy(value) {
  const busy = []
  const slow = []
  for (const line of textOf(value).split('\n')) {
    if (line.startsWith('Busy: ')) busy.push(...line.slice(6).split(',').map((item) => item.trim()).filter(Boolean))
    if (line.startsWith('Slow: ')) slow.push(...line.slice(6).split(',').map((item) => item.trim()).filter(Boolean))
  }
  return { busy, slow }
}

function splitLeadForm(value) {
  const lines = textOf(value).split('\n')
  const questions = []
  let disqualifiers = []
  for (const line of lines) {
    if (line.startsWith('Not a fit: ')) disqualifiers = line.slice(11).split(',').map((item) => item.trim()).filter(Boolean)
    else if (line.trim()) questions.push(...line.split('\n'))
  }
  return { questions: questions.flatMap((line) => line.split('\n')).filter(Boolean).join('\n') ? linesOf(lines.filter((line) => !line.startsWith('Not a fit:')).join('\n')) : [], disqualifiers }
}

export function mergeAnswers(base, intakeRow, ghlRow, extra = {}) {
  const out = { ...base }
  const checkup = intakeRow?.checkup && typeof intakeRow.checkup === 'object' ? intakeRow.checkup : {}
  const cleaned = cleanCheckup(checkup)
  for (const field of FORM_FIELDS) {
    if (field.table === 'checkup' && cleaned[field.key] !== undefined) out[field.key] = cleaned[field.key]
    if (field.table === 'intake' && field.key !== 'financing_answer') {
      const value = intakeRow?.[field.key]
      if (value !== null && value !== undefined && value !== '') {
        if (LIST_TYPES.has(field.type)) out[field.key] = linesOf(value)
        else out[field.key] = typeof value === 'number' ? String(value) : value
      }
    }
    if (field.table === 'ghl' && field.key !== 'ein') {
      const value = ghlRow?.[field.key]
      if (value !== null && value !== undefined && value !== '') out[field.key] = value
    }
  }
  if (textOf(intakeRow?.industry_trade).startsWith('Other:')) {
    out.industry_trade = 'Other'
    out.industry_other = textOf(intakeRow.industry_trade).slice(7).trim()
  }
  if (intakeRow?.financing_answer) out.financing_answer = intakeRow.financing_answer
  else if (intakeRow?.financing_available === true) out.financing_answer = 'yes'
  else if (intakeRow?.financing_available === false) out.financing_answer = 'no'
  const extras = signupExtras(checkup)
  out.logo_later = extras.logoLater
  if (intakeRow?.contact_email) out.contact_email = intakeRow.contact_email
  if (!textOf(out.business_name) && textOf(extra.client_name)) out.business_name = extra.client_name
  if (ghlRow?.ein_last4) out.ein_on_file = String(ghlRow.ein_last4)
  out.ein = ''
  const address = out.legal_address || { street: '', city: '', state: '', zip: '', country: 'US' }
  if (ghlRow?.business_address) address.street = ghlRow.business_address
  if (ghlRow?.business_city) address.city = ghlRow.business_city
  if (ghlRow?.business_state) address.state = ghlRow.business_state
  if (ghlRow?.business_postal_code) address.zip = ghlRow.business_postal_code
  if (ghlRow?.business_country) address.country = ghlRow.business_country
  out.legal_address = address
  out.authorized_rep = {
    name: ghlRow?.authorized_rep_name || out.authorized_rep?.name || '',
    title: ghlRow?.authorized_rep_title || '',
    email: ghlRow?.authorized_rep_email || '',
    phone: ghlRow?.authorized_rep_phone || '',
  }
  out.reviews = { stars: textOf(intakeRow?.reviews_star_rating), count: textOf(intakeRow?.reviews_count) }
  out.brand_colors = { primary: textOf(intakeRow?.brand_color_primary), secondary: textOf(intakeRow?.brand_color_secondary) }
  out.customer_ages = { min: intakeRow?.customer_age_min ?? '', max: intakeRow?.customer_age_max ?? '' }
  const skipped = splitSkip(intakeRow?.target_cities)
  if (intakeRow?.target_cities) out.target_cities = skipped.cities
  out.areas_skip_grow = { skip: skipped.skip, grow: '' }
  out.busy_season = splitBusy(intakeRow?.busy_season)
  const leads = splitLeadForm(intakeRow?.lead_form_questions)
  if (intakeRow?.lead_form_questions) out.lead_form_questions = leads.questions
  out.lead_disqualifiers = leads.disqualifiers
  out.policy_pages = {
    privacy: ghlRow?.privacy_policy_url === 'need one created' ? '' : textOf(ghlRow?.privacy_policy_url),
    terms: ghlRow?.terms_url === 'need one created' ? '' : textOf(ghlRow?.terms_url),
    make: ghlRow?.privacy_policy_url === 'need one created' || ghlRow?.terms_url === 'need one created',
  }
  const prefills = extra.prefills || {}
  for (const field of FORM_FIELDS) {
    if (field.table === 'hours') continue
    if (!field.sheet && field.table !== 'contact' && field.table !== 'users') continue
    const target = field.sheet
    if (!target) continue
    const bag = prefills[String(target.n)]
    if (bag === undefined) continue
    if (target.part && bag && typeof bag === 'object') out[field.key] = LIST_TYPES.has(field.type) ? linesOf(bag[target.part]) : bag[target.part] ?? out[field.key]
    else if (!target.part && (typeof bag === 'string' || typeof bag === 'boolean')) {
      if (field.key === 'offers_247') out.offers_247 = bag === true ? 'true' : bag === false ? 'false' : ''
      else if (field.key === 'is_service_area_business') out.is_service_area_business = bag === true ? 'true' : bag === false ? 'false' : ''
      else if (field.key === 'offers_ok') out.offers_ok = bag === 'none' ? 'none' : String(bag).startsWith('Do not') ? 'not_in_ads' : bag ? 'ok' : ''
      else if (LIST_TYPES.has(field.type)) out[field.key] = linesOf(bag)
      else out[field.key] = bag
    } else if (!target.part && bag && typeof bag === 'object' && field.table === 'contact') {
      out[field.key] = { name: bag.name || '', cell: bag.cell || '', email: bag.email || '', speed: bag.turnaround_hours === 8 ? 'Same day' : bag.turnaround_hours === 24 ? '24 hours' : bag.turnaround_hours === 48 ? '2 to 3 days' : '' }
    }
  }
  if (prefills['48'] && typeof prefills['48'] === 'string') out.areas_skip_grow = { ...out.areas_skip_grow, grow: prefills['48'] }
  if (prefills['54'] && typeof prefills['54'] === 'object') {
    const fee = prefills['54']
    out.service_fee = fee.service_call_fee === 'No fee' ? { kind: 'none', amount: '' } : { kind: fee.service_call_fee_waived ? 'waived' : 'fee', amount: fee.service_call_fee || '' }
  }
  const more = {}
  for (const n of [70, 71, 72]) {
    const part = { 70: 'min', 71: 'url', 72: 'disclaimer' }[n]
    if (typeof prefills[String(n)] === 'string') more[part] = prefills[String(n)]
  }
  if (Object.keys(more).length) out.financing_more = more
  if (extra.hours_grid && typeof extra.hours_grid === 'object') out.hours_grid = extra.hours_grid
  if (Array.isArray(extra.offers)) out.offers = extra.offers
  if (Array.isArray(extra.memberships)) out.membership_plans = extra.memberships
  if (extra.access_call_source === 'link') out.access_call = { choice: 'booked', note: '' }
  if (extra.access_call_source === 'callback') out.access_call = { choice: 'callback', note: extra.callback_note || '' }
  if (typeof prefills['153'] === 'string') {
    out.ghl_users = prefills['153'].split('\n').filter(Boolean).map((line) => {
      const [name, email, phone, device] = line.split(' · ')
      return { name: name || '', email: email || '', phone: phone || '', device: device || '' }
    })
  }
  if (typeof prefills['16'] === 'string') {
    out.lead_alerts = prefills['16'].split('\n').filter(Boolean).map((line) => {
      const [name, email, phone] = line.split(' · ')
      return { name: name || '', email: email || '', phone: phone || '' }
    })
  }
  return out
}

export function formHasSecret(answers) {
  return containsSecret(answers)
}

export function maskEin(value) {
  const last = einLast4(value)
  return last ? `•••-••-${last}` : ''
}

// 6, 8, 9 and 10 (who pays invoices and the three code contacts) left the form on 2026-12-14; the call sheet asks them.
/** Question numbers the form is allowed to prefill. Anything else is left alone. */
export const OWNED_PREFILL_NUMBERS = [5, 16, 23, 27, 35, 36, 42, 44, 46, 48, 50, 51, 52, 54, 55, 58, 59, 60, 68, 69, 70, 71, 72, 78, 85, 98, 100, 101, 104, 107, 108, 144, 153]
