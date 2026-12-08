// Landing pages: the arithmetic, with no database in it, so
// scripts/check-landing-pages.mjs can pin it. The reads and writes live in
// landingPagesStore.js.

/** What a page is for. The order is the order they are listed in. */
export const PURPOSES = [
  { key: 'meta', label: 'Meta ads', tone: 'blue' },
  { key: 'google', label: 'Google Ads', tone: 'green' },
  { key: 'booking', label: 'Booking', tone: 'amber' },
  { key: 'site', label: 'Website', tone: 'slate' },
  { key: 'other', label: 'Other', tone: 'slate' },
]

export const purposeMeta = (key) => PURPOSES.find((p) => p.key === key) || PURPOSES[PURPOSES.length - 1]

/**
 * A pasted address as a real https URL, or '' when it is not one.
 * "workingclassgroup.com/dynamic-flow" is accepted; "dynamic flow" is not.
 * UTM tags and other query strings are kept as pasted.
 */
export function normalizeUrl(input) {
  const raw = String(input || '').trim()
  if (!raw || /\s/.test(raw)) return ''
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`
  try {
    const u = new URL(withScheme)
    if (!/^https?:$/.test(u.protocol)) return ''
    if (!u.hostname.includes('.')) return ''
    return u.toString()
  } catch {
    return ''
  }
}

/** The address without the scheme or a trailing slash, for a tight row. */
export function shortUrl(url) {
  return String(url || '')
    .replace(/^https?:\/\//i, '')
    .replace(/^www\./i, '')
    .replace(/\/$/, '')
}

const ACRONYMS = new Set(['hvac', 'ac', 'nc', 'ny', 'tx', 'fl', 'ga', 'sc', 'va', 'llc', 'inc', 'usa', 'lsa', 'seo', 'ppc', 'faq', 'iaq', 'uv'])

/** "https://x.com/dynamic-flow" becomes "Dynamic Flow"; a bare domain becomes the domain. */
export function labelFromUrl(url) {
  const clean = normalizeUrl(url)
  if (!clean) return ''
  const u = new URL(clean)
  const last = u.pathname.split('/').filter(Boolean).pop() || ''
  if (!last) return u.hostname.replace(/^www\./i, '')
  return decodeURIComponent(last)
    .replace(/\.(html?|php|aspx?)$/i, '')
    .split(/[-_+\s]+/)
    .filter(Boolean)
    .map((w) => (ACRONYMS.has(w.toLowerCase()) ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1)))
    .join(' ')
}

/** A guess at the purpose from the address, for the picker's default. */
export function guessPurpose(url) {
  const s = String(url || '').toLowerCase()
  if (/\b(book|booking|schedule|scheduling|appointment|avoca|calendly)\b/.test(s)) return 'booking'
  if (/utm_source=(facebook|fb|meta|instagram|ig)\b|fbclid=/.test(s)) return 'meta'
  if (/utm_source=google\b|gclid=|utm_medium=cpc/.test(s)) return 'google'
  return ''
}

/** Listed by purpose (Meta, Google, booking, site, other), then oldest first. */
export function sortPages(pages = []) {
  const rank = Object.fromEntries(PURPOSES.map((p, i) => [p.key, i]))
  return [...pages].sort((a, b) => {
    const d = (rank[a.purpose] ?? 99) - (rank[b.purpose] ?? 99)
    return d !== 0 ? d : String(a.created_at || '').localeCompare(String(b.created_at || ''))
  })
}

/** What a page is called on screen: its label, or a label made from the address. */
export const pageTitle = (p) => p?.label?.trim() || labelFromUrl(p?.url) || shortUrl(p?.url)

/** One copyable message with every page, ready for Slack or a client text. */
export function pagesText(clientName, pages = []) {
  const rows = sortPages(pages)
  if (!rows.length) return `${clientName}: no landing pages saved yet.`
  const lines = [`${clientName} landing pages`]
  for (const p of rows) {
    const what = purposeMeta(p.purpose).label
    lines.push(`- ${pageTitle(p)} (${what}): ${p.url}${p.notes ? `  ${p.notes}` : ''}`)
  }
  return lines.join('\n')
}

/** The block the client chat's brief gets, or '' when there are no pages. */
export function landingPagesBlock(pages = []) {
  const rows = sortPages(pages)
  if (!rows.length) return ''
  return ['=== LANDING PAGES (where the ads send people) ===', ...rows.map((p) => `${purposeMeta(p.purpose).label}: ${p.url}${p.label ? ` (${p.label})` : ''}${p.notes ? `. ${p.notes}` : ''}`)].join('\n')
}

/**
 * The address a Meta ad should send people to when the objective needs a
 * link (Leads (website), Traffic): the saved Meta ads page first, then the
 * website page, then anything but a booking page. '' when the objective
 * takes an instant form instead, or nothing is saved: the website default
 * stands then.
 */
export function defaultMetaLink(pages = [], { needsLink = false } = {}) {
  if (!needsLink) return ''
  return pagesForMetaLink(pages)[0]?.url || ''
}

/** The pages worth offering as a Meta ad's link: Meta first, then website, then the rest except booking. */
export function pagesForMetaLink(pages = []) {
  const order = { meta: 0, site: 1, other: 2, google: 3 }
  return sortPages(pages)
    .filter((p) => p.purpose !== 'booking')
    .sort((a, b) => (order[a.purpose] ?? 9) - (order[b.purpose] ?? 9))
}

/** Said when a publish has no saved page and nobody passed a link. The main website is not a stand-in. */
export const NO_LANDING_PAGE = 'This client has no landing page yet. Add one under Content > Landing pages, or pass a link.'

const PRIMARY_KEYS = ['is_primary', 'primary', 'is_default']

/** A row marked primary. is_primary is the column (supabase/bot-edit-landing-pages.sql). A row without the flag is not marked. */
export const isPrimaryPage = (page) => PRIMARY_KEYS.some((key) => page?.[key] === true)

const byNewest = (rows) =>
  [...rows].sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')) || String(b.id || '').localeCompare(String(a.id || '')))

/**
 * The landing page a Meta ad uses when nobody passed a link.
 * A page marked primary (or default) wins. Otherwise the newest Meta ads
 * page, then website, then other, then Google, then booking. Every saved
 * page counts: there is no active flag. null when the client has none.
 */
export function pickPublishPage(pages = []) {
  const rows = (Array.isArray(pages) ? pages : []).filter((p) => String(p?.url || '').trim())
  if (!rows.length) return null
  const marked = rows.filter(isPrimaryPage)
  if (marked.length) return byNewest(marked)[0]
  for (const purpose of ['meta', 'site', 'other', 'google', 'booking']) {
    const group = rows.filter((p) => (p.purpose || 'other') === purpose)
    if (group.length) return byNewest(group)[0]
  }
  return byNewest(rows)[0]
}

/** A page the way a Bot and a publish result name it. */
export function landingPageInfo(page) {
  if (!page || !String(page.url || '').trim()) return null
  return { name: pageTitle(page), url: String(page.url).trim(), purpose: page.purpose || 'other' }
}

/** Every page for one client, newest first. primary marks the one publish uses. */
export function landingPagesForBot(pages = []) {
  const picked = pickPublishPage(pages)
  return byNewest((Array.isArray(pages) ? pages : []).filter((p) => String(p?.url || '').trim())).map((p) => {
    const info = landingPageInfo(p)
    const row = { id: p.id, ...info }
    return p === picked ? { ...row, primary: true } : row
  })
}

/**
 * An override link. https only. A bare host is taken as https. http is refused.
 * Empty in, empty url out and no error.
 */
export function checkPublishLink(raw) {
  const text = String(raw ?? '').trim()
  if (!text) return { url: '', error: '' }
  if (/^http:\/\//i.test(text)) return { url: '', error: 'link has to be an https address, like https://example.com/your-page.' }
  const url = normalizeUrl(text)
  if (!url || !/^https:\/\//i.test(url)) return { url: '', error: 'link has to be an https address, like https://example.com/your-page.' }
  return { url, error: '' }
}

const sameAddress = (a, b) => String(a || '').trim().replace(/\/$/, '') === String(b || '').trim().replace(/\/$/, '')

/**
 * The link one ad will use. `explicit` is a link the caller passed (empty
 * when they did not). `pages` are that client's landing pages, read at
 * this moment. A saved page is used as stored. Anything else has to be https.
 * Nothing here reads the client's main website.
 */
export function resolveAdLink(explicit, pages = []) {
  const rows = Array.isArray(pages) ? pages : []
  const text = String(explicit ?? '').trim()
  if (text) {
    const saved = rows.find((p) => sameAddress(p?.url, text))
    if (saved) return { link: String(saved.url).trim(), landing_page: landingPageInfo(saved), source: 'landing_page' }
    const checked = checkPublishLink(text)
    if (!checked.url) return { error: checked.error }
    return { link: checked.url, landing_page: null, source: 'link' }
  }
  const info = landingPageInfo(pickPublishPage(rows))
  if (!info) return { error: NO_LANDING_PAGE }
  return { link: info.url, landing_page: info, source: 'landing_page' }
}
