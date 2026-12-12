// How many call taps, and how many call-ad calls, are in one Meta `actions`
// array. One number each. The types overlap, so they are never added together.
//
// Meta's Ads Action Stats reference (Graph API v27, read 2026-12-11) names
// the action_type values below. This sync calls Graph v21.0, which still
// returns the older pixel names alongside the newer ones. The same event
// arrives under more than one name. Summing those names counts it twice.
//
// Call taps (a landing page fires the pixel event Contact when someone taps
// a tel: button). Stored on ad_daily.contacts. Not a lead.
//
//   1. offsite_conversion.fb_pixel_contact
//      The pixel standard event Contact. Prefer this whenever it is present,
//      even if the other names are on the same row.
//   2. contact_website
//      The current documented name for Website Contacts. Same website Contact
//      events, used only when the pixel name is absent.
//   3. contact, or onsite_web_contact, when exactly one of those two is present.
//      contact is the wider total. onsite_web_contact is the on-site web
//      slice of it. If both are present and the pixel name is not, the count
//      is the larger of the two, never the sum.
//
// contact_total is the rollup (website + app + offline). It is ignored. Adding
// it would count app and offline contacts, and would count website contacts
// again.
//
// Call ads. Stored on ad_daily.call_ad_calls. Not a call tap. The dashboard
// and the brief count this number as a lead. This function only counts it.
//
//   click_to_call_native_call_placed   Calls placed. Used when Meta reports it.
//   click_to_call_call_confirm         Estimated call confirmation clicks.
//                                      Used only when no placed-call count
//                                      is on the row.
//
// A placed call is the same tap the estimate also counts, so the two are not
// added. click_to_call_native_20s_call_connect and
// click_to_call_native_60s_call_connect are longer calls inside "calls
// placed", so they are not added either.
//
// Several rows of the one chosen type are added (Meta sometimes repeats a
// type). A missing type is not zero: zero is a type that is present and
// empty. Meta omits a type that did not happen.

function valuesOf(actions, type) {
  let found = false
  let sum = 0
  for (const a of actions || []) {
    if (!a || a.action_type !== type) continue
    found = true
    sum += Number(a.value) || 0
  }
  return found ? sum : null
}

const roundCount = (n) => Math.round(n)

/** Pixel Contact events on this insight. One count, no double counting. */
export function contactsFrom(actions) {
  const pixel = valuesOf(actions, 'offsite_conversion.fb_pixel_contact')
  if (pixel != null) return roundCount(pixel)
  const website = valuesOf(actions, 'contact_website')
  if (website != null) return roundCount(website)
  const contact = valuesOf(actions, 'contact')
  const onsite = valuesOf(actions, 'onsite_web_contact')
  if (contact != null && onsite == null) return roundCount(contact)
  if (onsite != null && contact == null) return roundCount(onsite)
  if (contact != null && onsite != null) return roundCount(Math.max(contact, onsite))
  return 0
}

/** Meta call-ad calls on this insight. One count, no double counting. */
export function callAdCallsFrom(actions) {
  const placed = valuesOf(actions, 'click_to_call_native_call_placed')
  if (placed != null) return roundCount(placed)
  const confirm = valuesOf(actions, 'click_to_call_call_confirm')
  if (confirm != null) return roundCount(confirm)
  return 0
}
