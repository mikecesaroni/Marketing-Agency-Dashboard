// The reads behind the client's tabs, by name, for the cache in
// portalCache.js: what each one is called, how it is fetched, and which of
// them are read ahead of time. See docs/client-portal-cache.md.
//
// Every read is token-gated on the server (the token in the link is the
// credential), read-only, and returns one client's data or null.

import { loadClientBilling } from './clientBillingStore'
import { loadClientVideos, metaVideoLinks } from './clientVideoStore'
import { prefetch } from './portalCache'
import { prefetchStudio } from './scriptStudioStore'
import { supabase } from './supabaseClient'

const rpc = async (name, token) => {
  const { data, error } = await supabase.rpc(name, { p_token: token })
  if (error) throw error
  return data || null
}

const READS = {
  // The numbers: days, ads, months. Live KPIs and Revenue Tracking both open on it.
  dashboard: (token) => rpc('client_dashboard_load', token),
  // Whole-business revenue and the starting figure. Revenue Tracking.
  business: (token) => rpc('client_business_revenue_load', token),
  // Whether the client is on The Foundation, and their monthly scorecard
  // when they are. Live KPIs waits for it before it draws.
  scorecard: (token) => rpc('client_scorecard_load', token),
  // Published videos and images. Content, and the download links on Live KPIs.
  videos: (token) => loadClientVideos(token),
  // The plan, the payments, the Stripe links. Billing.
  billing: (token) => loadClientBilling(token),
  // The 90-day roadmap, the same inputs the PDF is drawn from. Roadmap.
  roadmap: (token) => rpc('client_roadmap_load', token),
  // What the ads look like: Meta's pictures, asked from Meta each time.
  creatives: async (token) => {
    const { data, error } = await supabase.functions.invoke('client-dashboard', { body: { token } })
    if (error) throw error
    return (data && data.creatives) || []
  },
}

/** Meta signs its picture and video links and they expire, so they are kept ten minutes and then asked for again. */
export const SIGNED_LINK_AGE = 10 * 60 * 1000

/** { key, loader } for a named read of this client's link. */
export function portalRead(name, token) {
  return { key: `${name}:${token}`, loader: () => READS[name](token) }
}

/** Meta's own copy of the clips we do not hold, for the Content tab. Keyed by the link, loaded for the ads asked about. */
export function metaLinksRead(token, adIds) {
  return { key: `metalinks:${token}`, loader: () => metaVideoLinks(token, adIds) }
}

// Read ahead from any tab so the others open at once. Not the pictures:
// those call Meta, and are only worth asking for when the page that shows
// them is opened.
export const READ_AHEAD = ['dashboard', 'scorecard', 'business', 'videos', 'billing', 'roadmap']

/**
 * Called by the tab bar a moment after a tab has drawn itself: reads what
 * the other tabs open on. A read already kept or already out is skipped,
 * so this costs nothing on the second tab.
 */
export function prefetchPortal(token, active) {
  if (!token) return
  for (const name of READ_AHEAD) {
    const { key, loader } = portalRead(name, token)
    prefetch(key, loader)
  }
  if (active !== 'scripts') prefetchStudio(token)
}
