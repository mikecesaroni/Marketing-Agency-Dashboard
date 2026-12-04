// Self-check for the Drive asset list. Run: node scripts/check-drive-assets.mjs
//
// The rule: A FILE SOMEBODY PUT IN THE FOLDER HAS TO BE VISIBLE, OR SAY WHY.
//
// The list used to query `mimeType contains 'image/'`, so a logo exported as a
// PDF was silently absent. That is the worst shape of missing: Tito added
// "Logo Titos Appliances.pdf" and the CRM showed the folder, showed 35 other
// files from it, and showed no error — so the only available conclusion was
// that Drive or the refresh was broken.
//
// PDFs are listed now because Drive renders them, verified against that exact
// file: its thumbnailLink returns real PNG bytes (magic 89504e47) at both
// 400px and 2048px, which is the same path the 30 HEIC photos in that folder
// already take.

import { convertedLabel } from '../src/lib/driveLabels.js'
import { DRIVE_ID, TREE_DEPTH, browseQuery, insideTree, isDownloadable, shapeEntry } from '../supabase/functions/_shared/driveTree.js'
import { readFileSync } from 'node:fs'

let failures = 0
function check(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  if (!ok) failures++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`)
  if (!ok) console.log(`        expected ${JSON.stringify(expected)}\n        got      ${JSON.stringify(actual)}`)
}

// --- the converted badge ---------------------------------------------------
//
// Only shown on a file the browser could not have decoded itself. It said the
// literal word HEIC, which was true while images were the only thing listed
// and became wrong the moment a PDF could appear: a correct picture of a logo,
// labelled HEIC.

check('a PDF is labelled PDF, not HEIC', convertedLabel('application/pdf'), 'PDF')
check('an iPhone photo is still HEIC', convertedLabel('image/heif'), 'HEIC')
check('and image/heic is the same word to a person', convertedLabel('image/heic'), 'HEIC')
check('a tiff says TIFF', convertedLabel('image/tiff'), 'TIFF')
check('svg+xml does not print the suffix', convertedLabel('image/svg+xml'), 'SVG')
check('an unknown type still says something', convertedLabel('application/x-weird'), 'X-WEIR')
check('nothing at all does not throw', [convertedLabel(''), convertedLabel(null)], [
  'CONVERTED',
  'CONVERTED',
])

// --- whose folder a file is in --------------------------------------------
//
// One service account can see every client's folder. A file counts only when
// a linked folder is its parent, or a parent of that, up to TREE_DEPTH.
const roots = ['rootFolder00000001']
const tree = {
  rootFolder00000001: [],
  subA000000000000001: ['rootFolder00000001'],
  subB000000000000001: ['subA000000000000001'],
  deep0000000000000001: ['subB000000000000001'],
  other000000000000001: ['someoneElse00000001'],
  loopA000000000000001: ['loopB000000000000001'],
  loopB000000000000001: ['loopA000000000000001'],
}
const lookup = async (id) => (Object.prototype.hasOwnProperty.call(tree, id) ? tree[id] : null)
check('a file sitting in the linked folder is inside it', await insideTree(['rootFolder00000001'], roots, lookup), true)
check('a file three folders down is still inside it', await insideTree(['deep0000000000000001'], roots, lookup), true)
check('a file in another client’s folder is not', await insideTree(['other000000000000001'], roots, lookup), false)
check('a file with no parent is not', await insideTree([], roots, lookup), false)
check('a missing folder stops that branch', await insideTree(['missing0000000000001'], roots, lookup), false)
check('one of two parents being inside is enough', await insideTree(['other000000000000001', 'subA000000000000001'], roots, lookup), true)
check('a loop in Drive does not run forever', await insideTree(['loopA000000000000001'], roots, lookup), false)
check('the walk stops at the same depth drive-video copies', TREE_DEPTH, 12)

const videoQ = browseQuery('folderRoot00000001', 'video')
const imageQ = browseQuery('folderRoot00000001', 'image')
const allQ = browseQuery("ab'c", '')
check('a video filter still lists folders, so the next folder can be opened', [videoQ.includes("mimeType = 'application/vnd.google-apps.folder'"), videoQ.includes("mimeType contains 'video/'"), videoQ.includes("mimeType contains 'image/'")], [true, true, false])
check('an image filter is the same idea, and a quote in an id cannot break the query', [imageQ.includes("mimeType contains 'image/'"), allQ.includes("'ab\\'c' in parents")], [true, true])
check('a listed file carries a Drive link and nothing that would log anybody in', [shapeEntry({ id: 'fileVideo0000000001', name: 'furnace.mp4', mimeType: 'video/mp4', size: '72000000', createdTime: '2026-11-03T00:00:00.000Z', modifiedTime: '2026-11-04T00:00:00.000Z' }), /thumbnailLink|access_token|ya29/.test(JSON.stringify(shapeEntry({ id: 'fileVideo0000000001', mimeType: 'video/mp4' })))], [{ id: 'fileVideo0000000001', name: 'furnace.mp4', mime_type: 'video/mp4', size: 72000000, created_time: '2026-11-03T00:00:00.000Z', modified_time: '2026-11-04T00:00:00.000Z', kind: 'file', link: 'https://drive.google.com/file/d/fileVideo0000000001/view' }, false])
check('what can be downloaded: a video, an image, a PDF. Not a Doc, a shortcut or a folder', [isDownloadable('video/mp4'), isDownloadable('image/heic'), isDownloadable('application/pdf'), isDownloadable('application/vnd.google-apps.document'), isDownloadable('application/vnd.google-apps.shortcut'), isDownloadable('application/vnd.google-apps.folder'), isDownloadable('')], [true, true, true, false, false, false, false])
check('an id has to look like a Drive id before it is put in a query', [DRIVE_ID.test('folderRoot00000001'), DRIVE_ID.test("ab'c"), DRIVE_ID.test('short'), DRIVE_ID.test('fileVideo0000000001')], [true, false, false, true])

const videoFn = readFileSync(new URL('../supabase/functions/drive-video/index.ts', import.meta.url), 'utf8')
check('drive-video walks up to the linked folder, the same depth, and does not stop two levels down', [/const TREE_DEPTH = 12/.test(videoFn), /rootSet\.has\(id\)/.test(videoFn), /level < 2/.test(videoFn), /mime\.startsWith\('application\/vnd\.google-apps\.'\)/.test(videoFn), /alt=media/.test(videoFn)], [true, true, false, true, true])

console.log(failures === 0 ? '\nAll drive-asset checks passed' : `\n${failures} FAILED`)
process.exit(failures ? 1 : 0)
