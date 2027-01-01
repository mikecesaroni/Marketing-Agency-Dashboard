// Publish a composited ad straight into a Meta ad account.
//
// This is the Graph API, not the MCP server. mcp.facebook.com/ads is built
// around an interactive OAuth browser login that an Edge Function cannot
// perform; the Graph API takes the System User token directly and is the same
// engine Ads Manager itself drives. See docs/meta-connection.md.
//
// The safety story, and the reason this is a button rather than a chat tool:
//
//   * Everything created here is PAUSED. Campaign, ad set and ad all carry
//     status=PAUSED, so nothing can spend money until a human opens Ads
//     Manager and switches it on. That is Meta's own guidance for automated
//     tooling, and rapid unattended ad creation is one of the patterns that
//     gets accounts flagged. This holds even when the new ad is dropped into
//     an ad set that is already running: the ad set keeps delivering whatever
//     it was delivering, and the new ad sits switched off inside it.
//   * A call creates at most MAX_BATCH_ADS ads, all into one ad set, all from
//     creatives a human composed and saved. It was one ad per call until
//     launching a client meant four statics and three sizes each; what stops
//     this being unattended ad generation is not the count but that every
//     image already exists in the bucket, the objects are all paused, and a
//     person pressed the button. There is no retry loop and no schedule.
//   * The only writes to existing objects are attaching a new ad set to a
//     campaign the caller explicitly picked, attaching a new ad to an ad set
//     the caller explicitly picked, and PAUSING an ad the Ad Doctor flagged.
//     All three are additive or spend-reducing: nothing already in the account
//     changes shape. Pausing is the one modification allowed because it only
//     ever reduces spend and is fully reversible in Ads Manager - and it still
//     happens behind a human click, never on a schedule.
//
// Secrets: META_ACCESS_TOKEN (same System User token the KPI sync uses).
//
// Actions, sent as {"action": "..."} in the body:
//
//   search_locations  {query}                 -> Meta's geo targeting keys
//   list_campaigns    {client_id}             -> existing campaigns, to reuse
//   list_adsets       {client_id, campaign_id}-> existing ad sets, to reuse
//   discover_assets   {client_id}             -> the Page and pixel to use
//   list_lead_forms   {client_id}             -> instant forms on the Page
//   create_lead_form  {client_id, ...}        -> a new instant form
//   publish           {client_id, ...}        -> campaign/adset/creative/ad
//   publish_batch     {client_id, ads:[...]}  -> several ads into ONE ad set
//   pause_ad          {client_id, ad_id}      -> sets one ad to PAUSED
//   upload_media      {client_id, files}      -> media library only. No ad,
//                                              ad set or campaign is made.
//
// Either publish action takes dry_run:true to have Meta check the creative
// payload and save nothing.
//
// An ad may carry primary_texts, headlines and descriptions (up to five each,
// the single fields being the first of each): Meta's multiple text options,
// which Meta mixes per viewer. See textOptionsParams.

import { NO_LANDING_PAGE, resolveAdLink } from '../../../src/lib/landingPages.js'
import {
  DEFAULT_SIZE_ORDER,
  FACEBOOK_FEED_SPEC,
  FACEBOOK_ONLY_NOTE,
  labelFor,
  placementRefusalMessage,
  placementRulePlan,
  publishPlacementReport,
} from '../_shared/adPlacement.js'
import { createCallerGuard } from '../_shared/callerGuard.js'
import { imageBytes, libraryFileName, prepareFiles } from '../_shared/mediaLibrary.js'
import { callNowCta, maskCallPhone, resolveCallPhone, storedClientPhone } from '../_shared/callNowPhone.js'

const META_API_VERSION = 'v21.0'
const GRAPH = `https://graph.facebook.com/${META_API_VERSION}`

// Meta will not create an ad set below this. Well under it is almost always a
// typo — a budget entered in dollars where cents were meant.
const MIN_DAILY_BUDGET_CENTS = 100

// How many creatives one batch may publish. Each one is three image uploads, a
// creative and an ad — roughly eight seconds — and an Edge Function does not
// run forever. Eight is comfortably inside the limit and well past the four or
// five a launch actually needs. Each ad is recorded the moment it exists, so
// even a run that is cut short leaves an accurate trail rather than a mystery.
const MAX_BATCH_ADS = 8

// Meta's cap on text options per part (primary texts, headlines,
// descriptions). Don Air's hand-built ads carry three of each.
const MAX_TEXT_OPTIONS = 5

// A request's list of texts: strings, trimmed, distinct, at most the cap.
const listOf = (v: unknown): string[] => {
  const out: string[] = []
  for (const x of Array.isArray(v) ? v : []) {
    const s = String(x ?? '').trim()
    if (s && !out.includes(s)) out.push(s)
    if (out.length >= MAX_TEXT_OPTIONS) break
  }
  return out
}

// "Select an Instagram account or a Facebook Page to represent your business on
// Instagram." Raised at ad creation when a per-placement creative is used and
// the client has no Instagram identity for the placements the ad set delivers
// to. A plain single-image ad never hits it, which is why it went unnoticed
// until all three sizes went into one ad.
const IG_IDENTITY_SUBCODE = 1772103

type Objective = 'TRAFFIC' | 'LEADS_WEBSITE' | 'LEADS_FORM'

type ObjectiveSpec = {
  // What the CAMPAIGN is created with. Two of the three share OUTCOME_LEADS
  // and differ only at the ad set, which is exactly why these are keyed by an
  // internal name rather than by Meta's objective enum.
  campaign_objective: string
  optimization_goal: string
  billing_event: string
  destination_type?: string
  needs_pixel: boolean
  needs_form: boolean
  label: string
}

// Each objective needs a matching optimisation goal and, depending on where
// the lead lands, a promoted object. Getting this combination wrong is the
// single most common way an ad set create fails, so the valid pairings live
// here rather than being assembled ad hoc at the call site.
const OBJECTIVES: Record<Objective, ObjectiveSpec> = {
  TRAFFIC: {
    campaign_objective: 'OUTCOME_TRAFFIC',
    optimization_goal: 'LANDING_PAGE_VIEWS',
    billing_event: 'IMPRESSIONS',
    needs_pixel: false,
    needs_form: false,
    label: 'Traffic',
  },
  LEADS_WEBSITE: {
    // Optimising against the pixel's Lead event, with the form on the
    // advertiser's own site.
    campaign_objective: 'OUTCOME_LEADS',
    optimization_goal: 'OFFSITE_CONVERSIONS',
    billing_event: 'IMPRESSIONS',
    destination_type: 'WEBSITE',
    needs_pixel: true,
    needs_form: false,
    label: 'Leads (website)',
  },
  LEADS_FORM: {
    // The form opens inside Facebook and Meta prefills what it knows, so
    // there is no landing page and no page load to lose people at. The form
    // itself lives on the Page, not the ad account.
    campaign_objective: 'OUTCOME_LEADS',
    optimization_goal: 'LEAD_GENERATION',
    billing_event: 'IMPRESSIONS',
    destination_type: 'ON_AD',
    needs_pixel: false,
    needs_form: true,
    label: 'Leads (instant form)',
  },
}

// The first deployment sent Meta's raw enum. Nothing has been published with
// it yet, but accepting both costs one lookup and means an older cached bundle
// cannot start failing mid-session.
const OBJECTIVE_ALIASES: Record<string, Objective> = {
  OUTCOME_TRAFFIC: 'TRAFFIC',
  OUTCOME_LEADS: 'LEADS_WEBSITE',
}

/**
 * Reads an existing ad set back into one of the three objectives above.
 *
 * When an ad is published into an ad set that already exists, the objective is
 * not the caller's to choose — it was fixed when the campaign was created, and
 * the ad set's optimisation goal is what actually decides the shape of the
 * creative. An instant-form ad set needs a creative whose button carries a
 * lead_gen_form_id; a traffic ad set needs one that carries a link. Sending
 * the wrong one is a rejected creative, so this reads the truth off the ad set
 * rather than trusting what the form was left set to.
 *
 * LEAD_GENERATION is the goal on an instant-form ad set; ON_AD is the
 * destination that says the form opens inside Facebook. Either one alone is
 * enough to know a form is required.
 */
function adsetObjective(adset: Record<string, any>): Objective {
  const goal = String(adset?.optimization_goal || '').toUpperCase()
  const destination = String(adset?.destination_type || '').toUpperCase()

  if (goal === 'LEAD_GENERATION' || destination === 'ON_AD') return 'LEADS_FORM'
  if (goal === 'OFFSITE_CONVERSIONS') return 'LEADS_WEBSITE'
  return 'TRAFFIC'
}

// Standard fields Meta prefills from the viewer's profile, plus CUSTOM for
// anything asked in the advertiser's own words. Prefilled answers are why an
// instant form converts: most people submit without typing anything.
const STANDARD_QUESTIONS = new Set([
  'FULL_NAME',
  'FIRST_NAME',
  'LAST_NAME',
  'EMAIL',
  'PHONE',
  'STREET_ADDRESS',
  'CITY',
  'STATE',
  'ZIP',
  'POST_CODE',
  'COUNTRY',
  'COMPANY_NAME',
  'JOB_TITLE',
])

// Meta rejects anything outside its own enum, and the wrong one is a rejected
// creative rather than a soft failure.
const CTA_TYPES = new Set([
  // 'Book Now' on the button; the enum keeps its original travel-era name.
  'BOOK_TRAVEL',
  'BOOK_NOW',
  'CALL_NOW',
  'CONTACT_US',
  'DOWNLOAD',
  'GET_OFFER',
  'GET_QUOTE',
  'LEARN_MORE',
  'MESSAGE_PAGE',
  'NO_BUTTON',
  'SHOP_NOW',
  'SIGN_UP',
  'SUBSCRIBE',
])

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    },
  })
}

// Meta's errors are the useful part of this integration — they say exactly
// which field was wrong. Flattening them to "request failed" is how you end up
// guessing, so the message, the subcode and the user-facing title all survive.
class GraphError extends Error {
  detail: Record<string, unknown>
  constructor(message: string, detail: Record<string, unknown>) {
    super(message)
    this.detail = detail
  }
}

function graphError(step: string, body: Record<string, any>, status: number): GraphError {
  const err = body?.error || {}
  const parts = [err.error_user_title, err.error_user_msg || err.message].filter(Boolean)
  const message = parts.length ? parts.join(' — ') : `Meta returned ${status} on ${step}`
  return new GraphError(`${step}: ${message}`, {
    step,
    status,
    code: err.code,
    subcode: err.error_subcode,
    type: err.type,
    trace: err.fbtrace_id,
  })
}

async function graphGet(path: string, params: Record<string, string>, token: string) {
  const url = new URL(`${GRAPH}/${path}`)
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v)
  url.searchParams.set('access_token', token)

  const res = await fetch(url)
  const body = await res.json()
  if (!res.ok) throw graphError(path, body, res.status)
  return body
}

/**
 * Pages this ad account can promote. Best-effort: a failure is an empty list
 * and no sole Page, so discover_assets still returns the creative and
 * me/accounts lists. `sole` is set only when the read completed and held
 * exactly one Page.
 */
async function promotePages(account: string, token: string): Promise<{ pages: { id: string; name: string }[]; sole: string | null }> {
  const pages: { id: string; name: string }[] = []
  let after: string | undefined
  try {
    for (let i = 0; i < 5; i++) {
      const body = await graphGet(
        `${account}/promote_pages`,
        { fields: 'id,name', limit: '100', ...(after ? { after } : {}) },
        token
      )
      for (const row of body?.data || []) {
        const id = String(row?.id || '').trim()
        if (id && !pages.some((p) => p.id === id)) pages.push({ id, name: String(row?.name || '') })
      }
      after = body?.paging?.cursors?.after
      if (!body?.paging?.next || !after) return { pages, sole: pages.length === 1 ? pages[0].id : null }
    }
  } catch {
    return { pages: [], sole: null }
  }
  return { pages, sole: null }
}

// Every create goes through here. Meta's write endpoints take form-encoded
// bodies; nested structures (targeting, object_story_spec) go in as JSON
// strings, which is why objects are stringified rather than flattened.
async function graphPost(
  path: string,
  params: Record<string, unknown>,
  token: string,
  step: string,
  method = 'POST'
) {
  const form = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '') continue
    form.set(k, typeof v === 'object' ? JSON.stringify(v) : String(v))
  }
  form.set('access_token', token)

  const res = await fetch(`${GRAPH}/${path}`, {
    method,
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form,
  })
  const body = await res.json()
  if (!res.ok) throw graphError(step, body, res.status)
  return body
}

/** PNG IHDR or JPEG SOF, so the publish report can name the aspect. */
function imagePixels(bytes: Uint8Array): { width: number | null; height: number | null } {
  if (bytes.length >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    return { width: view.getUint32(16), height: view.getUint32(20) }
  }
  if (bytes.length > 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let i = 2
    while (i + 9 < bytes.length) {
      if (bytes[i] !== 0xff) {
        i += 1
        continue
      }
      const marker = bytes[i + 1]
      if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
        return { width: (bytes[i + 7] << 8) + bytes[i + 8], height: (bytes[i + 5] << 8) + bytes[i + 6] }
      }
      const len = (bytes[i + 2] << 8) + bytes[i + 3]
      if (len < 2) break
      i += 2 + len
    }
  }
  return { width: null, height: null }
}

/**
 * Gets the composited PNG into the ad account and returns its image hash
 * plus the pixel size of the file that was uploaded.
 *
 * The bytes are re-uploaded rather than handed over as a URL. Meta can fetch a
 * picture URL itself, but then the ad's image is a live dependency on the
 * Supabase bucket staying public forever; an image_hash is a copy that lives in
 * the ad account and cannot break later.
 */
async function uploadImage(
  accountId: string,
  imageUrl: string,
  token: string,
  filename = 'ad.png'
): Promise<{ hash: string; width: number | null; height: number | null }> {
  const res = await fetch(imageUrl)
  if (!res.ok) {
    throw new GraphError(
      `Could not read the ad image from storage (${res.status}). The file may have been deleted from the bucket.`,
      { step: 'fetch image', status: res.status, url: imageUrl }
    )
  }
  const bytes = new Uint8Array(await res.arrayBuffer())
  const pixels = imagePixels(bytes)
  const blob = new Blob([bytes], { type: res.headers.get('content-type') || 'image/png' })

  const form = new FormData()
  // The filename is what the Media Library shows, so a sent set is findable
  // by client and date rather than being one more "ad.png".
  form.append('source', blob, filename)
  form.append('access_token', token)

  const upload = await fetch(`${GRAPH}/${accountId}/adimages`, { method: 'POST', body: form })
  const body = await upload.json()
  if (!upload.ok) throw graphError('upload image', body, upload.status)

  // Keyed by the field name the file was sent under, so read the first entry
  // rather than assuming Meta echoes 'source' back.
  const first = Object.values(body?.images || {})[0] as { hash?: string; width?: number; height?: number } | undefined
  if (!first?.hash) {
    throw new GraphError('Meta accepted the image but returned no hash.', { step: 'upload image', body })
  }
  return {
    hash: first.hash,
    width: pixels.width || (Number(first.width) > 0 ? Number(first.width) : null),
    height: pixels.height || (Number(first.height) > 0 ? Number(first.height) : null),
  }
}

/** The same upload, from bytes the caller already has (a base64 picture). */
async function uploadImageBytes(accountId: string, bytes: Uint8Array, token: string, filename: string, mime: string): Promise<string> {
  const blob = new Blob([bytes], { type: mime || 'image/png' })
  const form = new FormData()
  form.append('source', blob, filename)
  form.append('access_token', token)
  const upload = await fetch(`${GRAPH}/${accountId}/adimages`, { method: 'POST', body: form })
  const body = await upload.json()
  if (!upload.ok) throw graphError('upload image', body, upload.status)
  const first = Object.values(body?.images || {})[0] as { hash?: string } | undefined
  if (!first?.hash) throw new GraphError('Meta accepted the image but returned no hash.', { step: 'upload image', body })
  return first.hash
}

/**
 * The public URL of a file in the client-files bucket.
 *
 * Built rather than passed in from the browser, so the only thing the caller
 * names is a storage path. Each segment is encoded because uploaded filenames
 * arrive with spaces and parentheses in them straight off a phone.
 */
function bucketUrl(supabaseUrl: string, storagePath: string): string {
  const encoded = String(storagePath)
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/')
  return `${supabaseUrl}/storage/v1/object/public/client-files/${encoded}`
}

/**
 * Hands Meta a video by URL and lets it fetch the bytes itself.
 *
 * The opposite choice from uploadImage, and deliberately. An image is a few
 * hundred kilobytes, so re-uploading the bytes to get a permanent image_hash
 * is cheap. A video is tens of megabytes: streaming it through this function
 * would mean holding it in memory and would blow the function's wall clock on
 * anything phone-sized. file_url makes it Meta's download, and it only has to
 * work once -- Meta keeps its own copy against the video id afterwards, so the
 * ad does not stay a live dependency on the bucket.
 */
async function uploadVideo(
  accountId: string,
  fileUrl: string,
  name: string,
  token: string
): Promise<string> {
  const body = await graphPost(
    `${accountId}/advideos`,
    { file_url: fileUrl, name },
    token,
    'upload video'
  )
  if (!body?.id) {
    throw new GraphError('Meta accepted the video but returned no id.', {
      step: 'upload video',
      body,
    })
  }
  return String(body.id)
}

/**
 * Where Meta has got to with transcoding, and a thumbnail once there is one.
 *
 * Both matter before an ad can be built: a creative referencing a video that
 * is still processing is refused, and so is one with no thumbnail. Thumbnails
 * do not exist until processing has produced frames, which is why this reads
 * them in the same call as the status rather than at upload time.
 */
async function videoState(videoId: string, token: string) {
  const info = await graphGet(videoId, { fields: 'status' }, token)
  const state = String(info?.status?.video_status || 'processing')

  let thumbUrl = ''
  if (state === 'ready') {
    const thumbs = await graphGet(videoId, { fields: 'thumbnails{uri,is_preferred}' }, token)
    const list = (thumbs?.thumbnails?.data || []) as { uri?: string; is_preferred?: boolean }[]
    // Meta marks one frame preferred; it is a better still than frame zero,
    // which on a phone video is very often a blur.
    thumbUrl = String(list.find((t) => t.is_preferred)?.uri || list[0]?.uri || '')
  }

  return {
    status: state,
    thumb_url: thumbUrl,
    error: state === 'error' ? String(info?.status?.processing_progress ?? 'Meta could not process this video.') : '',
  }
}

// Ad account IDs are stored bare in the CRM; every Graph path wants act_.
function facebookOnlyFailure(err: unknown): GraphError {
  const why = err instanceof Error ? err.message : String(err)
  return new GraphError(`Facebook-only publish did not go through, so nothing was published. ${why}`, {
    step: 'facebook only',
    reason: 'facebook_only_failed',
    ...(err instanceof GraphError ? { detail: err.detail } : {}),
  })
}

function actId(raw: string): string {
  return raw.startsWith('act_') ? raw : `act_${raw}`
}

/**
 * Trades the System User token for a Page token.
 *
 * Lead forms are a Page resource, not an ad account one, and Page endpoints
 * will not take a user-level token.
 *
 * This asks /me/accounts rather than the Page directly, and the difference is
 * the whole feature. Reading access_token off /{page-id} needs
 * pages_read_engagement; this System User token does not have it, so that call
 * fails, the catch below hands back the original token, and Meta then rejects
 * the form call with "(#190) This method must be called with a Page Access
 * Token" — an error about the wrong thing entirely, at a later step, which is
 * exactly how it went unnoticed. /me/accounts needs only pages_show_list, which
 * the token does have, and returns the same access_token for every Page the
 * system user has a role on.
 *
 * The direct read stays as a second attempt: on a setup that does carry
 * pages_read_engagement it works, and on one where the Page is reachable but
 * not enumerable it is the only thing that does.
 */
async function pageToken(pageId: string, token: string): Promise<string> {
  try {
    const owned = await graphGet('me/accounts', { fields: 'id,access_token', limit: '100' }, token)
    const match = (owned?.data || []).find((p: any) => String(p.id) === String(pageId))
    if (match?.access_token) return match.access_token
  } catch {
    // Not fatal on its own — the direct read below may still work.
  }

  try {
    const res = await graphGet(pageId, { fields: 'access_token' }, token)
    return res?.access_token || token
  } catch {
    // Handing back the System User token means the caller fails with #190
    // rather than something that names the Page. Better than refusing outright:
    // some setups do accept it, and a working call beats a pre-emptive no.
    return token
  }
}

/**
 * Turns the CRM's question list into the shape Meta's form builder expects.
 *
 * Standard types are prefilled from the viewer's profile, which is the entire
 * reason an instant form converts — most people submit without typing. A
 * custom question is a real question and costs completions, so the UI keeps
 * them to a minimum.
 */
function buildQuestions(questions: any[]): Record<string, string>[] {
  const built: Record<string, string>[] = []

  for (const q of questions || []) {
    const type = String(q?.type || '').toUpperCase()
    if (STANDARD_QUESTIONS.has(type)) {
      built.push({ type })
    } else if (type === 'CUSTOM' && q?.label) {
      built.push({
        type: 'CUSTOM',
        label: String(q.label),
        // Meta keys the answer by this, and it is what shows up in the CSV
        // export, so it has to be stable and free of punctuation.
        key: String(q.key || q.label)
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '_')
          .replace(/^_+|_+$/g, '')
          .slice(0, 60),
      })
    }
  }

  return built
}

/**
 * The Instagram account this ad account can advertise as, if there is one.
 *
 * Only the per-placement creative needs it, and a client who has never linked
 * an Instagram account is a normal state rather than an error -- that publish
 * falls back to the single default image. So this never throws: an empty
 * string means "no identity", and the caller decides what that costs.
 */
async function instagramId(
  account: string,
  token: string,
  pageId = ''
): Promise<{ id: string; source: '' | 'account' | 'page_backed' }> {
  // The ad account's linked Instagram identity, first. A throw here is the
  // same as "none": the publish still has the Page-backed account to try,
  // and then the Facebook-only path. This lookup must not fail the publish.
  try {
    const found = await graphGet(`${account}/instagram_accounts`, { fields: 'id' }, token)
    const id = String((found?.data || [])[0]?.id || '')
    if (id) return { id, source: 'account' }
  } catch {
    // Fall through to the Page.
  }
  const page = String(pageId || '').trim()
  if (!page) return { id: '', source: '' }
  // A Page can have a Page-backed Instagram account that the ad-account
  // edge does not list. Read it. Do not create one: a POST would make an
  // identity the client did not ask for.
  try {
    const backed = await graphGet(`${page}/page_backed_instagram_accounts`, { fields: 'id' }, token)
    const id = String((backed?.data || [])[0]?.id || '')
    return id ? { id, source: 'page_backed' } : { id: '', source: '' }
  } catch {
    return { id: '', source: '' }
  }
}

/**
 * Pulls a radius into the band Meta accepts.
 *
 * Not a defensive cap. Meta rejects the whole ad set -- "The geographical
 * radius you selected isn't within the specified bounds" -- for anything under
 * ten miles, verified by sweeping a validate-only ad set from 1 to 51 miles
 * against a real city key: 1-9 fail, 10-50 pass, 51 fails. The UI holds the
 * same floor, but a radius can also arrive from the chat or from a saved ad set
 * built before the floor existed, so it is enforced here too, where every
 * request goes through.
 */
const MIN_RADIUS_MILES = 10
const MAX_RADIUS_MILES = 50
const DEFAULT_RADIUS_MILES = 25

function clampRadius(miles: unknown): number {
  const n = Number(miles)
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_RADIUS_MILES
  return Math.min(Math.max(Math.round(n), MIN_RADIUS_MILES), MAX_RADIUS_MILES)
}

/**
 * Builds the targeting spec.
 *
 * Locations arrive as the rows Meta's own geo search returned, so the keys are
 * already the ones the API expects — the shape below is only about sorting them
 * into the right bucket, since cities take a radius and regions and postcodes
 * do not.
 */
function buildTargeting(locations: any[], ageMin?: number, ageMax?: number) {
  const geo: Record<string, unknown[]> = {}

  for (const loc of locations || []) {
    if (loc?.type === 'city') {
      ;(geo.cities ||= []).push({
        key: String(loc.key),
        radius: clampRadius(loc.radius),
        distance_unit: 'mile',
      })
    } else if (loc?.type === 'region') {
      ;(geo.regions ||= []).push({ key: String(loc.key) })
    } else if (loc?.type === 'zip') {
      ;(geo.zips ||= []).push({ key: String(loc.key) })
    } else if (loc?.type === 'country') {
      ;(geo.countries ||= []).push(String(loc.country_code || loc.key))
    }
  }

  // NO location_types. Meta retired the field in September 2026: an ad set
  // that still carries it is refused with #1870194 ("a location targeting
  // option that has been removed"), and the only behaviour left is Meta's
  // default of people living in OR recently in the area. This used to be set
  // to ['home'] after Summit Water Pros got a lead from Sacramento off the
  // "recent" half of that default; the field is gone, so the defence against
  // out-of-area leads is now the radius and the form's qualifying question.
  // Regression guard: scripts/check-targeting.mjs.

  return {
    geo_locations: geo,
    age_min: ageMin ?? 25,
    age_max: ageMax ?? 65,
    // Both feeds and both story surfaces. Left to Meta's own placement
    // selection beyond that: hand-picking placements on a brand new ad set
    // starves the learning phase.
    targeting_automation: { advantage_audience: 0 },
  }
}

/**
 * Which placements each artboard is actually shaped for.
 *
 * The Studio renders every ad at three aspect ratios. One ad holds all of
 * them, and each image is mapped to the placements it fits
 * (placementRulePlan in _shared/adPlacement.js).
 *
 * `feed` is the default rule, so it catches every placement the specific
 * rules do not claim. The 9:16 is two rules that share one image: Stories,
 * then Reels, each with its own priority. A rule that names positions fills
 * only those positions. The publish report uses the same matching as the
 * placement read.
 *
 * Messenger Stories was retired on 27 Oct 2026. WhatsApp Status needs a
 * WhatsApp identity and is not a destination an instant-form lead ad can
 * use. Neither is on the rule: a bad position would fail the creative, and
 * that failure is now a refusal rather than a quiet 4:5.
 */

type CreativeInput = {
  name: string
  pageId: string
  linkUrl: string
  primaryText: string
  headline?: string
  description?: string
  // Meta's multiple text options: the full lists, the single fields above
  // being the first of each. More than one entry somewhere and the creative
  // is built as one Meta mixes per viewer; see textOptionsParams.
  primaryTexts?: string[]
  headlines?: string[]
  descriptions?: string[]
  ctaType: string
  // tel:+E164 for CALL_NOW. Other buttons keep the https link.
  callLink?: string
  spec: ObjectiveSpec
  leadFormId?: string
  // Which Instagram account represents the business on Instagram placements.
  // Only the per-placement shape needs it; see creativeParams.
  instagramUserId?: string
  // No Instagram identity, and the static had a 9:16. The creative uses only
  // the 4:5, on Facebook feed positions. See facebookOnlyParams.
  facebookOnly?: boolean
  // size_key -> image hash, in the ad account.
  hashes: Record<string, string>
  // A video creative instead of images. `thumbUrl` is not optional in
  // practice: Meta refuses a video creative with no thumbnail.
  video?: { id: string; thumbUrl?: string }
}

/**
 * Opting out of Meta's automatic image and text tweaks.
 *
 * The whole point of the Studio is a deliberately composited frame with the
 * copy placed inside the safe area; letting Meta crop it or rewrite the
 * headline undoes that.
 *
 * This used to be one `standard_enhancements` flag. Meta deprecated it, and the
 * deprecation is a hard rejection rather than a warning — every creative sent
 * with it comes back "Creative should not include standard enhancements",
 * which means publishing was failing outright until this changed. The
 * replacement is per-feature, so each tweak we do not want is named.
 */
const NO_ENHANCEMENTS = {
  creative_features_spec: {
    image_touchups: { enroll_status: 'OPT_OUT' },
    text_generation: { enroll_status: 'OPT_OUT' },
    image_brightness_and_contrast: { enroll_status: 'OPT_OUT' },
  },
}

type TextLists = { bodies: string[]; titles: string[]; descs: string[] }

/**
 * The text lists an input carries, or null when it is one of each (the plain
 * shapes below). The single field leads each list so the first option is
 * always the one the CRM shows in its own previews.
 */
function textLists(input: {
  primaryText: string
  headline?: string
  description?: string
  primaryTexts?: string[]
  headlines?: string[]
  descriptions?: string[]
}): TextLists | null {
  const bodies = listOf([input.primaryText, ...(input.primaryTexts || [])])
  const titles = listOf([input.headline, ...(input.headlines || [])])
  const descs = listOf([input.description, ...(input.descriptions || [])])
  if (bodies.length <= 1 && titles.length <= 1 && descs.length <= 1) return null
  return { bodies, titles, descs }
}

/**
 * MULTIPLE TEXT OPTIONS.
 *
 * Don Air's hand-built ads (read off the account 2026-11-10) carry three
 * primary texts, three headlines and three descriptions, and Meta shows each
 * viewer one of each in the combination it expects to work. The shape, read
 * off one of those creatives rather than guessed: the PLAIN creative (the
 * Page, the Instagram identity, and video_data or link_data holding the
 * media and the call to action, with NO message, title or description in
 * it) plus an asset_feed_spec that carries only the three lists and
 * optimization_type DEGREES_OF_FREEDOM, Meta's name for "mix these". The
 * first shape tried put the media, the link and the button in the feed spec
 * the way the placement rules do, and Meta refused it with "The link field
 * is required" (subcode 2061015) for a link ad and a form ad alike.
 *
 * This shape is for a video, and for an image ad with ONE size. An image ad
 * with two or three sizes and text options goes through the placement shape
 * below instead, which carries the lists too: one creative CAN hold both, and
 * the proof is Horizon HVAC's own hand-built ads (read off the account
 * 2026-11-12, "allocate the correct sizes to the correct places on fb and
 * ig"): optimization_type PLACEMENT, one rule per placement group with an
 * image_label, body_label and title_label, and six bodies and three titles
 * every one of which carries the labels of every rule. Until then an image
 * ad with text options went out as its 4:5 alone.
 */
function textOptionsParams(input: CreativeInput, texts: TextLists, hashes: Record<string, string>): Record<string, unknown> {
  const { spec, leadFormId, linkUrl, ctaType } = input
  const as = (list: string[]) => (list.length ? list.map((text) => ({ text })) : undefined)
  // The words, and nothing else: no media, link or button in here.
  const feed = {
    bodies: as(texts.bodies),
    titles: as(texts.titles),
    descriptions: as(texts.descs),
    optimization_type: 'DEGREES_OF_FREEDOM',
  }
  const callToAction = {
    type: ctaType,
    value: spec.needs_form ? { lead_gen_form_id: leadFormId } : { link: buttonLink(input) },
  }
  const story = {
    page_id: input.pageId,
    ...(input.instagramUserId ? { instagram_user_id: input.instagramUserId } : {}),
  }
  if (input.video) {
    return {
      name: input.name,
      object_story_spec: {
        ...story,
        video_data: {
          video_id: input.video.id,
          image_url: input.video.thumbUrl || undefined,
          call_to_action: callToAction,
        },
      },
      asset_feed_spec: feed,
      degrees_of_freedom_spec: NO_ENHANCEMENTS,
    }
  }
  const defaultSize = DEFAULT_SIZE_ORDER.find((k) => hashes[k]) || Object.keys(hashes)[0]
  return {
    name: input.name,
    object_story_spec: {
      ...story,
      link_data: {
        link: linkUrl,
        image_hash: hashes[defaultSize],
        call_to_action: callToAction,
      },
    },
    asset_feed_spec: feed,
    degrees_of_freedom_spec: NO_ENHANCEMENTS,
  }
}

/**
 * Builds the POST body for one ad creative.
 *
 * Two shapes come out of here, and which one depends only on how many sizes
 * were saved (a third, the text options, is above):
 *
 *   * One image — the plain object_story_spec creative. Unchanged from before
 *     this function existed, and the fallback whenever there is nothing to
 *     customise between placements.
 *   * Two or three — asset_feed_spec with one customisation rule per size, so
 *     a single ad serves the right crop to each placement. With text options
 *     the lists ride in the same spec, every body labelled `body`, every
 *     title `title`, every description `desc`, so each rule's one label picks
 *     the whole list and Meta mixes them on every placement (the shape read
 *     off Horizon HVAC's hand-built ads, see textOptionsParams).
 *
 * The copy is the same in both, and in the multi-image shape it is declared
 * once and referenced by label from every rule rather than repeated per rule.
 */
/**
 * One image, the long-proven shape: link_data holds the picture, the words
 * and the button. Text options use the same picture with the lists beside
 * it (DEGREES_OF_FREEDOM), which is how a one-size image already publishes.
 * Neither shape carries placement customization rules.
 */
function singleImageCreative(input: CreativeInput, sizeKey: string): Record<string, unknown> {
  const hashes = { [sizeKey]: input.hashes[sizeKey] }
  const texts = textLists(input)
  if (texts) return textOptionsParams({ ...input, hashes }, texts, hashes)
  const { spec, leadFormId, linkUrl, primaryText, headline, description, ctaType } = input
  return {
    name: input.name,
    object_story_spec: {
      page_id: input.pageId,
      link_data: {
        link: linkUrl,
        message: primaryText,
        name: headline || undefined,
        description: description || undefined,
        image_hash: hashes[sizeKey],
        call_to_action: {
          type: ctaType,
          value: spec.needs_form ? { lead_gen_form_id: leadFormId } : { link: buttonLink(input) },
        },
      },
    },
    degrees_of_freedom_spec: NO_ENHANCEMENTS,
  }
}

/**
 * The 4:5, as a plain single-image creative, for the Facebook-only fallback.
 *
 * A static that also has a 9:16 cannot be a placement creative without an
 * Instagram identity. One customization rule is not enough either: Meta
 * refuses the ad with "Placement customized ads require at least 2 target
 * rules. This ad has 1 target rules." So this path sends no
 * asset_customization_rules. Only the 4:5 is used. The 9:16 is not uploaded
 * and Instagram is not named. The result's plan names Facebook feed
 * placements (FACEBOOK_FEED_SPEC) and the note says the 9:16 was left off.
 */
function facebookOnlyParams(input: CreativeInput): Record<string, unknown> {
  return singleImageCreative({ ...input, instagramUserId: undefined }, 'feed')
}

/** The link on a website button. CALL_NOW dials tel:+E164; every other button keeps the https page. */
function buttonLink(input: { ctaType: string; linkUrl: string; callLink?: string }): string {
  if (input.ctaType === 'CALL_NOW' && input.callLink) return input.callLink
  return input.linkUrl
}

/** Intake phone_for_ads, then contact_phone, then ghl_setup main_phone. Empty when none is usable. */
async function readStoredCallPhone(supabaseUrl: string, dbHeaders: Record<string, string>, clientId: string): Promise<string> {
  let intake: Record<string, unknown> | null = null
  let ghl: Record<string, unknown> | null = null
  try {
    const res = await fetch(
      `${supabaseUrl}/rest/v1/onboarding_intake?select=phone_for_ads,contact_phone&client_id=eq.${encodeURIComponent(clientId)}&limit=1`,
      { headers: dbHeaders }
    )
    if (res.ok) {
      const rows = await res.json().catch(() => null)
      intake = Array.isArray(rows) ? rows[0] || null : null
    }
  } catch {
    intake = null
  }
  try {
    const res = await fetch(
      `${supabaseUrl}/rest/v1/ghl_setup?select=main_phone&client_id=eq.${encodeURIComponent(clientId)}&limit=1`,
      { headers: dbHeaders }
    )
    if (res.ok) {
      const rows = await res.json().catch(() => null)
      ghl = Array.isArray(rows) ? rows[0] || null : null
    }
  } catch {
    ghl = null
  }
  return storedClientPhone(intake, ghl)
}

/** What a dry run and a publish report when the 9:16 was left off. */
function facebookOnlyPlan() {
  return {
    image: '4:5' as const,
    size_key: 'feed' as const,
    placements: FACEBOOK_FEED_SPEC,
    customization_rules: 0,
    left_off: '9:16',
  }
}

function creativeParams(input: CreativeInput): Record<string, unknown> {
  if (input.facebookOnly) return facebookOnlyParams(input)
  const { hashes, spec, leadFormId, linkUrl, primaryText, headline, description, ctaType } = input
  const sizeKeys = Object.keys(hashes)

  // More than one text somewhere, on a video or a one-size image: the
  // creative Meta mixes from. Two or more sizes keep their placements below.
  const texts = textLists(input)
  if (texts && (input.video || sizeKeys.length <= 1)) return textOptionsParams(input, texts, hashes)

  // A VIDEO CREATIVE.
  //
  // video_data rather than link_data, and the copy fields are named
  // differently from every other shape here: the headline is `title` and the
  // description is `link_description`. Sending `name`/`description` as the
  // image path does is not an error -- Meta accepts the creative and silently
  // drops the copy, which is worse.
  //
  // The thumbnail is REQUIRED. Meta generates several once the upload has
  // processed and rejects the creative outright without one, so register_video
  // fetches the preferred frame and stores it against the video.
  if (input.video) {
    return {
      name: input.name,
      object_story_spec: {
        page_id: input.pageId,
        // Same reason as the per-placement image shape: video runs on Reels
        // and Instagram, and Meta will not infer who the business is there.
        ...(input.instagramUserId ? { instagram_user_id: input.instagramUserId } : {}),
        video_data: {
          video_id: input.video.id,
          message: primaryText,
          title: headline || undefined,
          link_description: description || undefined,
          image_url: input.video.thumbUrl || undefined,
          call_to_action: {
            type: ctaType,
            value: spec.needs_form ? { lead_gen_form_id: leadFormId } : { link: buttonLink(input) },
          },
        },
      },
      degrees_of_freedom_spec: NO_ENHANCEMENTS,
    }
  }

  // Single image: the long-proven path, and the one lead-form ads have always
  // published through.
  if (sizeKeys.length <= 1) {
    return {
      name: input.name,
      object_story_spec: {
        page_id: input.pageId,
        link_data: {
          link: linkUrl,
          message: primaryText,
          name: headline || undefined,
          description: description || undefined,
          image_hash: hashes[sizeKeys[0]],
          // The form id on the CTA is what makes this a lead ad: tapping the
          // button opens the form in place instead of following the link.
          call_to_action: {
            type: ctaType,
            value: spec.needs_form ? { lead_gen_form_id: leadFormId } : { link: buttonLink(input) },
          },
        },
      },
      degrees_of_freedom_spec: NO_ENHANCEMENTS,
    }
  }

  const images = sizeKeys.map((key) => ({
    hash: hashes[key],
    adlabels: [{ name: `img_${key}` }],
  }))

  // The words: one of each, or the text options' lists. Every entry of a
  // list carries the same label, which is how one rule picks the whole list.
  // Descriptions are the exception: Meta takes ONE per rule ("Multiple
  // descriptions assets can not be applied to rule #1", subcode 1885878,
  // from the validate_only dry run on 2026-11-12), which is also why
  // Horizon's hand-built ad carries six bodies, three titles and a single
  // description. So the first description goes and the rest stay home.
  const bodies = texts ? texts.bodies : [primaryText]
  const titles = texts ? texts.titles : headline ? [headline] : []
  const descs = texts ? texts.descs.slice(0, 1) : description ? [description] : []
  const labelled = (list: string[], name: string) => list.map((text) => ({ text, adlabels: [{ name }] }))

  // Specific rules first, each with a priority (1 is highest). The default
  // is last: customization_spec present and empty, is_default true, and the
  // highest priority number, which is the lowest priority. Meta's own words:
  // "Default Asset Customization Rule (with lowest priority) with empty
  // customization_spec is required". Omitting the key, filling it in, or
  // leaving the priority off all let the empty spec win every placement,
  // Stories included. Verified shape, with the priority now set.
  const planned = placementRulePlan(sizeKeys)
  const rules = planned.rules.map((rule) => ({
    customization_spec: rule.customization_spec,
    ...(rule.is_default ? { is_default: true } : {}),
    priority: rule.priority,
    image_label: { name: `img_${rule.size_key}` },
    body_label: { name: 'body' },
    title_label: titles.length ? { name: 'title' } : undefined,
    description_label: descs.length ? { name: 'desc' } : undefined,
    link_url_label: { name: 'link' },
  }))

  // Placement customized ads need at least two target rules. One rule is
  // refused ("This ad has 1 target rules"), so collapse to the plain
  // single-image creative before that payload is built.
  if (rules.length < 2) {
    const only = DEFAULT_SIZE_ORDER.find((k) => hashes[k]) || sizeKeys[0]
    return singleImageCreative(input, only)
  }

  return {
    name: input.name,
    // In this shape object_story_spec carries the Page and the Instagram
    // identity and nothing else: the link, copy and image all move into the
    // feed spec, and Meta rejects the creative if they are declared in both
    // places.
    //
    // The Instagram identity is not optional here the way it is on a plain
    // single-image ad. Some of the placements these rules name are on
    // Instagram, and Meta will not infer who the business is there -- without
    // it the AD fails with "Select an Instagram account or a Facebook Page to
    // represent your business on Instagram", after the creative already
    // exists. instagram_user_id is the field; instagram_actor_id is the older
    // spelling and is refused outright now.
    object_story_spec: {
      page_id: input.pageId,
      ...(input.instagramUserId ? { instagram_user_id: input.instagramUserId } : {}),
    },
    asset_feed_spec: {
      ad_formats: ['SINGLE_IMAGE'],
      // Says what these rules ARE. Without it Meta reads any asset_feed_spec
      // as a Dynamic Creative experiment and rejects the ad on objectives
      // Dynamic Creative does not cover -- instant-form leads among them:
      // "The campaign objective is not currently supported by Dynamic
      // Creative" (subcode 1885392). This is not that; it is one ad with the
      // right crop per placement. Verified against the live API: identical
      // payloads pass with PLACEMENT and fail without it.
      optimization_type: 'PLACEMENT',
      images,
      bodies: labelled(bodies, 'body'),
      titles: titles.length ? labelled(titles, 'title') : undefined,
      descriptions: descs.length ? labelled(descs, 'desc') : undefined,
      link_urls: [{ website_url: linkUrl, adlabels: [{ name: 'link' }] }],
      // A link ad names the call-to-action TYPE and lets Meta build the button
      // from the link assets. A form ad cannot: the button's value is the form
      // ID, so the whole call-to-action has to be handed over built.
      //
      // This was onsite_destinations, which is the obvious-looking field and is
      // not for this at all -- it rejected lead_gen_form_id, lead_form_id,
      // form_id, leadgen_form_id and onsite_destination_id alike, which is what
      // "Invalid keys ... in asset_feed_spec[onsite_destinations][0]" meant.
      // call_to_actions is what Meta accepts, unlabelled: adding a
      // call_to_action_label to the rules flips them into targeting rules and
      // it then demands a geolocation on every non-default one. Verified
      // against the live API.
      //
      // The TYPE goes on a form ad as well (2026-11-12). With one of each
      // text a form ad validated without it; with the text options' lists it
      // failed with Meta's blank "Something went wrong", and the one thing
      // Horizon HVAC's hand-built form ad (lists, rules, GET_QUOTE form) has
      // that the refused payload lacked is call_to_action_types beside
      // call_to_actions. Both go, on every image ad.
      call_to_action_types: [ctaType],
      call_to_actions: spec.needs_form
        ? [{ type: ctaType, value: { lead_gen_form_id: leadFormId } }]
        : ctaType === 'CALL_NOW'
          ? [callNowCta(buttonLink(input))]
          : undefined,
      asset_customization_rules: rules,
    },
    degrees_of_freedom_spec: NO_ENHANCEMENTS,
  }
}

type BuildAdInput = {
  account: string
  token: string
  client: Record<string, any>
  spec: ObjectiveSpec
  linkUrl: string
  leadFormId?: string
  ctaType: string
  callLink?: string
  adsetId: string
  instagramUserId?: string
  // size_key -> public bucket URL. One entry publishes a plain creative;
  // several publish one ad that serves the right crop per placement.
  images: Record<string, string>
  // Set instead of `images` to publish a video ad. The id is a Meta AdVideo
  // already registered in THIS ad account -- videos do not travel between
  // accounts, so it is looked up per account by register_video.
  video?: { id: string; thumbUrl?: string }
  primaryText: string
  headline?: string
  description?: string
  // Meta's multiple text options (the full lists); see textOptionsParams.
  primaryTexts?: string[]
  headlines?: string[]
  descriptions?: string[]
  adName?: string
  // Filled in as each object comes into existence, so a failure halfway can
  // report what is already sitting in the account.
  into?: Record<string, string>
  // Ask Meta to check the creative and throw it away rather than save it.
  // Placement asset customization has a fussy payload and the useful feedback
  // comes from Meta itself, so there has to be a way to get that feedback
  // without leaving half-built objects in a client's real ad account.
  dryRun?: boolean
}

/**
 * Images -> creative -> ad, for one ad.
 *
 * Pulled out of the publish action because the batch path needs exactly the
 * same three steps, once per creative, into the same ad set. Everything it
 * touches is passed in: it creates nothing that outlives the ad set it is
 * given, and it never decides which ad set that is.
 */
async function buildAd(input: BuildAdInput) {
  // A video ad uploads nothing here: the video is already in the ad account,
  // put there by register_video, because Meta transcodes asynchronously and
  // that wait does not belong inside a publish.
  let hashes: Record<string, string> = {}
  let measured: Record<string, { hash: string; width: number | null; height: number | null }> = {}
  // A 9:16 with no Instagram identity cannot be assigned. Use only the 4:5
  // and restrict the creative to Facebook feed. Decided before the upload so
  // the 9:16 is never sent to the ad account on this path.
  const given = Object.entries(input.images || {}).filter(([, url]) => Boolean(url))
  const givenKeys = given.map(([key]) => key)
  const facebookOnly = !input.video && !input.instagramUserId && givenKeys.includes('story') && givenKeys.length > 1
  if (facebookOnly && !givenKeys.includes('feed')) {
    throw new GraphError(
      'No Instagram account is linked, and there is no 4:5 feed image to publish on Facebook. The 9:16 was not used. Nothing was published.',
      { step: 'facebook only', reason: 'needs_instagram' }
    )
  }
  const images = facebookOnly ? { feed: String((input.images || {}).feed || '') } : input.images
  if (!input.video) {
    const entries = Object.entries(images || {}).filter(([, url]) => Boolean(url))
    if (entries.length === 0) {
      throw new GraphError('No ad image was given to publish.', { step: 'upload image' })
    }

    // In parallel: three artboards is three round trips to Meta, and they do not
    // depend on each other. Sequentially this is the slowest part of a publish.
    const uploaded = await Promise.all(
      entries.map(async ([key, url]) => [key, await uploadImage(input.account, url, input.token)] as const)
    )
    measured = Object.fromEntries(uploaded)
    hashes = Object.fromEntries(uploaded.map(([key, image]) => [key, image.hash]))
    if (input.into) input.into.image_hash = uploaded[0][1].hash
  } else {
    // Meta requires a thumbnail on a video creative and says so with subcode
    // 1443226 after the request has already gone out. Verified against the
    // live API: the identical creative validates with image_url and is refused
    // without it. Failing here instead means the message names the fix.
    if (!input.video.thumbUrl) {
      throw new GraphError(
        'That video has no cover frame yet, and Meta will not take a video ad without one. Re-check the video in the publish panel — Meta usually has thumbnails within a minute of finishing the upload.',
        { step: 'video thumbnail', video_id: input.video.id }
      )
    }
    if (input.into) input.into.video_id = input.video.id
  }

  const texts = textLists(input)
  const params = creativeParams({
    name: `${input.adName || input.client.name} — creative`,
    pageId: input.client.meta_page_id,
    linkUrl: input.linkUrl,
    primaryText: input.primaryText,
    headline: input.headline,
    description: input.description,
    primaryTexts: input.primaryTexts,
    headlines: input.headlines,
    descriptions: input.descriptions,
    ctaType: input.ctaType,
    callLink: input.callLink,
    spec: input.spec,
    leadFormId: input.leadFormId,
    instagramUserId: input.instagramUserId,
    facebookOnly,
    hashes,
    video: input.video,
  })

  const facebookNote = facebookOnly
    ? {
        fallback: 'facebook_only' as const,
        needs_instagram: false,
        per_placement: false,
        note: FACEBOOK_ONLY_NOTE,
        placement_note: FACEBOOK_ONLY_NOTE,
        plan: facebookOnlyPlan(),
      }
    : null

  // A dry run stops here: Meta validates the creative and saves nothing, so
  // there is no ad to create and nothing to clean up afterwards.
  if (input.dryRun) {
    await graphPost(
      `${input.account}/adcreatives`,
      { ...params, execution_options: ['validate_only'] },
      input.token,
      'validate creative'
    )
    return {
      creative_id: '',
      ad_id: '',
      image_hashes: hashes,
      sizes: Object.keys(hashes),
      video_id: input.video?.id || '',
      validated: params,
      ...(facebookNote || {}),
    }
  }

  let creative: Record<string, any>
  try {
    creative = await graphPost(
      `${input.account}/adcreatives`,
      params,
      input.token,
      'create creative'
    )
  } catch (err) {
    // Facebook-only is already the restricted creative. A failure here is
    // reported. It is not turned into a plain 4:5 that would also serve
    // Stories and Instagram.
    if (facebookOnly) throw facebookOnlyFailure(err)
    // A static with a 4:5 and a 9:16 does not quietly become the 4:5. The
    // placement creative has to be the one that is created, or this ad is
    // refused and the reason is named.
    if (!input.video && Object.keys(hashes).length > 1) {
      const why = err instanceof Error ? err.message : String(err)
      throw new GraphError(placementRefusalMessage(Object.keys(hashes), why), {
        step: 'create creative',
        reason: 'placement_creative_failed',
        ...(err instanceof GraphError ? { detail: err.detail } : {}),
      })
    }
    throw err
  }
  if (input.into) input.into.creative_id = creative.id

  const adParams = (creativeId: string) => ({
    name: input.adName || `${input.client.name} — ${new Date().toISOString().slice(0, 10)}`,
    adset_id: input.adsetId,
    creative: { creative_id: creativeId },
    // Never anything but PAUSED, including into an ad set that is already
    // running. The ad set keeps delivering what it was delivering; this ad
    // sits switched off inside it until a human turns it on.
    status: 'PAUSED',
  })

  let ad: Record<string, any>
  let fellBack = false
  try {
    ad = await graphPost(`${input.account}/ads`, adParams(creative.id), input.token, 'create ad')
  } catch (err) {
    // The Facebook-only creative already excludes Instagram. If the ad still
    // fails, delete the creative this call just made and say so. Do not
    // publish the 4:5 on every placement instead.
    if (facebookOnly) {
      await graphPost(String(creative.id), {}, input.token, 'discard creative', 'DELETE').catch(() => {})
      throw facebookOnlyFailure(err)
    }
    // A per-placement creative needs an Instagram identity to represent the
    // business wherever the ad set delivers to Instagram, and Meta will not
    // infer one the way it does for a plain single-image ad. Where the client
    // has no Instagram account linked, this is the error — and it arrives at
    // the AD step, after a perfectly valid creative already exists.
    //
    // A static that has more than one size is refused here. Publishing the
    // 4:5 alone used to be the fallback, and Stories then showed that 4:5
    // padded. The unused creative is deleted so it does not pile up.
    const igIdentity =
      err instanceof GraphError && Number((err.detail as any)?.subcode) === IG_IDENTITY_SUBCODE
    if (!input.video && Object.keys(hashes).length > 1) {
      await graphPost(String(creative.id), {}, input.token, 'discard creative', 'DELETE').catch(() => {})
      const why = igIdentity
        ? 'No Instagram account is linked, and Stories and Reels need one before a 9:16 can be assigned.'
        : err instanceof Error
          ? err.message
          : String(err)
      throw new GraphError(placementRefusalMessage(Object.keys(hashes), why), {
        step: 'create ad',
        reason: igIdentity ? 'needs_instagram' : 'placement_creative_failed',
        ...(err instanceof GraphError ? { detail: err.detail } : {}),
      })
    }
    if (!igIdentity || !texts) throw err

    // The plain shape: one size (or the video) and one of each text. The text
    // options go with the crops, and the result says so.
    const only = DEFAULT_SIZE_ORDER.find((k) => hashes[k]) || Object.keys(hashes)[0]
    const fallback = creativeParams({
      name: `${input.adName || input.client.name} — creative`,
      pageId: input.client.meta_page_id,
      linkUrl: input.linkUrl,
      primaryText: input.primaryText,
      headline: input.headline,
      description: input.description,
      ctaType: input.ctaType,
      callLink: input.callLink,
      spec: input.spec,
      leadFormId: input.leadFormId,
      instagramUserId: input.instagramUserId,
      hashes: input.video ? {} : { [only]: hashes[only] },
      video: input.video,
    })

    const plain = await graphPost(
      `${input.account}/adcreatives`,
      fallback,
      input.token,
      'create creative'
    )
    ad = await graphPost(`${input.account}/ads`, adParams(plain.id), input.token, 'create ad')

    // The per-placement creative was never attached to anything and never will
    // be. Deleting it is safe in a way deleting campaigns and ad sets is not:
    // this call made it seconds ago, no ad references it, so nothing live can
    // come down with it. Left alone it would pile up one orphan per publish.
    await graphPost(String(creative.id), {}, input.token, 'discard creative', 'DELETE').catch(
      () => {}
    )

    creative = plain
    fellBack = true
    if (input.into) input.into.creative_id = plain.id
  }

  if (input.into) input.into.ad_id = ad.id

  // What the ad ACTUALLY carries, which after a fallback is one size, not
  // three. This is what gets recorded, so it has to be the truth. Text
  // options no longer cost the crops: every size goes, with the lists on
  // each (creativeParams). A multi-size ad that cannot be built never
  // reaches here: it is refused above, and the 4:5 is not used alone.
  const sizes = (fellBack ? [DEFAULT_SIZE_ORDER.find((k) => hashes[k]) as string] : Object.keys(hashes)).filter(Boolean)
  const imagesAttached = sizes.map((key) => {
    const image = measured[key]
    const labeled = labelFor(key, image?.width, image?.height)
    return {
      hash: hashes[key],
      width: image?.width ?? null,
      height: image?.height ?? null,
      aspect_ratio: labeled.aspect_ratio,
      label: labeled.label,
      size_key: key,
    }
  })
  const placement = facebookOnly
    ? {
        placement_note: FACEBOOK_ONLY_NOTE,
        serves: {
          story: null,
          reels: null,
          feed: imagesAttached[0]
            ? { hash: imagesAttached[0].hash, label: imagesAttached[0].label, size_key: 'feed' }
            : null,
        },
      }
    : imagesAttached.length
      ? publishPlacementReport(sizes, imagesAttached)
      : { placement_note: null as string | null, serves: null as Record<string, unknown> | null }

  return {
    creative_id: creative.id as string,
    ad_id: ad.id as string,
    image_hashes: hashes,
    sizes,
    per_placement: facebookOnly ? false : Object.keys(hashes).length > 1 && !fellBack,
    needs_instagram: facebookOnly ? false : fellBack,
    fallback: facebookOnly ? 'facebook_only' : fellBack ? 'needs_instagram' : null,
    note: facebookOnly ? FACEBOOK_ONLY_NOTE : null,
    placement_note: facebookOnly ? FACEBOOK_ONLY_NOTE : placement.placement_note,
    plan: facebookOnly ? facebookOnlyPlan() : null,
    images_attached: imagesAttached,
    serves: placement.serves,
    text_options: Boolean(texts) && !fellBack,
    validated: undefined as Record<string, unknown> | undefined,
  }
}

// ---------------------------------------------------------------------------

// Who may call this: the CRM itself, or somebody on the team who is signed
// in. Nobody else (../_shared/callerGuard.js has the reasons).
const callerCheck = createCallerGuard({ env: (name: string) => Deno.env.get(name) || '' })

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return json({}, 200)

  // Before anything is read or done: this function acts with a token that
  // reaches every client's ad account.
  const caller = await callerCheck(req)
  if (!caller.ok) return json({ error: caller.error, reason: caller.reason, ...(caller.auth_status ? { auth_status: caller.auth_status } : {}) }, caller.status)

  const token = Deno.env.get('META_ACCESS_TOKEN')
  if (!token) {
    return json(
      {
        error:
          'META_ACCESS_TOKEN is not set on this project. Add it under Project Settings > Edge Functions > Secrets. See docs/meta-connection.md.',
      },
      500
    )
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL')!
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  const dbHeaders = {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
    'Content-Type': 'application/json',
  }

  let body: Record<string, any>
  try {
    body = await req.json()
  } catch {
    return json({ error: 'Expected a JSON body.' }, 400)
  }

  const action = body.action || 'publish'

  // Tracks what exists in the ad account as the publish chain progresses. If a
  // later step fails, these come back with the error: everything is PAUSED and
  // therefore harmless, but the user still needs to know a half-built campaign
  // is sitting in Ads Manager rather than discovering it next week.
  const created: Record<string, string> = {}

  try {
    // -----------------------------------------------------------------------
    // Geo search. Feeds the location picker: Meta will only target keys it
    // issued itself, so the picker cannot be a free-text box.
    // -----------------------------------------------------------------------
    if (action === 'search_locations') {
      const query = String(body.query || '').trim()
      if (query.length < 2) return json({ locations: [] })

      const found = await graphGet(
        'search',
        {
          type: 'adgeolocation',
          location_types: JSON.stringify(['city', 'region', 'zip']),
          q: query,
          limit: '25',
        },
        token
      )

      const locations = (found.data || []).map((row: any) => ({
        key: row.key,
        type: row.type,
        name: row.name,
        region: row.region || '',
        country_code: row.country_code || '',
        country_name: row.country_name || '',
        // What the picker shows: "Rochester, New York, United States".
        label: [row.name, row.region, row.country_name].filter(Boolean).join(', '),
      }))

      return json({ locations })
    }

    // Every remaining action is scoped to one client.
    const clientId = body.client_id
    if (!clientId) return json({ error: 'client_id is required.' }, 400)

    const clientRes = await fetch(
      `${supabaseUrl}/rest/v1/clients?select=id,name,paused_at,meta_ad_account_id,meta_page_id,meta_pixel_id,website_url,privacy_policy_url&id=eq.${encodeURIComponent(clientId)}`,
      { headers: dbHeaders }
    )
    const client = (await clientRes.json())?.[0]
    if (!client) return json({ error: 'That client was not found.' }, 404)
    if (!client.meta_ad_account_id) {
      return json(
        { error: `${client.name} has no Meta ad account connected. Set one on the client page first.` },
        400
      )
    }

    const account = actId(client.meta_ad_account_id)

    // -----------------------------------------------------------------------
    // VIDEO. Registering an uploaded file with the client's ad account, and
    // reporting where Meta has got to with transcoding it.
    //
    // Split from publishing on purpose. Meta transcodes asynchronously and a
    // phone-shot clip can take a minute or more; making a publish wait on that
    // would put the slowest, least predictable step inside the one action the
    // user is watching. Registering at upload time means the wait happens
    // while they are still writing the copy, and by the time they publish the
    // video is a plain id.
    //
    // Videos belong to ONE ad account. The same file used for two clients is
    // two Meta videos, which is why ad_videos is keyed on (storage_path,
    // meta_account_id) rather than on the file alone.
    // -----------------------------------------------------------------------
    if (action === 'register_video' || action === 'video_status') {
      const storagePath = String(body.storage_path || '').trim()

      // Already registered? Then this is a status poll, whichever action was
      // asked for -- re-uploading a file Meta already has would duplicate it
      // in the account and orphan the first copy.
      const lookup = await fetch(
        `${supabaseUrl}/rest/v1/ad_videos?select=*&meta_account_id=eq.${encodeURIComponent(account)}` +
          (body.meta_video_id
            ? `&meta_video_id=eq.${encodeURIComponent(String(body.meta_video_id))}`
            : `&storage_path=eq.${encodeURIComponent(storagePath)}`),
        { headers: dbHeaders }
      )
      const existing = (await lookup.json())?.[0]

      if (action === 'video_status' && !existing) {
        return json({ error: 'That video has not been sent to Meta yet.' }, 404)
      }

      let videoId = existing?.meta_video_id || ''

      if (!videoId) {
        if (!storagePath) return json({ error: 'storage_path is required.' }, 400)
        const fileUrl = bucketUrl(supabaseUrl, storagePath)
        const fileName = String(body.file_name || storagePath.split('/').pop() || 'video')
        videoId = await uploadVideo(account, fileUrl, `${client.name} — ${fileName}`, token)

        await fetch(`${supabaseUrl}/rest/v1/ad_videos?on_conflict=storage_path,meta_account_id`, {
          method: 'POST',
          headers: { ...dbHeaders, Prefer: 'resolution=merge-duplicates,return=minimal' },
          body: JSON.stringify({
            client_id: client.id,
            storage_path: storagePath,
            file_name: fileName,
            meta_account_id: account,
            meta_video_id: videoId,
            status: 'processing',
            error: null,
          }),
        })
      }

      const state = await videoState(videoId, token)

      // Written back so the library can show the state without asking Meta
      // again on every render, and so a ready video survives a page reload.
      await fetch(
        `${supabaseUrl}/rest/v1/ad_videos?meta_video_id=eq.${encodeURIComponent(videoId)}` +
          `&meta_account_id=eq.${encodeURIComponent(account)}`,
        {
          method: 'PATCH',
          headers: { ...dbHeaders, Prefer: 'return=minimal' },
          body: JSON.stringify({
            status: state.status,
            thumb_url: state.thumb_url || null,
            error: state.error || null,
            updated_at: new Date().toISOString(),
          }),
        }
      )

      return json({
        meta_video_id: videoId,
        meta_account_id: account,
        storage_path: storagePath || existing?.storage_path || '',
        ...state,
      })
    }

    // -----------------------------------------------------------------------
    // Existing campaigns, so a second ad can join the first one's campaign
    // rather than littering the account with a campaign per creative.
    // -----------------------------------------------------------------------
    if (action === 'list_campaigns') {
      // The budget fields matter: a campaign running campaign-budget
      // optimisation owns the budget itself and rejects an ad set that brings
      // its own. Better to grey it out in the picker than to fail on publish.
      const found = await graphGet(
        `${account}/campaigns`,
        {
          fields: 'id,name,objective,status,effective_status,daily_budget,lifetime_budget',
          limit: '50',
        },
        token
      )
      const campaigns = (found.data || []).map((c: any) => ({
        ...c,
        campaign_budget: Boolean(c.daily_budget || c.lifetime_budget),
      }))
      return json({ campaigns })
    }

    // -----------------------------------------------------------------------
    // Existing ad sets, so a new creative can be dropped into one that is
    // already built — the same ad set the chat made, or a live one that is to
    // be tested against a second image.
    //
    // Scoped to a campaign when one is given. An ad set belongs to exactly one
    // campaign, so picking the campaign first is what makes the list short
    // enough to read.
    // -----------------------------------------------------------------------
    if (action === 'list_adsets') {
      const campaignId = String(body.campaign_id || '').trim()

      const found = await graphGet(
        campaignId ? `${campaignId}/adsets` : `${account}/adsets`,
        {
          // optimization_goal and destination_type are what decide whether the
          // creative needs a lead form; daily_budget and status are what the
          // picker shows so nobody drops an ad into a live $200/day ad set by
          // accident.
          fields:
            'id,name,status,effective_status,account_id,campaign_id,daily_budget,lifetime_budget,optimization_goal,destination_type',
          limit: '100',
        },
        token
      )

      const adsets = (found.data || [])
        // campaign_id arrives in the request, and the token can see every
        // client's account. Filtering by the account this client is actually
        // connected to means a campaign ID from somewhere else lists nothing
        // rather than another client's ad sets.
        .filter((a: any) => actId(String(a.account_id || '')) === account)
        .map((a: any) => ({
          ...a,
          // Read back the same way publish will read it, so the picker and the
          // publish cannot disagree about what kind of ad set this is.
          objective: adsetObjective(a),
          // Live means the new ad lands next to ads that are already spending.
          // Worth saying out loud in the picker.
          live: String(a.effective_status || a.status || '').toUpperCase() === 'ACTIVE',
        }))

      return json({ adsets })
    }

    // -----------------------------------------------------------------------
    // Asset discovery. The token can already see which Page and pixel belong
    // to this ad account, so there is no reason to make anyone copy IDs out of
    // Business Settings by hand.
    // -----------------------------------------------------------------------
    if (action === 'discover_assets') {
      const pages = new Map<string, { id: string; name: string; ads_using: number }>()

      // The strongest signal by far: the Page this account's existing ads
      // already post as. Whatever Business Settings says is assignable, THIS is
      // what the client actually advertises with.
      try {
        const creatives = await graphGet(
          `${account}/adcreatives`,
          { fields: 'object_story_spec{page_id}', limit: '100' },
          token
        )
        for (const c of creatives.data || []) {
          const id = c?.object_story_spec?.page_id
          if (!id) continue
          const seen = pages.get(id)
          pages.set(id, { id, name: '', ads_using: (seen?.ads_using || 0) + 1 })
        }
      } catch {
        // A brand new account has no creatives to learn from. Not an error —
        // the fallback below still finds assignable Pages.
      }

      // Pages this ad account itself can promote. Exactly one is a pick.
      // A failure leaves the lists above and below to do the work.
      let solePromote: string | null = null
      let promoteList: { id: string; name: string }[] = []
      try {
        const promoted = await promotePages(account, token)
        solePromote = promoted.sole
        promoteList = promoted.pages
        for (const p of promoted.pages) {
          const seen = pages.get(p.id)
          if (seen) {
            if (!seen.name && p.name) seen.name = p.name
          } else {
            pages.set(p.id, { id: p.id, name: p.name, ads_using: 0 })
          }
        }
      } catch {
        solePromote = null
      }

      // Everything the token can manage, so a client with no ads yet still has
      // something to pick from.
      try {
        const owned = await graphGet('me/accounts', { fields: 'id,name', limit: '100' }, token)
        for (const p of owned.data || []) {
          if (!pages.has(p.id)) pages.set(p.id, { id: p.id, name: p.name || '', ads_using: 0 })
        }
      } catch {
        // Some system user tokens cannot enumerate Pages this way. The
        // creative-derived list above is the one that matters.
      }

      // Fill in names for anything discovered from a creative, which only
      // carries the bare ID.
      for (const page of pages.values()) {
        if (page.name) continue
        try {
          const detail = await graphGet(page.id, { fields: 'name' }, token)
          page.name = detail?.name || ''
        } catch {
          // A Page the token can advertise for but not read is still usable.
        }
      }

      let pixels: { id: string; name: string }[] = []
      try {
        const found = await graphGet(`${account}/adspixels`, { fields: 'id,name', limit: '25' }, token)
        pixels = (found.data || []).map((x: any) => ({ id: x.id, name: x.name || '' }))
      } catch {
        // No pixel is a normal state, and only the website-lead objective
        // needs one.
      }

      // Most-used Page first: that is the suggestion, and the count is what
      // justifies it to whoever is looking at the screen. With no ad using a
      // Page, the only promote_page is the pick. The first row of a long list
      // is not.
      const ranked = [...pages.values()].sort((a, b) => b.ads_using - a.ads_using)
      const used = ranked.find((p) => p.ads_using > 0)

      return json({
        pages: ranked,
        promote_pages: promoteList,
        pixels,
        suggested_page_id: used?.id || solePromote || null,
        suggested_pixel_id: pixels.length === 1 ? pixels[0].id : null,
      })
    }

    // -----------------------------------------------------------------------
    // Instant forms. Both of these are Page operations, not ad account ones,
    // which is why they take a Page token.
    // -----------------------------------------------------------------------
    if (action === 'list_lead_forms' || action === 'create_lead_form') {
      if (!client.meta_page_id) {
        return json(
          {
            error: `${client.name} has no Facebook Page ID set. Instant forms live on the Page, so there is nowhere to put one yet.`,
          },
          400
        )
      }

      const pToken = await pageToken(client.meta_page_id, token)

      if (action === 'list_lead_forms') {
        // leads_count is the reason to reuse a form rather than make a new one
        // per ad: a form owns its leads, and five near-identical forms means
        // five places to go looking for them.
        const found = await graphGet(
          `${client.meta_page_id}/leadgen_forms`,
          { fields: 'id,name,status,leads_count,created_time', limit: '50' },
          pToken
        )
        return json({ forms: found.data || [] })
      }

      const questions = buildQuestions(body.questions)
      if (questions.length === 0) {
        return json({ error: 'A form needs at least one question.' }, 400)
      }

      const privacyUrl = body.privacy_policy_url || client.privacy_policy_url
      if (!privacyUrl) {
        return json(
          {
            error: `Meta requires a privacy policy URL on every instant form. Add one for ${client.name} on their Meta card, or type one on the form.`,
          },
          400
        )
      }

      const form = await graphPost(
        `${client.meta_page_id}/leadgen_forms`,
        {
          name: body.form_name || `${client.name} — enquiries`,
          questions,
          privacy_policy: { url: privacyUrl, link_text: 'Privacy Policy' },
          // Where the thank-you screen's button goes. Meta wants somewhere to
          // send people after they submit; the client's own site is the
          // natural answer, and the privacy page is a valid fallback.
          follow_up_action_url: body.follow_up_url || client.website_url || privacyUrl,
          locale: 'EN_US',
          // The form is only reachable from the ad, so there is no reason to
          // hide it from people the ad was not targeted at.
          block_display_for_non_targeted_viewer: false,
          // THE THANK-YOU PAGE, WHICH HAS NEVER WORKED UNTIL NOW.
          //
          // Meta answers (#100) "Button text is missing for Thank You Page"
          // when button_type is VIEW_WEBSITE and button_text is absent -- and
          // it was absent, so every create with a thank-you message failed.
          // LeadFormPicker prefills one, so that was every create from the
          // CRM. Found by calling this for real rather than reading it.
          //
          // And the button only appears when there is somewhere worth going.
          // The old fallback chain ended at the privacy policy, which means a
          // homeowner who has just asked for a quote gets offered a privacy
          // notice. Meta accepts button_type NONE (verified against the live
          // API alongside the two other shapes), so with no website the form
          // just says thank you.
          ...(body.thank_you_message
            ? {
                thank_you_page: (() => {
                  const site = String(body.follow_up_url || client.website_url || '').trim()
                  return {
                    title: 'Thanks — we got it',
                    body: body.thank_you_message,
                    ...(site
                      ? {
                          button_type: 'VIEW_WEBSITE',
                          button_text: 'Visit our website',
                          website_url: site,
                        }
                      : { button_type: 'NONE' }),
                  }
                })(),
              }
            : {}),
        },
        pToken,
        'create instant form'
      )

      return json({ ok: true, form_id: form.id, name: body.form_name || null })
    }

    // -----------------------------------------------------------------------
    // MEDIA LIBRARY. Pictures and one or more videos go into the ad account's
    // media library. No campaign, ad set, creative or ad is created. The Bot
    // door and the client page both come here. The token and the ad account
    // are the ones this function already uses.
    //
    //   { action: 'upload_media', client_id, files, dry_run? }
    //
    // actor is the Bot's name, and it is recorded only when the CRM itself
    // is calling. A signed-in person cannot set it.
    // -----------------------------------------------------------------------
    if (action === 'upload_media') {
      if (client.paused_at) {
        return json({ error: `${client.name} is paused, so nothing is uploaded. A paused client is left alone.` }, 400)
      }
      const prepared = await prepareFiles(body.files, fetch)
      if (prepared.error) return json({ error: prepared.error }, 400)
      const dry = body.dry_run === true

      if (!dry) {
        let accountStatus: number | null = null
        try {
          const acct = await graphGet(account, { fields: 'account_status' }, token)
          accountStatus = acct?.account_status ?? null
        } catch {
          accountStatus = null
        }
        if (accountStatus !== null && Number(accountStatus) !== 1) {
          return json(
            { error: `Meta reports ${client.name}'s ad account as not active (status ${accountStatus}). Nothing can be sent to it until it is active again.`, code: 'account_not_active' },
            409
          )
        }
      }

      const tidy = (v: unknown, n: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n)
      let who = 'A team member'
      let whoKind = 'team'
      if (caller.who === 'the CRM') {
        who = tidy(body.actor, 80) || 'the CRM'
        whoKind = 'bot'
      } else if (/^[0-9a-f-]{36}$/i.test(String(caller.who || ''))) {
        try {
          const profRes = await fetch(`${supabaseUrl}/rest/v1/profiles?select=name,email&user_id=eq.${caller.who}&limit=1`, { headers: dbHeaders })
          const prof = (await profRes.json())?.[0]
          who = tidy(prof?.name || prof?.email, 80) || 'A team member'
        } catch {
          who = 'A team member'
        }
      }

      const logRow = async (row: Record<string, unknown>) => {
        const saved = await fetch(`${supabaseUrl}/rest/v1/media_uploads`, {
          method: 'POST',
          headers: { ...dbHeaders, Prefer: 'return=minimal' },
          body: JSON.stringify(row),
        })
        return saved.ok
      }

      const filesOut: Record<string, unknown>[] = []
      let paced = false
      for (const file of prepared.files as Record<string, any>[]) {
        if (file.status !== 'ready') {
          filesOut.push({ label: file.label, type: file.type, status: 'error', error: file.error })
          continue
        }
        if (dry) {
          filesOut.push({ label: file.label, type: file.type, status: 'ready', ...(file.width ? { width: file.width, height: file.height } : {}) })
          continue
        }
        if (paced) await new Promise((r) => setTimeout(r, 1200))
        paced = true
        try {
          let imageHash = ''
          let videoId = ''
          if (file.type === 'video') {
            videoId = await uploadVideo(account, String(file.url), String(file.label), token)
          } else {
            const bytes = await imageBytes(file, fetch)
            if (bytes.error || !bytes.bytes) throw new Error(bytes.error || 'The picture could not be read.')
            imageHash = await uploadImageBytes(account, bytes.bytes, token, libraryFileName(file.label, bytes.ext), bytes.mime)
          }
          const metaId = imageHash || videoId
          const logged = await logRow({
            client_id: client.id,
            who,
            who_kind: whoKind,
            label: file.label,
            media_type: file.type,
            meta_id: metaId,
            status: 'uploaded',
            error: null,
          })
          filesOut.push({
            label: file.label,
            type: file.type,
            status: 'uploaded',
            ...(imageHash ? { image_hash: imageHash } : { video_id: videoId }),
            ...(logged ? {} : { log_error: 'The file is in the library, and the upload list could not be written.' }),
          })
        } catch (err) {
          const message = tidy(err instanceof Error ? err.message : err, 300) || 'Meta refused the file.'
          await logRow({
            client_id: client.id,
            who,
            who_kind: whoKind,
            label: file.label || 'file',
            media_type: file.type === 'video' ? 'video' : 'image',
            meta_id: null,
            status: 'failed',
            error: message,
          }).catch(() => {})
          filesOut.push({ label: file.label, type: file.type, status: 'error', error: message })
        }
      }

      // The channel hears what landed (team-digest media_uploaded posts each
      // upload once, named for the client and who put it there). Here, so a
      // Bot and the client page are told alike. Awaited, briefly: a slow
      // Slack does not hold the answer up for long, and the quarter-hour
      // sweep posts anything this call missed.
      if (!dry && filesOut.some((f) => f.status === 'uploaded')) {
        const stop = new AbortController()
        const timer = setTimeout(() => stop.abort(), 8000)
        try {
          const told = await fetch(`${supabaseUrl}/functions/v1/team-digest`, {
            method: 'POST',
            headers: dbHeaders,
            body: JSON.stringify({ action: 'media_uploaded', client_id: client.id }),
            signal: stop.signal,
          })
          await told.body?.cancel()
        } catch {
          // the sweep posts it
        } finally {
          clearTimeout(timer)
        }
      }

      return json({
        ok: true,
        ...(dry ? { dry_run: true } : {}),
        files: filesOut,
        note: dry
          ? 'Checked, and nothing was uploaded. No ad, ad set or campaign would be made.'
          : 'No ad, ad set or campaign was made. Files that landed are in the ad account media library.',
      })
    }

    // -----------------------------------------------------------------------
    // Pause one ad. The Ad Doctor's kill verdicts land here when somebody
    // clicks them. Spend-reducing and reversible - the safe direction.
    // -----------------------------------------------------------------------
    // -----------------------------------------------------------------------
    // SEND TO LIBRARY. Puts a saved set's sizes into the ad account's image
    // library (Ads Manager, Media library) without making an ad, so the team
    // can build by hand in Ads Manager from the CRM's artwork. This is the
    // low-risk path for a young account: three image uploads, paced, and no
    // campaign structure appearing from nowhere.
    //
    //   { action: 'send_to_library', client_id, stamp, images: { square: path, feed: path, story: path } }
    //
    // The hashes come back and are kept on the saved_ads row so the gallery
    // can say "in the library since ...".
    // -----------------------------------------------------------------------
    if (action === 'send_to_library') {
      const stamp = String(body.stamp || '').trim()
      const images: Record<string, string> = body.images && typeof body.images === 'object' ? body.images : {}
      const entries = Object.entries(images).filter(([, p]) => typeof p === 'string' && p)
      if (!stamp || entries.length === 0) return json({ error: 'stamp and at least one image path are required.' }, 400)

      // Nothing goes into an account Meta has restricted.
      let status: number | null = null
      try {
        const acct = await graphGet(account, { fields: 'account_status' }, token)
        status = acct?.account_status ?? null
      } catch {
        status = null
      }
      if (status !== null && Number(status) !== 1) {
        return json(
          { error: `Meta reports ${client.name}'s ad account as not active (status ${status}). Nothing can be sent to it until it is active again.`, code: 'account_not_active' },
          409
        )
      }

      // The filename is what the Media Library shows. No company name: the
      // library is inside the client's own account, so it only ever holds
      // their ads. Season first (so "summer" finds them next year), the date,
      // then the hook so two sets from one day are told apart; with no hook,
      // the time of the save does that job.
      const when = new Date(Number(stamp) || Date.now())
      const day = when.toISOString().slice(0, 10)
      const season = String(body.season || '').replace(/[^a-z]/gi, '').slice(0, 12)
      const slug = String(body.hook || '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 32)
        .replace(/-+$/g, '')
      const hhmm = `${String(when.getUTCHours()).padStart(2, '0')}${String(when.getUTCMinutes()).padStart(2, '0')}`
      const stem = [season, day, slug || hhmm].filter(Boolean).join('-')
      const hashes: Record<string, string> = {}
      for (const [key, path] of entries) {
        hashes[key] = (await uploadImage(account, bucketUrl(supabaseUrl, String(path)), token, `${stem}-${key}.png`)).hash
        // One upload, one breath. A burst of writes is the pattern Meta flags.
        await new Promise((r) => setTimeout(r, 1200))
      }

      const sentAt = new Date().toISOString()
      await fetch(
        `${supabaseUrl}/rest/v1/saved_ads?client_id=eq.${encodeURIComponent(clientId)}&stamp=eq.${encodeURIComponent(stamp)}`,
        {
          method: 'PATCH',
          headers: { ...dbHeaders, Prefer: 'return=minimal' },
          body: JSON.stringify({ meta_image_hashes: hashes, meta_library_at: sentAt }),
        }
      ).catch(() => {})

      return json({
        ok: true,
        hashes,
        sent_at: sentAt,
        ads_manager_url: `https://adsmanager.facebook.com/adsmanager/manage/campaigns?act=${account.replace('act_', '')}`,
        note: 'The images are in the ad account now. In Ads Manager, open the left menu, All tools, Media library, and they are there under today\'s date. No ad was made.',
      })
    }

    if (action === 'pause_ad') {
      const adId = String(body.ad_id || '').trim()
      if (!adId) return json({ error: 'ad_id is required.' }, 400)

      await graphPost(adId, { status: 'PAUSED' }, token, 'pause ad')

      // Reflected locally so the CRM shows it paused now rather than after
      // tomorrow's sync. Best effort - Meta already did the real thing.
      await fetch(
        `${supabaseUrl}/rest/v1/ad_daily?client_id=eq.${encodeURIComponent(clientId)}&ad_id=eq.${encodeURIComponent(adId)}`,
        {
          method: 'PATCH',
          headers: { ...dbHeaders, Prefer: 'return=minimal' },
          body: JSON.stringify({ effective_status: 'PAUSED' }),
        }
      ).catch(() => {})

      return json({ ok: true, ad_id: adId, status: 'PAUSED' })
    }

    if (action !== 'publish' && action !== 'publish_batch') {
      return json({ error: `Unknown action "${action}".` }, 400)
    }

    // -----------------------------------------------------------------------
    // Publish.
    //
    // Two entry points, one path. `publish` sends one creative at the top
    // level; `publish_batch` sends an `ads` array. Everything below the point
    // where they are normalised into one list is shared, which is the whole
    // reason batching is worth having: the campaign and ad set are resolved
    // once and every creative lands in that same ad set, rather than four
    // separate publishes building four ad sets that split the budget and each
    // learn from a quarter of the data.
    // -----------------------------------------------------------------------
    const batch = action === 'publish_batch'
    const {
      image_url: imageUrl,
      // {square: url, feed: url, story: url} — every artboard the Studio saved
      // for this creative, so one ad can serve the right one per placement.
      images,
      objective = 'OUTCOME_TRAFFIC',
      campaign_id: existingCampaignId,
      campaign_name: campaignName,
      // Publishes into an ad set that already exists instead of building one.
      // The point of it: the chat can put up a campaign and an ad set with the
      // right budget and targeting, and the Studio's creative then lands in
      // that exact ad set rather than in a second one beside it. Also how a
      // second image gets tested against the first inside one ad set.
      adset_id: targetAdsetId,
      adset_name: adsetName,
      ad_name: adName,
      daily_budget_cents: dailyBudgetCents,
      locations = [],
      age_min: ageMin,
      age_max: ageMax,
      primary_text: primaryText,
      headline,
      description,
      cta = 'LEARN_MORE',
      link_url: linkUrlIn,
      lead_form_id: leadFormId,
      lead_form_name: leadFormName,
      special_ad_categories: specialAdCategories = [],
      start_time: startTime,
      stamp,
      size_key: sizeKey,
      published_by: publishedBy,
    } = body

    // One ad, or a list of them, normalised to the same shape. Copy lives on
    // the ad rather than on the call: four statics in a launch are four
    // different hooks, and making them share one primary text would defeat the
    // point of testing them against each other. The top-level copy is the
    // fallback for anything an ad leaves out.
    type AdInput = {
      stamp?: string
      size_key?: string
      images?: Record<string, string>
      image_url?: string
      primary_text?: string
      headline?: string
      description?: string
      // Meta's multiple text options: every primary text, headline and
      // description for the ad (the single fields above are the first of
      // each). More than one somewhere publishes the mixed creative.
      primary_texts?: string[]
      headlines?: string[]
      descriptions?: string[]
      cta?: string
      ad_name?: string
      link_url?: string
      phone?: string
      lead_form_id?: string
      lead_form_name?: string
      // A Meta AdVideo id in THIS ad account, from register_video. Set instead
      // of images to publish a video ad.
      video_id?: string
      video_thumb_url?: string
    }

    const adInputs: AdInput[] = batch
      ? Array.isArray(body.ads)
        ? body.ads
        : []
      : [
          {
            stamp,
            size_key: sizeKey,
            images,
            image_url: imageUrl,
            primary_text: primaryText,
            headline,
            description,
            // The text options ride on the single-ad call too, so a dry run
            // or a one-off publish carries them the same as a batch.
            primary_texts: body.primary_texts,
            headlines: body.headlines,
            descriptions: body.descriptions,
            cta,
            ad_name: adName,
            link_url: linkUrlIn,
            lead_form_id: leadFormId,
            lead_form_name: leadFormName,
            video_id: body.video_id,
            video_thumb_url: body.video_thumb_url,
          },
        ]

    if (adInputs.length === 0) {
      return json({ error: 'No ads to publish — pick at least one saved creative.' }, 400)
    }
    if (adInputs.length > MAX_BATCH_ADS) {
      return json(
        {
          error: `That is ${adInputs.length} ads in one go; ${MAX_BATCH_ADS} is the most one publish will do. Send the rest as a second batch into the same ad set.`,
        },
        400
      )
    }

    const reuseAdsetId = String(targetAdsetId || '').trim()

    // Publishing into an existing ad set means the ad set decides the
    // objective, the budget and the targeting — all three were settled when it
    // was built, and none of them are this call's to change. So it is read
    // first, and what it says overrides whatever the form was left set to.
    let existingAdset: Record<string, any> | null = null
    if (reuseAdsetId) {
      existingAdset = await graphGet(
        reuseAdsetId,
        {
          fields:
            'id,name,status,effective_status,account_id,campaign_id,daily_budget,lifetime_budget,optimization_goal,destination_type',
        },
        token
      )

      // The ad set ID comes from the request, and the System User token can
      // write to every client's account. Without this check, a wrong or
      // tampered ID would publish one client's creative into another client's
      // ad set — and spend their budget on it.
      if (actId(String(existingAdset?.account_id || '')) !== account) {
        return json(
          {
            error: `That ad set does not belong to ${client.name}'s ad account. Pick one from the list rather than pasting an ID.`,
          },
          400
        )
      }
    }

    // THE BUDGET SITS ON THE CAMPAIGN (2026-11-12: "when we are publishing
    // new campaigns and ad sets for new clients, can we make it so the spend
    // is at the campaign level instead of the ad set level"). A new campaign
    // is created holding the daily budget (Meta's Advantage campaign budget),
    // as the funnel builder's campaigns and every live campaign in the
    // accounts already do, and its ad sets bring none. Publishing a new ad
    // set into an existing campaign reads that campaign first: one holding a
    // budget takes an ad set without one (Meta refuses the pair), one built
    // the old way, with the budget on its ad sets, gets the ad set budget as
    // before. An existing ad set settles it by itself.
    let campaignHoldsBudget = false
    let campaignBudgetCents: number | null = null
    const campaignIdIn = String(existingCampaignId || '').trim()
    if (!existingAdset && campaignIdIn) {
      const c = await graphGet(campaignIdIn, { fields: 'id,account_id,daily_budget,lifetime_budget' }, token)
      if (actId(String(c?.account_id || '')) !== account) {
        return json({ error: `That campaign does not belong to ${client.name}'s ad account. Pick one from the list rather than pasting an ID.` }, 400)
      }
      campaignHoldsBudget = Boolean(Number(c?.daily_budget) || Number(c?.lifetime_budget))
      campaignBudgetCents = Number(c?.daily_budget) || null
    }

    const objectiveKey = existingAdset
      ? adsetObjective(existingAdset)
      : ((OBJECTIVE_ALIASES[objective] || objective) as Objective)
    const spec = OBJECTIVES[objectiveKey]
    if (!spec) {
      return json({ error: `Unsupported objective "${objective}".` }, 400)
    }
    if (!client.meta_page_id) {
      return json(
        {
          error: `${client.name} has no Facebook Page ID set. An ad creative is a Page post, so Meta will not accept one without it. Add it on the client's Meta card.`,
        },
        400
      )
    }
    // Every ad resolved and checked before ANY of them is created. The
    // alternative is discovering that the fourth creative has no copy once
    // three real ads are already sitting in the account.
    const ads = adInputs.map((a) => ({
      stamp: a.stamp ?? stamp,
      size_key: a.size_key ?? sizeKey,
      // Whatever sizes this creative saved. A single image_url still works and
      // becomes a one-entry map.
      images:
        a.images && typeof a.images === 'object' && Object.keys(a.images).length > 0
          ? (a.images as Record<string, string>)
          : a.image_url
            ? { [String(a.size_key || sizeKey || 'feed')]: a.image_url }
            : {},
      primary_text: a.primary_text ?? primaryText ?? listOf(a.primary_texts)[0],
      headline: a.headline ?? headline ?? listOf(a.headlines)[0],
      description: a.description ?? description ?? listOf(a.descriptions)[0],
      primary_texts: listOf(a.primary_texts),
      headlines: listOf(a.headlines),
      descriptions: listOf(a.descriptions),
      cta: String(a.cta || cta).toUpperCase(),
      phone: a.phone ?? body.phone ?? '',
      call_link: '',
      phone_e164: '',
      ad_name: a.ad_name ?? adName,
      lead_form_id: a.lead_form_id ?? leadFormId,
      lead_form_name: a.lead_form_name ?? leadFormName,
      // An explicit link, if this ad or the call passed one. The landing
      // page is filled in below, live, when this is empty. The client's
      // main website is not a stand-in.
      link_url: a.link_url || linkUrlIn || '',
      video_id: a.video_id ?? body.video_id,
      video_thumb_url: a.video_thumb_url ?? body.video_thumb_url,
    }))

    // The pages the ads may open, read now. A page added a minute ago is
    // here. A failed read stops the publish: it must not guess the website.
    const pagesRes = await fetch(
      `${supabaseUrl}/rest/v1/landing_pages?client_id=eq.${encodeURIComponent(clientId)}&select=id,url,label,purpose,is_primary,created_at`,
      { headers: dbHeaders }
    )
    if (!pagesRes.ok) {
      return json({ error: 'Could not read this client’s landing pages. Nothing was published.' }, 502)
    }
    const landingRows = await pagesRes.json().catch(() => null)
    if (!Array.isArray(landingRows)) {
      return json({ error: 'Could not read this client’s landing pages. Nothing was published.' }, 502)
    }
    const adLinks: { link: string; landing_page: { name: string; url: string; purpose: string } | null; source: string }[] = []

    for (const [i, a] of ads.entries()) {
      // Named so a rejected batch says which creative to go and fix.
      const which = batch ? `Ad ${i + 1}${a.ad_name ? ` ("${a.ad_name}")` : ''}` : 'This ad'

      // A video ad has no images by design, so this can no longer just count
      // them: one or the other has to be present.
      if (!a.video_id && Object.keys(a.images).length === 0) {
        return json({ error: `${which} has no image or video to publish.` }, 400)
      }
      if (!a.primary_text) {
        return json(
          { error: `${which} has no primary text — that is the copy above the image.` },
          400
        )
      }
      if (!CTA_TYPES.has(a.cta)) {
        return json({ error: `"${a.cta}" is not a call-to-action Meta accepts.` }, 400)
      }
      const resolved = resolveAdLink(a.link_url, landingRows)
      if (resolved.error) {
        return json({ error: resolved.error === NO_LANDING_PAGE ? NO_LANDING_PAGE : `${which}: ${resolved.error}` }, 400)
      }
      a.link_url = resolved.link
      adLinks.push({ link: resolved.link, landing_page: resolved.landing_page, source: resolved.source })
      if (!spec.needs_form && a.cta === 'CALL_NOW') {
        let stored = ''
        if (!String(a.phone || '').trim()) stored = await readStoredCallPhone(supabaseUrl, dbHeaders, clientId)
        const resolved = resolveCallPhone(a.phone, stored)
        if (resolved.error) return json({ error: `${which}: ${resolved.error}` }, 400)
        a.call_link = resolved.tel
        a.phone_e164 = resolved.e164
      }
      if (spec.needs_form && !a.lead_form_id) {
        return json(
          { error: `${which} needs an instant form — pick or create one before publishing.` },
          400
        )
      }
    }
    // Budget, targeting and the pixel are properties of an ad set. When one is
    // being reused they are already set on it and are not asked for, so these
    // three checks would reject a perfectly valid publish. The lead-form check
    // above stays either way: the form ID lives on the CREATIVE, so a form ad
    // set still needs one supplied here.
    if (!existingAdset && !body.dry_run) {
      if (spec.needs_pixel && !client.meta_pixel_id) {
        return json(
          {
            error: `Optimising for leads needs a pixel: Meta has to be told which conversion event to chase. Add ${client.name}'s pixel ID, or publish this as a Traffic campaign instead.`,
          },
          400
        )
      }
      // No budget is asked for under a campaign that holds its own.
      if (!campaignHoldsBudget && Math.round(Number(dailyBudgetCents) || 0) < MIN_DAILY_BUDGET_CENTS) {
        return json({ error: `Daily budget must be at least $${(MIN_DAILY_BUDGET_CENTS / 100).toFixed(2)}.` }, 400)
      }
      if (!Array.isArray(locations) || locations.length === 0) {
        return json({ error: 'Pick at least one location to target.' }, 400)
      }
    }
    const budget = Math.round(Number(dailyBudgetCents) || 0)

    // Resolved once for the whole call rather than per ad. Only asked for when
    // some ad actually carries more than one size, since that is the only
    // shape that needs it.
    const wantsPlacements = ads.some((a) => Object.keys(a.images).length > 1)
    // Text options run on Instagram placements too, so they want the identity
    // for the same reason the crop rules do.
    const wantsTexts = ads.some((a) => a.primary_texts.length > 1 || a.headlines.length > 1 || a.descriptions.length > 1)
    const ig = wantsPlacements || wantsTexts ? await instagramId(account, token, String(client.meta_page_id || '')) : { id: '', source: '' as const }
    const igUserId = ig.id

    // A dry run checks the creative payload against Meta and returns its
    // verdict without creating a campaign, an ad set, a creative or an ad.
    // Placement asset customization is the reason this exists: the rules have
    // to be right, and the only authority on that is Meta.
    if (body.dry_run) {
      const checks = []
      for (const [i, a] of ads.entries()) {
        try {
          const built = await buildAd({
            account,
            token,
            client,
            spec,
            linkUrl: a.link_url,
            leadFormId: a.lead_form_id,
            ctaType: a.cta,
            callLink: a.call_link || undefined,
            adsetId: '',
            images: a.images,
            video: a.video_id ? { id: a.video_id, thumbUrl: a.video_thumb_url } : undefined,
            primaryText: a.primary_text,
            headline: a.headline,
            description: a.description,
            primaryTexts: a.primary_texts,
            headlines: a.headlines,
            descriptions: a.descriptions,
            adName: a.ad_name,
            instagramUserId: igUserId,
            dryRun: true,
          })
          checks.push({
            ok: true,
            ad: i + 1,
            link: a.link_url,
            landing_page: adLinks[i]?.landing_page || null,
            sizes: built.sizes,
            sent: built.validated,
            ...(a.cta === 'CALL_NOW' && a.phone_e164
              ? { phone: maskCallPhone(a.phone_e164), call_to_action: callNowCta(a.call_link) }
              : { call_to_action: built.validated?.object_story_spec?.link_data?.call_to_action || built.validated?.object_story_spec?.video_data?.call_to_action || (built.validated?.asset_feed_spec?.call_to_actions || [])[0] || { type: a.cta, value: spec.needs_form ? { lead_gen_form_id: a.lead_form_id } : { link: a.link_url } } }),
            ...(built.note ? { note: built.note } : {}),
            ...(built.fallback ? { fallback: built.fallback } : {}),
            ...(built.placement_note ? { placement_note: built.placement_note } : {}),
            ...(built.plan ? { plan: built.plan } : {}),
          })
        } catch (err) {
          checks.push({
            ok: false,
            ad: i + 1,
            error: err instanceof Error ? err.message : String(err),
            detail: err instanceof GraphError ? err.detail : undefined,
          })
        }
      }
      return json({ ok: checks.every((c) => c.ok), dry_run: true, objective: objectiveKey, checks })
    }

    // 1. Campaign. Reused when one was picked, so a client's ads can share a
    //    campaign and its learning rather than each starting cold. An existing
    //    ad set brings its own campaign with it and settles the question.
    //
    //    Note what does NOT go into `created`: it is the list of objects this
    //    call brought into existence, and it is what the UI offers to clean up
    //    after a half-failed publish. A campaign or ad set that was already
    //    there must never appear in it — deleting those would take live ads
    //    down with them.
    let campaignId = existingAdset ? String(existingAdset.campaign_id) : existingCampaignId
    if (campaignId) {
      // Already exists, whether picked directly or inherited from the ad set.
    } else {
      const campaign = await graphPost(
        `${account}/campaigns`,
        {
          name: campaignName || `${client.name} — ${spec.label}`,
          objective: spec.campaign_objective,
          status: 'PAUSED',
          // Required by Meta on every campaign create. Housing, employment,
          // credit and social-issue ads have targeting restrictions, and
          // declaring the wrong thing is a policy violation rather than an
          // error, so it is asked rather than assumed.
          special_ad_categories: specialAdCategories,
          // The budget, on the campaign: the daily figure from the form is
          // the campaign's (Advantage campaign budget), shared by its ad
          // sets, and the bid strategy goes with it (an ad set under a
          // campaign budget may not carry its own). Until 2026-11-12 the
          // campaign was created with is_adset_budget_sharing_enabled false
          // and the budget went on the ad set.
          daily_budget: budget,
          bid_strategy: 'LOWEST_COST_WITHOUT_CAP',
        },
        token,
        'create campaign'
      )
      campaignId = campaign.id
      created.campaign_id = campaign.id
      campaignHoldsBudget = true
      campaignBudgetCents = budget
    }

    // 2. Ad set — budget, schedule and, the point of the exercise, targeting.
    //    Skipped entirely when publishing into one that already exists: that ad
    //    set's budget and targeting are the ones that were wanted, and writing
    //    to them here would silently retarget something already delivering.
    let adsetId: string
    if (existingAdset) {
      adsetId = String(existingAdset.id)
    } else {
      const adset = await graphPost(
        `${account}/adsets`,
        {
          name: adsetName || `${client.name} — ${new Date().toISOString().slice(0, 10)}`,
          campaign_id: campaignId,
          // The budget and the bid strategy only when the campaign does not
          // hold them (a campaign built the old way, with the budget on its
          // ad sets); under a campaign budget Meta refuses both. No bid cap
          // either way: a cap on a brand new ad set with no delivery history
          // mostly just stops it delivering at all.
          ...(campaignHoldsBudget ? {} : { daily_budget: budget, bid_strategy: 'LOWEST_COST_WITHOUT_CAP' }),
          billing_event: spec.billing_event,
          optimization_goal: spec.optimization_goal,
          targeting: buildTargeting(locations, ageMin, ageMax),
          // A website lead is promoted against the pixel that reports it; a
          // form lead is promoted against the Page that hosts the form.
          promoted_object: spec.needs_pixel
            ? { pixel_id: client.meta_pixel_id, custom_event_type: 'LEAD' }
            : spec.needs_form
              ? { page_id: client.meta_page_id }
              : undefined,
          // Stated rather than left to default. OUTCOME_LEADS covers instant
          // forms, website forms, phone calls and Messenger threads, and which
          // one is meant changes what else the ad set needs.
          destination_type: spec.destination_type,
          start_time: startTime || undefined,
          status: 'PAUSED',
        },
        token,
        'create ad set'
      )
      adsetId = adset.id
      created.adset_id = adset.id
    }

    // 3-5. Images, creative, ad — once per creative, all into the ad set
    //      resolved above. Each creative's saved sizes go into ONE ad rather
    //      than one ad per size: see creativeParams.
    //
    //      Recorded as each ad comes into existence rather than all at the end.
    //      A batch is a long invocation, and if it is cut short the account
    //      still contains whatever was made — so the CRM has to know about each
    //      ad the moment it is real, not once the last one finishes.
    const record = async (a: (typeof ads)[number], built: { creative_id: string; ad_id: string; sizes: string[] }) => {
      try {
        const insert = await fetch(`${supabaseUrl}/rest/v1/published_ads`, {
          method: 'POST',
          headers: { ...dbHeaders, Prefer: 'return=minimal' },
          body: JSON.stringify({
            client_id: clientId,
            stamp: a.stamp ? String(a.stamp) : null,
            // Every size this ad carries, not one of them. Comma-joined so it
            // still reads as a size in the one-image case and the column does
            // not have to change type.
            size_key: built.sizes.join(',') || null,
            ad_account_id: client.meta_ad_account_id,
            campaign_id: campaignId,
            campaign_name: campaignName || null,
            adset_id: adsetId,
            // When the ad set was reused, its real name and real budget are the
            // truthful record — the form's ad set fields were not even shown.
            adset_name: existingAdset ? existingAdset.name || null : adsetName || null,
            creative_id: built.creative_id,
            ad_id: built.ad_id,
            ad_name: a.ad_name || null,
            objective: objectiveKey,
            // The daily figure that applies: the reused ad set's, else the
            // campaign's when it holds the budget, else the ad set's.
            daily_budget_cents: existingAdset ? Number(existingAdset.daily_budget) || null : campaignHoldsBudget ? campaignBudgetCents : budget,
            // Targeting belongs to the reused ad set and was not sent, so there
            // is nothing honest to record here. Null, not an empty list, which
            // would read as "targeted nowhere".
            locations: existingAdset ? null : locations,
            lead_form_id: a.lead_form_id || null,
            lead_form_name: a.lead_form_name || null,
            // Null for an image ad. This is how the weekly video board tells
            // a video launch from a static one.
            video_id: a.video_id || null,
            status: 'PAUSED',
            published_by: publishedBy || null,
          }),
        })
        return insert.ok
      } catch {
        // A failed insert does not undo a real ad that now exists in the
        // account, so it is reported alongside success rather than turned into
        // a failure.
        return false
      }
    }

    const results: Record<string, unknown>[] = []
    for (const [i, a] of ads.entries()) {
      // Only the single-ad path writes into `created`: in a batch the
      // half-finished-object story is per ad and lives in `results`, and a
      // shared accumulator would attribute one ad's creative to another.
      const progress: Record<string, string> = batch ? {} : created
      try {
        const built = await buildAd({
          account,
          token,
          client,
          spec,
          linkUrl: a.link_url,
          leadFormId: a.lead_form_id,
          ctaType: a.cta,
          callLink: a.call_link || undefined,
          adsetId,
          images: a.images,
          video: a.video_id ? { id: a.video_id, thumbUrl: a.video_thumb_url } : undefined,
          primaryText: a.primary_text,
          headline: a.headline,
          description: a.description,
          primaryTexts: a.primary_texts,
          headlines: a.headlines,
          descriptions: a.descriptions,
          adName: a.ad_name,
          instagramUserId: igUserId,
          into: progress,
        })
        results.push({
          ok: true,
          stamp: a.stamp ?? null,
          ad_name: a.ad_name ?? null,
          link: a.link_url,
          landing_page: adLinks[i]?.landing_page || null,
          creative_id: built.creative_id,
          ad_id: built.ad_id,
          sizes: built.sizes,
          // Whether this ad really does serve a different crop per placement,
          // and if not, why not. A publish that quietly dropped two of three
          // sizes must not read as an unqualified success.
          per_placement: built.per_placement,
          needs_instagram: built.needs_instagram,
          fallback: built.fallback,
          ...(built.note ? { note: built.note } : {}),
          ...(built.plan ? { plan: built.plan } : {}),
          ...(ig.source === 'page_backed' ? { instagram_source: 'page_backed' } : {}),
          placement_note: built.placement_note,
          images_attached: built.images_attached,
          serves: built.serves,
          // Meta mixes the texts on this one (an image ad then carries its
          // default size alone; the sizes list is the truth).
          text_options: built.text_options,
          recorded: await record(a, built),
        })
      } catch (err) {
        // One bad creative must not cost the other three. In a batch the
        // failure is collected and the loop carries on; on a single publish
        // there is nothing to carry on to, so it rethrows into the handler
        // below and keeps the error shape the Studio already expects.
        if (!batch) throw err
        results.push({
          ok: false,
          stamp: a.stamp ?? null,
          ad_name: a.ad_name ?? `Ad ${i + 1}`,
          error: err instanceof Error ? err.message : String(err),
          detail: err instanceof GraphError ? err.detail : undefined,
          // What this ad left behind before it failed, so it can be cleaned up.
          created: Object.keys(progress).length > 0 ? progress : undefined,
        })
      }
    }

    const succeeded = results.filter((r) => r.ok)
    const sameLink = adLinks.length > 0 && adLinks.every((d) => d.link === adLinks[0].link)
    const samePage = adLinks.length > 0 && adLinks.every((d) => d.source === 'landing_page' && d.landing_page?.url === adLinks[0].landing_page?.url)

    return json({
      // A batch where every ad failed is a failed publish, even though the ad
      // set may have been created. Saying ok:true there would be a lie the UI
      // would repeat.
      ok: succeeded.length > 0,
      status: 'PAUSED',
      recorded: succeeded.every((r) => r.recorded !== false),
      // Set when any ad had to drop back to one image because the client has no
      // Instagram identity. The Studio says so rather than letting someone
      // believe their Stories crop went live.
      needs_instagram: succeeded.some((r) => r.needs_instagram),
      ...(() => {
        const notes = [...new Set(succeeded.map((r) => (r.fallback === 'facebook_only' ? String(r.note || '') : '')).filter(Boolean))]
        return notes.length ? { note: notes.join(' ') } : {}
      })(),
      ...created,
      campaign_id: campaignId,
      adset_id: adsetId,
      ...(batch
        ? { results, published: succeeded.length, failed: results.length - succeeded.length }
        : {
            per_placement: succeeded[0]?.per_placement ?? false,
            fallback: succeeded[0]?.fallback ?? null,
            ...(succeeded[0]?.note ? { note: succeeded[0].note } : {}),
            ...(succeeded[0]?.instagram_source ? { instagram_source: succeeded[0].instagram_source } : {}),
            placement_note: succeeded[0]?.placement_note ?? null,
            images_attached: succeeded[0]?.images_attached ?? [],
            serves: succeeded[0]?.serves ?? null,
            sizes: succeeded[0]?.sizes ?? [],
          }),
      // Whether the ad landed in something that already existed. The success
      // screen says a very different thing in that case: the ad set may
      // already be live, so only the new ad is switched off.
      // The address the ads open, and the landing page when that is what was used.
      link: sameLink ? adLinks[0].link : null,
      landing_page: samePage ? adLinks[0].landing_page : null,
      link_source: sameLink ? adLinks[0].source : null,
      reused_adset: Boolean(existingAdset),
      adset_live:
        String(existingAdset?.effective_status || existingAdset?.status || '').toUpperCase() ===
        'ACTIVE',
      // Deep link to the new ad set in Ads Manager, which is where the human
      // approval step actually happens.
      ads_manager_url: `https://adsmanager.facebook.com/adsmanager/manage/ads?act=${client.meta_ad_account_id}&selected_adset_ids=${adsetId}`,
    })
  } catch (err) {
    // Nothing is rolled back. Deleting objects is itself a destructive write,
    // and a paused half-campaign costs nothing sitting there — whereas an
    // automatic delete that misfires is unrecoverable. Hand back what exists
    // and let the human decide.
    const partial = Object.keys(created).length > 0 ? { created } : {}

    if (err instanceof GraphError) {
      return json({ error: err.message, detail: err.detail, ...partial }, 502)
    }
    return json({ error: String(err instanceof Error ? err.message : err), ...partial }, 500)
  }
})
