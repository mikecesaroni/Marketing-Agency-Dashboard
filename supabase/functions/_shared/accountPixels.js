// Pixels available to a client's ad account.
//
// meta_ad_account lists them with GET act_<id>/adspixels. That edge includes
// pixels the account owns and pixels a Business shared onto it. A pixel's
// own account_id is the owner, which is a different account when the pixel
// is shared, and a GET of the pixel node can fail even when the pixel is
// on the list. create_ad_set and duplicate_ad accept exactly the ids that
// list reports. Ids are compared as strings.

const PIXEL_ID = /^\d{5,30}$/

/** Digits of a pixel id, or '' when the value is not an id. */
export function pixelIdOf(raw) {
  const id = String(raw ?? '').trim()
  return PIXEL_ID.test(id) ? id : ''
}

/** True when pixels, as ad_pixels / meta_ad_account returns them, includes pixelId. */
export function pixelOnList(pixels, pixelId) {
  const id = pixelIdOf(pixelId)
  if (!id) return false
  return (Array.isArray(pixels) ? pixels : []).some((row) => String(row?.id ?? '').trim() === id)
}
