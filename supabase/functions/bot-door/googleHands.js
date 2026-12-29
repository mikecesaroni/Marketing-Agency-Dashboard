// The Bot door: a Bot's hands in Google Ads.
//
// "Google Ads changes through the Bot door. Pausing and turning on campaigns
// and ad groups, lowering budgets anytime, raising them under the same $100
// a day and 20% rules, and adding negative keywords. Right now Google is
// proposals only, so a campaign burning $300 with zero conversions sits
// there until someone gets to it." (2026-12-04)
//
// The same shape as the Meta side (handsActions.js), and the same rule: THE
// CRM MAKES THE CHANGE. Nothing here talks to Google. Each change is handed
// to google-manage, the CRM's own function, so a Bot never signs in to
// Google Ads and never holds its key.
//
// IT IS A SEPARATE SWITCH. An admin turning a key's hands on agreed to Meta
// changes; the screen said Google stayed with a person. So changing Google
// Ads needs its own tick on that key (supabase/bot-hands.sql, bot_powers_set),
// off until an admin puts it on.
//
// WHAT HOLDS IT, all checked here before anything is sent:
//
//   - The campaign or ad group has to be in that client's own account, read
//     off Google at that moment.
//   - Pausing and taking a budget down are never limited.
//   - Putting a budget up is held to the key's limits, the same numbers as
//     Meta: never over the ceiling, so many percent at most in one change,
//     and one raise per campaign every three days. A budget shared by
//     several campaigns is left to a person.
//   - Turning on a campaign whose budget is over the ceiling is refused.
//   - A NEGATIVE KEYWORD HAS TO BE ONE THE CRM LISTS. A Bot can block only a
//     search term the CRM itself would block for that client (the list the
//     ads action gives it), on a campaign that term showed in. A made-up
//     negative, "ac repair" on an AC company, would quietly switch a
//     campaign off, and nobody would see why. Exact match unless it asks for
//     phrase; never broad.
//   - The same count of changes a day as Meta, shared between the two.
//   - Every change is written down with what it was before, and the channel
//     is told in the CRM's own words.
//
// Plain JavaScript with what it needs handed in, bundled into model.js
// (`npm run bot-model`) and run in Node by scripts/check-bot-door.mjs.

import { googleBlockList } from './googleActions.js'
import { MIN_BUDGET, RAISE_EVERY_DAYS, handsLimits, handsPowers, mayAct, spendsAChange } from './handsActions.js'
import { isDryRun } from '../_shared/dryRun.js'

/** How many changes one call may carry. Negatives come in handfuls. */
export const MAX_GOOGLE_CHANGES = 20

const WORD = { campaign: 'campaign', ad_group: 'ad group' }
const DOES = new Set(['pause', 'turn_on', 'set_budget', 'add_negative'])
const clip = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n)
const money = (n) => `$${(Math.round(Number(n) * 100) / 100).toLocaleString('en-US')}`
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

const NOT_ON = 'This key can only propose. An admin turns on "Let it act on its own" for it on the Team page. Until then, use propose.'
const NO_GOOGLE = 'This key may not change Google Ads. An admin ticks "Google Ads" for it on the Team page, under its limits. Until then, propose a note.'

/** A client's Google Ads account as it stands, from google-manage's overview, as a Bot is handed it. */
export function googleAccountForBot(overview) {
  const o = overview || {}
  const many = (o.accounts || []).length > 1
  return (o.campaigns || []).map((c) => ({
    campaign_id: String(c.id),
    ...(many ? { account: String(c.customer_id) } : {}),
    name: String(c.name || c.id),
    kind: String(c.kind || ''),
    status: String(c.status || 'unknown'),
    daily_budget: c.daily_budget ?? null,
    ...(c.shared_budget ? { shared_budget: true } : {}),
    ad_groups: (c.ad_groups || []).map((g) => ({ ad_group_id: String(g.id), name: String(g.name || g.id), status: String(g.status || 'unknown') })),
  }))
}

/**
 * One change a Bot asked for in Google Ads, held against the account, the
 * limits and the CRM's own list of search terms to block. campaigns is
 * google-manage's own list (each with customer_id). Returns
 * { refused: reason }, or what to send to google-manage and what to write
 * down: { kind, level, id, name, customer_id, send, before, after, summary }.
 */
export function judgeGoogleChange(raw, campaigns, limits, raised = new Set(), blockList = new Map()) {
  const c = raw || {}
  const kind = String(c.do || '')
  const id = String(c.id || '').replace(/\D/g, '')
  if (!DOES.has(kind)) return { refused: 'do has to be pause, turn_on, set_budget or add_negative.' }
  const level = kind === 'set_budget' || kind === 'add_negative' ? 'campaign' : String(c.level || '')
  if (!WORD[level]) return { refused: 'level has to be campaign or ad_group.' }

  const camp = level === 'campaign' ? campaigns.find((x) => String(x.id) === id) : campaigns.find((x) => (x.ad_groups || []).some((g) => String(g.id) === id))
  const o = level === 'campaign' ? camp : camp && camp.ad_groups.find((g) => String(g.id) === id)
  if (!o) return { refused: `id is not ${level === 'campaign' ? 'a campaign' : 'an ad group'} in this client’s Google Ads account. Use an id from the google_account action.` }
  const customer = String(camp.customer_id || '')
  const what = `the Google ${WORD[level]} "${o.name}"`

  if (kind === 'pause') {
    if (o.status === 'paused') return { refused: 'It is already paused.' }
    if (o.status !== 'on') return { refused: `It is ${o.status}, so there is nothing to pause.` }
    return { kind, level, id, name: o.name, customer_id: customer, send: { action: 'set_status', level, object_id: id, status: 'PAUSED' }, before: { status: 'on' }, after: { status: 'paused' }, summary: `Paused ${what}` }
  }
  if (kind === 'turn_on') {
    if (o.status === 'on') return { refused: 'It is already on.' }
    if (o.status !== 'paused') return { refused: `It is ${o.status}, so it cannot be turned on from here.` }
    if (level === 'campaign' && o.daily_budget !== null && o.daily_budget !== undefined && o.daily_budget > limits.max_budget) return { refused: `Its budget is ${money(o.daily_budget)} a day, over your limit of ${money(limits.max_budget)}. Propose it instead.` }
    return { kind, level, id, name: o.name, customer_id: customer, send: { action: 'set_status', level, object_id: id, status: 'ENABLED' }, before: { status: 'paused' }, after: { status: 'on' }, summary: `Turned on ${what}` }
  }
  if (kind === 'set_budget') {
    const now = camp.daily_budget
    if (now === null || now === undefined) return { refused: 'This campaign shows no daily budget to change.' }
    if (camp.shared_budget) return { refused: 'Its budget is shared with other campaigns, so changing it moves all of them. Propose it instead.' }
    const to = Math.round(Number(c.daily_budget) * 100) / 100
    if (!Number.isFinite(to) || to < MIN_BUDGET) return { refused: `daily_budget is needed, in dollars, at least ${money(MIN_BUDGET)}.` }
    if (to === now) return { refused: `Its budget is already ${money(now)} a day.` }
    if (to > now) {
      if (to > limits.max_budget) return { refused: `${money(to)} a day is over your limit of ${money(limits.max_budget)}. Propose it instead.` }
      const most = Math.round(now * (100 + limits.max_raise_pct)) / 100
      if (to > most) return { refused: `One change can put a budget up ${limits.max_raise_pct} percent at most: from ${money(now)} that is ${money(most)}.` }
      if (raised.has(id)) return { refused: `This budget went up in the last ${RAISE_EVERY_DAYS} days. One raise every ${RAISE_EVERY_DAYS} days.` }
    }
    return { kind, level, id, name: camp.name, customer_id: customer, send: { action: 'set_budget', campaign_id: id, daily_budget_cents: Math.round(to * 100) }, before: { daily_budget: now }, after: { daily_budget: to }, summary: `Budget on ${what}: ${money(now)} a day to ${money(to)} a day` }
  }
  // add_negative
  const text = clip(c.keyword, 80).toLowerCase()
  if (!text) return { refused: 'keyword is needed: the search term to block, exactly as the ads action lists it.' }
  const listed = blockList.get(text)
  if (!listed) return { refused: 'That is not a search term the CRM lists to block for this client. Use one from search_terms_to_block in the ads action, exactly as written.' }
  if (!listed.campaigns.includes(id)) return { refused: 'That search term did not show in this campaign. Block it on the campaign the ads action gives for it.' }
  const match = String(c.match || 'exact').toUpperCase()
  if (match !== 'EXACT' && match !== 'PHRASE') return { refused: 'match has to be exact or phrase.' }
  return { kind, level, id, name: camp.name, customer_id: customer, send: { action: 'add_negative', campaign_id: id, text, match }, before: {}, after: { keyword: text, match: match.toLowerCase() }, summary: `Blocked the search term "${text}" on ${what} (${match.toLowerCase()} match)` }
}

/** What a batch of Google changes did, in a few words. */
export function googleChangesInWords(done) {
  const n = (f) => done.filter(f).length
  const paused = n((d) => d.kind === 'pause')
  const on = n((d) => d.kind === 'turn_on')
  const up = n((d) => d.kind === 'set_budget' && d.after.daily_budget > d.before.daily_budget)
  const down = n((d) => d.kind === 'set_budget' && d.after.daily_budget < d.before.daily_budget)
  const blocked = n((d) => d.kind === 'add_negative')
  return [paused ? `paused ${paused}` : '', on ? `turned on ${on}` : '', up ? `raised ${plural(up, 'budget')}` : '', down ? `lowered ${plural(down, 'budget')}` : '', blocked ? `blocked ${plural(blocked, 'search term')}` : ''].filter(Boolean).join(', ')
}

/**
 * The door's two calls about changing Google Ads:
 *
 *   google_account { client_id }           every campaign as it stands on
 *                                          Google: on or paused, its daily
 *                                          budget, its ad groups. Any key.
 *   google_act     { client_id, changes }  up to twenty changes, each
 *                                          { do, level, id, daily_budget?,
 *                                          keyword?, match?, why }. Only a
 *                                          key an admin has let change
 *                                          Google Ads. dry_run: true has
 *                                          Google check them and make none.
 *
 * key is the bot_keys row; ask(fn, body) calls one of the CRM's own
 * functions and answers { ok, data, error }; post(text) tells the channel.
 */
export async function googleHands({ supabase, action, body, bot, key, client, ask, post, now = new Date() }) {
  const limits = handsLimits(key)
  const powers = handsPowers(key)
  if (!client.google_ads_customer_id) return { status: 400, body: { error: `${client.name} has no Google Ads account connected.` } }

  const read = await ask('google-manage', { action: 'overview', client_id: client.id })
  if (!read.ok) return { status: 502, body: { error: `The CRM could not read this account from Google: ${clip(read.error, 300)}` } }
  const campaigns = read.data?.campaigns || []

  if (action === 'google_account') {
    return {
      status: 200,
      body: {
        client: { id: client.id, name: client.name },
        as_of: 'now, read off Google Ads',
        campaigns: googleAccountForBot(read.data),
        you_can_change_google: powers.google,
        your_limits: powers.google ? limits : null,
        how: powers.google
          ? 'Change things with google_act: pause or turn on a campaign or an ad group, set a campaign’s daily budget in dollars, or block a search term the ads action lists (do: add_negative, id: its campaign_id, keyword: the term).'
          : 'This key may not change Google Ads. Propose a note for anything you would change.',
      },
    }
  }

  // google_act
  if (!mayAct(key)) return { status: 403, body: { error: NOT_ON, you_can_act: false } }
  if (!powers.google) return { status: 403, body: { error: NO_GOOGLE, you_can_change_google: false } }
  const list = Array.isArray(body.changes) ? body.changes.slice(0, MAX_GOOGLE_CHANGES) : []
  if (!list.length) return { status: 400, body: { error: 'changes is needed: a list of { do, level, id, daily_budget, keyword, why }.' } }
  const dry = isDryRun(body.dry_run)

  const dayAgo = new Date(now.getTime() - 86400000).toISOString()
  const raiseAgo = new Date(now.getTime() - RAISE_EVERY_DAYS * 86400000).toISOString()
  const [mine, raises, blockList] = await Promise.all([
    supabase.from('bot_actions').select('kind, status').eq('bot', bot).gte('created_at', dayAgo),
    supabase.from('bot_actions').select('object_id, before, after, status').eq('client_id', client.id).eq('platform', 'google').eq('kind', 'set_budget').gte('created_at', raiseAgo),
    list.some((c) => c && c.do === 'add_negative') ? googleBlockList({ supabase, clientId: client.id, now }) : Promise.resolve(new Map()),
  ])
  if (mine.error) throw new Error(mine.error.message)
  if (raises.error) throw new Error(raises.error.message)
  // The count of changes a day is one count, Meta and Google together.
  let used = (mine.data || []).filter(spendsAChange).length
  const raised = new Set((raises.data || []).filter((r) => r.status === 'done' && Number(r.after?.daily_budget) > Number(r.before?.daily_budget)).map((r) => String(r.object_id)))

  const done = []
  const refused = []
  const failed = []
  const seen = new Set()
  for (const raw of list) {
    const tag = { do: String(raw?.do || ''), id: String(raw?.id || ''), ...(raw?.keyword ? { keyword: clip(raw.keyword, 80) } : {}) }
    if (!dry && used >= limits.max_per_day) { refused.push({ ...tag, reason: `You have made ${plural(limits.max_per_day, 'change')} in the last day, which is your limit. Propose the rest.` }); continue }
    const j = judgeGoogleChange(raw, campaigns, limits, raised, blockList)
    if (j.refused) { refused.push({ ...tag, reason: j.refused }); continue }
    const once = j.kind === 'add_negative' ? `neg|${j.id}|${j.after.keyword}` : `${j.level}|${j.id}`
    if (seen.has(once)) { refused.push({ ...tag, reason: 'Given twice in one call.' }); continue }
    seen.add(once)

    const sent = await ask('google-manage', { ...j.send, client_id: client.id, customer_id: j.customer_id, ...(dry ? { validate_only: true } : {}) })
    if (dry) {
      if (sent.ok) done.push({ ...tag, summary: j.summary })
      else failed.push({ ...tag, reason: `Google said no: ${clip(sent.error, 300)}` })
      continue
    }
    const after = { ...j.after, customer_id: j.customer_id, ...(j.kind === 'add_negative' && sent.ok ? { criterion: String(sent.data?.criterion || '') } : {}) }
    const record = { client_id: client.id, bot, platform: 'google', kind: j.kind, level: j.level, object_id: j.id, object_name: clip(j.name, 200), before: j.before, after, summary: j.summary, why: clip(raw?.why, 500) || null, status: sent.ok ? 'done' : 'failed', result: sent.ok ? null : clip(sent.error, 500) }
    const { error } = await supabase.from('bot_actions').insert(record)
    if (error) throw new Error(error.message)
    if (!sent.ok) { failed.push({ ...tag, reason: `Google said no: ${clip(sent.error, 300)}` }); continue }
    used += 1
    if (j.kind === 'set_budget' && j.after.daily_budget > j.before.daily_budget) raised.add(j.id)
    done.push({ ...tag, kind: j.kind, before: j.before, after: j.after, summary: j.summary })
  }

  if (dry) return { status: 200, body: { dry_run: true, would_do: done, refused, failed, note: 'Google checked these and nothing was changed.' } }
  if (done.length) {
    try {
      await post(`:robot_face: *${bot}* made ${plural(done.length, 'change')} in Google Ads for *${String(client.name).replace(/[<>&]/g, '')}* on its own: ${googleChangesInWords(done)}.`)
    } catch {
      // the changes are made and written down either way
    }
  }
  return {
    status: 200,
    body: {
      done: done.length,
      changes: done.map(({ kind: _kind, before: _before, after: _after, ...d }) => d),
      refused,
      failed,
      changes_left_today: Math.max(0, limits.max_per_day - used),
      note: 'Each change is made and written down in the CRM, where a person can put it back.',
    },
  }
}
