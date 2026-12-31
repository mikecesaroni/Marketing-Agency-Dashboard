// Self-check for the words written ahead of the click. Run: node scripts/check-copy-ahead.mjs
//
// The function is Deno and talks to three other functions, so this pins
// the shape of the source: it claims a row before asking for its words, it
// asks for the same three lists the publish page asks for, it keeps words
// already typed as option one, it leaves published and cleared drops alone,
// and the drop boxes nudge it the moment a drop lands.

import { readFileSync } from 'node:fs'

let failures = 0
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failures++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`)
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`)
}
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')

// The one ask, word for word, in the function and on the publish page.
const INSTRUCTION_MARK = 'Write three primary texts, three headlines and three descriptions for this ad. Meta mixes them, so each list stands on its own.'
const VERSIONS_MARK = 'Write three complete versions of the primary text, headline and description for this video ad, each from a different angle.'
const fn = read('supabase/functions/copy-ahead/index.ts')
check('the ask is the publish page’s ask, word for word', read('src/lib/adCopy.js').includes(INSTRUCTION_MARK), true)
check(
  'a row is claimed before the copy assistant is asked, and the claim is what a second run at once loses',
  [fn.includes("if (await claim(c.table, c.id, 'copy_requested_at')) writes.push(c.run)"), fn.includes("if (await claim('ad_videos', v.id, 'transcribe_requested_at')) transcribes.push(() => transcribe(v))"), fn.includes('if (writes.length >= MAX_WRITES) break'), fn.includes('.or(`${column}.is.null,${column}.lt.${inFlightBefore}`)')],
  [true, true, true, true]
)
check(
  'the same ask the publish page makes: text options, image or video, the client’s facts, the painted words or the transcript',
  [fn.includes("mode: 'text_options'"), fn.includes("medium: 'image'"), fn.includes("medium: 'video'"), fn.includes('transcript: v.transcript || \'\''), fn.includes("services: i.service_want_more || i.most_profitable_service || i.services_offered"), fn.includes(INSTRUCTION_MARK)],
  [true, true, true, true, true, true]
)
check('the copy assistant is shown the picture itself (the 4:5 first) and what the ad is for: the line typed on the drop, else the editor’s note', [fn.includes("const picture = ['feed', 'square', 'story'].map((k) => sizes.find((f) => f.key === k)).find(Boolean)"), fn.includes('image_url: picture ? bucketUrl(supabaseUrl, picture.path) : undefined,'), fn.includes("about: clean(s.about) || staticNotes.get(`${s.client_id}:${s.stamp}`) || '',")], [true, true, true])
const adCopyFn = read('supabase/functions/ad-copy/index.ts')
check('...and the assistant attaches it as an image block, from the CRM’s own bucket only, with the rule that the picture outranks the name', [adCopyFn.includes("[{ type: 'image', source: { type: 'url', url: adImage } }, { type: 'text', text }]"), adCopyFn.includes("imageUrl.startsWith(ownBucket)"), adCopyFn.includes('THE AD ITSELF IS ATTACHED ABOVE.'), read('src/lib/adCopy.js').includes('image_url: imageUrl || undefined,'), read('src/components/PublishToMetaPanel.jsx').includes('imageUrl: staticPicture(s)')], [true, true, true, true, true])
check('words already typed stay as option one; the written lines become the extras', [fn.includes('if (first) return { main: first, more: list.filter((s) => s !== first).slice(0, 2) }'), fn.includes('more_copy: { primary_texts: p.more, headlines: h.more, descriptions: d.more }'), fn.includes('more_primary_texts: p.more, more_headlines: h.more, more_descriptions: d.more')], [true, true, true])
check('published and cleared drops are left alone, and only drops: dropped_by on a static, a CRM upload for a clip', [fn.includes("publishedStamps.has(`${s.client_id}:${s.stamp}`) || clearedStamps.has(`${s.client_id}:${s.stamp}`)"), fn.includes('if (v.meta_video_id && publishedVideos.has(v.meta_video_id)) continue'), fn.includes(".not('dropped_by', 'is', null)"), fn.includes('if (!droppedPaths.has(v.storage_path) || clearedPaths.has(v.storage_path)) continue')], [true, true, true, true])
check('a clip is transcribed first and written in the same run; one transcription gave up on is written from the note and the facts', [fn.includes("callFn('transcribe-video', { client_id: v.client_id, storage_path: v.storage_path })"), fn.includes('const heard = Boolean(clean(v.transcript) || clean(v.transcript_error))'), fn.includes("if (!videoHasOptions(v) && !v.copy_written_at && !copyErrorBlocksRetry(v.copy_error) && (await claim('ad_videos', v.id, 'copy_requested_at'))) await writeVideo(v)")], [true, true, true])
check('a clip gets its three versions beside the three of each, saved where the publish page keeps them', [fn.includes("mode: 'variations', medium: 'video'"), fn.includes('versions, versions_at: new Date().toISOString()'), fn.includes('v.versions ? Promise.resolve(null) :'), read('src/lib/adCopy.js').includes(VERSIONS_MARK)], [true, true, true, true])
// The results list is `written`; nothing inside a write may take that name (the shadowing bug of 2026-11-16).
check('the results list is never shadowed inside a write', [fn.includes('const [out, made] = await Promise.all(['), (fn.match(/const \[out, written\]/g) || []).length], [true, 0])
check('a few per run, in parallel', [fn.includes('const MAX_WRITES = 3'), fn.includes('const MAX_TRANSCRIBES = 2'), fn.includes('await Promise.allSettled([...writes.map((w) => w()), ...transcribes.map((t) => t())])')], [true, true, true])

check('the drop boxes nudge it the moment a drop lands', [read('src/components/StaticDropBoard.jsx').includes('writeCopyAhead(chosen.id)'), read('src/components/VideoDropBoard.jsx').includes('writeCopyAhead(chosen.id)'), read('src/lib/copyAhead.js').includes("invoke('copy-ahead', { body: { action: 'sweep', client_id: clientId || undefined } })")], [true, true, true])
check('the columns and the schedule are in the SQL', [read('supabase/copy-ahead.sql').includes('add column if not exists copy_requested_at timestamptz'), read('supabase/copy-ahead.sql').includes("'1-59/2 * * * *'")], [true, true])

const helperSrc = fn.slice(fn.indexOf('const COPY_BLOCKED_PREFIX'), fn.indexOf('type ClientRow'))
const helpers = new Function(`${helperSrc}; return { copyErrorBlocksRetry, copyErrorToSave, copyClaimFree }`)()
const sixHoursAgo = '2026-12-31T12:00:00.000Z'
const twentyMinAgo = '2026-12-31T17:40:00.000Z'
const claimedLongAgo = '2026-12-31T10:00:00.000Z'
const billing = 'Anthropic returned 400: Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.'
const other = 'The copy assistant did not return a primary text.'
check(
  'a billing, credit or quota copy error is marked non-retryable and is not retried on the six-hour schedule',
  [
    helpers.copyErrorBlocksRetry(billing),
    helpers.copyErrorBlocksRetry('HTTP 402 payment required: billing'),
    helpers.copyErrorBlocksRetry('returned 429: quota exceeded'),
    helpers.copyErrorToSave(billing).startsWith('non-retryable:'),
    helpers.copyClaimFree(claimedLongAgo, helpers.copyErrorToSave(billing), sixHoursAgo, twentyMinAgo),
    helpers.copyClaimFree(claimedLongAgo, billing, sixHoursAgo, twentyMinAgo),
    fn.includes('copy_error: copyErrorToSave(message)'),
    fn.includes('copyClaimFree(v.copy_requested_at, v.copy_error, errorBefore, inFlightBefore)'),
  ],
  [true, true, true, true, false, false, true, true]
)
check(
  'a non-billing copy error is still retried after six hours, and transcription still ignores copy_error',
  [
    helpers.copyErrorBlocksRetry(other),
    helpers.copyErrorBlocksRetry('Rate limited by Anthropic. Give it a few seconds and try again.'),
    helpers.copyErrorToSave(other),
    helpers.copyClaimFree(claimedLongAgo, other, sixHoursAgo, twentyMinAgo),
    helpers.copyClaimFree('2026-12-31T16:00:00.000Z', other, sixHoursAgo, twentyMinAgo),
    fn.includes("if (free(v.transcribe_requested_at, null)) transcribeTodo.push(v)"),
    fn.includes("callFn('transcribe-video', { client_id: v.client_id, storage_path: v.storage_path })"),
  ],
  [false, false, other, true, false, true, true]
)

if (failures) {
  console.log(`\n${failures} FAILED`)
  process.exit(1)
}
console.log('\nAll copy-ahead checks passed.')
