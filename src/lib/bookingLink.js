// The access-call booking link, one per agency.
//
// Typed on the Clients page next to the Slack invite and stored in
// app_settings. The public form only receives it through the token load,
// and only when it is an https address. A GoHighLevel calendar link is the
// usual value. Anything else is treated as unset.

export const BOOKING_LINK_KEY = 'access_call_booking_url'

export function bookingLink(value) {
  const raw = String(value || '').trim()
  if (!raw) return ''
  try {
    const url = new URL(raw)
    if (url.protocol !== 'https:') return ''
    return url.href
  } catch {
    return ''
  }
}
