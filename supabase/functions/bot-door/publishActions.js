// The Bot door: publishing an ad, and the copy system.
//
// "Do you need to do anything so Grok can publish ads, use the system that
// makes ad copy." (2026-12-04)
//
// A Bot publishes what is already WAITING ON THE DROP BOARDS: a clip or a
// static somebody on the team made and dropped into the CRM, not yet
// published and not cleared. It never brings a picture or a video of its
// own. The creative, its Meta video id and its pictures are read from the
// CRM here, never taken from the Bot.
//
// THE CRM PUBLISHES IT. This hands the ad to meta-publish, the function the
// publish page uses, so it lands in Meta the same way: named the same,
// recorded in published_ads, created PAUSED. Then, if the Bot asked and its
// hands are on, the CRM turns it on.
//
// IT GOES INTO AN AD SET THAT ALREADY EXISTS in that client's account. So
// publishing never adds a budget: the ad set spends what it was already
// spending, across one more ad. A new ad set is a separate action, and only
// on a client with full Meta reins.
//
// A static this same key dropped can be approved in the same publish when
// the caller passes approve: true, and only when that client has full Meta
// reins and this key has run_meta_ads. The approval is written down with
// why. Anyone else's static still waits for a person.
//
// THE WORDS are the ones the CRM already wrote for that creative (copy-ahead
// writes them when it is dropped). A static keeps the house 3/3/3 the way
// the publish page does: the first of each in primary_text, headline and
// description, the rest in more_copy. publish sends every saved option
// unless the ad sends its own lists. A Bot can ask the copy system for
// fresh ones with write_copy, the same call the publish page makes.
// save_static_copy writes those lists onto a static, and only when the
// client has full Meta reins and this key has run_meta_ads.
//
// Plain JavaScript with what it needs handed in, bundled into model.js
// (`npm run bot-model`) and run in Node by scripts/check-bot-door.mjs.

import { AD_KINDS, adKindName, metaAdName } from '../../../src/lib/adNaming.js'
import { adCreativeSlack, bestImage } from '../../../src/lib/adSlack.js'
import { approveOwnStatics, formOnPage, metaReinsBlock, whyOf } from './metaFullActions.js'
import { NO_LANDING_PAGE, resolveAdLink } from '../../../src/lib/landingPages.js'
import { moreCopyToSave, optionLists, textOptionsForPublish } from '../../../src/lib/textOptions.js'
import { sniffImage } from './dropActions.js'
import { handsLimits, mayAct } from './handsActions.js'
import { isDryRun } from '../_shared/dryRun.js'
import { callNowCta, resolveCallPhone, storedClientPhone } from '../_shared/callNowPhone.js'
import { readLandingPages } from './landingPages.js'

/** How many ads one publish call may carry. Each takes Meta several seconds. */
export const MAX_PUBLISH = 4
/** How many times a day one Bot may ask the copy system to write. Each ask costs money. */
export const MAX_COPY_A_DAY = 20
/** How far back a dropped creative is still waiting, the same as the drop boards. */
export const READY_DAYS = 30

// The same asks the publish page and copy-ahead make.
const INSTRUCTION = 'Write three primary texts, three headlines and three descriptions for this ad. Meta mixes them, so each list stands on its own.'
// A saved ad's file: ads/<client>/<stamp>-<size>.<ext> (src/lib/staticDrops.js).
const STAMP_RE = /\/(\d+)-(\w+)\.(?:png|jpe?g|webp)$/i
const CTAS = new Set(['BOOK_NOW', 'CALL_NOW', 'CONTACT_US', 'GET_OFFER', 'GET_QUOTE', 'LEARN_MORE', 'SIGN_UP'])
const HELD = 'A Bot made that static and no person has approved it yet. It is on the CRM’s Content page for the team. Until somebody approves it there, it cannot be published or given words from here.'
const NOT_ON = 'This key can only propose. An admin turns on "Let it act on its own" for it on the Team page. Until then, use propose.'

const clean = (v) => String(v ?? '').trim()
const clip = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n)

/** The https page a website ad set was made for, when one was stored. */
async function storedAdSetLink(supabase, clientId, adsetId) {
  const { data, error } = await supabase.from('bot_actions').select('object_id, status, kind, after, created_at').eq('client_id', clientId).eq('kind', 'create_ad_set').eq('object_id', adsetId).eq('status', 'done').order('created_at', { ascending: false }).limit(50)
  if (error) throw new Error(error.message)
  const rows = (data || []).filter((row) => String(row.object_id || '') === String(adsetId) && row.after && row.after.link)
  rows.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')))
  return String(rows[0]?.after?.link || '')
}
const three = (list) => (Array.isArray(list) ? list.map(clean).filter(Boolean).slice(0, 3) : [])

// The house 3/3/3, and the same caps the old single fields were clipped to.
const COPY_PARTS = [
  { list: 'primary_texts', label: 'primary text', min: 1, max: 3, limit: 2000 },
  { list: 'headlines', label: 'headline', min: 1, max: 3, limit: 200 },
  { list: 'descriptions', label: 'description', min: 0, max: 3, limit: 200 },
]

/** One list of ad text: blanks and repeats dropped, order kept. { list } or { error }. */
function readCopyList(raw, part) {
  if (!Array.isArray(raw)) return { error: `${part.list} is needed: ${part.min} to ${part.max}${part.min === 0 ? ', or [] for none' : ''}.` }
  const out = []
  for (const v of raw) {
    if (v != null && typeof v !== 'string' && typeof v !== 'number') return { error: `${part.list} has to be a list of text.` }
    const s = String(v ?? '').trim()
    if (!s || out.includes(s)) continue
    if (s.length > part.limit) return { error: `A ${part.label} is ${s.length} characters. ${part.limit} is the most.` }
    out.push(s)
  }
  if (out.length < part.min || out.length > part.max) return { error: `${part.list} takes ${part.min} to ${part.max}. You sent ${out.length}.` }
  return { list: out }
}

/**
 * The copy record a publish sends.
 * Lists (primary_texts, headlines, descriptions) replace that part. A list
 * left off keeps what is saved. With no lists, one primary_text still means
 * one of each: the saved extras are dropped, which is the old shape.
 * No copy fields at all keeps the saved record, extras included.
 */
export function copyForPublish(raw, saved = {}) {
  const body = raw || {}
  if (COPY_PARTS.some((p) => Array.isArray(body[p.list]))) {
    const savedLists = optionLists(saved)
    const lists = {}
    for (const part of COPY_PARTS) {
      if (!Array.isArray(body[part.list])) {
        lists[part.list] = savedLists[part.list]
        continue
      }
      const read = readCopyList(body[part.list], part)
      if (read.error) return { error: read.error }
      lists[part.list] = read.list
    }
    if (!lists.primary_texts.length) return { error: 'primary_texts takes 1 to 3. You sent 0.' }
    return {
      copy: {
        primary_text: lists.primary_texts[0],
        headline: lists.headlines[0] || '',
        description: lists.descriptions[0] || '',
        more_primary_texts: lists.primary_texts.slice(1),
        more_headlines: lists.headlines.slice(1),
        more_descriptions: lists.descriptions.slice(1),
      },
    }
  }
  const own = clip(body.primary_text, 2000)
  if (!own) return { copy: saved }
  return { copy: { primary_text: own, headline: clip(body.headline, 200) || clean(saved.headline), description: clip(body.description, 200) || clean(saved.description) } }
}

/** The saved_ads columns for a 3/3/3. All three lists are required. { lists, row } or { error }. */
export function staticCopyToSave(body) {
  const lists = {}
  for (const part of COPY_PARTS) {
    const read = readCopyList(body?.[part.list], part)
    if (read.error) return { error: read.error }
    lists[part.list] = read.list
  }
  const copy = {
    primary_text: lists.primary_texts[0],
    headline: lists.headlines[0] || '',
    description: lists.descriptions[0] || '',
    more_primary_texts: lists.primary_texts.slice(1),
    more_headlines: lists.headlines.slice(1),
    more_descriptions: lists.descriptions.slice(1),
  }
  return {
    lists,
    row: { primary_text: copy.primary_text, headline: copy.headline || null, description: copy.description || null, more_copy: moreCopyToSave(copy) },
  }
}

/** The four columns a save puts back, so a blank reads the same as an empty column. */
export function staticCopySnapshot(row) {
  const text = (v) => {
    const s = String(v ?? '').trim()
    return s || null
  }
  const more = row?.more_copy && typeof row.more_copy === 'object' ? row.more_copy : null
  return { primary_text: text(row?.primary_text), headline: text(row?.headline), description: text(row?.description), more_copy: more }
}
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const actId = (raw) => {
  const bare = clean(raw).replace(/^act_/i, '')
  return bare ? `act_${bare}` : ''
}
const FILES_BUCKET = 'client-files'
/** About an hour. A private-bucket preview link stops working after this. */
const PREVIEW_SECONDS = 3600
const IMAGE_SHAPE = { feed: '4:5', story: '9:16', square: '1:1' }
const bucketUrl = (supabaseUrl, path) => `${supabaseUrl}/storage/v1/object/public/${FILES_BUCKET}/${String(path).split('/').map(encodeURIComponent).join('/')}`

/** Pictures a Bot can open, in the order they were saved. The URL is the public one ready already has. */
export function imageUrlsFor(images) {
  return Object.entries(images || {}).map(([size_key, url]) => ({ shape: IMAGE_SHAPE[size_key] || size_key, size_key, url }))
}

/** What the business sells, off the client row and their onboarding answers: the fields copy-ahead sends. */
export function copyFacts(client, intake) {
  const i = intake || {}
  return {
    client_id: client.id,
    client_name: client.name,
    industry: client.industry || i.industry_trade,
    market: client.market,
    service_area: i.service_area,
    services: i.service_want_more || i.most_profitable_service || i.services_offered,
    offer: i.offer_headline || i.current_offers_guarantees,
    guarantee: i.guarantee,
    price_range: i.typical_price_range,
    why_choose: i.why_people_choose,
    ideal_customer: i.ideal_customer,
    cta_label: i.cta_offering,
    words_to_avoid: i.words_to_avoid,
  }
}

/** A creative's words as a Bot sees them: the first of each, and how many more Meta would mix. */
const wordsFor = (copy) => {
  const c = copy || {}
  if (!clean(c.primary_text)) return null
  const more = textOptionsForPublish(c)
  return { primary_text: clean(c.primary_text), headline: clean(c.headline), description: clean(c.description), options: more ? { primary_texts: more.primary_texts.length, headlines: more.headlines.length, descriptions: more.descriptions.length } : null }
}

const COPY_BLOCKED_HINT = "Copy can't be written automatically; pass primary_texts, headlines and descriptions on publish."

/** Same billing/credit/quota test copy-ahead uses, so ready can flag a blocked write. */
export function copyErrorBlocksRetry(error) {
  const s = String(error ?? '').trim()
  if (!s) return false
  const lower = s.toLowerCase()
  if (lower.startsWith('non-retryable:')) return true
  if (/credit balance|billing|insufficient|quota/.test(lower)) return true
  if (/\b402\b/.test(lower) && /(billing|credit|quota|insufficient|payment)/.test(lower)) return true
  if (/\b429\b/.test(lower) && /(billing|credit|quota|insufficient|payment)/.test(lower)) return true
  return false
}

const copyFieldsForBot = (error) => {
  const blocked = copyErrorBlocksRetry(error)
  return {
    copy_error: clip(error, 200) || null,
    copy_blocked: blocked,
    ...(blocked ? { hint: COPY_BLOCKED_HINT } : {}),
  }
}

/**
 * What is waiting on the drop boards for one client: the clips and statics
 * dropped into the CRM in the last 30 days, not published, not cleared.
 * An entry with held_for_a_person is a static a Bot made that no person has
 * approved yet: it is on the board for the team, and no Bot may use it.
 * Each carries what the door needs to publish it (kept out of what a Bot is
 * shown: see readyForBot).
 */
export async function readyCreatives({ supabase, client, supabaseUrl, now = new Date() }) {
  const since = new Date(now.getTime() - READY_DAYS * 86400000).toISOString()
  const account = actId(client.meta_ad_account_id)
  const [videos, statics, files, published] = await Promise.all([
    supabase.from('ad_videos').select('id, client_id, storage_path, file_name, meta_account_id, meta_video_id, status, thumb_url, about, transcript, copy, copy_error, created_at').eq('client_id', client.id).gte('created_at', since).order('created_at', { ascending: false }),
    supabase.from('saved_ads').select('id, client_id, stamp, hook, badge, offer_amount, offer_detail, subhead, proof, primary_text, headline, description, more_copy, about, season, created_at, dropped_by, copy_error').eq('client_id', client.id).gte('created_at', since).order('created_at', { ascending: false }),
    supabase.from('client_files').select('client_id, storage_path, file_name, file_type, date_uploaded, drop_dismissed_at, drop_note, made_by_bot, bot_approved_at').eq('client_id', client.id).gte('date_uploaded', since),
    supabase.from('published_ads').select('client_id, stamp, video_id').eq('client_id', client.id),
  ])
  for (const r of [videos, statics, files, published]) if (r.error) throw new Error(r.error.message)

  const doneStamps = new Set((published.data || []).map((p) => clean(p.stamp)).filter(Boolean))
  const doneVideos = new Set((published.data || []).map((p) => clean(p.video_id)).filter(Boolean))
  const cleared = new Set()
  const dropped = new Set()
  const pictures = new Map()
  const notes = new Map()
  // A static a Bot handed in (dropActions.js) that no person has approved
  // yet, by its stamp, with the Bot's name.
  const held = new Map()
  for (const f of files.data || []) {
    const path = clean(f.storage_path)
    const m = path.match(STAMP_RE)
    if (m) {
      if (f.drop_dismissed_at) cleared.add(`s:${m[1]}`)
      if (clean(f.made_by_bot) && !f.bot_approved_at) held.set(m[1], clean(f.made_by_bot))
      if (!pictures.has(m[1])) pictures.set(m[1], {})
      pictures.get(m[1])[m[2].toLowerCase()] = bucketUrl(supabaseUrl, path)
      if (clean(f.drop_note) && !notes.has(m[1])) notes.set(m[1], clean(f.drop_note))
    }
    if (clean(f.file_type).startsWith('video/') && !path.startsWith('drive:')) {
      if (f.drop_dismissed_at) cleared.add(`v:${path}`)
      else dropped.add(path)
    }
  }

  const out = []
  for (const v of videos.data || []) {
    // A clip dropped into the CRM, sent to this client's account, ready on
    // Meta's side, not cleared and not published.
    if (v.meta_account_id !== account || !dropped.has(v.storage_path) || cleared.has(`v:${v.storage_path}`)) continue
    if (v.status !== 'ready' || !v.meta_video_id || !v.thumb_url || doneVideos.has(clean(v.meta_video_id))) continue
    const copy = v.copy || {}
    out.push({ creative: `video:${v.id}`, kind: 'video', name: clean(v.file_name) || 'video', about: clean(v.about), dropped: String(v.created_at).slice(0, 10), copy, copy_error: v.copy_error, transcript: clean(v.transcript), ad: { video_id: v.meta_video_id, video_thumb_url: v.thumb_url }, file_url: v.storage_path && !String(v.storage_path).startsWith('drive:') ? bucketUrl(supabaseUrl, v.storage_path) : '', ad_name: adKindName(clean(copy.ad_name) || metaAdName({ hook: clean(copy.headline) || clean(v.file_name).replace(/\.[a-z0-9]+$/i, ''), date: now, kind: AD_KINDS.video }), AD_KINDS.video) })
  }
  for (const s of statics.data || []) {
    const stamp = clean(s.stamp)
    const images = pictures.get(stamp)
    // An editor's drop with its pictures still in the bucket.
    if (!s.dropped_by || !images || doneStamps.has(stamp) || cleared.has(`s:${stamp}`)) continue
    const more = s.more_copy || {}
    const copy = { primary_text: s.primary_text, headline: clean(s.headline) || clean(s.hook), description: s.description, more_primary_texts: more.primary_texts, more_headlines: more.headlines, more_descriptions: more.descriptions }
    out.push({
      creative: `static:${stamp}`,
      kind: 'static',
      name: clean(s.hook) || `static ${stamp}`,
      about: clean(s.about) || notes.get(stamp) || '',
      dropped: String(s.created_at).slice(0, 10),
      copy,
      copy_error: s.copy_error,
      painted: { badge: clean(s.badge), hook: clean(s.hook), offerAmount: clean(s.offer_amount), offerDetail: clean(s.offer_detail), subhead: clean(s.subhead), proof: clean(s.proof) },
      picture: images.feed || images.square || images.story,
      ad: { stamp, images },
      ad_name: metaAdName({ season: s.season, hook: clean(s.hook) || clean(s.headline), date: now, kind: AD_KINDS.static }),
      ...(held.has(stamp) ? { held_for_a_person: held.get(stamp) } : {}),
    })
  }
  return out
}

/** A waiting creative as a Bot is shown it. */
const readyForBot = (r) => ({ creative: r.creative, kind: r.kind, name: r.name, about: r.about || null, dropped: r.dropped, words: wordsFor(r.copy), needs_words: !wordsFor(r.copy), ...copyFieldsForBot(r.copy_error), ...(r.kind === 'static' ? { sizes: Object.keys(r.ad.images), image_urls: imageUrlsFor(r.ad.images) } : {}) })

/** The ad sets a new ad can go into, off meta-publish's own list, as a Bot is shown them. */
export const adSetsForBot = (list) =>
  (list || []).map((a) => ({
    adset_id: String(a.id),
    name: String(a.name || a.id),
    running: Boolean(a.live),
    daily_budget: Number(a.daily_budget) ? Number(a.daily_budget) / 100 : null,
    takes_leads_on: a.objective === 'LEADS_FORM' ? 'a Meta form' : a.objective === 'LEADS_WEBSITE' ? 'the website' : 'the website (traffic)',
  }))

/**
 * The door's three calls about new ads:
 *
 *   ready      { client_id }   what is waiting on the drop boards, with its
 *                              words, and the ad sets it can go into.
 *   static_preview { client_id, static_id }
 *                              one static's pictures and saved words. Read
 *                              only. Does not count as a change.
 *   write_copy { client_id, creative, angle? }
 *                              asks the CRM's copy system for three primary
 *                              texts, headlines and descriptions. Changes
 *                              nothing. So many a day. On a static a Bot
 *                              dropped, only when the client has full Meta
 *                              reins and this key has run_meta_ads.
 *   save_static_copy { client_id, static_id, primary_texts, headlines,
 *                descriptions, why }
 *                              writes the 3/3/3 onto a static. Both gates.
 *   publish    { client_id, adset_id, ads: [{ creative, link?, phone?, primary_text?,
 *                headline?, description?, primary_texts?, headlines?,
 *                descriptions?, cta? }], turn_on?, dry_run? }
 *                              only a key whose hands are on.
 *                              link is an optional https address. Without it
 *                              the ad goes to the client's landing page,
 *                              read live. Never the website on the Meta card.
 *                              No copy fields: the saved 3/3/3 is sent.
 *                              Lists replace that part. One primary_text is
 *                              the old shape and drops the saved extras.
 *
 * key is the bot_keys row; ask(fn, body) calls one of the CRM's own
 * functions and answers { ok, data, error }; post(text) tells the channel.
 * A publish may hand post { text, blocks } so the same one message can
 * show each ad. The sentence stays the text.
 */
export async function publishActions({ supabase, action, body, bot, key, client, ask, post, supabaseUrl, now = new Date() }) {
  if (action === 'static_preview') return staticPreview({ supabase, body, client, supabaseUrl })
  if (action === 'save_static_copy') return saveStaticCopy({ supabase, body, bot, key, client, now })
  if (!client.meta_ad_account_id) return { status: 400, body: { error: `${client.name} has no Meta ad account connected.` } }
  // What a Bot may work with, and what a Bot made that still waits for a
  // person's yes. The second list is only ever named, never used.
  const all = await readyCreatives({ supabase, client, supabaseUrl, now })
  const ready = all.filter((r) => !r.held_for_a_person)
  const heldBack = all.filter((r) => r.held_for_a_person)
  const since = new Date(now.getTime() - 86400000).toISOString()
  const today = async () => {
    const { data, error } = await supabase.from('bot_actions').select('kind, status').eq('bot', bot).gte('created_at', since)
    if (error) throw new Error(error.message)
    return (data || []).filter((r) => r.status !== 'failed')
  }

  if (action === 'ready') {
    const sets = await ask('meta-publish', { action: 'list_adsets', client_id: client.id })
    if (!sets.ok) return { status: 502, body: { error: `The CRM could not read this account's ad sets from Meta: ${clip(sets.error, 300)}` } }
    return {
      status: 200,
      body: {
        client: { id: client.id, name: client.name },
        waiting: ready.map(readyForBot),
        ...(heldBack.length ? { waiting_for_a_person: heldBack.map((r) => ({ creative: r.creative, name: r.name, made_by: r.held_for_a_person, dropped: r.dropped, sizes: Object.keys(r.ad.images), image_urls: imageUrlsFor(r.ad.images) })), waiting_for_a_person_note: metaReinsBlock(key, client) ? HELD : 'A Bot made these and no person has approved them. This key has full Meta reins, so write_copy and save_static_copy can use them. publish still needs approve: true, and only on a static this key dropped.' } : {}),
        ad_sets: adSetsForBot(sets.data?.adsets),
        you_can_act: mayAct(key),
        how: mayAct(key)
          ? 'Publish a waiting creative into a running ad set with publish. It sends the saved words, including every text option, unless you send primary_texts, headlines and descriptions. One primary_text still sends a single primary text. Each waiting item has copy_error and copy_blocked. When copy_blocked is true, copy cannot be written automatically: pass primary_texts, headlines and descriptions on publish. It is created paused; send turn_on: true to switch it on. Publishing never adds a budget.'
          : 'This key can only propose. Propose a note naming the creative and the ad set it should go into.',
      },
    }
  }

  if (action === 'write_copy') {
    let r = ready.find((x) => x.creative === clean(body.creative))
    if (!r) {
      const held = heldBack.find((x) => x.creative === clean(body.creative))
      // Full reins may ask for words before a person approves the static.
      // Every other key still gets the same refusal as before.
      if (held && !metaReinsBlock(key, client)) r = held
      else if (held) return { status: 400, body: { error: HELD } }
    }
    if (!r) return { status: 400, body: { error: 'creative has to be one from the ready action: something still waiting on the drop boards.' } }
    const used = (await today()).filter((a) => a.kind === 'write_copy').length
    if (used >= MAX_COPY_A_DAY) return { status: 429, body: { error: `You have asked the copy system ${MAX_COPY_A_DAY} times in the last day, which is the limit.` } }
    const { data: intake } = await supabase.from('onboarding_intake').select('*').eq('client_id', client.id).maybeSingle()
    const angle = clip(body.angle, 300)
    const out = await ask('ad-copy', {
      mode: 'text_options',
      medium: r.kind === 'video' ? 'video' : 'image',
      emojis: true,
      ...copyFacts(client, intake),
      about: r.about,
      ...(r.kind === 'video' ? { transcript: r.transcript, current: { primaryText: '', headline: '', description: '' } } : { image_url: r.picture, current: { ...r.painted, primaryText: '', headline: '', description: '' } }),
      instruction: angle ? `${INSTRUCTION} The angle to take: ${angle}` : INSTRUCTION,
    })
    if (!out.ok) return { status: 502, body: { error: `The copy system could not write: ${clip(out.error, 300)}` } }
    const words = { primary_texts: three(out.data?.primaryTexts), headlines: three(out.data?.headlines), descriptions: three(out.data?.descriptions) }
    if (!words.primary_texts.length) return { status: 502, body: { error: clip(out.data?.note, 300) || 'The copy system did not return a primary text.' } }
    if (isDryRun(body.dry_run)) {
      return { status: 200, body: { dry_run: true, creative: r.creative, ...words, note: 'Checked and nothing was written.' } }
    }
    const { error } = await supabase.from('bot_actions').insert({ client_id: client.id, bot, kind: 'write_copy', level: r.kind, object_id: r.creative, object_name: clip(r.name, 200), summary: `Asked the copy system for words for the ${r.kind} "${clip(r.name, 120)}"`, why: angle || null, status: 'done' })
    if (error) throw new Error(error.message)
    return { status: 200, body: { creative: r.creative, ...words, note: clip(out.data?.note, 500) || null, asks_left_today: MAX_COPY_A_DAY - used - 1, how: 'Nothing is saved or published. Send the lists with publish as primary_texts, headlines and descriptions. On a static, save_static_copy keeps them when this client has full Meta reins.' } }
  }

  // publish
  if (!mayAct(key)) return { status: 403, body: { error: NOT_ON, you_can_act: false } }
  const limits = handsLimits(key)
  const adsetId = clean(body.adset_id)
  const list = Array.isArray(body.ads) ? body.ads.slice(0, MAX_PUBLISH) : []
  const dry = isDryRun(body.dry_run)
  const approving = body.approve === true
  const statusAsked = clean(body.status).toUpperCase()
  if (statusAsked && statusAsked !== 'ACTIVE' && statusAsked !== 'PAUSED') return { status: 400, body: { error: 'status has to be ACTIVE or PAUSED. Leave it off to keep turn_on.' } }
  // ACTIVE turns the new ad on. PAUSED leaves it paused even if turn_on was
  // also sent. With status left off, turn_on is the old switch.
  const turnOn = statusAsked === 'ACTIVE' ? true : statusAsked === 'PAUSED' ? false : body.turn_on === true
  let approveWhy = null
  if (approving) {
    const why = whyOf(body.why)
    if (why.error) return { status: 400, body: { error: 'why is needed when approve is true, in 500 characters or fewer.' } }
    approveWhy = why.why
  }
  if (!adsetId) return { status: 400, body: { error: 'adset_id is needed: an ad set from the ready action.' } }
  if (!list.length) return { status: 400, body: { error: 'ads is needed: a list of { creative }, up to four.' } }

  const sets = await ask('meta-publish', { action: 'list_adsets', client_id: client.id })
  if (!sets.ok) return { status: 502, body: { error: `The CRM could not read this account's ad sets from Meta: ${clip(sets.error, 300)}` } }
  const adset = (sets.data?.adsets || []).find((a) => String(a.id) === adsetId)
  if (!adset) return { status: 400, body: { error: 'adset_id is not an ad set in this client’s ad account. Use one from the ready action.' } }

  // A form the caller named is used only when both Meta gates are on.
  // Otherwise it is ignored, so a publish cannot sneak a form onto an ad.
  let chosenForm = null
  if (clean(body.lead_form_id) && !metaReinsBlock(key, client)) {
    const found = await formOnPage({ ask, client, formId: clean(body.lead_form_id) })
    if (found.error) return { status: 400, body: { error: found.error } }
    if (adset.objective !== 'LEADS_FORM') return { status: 400, body: { error: 'That ad set does not take a lead form.' } }
    chosenForm = found.form
  }

  // A form ad needs its form. The CRM uses the one the caller named, else
  // the one this ad set, or else this client, last published with.
  let form = null
  if (adset.objective === 'LEADS_FORM') {
    const { data: past, error } = await supabase.from('published_ads').select('adset_id, lead_form_id, lead_form_name, created_at').eq('client_id', client.id).not('lead_form_id', 'is', null).order('created_at', { ascending: false }).limit(40)
    if (error) throw new Error(error.message)
    form = chosenForm
      ? { lead_form_id: chosenForm.id, lead_form_name: chosenForm.name }
      : (past || []).find((p) => String(p.adset_id) === adsetId) || (past || [])[0] || null
    if (!form) return { status: 400, body: { error: 'That ad set takes leads on a Meta form, and the CRM has no form on record for this client. Propose it, and a person publishes the first one.' } }
  }

  // Where each ad sends people, read now from landing_pages. The website
  // on the Meta card is not a stand-in. An ad may pass its own https link.
  // A website ad set can also have stored the landing page it was made for.
  // That is used only when this ad names no link of its own.
  const pages = await readLandingPages(supabase, client.id)
  const storedLink = await storedAdSetLink(supabase, client.id, adsetId)
  const fallback = resolveAdLink(storedLink, pages)
  const websiteCall = adset.objective !== 'LEADS_FORM' && list.some((raw) => (clean(raw?.cta).toUpperCase() || 'LEARN_MORE') === 'CALL_NOW')
  let storedPhone = ''
  if (websiteCall) {
    const [{ data: intake }, { data: ghl }] = await Promise.all([
      supabase.from('onboarding_intake').select('phone_for_ads, contact_phone').eq('client_id', client.id).maybeSingle(),
      supabase.from('ghl_setup').select('main_phone').eq('client_id', client.id).maybeSingle(),
    ])
    storedPhone = storedClientPhone(intake, ghl)
  }

  // A copy ask, a full-EIN read, taking back a proposal, and taking a static off the board are not changes to an account. A failed try still counts.
  const used = (await today()).filter((a) => a.kind !== 'write_copy' && a.kind !== 'read_ein' && a.kind !== 'withdraw_proposal' && a.kind !== 'withdraw_static').length
  let room = limits.max_per_day - used
  const ads = []
  const refused = []
  const picked = new Set()
  for (const raw of list) {
    const id = clean(raw?.creative)
    const open = ready.find((x) => x.creative === id)
    const held = heldBack.find((x) => x.creative === id)
    let r = open
    let approvingThis = false
    if (!r && held) {
      if (!approving) { refused.push({ creative: id, reason: HELD }); continue }
      const gate = metaReinsBlock(key, client)
      if (gate) { refused.push({ creative: id, reason: gate.body.error }); continue }
      if (held.held_for_a_person !== bot) { refused.push({ creative: id, reason: `${held.held_for_a_person} dropped that static. This key can approve only a static it dropped.` }); continue }
      r = held
      approvingThis = true
    }
    if (!r) { refused.push({ creative: id, reason: 'Not something still waiting on the drop boards. Use a creative from the ready action.' }); continue }
    if (picked.has(id)) { refused.push({ creative: id, reason: 'Given twice in one call.' }); continue }
    // Approving writes its own row, then publishing writes another. Both
    // count, so a creative that still needs a yes takes two of the day's changes.
    const cost = approvingThis ? 2 : 1
    if (!dry && room < cost) { refused.push({ creative: id, reason: `You have made ${plural(limits.max_per_day, 'change')} in the last day, which is your limit. Propose the rest.` }); continue }
    const pickedCopy = copyForPublish(raw, r.copy)
    if (pickedCopy.error) { refused.push({ creative: id, reason: pickedCopy.error }); continue }
    const copy = pickedCopy.copy
    if (!clean(copy.primary_text)) { refused.push({ creative: id, reason: 'It has no words yet. Ask for some with write_copy and send the ones you pick.' }); continue }
    const cta = clean(raw?.cta).toUpperCase() || 'LEARN_MORE'
    if (!CTAS.has(cta)) { refused.push({ creative: id, reason: `cta has to be one of ${[...CTAS].join(', ')}.` }); continue }
    // Website CALL_NOW dials a phone. Form ads keep the form id on the button.
    let phone = null
    if (cta === 'CALL_NOW' && adset.objective !== 'LEADS_FORM') {
      const resolvedPhone = resolveCallPhone(raw?.phone, storedPhone)
      if (resolvedPhone.error) { refused.push({ creative: id, reason: resolvedPhone.error }); continue }
      phone = resolvedPhone
    }
    // link is the override. link_url on the call is ignored: that name is
    // what we send to meta-publish, and a Bot must not set it by sneaking
    // it onto the creative.
    const resolved = clean(raw?.link) ? resolveAdLink(raw.link, pages) : fallback
    if (resolved.error) { refused.push({ creative: id, reason: resolved.error }); continue }
    picked.add(id)
    room -= cost
    ads.push({ r, approvingThis, landing: resolved.landing_page, source: resolved.source, phone, ad: { ...r.ad, primary_text: clean(copy.primary_text), headline: clean(copy.headline), description: clean(copy.description), ...(textOptionsForPublish(copy) || {}), ad_name: r.ad_name, cta, link_url: resolved.link, ...(phone ? { phone: phone.e164 } : {}), ...(form ? { lead_form_id: form.lead_form_id, lead_form_name: form.lead_form_name } : {}) } })
  }
  if (!ads.length) {
    if (refused.length && refused.every((r) => r.reason === NO_LANDING_PAGE)) return { status: 400, body: { error: NO_LANDING_PAGE, refused } }
    if (dry && refused.length && refused.every((row) => /phone/i.test(row.reason))) return { status: 400, body: { dry_run: true, ok: false, error: refused[0].reason, refused } }
    if (approving) {
      const gate = metaReinsBlock(key, client)
      if (gate && refused.length && refused.every((r) => r.reason === gate.body.error)) return { status: gate.status, body: { ...gate.body, refused } }
    }
    return { status: 200, body: { published: 0, ads: [], refused, failed: [] } }
  }
  const wentTo = (a) => (a.landing ? `${a.landing.name} (${a.landing.url})` : a.ad.link_url)
  const wouldApprove = ads.filter((a) => a.approvingThis).map((a) => a.r.creative)

  if (!dry && wouldApprove.length) {
    await approveOwnStatics({ supabase, client, bot, stamps: wouldApprove.map((id) => id.replace(/^static:/, '')), why: approveWhy })
  }

  const sent = await ask('meta-publish', { action: 'publish_batch', client_id: client.id, adset_id: adsetId, campaign_id: adset.campaign_id, published_by: bot, ads: ads.map((a) => a.ad), ...(dry ? { dry_run: true } : {}) })
  if (dry) {
    const checks = Array.isArray(sent.data?.checks) ? sent.data.checks : []
    const facebookNotes = [...new Set(checks.map((c) => (c?.fallback === 'facebook_only' ? clean(c.note) || clean(c.placement_note) : '')).filter(Boolean))]
    const plans = checks.map((c) => c?.plan).filter(Boolean)
    const checked = `Meta checked it and nothing was saved. ${ads.map((a) => `${a.r.creative} would go to ${wentTo(a)}`).join(' ')}`
    return { status: sent.ok ? 200 : 502, body: sent.ok ? { dry_run: true, ok: true, would_publish: ads.map((a) => ({ creative: a.r.creative, ad_name: a.ad.ad_name, link: a.ad.link_url, landing_page: a.landing, cta: a.ad.cta, ...(a.phone ? { phone: a.phone.masked, call_to_action: callNowCta(a.phone.tel) } : { call_to_action: { type: a.ad.cta, value: form ? { lead_gen_form_id: form.lead_form_id } : { link: a.ad.link_url } } }) })), ...(wouldApprove.length ? { would_approve: wouldApprove } : {}), landing_page: fallback.landing_page || null, into: String(adset.name || adsetId), refused, ...(facebookNotes.length ? { fallback: 'facebook_only' } : {}), ...(plans.length ? { plan: plans.length === 1 ? plans[0] : plans } : {}), note: [checked, ...facebookNotes].join(' ') } : { dry_run: true, ok: false, error: `It would not publish: ${clip(sent.error, 400)}`, refused } }
  }

  const results = Array.isArray(sent.data?.results) ? sent.data.results : []
  const into = `the ad set "${clip(adset.name || adsetId, 120)}"`
  const published = []
  const failed = []
  for (const [i, a] of ads.entries()) {
    const res = results[i] || {}
    const adId = clean(res.ad_id)
    if (!sent.ok || !res.ok || !adId) {
      const reason = clip(res.error || sent.error || 'Meta did not make the ad.', 300)
      failed.push({ creative: a.r.creative, reason: `It was not published: ${reason}` })
      const { error } = await supabase.from('bot_actions').insert({ client_id: client.id, bot, kind: 'publish', level: 'ad', object_name: clip(a.ad.ad_name, 200), summary: `Tried to publish the ${a.r.kind} "${clip(a.r.name, 120)}" into ${into}`, why: clip(body.why, 500) || null, status: 'failed', result: reason })
      if (error) throw new Error(error.message)
      continue
    }
    // Created paused. Turned on only when asked.
    let on = false
    let onNote = null
    if (turnOn) {
      const t = await ask('meta-manage', { action: 'update', client_id: client.id, level: 'ad', object_id: adId, status: 'ACTIVE' })
      on = t.ok
      if (!t.ok) onNote = `Published, but Meta would not turn it on: ${clip(t.error, 300)}`
    }
    const summary = `Published the ${a.r.kind} "${clip(a.r.name, 120)}" into ${into}${on ? ' and turned it on' : ', paused'}`
    const facebookNote = clean(res.note)
    const placement = {
      ...(Array.isArray(res.images_attached) ? { images_attached: res.images_attached } : {}),
      ...(typeof res.per_placement === 'boolean' ? { per_placement: res.per_placement } : {}),
      ...(res.fallback !== undefined ? { fallback: res.fallback } : {}),
      ...(res.serves ? { serves: res.serves } : {}),
      ...(res.placement_note ? { placement_note: res.placement_note } : {}),
      ...(facebookNote ? { note: facebookNote } : {}),
    }
    const said = [facebookNote, onNote].filter(Boolean).join(' ')
    const { error } = await supabase.from('bot_actions').insert({ client_id: client.id, bot, kind: 'publish', level: 'ad', object_id: adId, object_name: clip(a.ad.ad_name, 200), before: {}, after: { status: on ? 'on' : 'paused', adset_id: adsetId, creative: a.r.creative, link: a.ad.link_url, ...placement }, summary, why: clip(body.why, 500) || null, status: 'done', result: onNote })
    if (error) throw new Error(error.message)
    published.push({ creative: a.r.creative, ad_id: adId, ad_name: a.ad.ad_name, status: on ? 'on' : 'paused', link: a.ad.link_url, landing_page: a.landing, ...placement, ...(said ? { note: said } : {}) })
  }

  if (published.length) {
    try {
      const on = published.filter((p) => p.status === 'on').length
      const summary = `:robot_face: *${bot}* published ${plural(published.length, 'ad')} for *${String(client.name).replace(/[<>&]/g, '')}* on its own: ${on === published.length ? 'on' : on ? `${on} on, ${published.length - on} paused` : 'paused, waiting to be turned on'}.`
      const shown = published.map((p) => {
        const a = ads.find((item) => item.r.creative === p.creative)
        const video = a?.r.kind === 'video'
        return { name: p.ad_name, client: client.name, adset: String(adset.name || adsetId), primaryText: a?.ad.primary_text, headline: a?.ad.headline, imageUrl: video ? a?.r.ad.video_thumb_url : bestImage(a?.r.ad.images) || a?.r.picture, videoUrl: video ? a?.r.file_url : '', video: video, adId: p.ad_id, accountId: client.meta_ad_account_id }
      })
      await post(adCreativeSlack({ summary, ads: shown }))
    } catch {
      // published and written down either way
    }
  }
  const where = ads.every((a) => a.source === 'landing_page' && a.landing)
    ? `Each ad goes to ${wentTo(ads[0])}, this client’s landing page.`
    : `Each ad’s link is named on it.${fallback.landing_page ? ` The landing page is ${fallback.landing_page.name} (${fallback.landing_page.url}).` : ''}`
  const facebookNotes = [...new Set(published.filter((p) => p.fallback === 'facebook_only').map((p) => clean(p.placement_note) || clean(p.note)).filter(Boolean))]
  return { status: 200, body: { published: published.length, ads: published, refused, failed, into: String(adset.name || adsetId), landing_page: fallback.landing_page || null, ...(facebookNotes.length ? { fallback: 'facebook_only' } : {}), note: [`${where} Each ad is in Meta and written down in the CRM, where a person can pause it.`, ...facebookNotes].join(' ') } }
}

async function fileBytes(data) {
  if (!data) return null
  if (data instanceof Uint8Array) return data
  if (typeof data.arrayBuffer === 'function') return new Uint8Array(await data.arrayBuffer())
  return null
}

/** The public URL, or a signed one for about an hour when the bucket is private. */
async function viewUrl({ supabase, supabaseUrl, path }) {
  const pub = bucketUrl(supabaseUrl, path)
  let isPublic = true
  try {
    const info = typeof supabase.storage.getBucket === 'function' ? await supabase.storage.getBucket(FILES_BUCKET) : null
    if (info?.data && info.data.public === false) isPublic = false
  } catch {
    isPublic = true
  }
  if (isPublic) return pub
  try {
    const signed = await supabase.storage.from(FILES_BUCKET).createSignedUrl(path, PREVIEW_SECONDS)
    return String(signed?.data?.signedUrl || signed?.data?.signedURL || '') || pub
  } catch {
    return pub
  }
}

async function pixelsOf(supabase, path) {
  try {
    const got = await supabase.storage.from(FILES_BUCKET).download(path)
    const sniffed = sniffImage(await fileBytes(got?.data))
    return { width: sniffed?.width ?? null, height: sniffed?.height ?? null }
  } catch {
    return { width: null, height: null }
  }
}

function copyForPreview(row) {
  if (!clean(row?.primary_text)) return null
  const lists = optionLists({
    primary_text: row.primary_text,
    headline: row.headline,
    description: row.description,
    more_primary_texts: row.more_copy?.primary_texts,
    more_headlines: row.more_copy?.headlines,
    more_descriptions: row.more_copy?.descriptions,
  })
  return {
    primary_text: clean(row.primary_text),
    headline: clean(row.headline),
    description: clean(row.description),
    primary_texts: lists.primary_texts,
    headlines: lists.headlines,
    descriptions: lists.descriptions,
  }
}

/**
 * static_preview. Read only: the pictures, the saved words, and whether the
 * static is waiting, approved, or published. A paused client is refused.
 * Nothing is written, so it does not count toward the day's changes.
 */
async function staticPreview({ supabase, body, client, supabaseUrl }) {
  if (client.paused_at) return { status: 400, body: { error: `${client.name} is paused, so their statics are not opened from here.` } }
  const wanted = clean(body.static_id).replace(/^static:/, '')
  if (!wanted) return { status: 400, body: { error: 'static_id is needed: the saved ad id, the stamp, or static:<stamp> from ready.' } }
  const { data, error } = await supabase.from('saved_ads').select('id, client_id, stamp, hook, primary_text, headline, description, more_copy').eq('client_id', client.id)
  if (error) throw new Error(error.message)
  const found = (data || []).find((r) => String(r.id) === wanted || String(r.stamp) === wanted)
  if (!found) return { status: 400, body: { error: 'static_id is not a static for this client. Use the id, the stamp, or static:<stamp> from ready.' } }
  const stamp = clean(found.stamp)
  const [{ data: files, error: fileErr }, { data: published, error: pubErr }] = await Promise.all([
    supabase.from('client_files').select('client_id, storage_path, made_by_bot, bot_approved_at, drop_dismissed_at').eq('client_id', client.id),
    supabase.from('published_ads').select('client_id, stamp').eq('client_id', client.id),
  ])
  if (fileErr) throw new Error(fileErr.message)
  if (pubErr) throw new Error(pubErr.message)
  const pictures = (files || []).filter((f) => {
    const m = clean(f.storage_path).match(STAMP_RE)
    return Boolean(m && m[1] === stamp)
  })
  const madeByBot = pictures.some((f) => clean(f.made_by_bot))
  const approved = madeByBot && pictures.length > 0 && pictures.every((f) => f.bot_approved_at)
  const isPublished = (published || []).some((p) => clean(p.stamp) === stamp)
  const state = isPublished ? 'published' : approved ? 'approved' : 'waiting'
  const images = []
  for (const file of pictures) {
    const path = clean(file.storage_path)
    const m = path.match(STAMP_RE)
    const size_key = m ? m[2].toLowerCase() : ''
    const px = await pixelsOf(supabase, path)
    images.push({ shape: IMAGE_SHAPE[size_key] || size_key, size_key, width: px.width, height: px.height, url: await viewUrl({ supabase, supabaseUrl, path }) })
  }
  return {
    status: 200,
    body: {
      static_id: found.id,
      creative: `static:${stamp}`,
      stamp,
      name: clean(found.hook) || `static ${stamp}`,
      state,
      copy: copyForPreview(found),
      images,
      note: 'Read only. Nothing was saved or published.',
    },
  }
}

const copyCount = (n, one, many) => `${n} ${n === 1 ? one : many}`

/**
 * save_static_copy. Both Meta gates, why, the day's limit, and a log row
 * with the previous words so the Team page can put them back. The columns
 * are the ones the publish page writes (saveSavedAdCopy).
 */
async function saveStaticCopy({ supabase, body, bot, key, client, now = new Date() }) {
  const blocked = metaReinsBlock(key, client)
  if (blocked) return blocked
  if (!client.meta_ad_account_id) return { status: 400, body: { error: `${client.name} has no Meta ad account connected.` } }
  const why = whyOf(body.why)
  if (why.error) return { status: 400, body: { error: why.error } }
  const judged = staticCopyToSave(body)
  if (judged.error) return { status: 400, body: { error: judged.error } }
  const wanted = clean(body.static_id).replace(/^static:/, '')
  if (!wanted) return { status: 400, body: { error: 'static_id is needed: the saved ad id, the stamp, or static:<stamp> from ready.' } }
  const { data, error } = await supabase.from('saved_ads').select('id, client_id, stamp, hook, primary_text, headline, description, more_copy').eq('client_id', client.id)
  if (error) throw new Error(error.message)
  const found = (data || []).find((r) => String(r.id) === wanted || String(r.stamp) === wanted)
  if (!found) return { status: 400, body: { error: 'static_id is not a static for this client. Use the id, the stamp, or static:<stamp> from ready.' } }
  const before = staticCopySnapshot(found)
  const after = staticCopySnapshot(judged.row)
  const lists = judged.lists
  const shown = { static_id: found.id, creative: `static:${found.stamp}`, primary_texts: lists.primary_texts, headlines: lists.headlines, descriptions: lists.descriptions }
  if (JSON.stringify(before) === JSON.stringify(after)) return { status: 200, body: { ...shown, unchanged: true, note: 'Those words are already on the static. Nothing was written.' } }
  const since = new Date(now.getTime() - 86400000).toISOString()
  const { data: acts, error: actErr } = await supabase.from('bot_actions').select('kind, status').eq('bot', bot).gte('created_at', since)
  if (actErr) throw new Error(actErr.message)
  const limits = handsLimits(key)
  const used = (acts || []).filter((a) => a.status !== 'failed' && a.kind !== 'write_copy' && a.kind !== 'read_ein' && a.kind !== 'withdraw_proposal' && a.kind !== 'withdraw_static').length
  if (used >= limits.max_per_day) return { status: 400, body: { error: `You have made ${plural(limits.max_per_day, 'change')} in the last day, which is your limit. Propose the rest.` } }
  if (isDryRun(body.dry_run)) {
    return { status: 200, body: { dry_run: true, ...shown, note: 'Checked and nothing was written.' } }
  }
  const upd = await supabase.from('saved_ads').update(judged.row).eq('client_id', client.id).eq('id', found.id)
  if (upd.error) throw new Error(upd.error.message)
  const summary = `Saved ${copyCount(lists.primary_texts.length, 'primary text', 'primary texts')}, ${copyCount(lists.headlines.length, 'headline', 'headlines')} and ${copyCount(lists.descriptions.length, 'description', 'descriptions')} on the static "${clip(found.hook || found.stamp, 120)}"`
  const { error: logErr } = await supabase.from('bot_actions').insert({
    client_id: client.id,
    bot,
    kind: 'save_static_copy',
    level: 'ad',
    object_id: String(found.stamp),
    object_name: clip(found.hook || found.stamp, 200),
    before,
    after: { ...judged.row, static_id: found.id, stamp: String(found.stamp) },
    summary,
    why: why.why,
    status: 'done',
  })
  if (logErr) throw new Error(logErr.message)
  return { status: 200, body: { ...shown, saved: true, changes_left_today: limits.max_per_day - used - 1, note: 'Saved on the static. publish sends these lists when that ad leaves its copy fields off. Nothing was published.' } }
}
