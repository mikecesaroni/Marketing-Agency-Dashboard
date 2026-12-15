import { useEffect } from 'react'
import { Link } from 'react-router-dom'
import { PORTAL_TABS, portalPath } from '../lib/clientPortal'
import { prefetchPortal } from '../lib/portalData'

/**
 * The tab bar on every client page, on a phone or a tablet: the same
 * private link, the client's numbers, their video scripts and their
 * videos (and whatever comes next) as tabs. Big, full width and stuck to
 * the top of the screen, so the way across is always in view: one tap, no
 * hunting. Each tab is a real link to its own address. The icon sits over
 * the label at every width the bar shows, one column a tab, so the tabs
 * fit a 360px phone: there the label is the tab's short name ("KPIs",
 * "Scripts"), and from sm up its full one. The one-line hints are on the
 * sidebar, where there is room for them. `dark` matches the dashboard's
 * surface; the default matches the light pages. The current tab is orange
 * on both.
 *
 * On a computer (lg and up) this bar hides and PortalSidebar takes over,
 * the way the CRM has its pages down the left.
 */

export const PORTAL_ICONS = {
  numbers: (
    <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />
    </svg>
  ),
  scripts: (
    <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="6" width="13" height="12" rx="2" />
      <path d="M16 10l5-3v10l-5-3M7 10h5M7 14h3" />
    </svg>
  ),
  videos: (
    <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="4" width="18" height="13" rx="2" />
      <path d="M10 8l5 2.5-5 2.5zM8 21h8" />
    </svg>
  ),
  revenue: (
    <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 6.5v11M15 9.2c-.5-.9-1.6-1.4-3-1.4-1.8 0-3 .9-3 2.1 0 3 6 1.3 6 4.3 0 1.2-1.3 2.1-3 2.1-1.5 0-2.7-.6-3.2-1.6" />
    </svg>
  ),
  billing: (
    <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="2.5" y="5" width="19" height="14" rx="2.5" />
      <path d="M2.5 10h19M6.5 15h4" />
    </svg>
  ),
  roadmap: (
    <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 21V4" />
      <path d="M5 5h12l-2.5 3.5L17 12H5" />
    </svg>
  ),
}

export default function PortalTabs({ token, active, dark = false }) {
  // A moment after a tab has drawn itself it reads what the other tabs open
  // on (src/lib/portalData.js), so by the time one is tapped it is there:
  // no "Loading" line between tabs. Video scripts was the slow one, a
  // couple of seconds each time.
  useEffect(() => {
    if (!token) return undefined
    const id = setTimeout(() => prefetchPortal(token, active), 300)
    return () => clearTimeout(id)
  }, [token, active])

  const bar = dark ? 'bg-[#070b14]/90 supports-[backdrop-filter]:bg-[#070b14]/75' : 'bg-[#FBFBF8]/95 supports-[backdrop-filter]:bg-[#FBFBF8]/80'
  const shell = dark ? 'border-white/15 bg-white/[0.06]' : 'border-slate-200 bg-white shadow-sm'
  const on = 'bg-orange-500 text-white shadow-lg shadow-orange-900/30'
  const off = dark ? 'text-slate-200 hover:bg-white/10 hover:text-white' : 'text-slate-800 hover:bg-slate-100'
  const cols = { 1: 'grid-cols-1', 2: 'grid-cols-2', 3: 'grid-cols-3', 4: 'grid-cols-4', 5: 'grid-cols-5', 6: 'grid-cols-6' }[PORTAL_TABS.length] || 'grid-cols-3'
  return (
    <nav aria-label="Your pages" className={`sticky top-0 z-30 -mx-4 px-4 py-2 backdrop-blur md:-mx-8 md:px-8 lg:hidden ${bar}`} data-portal-tabs>
      <div className={`grid ${cols} gap-1 rounded-2xl border p-1.5 sm:gap-1.5 ${shell}`}>
        {PORTAL_TABS.map((t) => {
          const current = t.key === active
          return (
            <Link
              key={t.key}
              to={portalPath(t.key, token)}
              aria-current={current ? 'page' : undefined}
              aria-label={t.label}
              className={`flex min-h-[56px] flex-col items-center justify-center gap-0.5 rounded-xl px-0.5 py-1.5 transition sm:gap-1 sm:px-2 sm:py-2.5 ${current ? on : off}`}
              data-portal-tab={t.key}
            >
              <span className="flex-shrink-0">{PORTAL_ICONS[t.key] || null}</span>
              {/* Two words stack ("Revenue Tracking"), so every label gets a
                  two-line box and the icons stay level across the bar. */}
              <span className="flex h-[26px] max-w-full items-center text-center text-[11px] font-bold leading-[1.15] min-[360px]:h-[28px] min-[360px]:text-[12px] min-[400px]:h-[30px] min-[400px]:text-[13px] sm:hidden">{t.short || t.label}</span>
              <span className="hidden h-[36px] max-w-full items-center text-center text-[15px] font-bold leading-[1.15] sm:flex md:h-[40px] md:text-[17px]">{t.label}</span>
            </Link>
          )
        })}
      </div>
    </nav>
  )
}
