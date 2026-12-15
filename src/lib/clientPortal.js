// The client portal: one private link, several tabs.
//
// A client gets one link (their dashboard token). The pages behind it are
// tabs of the same place: their numbers (/dashboard/<token>), their video
// scripts (/scripts/<token>), their content (/videos/<token>), the revenue
// their leads brought in (/revenue/<token>) and their billing
// (/pay/<token>), with room for more. Each tab keeps its own address, so a deep link, a link preview
// and the browser's back button all keep working; the tab bar just moves
// between them.
//
// Plain JavaScript with no imports, so scripts/check-client-portal.mjs
// can load it in Node. To add a tab: one entry here, an icon in
// PortalTabs.jsx, a route in App.jsx (both lists), its prefix in
// publicSite.js and HelpChat.jsx, a link preview in netlify/lib/preview.js
// and client-preview.ts, the kind in client_link_name, and a page that
// renders <PortalTabs> in its header.

// `short` is the label on a phone, where the tabs share the width of the
// screen and "Video scripts" does not fit a slice of it.
export const PORTAL_TABS = [
  { key: 'numbers', label: 'Live KPIs', short: 'KPIs', prefix: '/dashboard/', hint: 'Leads, spend and what they mean' },
  { key: 'scripts', label: 'Video scripts', short: 'Scripts', prefix: '/scripts/', hint: 'What to film this week' },
  // The Content tab: their videos and their images. It was "Your videos"
  // until 2026-11-30; the key and the address stay so sent links still work.
  { key: 'videos', label: 'Content', short: 'Content', prefix: '/videos/', hint: 'Videos and images to post' },
  // The revenue tracker, a tab of its own since 2026-11-30 ("make revenue
  // tracker its own tab on client facing CRM"); it was a section at the
  // foot of the numbers.
  { key: 'revenue', label: 'Revenue Tracking', short: 'Revenue Tracking', prefix: '/revenue/', hint: 'Your growth, month by month' },
  { key: 'billing', label: 'Billing', short: 'Billing', prefix: '/pay/', hint: 'Your plan and payments' },
  // The 90-day roadmap, the same plan as the PDF. Last, so the tabs already
  // on a client's phone stay in the order they were.
  { key: 'roadmap', label: 'Roadmap', short: 'Roadmap', prefix: '/roadmap/', hint: 'Your next 90 days' },
]

/** The address of one tab for a token. */
export function portalPath(key, token) {
  const tab = PORTAL_TABS.find((t) => t.key === key) || PORTAL_TABS[0]
  return `${tab.prefix}${token}`
}

/** Which tab an address is on, or '' for none of them. */
export function portalTabFor(pathname) {
  const p = String(pathname || '')
  return PORTAL_TABS.find((t) => p.startsWith(t.prefix) && p.length > t.prefix.length)?.key || ''
}

/** The one link to send a client: the portal opens on their numbers. */
export function portalLinkPath(token) {
  return portalPath('numbers', token)
}
