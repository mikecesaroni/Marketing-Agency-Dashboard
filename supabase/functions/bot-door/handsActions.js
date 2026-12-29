// The Bot door: a Bot's hands.
//
// "I want Grok to have full access to do anything possible in the CRM and ad
// accounts." (2026-12-04)
//
// Until now a Bot proposed and a person made the change. With the switch on
// its key turned on by an admin (supabase/bot-hands.sql), a Bot makes the
// change itself, through this file: pause, turn on, move a budget.
//
// THE CRM STILL MAKES THE CHANGE. Nothing here talks to Meta. Each change is
// handed to meta-manage, the function a person's click in the CRM uses, so a
// Bot never signs in to an ad account and never holds its key.
//
// WHAT KEEPS IT SAFE, all of it checked here before anything is sent:
//
//   - The thing has to be in that client's own ad account, read off Meta at
//     that moment. A Bot cannot name another client's ad.
//   - Pausing and taking a budget down are never limited. They only ever
//     spend less.
//   - Putting a budget up is held to the key's limits: never over the
//     ceiling, never more than so many percent in one change, and one raise
//     per ad set or campaign every three days. That last one is the CRM's
//     own rule for a person ("raise 20 to 25% at most every 3 to 4 days",
//     src/lib/metaKnowledge.js): more often and Meta starts learning again.
//   - Turning on an ad set or campaign whose budget is over the ceiling is
//     refused.
//   - So many changes a day and no more, which stops a Bot stuck in a loop.
//   - Every change is written down with what it was before, and the channel
//     is told in the CRM's own words.
//
// Plain JavaScript with what it needs handed in, bundled into model.js
// (`npm run bot-model`) and run in Node by scripts/check-bot-door.mjs.

import { landingPagesForBot } from '../../../src/lib/landingPages.js'
import { adCreativeSlack, adsForStatus, storedCreatives } from '../../../src/lib/adSlack.js'
import { readLandingPages } from './landingPages.js'
import { isDryRun } from '../_shared/dryRun.js'

/** The limits a key gets when an admin turns its hands on without choosing any. */
export const HANDS_USUAL = { max_budget: 100, max_raise_pct: 20, max_per_day: 40 }
/** How many changes one call may carry. */
export const MAX_CHANGES = 10
/** Meta's own floor for a daily budget, in dollars. */
export const MIN_BUDGET = 1
/** How long after putting a budget up before the same one can go up again. */
export const RAISE_EVERY_DAYS = 3

const WORD = { ad: 'ad', adset: 'ad set', campaign: 'campaign' }
const DOES = new Set(['pause', 'turn_on', 'set_budget', 'archive'])
/** Meta does not un-archive an ad. The log and the Team page say so. */
export const ARCHIVE_CANNOT = 'Meta cannot un-archive an ad. This stays archived and cannot be put back. It no longer counts toward the 50 ads in its ad set.'
const ARCHIVE_NEEDS_REINS = 'Archiving an ad needs full Meta reins on the client and "Run Meta ads" on this key. Full access does not turn that on. Until then, use propose.'
const clip = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n)
const cents = (v) => (v === null || v === undefined || v === '' ? null : Number(v))
const dollars = (c) => (c === null ? null : Math.round(c) / 100)
const money = (n) => `$${(Math.round(Number(n) * 100) / 100).toLocaleString('en-US')}`
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** A key's limits, with the usual one wherever none is set. */
export function handsLimits(key) {
  const l = (key && key.act_limits) || {}
  const n = (v, usual) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : usual)
  return { max_budget: n(l.max_budget, HANDS_USUAL.max_budget), max_raise_pct: n(l.max_raise_pct, HANDS_USUAL.max_raise_pct), max_per_day: Math.round(n(l.max_per_day, HANDS_USUAL.max_per_day)) }
}

/** What an admin has let a key do beyond the usual, and how far (supabase/bot-hands.sql, bot_powers_set). */
export const POWERS_USUAL = { max_adset_budget: 30, max_adsets_week: 2 }
/**
 * The you_may switches, in the order the guide lists them. Each line is the
 * name the guide shows and the key it is stored under in act_limits.
 *
 * THIS IS THE LIST. A new permission is one line here, and the door reads it
 * from handsPowers. Full access turns every line on except the ones in
 * NOT_IN_FULL_ACCESS. Nothing else mentions full access, so a switch added
 * later is covered without anyone remembering to wire it.
 *
 * read_full_ein is an exception. It is a client's federal tax ID, and the
 * shared Bots' key has Full access, so that switch stays off until an admin
 * ticks it on this key.
 *
 * run_meta_ads is the other exception. It lets a key approve its own
 * statics, publish them, create a paused lead ad set, and pause or turn
 * on an ad or ad set, and only on a client with bot_full_meta. Full
 * access does not turn it on. An admin ticks it on this key.
 */
export const YOU_MAY = [
  ['change_google_ads', 'google'],
  ['start_trial_ad_sets', 'adsets'],
  ['make_lead_forms', 'lead_forms'],
  ['make_pixels', 'pixels'],
  ['set_meta_page', 'meta_page'],
  ['create_custom_audience', 'audiences'],
  ['upload_media', 'upload_media'],
  ['propose_intake', 'propose_intake'],
  ['link_drive', 'link_drive'],
  ['update_ghl_job', 'ghl_job'],
  ['withdraw_proposals', 'withdraw_proposals'],
  ['pause_clients', 'pause_clients'],
  ['set_google_ids', 'set_google_ids'],
  ['edit_landing_pages', 'edit_landing_pages'],
  ['drop_videos', 'drop_videos'],
  ['read_full_ein', 'read_full_ein'],
  ['run_meta_ads', 'run_meta_ads'],
]
const NOT_IN_FULL_ACCESS = new Set(['read_full_ein', 'run_meta_ads'])
/**
 * Whether a bot_actions row spends one of the day's changes.
 * A failed try does not. Asking the copy system does not. Reading a full
 * EIN does not. Taking back a waiting proposal does not. Taking a static
 * this key dropped off the board does not. Those are written down, and
 * they must not shrink how many ad changes the key may still make.
 */
export function spendsAChange(row) {
  if (!row || row.status === 'failed') return false
  if (row.kind === 'write_copy' || row.kind === 'read_ein' || row.kind === 'withdraw_proposal' || row.kind === 'withdraw_static') return false
  return true
}
/**
 * What this key may do, resolved in one place.
 *
 * Each you_may switch is off until an admin ticks it, and none of them count
 * unless the key may act. Full access (act_limits.full_access) turns every
 * switch on, including ones added to YOU_MAY later, except read_full_ein
 * and run_meta_ads, which stay off until each tick is stored on the key.
 * drop_videos stays on with full access when the key does not say, or says
 * true. An explicit act_limits.drop_videos === false wins over full access
 * and keeps that one switch off. No other switch works that way.
 * Full access also
 * means the key may act on its own even when the can_act column is still
 * off. A shut key may do none of it. The numbers (how big a trial ad set,
 * how many a week) are limits, not switches, and full access does not move
 * them.
 */
export function handsPowers(key) {
  const l = (key && key.act_limits) || {}
  const revoked = Boolean(key && key.revoked_at)
  const full = !revoked && l.full_access === true
  const on = !revoked && (Boolean(key && key.can_act) || full)
  const n = (v, usual) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : usual)
  const powers = {}
  for (const [, stored] of YOU_MAY) {
    const granted = on && ((full && !NOT_IN_FULL_ACCESS.has(stored)) || l[stored] === true)
    powers[stored] = stored === 'drop_videos' && l.drop_videos === false ? false : granted
  }
  powers.full_access = full
  powers.acting = on
  powers.max_adset_budget = n(l.max_adset_budget, POWERS_USUAL.max_adset_budget)
  powers.max_adsets_week = Math.round(n(l.max_adsets_week, POWERS_USUAL.max_adsets_week))
  return powers
}

/** The you_may object the guide hands a Bot: effective values, not the stored ticks. */
export function youMay(key) {
  const p = handsPowers(key)
  const out = {}
  for (const [name, stored] of YOU_MAY) out[name] = p[stored] === true
  return out
}

/** Whether this key may act on its own. Full access counts. A shut key does not. */
export function mayAct(key) {
  return handsPowers(key).acting === true
}

const state = (o) => (String(o.status || '').toUpperCase() === 'ACTIVE' ? 'on' : String(o.status || '').toUpperCase() === 'PAUSED' ? 'paused' : String(o.status || 'unknown').toLowerCase())

/**
 * Whether Meta says this object itself can deliver, from effective_status.
 * null means that field was not on the read, so the caller rolls delivery up
 * from the ads (or the ad sets) instead of trusting a missing value.
 * ACTIVE is the only effective_status this door treats as delivering. A
 * parent that is on while every ad under it is paused still comes back
 * ACTIVE from Meta, and that case is handled by the rollup below.
 */
function effectiveDelivering(o) {
  if (o.effective_status == null || o.effective_status === '') return null
  return String(o.effective_status).toUpperCase() === 'ACTIVE'
}

/** Why an object whose effective_status is present is not delivering. */
function ownOffReason(o) {
  const e = String(o.effective_status || '').toUpperCase()
  if (e === 'PAUSED') return 'paused'
  if (e === 'CAMPAIGN_PAUSED') return 'campaign paused'
  if (e === 'ADSET_PAUSED') return 'ad set paused'
  if (e === 'ARCHIVED') return 'archived'
  if (e === 'DELETED') return 'deleted'
  if (e === 'DISAPPROVED') return 'disapproved'
  if (e === 'WITH_ISSUES') return 'with issues'
  if (e === 'PENDING_REVIEW' || e === 'IN_PROCESS') return 'pending review'
  if (e === 'PENDING_BILLING_INFO') return 'pending billing'
  if (!e) return null
  return e.toLowerCase().replace(/_/g, ' ')
}

/**
 * delivering for a campaign or ad set.
 * Meta's effective_status wins when it says this object is off (paused,
 * campaign paused, and the rest). When it says on, or was not fetched, an
 * ad set is delivering only if one of its ads is, and a campaign only if
 * one of its ad sets is. No children on the read, and an effective_status
 * of ACTIVE, stays delivering: nothing on the read contradicts Meta.
 */
function rollupDelivering(object, children, { emptyReason, noneReason, allPausedReason, isAllPaused }) {
  const own = effectiveDelivering(object)
  if (own === false) return { delivering: false, because: ownOffReason(object) }
  if (children == null) return { delivering: own === true, because: null }
  if (!children.length) {
    if (own === true) return { delivering: true, because: null }
    return { delivering: false, because: emptyReason }
  }
  if (children.some((child) => child.delivering)) return { delivering: true, because: null }
  const allPaused = typeof isAllPaused === 'function' && isAllPaused(children)
  return { delivering: false, because: allPaused ? allPausedReason : noneReason }
}

const withReason = (row, because) => (row.delivering || !because ? row : { ...row, not_delivering_because: because })

/** A client's Meta account as it stands, from meta-manage's overview, as a Bot is handed it. */
export function accountForBot(overview) {
  const o = overview || {}
  const adsKnown = Array.isArray(o.ads)
  const setsKnown = Array.isArray(o.adsets)
  const ads = (o.ads || []).map((a) => ({
    id: String(a.id),
    name: String(a.name || a.id),
    status: state(a),
    delivering: String(a.effective_status || '').toUpperCase() === 'ACTIVE',
    ad_set_id: String(a.adset_id || ''),
    campaign_id: String(a.campaign_id || ''),
  }))
  const adSets = (o.adsets || []).map((s) => {
    const id = String(s.id)
    const rolled = rollupDelivering(s, adsKnown ? ads.filter((a) => a.ad_set_id === id) : null, {
      emptyReason: 'no ads delivering',
      noneReason: 'no ads delivering',
      allPausedReason: 'all ads paused',
      isAllPaused: (list) => list.every((a) => a.status === 'paused'),
    })
    return withReason({
      id,
      name: String(s.name || s.id),
      status: state(s),
      delivering: rolled.delivering,
      campaign_id: String(s.campaign_id || ''),
      daily_budget: dollars(cents(s.daily_budget)),
    }, rolled.because)
  })
  const campaigns = (o.campaigns || []).map((c) => {
    const id = String(c.id)
    const rolled = rollupDelivering(c, setsKnown ? adSets.filter((s) => s.campaign_id === id) : null, {
      emptyReason: 'no ad sets delivering',
      noneReason: 'no ad sets delivering',
      allPausedReason: 'all ads paused',
      isAllPaused: (list) => list.every((s) => s.not_delivering_because === 'all ads paused'),
    })
    const country = Array.isArray(c.special_ad_category_country)
      ? c.special_ad_category_country.map((code) => String(code)).filter(Boolean)
      : []
    const row = withReason({
      id,
      name: String(c.name || c.id),
      status: state(c),
      delivering: rolled.delivering,
      daily_budget: dollars(cents(c.daily_budget)),
    }, rolled.because)
    return {
      ...row,
      special_ad_categories: Array.isArray(c.special_ad_categories) ? c.special_ad_categories.map((name) => String(name)) : [],
      ...(country.length ? { special_ad_category_country: country } : {}),
    }
  })
  return { campaigns, ad_sets: adSets, ads }
}

/**
 * One change a Bot asked for, held against the account and the limits.
 * Returns { refused: reason }, or what to send and what to write down:
 * { kind, level, id, name, patch, before, after, summary }.
 * raised is the set of ids whose budget a Bot put up in the last three days.
 */
export function judgeChange(raw, account, limits, raised = new Set()) {
  const c = raw || {}
  const kind = String(c.do || '')
  const level = String(c.level || '')
  const id = String(c.id || '').trim()
  if (!DOES.has(kind)) return { refused: 'do has to be pause, turn_on, set_budget or archive.' }
  if (!WORD[level]) return { refused: 'level has to be ad, adset or campaign.' }
  const list = level === 'ad' ? account.ads : level === 'adset' ? account.ad_sets : account.campaigns
  const o = list.find((x) => x.id === id)
  if (!o) return { refused: `id is not ${level === 'campaign' ? 'a campaign' : `an ${WORD[level]}`} in this client’s ad account. Use an id from the account action.` }
  const what = `the ${WORD[level]} "${o.name}"`

  if (kind === 'pause') {
    if (o.status === 'paused') return { refused: 'It is already paused.' }
    return { kind, level, id, name: o.name, patch: { status: 'PAUSED' }, before: { status: o.status }, after: { status: 'paused' }, summary: `Paused ${what}` }
  }
  if (kind === 'turn_on') {
    if (o.status === 'on') return { refused: 'It is already on.' }
    if (o.status !== 'paused') return { refused: `It is ${o.status}, so it cannot be turned on from here.` }
    if (o.daily_budget !== null && o.daily_budget !== undefined && o.daily_budget > limits.max_budget) return { refused: `Its budget is ${money(o.daily_budget)} a day, over your limit of ${money(limits.max_budget)}. Propose it instead.` }
    return { kind, level, id, name: o.name, patch: { status: 'ACTIVE' }, before: { status: o.status }, after: { status: 'on' }, summary: `Turned on ${what}` }
  }
  if (kind === 'archive') {
    if (level !== 'ad') return { refused: 'Archive is only for an ad. An ad set or a campaign is left as it is.' }
    if (o.status === 'archived') return { refused: 'It is already archived.' }
    if (o.status !== 'paused') return { refused: 'It has to be paused in Meta before it can be archived. Pause it first. Nothing was changed.' }
    const why = String(c.why ?? '').replace(/\s+/g, ' ').trim()
    if (!why || why.length > 500) return { refused: 'why is needed, in 500 characters or fewer.' }
    return { kind, level, id, name: o.name, patch: { status: 'ARCHIVED' }, before: { status: 'paused' }, after: { status: 'archived' }, summary: `Archived ${what}`, why }
  }
  // set_budget
  if (level === 'ad') return { refused: 'A budget is set on an ad set or a campaign, not on an ad.' }
  const now = o.daily_budget
  if (now === null || now === undefined) return { refused: `This ${WORD[level]} has no daily budget of its own. Its budget is set on the ${level === 'adset' ? 'campaign' : 'ad sets'}.` }
  const to = Math.round(Number(c.daily_budget) * 100) / 100
  if (!Number.isFinite(to) || to < MIN_BUDGET) return { refused: `daily_budget is needed, in dollars, at least ${money(MIN_BUDGET)}.` }
  if (to === now) return { refused: `Its budget is already ${money(now)} a day.` }
  if (to > now) {
    if (to > limits.max_budget) return { refused: `${money(to)} a day is over your limit of ${money(limits.max_budget)}. Propose it instead.` }
    const most = Math.round(now * (100 + limits.max_raise_pct)) / 100
    if (to > most) return { refused: `One change can put a budget up ${limits.max_raise_pct} percent at most: from ${money(now)} that is ${money(most)}.` }
    if (raised.has(id)) return { refused: `This budget went up in the last ${RAISE_EVERY_DAYS} days. One raise every ${RAISE_EVERY_DAYS} days, or Meta starts learning again.` }
  }
  return { kind, level, id, name: o.name, patch: { daily_budget_cents: Math.round(to * 100) }, before: { daily_budget: now }, after: { daily_budget: to }, summary: `Budget on ${what}: ${money(now)} a day to ${money(to)} a day` }
}

/** What a batch of changes did, in a few words: "paused 2 ads, raised 1 budget". */
export function changesInWords(done) {
  const n = (f) => done.filter(f).length
  const paused = n((d) => d.kind === 'pause')
  const on = n((d) => d.kind === 'turn_on')
  const archived = n((d) => d.kind === 'archive')
  const up = n((d) => d.kind === 'set_budget' && d.after.daily_budget > d.before.daily_budget)
  const down = n((d) => d.kind === 'set_budget' && d.after.daily_budget < d.before.daily_budget)
  return [paused ? `paused ${paused}` : '', on ? `turned on ${on}` : '', archived ? `archived ${archived}` : '', up ? `raised ${plural(up, 'budget')}` : '', down ? `lowered ${plural(down, 'budget')}` : ''].filter(Boolean).join(', ')
}

/**
 * Who paused each ad, from this CRM's bot_actions log. The latest done
 * pause wins. A later done turn-on clears it. A pause the CRM did not
 * log (the Ad Doctor, an approved proposal) stays unknown: the three
 * fields are then left off the map.
 */
export function pauseMarks(rows) {
  const marks = new Map()
  const sorted = (Array.isArray(rows) ? rows : [])
    .filter((row) => row && row.level === 'ad' && row.status === 'done' && row.object_id)
    .slice()
    .sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')))
  for (const row of sorted) {
    const id = String(row.object_id)
    const after = row.after && row.after.status
    const paused = row.kind === 'pause' || (row.kind === 'set_meta_status' && after === 'paused')
    const turnedOn = row.kind === 'turn_on' || (row.kind === 'set_meta_status' && after === 'on')
    if (paused) marks.set(id, { paused_by: row.bot ? String(row.bot) : null, paused_at: row.created_at || null, paused_why: row.why ? String(row.why) : null })
    else if (turnedOn) marks.delete(id)
  }
  return marks
}

function withPauseHistory(account, rows) {
  const marks = pauseMarks(rows)
  const unknown = { paused_by: null, paused_at: null, paused_why: null }
  return {
    ...account,
    ads: (account.ads || []).map((ad) => (ad.status === 'paused' ? { ...ad, ...(marks.get(ad.id) || unknown) } : ad)),
  }
}

/** CRM rows plus Meta's lifetime insights. Either count above 0 refuses the archive. */
async function archiveLeads({ supabase, ask, client, adId }) {
  const read = await supabase.from('ad_daily').select('leads').eq('client_id', client.id).eq('ad_id', adId)
  if (read.error) return { error: 'The CRM’s lead count could not be read, so the ad was not archived.' }
  const crm = (read.data || []).reduce((sum, row) => sum + (Number(row.leads) || 0), 0)
  const meta = await ask('meta-manage', { action: 'ad_lifetime_leads', client_id: client.id, ad_id: adId })
  if (!meta.ok) return { error: `Meta’s lifetime lead count could not be read, so the ad was not archived. ${clip(meta.error, 200)}` }
  const metaLeads = Math.round(Number(meta.data?.leads) || 0)
  if (crm > 0 || metaLeads > 0) {
    const bits = []
    if (crm > 0) bits.push(`${crm} in the CRM`)
    if (metaLeads > 0) bits.push(`${metaLeads} in Meta`)
    return { error: `This ad has leads over its whole life (${bits.join(' and ')}), so it was not archived. Only a paused ad with 0 leads can be archived.` }
  }
  return { ok: true }
}

const NOT_ON = 'This key can only propose. An admin turns on "Let it act on its own" for it on the Team page. Until then, use propose.'

/**
 * The door's two calls about changing an ad account:
 *
 *   account { client_id }           the account as it stands on Meta: every
 *                                   campaign, ad set and ad, on or paused,
 *                                   with its daily budget. Any key may read.
 *   act     { client_id, changes }  make up to ten changes, each
 *                                   { do, level, id, daily_budget?, why }.
 *                                   Only a key whose hands are on.
 *
 * key is the bot_keys row; ask(fn, body) calls one of the CRM's own
 * functions and answers { ok, data, error }; post(text) tells the channel.
 */
export async function handsActions({ supabase, supabaseUrl = '', action, body, bot, key, client, ask, post, now = new Date() }) {
  const limits = handsLimits(key)
  if (!client.meta_ad_account_id) return { status: 400, body: { error: `${client.name} has no Meta ad account connected.` } }

  const read = await ask('meta-manage', { action: 'overview', client_id: client.id })
  if (!read.ok) return { status: 502, body: { error: `The CRM could not read this account from Meta: ${clip(read.error, 300)}` } }
  const account = accountForBot(read.data)

  if (action === 'account') {
    const pages = landingPagesForBot(await readLandingPages(supabase, client.id))
    const logged = await supabase.from('bot_actions').select('bot, kind, level, object_id, after, why, status, created_at').eq('client_id', client.id).eq('level', 'ad').eq('status', 'done')
    if (logged.error) throw new Error(logged.error.message)
    const shown = withPauseHistory(account, logged.data)
    return {
      status: 200,
      body: {
        client: { id: client.id, name: client.name, landing_pages: pages },
        as_of: 'now, read off Meta',
        ...shown,
        you_can_act: mayAct(key),
        your_limits: mayAct(key) ? limits : null,
        how: mayAct(key)
          ? 'Change things with act. A budget is in dollars a day and lives on the ad set, or on the campaign when the ad sets show none.'
          : 'This key can only propose. Use propose for anything you would change.',
      },
    }
  }

  // act
  if (!mayAct(key)) return { status: 403, body: { error: NOT_ON, you_can_act: false } }
  const list = Array.isArray(body.changes) ? body.changes.slice(0, MAX_CHANGES) : []
  if (!list.length) return { status: 400, body: { error: 'changes is needed: a list of { do, level, id, daily_budget, why }.' } }

  // What Bots already did here: this Bot's count for the last day, and the
  // budgets any Bot put up for this client in the last three days.
  const dayAgo = new Date(now.getTime() - 86400000).toISOString()
  const raiseAgo = new Date(now.getTime() - RAISE_EVERY_DAYS * 86400000).toISOString()
  const [mine, raises] = await Promise.all([
    supabase.from('bot_actions').select('kind, status').eq('bot', bot).gte('created_at', dayAgo),
    supabase.from('bot_actions').select('object_id, before, after, status').eq('client_id', client.id).eq('kind', 'set_budget').gte('created_at', raiseAgo),
  ])
  if (mine.error) throw new Error(mine.error.message)
  if (raises.error) throw new Error(raises.error.message)
  // Asking the copy system, and reading a full EIN, are not changes to an account.
  let used = (mine.data || []).filter(spendsAChange).length
  const raised = new Set((raises.data || []).filter((r) => r.status === 'done' && Number(r.after?.daily_budget) > Number(r.before?.daily_budget)).map((r) => String(r.object_id)))

  const done = []
  const refused = []
  const failed = []
  const seen = new Set()
  for (const raw of list) {
    const tag = { do: String(raw?.do || ''), level: String(raw?.level || ''), id: String(raw?.id || '') }
    if (used >= limits.max_per_day) { refused.push({ ...tag, reason: `You have made ${plural(limits.max_per_day, 'change')} in the last day, which is your limit. Propose the rest.` }); continue }
    if (seen.has(`${tag.level}|${tag.id}`)) { refused.push({ ...tag, reason: 'One change per thing in a call.' }); continue }
    const j = judgeChange(raw, account, limits, raised)
    if (j.refused) { refused.push({ ...tag, reason: j.refused }); continue }
    if (j.kind === 'archive') {
      if (client?.paused_at) { refused.push({ ...tag, reason: `${client.name} is paused, so their ads are left as they are.` }); continue }
      const powers = handsPowers(key)
      if (!client?.bot_full_meta || !powers.run_meta_ads) { refused.push({ ...tag, reason: ARCHIVE_NEEDS_REINS }); continue }
      const leads = await archiveLeads({ supabase, ask, client, adId: j.id })
      if (leads.error) { refused.push({ ...tag, reason: leads.error }); continue }
    }
    seen.add(`${tag.level}|${tag.id}`)

    if (isDryRun(body.dry_run)) {
      done.push({ ...tag, kind: j.kind, before: j.before, after: j.after, summary: j.summary, dry_run: true })
      continue
    }

    const sent = await ask('meta-manage', { action: 'update', client_id: client.id, level: j.level, object_id: j.id, ...j.patch })
    const record = { client_id: client.id, bot, kind: j.kind, level: j.level, object_id: j.id, object_name: clip(j.name, 200), before: j.before, after: j.after, summary: j.summary, why: j.kind === 'archive' ? j.why : (clip(raw?.why, 500) || null), status: sent.ok ? 'done' : 'failed', result: sent.ok ? (j.kind === 'archive' ? ARCHIVE_CANNOT : null) : clip(sent.error, 500) }
    const { error } = await supabase.from('bot_actions').insert(record)
    if (error) throw new Error(error.message)
    if (!sent.ok) { failed.push({ ...tag, reason: `Meta said no: ${clip(sent.error, 300)}` }); continue }
    used += 1
    if (j.kind === 'set_budget' && j.after.daily_budget > j.before.daily_budget) raised.add(j.id)
    done.push({ ...tag, kind: j.kind, before: j.before, after: j.after, summary: j.summary, ...(j.kind === 'archive' ? { note: ARCHIVE_CANNOT } : {}) })
  }

  if (isDryRun(body.dry_run)) {
    return { status: 200, body: { dry_run: true, done: done.length, changes: done, refused, failed, note: 'Checked and nothing was made. Meta was only read.' } }
  }

  if (done.length) {
    try {
      const summary = `:robot_face: *${bot}* made ${plural(done.length, 'change')} for *${String(client.name).replace(/[<>&]/g, '')}* on its own: ${changesInWords(done)}.`
      // Pictures only for what was turned on. A pause is the sentence alone,
      // even when the CRM has the creative. A batch that does both shows
      // the ads that were turned on and leaves the paused ones out of the cards.
      const turnedOn = done
        .filter((change) => change.kind === 'turn_on' && (change.level === 'ad' || change.level === 'adset'))
        .flatMap((change) => adsForStatus({ level: change.level, id: change.id, ads: account.ads, adsets: account.ad_sets, clientName: client.name, accountId: client.meta_ad_account_id }))
      const paused = done.some((change) => change.kind === 'pause' || change.kind === 'archive')
      let shown = turnedOn
      if (turnedOn.length) {
        try {
          shown = await storedCreatives({ supabase, supabaseUrl, clientId: client.id, clientName: client.name, accountId: client.meta_ad_account_id, ads: turnedOn })
        } catch {
          shown = turnedOn
        }
      }
      if (shown.length) await post(adCreativeSlack({ summary, ads: shown }))
      else if (paused) await post(adCreativeSlack({ summary, images: false }))
      else await post(summary)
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
      note: done.some((change) => change.kind === 'archive')
        ? `Each change is written down. ${ARCHIVE_CANNOT}`
        : 'Each change is made and written down in the CRM, where a person can put it back.',
    },
  }
}
