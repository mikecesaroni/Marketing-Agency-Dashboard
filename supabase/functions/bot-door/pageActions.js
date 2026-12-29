// The Bot door: read a Facebook Page's Lead Ads terms, and save a Page id.
//
// meta_page only reads. set_meta_page writes clients.meta_page_id.
// Neither needs clients.bot_full_meta. The door never talks to Meta.
// Both ask meta-manage page_lead_terms, the same token the CRM uses.
//
// A Page already saved on the client is left as it is. Exactly one
// promote_page is adopted. A clear name match is adopted. More than one,
// with no match, needs page_id. A page_id is sent through so a Page
// assigned to the System User can be confirmed when promote_pages and
// me/accounts leave it off. dry_run checks and writes nothing, even
// when the tick is off.
//
// Plain JavaScript, bundled into model.js (`npm run bot-model`).

import { pickPage } from '../../../src/lib/pickPage.js'
import { spendsAChange, handsLimits, handsPowers, mayAct } from './handsActions.js'
import { hideSecrets } from './metaAccountActions.js'
import { isDryRun } from '../_shared/dryRun.js'

const clip = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n)
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const PAGE_ID = /^\d{5,30}$/

const NOT_ACTING = 'This key can only propose. An admin turns on "Let it act on its own" for it on the Team page. A dry_run still works.'
const NOT_TICKED = 'This key may not set a Facebook Page. Full access turns you_may.set_meta_page on. A dry_run still works.'

/** The Lead Ads terms address for a Page id, or null when there is no id. */
export function tosUrl(pageId) {
  const id = String(pageId ?? '').trim()
  return PAGE_ID.test(id) ? `https://www.facebook.com/ads/leadgen/tos?page_id=${id}` : null
}

function tosOf(value) {
  return value === true || value === false ? value : null
}

function pageChoice(row) {
  if (!row || typeof row !== 'object') return null
  const id = String(row.id || '').trim()
  if (!PAGE_ID.test(id)) return null
  return { id, name: hideSecrets(row.name).slice(0, 200) }
}

function asPages(rows) {
  const out = []
  const seen = new Set()
  for (const row of Array.isArray(rows) ? rows : []) {
    const page = pageChoice(row)
    if (!page || seen.has(page.id)) continue
    seen.add(page.id)
    out.push(page)
  }
  return out
}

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

function logRow({ client, bot, why, pageId, name, status, summary, result }) {
  return {
    client_id: client.id,
    bot,
    kind: 'page',
    level: 'account',
    platform: 'meta',
    object_id: pageId || null,
    object_name: clip(name || client.name, 200),
    before: { meta_page_id: null },
    after: { meta_page_id: pageId || null, name: name || null },
    summary,
    why: clip(why, 500),
    status,
    result: result ? clip(hideSecrets(result), 500) : null,
  }
}

async function extraNames(supabase, client) {
  const bare = String(client?.meta_ad_account_id || '').trim().replace(/^act_/i, '')
  if (!/^\d{5,20}$/.test(bare)) return []
  try {
    const { data, error } = await supabase.from('meta_ad_accounts').select('name, business_name').eq('ad_account_id', bare)
    if (error) return []
    const row = Array.isArray(data) ? data[0] : data
    return [row?.name, row?.business_name].map((n) => String(n ?? '').trim()).filter(Boolean)
  } catch {
    return []
  }
}

async function askTerms(ask, client, pageId) {
  const payload = { action: 'page_lead_terms', client_id: client.id }
  if (pageId) payload.page_id = pageId
  return ask('meta-manage', payload)
}

/**
 * meta_page. Read only. Any open key. Nothing is written.
 */
async function readMetaPage({ body, client, ask }) {
  const saved = String(client.meta_page_id ?? '').trim()
  const requested = body.page_id != null && String(body.page_id).trim() !== '' ? String(body.page_id).trim() : ''
  const read = await askTerms(ask, client, PAGE_ID.test(requested) ? requested : '')
  if (!read.ok) {
    return { status: 502, body: { error: clip(hideSecrets(read.error || 'Meta could not read the Page.'), 500) } }
  }
  const data = read.data || {}
  const pageId = String(data.page_id || '').trim()
  return {
    status: 200,
    body: {
      ok: true,
      client_id: client.id,
      saved_page_id: saved || null,
      page_id: pageId || null,
      promote_pages: asPages(data.promote_pages),
      leadgen_tos_accepted: tosOf(data.leadgen_tos_accepted),
      tos_url: tosUrl(pageId),
    },
  }
}

/**
 * set_meta_page. ask(fn, body) calls one of the CRM's functions.
 * A dry run writes nothing.
 */
async function setMetaPage({ supabase, body, bot, key, client, ask, post, now = new Date() }) {
  if (client.archived) return { status: 400, body: { error: `${client.name} is archived, so no Page is saved.` } }
  if (client.paused_at) return { status: 400, body: { error: `${client.name} is paused, so no Page is saved. A paused client is left alone.` } }

  const stored = String(client.meta_page_id ?? '').trim()
  if (stored) {
    return { status: 200, body: { ok: true, status: 'already_set', page_id: stored, tos_url: tosUrl(stored) } }
  }

  const dryRun = isDryRun(body.dry_run)
  let why = ''
  if (!dryRun) {
    why = String(body.why ?? '').trim()
    if (!why) return { status: 400, body: { error: 'why is needed: the reason for this Page, up to 500 characters.' } }
    if (why.length > 500) return { status: 400, body: { error: 'why has to be 500 characters or less.' } }
    if (!mayAct(key)) return { status: 403, body: { error: NOT_ACTING, you_may: { set_meta_page: false } } }
    if (!handsPowers(key).meta_page) return { status: 403, body: { error: NOT_TICKED, you_may: { set_meta_page: false } } }
    const limits = handsLimits(key)
    const used = await changesUsed(supabase, bot, now)
    if (used >= limits.max_per_day) {
      return { status: 400, body: { error: `You have made ${plural(limits.max_per_day, 'change')} in the last day, which is your limit. Nothing was saved.`, changes_left_today: 0 } }
    }
  }

  // A numeric page_id lets page_lead_terms confirm a Page the System User
  // manages directly, even when promote_pages and me/accounts omit it.
  const requested = body.page_id != null && String(body.page_id).trim() !== '' ? String(body.page_id).trim() : ''
  const read = await askTerms(ask, client, PAGE_ID.test(requested) ? requested : '')
  if (!read.ok) {
    const message = clip(hideSecrets(read.error || 'Meta could not list the Pages.'), 500)
    if (!dryRun) {
      await writeAction(supabase, logRow({
        client, bot, why, status: 'failed',
        summary: `Could not read the Pages on ${client.name}'s ad account`,
        result: message,
      }))
    }
    return { status: 502, body: { error: message || 'Meta could not list the Pages.' } }
  }

  const data = read.data || {}
  const promote = asPages(data.promote_pages)
  const managed = asPages(data.managed_pages)
  const pages = asPages([...promote, ...managed])

  const failChoice = async (error) => {
    if (!dryRun) {
      await writeAction(supabase, logRow({
        client, bot, why, name: requested, status: 'failed',
        summary: `Did not save a Facebook Page on ${client.name}`,
        result: error,
      }))
    }
    return { status: 400, body: { error, pages } }
  }

  let chosen = null
  if (requested) {
    if (!PAGE_ID.test(requested)) return failChoice('page_id has to be the id of a Page this account can use.')
    chosen = pages.find((p) => p.id === requested) || null
    if (!chosen) return failChoice(`page_id ${requested} is not a Page on ${client.name}'s ad account or a Page the token manages. Nothing was saved.`)
  } else if (promote.length === 1) {
    chosen = promote[0]
  } else {
    const extras = await extraNames(supabase, client)
    const id = pickPage(client.name, pages, extras)
    chosen = id ? pages.find((p) => p.id === String(id)) || null : null
    if (!chosen) {
      const noun = pages.length === 1 ? 'Page' : 'Pages'
      return failChoice(`${client.name} has ${pages.length} ${noun} to choose from. Pass page_id for the one to save. Nothing was saved.`)
    }
  }

  const listed = await supabase.from('clients').select('id, name, archived, meta_page_id')
  if (listed.error) throw new Error(listed.error.message)
  const other = (listed.data || []).find((c) => c && c.id !== client.id && !c.archived && String(c.meta_page_id || '').trim() === chosen.id)
  if (other) {
    return {
      status: 409,
      body: {
        error: `That Page is already on ${other.name}. One Page on two clients would attach the wrong lead forms. Nothing was written.`,
        client_id: client.id,
        page_id: chosen.id,
      },
    }
  }

  let tos = String(data.page_id || '') === chosen.id ? tosOf(data.leadgen_tos_accepted) : null
  if (String(data.page_id || '') !== chosen.id) {
    const again = await askTerms(ask, client, chosen.id)
    if (again.ok) tos = tosOf(again.data?.leadgen_tos_accepted)
  }
  const url = tosUrl(chosen.id)

  if (dryRun) {
    return {
      status: 200,
      body: { ok: true, dry_run: true, status: 'would_set', page_id: chosen.id, page_name: chosen.name, leadgen_tos_accepted: tos, tos_url: url },
    }
  }

  const summary = chosen.name
    ? `Saved the Facebook Page "${chosen.name}" on ${client.name}`
    : `Saved the Facebook Page ${chosen.id} on ${client.name}`
  const saved = await supabase.from('clients').update({ meta_page_id: chosen.id }).eq('id', client.id)
  if (saved.error) {
    await writeAction(supabase, logRow({
      client, bot, why, pageId: chosen.id, name: chosen.name, status: 'failed',
      summary: `Could not save the Facebook Page on ${client.name}`,
      result: saved.error.message,
    }))
    return { status: 500, body: { error: 'The Page was not saved on the client.', page_id: chosen.id, tos_url: url } }
  }
  await writeAction(supabase, logRow({ client, bot, why, pageId: chosen.id, name: chosen.name, status: 'done', summary }))
  if (typeof post === 'function') {
    try {
      const safe = (s) => String(s).replace(/[<>&]/g, '')
      await post(`:robot_face: *${safe(bot)}* saved a Facebook Page for *${safe(client.name)}*.`)
    } catch {
      // it is saved and written down either way
    }
  }
  return {
    status: 200,
    body: { ok: true, status: 'set', page_id: chosen.id, page_name: chosen.name, leadgen_tos_accepted: tos, tos_url: url },
  }
}

/**
 * meta_page and set_meta_page. action says which.
 */
export async function pageActions(args) {
  if (args.action === 'meta_page') return readMetaPage(args)
  return setMetaPage(args)
}
