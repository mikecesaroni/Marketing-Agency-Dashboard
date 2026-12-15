// Client links use the saved public address, and staff on the old Netlify
// host are sent to the CRM domain. Run: node scripts/check-public-url.mjs
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CANONICAL_APP_URL, LEGACY_STAFF_HOST, PUBLIC_PREFIXES, isAuthCallback, isPublicPath, publicAppBase, publicUrl, staffRedirectTarget } from '../src/lib/publicUrl.js'
import { getPublicAppUrl, publicLink, setPublicAppUrl } from '../src/lib/publicSite.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (path) => readFileSync(join(root, path), 'utf8')

let failures = 0
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failures++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`)
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`)
}

check('the fallback is the CRM domain', CANONICAL_APP_URL, 'https://crm.workingclassgroup.com')
check('only the exact old production host is the one staff leave', LEGACY_STAFF_HOST, 'marketing-agency-dashboard.netlify.app')

check('nothing saved yet is the CRM domain, not a blank path', publicAppBase(''), CANONICAL_APP_URL)
check('a typed host becomes a base', publicAppBase('Reports.Example.com/dashboard/x'), 'https://reports.example.com')
check('a saved address keeps its scheme and drops a path', publicAppBase('http://clients.example.com/join/t'), 'http://clients.example.com')
check('not a web address falls through to the CRM domain', [publicAppBase('nope'), publicAppBase('mailto:a@b.co'), publicAppBase('just words')], [CANONICAL_APP_URL, CANONICAL_APP_URL, CANONICAL_APP_URL])

setPublicAppUrl('')
check('a join link uses the CRM domain when the setting has not loaded', publicLink('/join/tok'), `${CANONICAL_APP_URL}/join/tok`)
check('the same helper builds the other client paths', [publicUrl('/dashboard/t'), publicUrl('/report/t'), publicUrl('/approve/t'), publicUrl('/onboarding/t'), publicUrl('/scripts/t'), publicUrl('/videos/t'), publicUrl('/pay/t'), publicUrl('/revenue/t'), publicUrl('/roadmap/t'), publicUrl('join/tok')], [`${CANONICAL_APP_URL}/dashboard/t`, `${CANONICAL_APP_URL}/report/t`, `${CANONICAL_APP_URL}/approve/t`, `${CANONICAL_APP_URL}/onboarding/t`, `${CANONICAL_APP_URL}/scripts/t`, `${CANONICAL_APP_URL}/videos/t`, `${CANONICAL_APP_URL}/pay/t`, `${CANONICAL_APP_URL}/revenue/t`, `${CANONICAL_APP_URL}/roadmap/t`, `${CANONICAL_APP_URL}/join/tok`])
check('a saved address wins, and clearing it returns to the CRM domain', [setPublicAppUrl('https://reports.example.com/ignore'), getPublicAppUrl(), publicLink('/join/tok'), setPublicAppUrl(''), publicLink('/scripts/tok')], ['https://reports.example.com', 'https://reports.example.com', 'https://reports.example.com/join/tok', '', `${CANONICAL_APP_URL}/scripts/tok`])
check('a netlify host is not invented when nothing is saved', publicUrl('/join/tok', '').includes('netlify.app'), false)

// ------------------------------------------------- leaving the old host
const old = (pathname, extra = {}) => staffRedirectTarget({ hostname: LEGACY_STAFF_HOST, pathname, search: '', hash: '', ...extra })

check('a staff page moves, and keeps the query and the hash', old('/clients', { search: '?tab=1', hash: '#row' }), `${CANONICAL_APP_URL}/clients?tab=1#row`)
check('the CRM home moves', old('/'), `${CANONICAL_APP_URL}/`)
check('the staff /dashboard (no token) moves', old('/dashboard'), `${CANONICAL_APP_URL}/dashboard`)
check('login moves', old('/login'), `${CANONICAL_APP_URL}/login`)
check('the onboarding board moves; a form link does not', [old('/onboarding-board'), old('/onboarding/abc')], [`${CANONICAL_APP_URL}/onboarding-board`, ''])
check('every client token route stays', PUBLIC_PREFIXES.map((prefix) => old(`${prefix}token`)), PUBLIC_PREFIXES.map(() => ''))
check('the stripe return on /join/back stays', old('/join/back'), '')
check('a client route is the same list the router uses', PUBLIC_PREFIXES.every((prefix) => isPublicPath(`${prefix}abc`) && !isPublicPath(prefix.slice(0, -1))), true)

const stay = (hostname, extra = {}) => staffRedirectTarget({ hostname, pathname: '/clients', search: '', hash: '', ...extra })
check('localhost stays', stay('localhost'), '')
check('a deploy preview stays', stay('deploy-preview-12--marketing-agency-dashboard.netlify.app'), '')
check('a branch deploy stays', stay('feature-branch--marketing-agency-dashboard.netlify.app'), '')
check('the CRM domain stays', stay('crm.workingclassgroup.com'), '')
check('a lookalike host stays', stay('marketing-agency-dashboard.netlify.app.evil.example'), '')
check('the old host matches in any case', staffRedirectTarget({ hostname: 'Marketing-Agency-Dashboard.Netlify.App', pathname: '/reports', search: '', hash: '' }), `${CANONICAL_APP_URL}/reports`)

const auth = [
  { search: '', hash: '#access_token=abc&refresh_token=def&type=recovery' },
  { search: '', hash: '#access_token=abc&type=magiclink' },
  { search: '', hash: '#access_token=abc&type=invite' },
  { search: '?token_hash=abc&type=recovery', hash: '' },
  { search: '?code=pkce-code', hash: '' },
  { search: '?type=signup&token_hash=abc', hash: '' },
  { search: '?error_code=otp_expired&error_description=Link+is+invalid', hash: '' },
  { search: '', hash: '#error=access_denied&error_code=403&error_description=no' },
]
check('those are auth callbacks', auth.map((part) => isAuthCallback(part)), auth.map(() => true))
check('auth callbacks stay on the old host, query and hash included', auth.map((part) => old('/login', part)), auth.map(() => ''))
check('a normal hash is not an auth callback and does move', [isAuthCallback({ search: '', hash: '#notes' }), old('/tasks', { hash: '#notes' })], [false, `${CANONICAL_APP_URL}/tasks#notes`])
check('a client page with a token in the hash still stays', old('/join/tok', { hash: '#access_token=abc&type=recovery' }), '')

// --------------------------------------- the page origin is not a link
function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'dist') continue
    const path = join(dir, name)
    if (statSync(path).isDirectory()) walk(path, out)
    else if (/\.(js|jsx)$/.test(name)) out.push(path)
  }
  return out
}

// Staff weekly status links to /weekly inside the CRM. The roadmap PDF
// resolves fonts and images on the page that is building it. Neither is a
// link handed to a client.
const ORIGIN_OK = new Set(['src/pages/WeeklyStatusPage.jsx', 'src/lib/roadmapPdfDownload.js'])
const originHits = []
const netlifyHits = []
for (const file of walk(join(root, 'src'))) {
  const rel = relative(root, file)
  const src = readFileSync(file, 'utf8')
  if ((src.includes('window.location.origin') || src.includes('location.origin')) && !ORIGIN_OK.has(rel)) originHits.push(rel)
  if (src.includes('netlify.app') && rel !== 'src/lib/publicUrl.js') netlifyHits.push(rel)
}
check('no client link reads the page origin', originHits, [])
check('the old host is named only in the redirect helper', netlifyHits, [])

const main = read('src/main.jsx')
const redirectAt = main.indexOf('staffRedirectTarget(window.location)')
const renderAt = main.indexOf('createRoot(')
check('staff are redirected before the app renders', redirectAt > -1 && renderAt > redirectAt && main.includes('window.location.replace(next)'), true)
check('the redirect is a replace, so Back does not return to the old host', main.includes('window.location.replace(next)') && !main.includes('window.location.assign(next)'), true)

console.log(failures === 0 ? '\nAll public URL checks passed' : `\n${failures} FAILED`)
process.exit(failures ? 1 : 0)
