// Where a link a client will open has to point, and when staff should leave
// the old Netlify host.
//
// The CRM moved to https://crm.workingclassgroup.com. The same site still
// answers on marketing-agency-dashboard.netlify.app, so a link built from
// the address bar went out as the old address. Client links use the
// address saved in app_settings.public_app_url (held by publicSite.js and
// passed in here). Until that read finishes, and when nothing is saved,
// they use the CRM domain. They never use the tab's own origin or a
// build-time URL.
//
// Staff who open the old host are sent to the same path on the CRM domain
// before the app renders. A client page stays put, so a link already sent
// keeps working, and an auth callback stays put, so a recovery, magic link
// or invite is not stripped of its token. Localhost, deploy previews and
// branch deploys are a different host and are left alone.

/** The address client links use when app_settings.public_app_url is empty. */
export const CANONICAL_APP_URL = 'https://crm.workingclassgroup.com'

/** The paths a client may open. Everything else is the CRM. Kept here so the redirect and the link helper share one list; publicSite.js re-exports it. */
export const PUBLIC_PREFIXES = ['/dashboard/', '/report/', '/approve/', '/onboarding/', '/scripts/', '/videos/', '/pay/', '/join/', '/revenue/', '/roadmap/']

/** True for a client token route such as /join/<token>. /dashboard with no token is the CRM home. */
export function isPublicPath(pathname) {
  const p = String(pathname || '')
  return PUBLIC_PREFIXES.some((prefix) => p.startsWith(prefix) && p.length > prefix.length)
}

/** The old production host. Deploy previews and branch deploys are not this. */
export const LEGACY_STAFF_HOST = 'marketing-agency-dashboard.netlify.app'

/**
 * A saved public address as a base for links: scheme, host, no path, no
 * trailing slash. Anything that is not a web address becomes the CRM domain,
 * so a blank cache (the setting has not loaded yet) cannot fall through to
 * the tab the staff member has open.
 */
export function publicAppBase(saved = '') {
  const raw = String(saved || '').trim()
  if (!raw) return CANONICAL_APP_URL
  const withScheme = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`
  try {
    const u = new URL(withScheme)
    if (!/^https?:$/.test(u.protocol) || u.username || u.password) return CANONICAL_APP_URL
    if (!u.hostname.includes('.') && u.hostname !== 'localhost') return CANONICAL_APP_URL
    return `${u.protocol}//${u.hostname.toLowerCase()}${u.port ? `:${u.port}` : ''}`
  } catch {
    return CANONICAL_APP_URL
  }
}

/** A full client link. `path` is `/join/<token>` and the like. `saved` is the cached public address, or ''. */
export function publicUrl(path = '', saved = '') {
  const base = publicAppBase(saved)
  const suffix = String(path || '')
  if (!suffix) return base
  return `${base}${suffix.startsWith('/') ? suffix : `/${suffix}`}`
}

const TOKEN_PARAMS = ['access_token', 'refresh_token', 'provider_token', 'token_hash', 'code']
const AUTH_TYPES = new Set(['recovery', 'magiclink', 'invite', 'signup', 'email', 'email_change', 'reauthentication'])

function paramsOf(part) {
  const raw = String(part || '').replace(/^[?#]/, '')
  if (!raw) return null
  return new URLSearchParams(raw)
}

/**
 * True when this address is a Supabase auth callback (password recovery,
 * magic link, invite, or the error those flows return). The token lives in
 * the hash or the query, and a redirect would drop the person off the flow.
 */
export function isAuthCallback({ search = '', hash = '' } = {}) {
  for (const part of [search, hash]) {
    const params = paramsOf(part)
    if (!params) continue
    for (const key of TOKEN_PARAMS) {
      if (params.get(key)) return true
    }
    if (AUTH_TYPES.has(String(params.get('type') || '').toLowerCase())) return true
    if (params.get('error_code') || params.get('error_description')) return true
  }
  return false
}

/**
 * Where to send this tab, or '' to stay. Only the exact old production host
 * moves, and only off a staff page. Client token routes and auth callbacks
 * stay. `loc` is window.location or a stand-in with hostname, pathname,
 * search and hash.
 */
export function staffRedirectTarget(loc) {
  const hostname = String(loc?.hostname || '').toLowerCase()
  if (hostname !== LEGACY_STAFF_HOST) return ''
  const pathname = String(loc?.pathname || '/')
  const path = pathname.startsWith('/') ? pathname : `/${pathname}`
  const search = String(loc?.search || '')
  const hash = String(loc?.hash || '')
  if (isPublicPath(path)) return ''
  if (isAuthCallback({ search, hash })) return ''
  return `${CANONICAL_APP_URL}${path}${search}${hash}`
}
