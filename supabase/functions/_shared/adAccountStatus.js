// Meta ad account status, as a Bot is handed it.
//
// account_status and disable_reason are numbers on the Graph API. The labels
// below are the plain names for those numbers. funding_source_details is
// already masked by Meta; only type and display_string are kept. Card
// numbers and any other funding field are dropped.
//
// can_run is true only when the account is ACTIVE or IN_GRACE_PERIOD and
// Meta has not given a disable reason. DISABLED and UNSETTLED cannot run.

export const ACCOUNT_STATUS_LABELS = {
  1: 'ACTIVE',
  2: 'DISABLED',
  3: 'UNSETTLED',
  7: 'PENDING_RISK_REVIEW',
  8: 'PENDING_SETTLEMENT',
  9: 'IN_GRACE_PERIOD',
  100: 'PENDING_CLOSURE',
  101: 'CLOSED',
}

export const DISABLE_REASON_LABELS = {
  0: 'NONE',
  1: 'ADS_INTEGRITY_POLICY',
  2: 'ADS_IP_REVIEW',
  3: 'RISK_PAYMENT',
  4: 'GRAY_ACCOUNT_SHUT_DOWN',
  5: 'ADS_AFC_REVIEW',
  6: 'BUSINESS_INTEGRITY_RAR',
  7: 'PERMANENT_CLOSE',
  8: 'UNUSED_RESELLER_ACCOUNT',
  9: 'UNUSED_ACCOUNT',
  10: 'UMBRELLA_AD_ACCOUNT',
  11: 'BUSINESS_MANAGER_INTEGRITY_POLICY',
  12: 'MISREPRESENTED_AD_ACCOUNT',
  13: 'AOAB_DESHARE_LEGAL_ENTITY',
  14: 'CTX_THREAD_REVIEW',
  15: 'COMPROMISED_AD_ACCOUNT',
}

const CAN_RUN = new Set([1, 9])

// The agency's Meta business portfolio. A public id, not a secret.
export const AGENCY_BUSINESS_ID = '1191797372977574'

function asNumber(value) {
  if (value === undefined || value === null || value === '') return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

function asText(value, n = 80) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, n)
  return text || null
}

/** Funding Meta already masked. Anything else on the object is dropped. */
export function fundingSummary(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const type = asNumber(raw.type)
  const display = asText(raw.display_string, 120)
  if (type == null && !display) return null
  return {
    type,
    display_string: display,
  }
}

/**
 * One account read, shaped for the Bot door.
 * raw is Meta's GET of the ad account. Missing fields stay null.
 */
export function shapeAccountStatus(raw) {
  const status = asNumber(raw?.account_status)
  const disable = asNumber(raw?.disable_reason)
  const statusLabel = status == null ? null : ACCOUNT_STATUS_LABELS[status] || `STATUS_${status}`
  const disableLabel = disable == null ? null : DISABLE_REASON_LABELS[disable] || `REASON_${disable}`
  const reasons = []
  if (status == null) reasons.push('Meta did not return an account status.')
  else if (!CAN_RUN.has(status)) reasons.push(`The ad account is ${statusLabel}.`)
  if (disable != null && disable !== 0) reasons.push(`Meta disabled the account: ${disableLabel}.`)
  return {
    account_status: status,
    account_status_label: statusLabel,
    disable_reason: disable,
    disable_reason_label: disableLabel,
    funding_source_details: fundingSummary(raw?.funding_source_details),
    amount_spent: asText(raw?.amount_spent, 40),
    spend_cap: asText(raw?.spend_cap, 40),
    balance: asText(raw?.balance, 40),
    currency: asText(raw?.currency, 8),
    can_run: reasons.length === 0,
    cannot_run_reasons: reasons,
  }
}

/**
 * The business portfolio that owns the ad account, plus Meta's owner id.
 * owned_by_agency is true only when that business id is the agency portfolio.
 * Missing fields stay null. A successful read with no business is false.
 */
export function shapeAccountBusiness(raw) {
  const src = raw?.business
  let business = null
  if (src && typeof src === 'object' && !Array.isArray(src)) {
    const id = asText(src.id, 40)
    const name = asText(src.name, 200)
    if (id) business = { id, name }
  }
  return {
    business,
    owner: asText(raw?.owner, 40),
    owned_by_agency: business ? business.id === AGENCY_BUSINESS_ID : false,
  }
}

/** Optional ownership fields when Meta would not say. */
export function unreadAccountBusiness(note) {
  return {
    business: null,
    owner: null,
    owned_by_agency: null,
    business_note: asText(note, 300) || 'Meta could not read which business owns this ad account.',
  }
}
