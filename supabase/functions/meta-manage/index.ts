// Read and change a client's live Meta ad account.
//
// This is the surface the CRM chat drives. meta-publish composes and ships ONE
// new ad from the Ad Studio and is deliberately narrow; this is the other half
// -- see what exists, and change it.
//
// Kept as its own function rather than more actions on meta-publish. That one
// is a working path that spends money, its whole design is "one ad, always
// paused, no loops", and bolting an open-ended management API onto it would
// erase the property that makes it easy to reason about. The Graph helpers
// below are duplicated from it on purpose for the same reason.
//
// Secrets: META_ACCESS_TOKEN (the same System User token everything else uses).
//
// Actions:
//   overview   {client_id}                    -> campaigns, ad sets and ads
//   insights   {client_id, level, object_id?} -> spend/leads from Meta directly
//   ad_lifetime_leads {client_id, ad_id}      -> that ad's lifetime lead count from insights. Read only.
//   ad_activity {client_id, ad_id}            -> Meta's activity log for that ad. Read only.
//                                                 A token that cannot read it returns an empty list and a note.
//   update     {client_id, level, object_id, ...fields}
//                                              -> status ARCHIVED is only for an ad, and only when
//                                                 that ad is already PAUSED. Nothing is deleted.
//   create_campaign {client_id, name, objective, ...}
//   create_funded_campaign {client_id, name, objective, budget_mode, pixel_id?, daily_budget_cents?, fund_from?, new_budget?, special_ad_categories?, special_ad_category_country?}
//                                              -> one paused website campaign (leads or sales).
//                                                 cbo takes daily_budget_cents from fund_from first.
//                                                 That campaign or ad set keeps at least $5.
//                                                 abo sets no campaign budget. Never raised.
//                                                 If the create fails, the budget is put back.
//                                                 new_budget true is a paused lead campaign on its
//                                                 own daily_budget_cents ($1 to $50). No fund_from.
//                                                 special_ad_categories left off stays [].
//                                                 A real category without a country uses ["US"].
//   create_adset    {client_id, campaign_id, name, daily_budget_cents, ...}
//   duplicate_ad    {client_id, ad_id, adset_id, name?}
//   duplicate_adset {client_id, adset_id, ad_ids, daily_budget_cents, name?, status?, validate_only?}
//   create_adset_copy {client_id, campaign_id, copy_targeting_from_ad_set_id, name, lead_form_id, fund_from_ad_set_id?, daily_budget_cents?, new_budget?, replace_geo?, geo_locations?, excluded_geo_locations?}
//                                              -> a new paused lead ad set. Targeting copied
//                                                 from any ad set in this account.
//                                                 replace_geo swaps only geo_locations and
//                                                 excluded_geo_locations. Age and interests stay.
//                                                 When the ad set holds the budget, that amount is
//                                                 taken from fund_from_ad_set_id first (it keeps $1),
//                                                 or new_budget sets daily_budget_cents ($1 to $50)
//                                                 without lowering another ad set.
//                                                 None when the campaign holds the budget. fund_from is never a raise.
//                     destination: 'website'   -> the same copy, for a landing page.
//                                                 No lead form. The copy source can be any ad
//                                                 set in this client's account. OFFSITE_CONVERSIONS,
//                                                 pixel + custom_event_type LEAD or PURCHASE, link https.
//                                                 An ad set budget is taken from fund_from
//                                                 ({ level: 'campaign' | 'ad_set', id }), which
//                                                 keeps at least $5. Put back if the create fails.
//   search_geolocation {client_id, q, location_type: 'city' | 'zip', country_code?}
//                                              -> Meta Targeting Search. country_code
//                                                 left off stays US. Read only.
//   adset_targeting {client_id, ad_set_id}     -> one ad set's geo, age, gender, location_types,
//                                                 advantage_audience, platforms and flexible_spec.
//                                                 Read only. The ad set has to be in this account.
//   update_ad_set_targeting {client_id, ad_set_id, location_types?, targeting_automation?, placements?, replace_geo?, geo_locations?, excluded_geo_locations?}
//                                              -> read targeting, change only those fields, write it back.
//                                                 replace_geo replaces the places. Cities are written
//                                                 without countries. The before targeting is returned.
//   restore_ad_set_targeting {client_id, ad_set_id, targeting}
//                                              -> write a stored targeting back. Not a Bot door action.
//   ad_lead_forms   {client_id, ad_set_id?, ad_ids?}
//                                              -> each ad's lead form and destination. Read only.
//                                                 ad_ids is 50 at most. With neither, up to 100 ads
//                                                 in this client's account. Never writes.
//   ad_placement_assets {client_id, ad_id}     -> one ad's images, placement rules and which
//                                                 image serves Stories, Reels and the feed.
//                                                 Read only. The ad has to be in this account.
//   undo_funded_ad_set {client_id, ad_set_id, source_ad_set_id, source_daily_budget_cents}
//                                              -> pause the new ad set and put the source budget back.
//   undo_funded_spend  {client_id, made_level, made_id, source_level, source_id, source_daily_budget_cents}
//                                              -> pause the new campaign or ad set and put the
//                                                 source daily budget back. The total cannot go up.
//   set_bid_strategy   {client_id, level, object_id, bid_strategy}
//                                              -> LOWEST_COST_WITHOUT_CAP, and no bid amount,
//                                                 which clears a cap. A logged cap can be put
//                                                 back only with the amount that was on it.
//   return_funding     {client_id, made_level, made_id, source_level, source_id,
//                       restore_cents, original_daily_budget_cents}
//                                              -> put a logged lowering back, never above the
//                                                 original, then set the empty paused object
//                                                 to DELETED. Refused when it has ads or an
//                                                 active child.
//                                              -> a copy of an ad set in its own campaign,
//                                                 with some existing ads, at its own budget
//   ad_account_status {client_id}              -> account_status, disable_reason, masked
//                                                 funding, spend, whether it can run, and
//                                                 the business portfolio that owns it.
//                                                 Read only. The client must own the account.
//                                                 A failed ownership read does not fail the
//                                                 status: business, owner and owned_by_agency
//                                                 are null, with a short note.
//   create_adset_scratch {client_id, campaign_id, name, targeting, optimization, ...}
//                                              -> one paused ad set built from scratch.
//                                                 A website pixel has to be on the same
//                                                 adspixels list meta_ad_account reports,
//                                                 including a pixel shared onto the account.
//                                                 dry_run returns the payload and posts nothing.
//   ad_pixels       {client_id}                -> pixels on this client's ad account.
//                                                 Read only. id, name, last_fired_time,
//                                                 creation_time, is_unavailable.
//                                                 Nothing is posted. The token is not returned.
//   page_lead_terms {client_id?, ad_account_id?, page_id?}
//                                              -> promote_pages on the ad account, Pages
//                                                 the token manages (me/accounts and
//                                                 me/assigned_pages), and whether the
//                                                 target Page has accepted Lead Ads terms.
//                                                 A page_id Meta hands a Page token for
//                                                 is included. Read only. No token is
//                                                 returned. Works with no Page saved.
//   create_pixel    {ad_account_id, name}      -> POST act_<id>/adspixels. A new pixel
//                                                 spends nothing. name is required, 120
//                                                 characters at most. Returns { ok, id, name }.
//                                                 The token is not returned.
//   ad_preview      {client_id, ad_id}         -> the creative and rendered previews
//   ad_copy         {client_id, ad_id?}        -> the words on every ad (or one): every
//                                                 primary text, headline and description
//   update_ad_description {client_id, ad_id|ad_ids, description, dry_run?}
//                                              -> a new creative with only the description
//                                                 changed, then the same ad points at it.
//                                                 The ad id, name and status are not sent.
//                                                 dry_run reads and writes nothing.
//   update_ad_copy {client_id, ad_id|ad_ids, primary_texts?, headlines?, descriptions?, dry_run?}
//                                              -> a new creative with the named word lists
//                                                 replaced. A list left off stays. dry_run
//                                                 reads and writes nothing.
//   update_ad_cta {client_id, ad_id|ad_ids, cta_type, dry_run?}
//                                              -> a new creative with only the button changed.
//                                                 dry_run reads and writes nothing.
//   swap_ad_lead_form {client_id, ad_id|ad_ids, lead_form_id, dry_run?}
//                                              -> a new creative with only the lead form
//                                                 changed, then the same ad points at it.
//                                                 The form has to exist, belong to the
//                                                 creative's Page, and be ACTIVE.
//                                                 dry_run reads and writes nothing.
//   copy_published_ad {client_id, ad_id, target_ad_set_id?, lead_form_id?, link?, cta_type?, pixel_id?, status?, name?, pause_original?, dry_run?}
//                                              -> a new ad from a creative rebuilt from
//                                                 the original. Default the source ad set
//                                                 and status PAUSED. The Bot door's
//                                                 duplicate_ad. dry_run writes nothing.
//   ad_media {client_id, ad_id}                -> image hashes and urls, and for video
//                                                 the id, title, length, source, thumbnail
//                                                 and captions. Read only.
//   set_ad_creative {client_id, ad_id, creative_id}
//                                              -> point an ad at a creative already in
//                                                 this account. The Team page undo.
//                                                 Not a Bot door action. Status is not sent.
//
// What it will NOT do, and why: it does not delete an object that has ads, and
// it does not delete one that is on. return_funding is the exception, and only
// for an empty paused campaign or ad set: status DELETED, which Meta does not
// undo. Pausing is still how something with ads is turned off. A brand new
// composited image still goes through the Ad Studio. copy_published_ad
// rebuilds a creative from an ad that is already live.

import { adImagesByHash, hashesFromCreative, placementFromCreative, publicImageUrl } from '../_shared/adPlacement.js'
import { advantageAgeClampNote, ageRangeNote, applyCreateAudience, applyUpdate, audienceForCreate, clampAdvantageAgeMin, FREQUENTLY_IN_NOTE, judgeUpdate, readTargetingFields } from '../_shared/adSetTargeting.js'
import { judgeSpecialAdCategories, prepareRestrictedTargeting, restrictedSpecial, specialGeoProblem } from '../_shared/specialAdCategory.js'
import { pixelOnList } from '../_shared/accountPixels.js'
import { creativeSummary, judgeAdSetForDestination, targetAdSetSummary } from '../_shared/adCopyDestination.js'
import { shapeAccountBusiness, shapeAccountStatus, unreadAccountBusiness } from '../_shared/adAccountStatus.js'
import { audienceOverlap, shapeCustomAudience } from '../_shared/customAudiences.js'
import { leadFormFromCreative } from '../_shared/adLeadForm.js'
import { planAdDescription } from '../_shared/adDescription.js'
import { planAdCopy, planAdCta, readCopyAsk } from '../_shared/adCopyEdit.js'
import { leadFormIdOf, pageIdOf, planAdLeadForm, planCopiedCreative } from '../_shared/adLeadFormSwap.js'
import { callNowCta, maskCallPhone, resolveCallPhone, storedClientPhone } from '../_shared/callNowPhone.js'
import { createCallerGuard } from '../_shared/callerGuard.js'
import { isDryRun } from '../_shared/dryRun.js'

const META_API_VERSION = 'v21.0'
const GRAPH = `https://graph.facebook.com/${META_API_VERSION}`

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

// The three levels every Meta object sits at. Kept as a whitelist so a level
// can never be interpolated into a Graph path from free text.
const LEVELS = new Set(['campaign', 'adset', 'ad'])

// Fields a caller may change, per level. An allowlist rather than passing a
// blob through: it is the difference between "set the budget" and "set
// anything Meta happens to accept on this object".
const EDITABLE: Record<string, Set<string>> = {
  campaign: new Set(['status', 'name', 'daily_budget', 'lifetime_budget', 'spend_cap']),
  adset: new Set([
    'status',
    'name',
    'daily_budget',
    'lifetime_budget',
    'bid_amount',
    'start_time',
    'end_time',
    // Only ever written by drop_location_types below: the current targeting
    // read back with one retired field removed, never a spec from the caller.
    'targeting',
  ]),
  ad: new Set(['status', 'name']),
}

const STATUSES = new Set(['ACTIVE', 'PAUSED'])

// How many ads one copied ad set may be started with.
const MAX_COPY_ADS = 6

// Every campaign, ad set and ad created here starts WC_, the agency's mark
// inside a client's account. The chat picks the rest of the name; this puts
// the prefix on whatever it picked, once, so the rule does not depend on the
// model remembering it. Same rule as src/lib/adNaming.js and meta-funnel.
// Renames through `update` are left alone: that is somebody changing a name
// on purpose.
const WC_PREFIX = 'WC_'
function wcName(name: string): string {
  const clean = String(name ?? '').trim()
  if (!clean || clean.toUpperCase().startsWith(WC_PREFIX)) return clean
  return `${WC_PREFIX}${clean}`
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...CORS },
  })
}

/** Intake phone_for_ads, then contact_phone, then ghl_setup main_phone. Empty when none is usable. */
async function readStoredCallPhone(supabaseUrl: string, serviceKey: string, clientId: string): Promise<string> {
  const headers = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` }
  let intake: Record<string, unknown> | null = null
  let ghl: Record<string, unknown> | null = null
  try {
    const res = await fetch(
      `${supabaseUrl}/rest/v1/onboarding_intake?select=phone_for_ads,contact_phone&client_id=eq.${encodeURIComponent(clientId)}&limit=1`,
      { headers }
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
      { headers }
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

class GraphError extends Error {
  detail: Record<string, unknown>
  constructor(message: string, detail: Record<string, unknown>) {
    super(message)
    this.detail = detail
  }
}

// Meta's errors name the exact field that was wrong. Flattening them to
// "request failed" is how you end up guessing.
function graphError(step: string, body: Record<string, any>, status: number): GraphError {
  const err = body?.error || {}
  const parts = [err.error_user_title, err.error_user_msg || err.message].filter(Boolean)
  const message = parts.length ? parts.join(' - ') : `Meta returned ${status} on ${step}`
  return new GraphError(`${step}: ${message}`, {
    step,
    status,
    code: err.code,
    subcode: err.error_subcode,
    trace: err.fbtrace_id,
  })
}

// After a targeting write, say when age_range had to come off, and when Meta
// still reports frequently_in even though the write did not send it.
async function targetingWriteNote(id: string, before: unknown, written: unknown, token: string): Promise<string> {
  const parts: string[] = []
  const age = ageRangeNote(before, written)
  if (age) parts.push(age)
  if (!id) return parts.join(' ')
  try {
    const again = await graphGet(encodeURIComponent(id), { fields: 'targeting' }, token)
    const types = again?.targeting?.geo_locations?.location_types
    const sent = (written as { geo_locations?: { location_types?: unknown } } | null)?.geo_locations?.location_types
    const sentHas = Array.isArray(sent) && sent.includes('frequently_in')
    const readHas = Array.isArray(types) && types.includes('frequently_in')
    if (readHas && !sentHas) parts.push(FREQUENTLY_IN_NOTE)
  } catch {
    // The write already landed. A failed re-read does not undo it.
  }
  return parts.join(' ')
}

function withAgeClamp(note: string, clamped: { from: number; to: number } | null | undefined) {
  const joined = [note, advantageAgeClampNote(clamped)].filter(Boolean).join(' ')
  return {
    ...(joined ? { note: joined } : {}),
    ...(clamped ? { age_min_clamped: clamped } : {}),
  }
}

// Same three lead action types as sync-meta-kpis. The first match wins:
// the grouped type and the pixel type overlap, so they are not added.
const LEAD_ACTION_TYPES = ['lead', 'onsite_conversion.lead_grouped', 'offsite_conversion.fb_pixel_lead']
function leadsFromActions(actions: unknown): number {
  if (!Array.isArray(actions)) return 0
  for (const type of LEAD_ACTION_TYPES) {
    const match = actions.find((row) => row && typeof row === 'object' && (row as { action_type?: string }).action_type === type)
    if (match) return Math.round(Number((match as { value?: unknown }).value) || 0)
  }
  return 0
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

// Meta's write endpoints take form-encoded bodies; nested structures go in as
// JSON strings, which is why objects are stringified rather than flattened.
// customaudiences `rule` is one of those objects: it is JSON.stringified once
// here. A string would be sent as-is and would arrive double-encoded, so the
// caller passes the object. prefill is the boolean true, which the form body
// sends as the string "true".
async function graphPost(
  path: string,
  params: Record<string, unknown>,
  token: string,
  step: string
) {
  const form = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '') continue
    form.set(k, typeof v === 'object' ? JSON.stringify(v) : String(v))
  }
  form.set('access_token', token)

  const res = await fetch(`${GRAPH}/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form,
  })
  const body = await res.json()
  if (!res.ok) throw graphError(step, body, res.status)
  return body
}

const actId = (raw: string) => (raw.startsWith('act_') ? raw : `act_${raw}`)

const AD_ID = /^[A-Za-z0-9_]{1,40}$/
const DESCRIPTION_ADS_MAX = 10
const CREATIVE_REPLAY_FIELDS = [
  'id',
  'name',
  'account_id',
  'object_story_spec',
  'asset_feed_spec',
  'degrees_of_freedom_spec',
  'url_tags',
  'contextual_multi_ads',
  'platform_customizations',
  'template_url_spec',
  'use_page_actor_override',
  'object_story_id',
  'source_instagram_media_id',
  'product_set_id',
].join(',')

function safeAdId(value: unknown): string {
  const id = String(value ?? '').trim()
  return AD_ID.test(id) ? id : ''
}

function descriptionAdIds(body: Record<string, any>): { ids?: string[]; error?: string } {
  const raw: unknown[] = []
  if (body.ad_ids != null) {
    if (!Array.isArray(body.ad_ids)) return { error: 'ad_ids has to be a list of ad ids, 10 at most.' }
    raw.push(...body.ad_ids)
  }
  if (Array.isArray(body.ad_id)) raw.push(...body.ad_id)
  else if (body.ad_id != null && String(body.ad_id).trim()) raw.push(body.ad_id)
  if (!raw.length) return { error: 'ad_id is needed: an ad in this client’s ad account.' }
  const ids: string[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (item == null || typeof item === 'object') return { error: 'Each ad id has to be an id from this client’s ad account.' }
    const id = safeAdId(item)
    if (!id) return { error: 'Each ad id has to be an id from this client’s ad account.' }
    if (!seen.has(id)) {
      seen.add(id)
      ids.push(id)
    }
  }
  if (ids.length > DESCRIPTION_ADS_MAX) return { error: '10 ads at most in one call.' }
  return { ids }
}

async function readOwnedAd(adId: string, fields: string, token: string, account: string, clientName: string): Promise<{ error?: string; status?: number; ad?: Record<string, any> }> {
  let ad: Record<string, any>
  try {
    ad = await graphGet(encodeURIComponent(adId), { fields }, token)
  } catch (err) {
    const status = err instanceof GraphError ? Number(err.detail?.status) : 0
    if (status === 400 || status === 404) return { error: `That ad does not belong to ${clientName}'s ad account.`, status: 400 }
    throw err
  }
  if (actId(String(ad?.account_id || '')) !== account) {
    return { error: `That ad does not belong to ${clientName}'s ad account.`, status: 400 }
  }
  return { ad }
}

async function readLeadForm(formId: string, token: string): Promise<{ error?: string; form?: Record<string, any> }> {
  try {
    const form = await graphGet(encodeURIComponent(formId), { fields: 'id,name,status,page_id,page{id}' }, token)
    if (!form?.id) return { error: 'That lead form was not found. Nothing was changed.' }
    return { form }
  } catch (err) {
    const status = err instanceof GraphError ? Number(err.detail?.status) : 0
    if (status === 400 || status === 404) return { error: 'That lead form was not found. Nothing was changed.' }
    throw err
  }
}

function formPageId(form: Record<string, any> | undefined): string {
  return String(form?.page_id || form?.page?.id || '').trim()
}

function judgeLeadForm(form: Record<string, any> | undefined, pageId: string): string {
  if (!form?.id) return 'That lead form was not found. Nothing was changed.'
  const onPage = formPageId(form)
  if (!pageId) return 'This ad’s creative has no Facebook Page, so the form cannot be checked. Nothing was changed.'
  if (!onPage || onPage !== pageId) return 'That lead form is not on the same Facebook Page as this ad. Nothing was changed.'
  if (String(form.status || '').toUpperCase() !== 'ACTIVE') return 'That lead form is not active. Nothing was changed.'
  return ''
}

function publicMediaUrl(url: unknown): string | null {
  return publicImageUrl(url)
}

async function readOwnedCreative(creativeId: string, token: string, account: string, clientName: string) {
  let creative: Record<string, any>
  try {
    creative = await graphGet(encodeURIComponent(creativeId), { fields: 'id,account_id' }, token)
  } catch (err) {
    const status = err instanceof GraphError ? Number(err.detail?.status) : 0
    if (status === 400 || status === 404) return { error: `That creative does not belong to ${clientName}'s ad account.`, status: 400 }
    throw err
  }
  if (actId(String(creative?.account_id || '')) !== account) {
    return { error: `That creative does not belong to ${clientName}'s ad account.`, status: 400 }
  }
  return { creative }
}

// The same act_ form the rest of this file builds, plus a case-insensitive
// prefix, and only when the rest is digits. A free-text value is not asked of Meta.
function pixelAccount(raw: string): string {
  const bare = String(raw || '').trim().replace(/^act_/i, '')
  return /^\d{5,20}$/.test(bare) ? `act_${bare}` : ''
}

function hideToken(message: string): string {
  return String(message || '')
    .replace(/access_token=[^&\s]+/gi, 'access_token=(hidden)')
    .replace(/input_token=[^&\s]+/gi, 'input_token=(hidden)')
    .replace(/\bEAA[A-Za-z0-9]{20,}\b/g, '(hidden)')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 500)
}

const PAGE_ID = /^\d{5,30}$/

function tosUrl(pageId: string): string | null {
  return PAGE_ID.test(pageId) ? `https://www.facebook.com/ads/leadgen/tos?page_id=${pageId}` : null
}

function publicPage(row: any): { id: string; name: string } | null {
  const id = String(row?.id || '').trim()
  if (!PAGE_ID.test(id)) return null
  return { id, name: hideToken(String(row?.name || '')).slice(0, 200) }
}

/** Pages this ad account can promote. Throws when Meta refuses; the caller treats that as "none". */
async function readPromotePages(account: string, token: string): Promise<{ id: string; name: string }[]> {
  const pages: { id: string; name: string }[] = []
  let after: string | undefined
  for (let i = 0; i < 5; i++) {
    const body = await graphGet(`${account}/promote_pages`, { fields: 'id,name', limit: '100', ...(after ? { after } : {}) }, token)
    for (const row of body?.data || []) {
      const page = publicPage(row)
      if (page && !pages.some((p) => p.id === page.id)) pages.push(page)
    }
    after = body?.paging?.cursors?.after
    if (!body?.paging?.next || !after) return pages
  }
  return pages
}

type ManagedPage = { id: string; name: string; access_token?: string }

/** A Page token Meta put on a row. Empty when this row has none. Never returned to a caller. */
function pageAccessToken(row: any): string {
  return typeof row?.access_token === 'string' && row.access_token ? String(row.access_token) : ''
}

function rememberManagedPage(pages: ManagedPage[], row: any) {
  const page = publicPage(row)
  if (!page) return
  const access = pageAccessToken(row)
  const existing = pages.find((p) => p.id === page.id)
  if (existing) {
    if (!existing.name && page.name) existing.name = page.name
    if (!existing.access_token && access) existing.access_token = access
    return
  }
  pages.push(access ? { ...page, access_token: access } : page)
}

/**
 * One list of Pages this token can manage.
 * Best-effort: a refusal or a short page stops that list and leaves the pages already collected.
 * The next-page address Meta returns can carry the token, so the next page is asked for with the after cursor.
 */
async function readManagedEdge(token: string, edge: 'me/accounts' | 'me/assigned_pages', pages: ManagedPage[]) {
  let after: string | undefined
  try {
    for (let i = 0; i < 5; i++) {
      const params = new URLSearchParams({ fields: 'id,name,access_token,tasks', limit: '100', access_token: token })
      if (after) params.set('after', after)
      const res = await fetch(`${GRAPH}/${edge}?${params}`)
      const body = await res.json().catch(() => null)
      if (!res.ok || !body) return
      for (const row of body.data || []) rememberManagedPage(pages, row)
      after = body?.paging?.cursors?.after
      if (!body?.paging?.next || !after) return
    }
  } catch {
    // This edge refused. The other list, and a passed Page id, can still answer.
  }
}

/**
 * Pages the token manages, with the Page token when Meta sent one.
 * me/accounts misses Pages a Business Manager only assigned to the System User.
 * me/assigned_pages is that assignment list. The token stays in this list and is never copied into a reply.
 * A refusal of either list leaves the other. Both refusing is an empty list.
 */
async function readManagedPages(token: string): Promise<ManagedPage[]> {
  const pages: ManagedPage[] = []
  await readManagedEdge(token, 'me/accounts', pages)
  await readManagedEdge(token, 'me/assigned_pages', pages)
  return pages
}

/**
 * leadgen_tos_accepted for one Page. true, false, or null when Meta will not say.
 * direct is true only when GET /{page-id}?fields=access_token returned a Page token,
 * which is how a System User proves it manages a Page that neither list named.
 * The Page token is not returned.
 */
async function leadgenTos(pageId: string, token: string, managed: ManagedPage[]): Promise<{ accepted: boolean | null; name: string; direct: boolean }> {
  let pToken = managed.find((p) => p.id === pageId)?.access_token || ''
  let direct = false
  if (!pToken) {
    try {
      const res = await fetch(`${GRAPH}/${encodeURIComponent(pageId)}?fields=access_token&access_token=${encodeURIComponent(token)}`)
      const body = await res.json().catch(() => null)
      const access = pageAccessToken(body)
      if (access) {
        pToken = access
        direct = true
      }
    } catch {
      pToken = ''
    }
  }
  if (!pToken) pToken = token
  try {
    const res = await fetch(`${GRAPH}/${encodeURIComponent(pageId)}?fields=id,name,leadgen_tos_accepted&access_token=${encodeURIComponent(pToken)}`)
    const body = await res.json().catch(() => null)
    const accepted = typeof body?.leadgen_tos_accepted === 'boolean' ? body.leadgen_tos_accepted : null
    return { accepted, name: hideToken(String(body?.name || '')).slice(0, 200), direct }
  } catch {
    return { accepted: null, name: '', direct }
  }
}

const PIXEL_FIELDS = 'id,name,last_fired_time,creation_time,is_unavailable'

function pixelRow(row: any) {
  const id = String(row?.id || '').trim()
  if (!/^\d{5,30}$/.test(id)) return null
  const when = (value: unknown) => {
    const text = hideToken(String(value ?? ''))
    return text ? text.slice(0, 40) : null
  }
  return {
    id,
    name: hideToken(String(row?.name || '')).slice(0, 200),
    last_fired_time: when(row?.last_fired_time),
    creation_time: when(row?.creation_time),
    is_unavailable: row?.is_unavailable == null ? null : Boolean(row.is_unavailable),
  }
}

// GET act_<id>/adspixels only. The next-page address Meta returns carries the
// token, so the next page is asked for with the after cursor, and that
// address is never returned.
async function readAdPixels(account: string, token: string) {
  const pixels: NonNullable<ReturnType<typeof pixelRow>>[] = []
  let after = ''
  for (let page = 0; page < 5; page++) {
    const params: Record<string, string> = { fields: PIXEL_FIELDS, limit: '100' }
    if (after) params.after = after
    const found = await graphGet(`${account}/adspixels`, params, token)
    const rows = Array.isArray(found?.data) ? found.data : []
    for (const row of rows) {
      const shaped = pixelRow(row)
      if (shaped) pixels.push(shaped)
    }
    const next = String(found?.paging?.cursors?.after || '')
    const more = Boolean(found?.paging?.next) && Boolean(next) && next !== after && rows.length > 0
    if (!more) return { pixels, truncated: false }
    if (page === 4) return { pixels, truncated: true }
    after = next
  }
  return { pixels, truncated: false }
}

const AUDIENCE_FIELDS = 'id,name,subtype,approximate_count_lower_bound,approximate_count_upper_bound,delivery_status,operation_status,retention_days,time_created,rule'
const AUDIENCE_FIELDS_NO_RULE = 'id,name,subtype,approximate_count_lower_bound,approximate_count_upper_bound,delivery_status,operation_status,retention_days,time_created'

// GET act_<id>/customaudiences. The next-page address carries the token, so
// only the after cursor is followed, and at most 1,000 rows come back.
// Some subtypes refuse the rule field and fail the whole call. That retries
// once without rule, and those rows come back with rule null.
async function readCustomAudiences(account: string, token: string) {
  const audiences: NonNullable<ReturnType<typeof shapeCustomAudience>>[] = []
  let fields = AUDIENCE_FIELDS
  let after = ''
  let retriedWithoutRule = false
  for (let page = 0; page < 10; page++) {
    const params: Record<string, string> = { fields, limit: '100' }
    if (after) params.after = after
    let found: { data?: unknown; paging?: { cursors?: { after?: string }; next?: string } }
    try {
      found = await graphGet(`${account}/customaudiences`, params, token)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      if (!retriedWithoutRule && page === 0 && /rule|reduce the amount of data/i.test(message)) {
        retriedWithoutRule = true
        fields = AUDIENCE_FIELDS_NO_RULE
        page -= 1
        continue
      }
      throw err
    }
    const rows = Array.isArray(found?.data) ? found.data : []
    for (const row of rows) {
      const shaped = shapeCustomAudience(row)
      if (shaped) audiences.push(shaped)
    }
    const next = String(found?.paging?.cursors?.after || '')
    const more = Boolean(found?.paging?.next) && Boolean(next) && next !== after && rows.length > 0
    if (!more) return { audiences, truncated: false }
    if (page === 9) return { audiences, truncated: true }
    after = next
  }
  return { audiences, truncated: false }
}

// Instagram Business accounts linked to the ad account. A Page-backed
// Instagram account is a different edge and is never read here.
async function readInstagramAccounts(account: string, token: string) {
  const accounts: { id: string; username: string }[] = []
  let after = ''
  for (let page = 0; page < 5; page++) {
    const params: Record<string, string> = { fields: 'id,username', limit: '100' }
    if (after) params.after = after
    const found = await graphGet(`${account}/instagram_accounts`, params, token)
    const rows = Array.isArray(found?.data) ? found.data : []
    for (const row of rows) {
      const id = String(row?.id || '').trim()
      if (!/^\d{5,30}$/.test(id)) continue
      const username = hideToken(String(row?.username || '')).slice(0, 80)
      accounts.push({ id, username })
    }
    const next = String(found?.paging?.cursors?.after || '')
    const more = Boolean(found?.paging?.next) && Boolean(next) && next !== after && rows.length > 0
    if (!more || page === 4) break
    after = next
  }
  return accounts
}

function wantedAudienceIds(change: { custom_audiences_set?: boolean; custom_audiences?: { id: string }[]; excluded_custom_audiences_set?: boolean; excluded_custom_audiences?: { id: string }[] } | null) {
  if (!change) return [] as string[]
  const ids: string[] = []
  if (change.custom_audiences_set) for (const item of change.custom_audiences || []) ids.push(String(item.id))
  if (change.excluded_custom_audiences_set) for (const item of change.excluded_custom_audiences || []) ids.push(String(item.id))
  return ids
}

async function audienceIdsOnAccount(account: string, token: string) {
  const ids = new Set<string>()
  let after = ''
  for (let page = 0; page < 10; page++) {
    const params: Record<string, string> = { fields: 'id', limit: '100' }
    if (after) params.after = after
    const found = await graphGet(`${account}/customaudiences`, params, token)
    const rows = Array.isArray(found?.data) ? found.data : []
    for (const row of rows) {
      const id = String(row?.id || '').trim()
      if (id) ids.add(id)
    }
    const next = String(found?.paging?.cursors?.after || '')
    const more = Boolean(found?.paging?.next) && Boolean(next) && next !== after && rows.length > 0
    if (!more || page === 9) break
    after = next
  }
  return ids
}

async function unknownAudienceError(account: string, token: string, ids: string[], clientName: string) {
  if (!ids.length) return ''
  const known = await audienceIdsOnAccount(account, token)
  const missing = ids.find((id) => !known.has(id))
  return missing ? `Custom audience ${missing} is not on ${clientName}'s ad account. Nothing was changed.` : ''
}

// Budgets are cents everywhere in this codebase and dollars in every
// conversation, so the conversion happens once, here, rather than being
// remembered at each call site.
function budgetCents(value: unknown, field: string): number {
  const n = Math.round(Number(value))
  if (!Number.isFinite(n) || n < 100) {
    throw new Error(`${field} must be at least 100 (that is $1.00 — budgets are in cents).`)
  }
  return n
}

// Spend-flat for a new campaign or a website ad set. The object the money
// comes from keeps at least $5 a day. A lead-form ad set is not this path:
// that one still keeps $1, in create_adset_copy.
const SPEND_FLAT_KEEP_CENTS = 500

// Bid fields that belong to an ad set, never to its targeting, and never
// copied from the ad set the audience came from. A cap without an amount is
// the error "Bid Amount Required For The Bid Strategy Provided".
const BID_KEYS = ['bid_strategy', 'bid_amount', 'bid_constraints', 'bid_adjustments']
const CAP_BID_STRATEGIES = new Set(['LOWEST_COST_WITH_BID_CAP', 'COST_CAP', 'LOWEST_COST_WITH_MIN_ROAS'])

/**
 * What a new ad set may say about bidding.
 *
 * Advantage campaign budget (a daily or lifetime budget on the campaign):
 * the bid strategy lives on the campaign. Every ad set shares it. For
 * LOWEST_COST_WITHOUT_CAP the ad set sends no bid_strategy, bid_amount or
 * bid_constraints. A bid cap, cost cap or minimum ROAS needs that amount on
 * the ad set, and this does not copy or invent one.
 *
 * An ad set that holds its own budget carries the strategy itself.
 * LOWEST_COST_WITHOUT_CAP needs no amount.
 */
function adSetBidFields(cbo: boolean, campaignBidStrategy: unknown): { error?: string; fields: Record<string, unknown> } {
  if (!cbo) return { fields: { bid_strategy: 'LOWEST_COST_WITHOUT_CAP' } }
  const strategy = String(campaignBidStrategy || '').toUpperCase()
  if (!strategy || strategy === 'LOWEST_COST_WITHOUT_CAP') return { fields: {} }
  if (CAP_BID_STRATEGIES.has(strategy)) {
    return {
      error: `This campaign’s bid strategy is ${strategy}, so a new ad set needs a bid amount. This does not copy one and does not set one. Set the campaign to LOWEST_COST_WITHOUT_CAP, then create the ad set. Nothing was created.`,
      fields: {},
    }
  }
  return { fields: {} }
}

function dropBidFields(targeting: Record<string, any>) {
  for (const key of BID_KEYS) delete targeting[key]
  return targeting
}

/** fund_from as the Bot door sends it. level ad_set is the same as adset. */
function fundTarget(raw: unknown): { error?: string; level?: 'campaign' | 'adset'; id?: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { error: 'fund_from is required: { level: "campaign" or "ad_set", id }.' }
  }
  const given = String((raw as { level?: unknown }).level || '').trim()
  const level = given === 'ad_set' ? 'adset' : given
  if (level !== 'campaign' && level !== 'adset') return { error: 'fund_from.level has to be campaign or ad_set.' }
  const id = String((raw as { id?: unknown }).id || '').trim()
  if (!id || id.length > 64) return { error: 'fund_from.id is required: a campaign or an ad set in this client’s ad account.' }
  return { level, id }
}

/** An https landing page. Empty or http is refused. */
function httpsLink(raw: unknown): string {
  const text = String(raw ?? '').trim()
  if (!text || /\s/.test(text) || /^http:\/\//i.test(text)) return ''
  try {
    const u = new URL(text)
    if (u.protocol !== 'https:' || !u.hostname.includes('.')) return ''
    return u.toString()
  } catch {
    return ''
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
 * The places create_adset_copy may write over a copied ad set.
 * Cities are a Meta key plus an optional radius of 10 to 50 miles
 * (left off, or 0, means the city itself). ZIPs are a key and nothing else.
 * A radius outside that band is refused. Nothing is clamped into range.
 * Returns { off: true } when the caller is not replacing places.
 */
/**
 * Categories for a campaign create. Checked before any budget is moved.
 * Omitted stays []. A real category with no country uses ["US"].
 */
function campaignCategoryFields(body: Record<string, any>): { error?: string; fields: Record<string, unknown> } {
  const judged = judgeSpecialAdCategories(body.special_ad_categories, body.special_ad_category_country)
  if (judged.error) return { error: judged.error, fields: {} }
  const fields: Record<string, unknown> = { special_ad_categories: judged.special_ad_categories }
  if (judged.special_ad_category_country) fields.special_ad_category_country = judged.special_ad_category_country
  return { fields }
}

/**
 * A copied ad set going into a restricted special ad category.
 * A bad place list is an error. Age and gender are cleared so the copy
 * does not send a restriction Meta rejects. Other campaigns are unchanged.
 */
function guardSpecialCopy(
  parent: { special_ad_categories?: unknown } | null | undefined,
  targeting: Record<string, any>,
  places: { off?: boolean; geo_locations?: Record<string, unknown>; excluded_geo_locations?: Record<string, unknown> | null }
): { error?: string; note?: string } {
  if (!restrictedSpecial(parent?.special_ad_categories)) return {}
  if (!places.off) {
    const problem = specialGeoProblem(places.geo_locations, places.excluded_geo_locations, 'created')
    if (problem) return { error: problem }
  }
  return prepareRestrictedTargeting(targeting, { auditPlaces: Boolean(places.off), stopped: 'created' })
}

function replacementGeo(body: Record<string, any>): { off?: boolean; error?: string; geo_locations?: Record<string, unknown>; excluded_geo_locations?: Record<string, unknown> | null } {
  if (body.replace_geo !== true) return { off: true }
  const include = normalizeGeoSide(body.geo_locations, 'geo_locations')
  if (include.error) return include
  if (!include.geo || !Object.keys(include.geo).length) return { error: 'geo_locations needs at least one city or ZIP.' }
  const exclude = normalizeGeoSide(body.excluded_geo_locations || {}, 'excluded_geo_locations')
  if (exclude.error) return exclude
  return { geo_locations: include.geo, excluded_geo_locations: exclude.geo && Object.keys(exclude.geo).length ? exclude.geo : null }
}

function normalizeGeoSide(raw: unknown, label: string): { error?: string; geo?: Record<string, unknown> } {
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) return { error: `${label} has to be cities and ZIPs.` }
  const spec = raw as Record<string, unknown>
  for (const key of Object.keys(spec)) {
    if (key !== 'cities' && key !== 'zips') return { error: `${label} can only carry cities and zips.` }
  }
  const cities: Array<Record<string, unknown>> = []
  for (const item of Array.isArray(spec.cities) ? spec.cities : []) {
    const row = item as Record<string, unknown>
    const key = String(row?.key || '').trim()
    if (!/^[0-9]{1,20}$/.test(key)) return { error: 'A city needs the key Meta issued for it.' }
    const sent = row?.radius !== undefined && row?.radius !== null && row?.radius !== ''
    if (!sent || Number(row.radius) === 0) {
      cities.push({ key })
      continue
    }
    const miles = Number(row.radius)
    if (!Number.isInteger(miles) || miles < MIN_RADIUS_MILES || miles > MAX_RADIUS_MILES) {
      return { error: `A city radius has to be 10 to 50 miles, or 0 for the city itself. ${label} has ${String(row.radius)}.` }
    }
    if (row.distance_unit != null && row.distance_unit !== 'mile') return { error: 'distance_unit has to be mile.' }
    cities.push({ key, radius: miles, distance_unit: 'mile' })
  }
  const zips: Array<Record<string, unknown>> = []
  for (const item of Array.isArray(spec.zips) ? spec.zips : []) {
    const row = item as Record<string, unknown>
    const key = String(row?.key || '').trim()
    if (!/^(?:[A-Z]{2}:)?\d{5}$/.test(key)) return { error: 'A ZIP needs the key Meta issued for it.' }
    if (row?.radius !== undefined && row?.radius !== null && row?.radius !== '') return { error: 'A ZIP has no radius.' }
    zips.push({ key })
  }
  const geo: Record<string, unknown> = {}
  if (cities.length) geo.cities = cities
  if (zips.length) geo.zips = zips
  return { geo }
}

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
          'META_ACCESS_TOKEN is not set on this project. Add it under Project Settings > Edge Functions > Secrets.',
      },
      500
    )
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL')!
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!

  let body: Record<string, any>
  try {
    body = await req.json()
  } catch {
    return json({ error: 'Expected a JSON body.' }, 400)
  }

  const action = body.action
  if (isDryRun(body.dry_run)) body.dry_run = true

  // -----------------------------------------------------------------------
  // CREATE PIXEL — one dataset on an ad account. This spends nothing.
  //
  // After the caller check above, and before the client lookup the other
  // actions use. The Bot door passes the ad account it already resolved
  // from the client. ad_account_id is normalized the same way ad_pixels
  // normalizes the stored id. The token stays out of the answer, including
  // when Meta refuses.
  // -----------------------------------------------------------------------
  if (action === 'create_pixel') {
    const pixelAct = pixelAccount(String(body.ad_account_id || ''))
    if (!pixelAct) return json({ error: 'ad_account_id has to be a Meta ad account id.' }, 400)
    const name = String(body.name ?? '').trim()
    if (!name) return json({ error: 'name is needed.' }, 400)
    if (name.length > 120) return json({ error: 'name has to be 120 characters or less.' }, 400)
    if (isDryRun(body.dry_run)) {
      return json({ ok: true, dry_run: true, payload: { name }, ad_account_id: pixelAct, note: 'Checked and nothing was made.' })
    }
    try {
      const made = await graphPost(`${pixelAct}/adspixels`, { name }, token, 'create pixel')
      const id = String(made?.id || '').trim()
      if (!/^\d{5,30}$/.test(id)) {
        return json({ error: 'Meta did not return a pixel id.', ad_account_id: pixelAct }, 502)
      }
      return json({ ok: true, id, name })
    } catch (err) {
      const message = hideToken(err instanceof Error ? err.message : String(err))
      return json({ error: message || 'Meta could not create the pixel.', ad_account_id: pixelAct }, 502)
    }
  }

  // -----------------------------------------------------------------------
  // CREATE CUSTOM AUDIENCE — one audience on an ad account. This spends
  // nothing. After the caller check, before the client lookup. The Bot
  // door passes the ad account it already resolved, plus the rule it built.
  // Graph v21 infers the subtype from the rule. subtype is not required and
  // is not sent: with a rule, subtype ENGAGEMENT makes v21 run the legacy
  // event-name check and answer (#2654) even when the event is page_engaged.
  // The working shape is event_sources + retention_seconds + filter. prefill
  // is always on. rule is posted as one JSON string by graphPost.
  // -----------------------------------------------------------------------
  if (action === 'create_custom_audience') {
    const audienceAct = pixelAccount(String(body.ad_account_id || ''))
    if (!audienceAct) return json({ error: 'ad_account_id has to be a Meta ad account id.' }, 400)
    const name = String(body.name ?? '').trim()
    if (!name) return json({ error: 'name is needed.' }, 400)
    if (name.length > 200) return json({ error: 'name has to be 200 characters or less.' }, 400)
    const rule = body.rule
    if (!rule || typeof rule !== 'object' || Array.isArray(rule)) {
      return json({ error: 'rule has to be the audience rule object.' }, 400)
    }
    if (isDryRun(body.dry_run)) {
      return json({ ok: true, dry_run: true, payload: { name, prefill: true, rule }, ad_account_id: audienceAct, note: 'Checked and nothing was made.' })
    }
    try {
      const made = await graphPost(`${audienceAct}/customaudiences`, { name, prefill: true, rule }, token, 'create custom audience')
      const id = String(made?.id || '').trim()
      if (!/^\d{5,30}$/.test(id)) {
        return json({ error: 'Meta did not return an audience id.', ad_account_id: audienceAct }, 502)
      }
      return json({ ok: true, id, name: String(made?.name || name).slice(0, 200) })
    } catch (err) {
      const message = hideToken(err instanceof Error ? err.message : String(err))
      return json({ error: message || 'Meta could not create the custom audience.', ad_account_id: audienceAct }, 502)
    }
  }

  // -----------------------------------------------------------------------
  // PAGE LEAD TERMS — which Page this ad account promotes, and whether that
  // Page has accepted Meta's Lead Ads terms. Read only.
  //
  // After the caller check above. client_id is optional: the Bot door asks
  // with it, and a call that only has an ad account or a Page id still
  // answers. A client with no Page saved is a normal case, not an error.
  // Pages come from promote_pages, me/accounts, and me/assigned_pages.
  // A Page id the caller names is also a managed Page when Meta returns a
  // Page token for that id. An id with no Page token is not added.
  // The Page token used for leadgen_tos_accepted is the same one lead-forms
  // uses and is never returned. Meta's refusal comes back with the token
  // stripped out.
  // -----------------------------------------------------------------------
  if (action === 'page_lead_terms') {
    const clientId = String(body.client_id || '').trim()
    let client: { id: string; name: string; meta_ad_account_id?: string | null; meta_page_id?: string | null } | null = null
    if (clientId) {
      try {
        const res = await fetch(
          `${supabaseUrl}/rest/v1/clients?select=id,name,meta_ad_account_id,meta_page_id&id=eq.${encodeURIComponent(clientId)}`,
          { headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` } }
        )
        if (!res.ok) return json({ error: 'Could not read that client.' }, 502)
        client = (await res.json())?.[0] || null
      } catch (err) {
        return json({ error: hideToken(err instanceof Error ? err.message : String(err)) || 'Could not read that client.' }, 502)
      }
      if (!client) return json({ error: 'That client was not found.' }, 400)
    }

    const passedAccount = String(body.ad_account_id || '').trim()
    let account = ''
    if (passedAccount) {
      account = pixelAccount(passedAccount)
      if (!account) return json({ error: 'ad_account_id has to be a Meta ad account id.' }, 400)
    } else if (client?.meta_ad_account_id) {
      account = pixelAccount(String(client.meta_ad_account_id))
    }

    let promote: { id: string; name: string }[] = []
    if (account) {
      try {
        promote = await readPromotePages(account, token)
      } catch {
        // Best-effort. The managed Pages and a passed Page id can still answer.
        promote = []
      }
    }

    const managedFull = await readManagedPages(token)
    const requested = String(body.page_id || '').trim()
    const savedRaw = String(client?.meta_page_id || '').trim()
    const requestedId = PAGE_ID.test(requested) ? requested : ''
    const savedId = PAGE_ID.test(savedRaw) ? savedRaw : ''
    const sole = promote.length === 1 ? promote[0].id : ''
    const target = requestedId || savedId || sole || ''

    let accepted: boolean | null = null
    let pageName = ''
    let direct = false
    if (target) {
      const tos = await leadgenTos(target, token, managedFull)
      accepted = tos.accepted
      pageName = tos.name
      direct = tos.direct === true
    }
    if (!pageName && target) {
      pageName = promote.find((p) => p.id === target)?.name || managedFull.find((p) => p.id === target)?.name || ''
    }

    const managedPages = managedFull.map(({ id, name }) => ({ id, name }))
    // Only a Page id the caller named, and only when Meta handed back a Page
    // token for it. A saved id or the sole promote Page is already covered
    // above. An id Meta did not confirm stays off this list.
    if (requestedId && direct && !managedPages.some((p) => p.id === requestedId)) {
      managedPages.push({ id: requestedId, name: pageName || requestedId })
    }

    return json({
      ok: true,
      client_id: client?.id || null,
      saved_page_id: savedRaw || null,
      page_id: target || null,
      page_name: pageName || null,
      ad_account_id: account || null,
      promote_pages: promote,
      managed_pages: managedPages,
      leadgen_tos_accepted: accepted,
      tos_url: tosUrl(target),
    })
  }

  const clientId = body.client_id
  if (!clientId) return json({ error: 'client_id is required.' }, 400)

  try {
    // The ad account comes from the CRM, never from the request. A caller
    // cannot name someone else's account and have this token act on it.
    const res = await fetch(
      `${supabaseUrl}/rest/v1/clients?select=id,name,meta_ad_account_id,meta_page_id,meta_pixel_id` +
        `&id=eq.${encodeURIComponent(clientId)}`,
      { headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` } }
    )
    const client = (await res.json())?.[0]
    if (!client) return json({ error: 'That client was not found.' }, 400)
    if (!client.meta_ad_account_id) {
      return json({ error: `${client.name} has no Meta ad account connected.` }, 400)
    }
    const account = actId(client.meta_ad_account_id)

    // -----------------------------------------------------------------------
    // AD PIXELS — the pixels on this client's ad account, read live.
    //
    // The Bot door's meta_ad_account action asks for this. GET only, the
    // same System User token as every other action here (META_ACCESS_TOKEN).
    // The token stays in the query string and is never put in the answer.
    // Meta's own error comes back as the message, not a 500.
    // -----------------------------------------------------------------------
    if (action === 'ad_pixels') {
      const pixelAct = pixelAccount(client.meta_ad_account_id)
      if (!pixelAct) {
        return json({ error: `${client.name} has no Meta ad account id on file.` }, 400)
      }
      try {
        const read = await readAdPixels(pixelAct, token)
        return json({
          client: client.name,
          ad_account_id: pixelAct,
          pixels: read.pixels,
          ...(read.truncated ? { truncated: true } : {}),
        })
      } catch (err) {
        const message = hideToken(err instanceof Error ? err.message : String(err))
        return json({ error: message || 'Meta could not list the pixels.', ad_account_id: pixelAct }, 502)
      }
    }

    // -----------------------------------------------------------------------
    // AD ACCOUNT STATUS — whether this client's account can run ads, and
    // which business portfolio owns it. Read only. The account comes from
    // the client row. Funding is Meta's masked type and display_string only.
    // Ownership is a second GET so a refused optional field cannot fail the
    // status read.
    // -----------------------------------------------------------------------
    if (action === 'ad_account_status') {
      const pixelAct = pixelAccount(client.meta_ad_account_id)
      if (!pixelAct) {
        return json({ error: `${client.name} has no Meta ad account id on file.` }, 400)
      }
      try {
        const raw = await graphGet(
          pixelAct,
          { fields: 'account_status,disable_reason,funding_source_details,amount_spent,spend_cap,balance,currency' },
          token
        )
        let ownership
        try {
          const owned = await graphGet(pixelAct, { fields: 'business{id,name},owner' }, token)
          ownership = shapeAccountBusiness(owned)
        } catch (ownErr) {
          const ownMessage = hideToken(ownErr instanceof Error ? ownErr.message : String(ownErr))
          ownership = unreadAccountBusiness(ownMessage || 'Meta could not read which business owns this ad account.')
        }
        return json({
          client: client.name,
          ad_account_id: pixelAct,
          ...shapeAccountStatus(raw),
          ...ownership,
        })
      } catch (err) {
        const message = hideToken(err instanceof Error ? err.message : String(err))
        return json({ error: message || 'Meta could not read the ad account status.', ad_account_id: pixelAct }, 502)
      }
    }

    // -----------------------------------------------------------------------
    // CUSTOM AUDIENCES — the audiences on this client's ad account. Read
    // only. The token stays out of the answer.
    // -----------------------------------------------------------------------
    if (action === 'custom_audiences') {
      try {
        const read = await readCustomAudiences(account, token)
        return json({
          ok: true,
          client: client.name,
          ad_account_id: account,
          audiences: read.audiences,
          ...(read.truncated ? { truncated: true } : {}),
        })
      } catch (err) {
        const message = hideToken(err instanceof Error ? err.message : String(err))
        return json({ error: message || 'Meta could not list the custom audiences.', ad_account_id: account }, 502)
      }
    }

    // -----------------------------------------------------------------------
    // INSTAGRAM BUSINESS — accounts linked on act_<id>/instagram_accounts.
    // A Page-backed Instagram account is not this list and is not read.
    // -----------------------------------------------------------------------
    if (action === 'instagram_accounts') {
      try {
        const instagram = await readInstagramAccounts(account, token)
        return json({ ok: true, client: client.name, ad_account_id: account, instagram_accounts: instagram })
      } catch (err) {
        const message = hideToken(err instanceof Error ? err.message : String(err))
        return json({ error: message || 'Meta could not list the Instagram accounts.', ad_account_id: account }, 502)
      }
    }

    // -----------------------------------------------------------------------
    // AD PREVIEW — what the ad actually looks like.
    //
    // Fetched on demand rather than synced, because Meta's creative and
    // preview URLs are signed and expire. Storing one would mean a reports
    // page full of broken images a day later; asking at the moment somebody
    // clicks an ad costs one call and is always right.
    //
    // Three things come back, best first. The rendered preview is the real
    // article — Meta draws the ad as it appears in the feed, chrome and all.
    // image_url is the creative's own image, which is what the Studio
    // composited. thumbnail_url is small and exists for nearly everything, so
    // it is the last resort rather than the first choice.
    // -----------------------------------------------------------------------
    if (action === 'ad_preview') {
      const adId = String(body.ad_id || '').trim()
      if (!adId) return json({ error: 'ad_id is required.' }, 400)

      const ad = await graphGet(
        encodeURIComponent(adId),
        {
          fields:
            'id,name,account_id,effective_status,creative{id,name,thumbnail_url,image_url,body,title}',
        },
        token
      )

      // The ad id arrives in the request and this token can read every
      // client's account, so the account it belongs to is checked against the
      // client the caller named -- the same rule publishing uses.
      if (actId(String(ad?.account_id || '')) !== account) {
        return json({ error: `That ad does not belong to ${client.name}'s ad account.` }, 400)
      }

      // Which surfaces to render. All three verified against the live API on a
      // real ad -- each comes back as an embeddable iframe rather than a login
      // wall. Feed and story are the two the Studio crops differently, so
      // seeing both side by side is the point; desktop is there because it is
      // the one a client is most likely to be shown on a call.
      const FORMATS = [
        { key: 'feed', format: 'MOBILE_FEED_STANDARD' },
        { key: 'story', format: 'INSTAGRAM_STORY' },
        { key: 'desktop', format: 'DESKTOP_FEED_STANDARD' },
      ]

      const previews: Record<string, unknown>[] = []
      for (const f of FORMATS) {
        try {
          const res = await graphGet(
            `${encodeURIComponent(adId)}/previews`,
            { ad_format: f.format },
            token
          )
          const body = (res?.data || [])[0]?.body
          if (body) previews.push({ key: f.key, format: f.format, iframe: body })
        } catch {
          // A format Meta will not render for this creative is not an error,
          // it is one fewer preview. The image below still shows the ad.
        }
      }

      return json({
        ad_id: ad.id,
        name: ad.name,
        status: ad.effective_status,
        creative_id: ad.creative?.id || null,
        image_url: ad.creative?.image_url || null,
        thumbnail_url: ad.creative?.thumbnail_url || null,
        body: ad.creative?.body || null,
        title: ad.creative?.title || null,
        previews,
      })
    }

    // -----------------------------------------------------------------------
    // AD COPY — the words on the ads, as Meta holds them.
    //
    // An ad built in Ads Manager with "multiple text options" carries up to
    // five primary texts, headlines and descriptions in asset_feed_spec, and
    // Meta mixes them per viewer; an ad built the plain way carries one of
    // each inside object_story_spec (link_data for an image, video_data for a
    // video). Both shapes are read, so the CRM can show a live ad's words as
    // lists rather than guessing which shape it was built in. Added
    // 2026-11-10 to read Don Air's hand-built ads (three of each, with
    // emojis) and give the Studio the same.
    // -----------------------------------------------------------------------
    if (action === 'ad_copy') {
      const adId = String(body.ad_id || '').trim()
      // `raw: true` also returns the two specs as Meta holds them, which is
      // how the shape of a hand-built text-options creative was learned.
      const raw = body.raw === true
      const fields =
        `id,name,adset_id,account_id,effective_status,creative{id,name,body,title,object_story_spec,asset_feed_spec${raw ? '' : '{bodies,titles,descriptions,call_to_action_types}'}}`
      const found: Record<string, any>[] = adId
        ? [await graphGet(encodeURIComponent(adId), { fields }, token)]
        : (await graphGet(`${account}/ads`, { fields, limit: '100' }, token))?.data || []
      // Same rule as ad_preview: an id arrives in the request and this token
      // reads every account, so the ad has to belong to the client named.
      const own = found.filter((ad) => actId(String(ad?.account_id || client.meta_ad_account_id)) === account)
      if (adId && !own.length) return json({ error: `That ad does not belong to ${client.name}'s ad account.` }, 400)

      const texts = (arr: unknown): string[] =>
        Array.isArray(arr) ? arr.map((x: any) => String(x?.text ?? '').trim()).filter(Boolean) : []
      const one = (...vals: unknown[]): string[] => {
        const v = vals.map((x) => String(x ?? '').trim()).find(Boolean)
        return v ? [v] : []
      }
      const ads = own.map((ad) => {
        const c = ad.creative || {}
        const feed = c.asset_feed_spec || {}
        const story = c.object_story_spec || {}
        const link = story.link_data || {}
        const video = story.video_data || {}
        const bodies = texts(feed.bodies)
        const titles = texts(feed.titles)
        const descs = texts(feed.descriptions)
        return {
          ad_id: ad.id,
          name: ad.name,
          adset_id: ad.adset_id || null,
          status: ad.effective_status || null,
          creative_id: c.id || null,
          primary_texts: bodies.length ? bodies : one(link.message, video.message, c.body),
          headlines: titles.length ? titles : one(link.name, video.title, c.title),
          descriptions: descs.length ? descs : one(link.description, video.link_description),
          call_to_action_types: Array.isArray(feed.call_to_action_types) ? feed.call_to_action_types : [],
          // How the ad was built: text options Meta mixes, or one fixed set.
          text_options: bodies.length > 1 || titles.length > 1 || descs.length > 1,
          ...(raw ? { spec: { object_story_spec: story, asset_feed_spec: feed } } : {}),
        }
      })
      return json({ client: client.name, ad_account: client.meta_ad_account_id, ads })
    }

    // -----------------------------------------------------------------------
    // OVERVIEW — the whole account structure in one call.
    // -----------------------------------------------------------------------
    if (action === 'overview') {
      const [campaigns, adsets, ads] = await Promise.all([
        graphGet(
          `${account}/campaigns`,
          {
            fields:
              'id,name,objective,status,effective_status,daily_budget,lifetime_budget,created_time,special_ad_categories,special_ad_category_country',
            limit: '100',
          },
          token
        ),
        graphGet(
          `${account}/adsets`,
          {
            fields:
              'id,name,campaign_id,status,effective_status,daily_budget,lifetime_budget,optimization_goal,billing_event,start_time,end_time',
            limit: '200',
          },
          token
        ),
        graphGet(
          `${account}/ads`,
          { fields: 'id,name,adset_id,campaign_id,status,effective_status', limit: '300' },
          token
        ),
      ])

      return json({
        client: client.name,
        ad_account: client.meta_ad_account_id,
        campaigns: campaigns.data || [],
        adsets: adsets.data || [],
        ads: ads.data || [],
      })
    }

    // -----------------------------------------------------------------------
    // TARGETING — where each ad set is aimed, read off Meta (2026-11-16: "can
    // you see zip codes for Don Air Co on Meta"). One compact row per ad
    // set: the zips, the cities with their radius, pinned points, regions,
    // countries, the age range, and whether the ad set is live. Read only.
    // -----------------------------------------------------------------------
    if (action === 'targeting') {
      const found = await graphGet(
        `${account}/adsets`,
        { fields: 'id,name,campaign_id,status,effective_status,daily_budget,targeting', limit: '200' },
        token
      )
      const place = (x: any) => ({
        name: String(x?.name || x?.key || ''),
        region: String(x?.region || ''),
        radius: x?.radius != null ? Number(x.radius) : undefined,
        unit: x?.distance_unit || undefined,
      })
      const adsets = (found.data || []).map((a: any) => {
        const t = a.targeting || {}
        const g = t.geo_locations || {}
        const x = t.excluded_geo_locations || {}
        return {
          id: a.id,
          name: a.name,
          campaign_id: a.campaign_id,
          status: a.effective_status || a.status,
          live: String(a.effective_status || a.status || '').toUpperCase() === 'ACTIVE',
          daily_budget: a.daily_budget ? Number(a.daily_budget) / 100 : null,
          age: [t.age_min, t.age_max].filter((v) => v != null).join(' to ') || null,
          geo: {
            zips: (g.zips || []).map((z: any) => String(z.key || '').replace(/^US:/, '')),
            cities: (g.cities || []).map(place),
            points: (g.custom_locations || []).map((p: any) => ({ name: String(p.name || p.address_string || ''), lat: p.latitude, lng: p.longitude, radius: p.radius, unit: p.distance_unit })),
            regions: (g.regions || []).map((r: any) => String(r.name || r.key || '')),
            countries: g.countries || [],
            places: (g.places || []).map(place),
          },
          excluded: {
            zips: (x.zips || []).map((z: any) => String(z.key || '').replace(/^US:/, '')),
            cities: (x.cities || []).map(place),
            regions: (x.regions || []).map((r: any) => String(r.name || r.key || '')),
          },
        }
      })
      return json({ client: client.name, ad_account: client.meta_ad_account_id, adsets })
    }

    // -----------------------------------------------------------------------
    // ONE AD SET'S TARGETING — the places, age and gender on a single ad set
    // in this client's account. Read only. location_types is returned as Meta
    // stores it; this call does not write.
    // -----------------------------------------------------------------------
    if (action === 'adset_targeting') {
      const adSetId = String(body.ad_set_id || '').trim()
      if (!adSetId) return json({ error: 'ad_set_id is required.' }, 400)
      const found = await graphGet(
        encodeURIComponent(adSetId),
        { fields: 'id,name,account_id,campaign_id,effective_status,status,targeting' },
        token
      )
      if (actId(String(found?.account_id || '')) !== account) {
        return json({ error: `That ad set does not belong to ${client.name}'s ad account.` }, 400)
      }
      const t = found?.targeting || {}
      return json({
        ok: true,
        id: String(found.id),
        name: String(found.name || found.id),
        campaign_id: String(found.campaign_id || ''),
        status: String(found.effective_status || found.status || ''),
        geo_locations: t.geo_locations || {},
        excluded_geo_locations: t.excluded_geo_locations || {},
        age_min: t.age_min ?? null,
        age_max: t.age_max ?? null,
        genders: Array.isArray(t.genders) ? t.genders : [],
        ...readTargetingFields(t),
      })
    }

    // -----------------------------------------------------------------------
    // AD LEAD FORMS — which instant form or website each ad uses. Read only.
    // The creative's call_to_action.value.lead_gen_form_id, including
    // link_data, video_data and asset_feed_spec. A form name is a best-effort
    // Graph read and is left off when Meta will not name it. Nothing is posted.
    // -----------------------------------------------------------------------
    if (action === 'ad_lead_forms') {
      const MAX_ADS = 100
      const MAX_IDS = 50
      const safeId = (value: unknown) => {
        const id = String(value ?? '').trim()
        return /^[A-Za-z0-9_]{1,40}$/.test(id) ? id : ''
      }
      const adSetId = body.ad_set_id == null || String(body.ad_set_id).trim() === '' ? '' : safeId(body.ad_set_id)
      if (body.ad_set_id != null && String(body.ad_set_id).trim() !== '' && !adSetId) {
        return json({ error: 'ad_set_id has to be an ad set id from this client’s account.' }, 400)
      }
      let adIds: string[] = []
      if (body.ad_ids != null) {
        if (!Array.isArray(body.ad_ids)) return json({ error: 'ad_ids has to be a list of ad ids, 50 at most.' }, 400)
        if (body.ad_ids.length > MAX_IDS) return json({ error: 'ad_ids takes 50 ads at most.' }, 400)
        if (!body.ad_ids.length) return json({ error: 'ad_ids needs at least one id, or leave it off to list the ads in the account.' }, 400)
        const seen = new Set<string>()
        for (const item of body.ad_ids) {
          if (item == null || typeof item === 'object') return json({ error: 'Each entry in ad_ids has to be an ad id from this client’s account.' }, 400)
          const id = safeId(item)
          if (!id) return json({ error: 'Each entry in ad_ids has to be an ad id from this client’s account.' }, 400)
          if (!seen.has(id)) {
            seen.add(id)
            adIds.push(id)
          }
        }
      }

      const fields =
        'id,name,effective_status,adset_id,campaign_id,account_id,creative{id,object_url,call_to_action_type,call_to_action,object_story_spec,asset_feed_spec}'
      let foundAds: Record<string, any>[] = []
      let truncated = false
      if (adIds.length) {
        const loaded = await Promise.all(
          adIds.map(async (id) => {
            try {
              return await graphGet(encodeURIComponent(id), { fields }, token)
            } catch (err) {
              // A missing id is not this client's ad. Anything else still fails the read.
              const status = err instanceof GraphError ? Number(err.detail?.status) : 0
              if (status === 400 || status === 404) return null
              throw err
            }
          })
        )
        for (let i = 0; i < adIds.length; i++) {
          const ad = loaded[i]
          if (!ad || actId(String(ad.account_id || '')) !== account) {
            return json({ error: `The ad ${adIds[i]} is not in ${client.name}'s ad account.` }, 400)
          }
          if (adSetId && String(ad.adset_id || '') !== adSetId) {
            return json({ error: `The ad ${adIds[i]} is not in that ad set.` }, 400)
          }
          foundAds.push(ad)
        }
      } else if (adSetId) {
        const adSet = await graphGet(encodeURIComponent(adSetId), { fields: 'id,account_id' }, token)
        if (actId(String(adSet?.account_id || '')) !== account) {
          return json({ error: `That ad set does not belong to ${client.name}'s ad account.` }, 400)
        }
        const found = await graphGet(`${encodeURIComponent(adSetId)}/ads`, { fields, limit: String(MAX_ADS) }, token)
        foundAds = Array.isArray(found?.data) ? found.data : []
        truncated = Boolean(found?.paging?.next)
      } else {
        const found = await graphGet(`${account}/ads`, { fields, limit: String(MAX_ADS) }, token)
        foundAds = Array.isArray(found?.data) ? found.data : []
        truncated = Boolean(found?.paging?.next)
      }

      if (!adIds.length && foundAds.length > MAX_ADS) {
        foundAds = foundAds.slice(0, MAX_ADS)
        truncated = true
      }
      const own = foundAds.filter((ad) => !ad?.account_id || actId(String(ad.account_id)) === account)
      const rows = own.map((ad) => {
        const creative = ad?.creative && typeof ad.creative === 'object' ? ad.creative : null
        const parsed = leadFormFromCreative(creative)
        return {
          ad_id: String(ad.id || ''),
          name: String(ad.name || ''),
          effective_status: String(ad.effective_status || ''),
          ad_set_id: String(ad.adset_id || ''),
          campaign_id: String(ad.campaign_id || ''),
          creative_id: creative?.id ? String(creative.id) : null,
          lead_form_id: parsed.lead_form_id,
          destination: parsed.destination,
          link: parsed.link,
          cta_type: parsed.cta_type,
        }
      })

      // The form's name is optional. A miss here still returns the id.
      const formIds = [...new Set(rows.map((row) => row.lead_form_id).filter(Boolean))] as string[]
      const names = new Map<string, string>()
      if (formIds.length) {
        try {
          const named =
            formIds.length === 1
              ? { [formIds[0]]: await graphGet(encodeURIComponent(formIds[0]), { fields: 'id,name' }, token) }
              : await graphGet('', { ids: formIds.join(','), fields: 'id,name' }, token)
          for (const id of formIds) {
            const hit = named?.[id]
            const name = hit && !hit.error ? String(hit.name || '').trim() : ''
            if (name) names.set(id, name)
          }
        } catch {
          // Best effort. The lead_form_id on each ad is the part that matters.
        }
      }
      const ads = rows.map((row) => (row.lead_form_id && names.get(row.lead_form_id) ? { ...row, lead_form_name: names.get(row.lead_form_id) } : row))

      return json({
        ok: true,
        ads,
        limit: adIds.length ? adIds.length : MAX_ADS,
        ...(truncated ? { truncated: true } : {}),
      })
    }

    // -----------------------------------------------------------------------
    // PLACE SEARCH — Meta's Targeting Search, cities or ZIPs.
    // The Bot door uses this to turn "Meridian, MS" or "Burnaby, BC" into a
    // location key. country_code left off stays US, so the existing US
    // search is unchanged. Read only. The same token as every other call here.
    // -----------------------------------------------------------------------
    if (action === 'search_geolocation') {
      const q = String(body.q || '').replace(/\s+/g, ' ').trim()
      const kind = String(body.location_type || '').trim()
      const country = String(body.country_code || 'US').trim().toUpperCase() || 'US'
      if (kind !== 'city' && kind !== 'zip') return json({ error: 'location_type has to be city or zip.' }, 400)
      if (q.length < 2) return json({ error: 'q is needed: a city or a ZIP.' }, 400)
      if (!/^[A-Z]{2}$/.test(country)) return json({ error: 'country_code has to be a 2-letter country code.' }, 400)
      const found = await graphGet(
        'search',
        {
          type: 'adgeolocation',
          location_types: JSON.stringify([kind]),
          q,
          country_code: country,
          limit: '25',
        },
        token
      )
      const locations = (found.data || [])
        .map((row: any) => ({
          key: String(row.key || ''),
          name: String(row.name || ''),
          type: String(row.type || kind),
          region: String(row.region || ''),
          country_code: String(row.country_code || ''),
          primary_city: String(row.primary_city || ''),
        }))
        .filter((row: { key: string; type: string; country_code: string }) => row.key && row.type === kind && row.country_code === country)
      return json({ locations })
    }

    // -----------------------------------------------------------------------
    // AD PLACEMENT ASSETS — which image a creative serves to Stories, Reels
    // and the feed. Read only. One ad, and it has to be in this account.
    // Image URLs from adimages can carry the access token; that is stripped
    // before anything is returned. Nothing is posted.
    // -----------------------------------------------------------------------
    if (action === 'ad_placement_assets') {
      const adId = String(body.ad_id || '').trim()
      if (!/^[A-Za-z0-9_]{1,40}$/.test(adId)) {
        return json({ error: 'ad_id is needed: an ad in this client’s ad account.' }, 400)
      }
      const fields =
        'id,name,effective_status,adset_id,campaign_id,account_id,creative{id,object_story_spec,asset_feed_spec}'
      let ad: Record<string, any>
      try {
        ad = await graphGet(encodeURIComponent(adId), { fields }, token)
      } catch (err) {
        const status = err instanceof GraphError ? Number(err.detail?.status) : 0
        if (status === 400 || status === 404) {
          return json({ error: `The ad ${adId} is not in ${client.name}'s ad account.` }, 400)
        }
        throw err
      }
      if (actId(String(ad?.account_id || '')) !== account) {
        return json({ error: `The ad ${adId} is not in ${client.name}'s ad account.` }, 400)
      }
      const creative = ad?.creative && typeof ad.creative === 'object' ? ad.creative : null
      const hashes = hashesFromCreative(creative).map((row) => row.hash)
      let byHash: Record<string, { width: number | null; height: number | null; url: string | null; name: string | null }> = {}
      if (hashes.length) {
        try {
          const found = await graphGet(
            `${account}/adimages`,
            { hashes: JSON.stringify(hashes), fields: 'hash,width,height,url,name' },
            token
          )
          byHash = adImagesByHash(found)
        } catch {
          // The creative is still readable without pixel sizes.
        }
      }
      const parsed = placementFromCreative(creative, byHash)
      return json({
        ok: true,
        ad_id: String(ad.id || adId),
        name: String(ad.name || ''),
        effective_status: String(ad.effective_status || ''),
        ad_set_id: String(ad.adset_id || ''),
        campaign_id: String(ad.campaign_id || ''),
        creative_id: creative?.id ? String(creative.id) : null,
        ...parsed,
      })
    }

    // -----------------------------------------------------------------------
    // LIFETIME LEADS — one ad, date_preset maximum. Read only. The first
    // matching lead action type wins, the same rule as the nightly sync.
    // -----------------------------------------------------------------------
    if (action === 'ad_lifetime_leads') {
      const adId = String(body.ad_id || '').trim()
      if (!adId) return json({ error: 'ad_id is required.' }, 400)
      const ad = await graphGet(encodeURIComponent(adId), { fields: 'id,account_id' }, token)
      if (actId(String(ad?.account_id || '')) !== account) {
        return json({ error: `That ad does not belong to ${client.name}'s ad account.` }, 400)
      }
      const data = await graphGet(`${encodeURIComponent(adId)}/insights`, { fields: 'actions', date_preset: 'maximum', limit: '100' }, token)
      const rows = Array.isArray(data?.data) ? data.data : []
      let leads = 0
      for (const row of rows) leads += leadsFromActions(row?.actions)
      return json({ ok: true, ad_id: adId, leads })
    }

    // -----------------------------------------------------------------------
    // AD ACTIVITY — Meta's account activity log, filtered to this ad.
    // Read only. A token without ads_read of the activity log comes back
    // as an empty list and a note, not a failure.
    // -----------------------------------------------------------------------
    if (action === 'ad_activity') {
      const adId = String(body.ad_id || '').trim()
      if (!adId) return json({ error: 'ad_id is required.' }, 400)
      const ad = await graphGet(encodeURIComponent(adId), { fields: 'id,account_id' }, token)
      if (actId(String(ad?.account_id || '')) !== account) {
        return json({ error: `That ad does not belong to ${client.name}'s ad account.` }, 400)
      }
      try {
        const data = await graphGet(`${account}/activities`, {
          fields: 'event_type,event_time,actor_name,object_id',
          oid: adId,
          limit: '50',
        }, token)
        const rows = Array.isArray(data?.data) ? data.data : []
        const activities = rows
          .filter((row) => String(row?.object_id || '') === adId)
          .map((row) => ({
            event_type: String(row?.event_type || ''),
            event_time: row?.event_time ?? null,
            actor_name: String(row?.actor_name || ''),
          }))
        return json({ ok: true, ad_id: adId, activities })
      } catch (err) {
        if (err instanceof GraphError) {
          const code = Number(err.detail?.code)
          if (code === 10 || code === 200 || code === 190) {
            return json({
              ok: true,
              ad_id: adId,
              activities: [],
              note: 'This token cannot read Meta’s activity log. The CRM’s own pause history is still on the account read.',
            })
          }
        }
        throw err
      }
    }

    // -----------------------------------------------------------------------
    // INSIGHTS — numbers straight from Meta rather than the CRM's nightly copy,
    // so the chat can answer "how did yesterday go" without waiting for a sync.
    // -----------------------------------------------------------------------
    if (action === 'insights') {
      const level = String(body.level || 'campaign')
      if (!LEVELS.has(level)) return json({ error: `Unknown level "${level}".` }, 400)

      const objectId = body.object_id ? String(body.object_id) : ''
      const path = objectId ? `${encodeURIComponent(objectId)}/insights` : `${account}/insights`

      const found = await graphGet(
        path,
        {
          fields: 'campaign_name,adset_name,ad_name,spend,impressions,clicks,actions,ctr,cpc',
          level,
          date_preset: String(body.date_preset || 'last_7d'),
          limit: '200',
        },
        token
      )
      return json({ insights: found.data || [] })
    }

    // -----------------------------------------------------------------------
    // UPDATE — change something that already exists.
    // -----------------------------------------------------------------------
    if (action === 'update') {
      const level = String(body.level || '')
      const objectId = String(body.object_id || '').trim()
      if (!LEVELS.has(level)) return json({ error: `Unknown level "${level}".` }, 400)
      if (!objectId) return json({ error: 'object_id is required.' }, 400)

      const allowed = EDITABLE[level]
      const fields: Record<string, unknown> = {}

      if (body.status !== undefined) {
        const status = String(body.status).toUpperCase()
        if (status === 'ARCHIVED' && level !== 'ad') {
          return json({ error: 'Archive is only for an ad. An ad set or a campaign is left as it is.' }, 400)
        }
        if (status !== 'ARCHIVED' && !STATUSES.has(status)) {
          return json({ error: 'status must be ACTIVE or PAUSED.' }, 400)
        }
        fields.status = status
      }
      if (body.name !== undefined) fields.name = String(body.name)
      if (body.daily_budget_cents !== undefined) {
        fields.daily_budget = budgetCents(body.daily_budget_cents, 'daily_budget_cents')
      }
      if (body.lifetime_budget_cents !== undefined) {
        fields.lifetime_budget = budgetCents(body.lifetime_budget_cents, 'lifetime_budget_cents')
      }
      if (body.bid_amount_cents !== undefined) {
        fields.bid_amount = budgetCents(body.bid_amount_cents, 'bid_amount_cents')
      }
      if (body.start_time !== undefined) fields.start_time = String(body.start_time)
      if (body.end_time !== undefined) fields.end_time = String(body.end_time)

      // September 2026: Meta retired geo_locations.location_types and refuses
      // to publish any ad set still carrying it (#1870194). Every ad set the
      // CRM built before then has it. Targeting can only be written whole, so
      // this reads the ad set's current spec, removes that one field, and
      // writes the rest back unchanged.
      if (body.drop_location_types === true) {
        if (level !== 'adset') return json({ error: 'drop_location_types only applies to an ad set.' }, 400)
        const current = await graphGet(encodeURIComponent(objectId), { fields: 'targeting,account_id' }, token)
        if (actId(String(current?.account_id || '')) !== account) {
          return json({ error: `That ad set does not belong to ${client.name}'s ad account.` }, 400)
        }
        const targeting = { ...(current?.targeting || {}) }
        if (targeting.geo_locations && typeof targeting.geo_locations === 'object') {
          const geo = { ...(targeting.geo_locations as Record<string, unknown>) }
          if (!('location_types' in geo)) {
            return json({ ok: true, level, object_id: objectId, changed: {}, note: 'No location_types on this ad set; nothing to remove.' })
          }
          delete geo.location_types
          targeting.geo_locations = geo
        }
        fields.targeting = targeting
      }

      for (const key of Object.keys(fields)) {
        if (!allowed.has(key)) {
          return json({ error: `${key} cannot be changed on a ${level}.` }, 400)
        }
      }
      if (Object.keys(fields).length === 0) {
        return json({ error: 'Nothing to change — no editable field was given.' }, 400)
      }

      // ARCHIVED cannot be undone in Meta, and it only comes off the 50-ad
      // limit when the ad is already paused. A live ad is left alone.
      if (fields.status === 'ARCHIVED') {
        const current = await graphGet(encodeURIComponent(objectId), { fields: 'id,status,account_id' }, token)
        if (actId(String(current?.account_id || '')) !== account) {
          return json({ error: `That ad does not belong to ${client.name}'s ad account.` }, 400)
        }
        if (String(current?.status || '').toUpperCase() !== 'PAUSED') {
          return json({ error: 'It has to be paused in Meta before it can be archived. Pause it first. Nothing was changed.' }, 400)
        }
      }

      if (isDryRun(body.dry_run)) {
        return json({ ok: true, dry_run: true, payload: { level, object_id: objectId, ...fields }, note: 'Checked and nothing was made.' })
      }

      await graphPost(encodeURIComponent(objectId), fields, token, `update ${level}`)

      // Mirror a status change into ad_daily so the CRM shows it now rather
      // than after the next sync. Best effort: Meta already did the real thing,
      // and failing here would misreport a change that did happen.
      if (fields.status && level === 'ad') {
        await fetch(
          `${supabaseUrl}/rest/v1/ad_daily?client_id=eq.${encodeURIComponent(clientId)}&ad_id=eq.${encodeURIComponent(objectId)}`,
          {
            method: 'PATCH',
            headers: {
              apikey: serviceKey,
              Authorization: `Bearer ${serviceKey}`,
              'Content-Type': 'application/json',
              Prefer: 'return=minimal',
            },
            body: JSON.stringify({ effective_status: fields.status }),
          }
        ).catch(() => {})
      }

      return json({ ok: true, level, object_id: objectId, changed: fields })
    }

    // -----------------------------------------------------------------------
    // CREATE CAMPAIGN
    // -----------------------------------------------------------------------
    if (action === 'create_campaign') {
      const name = wcName(String(body.name || ''))
      if (!name) return json({ error: 'name is required.' }, 400)

      const status = String(body.status || 'PAUSED').toUpperCase()
      if (!STATUSES.has(status)) return json({ error: 'status must be ACTIVE or PAUSED.' }, 400)

      const campaignFields = {
          name,
          objective: String(body.objective || 'OUTCOME_LEADS'),
          status,
          special_ad_categories: body.special_ad_categories || [],
          ...(body.daily_budget_cents !== undefined
            ? { daily_budget: budgetCents(body.daily_budget_cents, 'daily_budget_cents') }
            : { is_adset_budget_sharing_enabled: false }),
        }
      if (isDryRun(body.dry_run)) {
        return json({ ok: true, dry_run: true, payload: campaignFields, name, status, note: 'Checked and nothing was made.' })
      }

      const campaign = await graphPost(
        `${account}/campaigns`,
        {
          name,
          objective: String(body.objective || 'OUTCOME_LEADS'),
          status,
          // Required by Meta on every campaign create. Declaring the wrong
          // thing is a policy violation rather than an error, so it is passed
          // through rather than guessed.
          special_ad_categories: body.special_ad_categories || [],
          ...(body.daily_budget_cents !== undefined
            ? { daily_budget: budgetCents(body.daily_budget_cents, 'daily_budget_cents') }
            : {
                // Meta refuses a campaign with no campaign budget unless this
                // is stated outright. Only sent in that case: with a campaign
                // budget above, the budget lives on the campaign and there is
                // nothing for the ad sets to share.
                //
                // False, and barely a choice: true asks the ad sets to lend
                // each other a fifth of their budgets, and Meta only accepts
                // that alongside a campaign-level bid strategy this does not
                // set.
                is_adset_budget_sharing_enabled: false,
              }),
        },
        token,
        'create campaign'
      )

      return json({ ok: true, campaign_id: campaign.id, name, status })
    }

    // -----------------------------------------------------------------------
    // CREATE FUNDED CAMPAIGN — one paused website campaign, spend flat.
    //
    // The chat's create_campaign is unchanged. This one is the Bot door:
    // leads or sales, conversion on the website, always PAUSED. A special
    // ad category is passed through when the caller declares one. Left off,
    // it stays []. cbo sets the daily budget on the campaign and takes that
    // amount from fund_from first. The source keeps at least $5. abo sets
    // no campaign budget. If the create fails, the source is put back.
    // Nothing here raises a budget.
    // -----------------------------------------------------------------------
    if (action === 'create_funded_campaign') {
      const name = wcName(String(body.name || ''))
      if (!name) return json({ error: 'name is required.' }, 400)
      if (String(body.status || 'PAUSED').toUpperCase() !== 'PAUSED') {
        return json({ error: 'A new campaign is created paused. Turn it on afterwards.' }, 400)
      }
      const objective = String(body.objective || '').toUpperCase()
      if (objective !== 'OUTCOME_LEADS' && objective !== 'OUTCOME_SALES') {
        return json({ error: 'objective has to be OUTCOME_LEADS or OUTCOME_SALES.' }, 400)
      }
      const mode = String(body.budget_mode || '').toLowerCase()
      if (mode !== 'cbo' && mode !== 'abo') return json({ error: 'budget_mode has to be cbo or abo.' }, 400)
      const categories = campaignCategoryFields(body)
      if (categories.error) return json({ error: categories.error }, 400)
      // New spend, not moved from another campaign. $1 to $50. No pixel:
      // an instant form uses the Page. fund_from below is unchanged.
      if (body.new_budget === true) {
        if (mode !== 'cbo') return json({ error: 'new_budget sits on the campaign, so budget_mode has to be cbo. Nothing was created.' }, 400)
        if (objective !== 'OUTCOME_LEADS') return json({ error: 'new_budget creates a lead campaign. objective has to be OUTCOME_LEADS. Nothing was created.' }, 400)
        if (body.fund_from) return json({ error: 'new_budget does not take fund_from. Leave it off. Nothing was created.' }, 400)
        const want = Math.round(Number(body.daily_budget_cents))
        if (!Number.isFinite(want) || want < 100 || want > 5000) {
          return json({ error: 'daily_budget_cents for a new budget has to be from 100 ($1) to 5000 ($50). Nothing was created.' }, 400)
        }
        const freshPayload = {
            name,
            objective,
            status: 'PAUSED',
            ...categories.fields,
            daily_budget: want,
            bid_strategy: 'LOWEST_COST_WITHOUT_CAP',
          }
        if (isDryRun(body.dry_run)) {
          return json({
            ok: true,
            dry_run: true,
            payload: freshPayload,
            name,
            status: 'PAUSED',
            objective,
            destination: 'instant_form',
            budget_mode: mode,
            new_budget: true,
            daily_budget_cents: want,
            note: 'Checked and nothing was made.',
          })
        }
        const made = await graphPost(
          `${account}/campaigns`,
          freshPayload,
          token,
          'create campaign'
        )
        return json({
          ok: true,
          campaign_id: String(made?.id || ''),
          name,
          status: 'PAUSED',
          objective,
          destination: 'instant_form',
          budget_mode: mode,
          new_budget: true,
          daily_budget_cents: want,
        })
      }
      const pixel = String(body.pixel_id || client.meta_pixel_id || '').trim()
      if (!/^\d{5,20}$/.test(pixel)) {
        return json({ error: `${client.name} has no pixel set in the CRM. Pass pixel_id, the pixel that reports the conversion.` }, 400)
      }

      let fund: { level: 'campaign' | 'adset'; id: string } | null = null
      let fundRow: { id?: string; name?: string; account_id?: string } | null = null
      let fundBefore = 0
      let fundAfter = 0
      let dailyBudget: number | null = null
      if (mode === 'abo') {
        if ((body.daily_budget_cents != null && body.daily_budget_cents !== '') || body.fund_from) {
          return json({ error: 'An abo campaign holds no budget. Leave daily_budget_cents and fund_from off. Budgets go on the ad sets.' }, 400)
        }
      } else {
        const picked = fundTarget(body.fund_from)
        if (picked.error || !picked.level || !picked.id) return json({ error: picked.error || 'fund_from is required.' }, 400)
        const want = Math.round(Number(body.daily_budget_cents))
        if (!Number.isFinite(want) || want < 100) {
          return json({ error: 'daily_budget_cents has to be at least 100 ($1), and no more than fund_from can give while keeping $5.' }, 400)
        }
        fund = { level: picked.level, id: picked.id }
        const fields = fund.level === 'campaign'
          ? 'id,name,account_id,daily_budget,lifetime_budget'
          : 'id,name,account_id,campaign_id,daily_budget,lifetime_budget'
        fundRow = await graphGet(encodeURIComponent(fund.id), { fields }, token)
        if (actId(String(fundRow?.account_id || '')) !== account) {
          return json({ error: `That ${fund.level === 'campaign' ? 'campaign' : 'ad set'} does not belong to ${client.name}'s ad account.` }, 400)
        }
        fundBefore = Math.round(Number((fundRow as { daily_budget?: string })?.daily_budget) || 0)
        const room = fundBefore - SPEND_FLAT_KEEP_CENTS
        if (!(fundBefore > 0) || room < 100 || want > room) {
          return json({
            error: !(fundBefore > 0)
              ? 'That campaign or ad set has no daily budget to give. Nothing was created.'
              : room < 100
                ? 'That budget cannot give $1 and still keep $5 a day. Nothing was created.'
                : `That budget is more than this can give. It has $${(fundBefore / 100).toFixed(2)} a day and has to keep $5, so the most is $${(room / 100).toFixed(2)}. Nothing was created.`,
          }, 400)
        }
        dailyBudget = want
        fundAfter = fundBefore - want
      }

      const fundedPayload = {
            name,
            objective,
            status: 'PAUSED',
            ...categories.fields,
            ...(dailyBudget == null
              ? { is_adset_budget_sharing_enabled: false }
              : {
                  daily_budget: dailyBudget,
                  bid_strategy: 'LOWEST_COST_WITHOUT_CAP',
                }),
          }
      if (isDryRun(body.dry_run)) {
        return json({
          ok: true,
          dry_run: true,
          payload: fundedPayload,
          name,
          status: 'PAUSED',
          objective,
          destination: 'website',
          budget_mode: mode,
          pixel_id: pixel,
          daily_budget_cents: dailyBudget,
          ...(fund && dailyBudget != null
            ? {
                funded_from: {
                  level: fund.level === 'adset' ? 'ad_set' : 'campaign',
                  id: fund.id,
                  name: String(fundRow?.name || fund.id),
                  before_cents: fundBefore,
                  after_cents: fundAfter,
                },
              }
            : {}),
          note: 'Checked and nothing was made.',
        })
      }

      if (fund && dailyBudget != null) {
        await graphPost(encodeURIComponent(fund.id), { daily_budget: fundAfter }, token, 'lower the budget the new campaign is funded from')
      }

      let made: { id?: string }
      try {
        made = await graphPost(
          `${account}/campaigns`,
          fundedPayload,
          token,
          'create campaign'
        )
      } catch (err) {
        if (fund && dailyBudget != null) {
          try {
            await graphPost(encodeURIComponent(fund.id), { daily_budget: fundBefore }, token, 'put the budget back')
          } catch (back) {
            const why = err instanceof Error ? err.message : String(err)
            const restore = back instanceof Error ? back.message : String(back)
            return json({
              error: `The new campaign was not created (${why}), and the source budget could not be put back (${restore}).`,
              budget_still_lowered: true,
              funded_from: {
                level: fund.level === 'adset' ? 'ad_set' : 'campaign',
                id: fund.id,
                name: String(fundRow?.name || fund.id),
                before_cents: fundBefore,
                after_cents: fundAfter,
              },
            }, 502)
          }
        }
        throw err
      }

      return json({
        ok: true,
        campaign_id: String(made?.id || ''),
        name,
        status: 'PAUSED',
        objective,
        destination: 'website',
        budget_mode: mode,
        pixel_id: pixel,
        daily_budget_cents: dailyBudget,
        ...(fund && dailyBudget != null
          ? {
              funded_from: {
                level: fund.level === 'adset' ? 'ad_set' : 'campaign',
                id: fund.id,
                name: String(fundRow?.name || fund.id),
                before_cents: fundBefore,
                after_cents: fundAfter,
              },
            }
          : {}),
      })
    }

    // -----------------------------------------------------------------------
    // CREATE AD SET
    // -----------------------------------------------------------------------
    if (action === 'create_adset') {
      const name = wcName(String(body.name || ''))
      const campaignId = String(body.campaign_id || '').trim()
      if (!name) return json({ error: 'name is required.' }, 400)
      if (!campaignId) return json({ error: 'campaign_id is required.' }, 400)

      const status = String(body.status || 'PAUSED').toUpperCase()
      if (!STATUSES.has(status)) return json({ error: 'status must be ACTIVE or PAUSED.' }, 400)

      const geo: Record<string, unknown[]> = {}
      for (const loc of body.locations || []) {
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
        }
      }
      if (Object.keys(geo).length === 0) {
        return json(
          { error: 'At least one location is required. Use meta-publish search_locations for keys.' },
          400
        )
      }

      // NO location_types. Meta retired the field in September 2026 and
      // refuses any ad set that carries it (#1870194). See buildTargeting in
      // meta-publish; the two builders have to agree or the chat and the
      // Studio would target differently.

      const goal = String(body.optimization_goal || 'LEAD_GENERATION').toUpperCase()

      // An ad set has to say what it is promoting, and which thing depends on
      // how it optimises: a form lead is promoted against the Page hosting the
      // form, a website lead against the pixel that reports it. Plain traffic
      // promotes nothing.
      //
      // This used to be set only when the caller happened to pass
      // promoted_page_id, while the default goal here is LEAD_GENERATION --
      // which requires one. So the default path built ad sets Meta would not
      // accept a single ad into. Belk's chat-made ad set was one: five ads went
      // in and all five came back "Ad Set with Promoted Object Is Required".
      // Meta treats a promoted object as immutable once the ad set exists, so
      // there is no repairing one later -- it has to be right here.
      const needsForm = goal === 'LEAD_GENERATION'
      const needsPixel = goal === 'OFFSITE_CONVERSIONS'

      const promotedPage = String(body.promoted_page_id || client.meta_page_id || '')
      const promotedPixel = String(body.promoted_pixel_id || client.meta_pixel_id || '')

      // Refused rather than created broken. An ad set that cannot take an ad is
      // worse than no ad set: it looks finished, and the failure only surfaces
      // later against a batch of creatives that were fine.
      if (needsForm && !promotedPage) {
        return json(
          {
            error: `An ad set optimising for LEAD_GENERATION has to name the Page hosting the form, and ${client.name} has no Facebook Page set in the CRM. Set the Page on the client first, or pass promoted_page_id.`,
          },
          400
        )
      }
      if (needsPixel && !promotedPixel) {
        return json(
          {
            error: `An ad set optimising for OFFSITE_CONVERSIONS has to name the pixel that reports the lead, and ${client.name} has no pixel set in the CRM. Set the pixel on the client first, or pass promoted_pixel_id.`,
          },
          400
        )
      }

      const promotedObject = needsForm
        ? { page_id: promotedPage }
        : needsPixel
          ? { pixel_id: promotedPixel, custom_event_type: 'LEAD' }
          : undefined

      // Left unset, Meta records this as UNDEFINED, which is half of what the
      // publisher reads to decide whether a creative needs a form or a link.
      const destinationType = needsForm ? 'ON_AD' : needsPixel ? 'WEBSITE' : undefined

      const adsetPayload = {
          name,
          campaign_id: campaignId,
          daily_budget: budgetCents(body.daily_budget_cents, 'daily_budget_cents'),
          billing_event: String(body.billing_event || 'IMPRESSIONS'),
          optimization_goal: goal,
          bid_strategy: 'LOWEST_COST_WITHOUT_CAP',
          targeting: {
            geo_locations: geo,
            age_min: Number(body.age_min) || 25,
            age_max: Number(body.age_max) || 65,
            targeting_automation: { advantage_audience: 0 },
          },
          ...(promotedObject ? { promoted_object: promotedObject } : {}),
          ...(destinationType ? { destination_type: destinationType } : {}),
          ...(body.start_time ? { start_time: String(body.start_time) } : {}),
          status,
        }
      if (isDryRun(body.dry_run)) {
        return json({ ok: true, dry_run: true, payload: adsetPayload, name, status, note: 'Checked and nothing was made.' })
      }
      const adset = await graphPost(
        `${account}/adsets`,
        adsetPayload,
        token,
        'create ad set'
      )

      return json({
        ok: true,
        adset_id: adset.id,
        name,
        status,
        optimization_goal: goal,
        promoted_object: promotedObject ?? null,
        destination_type: destinationType ?? null,
      })
    }

    // -----------------------------------------------------------------------
    // DUPLICATE AD — the one way to make a new ad here.
    //
    // Reuses the existing ad's creative rather than building one, which is what
    // makes it possible without an image: testing the same creative in another
    // ad set is the common ask, and anything genuinely new goes through the
    // Studio where it can be composited.
    // -----------------------------------------------------------------------
    if (action === 'duplicate_ad') {
      const adId = String(body.ad_id || '').trim()
      const adsetId = String(body.adset_id || '').trim()
      if (!adId) return json({ error: 'ad_id is required.' }, 400)
      if (!adsetId) return json({ error: 'adset_id is required.' }, 400)

      const source = await graphGet(
        encodeURIComponent(adId),
        { fields: 'id,name,creative{id}' },
        token
      )
      const creativeId = source?.creative?.id
      if (!creativeId) {
        return json({ error: `Could not read the creative on ad ${adId}.` }, 502)
      }

      const status = String(body.status || 'PAUSED').toUpperCase()
      if (!STATUSES.has(status)) return json({ error: 'status must be ACTIVE or PAUSED.' }, 400)

      const name = wcName(String(body.name || `${source.name} (copy)`))
      if (isDryRun(body.dry_run)) {
        return json({ ok: true, dry_run: true, payload: { name, adset_id: adsetId, creative: { creative_id: creativeId }, status }, from_ad_id: adId, note: 'Checked and nothing was made.' })
      }
      const ad = await graphPost(
        `${account}/ads`,
        {
          name,
          adset_id: adsetId,
          creative: { creative_id: creativeId },
          status,
        },
        token,
        'duplicate ad'
      )

      return json({ ok: true, ad_id: ad.id, name, from_ad_id: adId, status })
    }

    // -----------------------------------------------------------------------
    // DUPLICATE AD SET — a trial copy of an ad set the client already runs.
    //
    // 2026-12-04: "duplicating an existing ad set (same audience, form and
    // placements) with a new daily budget, and choosing which existing ads go
    // in it. We'd use this for trial ad sets when one ad hogs the budget."
    //
    // Meta makes the copy itself (the ad set's own /copies), so the audience,
    // the placements, what it optimises for and the Page or pixel it promotes
    // are the source's, not a spec rebuilt here that could drift from it. The
    // copy stays in the source's campaign: this action makes neither a campaign
    // nor an audience. Then the name and the budget are set, and the chosen ads go
    // in by their existing creative, the way duplicate_ad does it.
    //
    // The copy is made PAUSED and only switched on at the very end, once its
    // budget is set and it has ads. Between those steps it cannot spend, so a
    // step failing halfway leaves a paused ad set and not one running on the
    // source's budget.
    //
    // Where the campaign holds the budget there is none to set on an ad set,
    // and most campaigns here are built that way. The copy takes its share
    // out of the campaign's budget instead: a daily spend cap, so it can
    // never take more than that, and the same figure as a minimum spend
    // target, so Meta does not hand the whole budget to the ad set that
    // already has the history and leave the trial with nothing. The cap is
    // what makes it safe and has to go on; the target is best effort, asked
    // for on its own so a no to it cannot cost the cap. Either way the
    // campaign spends what it spent before.
    // -----------------------------------------------------------------------
    if (action === 'duplicate_adset') {
      const adsetId = String(body.adset_id || '').trim()
      const adIds = [...new Set((Array.isArray(body.ad_ids) ? body.ad_ids : []).map((x: unknown) => String(x ?? '').trim()).filter(Boolean))] as string[]
      if (!adsetId) return json({ error: 'adset_id is required: the ad set to copy.' }, 400)
      if (!adIds.length) return json({ error: 'ad_ids is required: the ads to put in the new ad set.' }, 400)
      if (adIds.length > MAX_COPY_ADS) return json({ error: `A new ad set can start with ${MAX_COPY_ADS} ads at most.` }, 400)
      const budget = budgetCents(body.daily_budget_cents, 'daily_budget_cents')
      const status = String(body.status || 'PAUSED').toUpperCase()
      if (!STATUSES.has(status)) return json({ error: 'status must be ACTIVE or PAUSED.' }, 400)

      const source = await graphGet(
        encodeURIComponent(adsetId),
        { fields: 'id,name,account_id,campaign_id,daily_budget,lifetime_budget,destination_type,campaign{id,name,daily_budget,lifetime_budget}' },
        token
      )
      // The id arrives in the request and this token reaches every client's
      // account, so whose ad set it is gets checked before anything is made.
      if (actId(String(source?.account_id || '')) !== account) {
        return json({ error: `That ad set does not belong to ${client.name}'s ad account.` }, 400)
      }
      if (Number(source?.lifetime_budget) > 0 || Number(source?.campaign?.lifetime_budget) > 0) {
        return json({ error: 'That ad set runs on a lifetime budget. A copy with a daily budget cannot be made from it here.' }, 400)
      }
      const campaignHoldsBudget = Number(source?.campaign?.daily_budget) > 0
      if (!campaignHoldsBudget && !(Number(source?.daily_budget) > 0)) {
        return json({ error: 'That ad set has no daily budget, and neither has its campaign, so there is nothing to model the copy on.' }, 400)
      }

      const found = await Promise.all(
        adIds.map((id) => graphGet(encodeURIComponent(id), { fields: 'id,name,account_id,adset_id,creative{id},adset{id,destination_type}' }, token))
      )
      for (const ad of found) {
        if (actId(String(ad?.account_id || '')) !== account) {
          return json({ error: `The ad ${ad?.id || ''} does not belong to ${client.name}'s ad account.` }, 400)
        }
        if (!ad?.creative?.id) return json({ error: `Could not read the creative on the ad "${ad?.name || ad?.id}".` }, 502)
        // An ad made for a form cannot run in an ad set that sends people to
        // a website, or the other way round. Meta would refuse it after the
        // ad set was already made.
        if (String(ad?.adset_id) !== adsetId && String(ad?.adset?.destination_type || '') !== String(source?.destination_type || '')) {
          return json({ error: `The ad "${ad?.name || ad?.id}" sends people somewhere else than this ad set does (a form against a website), so it cannot go in a copy of it.` }, 400)
        }
      }

      const name = wcName(String(body.name || `${source.name} - Trial`)).slice(0, 200)
      const plan = {
        from_adset_id: adsetId,
        from_adset_name: String(source.name || ''),
        campaign_id: String(source.campaign_id || ''),
        campaign_name: String(source?.campaign?.name || ''),
        name,
        budget_on: campaignHoldsBudget ? 'campaign' : 'adset',
        daily_budget_cents: budget,
        ...(campaignHoldsBudget ? { campaign_daily_budget_cents: Number(source.campaign.daily_budget) } : {}),
        ads: found.map((ad: any) => ({ from_ad_id: String(ad.id), name: wcName(String(ad.name || '')) })),
      }
      // Everything above is reading and checking. Asked only to check, stop here.
      if (body.validate_only === true || isDryRun(body.dry_run)) return json({ ok: true, validate_only: body.validate_only === true, dry_run: isDryRun(body.dry_run), ...plan, status })

      const copy = await graphPost(
        `${encodeURIComponent(adsetId)}/copies`,
        { deep_copy: false, status_option: 'PAUSED', rename_options: { rename_strategy: 'NO_RENAME' } },
        token,
        'copy ad set'
      )
      const newId = String(copy?.copied_adset_id || '')
      if (!newId) return json({ error: 'Meta copied the ad set but did not say which one it made.' }, 502)
      const leftBehind = { adset_id: newId, status: 'PAUSED' }

      try {
        await graphPost(
          encodeURIComponent(newId),
          { name, ...(campaignHoldsBudget ? { daily_spend_cap: budget } : { daily_budget: budget }) },
          token,
          'set the new ad set’s budget'
        )
      } catch (err) {
        // The copy exists, paused, still on the source's budget. Said plainly
        // so nobody finds it later and switches it on.
        return json({ error: `${err instanceof Error ? err.message : String(err)}. A paused copy was left in the account without its budget set.`, left_behind: leftBehind, ...(err instanceof GraphError ? { detail: err.detail } : {}) }, 502)
      }

      let shareHeld = false
      let shareError = ''
      if (campaignHoldsBudget) {
        try {
          await graphPost(encodeURIComponent(newId), { daily_min_spend_target: budget }, token, 'hold a share of the campaign’s budget')
          shareHeld = true
        } catch (err) {
          shareError = err instanceof Error ? err.message : String(err)
        }
      }

      // The ads go in switched on. The ad set is what holds them back until
      // it is turned on, so turning it on later is one switch.
      const ads: Array<Record<string, string>> = []
      const failedAds: Array<Record<string, string>> = []
      for (const ad of found) {
        const adName = wcName(String(ad.name || ''))
        try {
          const made = await graphPost(`${account}/ads`, { name: adName, adset_id: newId, creative: { creative_id: ad.creative.id }, status: 'ACTIVE' }, token, 'copy ad')
          ads.push({ ad_id: String(made.id), from_ad_id: String(ad.id), name: adName })
        } catch (err) {
          failedAds.push({ from_ad_id: String(ad.id), name: adName, error: err instanceof Error ? err.message : String(err) })
        }
      }
      if (!ads.length) {
        return json({ error: `The ad set was copied but none of the ads would go in it: ${failedAds[0]?.error || 'no reason given'}. A paused, empty copy was left in the account.`, left_behind: leftBehind, failed_ads: failedAds }, 502)
      }

      let finalStatus = 'PAUSED'
      let turnOnError = ''
      if (status === 'ACTIVE') {
        try {
          await graphPost(encodeURIComponent(newId), { status: 'ACTIVE' }, token, 'turn on the new ad set')
          finalStatus = 'ACTIVE'
        } catch (err) {
          turnOnError = err instanceof Error ? err.message : String(err)
        }
      }

      return json({
        ok: true,
        adset_id: newId,
        ...plan,
        ...(campaignHoldsBudget ? { share_held: shareHeld, ...(shareError ? { share_error: shareError } : {}) } : {}),
        ads,
        failed_ads: failedAds,
        status: finalStatus,
        ...(turnOnError ? { turn_on_error: turnOnError } : {}),
      })
    }

    // -----------------------------------------------------------------------
    // UNDO A FUNDED AD SET — pause the new ad set and put the source
    // budget back to the amount it had before. The put-back cannot exceed
    // the source's current budget plus the new ad set's budget, so it
    // cannot invent spend. Campaigns are not touched.
    // -----------------------------------------------------------------------
    if (action === 'undo_funded_ad_set') {
      const adSetId = String(body.ad_set_id || '').trim()
      const sourceId = String(body.source_ad_set_id || '').trim()
      const back = Math.round(Number(body.source_daily_budget_cents))
      if (!adSetId || !sourceId) return json({ error: 'ad_set_id and source_ad_set_id are required.' }, 400)
      if (!Number.isFinite(back) || back < 100) return json({ error: 'source_daily_budget_cents has to be at least 100.' }, 400)
      const [madeSet, sourceSet] = await Promise.all([
        graphGet(encodeURIComponent(adSetId), { fields: 'id,account_id,daily_budget' }, token),
        graphGet(encodeURIComponent(sourceId), { fields: 'id,account_id,daily_budget' }, token),
      ])
      if (actId(String(madeSet?.account_id || '')) !== account || actId(String(sourceSet?.account_id || '')) !== account) {
        return json({ error: `That ad set does not belong to ${client.name}'s ad account.` }, 400)
      }
      const now = Math.round(Number(sourceSet?.daily_budget) || 0)
      const held = Math.round(Number(madeSet?.daily_budget) || 0)
      if (back > now + held) {
        return json({ error: 'Putting that budget back would raise the total. Nothing was changed.' }, 400)
      }
      if (isDryRun(body.dry_run)) {
        return json({ ok: true, dry_run: true, payload: { ad_set_id: adSetId, status: 'PAUSED', source_ad_set_id: sourceId, source_daily_budget_cents: back }, note: 'Checked and nothing was made.' })
      }
      await graphPost(encodeURIComponent(adSetId), { status: 'PAUSED' }, token, 'pause the new ad set')
      if (back !== now) {
        await graphPost(encodeURIComponent(sourceId), { daily_budget: back }, token, 'put the ad set’s budget back')
      }
      return json({ ok: true, ad_set_id: adSetId, status: 'PAUSED', source_ad_set_id: sourceId, source_daily_budget_cents: back })
    }

    // -----------------------------------------------------------------------
    // UNDO FUNDED SPEND — pause the new campaign or ad set and put the
    // source daily budget back. The put-back cannot exceed the source's
    // current budget plus the new object's budget, so it cannot invent spend.
    // -----------------------------------------------------------------------
    if (action === 'undo_funded_spend') {
      const madeLevel = String(body.made_level || '')
      const madeId = String(body.made_id || '').trim()
      const sourceLevel = String(body.source_level || '')
      const sourceId = String(body.source_id || '').trim()
      const back = Math.round(Number(body.source_daily_budget_cents))
      if ((madeLevel !== 'campaign' && madeLevel !== 'adset') || (sourceLevel !== 'campaign' && sourceLevel !== 'adset')) {
        return json({ error: 'made_level and source_level have to be campaign or adset.' }, 400)
      }
      if (!madeId || !sourceId) return json({ error: 'made_id and source_id are required.' }, 400)
      if (!Number.isFinite(back) || back < 100) return json({ error: 'source_daily_budget_cents has to be at least 100.' }, 400)
      const [madeRow, sourceRow] = await Promise.all([
        graphGet(encodeURIComponent(madeId), { fields: 'id,account_id,daily_budget' }, token),
        graphGet(encodeURIComponent(sourceId), { fields: 'id,account_id,daily_budget' }, token),
      ])
      if (actId(String(madeRow?.account_id || '')) !== account || actId(String(sourceRow?.account_id || '')) !== account) {
        return json({ error: `That does not belong to ${client.name}'s ad account.` }, 400)
      }
      const now = Math.round(Number(sourceRow?.daily_budget) || 0)
      const held = Math.round(Number(madeRow?.daily_budget) || 0)
      if (back > now + held) {
        return json({ error: 'Putting that budget back would raise the total. Nothing was changed.' }, 400)
      }
      if (isDryRun(body.dry_run)) {
        return json({ ok: true, dry_run: true, payload: { made_level: madeLevel, made_id: madeId, source_level: sourceLevel, source_id: sourceId, source_daily_budget_cents: back }, note: 'Checked and nothing was made.' })
      }
      await graphPost(encodeURIComponent(madeId), { status: 'PAUSED' }, token, 'pause the new campaign or ad set')
      if (back !== now) {
        await graphPost(encodeURIComponent(sourceId), { daily_budget: back }, token, 'put the budget back')
      }
      return json({ ok: true, made_level: madeLevel, made_id: madeId, status: 'PAUSED', source_level: sourceLevel, source_id: sourceId, source_daily_budget_cents: back })
    }

    // -----------------------------------------------------------------------
    // UPDATE AD SET TARGETING — read the targeting, change only the fields
    // that were sent, and write that object back. A place list replaces
    // geo_locations. Cities are written without countries. Age, gender and
    // interests stay. Custom audience lists stay unless they were sent.
    // [] clears that list. An id has to already be on this ad account.
    // restore_ad_set_targeting writes a stored snapshot as it was, including
    // custom audiences and a location_types value this door would not accept
    // on a new write (frequently_in). Neither call changes a budget.
    // -----------------------------------------------------------------------
    if (action === 'update_ad_set_targeting' || action === 'restore_ad_set_targeting') {
      const adSetId = String(body.ad_set_id || '').trim()
      if (!adSetId) return json({ error: 'ad_set_id is required.' }, 400)
      const restoring = action === 'restore_ad_set_targeting'
      const stored = body.targeting
      if (restoring && (!stored || typeof stored !== 'object' || Array.isArray(stored) || !Object.keys(stored).length)) {
        return json({ error: 'targeting has to be the targeting that was stored before the change.' }, 400)
      }
      const change = restoring ? null : judgeUpdate(body)
      if (change?.error) return json({ error: change.error }, 400)
      if (!restoring) {
        const missingAudience = await unknownAudienceError(account, token, wantedAudienceIds(change), client.name)
        if (missingAudience) return json({ error: missingAudience }, 400)
      }
      if (!restoring && change?.replacingGeo) {
        const places = replacementGeo({ ...body, replace_geo: true })
        if (places.error || places.off) return json({ error: places.error || 'geo_locations needs at least one city or ZIP.' }, 400)
        change.geo_locations = places.geo_locations
        change.excluded_geo_locations = places.excluded_geo_locations || null
      }
      const found = await graphGet(encodeURIComponent(adSetId), { fields: 'id,name,account_id,targeting,campaign{special_ad_categories,special_ad_category_country}' }, token)
      if (actId(String(found?.account_id || '')) !== account) {
        return json({ error: `That ad set does not belong to ${client.name}'s ad account.` }, 400)
      }
      if (restoring) {
        if (isDryRun(body.dry_run)) {
          return json({ ok: true, dry_run: true, payload: { targeting: stored }, ad_set_id: adSetId, name: String(found?.name || adSetId), note: 'Checked and nothing was made.' })
        }
        await graphPost(encodeURIComponent(adSetId), { targeting: stored }, token, 'restore ad set targeting')
        return json({ ok: true, ad_set_id: adSetId, name: String(found?.name || adSetId) })
      }
      const before = found?.targeting && typeof found.targeting === 'object' && !Array.isArray(found.targeting) ? found.targeting : {}
      const restricted = !restoring && restrictedSpecial(found?.campaign?.special_ad_categories)
      if (restricted && change?.replacingGeo) {
        const problem = specialGeoProblem(change.geo_locations, change.excluded_geo_locations, 'changed')
        if (problem) return json({ error: problem }, 400)
      }
      const updated = applyUpdate(before, change)
      let specialNote = ''
      if (restricted) {
        const shaped = prepareRestrictedTargeting(updated.targeting, { auditPlaces: false, stopped: 'changed' })
        specialNote = shaped.note || ''
      }
      const next = updated.targeting
      if (change?.custom_audiences_set || change?.excluded_custom_audiences_set) {
        const clash = audienceOverlap(next.custom_audiences, next.excluded_custom_audiences)
        if (clash) return json({ error: `Audience ${clash} is in both custom_audiences and excluded_custom_audiences. Nothing was changed.` }, 400)
      }
      if (isDryRun(body.dry_run)) {
        return json({ ok: true, dry_run: true, payload: { targeting: next }, ad_set_id: adSetId, name: String(found?.name || adSetId), before_targeting: before, note: 'Checked and nothing was made.' })
      }
      try {
        await graphPost(encodeURIComponent(adSetId), { targeting: next }, token, 'update ad set targeting')
      } catch (err) {
        if (err instanceof GraphError) {
          return json({ error: err.message, detail: err.detail, before_targeting: before }, 502)
        }
        throw err
      }
      const note = [await targetingWriteNote(adSetId, before, next, token), specialNote].filter(Boolean).join(' ')
      return json({ ok: true, ad_set_id: adSetId, name: String(found?.name || adSetId), before_targeting: before, ...withAgeClamp(note, specialNote ? null : updated.age_min_clamped) })
    }

    // -----------------------------------------------------------------------
    // CREATE AD SET COPY — a new paused lead ad set in a campaign that
    // already exists. Targeting is copied, including location_types and
    // advantage_audience, unless the caller sets them. A new place list
    // with no location_types uses people who live there. The lead form is
    // checked on this client's Page. The ad set is always created PAUSED.
    //
    // Budget: when the campaign holds it, no ad set budget is sent and the
    // campaign budget is not changed. Otherwise the new daily budget is
    // taken from fund_from_ad_set_id first. That ad set keeps at least $1.
    // If the new ad set is not created, the source budget is put back.
    // Nothing here raises spend on a campaign or on an existing ad set.
    // -----------------------------------------------------------------------
    if (action === 'create_adset_copy' && String(body.destination || '') === 'website') {
      const campaignId = String(body.campaign_id || '').trim()
      const sourceId = String(body.copy_targeting_from_ad_set_id || '').trim()
      const rawName = String(body.name || '').trim()
      const link = httpsLink(body.link)
      const pixel = String(body.promoted_pixel_id || client.meta_pixel_id || '').trim()
      const event = String(body.custom_event_type || 'LEAD').toUpperCase()
      if (!campaignId) return json({ error: 'campaign_id is required.' }, 400)
      if (!sourceId) return json({ error: 'copy_targeting_from_ad_set_id is required.' }, 400)
      if (!rawName) return json({ error: 'name is required.' }, 400)
      if (String(body.lead_form_id || body.form_id || '').trim()) return json({ error: 'A website ad set does not take a lead form. Leave lead_form_id off.' }, 400)
      if (String(body.status || 'PAUSED').toUpperCase() !== 'PAUSED') {
        return json({ error: 'A new ad set is created paused. Turn it on afterwards.' }, 400)
      }
      if (!link) return json({ error: 'link has to be an https address, the landing page the ads open.' }, 400)
      if (!/^\d{5,20}$/.test(pixel)) {
        return json({ error: `An ad set optimising for website conversions has to name the pixel, and ${client.name} has no pixel set in the CRM. Set the pixel on the client first, or pass promoted_pixel_id.` }, 400)
      }
      if (event !== 'LEAD' && event !== 'PURCHASE') return json({ error: 'custom_event_type has to be LEAD or PURCHASE.' }, 400)
      const places = replacementGeo(body)
      if (places.error) return json({ error: places.error }, 400)
      const audience = audienceForCreate(body, { locationOn: !places.off })
      if (audience.error) return json({ error: audience.error }, 400)
      const missingWebsiteAudience = await unknownAudienceError(account, token, wantedAudienceIds(audience), client.name)
      if (missingWebsiteAudience) return json({ error: missingWebsiteAudience }, 400)
      if (String(body.fund_from_ad_set_id || '').trim()) {
        return json({ error: 'A website ad set is funded with fund_from, not fund_from_ad_set_id.' }, 400)
      }

      const source = await graphGet(
        encodeURIComponent(sourceId),
        { fields: 'id,name,account_id,campaign_id,daily_budget,lifetime_budget,targeting,campaign{id,objective,daily_budget,lifetime_budget,special_ad_categories,special_ad_category_country}' },
        token
      )
      if (actId(String(source?.account_id || '')) !== account) {
        return json({ error: `That ad set does not belong to ${client.name}'s ad account.` }, 400)
      }
      if (!source?.targeting || typeof source.targeting !== 'object') {
        return json({ error: 'That ad set has no targeting to copy.' }, 400)
      }
      // The new campaign may be empty. The copy source only has to be in
      // this account. The budget and the conversion event follow campaign_id.
      const parent = await graphGet(
        encodeURIComponent(campaignId),
        { fields: 'id,account_id,objective,daily_budget,lifetime_budget,bid_strategy,special_ad_categories,special_ad_category_country' },
        token
      )
      if (actId(String(parent?.account_id || '')) !== account) {
        return json({ error: `That campaign does not belong to ${client.name}'s ad account.` }, 400)
      }
      if (event === 'PURCHASE' && String(parent?.objective || '').toUpperCase() !== 'OUTCOME_SALES') {
        return json({ error: 'custom_event_type PURCHASE is only for a sales campaign. A leads campaign uses LEAD.' }, 400)
      }

      const campaignDaily = Number(parent?.daily_budget) || 0
      const campaignLife = Number(parent?.lifetime_budget) || 0
      const cbo = campaignDaily > 0 || campaignLife > 0
      const bids = adSetBidFields(cbo, parent?.bid_strategy)
      if (bids.error) return json({ error: bids.error }, 400)
      const asked = body.daily_budget_cents
      const askedSet = asked !== undefined && asked !== null && asked !== ''
      let dailyBudget: number | null = null
      let fund: { level: 'campaign' | 'adset'; id: string } | null = null
      let fundRow: { id?: string; name?: string; account_id?: string } | null = null
      let fundBefore = 0
      let fundAfter = 0
      if (cbo) {
        if (askedSet || body.fund_from) {
          return json({ error: 'This campaign holds the budget. Leave daily_budget_cents and fund_from off. The campaign’s budget is not changed.' }, 400)
        }
      } else {
        const picked = fundTarget(body.fund_from)
        if (picked.error || !picked.level || !picked.id) return json({ error: picked.error || 'fund_from is required.' }, 400)
        const want = Math.round(Number(asked))
        if (!Number.isFinite(want) || want < 100) {
          return json({ error: 'daily_budget_cents has to be at least 100 ($1), and no more than fund_from can give while keeping $5.' }, 400)
        }
        fund = { level: picked.level, id: picked.id }
        const fields = fund.level === 'campaign'
          ? 'id,name,account_id,daily_budget'
          : 'id,name,account_id,campaign_id,daily_budget'
        fundRow = fund.level === 'adset' && fund.id === sourceId
          ? source
          : await graphGet(encodeURIComponent(fund.id), { fields }, token)
        if (actId(String(fundRow?.account_id || '')) !== account) {
          return json({ error: `That ${fund.level === 'campaign' ? 'campaign' : 'ad set'} does not belong to ${client.name}'s ad account.` }, 400)
        }
        fundBefore = Math.round(Number((fundRow as { daily_budget?: string })?.daily_budget) || 0)
        const room = fundBefore - SPEND_FLAT_KEEP_CENTS
        if (!(fundBefore > 0) || room < 100 || want > room) {
          return json({
            error: !(fundBefore > 0)
              ? 'That campaign or ad set has no daily budget to give. Nothing was created.'
              : room < 100
                ? 'That budget cannot give $1 and still keep $5 a day. Nothing was created.'
                : `That budget is more than this can give. It has $${(fundBefore / 100).toFixed(2)} a day and has to keep $5, so the most is $${(room / 100).toFixed(2)}. Nothing was created.`,
          }, 400)
        }
        dailyBudget = want
        fundAfter = fundBefore - want
      }

      const targeting = dropBidFields(JSON.parse(JSON.stringify(source.targeting)))
      // location_types stays, unless the caller set it or sent a new place list.
      // bid_strategy, bid_amount, bid_constraints and bid_adjustments are not copied.
      if (!places.off && places.geo_locations) {
        targeting.geo_locations = places.geo_locations
        if (places.excluded_geo_locations) targeting.excluded_geo_locations = places.excluded_geo_locations
        else delete targeting.excluded_geo_locations
      }
      const applied = applyCreateAudience(targeting, body, { replacingGeo: !places.off })
      if (applied.error) return json({ error: applied.error }, 400)
      const guarded = guardSpecialCopy(parent, targeting, places)
      if (guarded.error) return json({ error: guarded.error }, 400)
      const name = wcName(rawName).slice(0, 200)
      if (isDryRun(body.dry_run)) {
        return json({ ok: true, dry_run: true, payload: { name, campaign_id: campaignId, targeting, status: 'PAUSED', daily_budget: dailyBudget }, targeting, note: 'Checked and nothing was made.' })
      }
      if (fund && dailyBudget != null) {
        await graphPost(encodeURIComponent(fund.id), { daily_budget: fundAfter }, token, 'lower the budget the new ad set is funded from')
      }
      let made: { id?: string }
      try {
        made = await graphPost(
          `${account}/adsets`,
          {
            name,
            campaign_id: campaignId,
            billing_event: 'IMPRESSIONS',
            optimization_goal: 'OFFSITE_CONVERSIONS',
            ...bids.fields,
            destination_type: 'WEBSITE',
            promoted_object: { pixel_id: pixel, custom_event_type: event },
            targeting,
            status: 'PAUSED',
            ...(dailyBudget == null ? {} : { daily_budget: dailyBudget }),
          },
          token,
          'create ad set'
        )
      } catch (err) {
        if (fund && dailyBudget != null) {
          try {
            await graphPost(encodeURIComponent(fund.id), { daily_budget: fundBefore }, token, 'put the budget back')
          } catch (back) {
            const why = err instanceof Error ? err.message : String(err)
            const restore = back instanceof Error ? back.message : String(back)
            return json({
              error: `The new ad set was not created (${why}), and the source budget could not be put back (${restore}).`,
              budget_still_lowered: true,
              funded_from: {
                level: fund.level === 'adset' ? 'ad_set' : 'campaign',
                id: fund.id,
                name: String(fundRow?.name || fund.id),
                before_cents: fundBefore,
                after_cents: fundAfter,
              },
            }, 502)
          }
        }
        throw err
      }
      const note = [await targetingWriteNote(String(made?.id || ''), source.targeting, targeting, token), guarded.note || ''].filter(Boolean).join(' ')
      const ageClamp = withAgeClamp(note, guarded.note ? null : applied.age_min_clamped)
      return json({
        ok: true,
        adset_id: String(made?.id || ''),
        name,
        status: 'PAUSED',
        campaign_id: campaignId,
        copy_of: sourceId,
        destination: 'website',
        link,
        pixel_id: pixel,
        custom_event_type: event,
        optimization_goal: 'OFFSITE_CONVERSIONS',
        daily_budget_cents: dailyBudget,
        ...(fund && dailyBudget != null
          ? {
              funded_from: {
                level: fund.level === 'adset' ? 'ad_set' : 'campaign',
                id: fund.id,
                name: String(fundRow?.name || fund.id),
                before_cents: fundBefore,
                after_cents: fundAfter,
              },
            }
          : {}),
        ...ageClamp,
      })
    }

    if (action === 'create_adset_copy') {
      const campaignId = String(body.campaign_id || '').trim()
      const sourceId = String(body.copy_targeting_from_ad_set_id || '').trim()
      const leadSent = String(body.lead_form_id || '').trim()
      const formAlias = String(body.form_id || '').trim()
      if (leadSent && formAlias && leadSent !== formAlias) {
        return json({ error: 'lead_form_id and form_id name different forms. Send one.' }, 400)
      }
      const formId = leadSent || formAlias
      const rawName = String(body.name || '').trim()
      if (!campaignId) return json({ error: 'campaign_id is required.' }, 400)
      if (!sourceId) return json({ error: 'copy_targeting_from_ad_set_id is required.' }, 400)
      if (!rawName) return json({ error: 'name is required.' }, 400)
      if (!/^\d{5,30}$/.test(formId)) return json({ error: 'lead_form_id has to be the form’s id.' }, 400)
      if (String(body.status || 'PAUSED').toUpperCase() !== 'PAUSED') {
        return json({ error: 'A new ad set is created paused. Turn it on afterwards.' }, 400)
      }
      // Checked before any read or any budget move. A bad radius creates nothing.
      const places = replacementGeo(body)
      if (places.error) return json({ error: places.error }, 400)
      const audience = audienceForCreate(body, { locationOn: !places.off })
      if (audience.error) return json({ error: audience.error }, 400)
      const missingLeadAudience = await unknownAudienceError(account, token, wantedAudienceIds(audience), client.name)
      if (missingLeadAudience) return json({ error: missingLeadAudience }, 400)
      const pageId = String(client.meta_page_id || '')
      if (!pageId) return json({ error: `${client.name} has no Facebook Page set in the CRM.` }, 400)

      const source = await graphGet(
        encodeURIComponent(sourceId),
        { fields: 'id,name,account_id,campaign_id,daily_budget,lifetime_budget,targeting,bid_strategy,bid_amount,bid_constraints,campaign{id,daily_budget,lifetime_budget,bid_strategy,special_ad_categories,special_ad_category_country}' },
        token
      )
      if (actId(String(source?.account_id || '')) !== account) {
        return json({ error: `That ad set does not belong to ${client.name}'s ad account.` }, 400)
      }
      if (!source?.targeting || typeof source.targeting !== 'object') {
        return json({ error: 'That ad set has no targeting to copy.' }, 400)
      }
      // Same campaign: the nested campaign on the source read. Another
      // campaign in this account: read that campaign. The budget follows
      // campaign_id, not the copy source.
      let parent = source?.campaign as { daily_budget?: string; lifetime_budget?: string; bid_strategy?: string; account_id?: string } | undefined
      if (String(source?.campaign_id || '') !== campaignId) {
        parent = await graphGet(
          encodeURIComponent(campaignId),
          { fields: 'id,account_id,daily_budget,lifetime_budget,bid_strategy,special_ad_categories,special_ad_category_country' },
          token
        )
        if (actId(String(parent?.account_id || '')) !== account) {
          return json({ error: `That campaign does not belong to ${client.name}'s ad account.` }, 400)
        }
      }

      const campaignDaily = Number(parent?.daily_budget) || 0
      const campaignLife = Number(parent?.lifetime_budget) || 0
      const cbo = campaignDaily > 0 || campaignLife > 0
      const bids = adSetBidFields(cbo, parent?.bid_strategy)
      if (bids.error) return json({ error: bids.error }, 400)
      const asked = body.daily_budget_cents
      const askedSet = asked !== undefined && asked !== null && asked !== ''
      const fundId = String(body.fund_from_ad_set_id || '').trim()
      let dailyBudget: number | null = null
      let fundSet: { id?: string; name?: string; account_id?: string; campaign_id?: string; daily_budget?: string } | null = null
      let fundBefore = 0
      if (cbo) {
        if (askedSet || fundId || body.new_budget === true) {
          return json({ error: 'This campaign holds the budget. Leave daily_budget_cents, fund_from_ad_set_id and new_budget off. The campaign’s budget is not changed.' }, 400)
        }
      } else if (body.new_budget === true) {
        if (fundId) return json({ error: 'new_budget does not take fund_from_ad_set_id. Leave it off. Nothing was created.' }, 400)
        const want = Math.round(Number(asked))
        if (!Number.isFinite(want) || want < 100 || want > 5000) {
          return json({ error: 'daily_budget_cents for a new budget has to be from 100 ($1) to 5000 ($50). Nothing was created.' }, 400)
        }
        dailyBudget = want
      } else {
        const want = Math.round(Number(asked))
        if (!fundId) {
          return json({ error: 'fund_from_ad_set_id is required. The new ad set’s budget is taken from an ad set in this campaign, which keeps at least $1.' }, 400)
        }
        if (!Number.isFinite(want) || want < 100) {
          return json({ error: 'daily_budget_cents has to be at least 100 ($1), and no more than the source ad set can give while keeping $1.' }, 400)
        }
        fundSet = fundId === sourceId
          ? source
          : await graphGet(encodeURIComponent(fundId), { fields: 'id,name,account_id,campaign_id,daily_budget' }, token)
        if (actId(String(fundSet?.account_id || '')) !== account) {
          return json({ error: `That ad set does not belong to ${client.name}'s ad account.` }, 400)
        }
        if (String(fundSet?.campaign_id || '') !== campaignId) {
          return json({ error: 'fund_from_ad_set_id has to be an ad set in campaign_id.' }, 400)
        }
        fundBefore = Math.round(Number(fundSet?.daily_budget) || 0)
        const room = fundBefore - 100
        if (room < 100 || want > room) {
          return json({
            error: room < 100
              ? 'That ad set cannot give $1 and still keep $1 a day. Nothing was created.'
              : `That budget is more than this ad set can give. It has $${(fundBefore / 100).toFixed(2)} a day and has to keep $1, so the most is $${(room / 100).toFixed(2)}. Nothing was created.`,
          }, 400)
        }
        dailyBudget = want
      }

      const page = await graphGet(encodeURIComponent(pageId), { fields: 'id,access_token' }, token)
      const pageToken = String(page?.access_token || '')
      if (!pageToken) return json({ error: `${client.name}'s Page could not be read, so the form was not checked. Nothing was created.` }, 502)
      const form = await graphGet(encodeURIComponent(formId), { fields: 'id,status,page' }, pageToken)
      if (form?.page?.id && String(form.page.id) !== pageId) {
        return json({ error: `That lead form is not on ${client.name}'s Facebook Page.` }, 400)
      }
      if (String(form?.status || '').toUpperCase() === 'ARCHIVED') {
        return json({ error: 'That lead form is archived.' }, 400)
      }

      const targeting = dropBidFields(JSON.parse(JSON.stringify(source.targeting)))
      // Places only. Age, gender and interests stay on the copied ad set.
      // location_types stays too, unless the caller set it or sent a new place list.
      // bid_strategy, bid_amount, bid_constraints and bid_adjustments are not copied.
      if (!places.off && places.geo_locations) {
        targeting.geo_locations = places.geo_locations
        if (places.excluded_geo_locations) targeting.excluded_geo_locations = places.excluded_geo_locations
        else delete targeting.excluded_geo_locations
      }
      const applied = applyCreateAudience(targeting, body, { replacingGeo: !places.off })
      if (applied.error) return json({ error: applied.error }, 400)
      const guarded = guardSpecialCopy(parent, targeting, places)
      if (guarded.error) return json({ error: guarded.error }, 400)
      const name = wcName(rawName).slice(0, 200)
      const fundAfter = dailyBudget == null ? null : fundBefore - dailyBudget
      if (isDryRun(body.dry_run)) {
        return json({ ok: true, dry_run: true, payload: { name, campaign_id: campaignId, targeting, status: 'PAUSED', daily_budget: dailyBudget }, targeting, note: 'Checked and nothing was made.' })
      }
      if (fundSet && fundAfter != null) {
        await graphPost(encodeURIComponent(fundId), { daily_budget: fundAfter }, token, 'lower the ad set the budget comes from')
      }
      let made: { id?: string }
      try {
        made = await graphPost(
          `${account}/adsets`,
          {
            name,
            campaign_id: campaignId,
            billing_event: 'IMPRESSIONS',
            optimization_goal: 'LEAD_GENERATION',
            ...bids.fields,
            destination_type: 'ON_AD',
            promoted_object: { page_id: pageId },
            targeting,
            status: 'PAUSED',
            ...(dailyBudget == null ? {} : { daily_budget: dailyBudget }),
          },
          token,
          'create ad set'
        )
      } catch (err) {
        if (fundSet && fundAfter != null) {
          try {
            await graphPost(encodeURIComponent(fundId), { daily_budget: fundBefore }, token, 'put the ad set’s budget back')
          } catch (back) {
            const why = err instanceof Error ? err.message : String(err)
            const restore = back instanceof Error ? back.message : String(back)
            return json({
              error: `The new ad set was not created (${why}), and the source budget could not be put back (${restore}).`,
              budget_still_lowered: true,
              funded_from: { id: fundId, name: String(fundSet.name || fundId), before_cents: fundBefore, after_cents: fundAfter },
            }, 502)
          }
        }
        throw err
      }
      const note = [await targetingWriteNote(String(made?.id || ''), source.targeting, targeting, token), guarded.note || ''].filter(Boolean).join(' ')
      const ageClamp = withAgeClamp(note, guarded.note ? null : applied.age_min_clamped)
      return json({
        ok: true,
        adset_id: String(made?.id || ''),
        name,
        status: 'PAUSED',
        campaign_id: campaignId,
        copy_of: sourceId,
        lead_form_id: formId,
        daily_budget_cents: dailyBudget,
        ...(body.new_budget === true && dailyBudget != null ? { new_budget: true } : {}),
        ...(fundSet && fundAfter != null
          ? { funded_from: { id: fundId, name: String(fundSet.name || fundId), before_cents: fundBefore, after_cents: fundAfter } }
          : {}),
        ...ageClamp,
      })
    }

    // -----------------------------------------------------------------------
    // SET BID STRATEGY — lowest cost without a cap, which clears a bid cap
    // or a cost cap because no bid amount goes with it. A cap strategy is
    // accepted only when the amount being put back is sent with it, so the
    // Team page can restore what was logged. The Bot door only sends
    // LOWEST_COST_WITHOUT_CAP.
    // -----------------------------------------------------------------------
    if (action === 'set_bid_strategy') {
      const level = String(body.level || '')
      if (level !== 'campaign' && level !== 'adset') return json({ error: 'level has to be campaign or adset.' }, 400)
      const objectId = String(body.object_id || '').trim()
      if (!objectId) return json({ error: 'object_id is required.' }, 400)
      const strategy = String(body.bid_strategy || '').trim()
      const known = strategy === 'LOWEST_COST_WITHOUT_CAP' || CAP_BID_STRATEGIES.has(strategy)
      if (!known) return json({ error: 'bid_strategy has to be LOWEST_COST_WITHOUT_CAP. That clears a cap. Nothing was changed.' }, 400)
      // A campaign has bid_strategy, daily_budget and lifetime_budget. It does
      // not have bid_amount or bid_constraints; those are on the ad set.
      // Asking a campaign for bid_amount is Meta error 100: "Tried accessing
      // nonexisting field (bid_amount)". Clearing a campaign sends only
      // bid_strategy LOWEST_COST_WITHOUT_CAP, with no amount.
      const fields = level === 'campaign'
        ? 'id,name,account_id,bid_strategy,daily_budget,lifetime_budget'
        : 'id,name,account_id,bid_strategy,bid_amount,bid_constraints,campaign{id,daily_budget,lifetime_budget}'
      const row = await graphGet(encodeURIComponent(objectId), { fields }, token)
      if (actId(String(row?.account_id || '')) !== account) {
        return json({ error: `That ${level === 'campaign' ? 'campaign' : 'ad set'} does not belong to ${client.name}'s ad account.` }, 400)
      }
      if (level === 'adset') {
        const holds = Number(row?.campaign?.daily_budget) > 0 || Number(row?.campaign?.lifetime_budget) > 0
        if (holds) {
          return json({ error: 'This campaign holds the budget, so the bid strategy is set on the campaign. Nothing was changed.' }, 400)
        }
      }
      const patch: Record<string, unknown> = { bid_strategy: strategy }
      if (strategy === 'LOWEST_COST_WITH_MIN_ROAS') {
        if (!body.bid_constraints || typeof body.bid_constraints !== 'object' || Array.isArray(body.bid_constraints)) {
          return json({ error: 'LOWEST_COST_WITH_MIN_ROAS needs the bid_constraints that were on it. Nothing was changed.' }, 400)
        }
        patch.bid_constraints = body.bid_constraints
      } else if (strategy !== 'LOWEST_COST_WITHOUT_CAP') {
        const amount = Math.round(Number(body.bid_amount_cents))
        if (!Number.isFinite(amount) || amount < 1) {
          return json({ error: `${strategy} needs bid_amount_cents, the amount that was on it. Nothing was changed.` }, 400)
        }
        patch.bid_amount = amount
      }
      if (isDryRun(body.dry_run)) {
        return json({ ok: true, dry_run: true, payload: { level, object_id: objectId, ...patch }, note: 'Checked and nothing was made.' })
      }
      await graphPost(encodeURIComponent(objectId), patch, token, 'set bid strategy')
      const beforeAmount = row?.bid_amount == null || row?.bid_amount === '' ? null : Math.round(Number(row.bid_amount))
      return json({
        ok: true,
        level,
        object_id: objectId,
        name: String(row?.name || objectId),
        bid_strategy: strategy,
        before: {
          bid_strategy: row?.bid_strategy ? String(row.bid_strategy) : null,
          bid_amount_cents: Number.isFinite(Number(beforeAmount)) ? beforeAmount : null,
          bid_constraints: row?.bid_constraints && typeof row.bid_constraints === 'object' ? row.bid_constraints : null,
        },
      })
    }

    // -----------------------------------------------------------------------
    // RETURN FUNDING — put a logged lowering back onto its source, never
    // above the budget from before that lowering, then set the empty paused
    // campaign or ad set to DELETED. Refused while it is not paused, while
    // it has an ad, or while a child ad set is on. Nothing is posted until
    // those reads succeed.
    // -----------------------------------------------------------------------
    if (action === 'return_funding') {
      const madeLevel = String(body.made_level || '')
      const madeId = String(body.made_id || '').trim()
      const sourceLevel = String(body.source_level || '')
      const sourceId = String(body.source_id || '').trim()
      const restore = Math.round(Number(body.restore_cents))
      const original = Math.round(Number(body.original_daily_budget_cents))
      if ((madeLevel !== 'campaign' && madeLevel !== 'adset') || (sourceLevel !== 'campaign' && sourceLevel !== 'adset')) {
        return json({ error: 'made_level and source_level have to be campaign or adset.' }, 400)
      }
      if (!madeId || !sourceId) return json({ error: 'made_id and source_id are required.' }, 400)
      if (!Number.isFinite(restore) || restore < 100) return json({ error: 'restore_cents has to be at least 100, the amount that was taken.' }, 400)
      if (!Number.isFinite(original) || original < restore) {
        return json({ error: 'original_daily_budget_cents has to be at least the amount being put back.' }, 400)
      }
      const made = await graphGet(encodeURIComponent(madeId), { fields: 'id,name,account_id,status' }, token)
      if (actId(String(made?.account_id || '')) !== account) {
        return json({ error: `That does not belong to ${client.name}'s ad account.` }, 400)
      }
      if (String(made?.status || '').toUpperCase() !== 'PAUSED') {
        return json({ error: 'It is not paused, so the budget was not put back and nothing was deleted.' }, 400)
      }
      const adsBody = await graphGet(`${encodeURIComponent(madeId)}/ads`, { fields: 'id,status', limit: '50' }, token)
      if (!Array.isArray(adsBody?.data)) return json({ error: 'Its ads could not be read, so nothing was changed.' }, 502)
      if (adsBody.data.length) return json({ error: 'It has ads, so it was not deleted and the budget was not put back.' }, 400)
      if (madeLevel === 'campaign') {
        const setsBody = await graphGet(`${encodeURIComponent(madeId)}/adsets`, { fields: 'id,status,effective_status', limit: '100' }, token)
        if (!Array.isArray(setsBody?.data)) return json({ error: 'Its ad sets could not be read, so nothing was changed.' }, 502)
        const active = setsBody.data.find((row: { status?: string; effective_status?: string }) => {
          const status = String(row?.status || '').toUpperCase()
          const effective = String(row?.effective_status || '').toUpperCase()
          return status === 'ACTIVE' || effective === 'ACTIVE'
        })
        if (active) return json({ error: 'It has an ad set that is on, so it was not deleted and the budget was not put back.' }, 400)
      }
      const source = await graphGet(encodeURIComponent(sourceId), { fields: 'id,name,account_id,daily_budget' }, token)
      if (actId(String(source?.account_id || '')) !== account) {
        return json({ error: `That funding source does not belong to ${client.name}'s ad account.` }, 400)
      }
      const now = Math.round(Number(source?.daily_budget) || 0)
      const target = now < original ? Math.min(now + restore, original) : now
      if (isDryRun(body.dry_run)) {
        return json({ ok: true, dry_run: true, payload: { made_id: madeId, source_id: sourceId, restore_cents: restore, original_daily_budget_cents: original }, note: 'Checked and nothing was made.' })
      }
      if (target !== now) {
        await graphPost(encodeURIComponent(sourceId), { daily_budget: target }, token, 'put the funding budget back')
      }
      try {
        await graphPost(encodeURIComponent(madeId), { status: 'DELETED' }, token, 'delete the empty paused campaign or ad set')
      } catch (err) {
        const why = err instanceof Error ? err.message : String(err)
        return json({
          error: `The budget was put back, and the empty campaign or ad set could not be deleted (${why}).`,
          budget_restored: target !== now,
          source_level: sourceLevel,
          source_id: sourceId,
          source_name: String(source?.name || sourceId),
          source_before_cents: now,
          source_after_cents: target,
        }, 502)
      }
      return json({
        ok: true,
        made_level: madeLevel,
        made_id: madeId,
        name: String(made?.name || madeId),
        status: 'DELETED',
        source_level: sourceLevel,
        source_id: sourceId,
        source_name: String(source?.name || sourceId),
        source_before_cents: now,
        source_after_cents: target,
        budget_changed: target !== now,
      })
    }

    // -----------------------------------------------------------------------
    // POINT AN AD AT A CREATIVE — the Team page undo for a description
    // change. The creative has to already be in this ad account. Only
    // creative_id is posted, so the ad name and status stay.
    // -----------------------------------------------------------------------
    if (action === 'set_ad_creative') {
      const adId = safeAdId(body.ad_id)
      const creativeId = safeAdId(body.creative_id)
      if (!adId || !creativeId) return json({ error: 'ad_id and creative_id are required, and each has to be an id from this ad account.' }, 400)
      const ad = await readOwnedAd(adId, 'id,name,account_id,status,creative{id,account_id}', token, account, client.name)
      if (ad.error) return json({ error: ad.error }, ad.status || 400)
      const creative = await readOwnedCreative(creativeId, token, account, client.name)
      if (creative.error) return json({ error: creative.error }, creative.status || 400)
      if (isDryRun(body.dry_run)) {
        return json({ ok: true, dry_run: true, payload: { ad_id: adId, creative_id: creativeId }, note: 'Checked and nothing was made.' })
      }
      await graphPost(encodeURIComponent(adId), { creative: { creative_id: creativeId } }, token, 'point the ad at the previous creative')
      return json({
        ok: true,
        ad_id: adId,
        name: String(ad.ad?.name || adId),
        creative_id: creativeId,
        previous_creative_id: ad.ad?.creative?.id ? String(ad.ad.creative.id) : null,
        status: String(ad.ad?.status || ''),
      })
    }

    // -----------------------------------------------------------------------
    // UPDATE AD DESCRIPTION — Meta will not edit a creative's words. Read
    // the creative, post a copy with only the description changed, then
    // point this same ad at the new creative. Images, placement rules,
    // primary text, headlines, the lead form, the button, the Page and
    // Instagram are copied. The ad's name and status are not sent.
    // dry_run returns the plan and posts nothing.
    // -----------------------------------------------------------------------
    if (action === 'update_ad_description') {
      const description = String(body.description ?? '').trim()
      if (!description) return json({ error: 'description is needed.' }, 400)
      if (description.length > 255) return json({ error: 'description has to be 255 characters or fewer.' }, 400)
      const ids = descriptionAdIds(body)
      if (ids.error || !ids.ids) return json({ error: ids.error || 'ad_id is needed: an ad in this client’s ad account.' }, 400)
      const dry = isDryRun(body.dry_run)
      const fields = `id,name,account_id,status,effective_status,creative{${CREATIVE_REPLAY_FIELDS}}`
      const loaded: { id: string; ad: Record<string, any> }[] = []
      for (const adId of ids.ids) {
        const read = await readOwnedAd(adId, fields, token, account, client.name)
        if (read.error || !read.ad) return json({ error: read.error || `That ad does not belong to ${client.name}'s ad account.` }, read.status || 400)
        loaded.push({ id: adId, ad: read.ad })
      }
      const planned = loaded.map(({ id, ad }) => {
        const creative = ad.creative && typeof ad.creative === 'object' ? ad.creative : null
        if (!creative?.id) {
          return { ok: false, refused: true, ad_id: id, name: String(ad.name || id), error: 'This ad has no creative to copy. Nothing was changed.' }
        }
        const plan = planAdDescription(creative, description)
        if (plan.error) {
          return { ok: false, refused: true, ad_id: id, name: String(ad.name || id), creative_id: String(creative.id), error: plan.error }
        }
        return {
          ok: true,
          ad_id: id,
          name: String(ad.name || id),
          status: String(ad.status || ''),
          effective_status: String(ad.effective_status || ''),
          unchanged: plan.unchanged === true,
          creative_id: String(creative.id),
          descriptions_before: plan.descriptions_before,
          descriptions_after: plan.descriptions_after,
          kept: plan.kept,
          creative: plan.creative,
        }
      })
      if (dry) {
        return json({
          ok: true,
          dry_run: true,
          description,
          ads: planned.map(({ creative: _creative, ...row }) => row),
        })
      }
      const ads = []
      for (const row of planned) {
        if (!row.ok || row.unchanged || !row.creative) {
          const { creative: _creative, ...rest } = row
          ads.push(rest)
          continue
        }
        try {
          const made = await graphPost(`${account}/adcreatives`, row.creative, token, 'create ad creative')
          const newId = String(made?.id || '')
          if (!newId) throw new GraphError('create ad creative: Meta did not return a creative id.', { step: 'create ad creative' })
          try {
            await graphPost(encodeURIComponent(row.ad_id), { creative: { creative_id: newId } }, token, 'point the ad at the new creative')
          } catch (err) {
            const why = err instanceof Error ? err.message : String(err)
            ads.push({
              ok: false,
              ad_id: row.ad_id,
              name: row.name,
              status: row.status,
              creative_id: row.creative_id,
              unused_creative_id: newId,
              descriptions_before: row.descriptions_before,
              descriptions_after: row.descriptions_after,
              kept: row.kept,
              error: `The new creative was created, and the ad was not pointed at it (${why}). The ad still uses ${row.creative_id}.`,
            })
            continue
          }
          const { creative: _creative, ...rest } = row
          ads.push({ ...rest, new_creative_id: newId })
        } catch (err) {
          const why = err instanceof Error ? err.message : String(err)
          ads.push({
            ok: false,
            ad_id: row.ad_id,
            name: row.name,
            status: row.status,
            creative_id: row.creative_id,
            descriptions_before: row.descriptions_before,
            descriptions_after: row.descriptions_after,
            kept: row.kept,
            error: why,
          })
        }
      }
      return json({ ok: true, dry_run: false, description, ads })
    }

    // -----------------------------------------------------------------------
    // SWAP AD LEAD FORM — Meta will not edit a creative. Read the creative,
    // post a copy with only the lead form id changed, then point this same
    // ad at the new creative. Images, videos, texts, headlines and the CTA
    // type are copied. The ad's name and status are not sent.
    // dry_run returns the plan and posts nothing.
    // -----------------------------------------------------------------------
    if (action === 'swap_ad_lead_form') {
      const formId = leadFormIdOf(body.lead_form_id)
      if (!formId) return json({ error: 'lead_form_id has to be the form’s id from lead_forms.' }, 400)
      const ids = descriptionAdIds(body)
      if (ids.error || !ids.ids) return json({ error: ids.error || 'ad_id is needed: an ad in this client’s ad account.' }, 400)
      const dry = isDryRun(body.dry_run)
      const fields = `id,name,account_id,status,effective_status,creative{${CREATIVE_REPLAY_FIELDS}}`
      const loaded: { id: string; ad: Record<string, any> }[] = []
      for (const adId of ids.ids) {
        const read = await readOwnedAd(adId, fields, token, account, client.name)
        if (read.error || !read.ad) return json({ error: read.error || `That ad does not belong to ${client.name}'s ad account.` }, read.status || 400)
        loaded.push({ id: adId, ad: read.ad })
      }
      const formRead = await readLeadForm(formId, token)
      const planned = loaded.map(({ id, ad }) => {
        const creative = ad.creative && typeof ad.creative === 'object' ? ad.creative : null
        if (!creative?.id) {
          return { ok: false, refused: true, ad_id: id, name: String(ad.name || id), error: 'This ad has no creative to copy. Nothing was changed.' }
        }
        const plan = planAdLeadForm(creative, formId)
        if (plan.error) {
          return { ok: false, refused: true, ad_id: id, name: String(ad.name || id), creative_id: String(creative.id), error: plan.error }
        }
        const pageId = plan.page_id || pageIdOf(creative)
        const formError = formRead.error || judgeLeadForm(formRead.form, pageId || '')
        if (formError) {
          return { ok: false, refused: true, ad_id: id, name: String(ad.name || id), creative_id: String(creative.id), error: formError }
        }
        return {
          ok: true,
          ad_id: id,
          name: String(ad.name || id),
          status: String(ad.status || ''),
          effective_status: String(ad.effective_status || ''),
          unchanged: plan.unchanged === true,
          creative_id: String(creative.id),
          lead_form_id_before: plan.lead_form_id_before,
          lead_form_id_after: plan.lead_form_id_after,
          kept: plan.kept,
          creative: plan.creative,
        }
      })
      if (dry) {
        return json({
          ok: planned.every((row) => row.ok),
          dry_run: true,
          lead_form_id: formId,
          ads: planned.map(({ creative: _creative, ...row }) => row),
        })
      }
      const ads = []
      for (const row of planned) {
        if (!row.ok || row.unchanged || !row.creative) {
          const { creative: _creative, ...rest } = row
          ads.push(rest)
          continue
        }
        try {
          const made = await graphPost(`${account}/adcreatives`, row.creative, token, 'create ad creative')
          const newId = String(made?.id || '')
          if (!newId) throw new GraphError('create ad creative: Meta did not return a creative id.', { step: 'create ad creative' })
          try {
            await graphPost(encodeURIComponent(row.ad_id), { creative: { creative_id: newId } }, token, 'point the ad at the new creative')
          } catch (err) {
            const why = err instanceof Error ? err.message : String(err)
            ads.push({
              ok: false,
              ad_id: row.ad_id,
              name: row.name,
              status: row.status,
              creative_id: row.creative_id,
              unused_creative_id: newId,
              lead_form_id_before: row.lead_form_id_before,
              lead_form_id_after: row.lead_form_id_after,
              kept: row.kept,
              error: `The new creative was created, and the ad was not pointed at it (${why}). The ad still uses ${row.creative_id}.`,
            })
            continue
          }
          const { creative: _creative, ...rest } = row
          ads.push({ ...rest, new_creative_id: newId })
        } catch (err) {
          const why = err instanceof Error ? err.message : String(err)
          ads.push({
            ok: false,
            ad_id: row.ad_id,
            name: row.name,
            status: row.status,
            creative_id: row.creative_id,
            lead_form_id_before: row.lead_form_id_before,
            lead_form_id_after: row.lead_form_id_after,
            kept: row.kept,
            error: why,
          })
        }
      }
      return json({ ok: ads.every((row) => row.ok), dry_run: false, lead_form_id: formId, ads })
    }

    // -----------------------------------------------------------------------
    // UPDATE AD COPY — replace the named word lists on an existing ad.
    // A list left off stays. dry_run returns before and after and posts nothing.
    // -----------------------------------------------------------------------
    if (action === 'update_ad_copy') {
      const lists = readCopyAsk(body)
      if (lists.error) return json({ error: lists.error }, 400)
      const ids = descriptionAdIds(body)
      if (ids.error || !ids.ids) return json({ error: ids.error || 'ad_id is needed: an ad in this client’s ad account.' }, 400)
      const dry = isDryRun(body.dry_run)
      const fields = `id,name,account_id,status,effective_status,creative{${CREATIVE_REPLAY_FIELDS}}`
      const loaded: { id: string; ad: Record<string, any> }[] = []
      for (const adId of ids.ids) {
        const read = await readOwnedAd(adId, fields, token, account, client.name)
        if (read.error || !read.ad) return json({ error: read.error || `That ad does not belong to ${client.name}'s ad account.` }, read.status || 400)
        loaded.push({ id: adId, ad: read.ad })
      }
      const planned = loaded.map(({ id, ad }) => {
        const creative = ad.creative && typeof ad.creative === 'object' ? ad.creative : null
        if (!creative?.id) {
          return { ok: false, refused: true, ad_id: id, name: String(ad.name || id), error: 'This ad has no creative to copy. Nothing was changed.' }
        }
        const plan = planAdCopy(creative, lists)
        if (plan.error) {
          return { ok: false, refused: true, ad_id: id, name: String(ad.name || id), creative_id: String(creative.id), error: plan.error }
        }
        return {
          ok: true,
          ad_id: id,
          name: String(ad.name || id),
          status: String(ad.status || ''),
          effective_status: String(ad.effective_status || ''),
          unchanged: plan.unchanged === true,
          creative_id: String(creative.id),
          primary_texts_before: plan.primary_texts_before,
          headlines_before: plan.headlines_before,
          descriptions_before: plan.descriptions_before,
          primary_texts_after: plan.primary_texts_after,
          headlines_after: plan.headlines_after,
          descriptions_after: plan.descriptions_after,
          kept: plan.kept,
          creative: plan.creative,
        }
      })
      if (dry) {
        return json({
          ok: planned.every((row) => row.ok),
          dry_run: true,
          ads: planned.map(({ creative: _creative, ...row }) => row),
        })
      }
      const ads = []
      for (const row of planned) {
        if (!row.ok || row.unchanged || !row.creative) {
          const { creative: _creative, ...rest } = row
          ads.push(rest)
          continue
        }
        try {
          const made = await graphPost(`${account}/adcreatives`, row.creative, token, 'create ad creative')
          const newId = String(made?.id || '')
          if (!newId) throw new GraphError('create ad creative: Meta did not return a creative id.', { step: 'create ad creative' })
          try {
            await graphPost(encodeURIComponent(row.ad_id), { creative: { creative_id: newId } }, token, 'point the ad at the new creative')
          } catch (err) {
            const why = err instanceof Error ? err.message : String(err)
            ads.push({
              ok: false,
              ad_id: row.ad_id,
              name: row.name,
              status: row.status,
              creative_id: row.creative_id,
              unused_creative_id: newId,
              primary_texts_before: row.primary_texts_before,
              headlines_before: row.headlines_before,
              descriptions_before: row.descriptions_before,
              primary_texts_after: row.primary_texts_after,
              headlines_after: row.headlines_after,
              descriptions_after: row.descriptions_after,
              kept: row.kept,
              error: `The new creative was created, and the ad was not pointed at it (${why}). The ad still uses ${row.creative_id}.`,
            })
            continue
          }
          const { creative: _creative, ...rest } = row
          ads.push({ ...rest, new_creative_id: newId })
        } catch (err) {
          const why = err instanceof Error ? err.message : String(err)
          ads.push({
            ok: false,
            ad_id: row.ad_id,
            name: row.name,
            status: row.status,
            creative_id: row.creative_id,
            primary_texts_before: row.primary_texts_before,
            headlines_before: row.headlines_before,
            descriptions_before: row.descriptions_before,
            primary_texts_after: row.primary_texts_after,
            headlines_after: row.headlines_after,
            descriptions_after: row.descriptions_after,
            kept: row.kept,
            error: why,
          })
        }
      }
      return json({ ok: ads.every((row) => row.ok), dry_run: false, ads })
    }

    // -----------------------------------------------------------------------
    // UPDATE AD CTA — change only the button. dry_run posts nothing.
    // -----------------------------------------------------------------------
    if (action === 'update_ad_cta') {
      const ctaType = String(body.cta_type || '').trim()
      if (!ctaType) return json({ error: 'cta_type is needed.' }, 400)
      const ids = descriptionAdIds(body)
      if (ids.error || !ids.ids) return json({ error: ids.error || 'ad_id is needed: an ad in this client’s ad account.' }, 400)
      const dry = isDryRun(body.dry_run)
      const fields = `id,name,account_id,status,effective_status,creative{${CREATIVE_REPLAY_FIELDS}}`
      const loaded: { id: string; ad: Record<string, any> }[] = []
      for (const adId of ids.ids) {
        const read = await readOwnedAd(adId, fields, token, account, client.name)
        if (read.error || !read.ad) return json({ error: read.error || `That ad does not belong to ${client.name}'s ad account.` }, read.status || 400)
        loaded.push({ id: adId, ad: read.ad })
      }
      const planned = loaded.map(({ id, ad }) => {
        const creative = ad.creative && typeof ad.creative === 'object' ? ad.creative : null
        if (!creative?.id) {
          return { ok: false, refused: true, ad_id: id, name: String(ad.name || id), error: 'This ad has no creative to copy. Nothing was changed.' }
        }
        const plan = planAdCta(creative, ctaType)
        if (plan.error) {
          return { ok: false, refused: true, ad_id: id, name: String(ad.name || id), creative_id: String(creative.id), error: plan.error }
        }
        return {
          ok: true,
          ad_id: id,
          name: String(ad.name || id),
          status: String(ad.status || ''),
          effective_status: String(ad.effective_status || ''),
          unchanged: plan.unchanged === true,
          creative_id: String(creative.id),
          cta_type_before: plan.cta_type_before,
          cta_type_after: plan.cta_type_after,
          destination: plan.destination,
          kept: plan.kept,
          creative: plan.creative,
        }
      })
      if (dry) {
        return json({
          ok: planned.every((row) => row.ok),
          dry_run: true,
          cta_type: ctaType.toUpperCase(),
          ads: planned.map(({ creative: _creative, ...row }) => row),
        })
      }
      const ads = []
      for (const row of planned) {
        if (!row.ok || row.unchanged || !row.creative) {
          const { creative: _creative, ...rest } = row
          ads.push(rest)
          continue
        }
        try {
          const made = await graphPost(`${account}/adcreatives`, row.creative, token, 'create ad creative')
          const newId = String(made?.id || '')
          if (!newId) throw new GraphError('create ad creative: Meta did not return a creative id.', { step: 'create ad creative' })
          try {
            await graphPost(encodeURIComponent(row.ad_id), { creative: { creative_id: newId } }, token, 'point the ad at the new creative')
          } catch (err) {
            const why = err instanceof Error ? err.message : String(err)
            ads.push({
              ok: false,
              ad_id: row.ad_id,
              name: row.name,
              status: row.status,
              creative_id: row.creative_id,
              unused_creative_id: newId,
              cta_type_before: row.cta_type_before,
              cta_type_after: row.cta_type_after,
              kept: row.kept,
              error: `The new creative was created, and the ad was not pointed at it (${why}). The ad still uses ${row.creative_id}.`,
            })
            continue
          }
          const { creative: _creative, ...rest } = row
          ads.push({ ...rest, new_creative_id: newId })
        } catch (err) {
          const why = err instanceof Error ? err.message : String(err)
          ads.push({
            ok: false,
            ad_id: row.ad_id,
            name: row.name,
            status: row.status,
            creative_id: row.creative_id,
            cta_type_before: row.cta_type_before,
            cta_type_after: row.cta_type_after,
            kept: row.kept,
            error: why,
          })
        }
      }
      return json({ ok: ads.every((row) => row.ok), dry_run: false, cta_type: ctaType.toUpperCase(), ads })
    }

    // -----------------------------------------------------------------------
    // COPY PUBLISHED AD — a new ad from a creative rebuilt from the original.
    // The Bot door's duplicate_ad. Default status PAUSED. Optional new lead
    // form, website link, or target ad set in this same account. Optional
    // pause of the original. dry_run returns the plan and posts nothing.
    // -----------------------------------------------------------------------
    if (action === 'copy_published_ad') {
      const adId = safeAdId(body.ad_id)
      if (!adId) return json({ error: 'ad_id is needed: an ad in this client’s ad account.' }, 400)
      const status = String(body.status || 'PAUSED').toUpperCase()
      if (status !== 'ACTIVE' && status !== 'PAUSED') return json({ error: 'status has to be ACTIVE or PAUSED.' }, 400)
      const formAsked = body.lead_form_id == null || String(body.lead_form_id).trim() === '' ? '' : leadFormIdOf(body.lead_form_id)
      if (body.lead_form_id != null && String(body.lead_form_id).trim() !== '' && !formAsked) {
        return json({ error: 'lead_form_id has to be the form’s id from lead_forms.' }, 400)
      }
      const linkAsked = String(body.link || '').trim()
      if (linkAsked && !/^https:\/\//i.test(linkAsked)) {
        return json({ error: 'link has to be an https address, like https://example.com/your-page.' }, 400)
      }
      if (formAsked && linkAsked) return json({ error: 'Pass lead_form_id or link, not both. Nothing was changed.' }, 400)
      const ctaAsked = String(body.cta_type || '').trim()
      const pixelAsked = String(body.pixel_id ?? '').trim()
      if (pixelAsked && !/^\d{5,20}$/.test(pixelAsked)) {
        return json({ error: 'pixel_id has to be the pixel’s id, digits only.' }, 400)
      }
      const pauseOriginal = body.pause_original === true
      const dry = isDryRun(body.dry_run)
      const fields = `id,name,account_id,status,effective_status,adset_id,creative{${CREATIVE_REPLAY_FIELDS}}`
      const read = await readOwnedAd(adId, fields, token, account, client.name)
      if (read.error || !read.ad) return json({ error: read.error || `That ad does not belong to ${client.name}'s ad account.` }, read.status || 400)
      const ad = read.ad
      const creative = ad.creative && typeof ad.creative === 'object' ? ad.creative : null
      if (!creative?.id) return json({ error: 'This ad has no creative to copy. Nothing was changed.' }, 400)
      const sourceAdsetId = String(ad.adset_id || '').trim()
      if (!sourceAdsetId) return json({ error: 'This ad has no ad set. Nothing was changed.' }, 400)
      const targetAsked = String(body.target_ad_set_id || body.adset_id || '').trim()
      const adsetId = targetAsked || sourceAdsetId
      const plannedCta = (ctaAsked || leadFormFromCreative(creative).cta_type || '').toUpperCase()
      let callTel = ''
      let phoneMasked = ''
      if (plannedCta === 'CALL_NOW' && !formAsked) {
        let stored = ''
        if (!String(body.phone || '').trim()) stored = await readStoredCallPhone(supabaseUrl, serviceKey, String(client.id))
        const resolvedPhone = resolveCallPhone(body.phone, stored)
        if (resolvedPhone.error) return json({ error: resolvedPhone.error, ad_id: adId }, 400)
        callTel = resolvedPhone.tel || ''
        phoneMasked = maskCallPhone(resolvedPhone.e164 || '')
      }
      const plan = planCopiedCreative(creative, formAsked || undefined, { link: linkAsked || undefined, cta_type: ctaAsked || undefined, call_tel: callTel || undefined })
      if (plan.error) return json({ error: plan.error, ad_id: adId }, 400)
      const afterCta = String(plan.summary?.cta_type || leadFormFromCreative(plan.creative || creative).cta_type || '').toUpperCase()
      if (afterCta === 'CALL_NOW' && plan.destination !== 'instant_form' && !callTel) {
        let stored = ''
        if (!String(body.phone || '').trim()) stored = await readStoredCallPhone(supabaseUrl, serviceKey, String(client.id))
        const resolvedPhone = resolveCallPhone(body.phone, stored)
        if (resolvedPhone.error) return json({ error: resolvedPhone.error, ad_id: adId }, 400)
        callTel = resolvedPhone.tel || ''
        phoneMasked = maskCallPhone(resolvedPhone.e164 || '')
        const again = planCopiedCreative(creative, formAsked || undefined, { link: linkAsked || undefined, cta_type: ctaAsked || undefined, call_tel: callTel })
        if (again.error) return json({ error: again.error, ad_id: adId }, 400)
        Object.assign(plan, again)
      }
      if (formAsked) {
        const formRead = await readLeadForm(formAsked, token)
        const formError = formRead.error || judgeLeadForm(formRead.form, plan.page_id || pageIdOf(creative) || '')
        if (formError) return json({ error: formError, ad_id: adId }, 400)
      }
      const destination = plan.destination || leadFormFromCreative(plan.creative || creative).destination
      const switching = Boolean((formAsked && destination === 'instant_form' && leadFormFromCreative(creative).destination !== 'instant_form') || (linkAsked && destination === 'website' && leadFormFromCreative(creative).destination === 'instant_form'))
      let targetSet: Record<string, any> | null = null
      if (targetAsked || switching || pixelAsked) {
        try {
          targetSet = await graphGet(
            encodeURIComponent(adsetId),
            { fields: 'id,name,account_id,status,effective_status,optimization_goal,destination_type,promoted_object,campaign_id' },
            token
          )
        } catch (err) {
          const statusCode = err instanceof GraphError ? Number(err.detail?.status) : 0
          if (statusCode === 400 || statusCode === 404) {
            return json({ error: `That ad set does not belong to ${client.name}'s ad account. Nothing was created.` }, 400)
          }
          throw err
        }
        if (actId(String(targetSet?.account_id || '')) !== account) {
          return json({ error: `That ad set does not belong to ${client.name}'s ad account. Nothing was created.` }, 400)
        }
        const judged = judgeAdSetForDestination(targetSet, destination === 'instant_form' ? 'instant_form' : destination === 'website' ? 'website' : destination, client.name)
        if (judged.error) return json({ error: judged.error, ad_id: adId }, 400)
      }
      if (pixelAsked) {
        const pixelAct = pixelAccount(client.meta_ad_account_id) || account
        try {
          const listed = await readAdPixels(pixelAct, token)
          if (!pixelOnList(listed.pixels, pixelAsked)) {
            return json({ error: `Unknown pixel ${pixelAsked}. It is not on ${client.name}'s ad account. Nothing was created.` }, 400)
          }
        } catch {
          return json({ error: `Unknown pixel ${pixelAsked}. It is not on ${client.name}'s ad account. Nothing was created.` }, 400)
        }
      }
      const name = wcName(String(body.name || `${ad.name || adId} (copy)`)).slice(0, 255)
      const summary = plan.summary || creativeSummary(plan.creative || creative)
      const planned = {
        ok: true,
        ad_id: adId,
        name: String(ad.name || adId),
        status: String(ad.status || ''),
        adset_id: adsetId,
        source_adset_id: sourceAdsetId,
        creative_id: String(creative.id),
        lead_form_id_before: plan.lead_form_id_before || null,
        lead_form_id_after: plan.lead_form_id_after || null,
        kept: plan.kept,
        destination,
        creative_summary: summary,
        target_ad_set: targetAdSetSummary(targetSet) || { id: adsetId },
        pixel_id: pixelAsked || targetAdSetSummary(targetSet)?.pixel_id || null,
        new_name: name,
        new_status: status,
        pause_original: pauseOriginal,
        ...(phoneMasked ? { phone: phoneMasked } : {}),
        ...(callTel ? { call_to_action: callNowCta(callTel) } : {}),
      }
      if (dry) {
        return json({ ok: true, dry_run: true, ...planned, creative: undefined })
      }
      try {
        const made = await graphPost(`${account}/adcreatives`, plan.creative, token, 'create ad creative')
        const newCreativeId = String(made?.id || '')
        if (!newCreativeId) throw new GraphError('create ad creative: Meta did not return a creative id.', { step: 'create ad creative' })
        let newAdId = ''
        try {
          const created = await graphPost(
            `${account}/ads`,
            { name, adset_id: adsetId, creative: { creative_id: newCreativeId }, status },
            token,
            'create ad'
          )
          newAdId = String(created?.id || '')
          if (!newAdId) throw new GraphError('create ad: Meta did not return an ad id.', { step: 'create ad' })
        } catch (err) {
          const why = err instanceof Error ? err.message : String(err)
          return json({
            ok: false,
            ...planned,
            unused_creative_id: newCreativeId,
            error: `The new creative was created, and the ad was not (${why}).`,
          }, 502)
        }
        let originalPaused = false
        let pauseError = ''
        if (pauseOriginal && String(ad.status || '').toUpperCase() !== 'PAUSED') {
          try {
            await graphPost(encodeURIComponent(adId), { status: 'PAUSED' }, token, 'pause the original ad')
            originalPaused = true
          } catch (err) {
            pauseError = err instanceof Error ? err.message : String(err)
          }
        }
        return json({
          ok: !pauseError,
          dry_run: false,
          ...planned,
          new_ad_id: newAdId,
          new_creative_id: newCreativeId,
          original_paused: originalPaused,
          ...(pauseError ? { error: `The new ad was created, and the original was not paused (${pauseError}).` } : {}),
        })
      } catch (err) {
        const why = err instanceof Error ? err.message : String(err)
        return json({ ok: false, ...planned, error: why }, 502)
      }
    }

    // -----------------------------------------------------------------------
    // AD MEDIA — the pictures and video on one published ad. Read only.
    // Image and video URLs can carry the access token; that is stripped
    // before anything is returned. Nothing is posted.
    // -----------------------------------------------------------------------
    if (action === 'ad_media') {
      const adId = safeAdId(body.ad_id)
      if (!adId) return json({ error: 'ad_id is needed: an ad in this client’s ad account.' }, 400)
      const fields = `id,name,account_id,status,effective_status,adset_id,creative{id,image_hash,image_url,thumbnail_url,video_id,object_story_spec,asset_feed_spec}`
      const read = await readOwnedAd(adId, fields, token, account, client.name)
      if (read.error || !read.ad) return json({ error: read.error || `That ad does not belong to ${client.name}'s ad account.` }, read.status || 400)
      const ad = read.ad
      const creative = ad.creative && typeof ad.creative === 'object' ? ad.creative : null
      const story = creative?.object_story_spec || {}
      const feed = creative?.asset_feed_spec || {}
      const link = story.link_data || {}
      const video = story.video_data || {}
      const images: { hash: string | null; url: string | null }[] = []
      const seenHash = new Set<string>()
      const pushImage = (hash: unknown, url: unknown) => {
        const h = String(hash || '').trim()
        const u = publicMediaUrl(url)
        if (h && seenHash.has(h)) return
        if (h) seenHash.add(h)
        if (h || u) images.push({ hash: h || null, url: u })
      }
      pushImage(link.image_hash, link.picture)
      pushImage(creative?.image_hash, creative?.image_url)
      for (const image of feed.images || []) pushImage(image?.hash, image?.url)
      const hashes = hashesFromCreative(creative).map((row) => row.hash)
      if (hashes.length) {
        try {
          const found = await graphGet(`${account}/adimages`, { hashes: JSON.stringify(hashes), fields: 'hash,url' }, token)
          const byHash = adImagesByHash(found)
          for (const hash of hashes) {
            const hit = byHash[hash]
            pushImage(hash, hit?.url)
            const row = images.find((image) => image.hash === hash)
            if (row && hit?.url) row.url = publicMediaUrl(hit.url)
          }
        } catch {
          // The hashes are still readable without the library urls.
        }
      }
      const videoIds: string[] = []
      const pushVideo = (id: unknown) => {
        const value = String(id || '').trim()
        if (value && !videoIds.includes(value)) videoIds.push(value)
      }
      pushVideo(video.video_id)
      pushVideo(creative?.video_id)
      for (const row of feed.videos || []) pushVideo(row?.video_id)
      const videos = []
      for (const videoId of videoIds) {
        let info: Record<string, any> = {}
        try {
          info = await graphGet(encodeURIComponent(videoId), { fields: 'id,title,length,source,picture,thumbnails' }, token)
        } catch {
          info = { id: videoId }
        }
        const thumbs = Array.isArray(info?.thumbnails?.data) ? info.thumbnails.data : []
        const thumbnail = publicMediaUrl(info.picture) || publicMediaUrl(thumbs[0]?.uri) || publicMediaUrl(video.image_url) || publicMediaUrl(creative?.thumbnail_url)
        const captions = []
        try {
          const listed = await graphGet(`${encodeURIComponent(videoId)}/captions`, { fields: 'id,locale,uri' }, token)
          for (const row of listed?.data || []) {
            let uri = publicMediaUrl(row?.uri)
            let text: string | null = null
            if (!uri && row?.id) {
              try {
                const one = await graphGet(encodeURIComponent(String(row.id)), { fields: 'id,locale,uri' }, token)
                uri = publicMediaUrl(one?.uri)
              } catch {
                // The caption id is still returned.
              }
            }
            captions.push({
              id: row?.id ? String(row.id) : null,
              locale: row?.locale ? String(row.locale) : null,
              uri,
              text,
            })
          }
        } catch {
          // Captions are optional. The video is still returned.
        }
        videos.push({
          video_id: String(info.id || videoId),
          title: info.title ? String(info.title) : (video.title ? String(video.title) : null),
          length: info.length == null ? null : Number(info.length),
          source: publicMediaUrl(info.source),
          thumbnail,
          captions,
        })
      }
      return json({
        ok: true,
        ad_id: String(ad.id || adId),
        name: String(ad.name || ''),
        status: String(ad.status || ''),
        adset_id: String(ad.adset_id || ''),
        creative_id: creative?.id ? String(creative.id) : null,
        images,
        videos,
      })
    }

    // -----------------------------------------------------------------------
    // CREATE AD SET FROM SCRATCH — a new paused ad set with targeting built
    // here, not copied. The campaign has to be in this client's account.
    // A website pixel has to be on that same account. dry_run reads and
    // returns the payload. Nothing is posted.
    // -----------------------------------------------------------------------
    if (action === 'create_adset_scratch') {
      const campaignId = String(body.campaign_id || '').trim()
      const rawName = String(body.name || '').trim()
      if (!campaignId) return json({ error: 'campaign_id is required.' }, 400)
      if (!rawName) return json({ error: 'name is required.' }, 400)
      if (String(body.status || 'PAUSED').toUpperCase() !== 'PAUSED') {
        return json({ error: 'A new ad set is created paused. Turn it on afterwards.' }, 400)
      }
      const targetingIn = body.targeting && typeof body.targeting === 'object' && !Array.isArray(body.targeting) ? body.targeting : null
      if (!targetingIn?.geo_locations || typeof targetingIn.geo_locations !== 'object') {
        return json({ error: 'targeting.geo_locations is required. Nothing was created.' }, 400)
      }
      const parent = await graphGet(
        encodeURIComponent(campaignId),
        { fields: 'id,account_id,objective,daily_budget,lifetime_budget,bid_strategy,special_ad_categories,special_ad_category_country' },
        token
      )
      if (actId(String(parent?.account_id || '')) !== account) {
        return json({ error: `That campaign does not belong to ${client.name}'s ad account.` }, 400)
      }
      const campaignDaily = Number(parent?.daily_budget) || 0
      const campaignLife = Number(parent?.lifetime_budget) || 0
      const cbo = campaignDaily > 0 || campaignLife > 0
      const bids = adSetBidFields(cbo, parent?.bid_strategy)
      if (bids.error) return json({ error: bids.error }, 400)
      const asked = body.daily_budget_cents
      const askedSet = asked !== undefined && asked !== null && asked !== ''
      let dailyBudget: number | null = null
      if (cbo) {
        if (askedSet) return json({ error: 'This campaign holds the budget. Leave daily_budget_cents off. The campaign’s budget is not changed.' }, 400)
      } else {
        const want = Math.round(Number(asked))
        if (!Number.isFinite(want) || want < 100 || want > 5000) {
          return json({ error: 'daily_budget_cents has to be from 100 ($1) to 5000 ($50). Nothing was created.' }, 400)
        }
        dailyBudget = want
      }

      const lead = String(body.optimization || 'lead_form') !== 'website'
      const pageId = String(body.page_id || client.meta_page_id || '')
      const pixel = String(body.pixel_id || '').trim()
      if (lead) {
        if (!pageId) return json({ error: `${client.name} has no Facebook Page set in the CRM.` }, 400)
      } else {
        if (!/^\d{5,20}$/.test(pixel)) return json({ error: 'pixel_id has to be the pixel’s id, digits only.' }, 400)
        const pixelAct = pixelAccount(client.meta_ad_account_id) || account
        try {
          const listed = await readAdPixels(pixelAct, token)
          if (!pixelOnList(listed.pixels, pixel)) {
            return json({ error: `Unknown pixel ${pixel}. It is not on ${client.name}'s ad account. Nothing was created.` }, 400)
          }
        } catch {
          return json({ error: `Unknown pixel ${pixel}. It is not on ${client.name}'s ad account. Nothing was created.` }, 400)
        }
      }

      const targeting = dropBidFields(JSON.parse(JSON.stringify(targetingIn)))
      const ageClamp = clampAdvantageAgeMin(targeting)
      if (restrictedSpecial(parent?.special_ad_categories)) {
        const problem = specialGeoProblem(targeting.geo_locations, targeting.excluded_geo_locations, 'created')
        if (problem) return json({ error: problem }, 400)
        prepareRestrictedTargeting(targeting, { auditPlaces: false, stopped: 'created' })
      }
      const name = wcName(rawName).slice(0, 200)
      const payload = {
        name,
        campaign_id: campaignId,
        billing_event: 'IMPRESSIONS',
        optimization_goal: lead ? 'LEAD_GENERATION' : 'OFFSITE_CONVERSIONS',
        ...bids.fields,
        destination_type: lead ? 'ON_AD' : 'WEBSITE',
        promoted_object: lead ? { page_id: pageId } : { pixel_id: pixel, custom_event_type: 'LEAD' },
        targeting,
        status: 'PAUSED',
        ...(dailyBudget == null ? {} : { daily_budget: dailyBudget }),
        ...(body.start_time ? { start_time: String(body.start_time) } : {}),
      }
      if (isDryRun(body.dry_run)) {
        return json({
          ok: true,
          dry_run: true,
          payload,
          targeting,
          campaign_id: campaignId,
          status: 'PAUSED',
          ...(ageClamp ? { age_min_clamped: ageClamp } : {}),
        })
      }
      const made = await graphPost(`${account}/adsets`, payload, token, 'create ad set')
      return json({
        ok: true,
        adset_id: String(made?.id || ''),
        name,
        status: 'PAUSED',
        campaign_id: campaignId,
        from_scratch: true,
        daily_budget_cents: dailyBudget,
        payload,
        ...(ageClamp ? { age_min_clamped: ageClamp } : {}),
      })
    }

    return json({ error: `Unknown action "${action}".` }, 400)
  } catch (err) {
    if (err instanceof GraphError) {
      return json({ error: err.message, detail: err.detail }, 502)
    }
    return json({ error: String(err instanceof Error ? err.message : err) }, 500)
  }
})
