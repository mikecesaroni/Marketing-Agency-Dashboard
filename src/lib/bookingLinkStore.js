import { supabase } from './supabaseClient'
import { BOOKING_LINK_KEY, bookingLink } from './bookingLink.js'

export async function loadBookingLink() {
  const { data, error } = await supabase.from('app_settings').select('value').eq('key', BOOKING_LINK_KEY).maybeSingle()
  if (error) throw error
  return bookingLink(data?.value)
}

export async function saveBookingLink(value) {
  const clean = bookingLink(value)
  if (String(value || '').trim() && !clean) throw new Error('That booking link has to start with https://')
  const { error } = await supabase.from('app_settings').upsert({ key: BOOKING_LINK_KEY, value: clean, updated_at: new Date().toISOString() }, { onConflict: 'key' })
  if (error) throw error
  return clean
}
