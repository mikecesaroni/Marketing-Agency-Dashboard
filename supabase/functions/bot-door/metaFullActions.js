// The Bot door: Meta end to end, on a client an admin has given full reins.
//
// Two gates, both required. clients.bot_full_meta is the client. The key
// switch run_meta_ads is the key. Full access does not turn the switch on
// (handsPowers, NOT_IN_FULL_ACCESS). The Bot door cannot set the client flag.
//
// create_ad_set makes one paused lead ad set. Targeting is copied from an
// ad set already in that campaign. When the ad set holds the budget, the
// new line is taken from fund_from_ad_set_id: that ad set is lowered by
// the same amount first and keeps at least $1. If the new ad set is not
// created, that budget is put back. When the campaign holds the budget,
// no ad set budget is set and the campaign budget is not touched.
// Nothing here raises a budget.
//
// set_meta_status pauses or turns on an ad or an ad set in this client's
// account. Campaigns and budgets are refused. Pausing an old ad is how
// related media is turned off. Nothing is deleted.
//
// The lead form is checked through lead-forms, the CRM's own read of the
// Page. Publishing attaches the form. The ad set names the Page.
//
// THE CRM MAKES THE CHANGE. Nothing here talks to Meta. Each change is
// handed to meta-manage or lead-forms, written to bot_actions, and counted
// toward the day's limit.
//
// Plain JavaScript with what it needs handed in, bundled into model.js
// (`npm run bot-model`) and run in Node by scripts/check-bot-door.mjs.

import { adCreativeSlack, adsForStatus, storedCreatives } from '../../../src/lib/adSlack.js'
import { handsLimits, handsPowers, spendsAChange } from './handsActions.js'

const NOT_ON = 'This key can only propose. An admin turns on "Let it act on its own" for it on the Team page. Until then, use propose.'
const NOT_TICKED = 'This key cannot run Meta ads end to end. An admin ticks "Run Meta ads" on the Team page. Full access does not turn that on. The client also needs full Meta reins. Until then, use propose.'

const clip = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n)
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const dollars = (cents) => (cents == null ? null : Math.round(Number(cents)) / 100)

/**
 * Both gates. null when this key may run Meta on this client.
 * A paused client is refused. The flag is checked even when the switch is on.
 */
export function metaReinsBlock(key, client) {
  if (client?.paused_at) return { status: 400, body: { error: `${client.name} is paused, so their ads are left as they are.` } }
  const powers = handsPowers(key)
  if (!client?.bot_full_meta) {
    return { status: 403, body: { error: `${client.name} does not have full Meta reins on. An admin turns that on for the client. The Bot door cannot. Until then, use propose.`, you_may: { run_meta_ads: powers.run_meta_ads === true } } }
  }
  if (!powers.acting) return { status: 403, body: { error: NOT_ON, you_can_act: false, you_may: { run_meta_ads: false } } }
  if (!powers.run_meta_ads) return { status: 403, body: { error: NOT_TICKED, you_may: { run_meta_ads: false } } }
  return null
}

/** why is required, and it is not clipped down to fit. */
export function whyOf(value) {
  const why = String(value ?? '').replace(/\s+/g, ' ').trim()
  if (!why || why.length > 500) return { error: 'why is needed, in 500 characters or fewer.' }
  return { why }
}

const MIN_CENTS = 100

/**
 * The budget on a new ad set. dailyBudget is dollars, or left off.
 * Campaign cents come from Meta (daily or lifetime means the campaign
 * holds the budget). fundFromDailyCents is the ad set the dollars come
 * from. The new line is that amount, and the source keeps at least $1.
 * Nothing is added when the campaign holds the budget.
 */
export function judgeNewAdSet({ dailyBudget, fundFromDailyCents, campaignDailyCents, campaignLifetimeCents }) {
  const cbo = Number(campaignDailyCents) > 0 || Number(campaignLifetimeCents) > 0
  const sent = dailyBudget !== undefined && dailyBudget !== null && String(dailyBudget).trim() !== ''
  if (cbo) {
    if (sent) return { refused: 'This campaign holds the budget. Leave daily_budget off. The campaign’s budget is not changed, and a new ad set does not get one of its own.' }
    return { cbo: true, daily_budget_cents: null }
  }
  if (!sent) return { refused: 'daily_budget is needed, in dollars a day, taken from fund_from_ad_set_id. That ad set keeps at least $1.' }
  const n = Number(dailyBudget)
  if (!Number.isFinite(n)) return { refused: 'daily_budget has to be a number of dollars a day.' }
  const want = Math.round(n * 100)
  if (want < MIN_CENTS) return { refused: 'daily_budget has to be at least $1.' }
  const source = Math.round(Number(fundFromDailyCents))
  if (!Number.isFinite(source) || source < MIN_CENTS) return { refused: 'That ad set has no daily budget to give. Nothing was created.' }
  const room = source - MIN_CENTS
  if (want > room) {
    const sourceDollars = (source / 100).toFixed(2)
    return {
      refused: room < MIN_CENTS
        ? `That ad set is at $${sourceDollars} a day. It has to keep $1, so it cannot fund a new ad set. Nothing was created.`
        : `$${(want / 100).toFixed(2)} a day is more than this ad set can give. It is at $${sourceDollars} a day and has to keep $1, so the most is $${(room / 100).toFixed(2)}. Nothing was created.`,
    }
  }
  return { cbo: false, daily_budget_cents: want, source_before_cents: source, source_after_cents: source - want }
}

/** A form id from lead_forms, on this client's Page, not archived. */
export async function formOnPage({ ask, client, formId }) {
  const id = String(formId || '').trim()
  if (!/^\d{5,30}$/.test(id)) return { error: 'lead_form_id has to be the form’s id from lead_forms.' }
  if (!client.meta_page_id) return { error: `${client.name} has no Facebook Page set in the CRM. A lead form lives on the Page.` }
  const listed = await ask('lead-forms', { action: 'list', client_id: client.id })
  if (!listed.ok) return { error: `The CRM could not read this Page’s forms: ${clip(listed.error, 300)}` }
  const form = (listed.data?.forms || []).find((f) => String(f.id) === id)
  if (!form) return { error: 'That lead form is not on this client’s Facebook Page.' }
  if (String(form.status || '').toUpperCase() === 'ARCHIVED') return { error: 'That lead form is archived.' }
  return { form: { id: String(form.id), name: String(form.name || form.id) } }
}

const STAMP_IN_PATH = /\/(\d{10,})-/

/**
 * Marks this key's own unapproved statics approved, and writes one
 * bot_actions row per stamp. The caller has already checked both gates
 * and that this key dropped them.
 */
export async function approveOwnStatics({ supabase, client, bot, stamps, why }) {
  const want = new Set(stamps.map(String))
  const { data, error } = await supabase.from('client_files').select('storage_path').eq('client_id', client.id).eq('made_by_bot', bot).is('bot_approved_at', null)
  if (error) throw new Error(error.message)
  const paths = (data || []).map((f) => String(f.storage_path || '')).filter((p) => {
    const m = p.match(STAMP_IN_PATH)
    return m && want.has(m[1])
  })
  if (!paths.length) return { approved: 0 }
  const now = new Date().toISOString()
  const upd = await supabase.from('client_files').update({ bot_approved_at: now, bot_approved_by: bot }).eq('client_id', client.id).eq('made_by_bot', bot).is('bot_approved_at', null).in('storage_path', paths)
  if (upd.error) throw new Error(upd.error.message)
  for (const stamp of want) {
    const { error: logErr } = await supabase.from('bot_actions').insert({
      client_id: client.id,
      bot,
      kind: 'approve_static',
      level: 'ad',
      object_id: stamp,
      object_name: stamp,
      before: { bot_approved_at: null },
      after: { bot_approved_by: bot, stamp },
      summary: `Approved static ${stamp}, which this key dropped`,
      why,
      status: 'done',
    })
    if (logErr) throw new Error(logErr.message)
  }
  return { approved: want.size }
}

async function usedToday(supabase, bot, now) {
  const dayAgo = new Date(now.getTime() - 86400000).toISOString()
  const { data, error } = await supabase.from('bot_actions').select('kind, status').eq('bot', bot).gte('created_at', dayAgo)
  if (error) throw new Error(error.message)
  return (data || []).filter(spendsAChange).length
}

const stateOf = (o) => {
  const s = String(o?.effective_status || o?.status || '').toUpperCase()
  if (s === 'ACTIVE') return 'on'
  if (s === 'PAUSED') return 'paused'
  if (s === 'ARCHIVED') return 'archived'
  return s ? s.toLowerCase() : 'unknown'
}

/**
 * create_ad_set and set_meta_status. Refused unless both gates are on.
 */
export async function metaFullActions({ supabase, supabaseUrl = '', action, body, bot, key, client, ask, post, now = new Date() }) {
  const blocked = metaReinsBlock(key, client)
  if (blocked) return blocked
  const why = whyOf(body.why)
  if (why.error) return { status: 400, body: { error: why.error } }
  if (!client.meta_ad_account_id) return { status: 400, body: { error: `${client.name} has no Meta ad account connected.` } }

  const limits = handsLimits(key)
  const used = await usedToday(supabase, bot, now)
  if (used >= limits.max_per_day) return { status: 400, body: { error: `You have made ${plural(limits.max_per_day, 'change')} in the last day, which is your limit. Propose the rest.` } }

  if (action === 'set_meta_status') {
    const type = String(body.object_type || '').trim()
    if (type !== 'ad' && type !== 'ad_set') return { status: 400, body: { error: 'object_type has to be ad or ad_set. Campaigns and budgets are left as they are.' } }
    if (body.daily_budget != null || body.daily_budget_cents != null || body.lifetime_budget != null || body.lifetime_budget_cents != null) {
      return { status: 400, body: { error: 'set_meta_status does not change a budget.' } }
    }
    const status = String(body.status || '').trim().toUpperCase()
    if (status !== 'ACTIVE' && status !== 'PAUSED') return { status: 400, body: { error: 'status has to be ACTIVE or PAUSED.' } }
    const id = String(body.object_id || '').trim()
    if (!id) return { status: 400, body: { error: 'object_id is needed: an ad or an ad set from the account action.' } }
    const read = await ask('meta-manage', { action: 'overview', client_id: client.id })
    if (!read.ok) return { status: 502, body: { error: `The CRM could not read this account from Meta: ${clip(read.error, 300)}` } }
    const overview = read.data || {}
    const level = type === 'ad' ? 'ad' : 'adset'
    const list = type === 'ad' ? overview.ads || [] : overview.adsets || []
    const found = list.find((o) => String(o.id) === id)
    if (!found) return { status: 400, body: { error: `object_id is not ${type === 'ad' ? 'an ad' : 'an ad set'} in this client’s ad account.` } }
    const before = stateOf(found)
    if (before === 'archived') return { status: 400, body: { error: 'It is archived, so it cannot be changed from here.' } }
    const after = status === 'ACTIVE' ? 'on' : 'paused'
    if (before === after) return { status: 400, body: { error: after === 'on' ? 'It is already on.' : 'It is already paused.' } }
    const name = String(found.name || id)
    const sent = await ask('meta-manage', { action: 'update', client_id: client.id, level, object_id: id, status })
    const summary = sent.ok ? `${after === 'on' ? 'Turned on' : 'Paused'} the ${level === 'ad' ? 'ad' : 'ad set'} "${clip(name, 120)}"` : `Tried to set the ${level === 'ad' ? 'ad' : 'ad set'} "${clip(name, 120)}" to ${after}`
    const { error } = await supabase.from('bot_actions').insert({
      client_id: client.id,
      bot,
      kind: 'set_meta_status',
      level,
      object_id: id,
      object_name: clip(name, 200),
      before: { status: before },
      after: { status: after },
      summary,
      why: why.why,
      status: sent.ok ? 'done' : 'failed',
      result: sent.ok ? null : clip(sent.error, 500),
    })
    if (error) throw new Error(error.message)
    if (!sent.ok) return { status: 502, body: { error: `Meta said no: ${clip(sent.error, 300)}` } }
    try {
      const summary = `:robot_face: *${bot}* ${after === 'on' ? 'turned on' : 'paused'} the ${level === 'ad' ? 'ad' : 'ad set'} *${name.replace(/[<>&]/g, '')}* for *${String(client.name).replace(/[<>&]/g, '')}*.`
      let cards = adsForStatus({ level, id, name, ads: overview.ads, adsets: overview.adsets, clientName: client.name, accountId: client.meta_ad_account_id })
      try {
        cards = await storedCreatives({ supabase, supabaseUrl, clientId: client.id, clientName: client.name, accountId: client.meta_ad_account_id, ads: cards })
      } catch {
        // the names from the account read are enough when the CRM rows cannot be read
      }
      await post(cards.length ? adCreativeSlack({ summary, ads: cards }) : summary)
    } catch {
      // written down either way
    }
    return { status: 200, body: { object_type: type, object_id: id, name, before: { status: before }, after: { status: after }, changes_left_today: limits.max_per_day - used - 1 } }
  }

  // create_ad_set
  if (body.daily_budget_cents != null || body.lifetime_budget != null || body.lifetime_budget_cents != null) {
    return { status: 400, body: { error: 'daily_budget is dollars a day. A lifetime budget is not set here, and the campaign’s budget is not changed.' } }
  }
  if (body.status != null && String(body.status).trim() && String(body.status).trim().toUpperCase() !== 'PAUSED') {
    return { status: 400, body: { error: 'A new ad set is created paused. Turn it on with set_meta_status.' } }
  }
  const campaignId = String(body.campaign_id || '').trim()
  const sourceId = String(body.copy_targeting_from_ad_set_id || '').trim()
  const name = clip(body.name, 150)
  if (!campaignId) return { status: 400, body: { error: 'campaign_id is needed: a campaign from the account action.' } }
  if (!sourceId) return { status: 400, body: { error: 'copy_targeting_from_ad_set_id is needed: an ad set in that campaign whose targeting to copy.' } }
  if (!name) return { status: 400, body: { error: 'name is needed.' } }
  const read = await ask('meta-manage', { action: 'overview', client_id: client.id })
  if (!read.ok) return { status: 502, body: { error: `The CRM could not read this account from Meta: ${clip(read.error, 300)}` } }
  const overview = read.data || {}
  const campaign = (overview.campaigns || []).find((c) => String(c.id) === campaignId)
  if (!campaign) return { status: 400, body: { error: 'campaign_id is not a campaign in this client’s ad account.' } }
  const source = (overview.adsets || []).find((s) => String(s.id) === sourceId)
  if (!source) return { status: 400, body: { error: 'copy_targeting_from_ad_set_id is not an ad set in this client’s ad account.' } }
  if (String(source.campaign_id || '') !== campaignId) return { status: 400, body: { error: 'copy_targeting_from_ad_set_id has to be an ad set in that campaign.' } }
  const cbo = Number(campaign.daily_budget) > 0 || Number(campaign.lifetime_budget) > 0
  const fundId = String(body.fund_from_ad_set_id || '').trim()
  if (cbo && fundId) return { status: 400, body: { error: 'This campaign holds the budget. Leave fund_from_ad_set_id off. No ad set budget is moved.' } }
  let fund = null
  if (!cbo) {
    if (!fundId) return { status: 400, body: { error: 'fund_from_ad_set_id is needed: an ad set in this campaign whose daily budget funds the new one. It keeps at least $1.' } }
    fund = (overview.adsets || []).find((s) => String(s.id) === fundId)
    if (!fund) return { status: 400, body: { error: 'fund_from_ad_set_id is not an ad set in this client’s ad account.' } }
    if (String(fund.campaign_id || '') !== campaignId) return { status: 400, body: { error: 'fund_from_ad_set_id has to be an ad set in that campaign.' } }
  }
  const judged = judgeNewAdSet({
    dailyBudget: body.daily_budget,
    fundFromDailyCents: fund ? fund.daily_budget : null,
    campaignDailyCents: campaign.daily_budget,
    campaignLifetimeCents: campaign.lifetime_budget,
  })
  if (judged.refused) return { status: 400, body: { error: judged.refused } }
  const slots = judged.cbo ? 1 : 2
  if (used + slots > limits.max_per_day) {
    return { status: 400, body: { error: `This takes ${slots} changes and you have ${limits.max_per_day - used} left today. Propose it instead.`, changes_left_today: limits.max_per_day - used } }
  }
  const form = await formOnPage({ ask, client, formId: body.lead_form_id })
  if (form.error) return { status: 400, body: { error: form.error } }

  const sent = await ask('meta-manage', {
    action: 'create_adset_copy',
    client_id: client.id,
    campaign_id: campaignId,
    copy_targeting_from_ad_set_id: sourceId,
    name,
    lead_form_id: form.form.id,
    ...(judged.cbo ? {} : { fund_from_ad_set_id: fundId, daily_budget_cents: judged.daily_budget_cents }),
    status: 'PAUSED',
  })
  const madeId = sent.ok ? String(sent.data?.adset_id || '') : ''
  const moved = sent.data?.funded_from
  const lowerStuck = !judged.cbo && ((sent.ok && madeId) || Boolean(sent.data?.budget_still_lowered))
  const movedBefore = dollars(moved?.before_cents ?? judged.source_before_cents)
  const movedAfter = dollars(moved?.after_cents ?? judged.source_after_cents)
  const write = async (row) => {
    const { error } = await supabase.from('bot_actions').insert(row)
    if (error) throw new Error(error.message)
  }
  // A clean failure puts the source back inside meta-manage, so that row is not written.
  if (lowerStuck) {
    await write({
      client_id: client.id,
      bot,
      kind: 'set_budget',
      level: 'adset',
      object_id: String(moved?.id || fundId),
      object_name: clip(moved?.name || fund?.name || fundId, 200),
      before: { daily_budget: movedBefore },
      after: { daily_budget: movedAfter },
      summary: `Lowered the ad set "${clip(moved?.name || fund?.name || fundId, 80)}" from $${Number(movedBefore).toFixed(2)} a day to $${Number(movedAfter).toFixed(2)} a day to fund a new one`,
      why: why.why,
      status: 'done',
    })
  }
  const budgetNote = judged.cbo ? ', on the campaign’s budget' : `, at $${(judged.daily_budget_cents / 100).toFixed(2)} a day taken from "${clip(fund?.name || fundId, 80)}"`
  const summary = sent.ok
    ? `Created the paused lead ad set "${clip(sent.data?.name || name, 120)}" in "${clip(campaign.name || campaignId, 80)}", targeting copied from "${clip(source.name || sourceId, 80)}"${budgetNote}`
    : `Tried to create a lead ad set "${clip(name, 120)}" in "${clip(campaign.name || campaignId, 80)}"`
  const fundedBefore = lowerStuck ? { id: String(moved?.id || fundId), name: moved?.name || fund?.name || fundId, daily_budget: movedBefore } : null
  const fundedAfter = lowerStuck ? { id: String(moved?.id || fundId), name: moved?.name || fund?.name || fundId, daily_budget: movedAfter } : null
  await write({
    client_id: client.id,
    bot,
    kind: 'create_ad_set',
    level: 'adset',
    object_id: madeId || null,
    object_name: clip(sent.data?.name || name, 200),
    before: judged.cbo ? { status: null, daily_budget: null } : { status: null, daily_budget: null, funded_from: fundedBefore },
    after: { status: 'paused', daily_budget: dollars(judged.daily_budget_cents), campaign_id: campaignId, copy_of: sourceId, lead_form_id: form.form.id, ...(fundedAfter ? { funded_from: fundedAfter } : {}) },
    summary,
    why: why.why,
    status: sent.ok && madeId ? 'done' : 'failed',
    result: sent.ok && madeId ? null : clip(sent.error || 'Meta did not say which ad set it made.', 500),
  })
  if (!sent.ok || !madeId) return { status: 502, body: { error: `Meta said no: ${clip(sent.error || 'no ad set id came back', 300)}` } }
  try {
    await post(`:robot_face: *${bot}* created a paused lead ad set for *${String(client.name).replace(/[<>&]/g, '')}*: *${String(sent.data?.name || name).replace(/[<>&]/g, '')}*.`)
  } catch {
    // written down either way
  }
  return {
    status: 200,
    body: {
      ad_set: {
        id: madeId,
        name: String(sent.data?.name || name),
        status: 'paused',
        daily_budget: dollars(judged.daily_budget_cents),
        campaign_id: campaignId,
        copy_of: sourceId,
        lead_form_id: form.form.id,
        ...(fundedAfter ? { funded_from: fundedAfter } : {}),
      },
      changes_left_today: limits.max_per_day - used - slots,
      note: judged.cbo
        ? 'Created paused, on the campaign’s budget. No budget was changed.'
        : 'Created paused. The source ad set was lowered by the same amount, and it kept at least $1. Turn the new one on with set_meta_status. Publish into it to attach the lead form.',
    },
  }
}
