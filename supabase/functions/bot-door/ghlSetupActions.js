// The Bot door: a client's GoHighLevel setup form.
//
// The agency's form inside GoHighLevel has no submissions. The answers are
// the ones this CRM keeps, one row per client in ghl_setup (supabase/ghl-setup.sql),
// filled from the staff form (src/lib/ghlSetupFields.js) or the account step
// of the client form. onboarding_links.ghl_submitted_at and
// ghl_setup.completed_at are the two stamps that mean it was submitted.
//
// ANY OPEN KEY MAY READ IT, the same as intake. A paused client is still
// readable: this is a form already in the CRM, and the answer says paused.
// Nothing here writes to the form.
//
// THE EIN IS THE LAST 4 DIGITS. The full number comes back only when the
// call passes a2p_prep: true AND you_may.read_full_ein is true. That switch
// is off until an admin ticks it. Full access turns every you_may switch on,
// including this one (handsPowers, the one list). A full read is written to
// bot_actions without the number, and there is nothing to put back. It does
// not count as one of the day's changes.
//
// A field the form does not store comes back null. The form keeps one
// authorised-representative name, not a first name, last name and title.
// terms_url is the terms page, returned as sms_terms_url. industry and
// use_case are not questions on this form.
//
// Plain JavaScript with what it needs handed in, bundled into model.js
// (`npm run bot-model`) and run in Node by scripts/check-bot-door.mjs.

import { handsPowers } from './handsActions.js'

const text = (v) => {
  if (v === null || v === undefined) return null
  const s = String(v).trim()
  return s || null
}

/** Last 4 digits of an EIN, or null when there are none. Never the whole number when it is longer. */
export function einLast4(value) {
  const digits = String(value ?? '').replace(/\D/g, '')
  if (!digits) return null
  return digits.slice(-4)
}

/** When the form was submitted: the later of the link stamp and completed_at, or null. */
export function ghlSetupFlag(setup, links) {
  const stamps = []
  const done = text(setup?.completed_at)
  if (done) stamps.push(done)
  for (const link of links || []) {
    const at = text(link?.ghl_submitted_at)
    if (at) stamps.push(at)
  }
  stamps.sort()
  const submitted_at = stamps.length ? stamps[stamps.length - 1] : null
  return { submitted: submitted_at !== null, submitted_at }
}

function legalAddress(row) {
  if (!row) return null
  const street = text(row.business_address)
  const city = text(row.business_city)
  const state = text(row.business_state)
  const postal_code = text(row.business_postal_code)
  const country = text(row.business_country)
  if (!street && !city && !state && !postal_code && !country) return null
  return { street, city, state, postal_code, country }
}

function sampleMessages(value) {
  const s = text(value)
  return s ? [s] : null
}

/**
 * The form as a Bot is handed it. fullEin adds `ein` (the stored text, or
 * null when none is on file). Without it the key is left off, so a missing
 * key means "not handed over" and a null means "handed over, nothing on file".
 */
export function setupForBot(row, { submitted = false, submitted_at = null, fullEin = false } = {}) {
  const out = {
    submitted: Boolean(submitted),
    submitted_at: submitted_at || null,
    legal_business_name: text(row?.legal_business_name),
    dba: text(row?.dba_name),
    business_type: text(row?.business_entity_type),
    ein_last4: einLast4(row?.ein),
    legal_address: legalAddress(row),
    website: text(row?.website_url),
    privacy_policy_url: text(row?.privacy_policy_url),
    sms_terms_url: text(row?.terms_url),
    authorized_contact: {
      first_name: null,
      last_name: null,
      title: null,
      name: text(row?.authorized_rep_name),
      email: text(row?.authorized_rep_email),
      phone: text(row?.authorized_rep_phone),
    },
    industry: null,
    use_case: null,
    sample_messages: sampleMessages(row?.sample_sms_message),
    opt_in_method: text(row?.sms_opt_in_method),
  }
  if (fullEin) out.ein = text(row?.ein)
  return out
}

const COLUMNS = 'completed_at, legal_business_name, dba_name, business_entity_type, ein, business_address, business_city, business_state, business_postal_code, business_country, website_url, privacy_policy_url, terms_url, authorized_rep_name, authorized_rep_email, authorized_rep_phone, sample_sms_message, sms_opt_in_method'

/**
 * ghl_setup { client_id, a2p_prep? }
 * key is the bot_keys row. The number never goes into bot_actions.
 */
export async function ghlSetupActions({ supabase, body, bot, key, client }) {
  const who = { id: client.id, name: client.name, paused: Boolean(client.paused_at) }
  const [{ data: row, error }, { data: links, error: linkError }] = await Promise.all([
    supabase.from('ghl_setup').select(COLUMNS).eq('client_id', client.id).maybeSingle(),
    supabase.from('onboarding_links').select('client_id, ghl_submitted_at').eq('client_id', client.id),
  ])
  if (error) throw new Error(error.message)
  if (linkError) throw new Error(linkError.message)

  const flag = ghlSetupFlag(row, links || [])
  const mayReadFull = handsPowers(key).read_full_ein === true
  const full = body?.a2p_prep === true && mayReadFull
  const setup = setupForBot(row, { ...flag, fullEin: full })

  if (full) {
    const record = {
      client_id: client.id,
      bot,
      kind: 'read_ein',
      platform: 'crm',
      before: {},
      after: { full_ein: text(row?.ein) ? 'read' : 'not_on_file' },
      summary: `Read the full EIN on file for ${client.name} for A2P prep. The number is not written here.`,
      why: null,
      status: 'done',
    }
    const { error: wrote } = await supabase.from('bot_actions').insert(record)
    if (wrote) throw new Error(wrote.message)
  }

  const note = [
    row ? 'What they answered on the GoHighLevel setup form. A field the form does not ask is null.' : `${client.name} has no GoHighLevel setup form on file.`,
    full
      ? 'The full EIN is included. This read is written down and cannot be put back.'
      : 'The EIN is the last 4 digits. The full number is returned only with a2p_prep: true and you_may.read_full_ein.',
  ].join(' ')

  return { status: 200, body: { client: who, ...setup, you_may: { read_full_ein: mayReadFull }, note } }
}
