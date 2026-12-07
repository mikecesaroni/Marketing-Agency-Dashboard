// Drive folders the CRM makes, and the message a person copies to the client.
// Run: node scripts/check-drive-folders.mjs
import { readFileSync } from 'node:fs'
import {
  DRIVE_CLIENT_MESSAGE,
  DRIVE_LINK_LAST_SENTENCE,
  ONBOARDING_TOKEN,
  SUBFOLDERS,
  VIEW_ONLY_WARNING,
  WRITE_SCOPE,
  anyonePermission,
  clientMessageDecision,
  driveFailure,
  fillDriveMessage,
  folderIdFromUrl,
  folderUrl,
  linkRole,
  mediaFolderName,
  missingSubfolders,
  planEnsure,
  planLink,
  scrub,
} from '../supabase/functions/_shared/driveFolders.js'

let failures = 0
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) {
    failures += 1
    console.error(`FAIL ${name}\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`)
  }
}
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')

const message = DRIVE_CLIENT_MESSAGE
check('the approved message, with its line breaks and the three fields', [message.startsWith('Hey {first_name}!'), message.includes('\n\nPlease drop in everything'), message.endsWith(DRIVE_LINK_LAST_SENTENCE), message.includes('{business}'), message.includes('{drive_link}')], [true, true, true, true, true])

const filled = fillDriveMessage({ first_name: 'Sam', business: 'Northside Heating', drive_link: 'https://drive.google.com/drive/folders/abc?usp=sharing' })
check('filled in, the braces are gone and the last sentence stays', [filled.includes('{'), filled.startsWith('Hey Sam!'), filled.includes('Northside Heating'), filled.includes('https://drive.google.com/drive/folders/abc?usp=sharing'), filled.endsWith(DRIVE_LINK_LAST_SENTENCE)], [false, true, true, true, true])
check('a missing name still greets someone', fillDriveMessage({ business: 'Acme', drive_link: 'https://drive.google.com/x' }).startsWith('Hey there!'), true)
check('sending stays off even if a caller asks', [clientMessageDecision(), clientMessageDecision(true)], [{ send: false, reason: 'Sending to clients is off. Nothing is emailed or texted.' }, { send: false, reason: 'Sending to clients is off. Nothing is emailed or texted.' }])
check('view-only does not rewrite the message', [filled.endsWith(DRIVE_LINK_LAST_SENTENCE), VIEW_ONLY_WARNING.includes('no longer holds'), VIEW_ONLY_WARNING.includes('not changed')], [true, true, true])

check('the folder is named for the business', [mediaFolderName('Northside Heating'), mediaFolderName(''), mediaFolderName('A/B \\ Co'), SUBFOLDERS], ['Northside Heating - Media', 'Client - Media', 'A B Co - Media', ['Logos', 'Job Photos', 'Videos', 'Docs']])
check('subfolders already there are not made again', missingSubfolders(['Logos', 'Docs']), ['Job Photos', 'Videos'])

const now = Date.parse('2026-12-07T12:00:00Z')
check('a linked client is never given a second folder', planEnsure({ driveFolderId: 'folderRoot00000001', job: null, now }), { kind: 'link', folderId: 'folderRoot00000001', reason: 'already linked' })
check('a job that already made one is linked, not made again', planEnsure({ driveFolderId: '', job: { folder_id: 'folderRoot00000001', status: 'creating' }, now }).kind, 'link')
check('a fresh creating job is waited on', planEnsure({ driveFolderId: '', job: { status: 'creating', started_at: '2026-12-07T11:59:30Z' }, now }).kind, 'wait')
check('a stale or failed job can be taken over', [planEnsure({ driveFolderId: '', job: { status: 'creating', started_at: '2026-12-07T11:00:00Z' }, now }).kind, planEnsure({ driveFolderId: '', job: { status: 'failed' }, now }).kind, planEnsure({ driveFolderId: '', job: null, now }).kind], ['takeover', 'takeover', 'create'])

check('an existing link is kept unless replace is true', [planLink({ currentId: 'folderRoot00000001', nextId: 'folderOther00000001', replace: false }).kind, planLink({ currentId: 'folderRoot00000001', nextId: 'folderOther00000001', replace: true }).kind, planLink({ currentId: 'folderRoot00000001', nextId: 'folderRoot00000001' }).kind], ['refuse', 'save', 'same'])
const folder = 'https://drive.google.com/drive/folders/folderRoot00000001'
check('only an https drive.google.com folder link', [folderIdFromUrl(folder), folderIdFromUrl('https://drive.google.com/open?id=folderRoot00000001'), folderIdFromUrl('folderRoot00000001'), folderIdFromUrl('http://drive.google.com/drive/folders/folderRoot00000001'), folderIdFromUrl('https://drive.google.com/file/d/folderRoot00000001/view'), folderIdFromUrl('https://docs.google.com/document/d/folderRoot00000001')], ['folderRoot00000001', 'folderRoot00000001', '', '', '', ''])
check('edit is the writer role, view is the reader', [linkRole('edit'), linkRole(undefined), linkRole('view'), anyonePermission('edit').allowFileDiscovery], ['writer', 'writer', 'reader', false])
check('the link a client opens', folderUrl('folderRoot00000001'), 'https://drive.google.com/drive/folders/folderRoot00000001?usp=sharing')
check('a form token is 64 hex characters', [ONBOARDING_TOKEN.test('a'.repeat(64)), ONBOARDING_TOKEN.test('a'.repeat(63))], [true, false])
check('secrets do not survive a response', [scrub({ private_key: 'x', ok: true, note: 'ya29.SECRET' }), driveFailure('storageQuotaExceeded: the user does not have storage quota')], [{ ok: true, note: '[redacted]' }, 'Google refused because this service account has no Drive storage of its own. Put the parent folder in a Shared Drive, add the service account as a Content manager, and try again.'])

const fn = read('supabase/functions/drive-folders/index.ts')
const sql = read('supabase/drive-folders.sql')
const readFn = read('supabase/functions/drive-assets/index.ts')
const thankYou = read('src/components/DriveThankYou.jsx')
const files = read('src/components/DriveFolderFiles.jsx')
const settings = read('src/components/DriveFolderSettings.jsx')
check('the write function uses the drive scope and the existing key, and stores no refresh token', [fn.includes('WRITE_SCOPE'), fn.includes('GOOGLE_SERVICE_ACCOUNT_JSON'), /refresh_token|client_secret/.test(fn), fn.includes("action === 'send'"), readFn.includes("const SCOPE = 'https://www.googleapis.com/auth/drive.readonly'"), WRITE_SCOPE], [true, true, false, true, true, 'https://www.googleapis.com/auth/drive'])
check('settings can be read by staff and not written by them, and jobs are not readable', [/grant select on table public\.drive_folder_settings to authenticated/.test(sql), /grant update on table public\.drive_folder_settings to authenticated/.test(sql), /grant select on table public\.drive_folder_jobs to authenticated/.test(sql), /revoke truncate, references, trigger on table public\.drive_folder_settings/.test(sql), /client_message_enabled boolean not null default false/.test(sql), /link_sharing text not null default 'edit'/.test(sql), /search_path = ''/.test(sql)], [true, false, false, true, true, true, true])
check('the thank-you shows the filled message and does not warn about view-only', [thankYou.includes('fillDriveMessage'), thankYou.includes('What happens next'), thankYou.includes('VIEW_ONLY_WARNING'), thankYou.includes('data-drive-message')], [true, true, false, true])
check('the client page copies the message and warns staff when sharing is view-only', [files.includes('Copy message'), files.includes('data-drive-view-warning'), files.includes('Apply link sharing'), settings.includes('data-drive-view-warning'), settings.includes('readOnly'), /resend|twilio|send_email/.test(fn + files + thankYou + settings)], [true, true, true, true, true, false])

console.log(failures === 0 ? 'All Drive folder checks pass' : `${failures} FAILED`)
process.exit(failures ? 1 : 0)
