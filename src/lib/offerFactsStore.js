// The browser's read of a client's offer answers, for the chat's brief and
// Make 3 ads: the call sheet and the specials table, beside the intake the
// caller already has, read through the same offer reader the ad copy and
// script writers use (supabase/functions/_shared/offerFacts.js).
import { supabase } from './supabaseClient'
import { today } from './dates'
import { OFFER_ROW_COLUMNS, OFFER_SHEET_COLUMNS, offerFacts, offerLines } from '../../supabase/functions/_shared/offerFacts.js'

/** [label, value] lines for the brief, or [] when nothing could be read. */
export async function fetchOfferLines(clientId, intake) {
  if (!clientId) return []
  const [sheet, offers] = await Promise.all([
    supabase.from('client_call_sheet').select(OFFER_SHEET_COLUMNS).eq('client_id', clientId).maybeSingle(),
    supabase.from('client_offers').select(OFFER_ROW_COLUMNS).eq('client_id', clientId),
  ])
  if (sheet.error && offers.error) return []
  return offerLines(offerFacts({ intake: intake || {}, sheet: sheet.data || {}, offers: offers.data || [], today: today() }))
}
