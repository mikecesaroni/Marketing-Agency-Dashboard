import { supabase } from './supabaseClient'
import { hasInternalColumn } from './queries'
import { fetchStatusRows, statusFromRows } from './statusRows'

/**
 * Everything the Client status board shows, for every active client. The
 * queries and the pure composition are in statusRows.js, shared with the
 * team-digest Edge Function; this is the browser's call to them.
 */
export async function fetchClientStatus() {
  const raw = await fetchStatusRows(supabase, { internalColumn: await hasInternalColumn() })
  return statusFromRows(raw)
}

/**
 * Sets a client's package. null clears it (back to the guess from the fee).
 * 'foundation' puts them on The Foundation, the plan with no ads, which is
 * a column of its own (clientTiers.js): a client is on a tier or on The
 * Foundation, never both, so each write clears the other.
 */
export async function setClientTier(clientId, tier) {
  const change = tier === 'foundation' ? { tier: null, foundation: true } : { tier: tier || null, foundation: false }
  const { error } = await supabase.from('clients').update(change).eq('id', clientId)
  if (error) throw error
}
