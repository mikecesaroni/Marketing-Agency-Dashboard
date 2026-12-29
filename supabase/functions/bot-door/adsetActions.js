// The Bot door: a trial ad set.
//
// 2026-12-04: "Creating ad sets on Meta. Specifically, duplicating an
// existing ad set (same audience, form and placements) with a new daily
// budget, and choosing which existing ads go in it. We'd use this for trial
// ad sets when one ad hogs the budget. Limits that work for us: new ad sets
// capped at $30 a day, at most 2 new ad sets per client per week, and still
// no brand-new campaigns or audiences."
//
// So this is the one way a Bot starts an ad set, and it is a copy. The CRM
// has Meta copy an ad set the client already runs, inside the campaign it is
// in, and puts in ads the client already has. A Bot does not write an
// audience, pick placements, choose a form or make a campaign: there is no
// field here to say any of them.
//
// It is an extra on a key, off until an admin ticks it on the Team page
// (supabase/bot-hands.sql, bot_powers_set), and only on a key whose hands
// are on. What holds it, all checked here before anything is sent:
//
//   - The ad set and every ad have to be in that client's own account, read
//     off Meta at that moment, and the ads in the same campaign as the ad set.
//   - The new ad set's budget is never over the key's limit for a new ad
//     set, nor over its ceiling for any budget.
//   - Where the campaign holds the budget (most are built that way), the
//     copy takes its share out of that budget and adds no spend. It may ask
//     for half of it at most, so a trial cannot starve the ad set it was
//     copied from.
//   - So many new ad sets for one client in seven days and no more, counted
//     across every Bot.
//   - It counts toward the key's changes for the day.
//   - It is made paused unless the Bot says turn_on, and it is written down
//     so a person can switch it off from the Team page.
//
// THE CRM STILL MAKES THE CHANGE: meta-manage's duplicate_adset, with the
// agency's own access. A Bot never signs in to Meta.
//
// Plain JavaScript with what it needs handed in, bundled into model.js
// (`npm run bot-model`) and run in Node by scripts/check-bot-door.mjs.

import { accountForBot, handsLimits, handsPowers, mayAct, MIN_BUDGET, spendsAChange } from './handsActions.js'
import { isDryRun } from '../_shared/dryRun.js'

/** How many ads one new ad set may start with. */
export const MAX_TRIAL_ADS = 6
/** The days the per-client count of new ad sets looks back over. */
export const ADSET_WEEK_DAYS = 7

const clip = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n)
const money = (n) => `$${(Math.round(Number(n) * 100) / 100).toLocaleString('en-US')}`
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

const NOT_ON = 'This key can only propose. An admin turns on "Let it act on its own" for it on the Team page. Until then, use propose.'
const NOT_TICKED = 'This key may not start ad sets. An admin ticks "Start trial ad sets on Meta" for it on the Team page. Until then, propose it in a note.'

/**
 * A trial ad set a Bot asked for, held against the account and the key.
 * Returns { refused: reason }, or what to send: { source, ads, budget, cap,
 * share } (share is { of: the campaign's daily budget } when the copy lives
 * on its campaign's budget, else null).
 * madeThisWeek is how many new ad sets this client got from Bots in the last
 * seven days.
 */
export function judgeTrial(raw, account, limits, powers, madeThisWeek = 0) {
  const b = raw || {}
  const source = account.ad_sets.find((s) => s.id === String(b.adset_id || '').trim())
  if (!source) return { refused: 'adset_id is not an ad set in this client’s ad account. Use an ad set id from the account action.' }

  const ids = [...new Set((Array.isArray(b.ad_ids) ? b.ad_ids : []).map((x) => String(x ?? '').trim()).filter(Boolean))]
  if (!ids.length) return { refused: 'ad_ids is needed: the ads to put in the new ad set, by id from the account action.' }
  if (ids.length > MAX_TRIAL_ADS) return { refused: `A new ad set can start with ${MAX_TRIAL_ADS} ads at most.` }
  const ads = []
  for (const id of ids) {
    const ad = account.ads.find((a) => a.id === id)
    if (!ad) return { refused: `${id} is not an ad in this client’s ad account. Use ad ids from the account action.` }
    if (ad.campaign_id !== source.campaign_id) return { refused: `The ad "${ad.name}" is in another campaign. Pick ads from the campaign the ad set is in.` }
    ads.push(ad)
  }

  // The lower of the two: what a new ad set may spend, and what any budget may be.
  const cap = Math.min(powers.max_adset_budget, limits.max_budget)
  const budget = Math.round(Number(b.daily_budget) * 100) / 100
  if (!Number.isFinite(budget) || budget < MIN_BUDGET) return { refused: `daily_budget is needed, in dollars, at least ${money(MIN_BUDGET)}.` }
  if (budget > cap) return { refused: `${money(budget)} a day is over your limit of ${money(cap)} for a new ad set. Propose it instead.` }

  // An ad set with no budget of its own lives on its campaign's.
  let share = null
  if (source.daily_budget === null || source.daily_budget === undefined) {
    const campaign = account.campaigns.find((c) => c.id === source.campaign_id)
    const whole = campaign ? campaign.daily_budget : null
    if (whole === null || whole === undefined) return { refused: 'This ad set has no daily budget, and neither has its campaign, so a copy cannot be given one. Propose it instead.' }
    const half = Math.floor(whole * 50) / 100
    if (budget > half) return { refused: `${money(budget)} a day is more than half of this campaign’s ${money(whole)} a day. A trial takes its share out of the campaign’s budget, so ask for ${money(half)} or less.` }
    share = { of: whole }
  }

  if (madeThisWeek >= powers.max_adsets_week) return { refused: `This client already got ${plural(madeThisWeek, 'new ad set')} in the last ${ADSET_WEEK_DAYS} days, and ${powers.max_adsets_week} is the limit. Propose it instead.` }
  return { source, ads, budget, cap, share }
}

/**
 * The door's call for a trial ad set:
 *
 *   trial_adset { client_id, adset_id, ad_ids, daily_budget, name?, turn_on?, why, dry_run? }
 *
 * key is the bot_keys row; ask(fn, body) calls one of the CRM's own
 * functions and answers { ok, data, error }; post(text) tells the channel.
 */
export async function adsetActions({ supabase, body, bot, key, client, ask, post, now = new Date() }) {
  if (!mayAct(key)) return { status: 403, body: { error: NOT_ON, you_can_act: false } }
  const powers = handsPowers(key)
  if (!powers.adsets) return { status: 403, body: { error: NOT_TICKED, you_may: { start_trial_ad_sets: false } } }
  const limits = handsLimits(key)
  if (!client.meta_ad_account_id) return { status: 400, body: { error: `${client.name} has no Meta ad account connected.` } }

  const read = await ask('meta-manage', { action: 'overview', client_id: client.id })
  if (!read.ok) return { status: 502, body: { error: `The CRM could not read this account from Meta: ${clip(read.error, 300)}` } }
  const account = accountForBot(read.data)

  // What Bots already did: this Bot's changes for the last day, and the new
  // ad sets any Bot started for this client in the last seven.
  const dayAgo = new Date(now.getTime() - 86400000).toISOString()
  const weekAgo = new Date(now.getTime() - ADSET_WEEK_DAYS * 86400000).toISOString()
  const [mine, made] = await Promise.all([
    supabase.from('bot_actions').select('kind, status').eq('bot', bot).gte('created_at', dayAgo),
    supabase.from('bot_actions').select('status').eq('client_id', client.id).eq('kind', 'new_adset').gte('created_at', weekAgo),
  ])
  if (mine.error) throw new Error(mine.error.message)
  if (made.error) throw new Error(made.error.message)
  const used = (mine.data || []).filter(spendsAChange).length
  // One a person switched off again was still started, so it still counts.
  const madeThisWeek = (made.data || []).filter((r) => r.status !== 'failed').length
  const left = { changes_left_today: Math.max(0, limits.max_per_day - used), new_ad_sets_left_this_week: Math.max(0, powers.max_adsets_week - madeThisWeek) }

  if (used >= limits.max_per_day) return { status: 400, body: { error: `You have made ${plural(limits.max_per_day, 'change')} in the last day, which is your limit. Propose it instead.`, ...left } }
  const j = judgeTrial(body, account, limits, powers, madeThisWeek)
  if (j.refused) return { status: 400, body: { error: j.refused, ...left } }

  const turnOn = body.turn_on === true
  const dryRun = isDryRun(body.dry_run)
  const sent = await ask('meta-manage', {
    action: 'duplicate_adset',
    client_id: client.id,
    adset_id: j.source.id,
    ad_ids: j.ads.map((a) => a.id),
    daily_budget_cents: Math.round(j.budget * 100),
    ...(clip(body.name, 150) ? { name: clip(body.name, 150) } : {}),
    status: turnOn ? 'ACTIVE' : 'PAUSED',
    ...(dryRun ? { validate_only: true } : {}),
  })
  const d = sent.data || {}
  const onCampaign = Boolean(j.share)
  // Held for it and capped, or only capped where Meta would not hold a share.
  const held = onCampaign && (dryRun || d.share_held !== false)
  const budgetWords = !onCampaign ? `at ${money(j.budget)} a day` : held ? `on ${money(j.budget)} a day out of its campaign’s ${money(j.share.of)}` : `capped at ${money(j.budget)} a day of its campaign’s ${money(j.share.of)}`
  const budgetKind = !onCampaign ? 'its own daily budget' : held ? 'a share of the campaign’s budget: that much a day held for it, and never more. The campaign spends what it did before.' : 'a daily cap out of the campaign’s budget. Meta would not hold a share for it, so it gets what the campaign gives it, up to the cap.'

  if (dryRun) {
    if (!sent.ok) return { status: 400, body: { dry_run: true, error: `The CRM’s check said no: ${clip(sent.error, 300)}`, ...left } }
    return {
      status: 200,
      body: {
        dry_run: true,
        would_do: { copy_of: { id: j.source.id, name: j.source.name }, name: d.name, daily_budget: j.budget, budget: budgetKind, ads: j.ads.map((a) => ({ id: a.id, name: a.name })), starts: turnOn ? 'on' : 'paused' },
        ...left,
        note: 'Checked and nothing was made.',
      },
    }
  }

  const got = sent.ok ? d : null
  const leftBehind = !sent.ok && d.left_behind && d.left_behind.adset_id ? String(d.left_behind.adset_id) : ''
  const on = Boolean(got && got.status === 'ACTIVE')
  const name = clip((got && got.name) || body.name || `${j.source.name} - Trial`, 200)
  const count = got ? (got.ads || []).length : j.ads.length
  const summary = `Started the trial ad set "${name}", a copy of "${j.source.name}", ${budgetWords} with ${plural(count, 'ad')} (${on ? 'on' : 'paused'})`
  const record = {
    client_id: client.id,
    bot,
    kind: 'new_adset',
    level: 'adset',
    object_id: got ? String(got.adset_id) : leftBehind || null,
    object_name: name,
    before: { copied_from: j.source.id, copied_from_name: clip(j.source.name, 200) },
    after: { status: on ? 'on' : 'paused', daily_budget: j.budget, budget_on: onCampaign ? 'campaign' : 'adset', ...(onCampaign ? { share_held: held } : {}), ads: got ? (got.ads || []).map((a) => String(a.ad_id)) : [] },
    summary,
    why: clip(body.why, 500) || null,
    status: sent.ok ? 'done' : 'failed',
    result: sent.ok ? (got.turn_on_error ? clip(`Made, but Meta would not turn it on: ${got.turn_on_error}`, 500) : null) : clip(sent.error, 500),
  }
  const { error } = await supabase.from('bot_actions').insert(record)
  if (error) throw new Error(error.message)

  if (!sent.ok) {
    return { status: 502, body: { error: `Meta said no: ${clip(sent.error, 300)}`, ...(leftBehind ? { left_behind: { ad_set_id: leftBehind, status: 'paused', note: 'A paused copy was left in the account. Tell a person; do not turn it on.' } } : {}), ...left } }
  }

  try {
    await post(`:robot_face: *${bot}* started a trial ad set for *${String(client.name).replace(/[<>&]/g, '')}* on its own: ${budgetWords}, ${plural(count, 'ad')}, ${on ? 'switched on' : 'paused'}.`)
  } catch {
    // it is made and written down either way
  }
  return {
    status: 200,
    body: {
      done: true,
      ad_set: { id: String(got.adset_id), name, status: on ? 'on' : 'paused', daily_budget: j.budget, budget: budgetKind, copy_of: { id: j.source.id, name: j.source.name } },
      ads: (got.ads || []).map((a) => ({ id: String(a.ad_id), copy_of: String(a.from_ad_id), name: a.name })),
      ads_meta_refused: (got.failed_ads || []).map((a) => ({ copy_of: String(a.from_ad_id), reason: clip(a.error, 300) })),
      ...(got.turn_on_error ? { not_turned_on: clip(got.turn_on_error, 300) } : {}),
      changes_left_today: Math.max(0, limits.max_per_day - used - 1),
      new_ad_sets_left_this_week: Math.max(0, powers.max_adsets_week - madeThisWeek - 1),
      note: on ? 'It is on and written down in the CRM, where a person can switch it off.' : 'It is made paused, with its ads on inside it. Turn it on with act (level adset) when you want it running.',
    },
  }
}
