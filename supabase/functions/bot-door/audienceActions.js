// The Bot door: list a client's Meta custom audiences, and create one.
//
// Listing does not spend and does not need full reins. Any open
// key can call custom_audiences. Creating does not spend either, so it does
// not need full reins. A real create needs you_may.create_custom_audience
// (act_limits.audiences, on with full access). The door never talks to Meta.
// Listing, pixels, Pages and Instagram Business accounts go to meta-manage.
//
// audience_type picks the rule:
//   website                        pixel, 1-180 days, optional url_contains
//   fb_page_engagers               Page, 1-365 days
//   ig_engagers                    Instagram Business, 1-365 days
//   lead_form_openers_no_submit    form ids, 1-90 days, lead_generation_dropoff
//   lead_form_submitters           form ids, 1-90 days, submitted
// Lead-form rules include owner_id, the client's Page. The Meta post is
// { name, prefill: true, rule }. subtype is not sent. Graph v21 infers it.
//
// A name that already exists (trimmed, case-insensitive) is not created again.
// dry_run checks and writes nothing, even when the tick is off.
//
// Plain JavaScript, bundled into model.js (`npm run bot-model`).

import { spendsAChange, handsLimits, handsPowers, mayAct } from './handsActions.js'
import { actAccount, hideSecrets } from './metaAccountActions.js'
import { availablePixels } from './pixelActions.js'
import { isDryRun } from '../_shared/dryRun.js'
import {
  AUDIENCE_TYPES,
  audienceName,
  audiencePayload,
  buildAudienceRule,
  leadFormIds,
  retentionDays,
  urlContainsOf,
} from '../_shared/customAudiences.js'

const clip = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n)
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const PAGE_ID = /^\d{5,30}$/
const PIXEL_ID = /^\d{5,30}$/
const IG_ID = /^\d{5,30}$/

const NOT_ACTING = 'This key can only propose. An admin turns on "Let it act on its own" for it on the Team page. A dry_run still works.'
const NOT_TICKED = 'This key may not create custom audiences. Full access turns you_may.create_custom_audience on. A dry_run still works.'

const SAME = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase()

async function changesUsed(supabase, bot, now) {
  const dayAgo = new Date(now.getTime() - 86400000).toISOString()
  const { data, error } = await supabase.from('bot_actions').select('kind, status').eq('bot', bot).gte('created_at', dayAgo)
  if (error) throw new Error(error.message)
  return (data || []).filter(spendsAChange).length
}

async function writeAction(supabase, record) {
  const { error } = await supabase.from('bot_actions').insert(record)
  if (error) throw new Error(error.message)
}

function logRow({ client, bot, why, audienceId, name, audienceType, subtype, retention, adAccountId, status, summary, result }) {
  return {
    client_id: client.id,
    bot,
    kind: 'audience',
    level: 'account',
    platform: 'meta',
    object_id: audienceId || null,
    object_name: clip(name || client.name, 200),
    before: { id: null },
    after: {
      id: audienceId || null,
      name: name || null,
      audience_type: audienceType || null,
      subtype: subtype || null,
      retention_days: retention ?? null,
      ad_account_id: adAccountId || null,
    },
    summary,
    why: clip(why, 500),
    status,
    result: result ? clip(hideSecrets(result), 500) : null,
  }
}

function accountOf(client) {
  const found = actAccount(client?.meta_ad_account_id)
  if (!found.ok && found.reason === 'empty') {
    return { error: `${client.name} has no Meta ad account on file. clients.meta_ad_account_id is empty.` }
  }
  if (!found.ok) {
    return { error: `${client.name} has something in clients.meta_ad_account_id that is not a Meta ad account id.` }
  }
  return { adAccountId: found.ad_account_id }
}

/**
 * custom_audiences. Read only. Any open key. Nothing is written.
 */
async function listCustomAudiences({ client, ask }) {
  const account = accountOf(client)
  if (account.error) return { status: 400, body: { error: account.error } }
  const read = await ask('meta-manage', { action: 'custom_audiences', client_id: client.id })
  if (!read.ok) {
    return { status: 502, body: { error: clip(hideSecrets(read.error || 'Meta could not list the custom audiences.'), 500), ad_account_id: account.adAccountId } }
  }
  const data = read.data || {}
  return {
    status: 200,
    body: {
      ok: true,
      client_id: client.id,
      ad_account_id: data.ad_account_id || account.adAccountId,
      audiences: Array.isArray(data.audiences) ? data.audiences : [],
      ...(data.truncated ? { truncated: true } : {}),
    },
  }
}

async function resolvePixel({ ask, client, body }) {
  const read = await ask('meta-manage', { action: 'ad_pixels', client_id: client.id })
  if (!read.ok) return { error: clip(hideSecrets(read.error || 'Meta could not list the pixels.'), 500), status: 502 }
  const pixels = availablePixels(read.data?.pixels)
  const requested = body.pixel_id != null && String(body.pixel_id).trim() !== '' ? String(body.pixel_id).trim() : ''
  if (requested) {
    if (!PIXEL_ID.test(requested)) return { error: 'pixel_id has to be the id of a pixel on this ad account.' }
    const chosen = pixels.find((p) => p.id === requested)
    if (!chosen) return { error: `pixel_id ${requested} is not an available pixel on ${client.name}'s ad account. Nothing was created.` }
    return { id: chosen.id }
  }
  if (pixels.length > 1) {
    return { error: `${client.name} has ${pixels.length} pixels on this ad account. Pass pixel_id for the one to use. Nothing was created.`, pixels }
  }
  if (pixels.length === 1) return { id: pixels[0].id }
  return { error: `${client.name} has no available pixel on this ad account. Create one with create_pixel, or pass pixel_id. Nothing was created.` }
}

async function resolvePage({ ask, client, body }) {
  const stored = String(client.meta_page_id ?? '').trim()
  const requested = body.page_id != null && String(body.page_id).trim() !== '' ? String(body.page_id).trim() : ''
  if (!requested) {
    if (!PAGE_ID.test(stored)) return { error: `${client.name} has no Facebook Page on file. Pass page_id, or save one with set_meta_page. Nothing was created.` }
    return { id: stored }
  }
  if (!PAGE_ID.test(requested)) return { error: 'page_id has to be the id of a Facebook Page this ad account can use.' }
  if (requested === stored) return { id: requested }
  const read = await ask('meta-manage', { action: 'page_lead_terms', client_id: client.id })
  if (!read.ok) return { error: clip(hideSecrets(read.error || 'Meta could not list the Pages.'), 500), status: 502 }
  const promote = Array.isArray(read.data?.promote_pages) ? read.data.promote_pages : []
  if (promote.some((p) => String(p?.id || '') === requested)) return { id: requested }
  return { error: `page_id ${requested} is not ${client.name}'s Facebook Page and not a Page this ad account can promote. Nothing was created.` }
}

async function resolveInstagram({ ask, client, body, adAccountId }) {
  const read = await ask('meta-manage', { action: 'instagram_accounts', client_id: client.id })
  if (!read.ok) return { error: clip(hideSecrets(read.error || 'Meta could not list the Instagram accounts.'), 500), status: 502 }
  const accounts = (Array.isArray(read.data?.instagram_accounts) ? read.data.instagram_accounts : [])
    .map((row) => ({ id: String(row?.id || '').trim(), username: String(row?.username || '') }))
    .filter((row) => IG_ID.test(row.id))
  const requested = body.ig_account_id != null && String(body.ig_account_id).trim() !== '' ? String(body.ig_account_id).trim() : ''
  if (!accounts.length) {
    return { error: `${client.name}'s ad account ${adAccountId} has no Instagram Business account linked. Page-backed Instagram accounts cannot be used for Instagram engagement audiences. Link an Instagram Business account on that ad account in Meta, then try again. Nothing was created.` }
  }
  if (requested) {
    if (!IG_ID.test(requested)) return { error: 'ig_account_id has to be an Instagram Business account id on this ad account.' }
    const chosen = accounts.find((row) => row.id === requested)
    if (!chosen) return { error: `ig_account_id ${requested} is not an Instagram Business account on ${client.name}'s ad account. Nothing was created.` }
    return { id: chosen.id }
  }
  if (accounts.length > 1) {
    return { error: `${client.name}'s ad account has ${accounts.length} Instagram Business accounts. Pass ig_account_id for the one to use. Nothing was created.` }
  }
  return { id: accounts[0].id }
}

/**
 * create_custom_audience. ask(fn, body) calls one of the CRM's functions.
 * A dry run writes nothing.
 */
async function createCustomAudience({ supabase, body, bot, key, client, ask, post, now = new Date() }) {
  if (client.archived) return { status: 400, body: { error: `${client.name} is archived, so no custom audience is created.` } }
  if (client.paused_at) return { status: 400, body: { error: `${client.name} is paused, so no custom audience is created. A paused client is left alone.` } }

  const account = accountOf(client)
  if (account.error) return { status: 400, body: { error: account.error } }
  const adAccountId = account.adAccountId

  const audienceType = String(body.audience_type ?? '').trim()
  const spec = AUDIENCE_TYPES[audienceType]
  if (!spec) {
    return { status: 400, body: { error: 'audience_type has to be website, fb_page_engagers, ig_engagers, lead_form_openers_no_submit or lead_form_submitters.' } }
  }
  const named = audienceName(body.name)
  if (named.error) return { status: 400, body: { error: named.error } }
  const days = retentionDays(body.retention_days, spec.minDays, spec.maxDays)
  if (days.error) return { status: 400, body: { error: days.error } }
  let urlContains = ''
  let forms = null
  if (audienceType === 'website') {
    const url = urlContainsOf(body.url_contains)
    if (url.error) return { status: 400, body: { error: url.error } }
    urlContains = url.value
  }
  if (audienceType === 'lead_form_openers_no_submit' || audienceType === 'lead_form_submitters') {
    forms = leadFormIds(body)
    if (forms.error) return { status: 400, body: { error: forms.error } }
  }

  const dryRun = isDryRun(body.dry_run)
  let why = ''
  let used = 0
  let limits = handsLimits(key)
  if (!dryRun) {
    why = String(body.why ?? '').trim()
    if (!why) return { status: 400, body: { error: 'why is needed: the reason for this audience, up to 500 characters.' } }
    if (why.length > 500) return { status: 400, body: { error: 'why has to be 500 characters or less.' } }
    if (!mayAct(key)) return { status: 403, body: { error: NOT_ACTING, you_may: { create_custom_audience: false } } }
    if (!handsPowers(key).audiences) return { status: 403, body: { error: NOT_TICKED, you_may: { create_custom_audience: false } } }
    limits = handsLimits(key)
    used = await changesUsed(supabase, bot, now)
    if (used >= limits.max_per_day) {
      return { status: 400, body: { error: `You have made ${plural(limits.max_per_day, 'change')} in the last day, which is your limit. Nothing was created.`, changes_left_today: 0 } }
    }
  }

  const fail = async (error, status = 400) => {
    if (!dryRun) {
      await writeAction(supabase, logRow({
        client, bot, why, name: named.name, audienceType, subtype: spec.subtype, retention: days.days, adAccountId,
        status: 'failed',
        summary: `Did not create a custom audience on ${client.name}'s ad account`,
        result: error,
      }))
    }
    return { status, body: { error, ad_account_id: adAccountId } }
  }

  let sourceId = ''
  let ownerId = ''
  if (audienceType === 'website') {
    const pixel = await resolvePixel({ ask, client, body })
    if (pixel.error) return fail(pixel.error, pixel.status || 400)
    sourceId = pixel.id
  } else if (audienceType === 'fb_page_engagers') {
    const page = await resolvePage({ ask, client, body })
    if (page.error) return fail(page.error, page.status || 400)
    sourceId = page.id
  } else if (audienceType === 'ig_engagers') {
    const ig = await resolveInstagram({ ask, client, body, adAccountId })
    if (ig.error) return fail(ig.error, ig.status || 400)
    sourceId = ig.id
  } else if (audienceType === 'lead_form_openers_no_submit' || audienceType === 'lead_form_submitters') {
    const page = await resolvePage({ ask, client, body })
    if (page.error) return fail(page.error, page.status || 400)
    ownerId = page.id
  }

  const rule = buildAudienceRule({
    audienceType,
    sourceId,
    sourceIds: forms?.ids || [],
    retentionDays: days.days,
    urlContains,
    ownerId,
  })
  const payload = audiencePayload({ name: named.name, rule })

  const listed = await ask('meta-manage', { action: 'custom_audiences', client_id: client.id })
  if (!listed.ok) return fail(clip(hideSecrets(listed.error || 'Meta could not list the custom audiences.'), 500), 502)
  const existing = (Array.isArray(listed.data?.audiences) ? listed.data.audiences : []).find((row) => SAME(row?.name, named.name))
  if (!existing && listed.data?.truncated) {
    return fail('This ad account has more custom audiences than were read, so a duplicate name could not be ruled out. Nothing was created.')
  }
  if (existing) {
    return {
      status: 200,
      body: {
        ok: true,
        already_exists: true,
        status: 'already_exists',
        id: String(existing.id),
        name: String(existing.name || named.name),
        ad_account_id: adAccountId,
        ...(dryRun ? { dry_run: true } : {}),
      },
    }
  }

  if (dryRun) {
    return {
      status: 200,
      body: {
        ok: true,
        dry_run: true,
        status: 'would_create',
        name: named.name,
        audience_type: audienceType,
        subtype: spec.subtype,
        retention_days: days.days,
        ad_account_id: adAccountId,
        payload,
        rule,
      },
    }
  }

  const made = await ask('meta-manage', { action: 'create_custom_audience', ad_account_id: adAccountId, ...payload })
  if (!made.ok) {
    const message = clip(hideSecrets(made.error || 'Meta could not create the custom audience.'), 500)
    await writeAction(supabase, logRow({
      client, bot, why, name: named.name, audienceType, subtype: spec.subtype, retention: days.days, adAccountId,
      status: 'failed',
      summary: `Could not create a custom audience on ${client.name}'s ad account`,
      result: message,
    }))
    return { status: 502, body: { error: message || 'Meta could not create the custom audience.', ad_account_id: adAccountId } }
  }
  const audienceId = String(made.data?.id || '').trim()
  if (!/^\d{5,30}$/.test(audienceId)) {
    await writeAction(supabase, logRow({
      client, bot, why, name: named.name, audienceType, subtype: spec.subtype, retention: days.days, adAccountId,
      status: 'failed',
      summary: `Could not create a custom audience on ${client.name}'s ad account`,
      result: 'Meta did not return an audience id.',
    }))
    return { status: 502, body: { error: 'Meta did not return an audience id.', ad_account_id: adAccountId } }
  }
  const name = String(made.data?.name || named.name).trim().slice(0, 200) || named.name
  const summary = `Created the custom audience "${name}" on ${client.name}'s ad account`
  await writeAction(supabase, logRow({
    client, bot, why, audienceId, name, audienceType, subtype: spec.subtype, retention: days.days, adAccountId,
    status: 'done',
    summary,
  }))
  if (typeof post === 'function') {
    try {
      const safe = (s) => String(s).replace(/[<>&]/g, '')
      await post(`:robot_face: *${safe(bot)}* created a custom audience for *${safe(client.name)}*.`)
    } catch {
      // it is written down either way
    }
  }
  return {
    status: 200,
    body: {
      ok: true,
      status: 'created',
      id: audienceId,
      name,
      audience_type: audienceType,
      subtype: spec.subtype,
      retention_days: days.days,
      ad_account_id: adAccountId,
      changes_left_today: Math.max(0, limits.max_per_day - used - 1),
    },
  }
}

/**
 * custom_audiences and create_custom_audience. action says which.
 */
export async function audienceActions(args) {
  if (args.action === 'custom_audiences') return listCustomAudiences(args)
  return createCustomAudience(args)
}
