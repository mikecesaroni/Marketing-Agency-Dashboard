import { supabase } from './supabaseClient'
import { collapseTwins, unmatchedIds } from './unmatchedQueue.js'

export const SETUP_KEY = 'stripe_setup_link'
// The original monthly link — the $998/mo plan. Key kept as-is so existing
// Stripe payment link config in app_settings does not need to move.
export const MONTHLY_KEY = 'stripe_monthly_link'
// The newer, higher-tier plan. A separate Payment Link in Stripe (its own
// price), so it needs its own slot rather than overloading the first one.
export const MONTHLY_1500_KEY = 'stripe_monthly_1500_link'
// The Meta and Google plan. Without a slot there was no $2,500 subscription
// link to send, and Don Air Co's first month came in through a one-time link
// that Stripe made no subscription from.
export const MONTHLY_2500_KEY = 'stripe_monthly_2500_link'
// The $3,500 plan (Runs Without You), so the client's Billing tab has a
// subscription link to offer at that price too.
export const MONTHLY_3500_KEY = 'stripe_monthly_3500_link'
// What the setup link charges. The client's Billing tab offers the standard
// setup link only to a client who owes exactly this, so a client with
// another fee is never sent a wrong charge (they get a custom link instead).
export const SETUP_AMOUNT_KEY = 'stripe_setup_link_amount'

// A second setup fee link, for the deals that start at $500 ("make a new
// $500 setup fee link and have it be an option when adding a new client",
// 2026-12-02). What it charges is in its name, so it has no amount beside it.
export const SETUP_500_KEY = 'stripe_setup_500_link'
// And one that charges $1,500 (2026-12-04).
export const SETUP_1500_KEY = 'stripe_setup_1500_link'

export const EMPTY_LINKS = { setup: '', setupAmount: '', setup1500: '', setup500: '', monthly: '', monthly1500: '', monthly2500: '', monthly3500: '' }

export async function fetchStripeLinks() {
  const { data } = await supabase.from('app_settings').select('key, value')
  const map = Object.fromEntries((data || []).map((r) => [r.key, r.value || '']))
  return {
    setup: map[SETUP_KEY] || '',
    setupAmount: map[SETUP_AMOUNT_KEY] || '',
    setup1500: map[SETUP_1500_KEY] || '',
    setup500: map[SETUP_500_KEY] || '',
    monthly: map[MONTHLY_KEY] || '',
    monthly1500: map[MONTHLY_1500_KEY] || '',
    monthly2500: map[MONTHLY_2500_KEY] || '',
    monthly3500: map[MONTHLY_3500_KEY] || '',
  }
}

export async function saveStripeLinks({ setup, setupAmount, setup1500, setup500, monthly, monthly1500, monthly2500, monthly3500 }) {
  const stamp = new Date().toISOString()
  const rows = [
    { key: SETUP_KEY, value: setup || '', updated_at: stamp },
    { key: SETUP_AMOUNT_KEY, value: String(setupAmount || '').replace(/[^0-9.]/g, ''), updated_at: stamp },
    { key: SETUP_1500_KEY, value: setup1500 || '', updated_at: stamp },
    { key: SETUP_500_KEY, value: setup500 || '', updated_at: stamp },
    { key: MONTHLY_KEY, value: monthly || '', updated_at: stamp },
    { key: MONTHLY_1500_KEY, value: monthly1500 || '', updated_at: stamp },
    { key: MONTHLY_2500_KEY, value: monthly2500 || '', updated_at: stamp },
    { key: MONTHLY_3500_KEY, value: monthly3500 || '', updated_at: stamp },
  ]
  const { error } = await supabase.from('app_settings').upsert(rows, { onConflict: 'key' })
  if (error) throw error
}

/** The Stripe settings as the client's Billing tab reads them: app_settings key to value. */
export function linksAsSettings(links) {
  const l = links || {}
  return {
    [SETUP_KEY]: l.setup || '',
    [SETUP_AMOUNT_KEY]: l.setupAmount || '',
    [SETUP_1500_KEY]: l.setup1500 || '',
    [SETUP_500_KEY]: l.setup500 || '',
    [MONTHLY_KEY]: l.monthly || '',
    [MONTHLY_1500_KEY]: l.monthly1500 || '',
    [MONTHLY_2500_KEY]: l.monthly2500 || '',
    [MONTHLY_3500_KEY]: l.monthly3500 || '',
  }
}

/**
 * Stamps a payment link with the client it belongs to.
 *
 * This is the whole trick: Stripe has no idea who is paying, and
 * client_reference_id is the one field that survives from the link into the
 * webhook. Built with URL so a link that already carries query parameters
 * keeps them instead of being mangled.
 */
export function clientLink(base, clientId) {
  const raw = String(base || '').trim()
  if (!raw || !clientId) return ''
  try {
    const url = new URL(raw)
    url.searchParams.set('client_reference_id', clientId)
    return url.toString()
  } catch {
    return ''
  }
}

// The two kinds of money the CRM tracks. Anything unrecognised is treated as a
// monthly payment, which is what an unmatched row has always defaulted to.
const PAYMENT_TYPES = new Set(['setup', 'monthly'])

export async function fetchUnmatched() {
  const { data, error } = await supabase
    .from('stripe_unmatched')
    .select('*')
    .is('resolved_client_id', null)
    .order('created_at', { ascending: false })
  if (error) throw error
  // One payment, one row: a subscription's checkout and its first invoice
  // parked side by side fold into the invoice row (unmatchedQueue.js).
  return collapseTwins(data || [])
}

/**
 * Attaches a parked payment to a client by hand.
 *
 * Also relinks the client's Stripe customer, so this is a one-time correction
 * rather than something to repeat every month. `replaceCustomerId` is the
 * caller's decision about the awkward case: the client already points at a
 * DIFFERENT customer. Summit Water Pros is why that case matters -- their old
 * subscription was cancelled, a new one started under a new customer, and
 * because the old id was merely stale rather than missing the relink was
 * skipped and every future invoice would have arrived unmatched again.
 */
export async function assignUnmatched(row, clientId, { replaceCustomerId = false, bookAs = '' } = {}) {
  // What the row is booked as: the person's pick first (a one-time payment
  // can be a month's fee paid through a one-time link, and only a person
  // knows), else what Stripe's shape says.
  const type = PAYMENT_TYPES.has(bookAs) ? bookAs : PAYMENT_TYPES.has(row.payment_type) ? row.payment_type : 'monthly'

  const { data: due } = await supabase
    .from('payments')
    .select('id')
    .eq('client_id', clientId)
    .eq('payment_type', type)
    .in('status', ['pending', 'overdue'])
    .order('due_date', { ascending: true })
    .limit(1)

  // A parked DECLINE is not money. Assigning it says whose card bounced: the
  // decline lands on their oldest open month the way the webhook would have
  // put it (overdue, the failure columns filled, the invoice stamped so the
  // retry or the next decline finds that same row), nothing is marked paid,
  // and the Payments page shows it under failed payments until the money
  // arrives. It used to be booked as a payment: Classic Home Services'
  // October 2026 decline read as paid for ten days while Stripe was still
  // retrying, and the later declines landed on November.
  const write = row.failed
    ? {
        status: 'overdue',
        last_failed_at: row.paid_date ? `${row.paid_date}T12:00:00Z` : new Date().toISOString(),
        failure_count: Number(row.failure_count) || 1,
        next_attempt_at: row.next_attempt_at || null,
        stripe_event_id: row.stripe_event_id,
        stripe_invoice_id: row.stripe_invoice_id,
        stripe_customer_id: row.stripe_customer_id,
        stripe_hosted_invoice_url: row.hosted_invoice_url || null,
        amount: row.amount,
      }
    : {
        status: 'paid',
        paid_date: row.paid_date,
        payment_method: row.payment_method || 'card',
        stripe_event_id: row.stripe_event_id,
        stripe_invoice_id: row.stripe_invoice_id,
        stripe_customer_id: row.stripe_customer_id,
        // Who paid, so the row can say so on the Payments page.
        payer_email: row.customer_email ? String(row.customer_email).trim().toLowerCase() : null,
        // WHAT STRIPE TOOK, not what the schedule guessed. Settling a scheduled
        // row without this records the CRM's own figure as though it were
        // collected: Summit Water Pros moved from $998 to $1,500 and the ledger
        // went on saying $998, so $502 of real money was missing from the books
        // and from the profit split, and the reconcile panel could not see it
        // because both sides of its comparison were the same wrong number.
        amount: row.amount,
      }

  if (due?.[0]) {
    const { error } = await supabase.from('payments').update(write).eq('id', due[0].id)
    if (error) throw error
  } else {
    const { error } = await supabase.from('payments').insert({
      client_id: clientId,
      payment_type: type,
      amount: row.amount,
      due_date: row.paid_date,
      notes: row.failed ? 'Assigned from an unmatched Stripe decline' : 'Assigned from an unmatched Stripe payment',
      ...write,
    })
    if (error) throw error
  }

  // The part that stops this recurring: future invoices match on the customer.
  let relinked = 'none'
  if (row.stripe_customer_id) {
    const { data: client } = await supabase
      .from('clients')
      .select('stripe_customer_id')
      .eq('id', clientId)
      .maybeSingle()
    const current = client?.stripe_customer_id || ''
    const wanted = row.stripe_customer_id

    if (client && current !== wanted && (!current || replaceCustomerId)) {
      await supabase.from('clients').update({ stripe_customer_id: wanted }).eq('id', clientId)
      relinked = current ? 'replaced' : 'set'
    }
  }

  // The row and any twin folded into it: one payment resolved once.
  const { error } = await supabase
    .from('stripe_unmatched')
    .update({ resolved_client_id: clientId, resolved_at: new Date().toISOString() })
    .in('id', unmatchedIds(row))
  if (error) throw error

  return { relinked }
}

/**
 * Dismisses ONE parked payment. Nothing is remembered.
 *
 * This used to also add the customer and email to stripe_ignored_customers,
 * and the webhook checked that list before parking anything, so a recurring
 * subscription that wasn't ours only had to be dismissed once.
 *
 * That shortcut cost a real payment. Pillar HVAC's $998 invoice arrived on
 * 2026-08-31 from mlopez@lopezprojectgroup.com -- an email dismissed the day
 * before over a different, unrelated $165 charge -- and the webhook dropped
 * it silently. A judgement call about one payment had quietly become a
 * standing rule about a person, and the only trace left was a line in the
 * event log.
 *
 * So a dismissal now applies to the payment in front of you and nothing else.
 * The same customer paying again next month shows up again, and dismissing it
 * costs one click. That is the trade the owner asked for, in their words:
 * every payment shows up, and they match it to a client or dismiss it.
 */
export async function dismissUnmatched(row) {
  const { error } = await supabase.from('stripe_unmatched').delete().in('id', unmatchedIds(row))
  if (error) throw error
}
