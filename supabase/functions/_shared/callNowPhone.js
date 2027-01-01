// Phone numbers for a CALL_NOW button.
//
// Meta rejects CALL_NOW when call_to_action.value.link is an https page
// ("Invalid Phone Number"). The button wants tel:+E164. The website link
// stays on the creative (object_story_spec link_data.link). This file only
// normalises the number and puts the tel: link on the button.

const textOf = (value) => String(value ?? '').trim()

export const CALL_NOW_PHONE_NEEDED =
  'CALL_NOW needs a phone number. Pass phone on the ad, like +15555550123 or (555) 555-0123. If none is passed, the CRM uses the phone for ads on the intake form, then the contact phone, then the main phone on the GoHighLevel setup form.'

export const CALL_NOW_PHONE_INVALID =
  'phone is not a valid number. Use 10 digits, like 555-555-0123 or (555) 555-0123, or E.164 like +15555550123.'

/** Digits only, with a leading + kept as the country-code mark. */
function digitsOf(raw) {
  return textOf(raw).replace(/^tel:/i, '').replace(/\D/g, '')
}

/**
 * A US/Canada number as E.164. 10 digits get +1. 11 digits starting with 1
 * become +1…. A leading + is kept when the rest is 10 to 15 digits.
 * { e164, tel } or { error }.
 */
export function normalizeCallPhone(raw) {
  const text = textOf(raw).replace(/^tel:/i, '').trim()
  if (!text) return { error: CALL_NOW_PHONE_NEEDED }
  const digits = digitsOf(text)
  if (!digits) return { error: CALL_NOW_PHONE_INVALID }
  let e164 = ''
  if (digits.length === 10) e164 = `+1${digits}`
  else if (digits.length === 11 && digits.startsWith('1')) e164 = `+${digits}`
  else if (text.startsWith('+') && digits.length >= 10 && digits.length <= 15) e164 = `+${digits}`
  else return { error: CALL_NOW_PHONE_INVALID }
  // NANP: area code and exchange cannot start with 0 or 1.
  if (e164.startsWith('+1') && e164.length === 12) {
    const area = e164[2]
    const exchange = e164[5]
    if (area === '0' || area === '1' || exchange === '0' || exchange === '1') {
      return { error: CALL_NOW_PHONE_INVALID }
    }
  }
  return { e164, tel: `tel:${e164}` }
}

/** Last four digits kept, the rest starred. Fine to show on a dry run. */
export function maskCallPhone(e164) {
  const digits = digitsOf(e164)
  if (digits.length < 4) return '****'
  return `${textOf(e164).startsWith('+') ? '+' : ''}${'*'.repeat(Math.max(0, digits.length - 4))}${digits.slice(-4)}`
}

/**
 * The client's stored phone, in order: intake phone_for_ads (the number
 * customers call, shown on ads), intake contact_phone, ghl_setup main_phone.
 * Invalid stored values are skipped. '' when none is usable.
 */
export function storedClientPhone(intake, ghl) {
  const candidates = [intake?.phone_for_ads, intake?.contact_phone, ghl?.main_phone]
  for (const raw of candidates) {
    if (!textOf(raw)) continue
    const got = normalizeCallPhone(raw)
    if (got.e164) return got.e164
  }
  return ''
}

/**
 * Resolve the phone a CALL_NOW ad will dial. asked wins when it is present.
 * Otherwise the stored client phone. { e164, tel, masked, source } or { error }.
 */
export function resolveCallPhone(asked, stored) {
  const askedText = textOf(asked)
  if (askedText) {
    const got = normalizeCallPhone(askedText)
    if (got.error) return { error: got.error }
    return { e164: got.e164, tel: got.tel, masked: maskCallPhone(got.e164), source: 'asked' }
  }
  const storedText = textOf(stored)
  if (storedText) {
    const got = normalizeCallPhone(storedText)
    if (got.e164) return { e164: got.e164, tel: got.tel, masked: maskCallPhone(got.e164), source: 'stored' }
  }
  return { error: CALL_NOW_PHONE_NEEDED }
}

export function callNowCta(tel) {
  return { type: 'CALL_NOW', value: { link: tel } }
}

function eachCta(payload, visit) {
  const story = payload?.object_story_spec
  if (story?.link_data) story.link_data.call_to_action = visit(story.link_data.call_to_action)
  if (story?.video_data) story.video_data.call_to_action = visit(story.video_data.call_to_action)
  if (story?.template_data) story.template_data.call_to_action = visit(story.template_data.call_to_action)
  for (const child of story?.link_data?.child_attachments || []) {
    child.call_to_action = visit(child.call_to_action)
  }
  for (const child of story?.template_data?.child_attachments || []) {
    child.call_to_action = visit(child.call_to_action)
  }
  const feed = payload?.asset_feed_spec
  if (feed && typeof feed === 'object') {
    const rows = Array.isArray(feed.call_to_actions) ? feed.call_to_actions : []
    if (rows.length) feed.call_to_actions = rows.map((row) => visit(row))
    else feed.call_to_actions = [visit(null)]
  }
  if (payload?.call_to_action) payload.call_to_action = visit(payload.call_to_action)
}

/**
 * Put tel:+E164 on every CALL_NOW button. The https website link on
 * link_data.link and asset_feed_spec.link_urls stays as it is.
 */
export function applyCallNowPhone(payload, tel) {
  if (!payload || typeof payload !== 'object' || !tel) return payload
  eachCta(payload, (cta) => {
    const next = cta && typeof cta === 'object' ? cta : {}
    next.type = 'CALL_NOW'
    const value = next.value && typeof next.value === 'object' ? { ...next.value } : {}
    value.link = tel
    delete value.lead_gen_form_id
    next.value = value
    return next
  })
  if (payload.asset_feed_spec && typeof payload.asset_feed_spec === 'object') {
    payload.asset_feed_spec.call_to_action_types = ['CALL_NOW']
    payload.asset_feed_spec.call_to_actions = [callNowCta(tel)]
  }
  return payload
}

/** The CALL_NOW button a dry run would send, or null. */
export function callNowFromCreative(creative) {
  const story = creative?.object_story_spec || {}
  const feed = creative?.asset_feed_spec || {}
  const found = [
    story.link_data?.call_to_action,
    story.video_data?.call_to_action,
    ...(Array.isArray(feed.call_to_actions) ? feed.call_to_actions : []),
    creative?.call_to_action,
  ].find((cta) => textOf(cta?.type).toUpperCase() === 'CALL_NOW')
  if (!found) return null
  return { type: 'CALL_NOW', value: { link: textOf(found.value?.link) } }
}
