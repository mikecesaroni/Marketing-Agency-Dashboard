// The Bot door: which Meta ad account a client is on, and the pixels on it.
//
// Read only. Any open key, including a paused client. It does not write
// bot_actions, it does not change the client, and it does not count toward
// the day's limit. An archived client never reaches this file.
//
// THE ACCOUNT ID THAT WINS is clients.meta_ad_account_id. That is the column
// meta-manage, meta-publish and the rest of this door already use. The other
// places an id can sit do not override it:
//   meta_ad_accounts.ad_account_id is the catalog of accounts the token can
//     see (a name and a business). It does not say which client owns one.
//   meta_unmapped_accounts.ad_account_id is an account nobody has pointed at
//     a client. Mapping it writes clients.meta_ad_account_id.
//   published_ads.ad_account_id is the account an ad was published into.
//   The call-sheet answer meta_ad_account is free text. It is not the id.
//
// The pixels are read live by meta-manage (GET /act_<id>/adspixels), which
// holds the same META_ACCESS_TOKEN as meta-publish. This file never sees
// that token and never talks to Meta itself.

const clip = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n)

export const AD_ACCOUNT_SOURCE = {
  table: 'clients',
  column: 'meta_ad_account_id',
  wins: 'This column wins. meta_ad_accounts is the name catalog, meta_unmapped_accounts is unmapped until copied here, published_ads.ad_account_id is where an ad was published, and the call-sheet answer meta_ad_account is free text.',
}

/** Strip a token out of anything Meta, or a pixel name, might echo back. */
export function hideSecrets(value) {
  return String(value ?? '')
    .replace(/access_token=[^&\s]+/gi, 'access_token=(hidden)')
    .replace(/input_token=[^&\s]+/gi, 'input_token=(hidden)')
    .replace(/\bEAA[A-Za-z0-9]{20,}\b/g, '(hidden)')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * The act_ id meta-manage will call, from the value stored on the client.
 * Digits only, with or without an act_ prefix. Anything else is not an id.
 */
export function actAccount(raw) {
  const stored = String(raw ?? '').trim()
  if (!stored) return { stored: null, ad_account_id: null, ok: false, reason: 'empty' }
  const bare = stored.replace(/^act_/i, '')
  if (!/^\d{5,20}$/.test(bare)) return { stored, ad_account_id: null, ok: false, reason: 'not_an_id' }
  return { stored, ad_account_id: `act_${bare}`, ok: true }
}

function pixelForBot(row) {
  if (!row || typeof row !== 'object') return null
  const id = String(row.id || '').trim()
  if (!/^\d{5,30}$/.test(id)) return null
  const when = (value) => {
    const text = hideSecrets(value).slice(0, 40)
    return text || null
  }
  return {
    id,
    name: hideSecrets(row.name).slice(0, 200),
    last_fired_time: when(row.last_fired_time),
    creation_time: when(row.creation_time),
    is_unavailable: row.is_unavailable == null ? null : Boolean(row.is_unavailable),
  }
}

/**
 * { status, body } for meta_ad_account.
 * No ad account: ad_account_id null and a message. Meta's refusal: error is
 * Meta's message, status 200, so it is not a 500. No pixels: pixels is [].
 */
export async function metaAccountActions({ client, ask }) {
  const found = actAccount(client?.meta_ad_account_id)
  const base = {
    client_id: client.id,
    client: client.name,
    ad_account_id: found.ad_account_id,
    stored: found.stored,
    source: AD_ACCOUNT_SOURCE,
    pixels: [],
  }
  if (!found.ok && found.reason === 'empty') {
    return {
      status: 200,
      body: {
        ...base,
        message: `${client.name} has no Meta ad account on file. clients.meta_ad_account_id is empty.`,
      },
    }
  }
  if (!found.ok) {
    return {
      status: 200,
      body: {
        ...base,
        message: `${client.name} has something in clients.meta_ad_account_id that is not a Meta ad account id. It was left as it is, and Meta was not asked.`,
      },
    }
  }

  const [read, statusRead] = await Promise.all([
    ask('meta-manage', { action: 'ad_pixels', client_id: client.id }),
    ask('meta-manage', { action: 'ad_account_status', client_id: client.id }),
  ])
  const statusBody = statusRead.ok ? statusRead.data || {} : {}
  const business = statusBody.business && typeof statusBody.business === 'object' && !Array.isArray(statusBody.business)
    ? {
        id: statusBody.business.id == null ? null : clip(hideSecrets(statusBody.business.id), 40) || null,
        name: statusBody.business.name == null ? null : clip(hideSecrets(statusBody.business.name), 200) || null,
      }
    : null
  const statusFields = {
    account_status: statusBody.account_status ?? null,
    account_status_label: statusBody.account_status_label ?? null,
    disable_reason: statusBody.disable_reason ?? null,
    disable_reason_label: statusBody.disable_reason_label ?? null,
    funding_source_details: statusBody.funding_source_details ?? null,
    amount_spent: statusBody.amount_spent ?? null,
    spend_cap: statusBody.spend_cap ?? null,
    balance: statusBody.balance ?? null,
    currency: statusBody.currency ?? null,
    can_run: statusRead.ok ? statusBody.can_run === true : false,
    cannot_run_reasons: statusRead.ok
      ? (Array.isArray(statusBody.cannot_run_reasons) ? statusBody.cannot_run_reasons : [])
      : [clip(hideSecrets(statusRead.error || 'Meta could not read the ad account status.'), 300)],
    business: statusRead.ok ? (business && business.id ? business : null) : null,
    owner: statusRead.ok ? (statusBody.owner == null ? null : clip(hideSecrets(statusBody.owner), 40) || null) : null,
    owned_by_agency: statusRead.ok
      ? (statusBody.owned_by_agency === true ? true : statusBody.owned_by_agency === false ? false : null)
      : null,
  }
  if (statusRead.ok && statusBody.business_note) {
    statusFields.business_note = clip(hideSecrets(statusBody.business_note), 300)
  } else if (!statusRead.ok) {
    statusFields.business_note = clip(hideSecrets(statusRead.error || 'Meta could not read which business owns this ad account.'), 300)
  }
  if (!read.ok) {
    return {
      status: 200,
      body: {
        ...base,
        ...statusFields,
        error: clip(hideSecrets(read.error || 'Meta could not list the pixels.'), 500),
      },
    }
  }
  const pixels = (Array.isArray(read.data?.pixels) ? read.data.pixels : []).map(pixelForBot).filter(Boolean)
  const body = {
    ...base,
    ...statusFields,
    pixels,
    note: 'Read only. Nothing was written, and this does not count toward the day’s limit.',
  }
  if (read.data?.truncated) body.truncated = true
  if (!pixels.length) body.message = 'This ad account has no pixels.'
  return { status: 200, body }
}
