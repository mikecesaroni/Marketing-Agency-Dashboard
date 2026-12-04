import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabaseClient'
import { copyText } from '../lib/intakeSummary'
import { money } from '../lib/queries'
import StripeImportPanel from './StripeImportPanel'
import {
  EMPTY_LINKS,
  assignUnmatched,
  clientLink,
  dismissUnmatched,
  fetchStripeLinks,
  fetchUnmatched,
  saveStripeLinks,
} from '../lib/stripeLinks'
import { bookAs as bookAsOf, unmatchedKind, unmatchedNote } from '../lib/unmatchedQueue'

// Stripe setup and the money that could not be matched to anyone. Both live on
// the Payments page because that is where you go when the books look wrong.
export default function StripePanel() {
  const [links, setLinks] = useState(EMPTY_LINKS)
  const [draft, setDraft] = useState(EMPTY_LINKS)
  const [unmatched, setUnmatched] = useState([])
  const [clients, setClients] = useState([])
  const [open, setOpen] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(null)
  // What each parked row gets booked as when assigned (setup fee or monthly),
  // keyed by row id; blank means "as Stripe sent it".
  const [bookAs, setBookAs] = useState({})

  const load = async () => {
    try {
      const [l, u, c] = await Promise.all([
        fetchStripeLinks(),
        fetchUnmatched(),
        // Archived clients are included on purpose. Both of the things this
        // panel does are historical — importing an old export, and assigning a
        // payment that arrived unmatched — and a churned client is exactly who
        // an unallocated payment tends to belong to. Sorted so the active ones
        // stay at the top of the list.
        supabase
          .from('clients')
          .select('id, name, archived, stripe_customer_id')
          .order('archived')
          .order('name'),
      ])
      setLinks(l)
      setDraft(l)
      setUnmatched(u)
      setClients(c.data || [])
    } catch (err) {
      // A project without the migration applied should not take the page down.
      setError(err.message)
    }
  }

  useEffect(() => {
    load()
  }, [])

  const save = async () => {
    setError('')
    try {
      await saveStripeLinks(draft)
      setLinks(draft)
      setSaved(true)
      setTimeout(() => setSaved(false), 2000)
    } catch (err) {
      setError(err.message)
    }
  }

  const assign = async (row, clientId) => {
    if (!clientId) return

    // Moving a client onto a different Stripe customer is how their billing
    // identity changes, so it is asked rather than done quietly. The usual
    // reason is the honest one -- they cancelled and resubscribed, which is
    // what happened to Summit Water Pros -- but doing it to the wrong client
    // would silently redirect somebody's invoices.
    const client = clients.find((c) => c.id === clientId)
    const replacing =
      row.stripe_customer_id &&
      client?.stripe_customer_id &&
      client.stripe_customer_id !== row.stripe_customer_id

    if (
      replacing &&
      !confirm(
        `${client.name} is currently linked to Stripe customer ${client.stripe_customer_id}, ` +
          `and this payment came from ${row.stripe_customer_id}.\n\n` +
          `Point them at the new customer? Do this if they cancelled and resubscribed — ` +
          `otherwise their future invoices will keep arriving unmatched.`
      )
    ) {
      return
    }

    setBusy(row.id)
    setError('')
    try {
      await assignUnmatched(row, clientId, { replaceCustomerId: Boolean(replacing), bookAs: bookAsOf(row, bookAs[row.id]) })
      await load()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(null)
    }
  }

  const dismiss = async (row) => {
    // Says exactly what it does. The old wording promised that future payments
    // from them would stop appearing -- which was true, and was the bug: it hid
    // a real $998 client invoice. One payment, one dismissal, no memory.
    if (!confirm(`Dismiss this ${money(row.amount)} ${row.failed ? 'decline' : 'payment'}? If they ${row.failed ? 'are charged' : 'pay'} again it shows up again.`)) return
    setBusy(row.id)
    setError('')
    try {
      await dismissUnmatched(row)
      await load()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(null)
    }
  }

  const configured = links.setup || links.monthly || links.monthly1500 || links.monthly2500 || links.monthly3500

  return (
    <div className="bg-white border border-slate-200 rounded-xl mb-4 overflow-hidden">
      <button
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center justify-between gap-3 p-4 text-left"
      >
        <span className="font-semibold text-slate-900">
          💳 Stripe
          <span className="ml-1.5 text-sm font-normal text-slate-500">
            {configured ? 'payment links set' : 'not set up yet'}
          </span>
          {unmatched.length > 0 && (
            <span className="ml-2 px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-xs font-semibold">
              {unmatched.length} unmatched
            </span>
          )}
        </span>
        <span className="text-slate-400 text-sm">{open ? 'Hide' : 'Show'}</span>
      </button>

      {open && (
        <div className="border-t border-slate-200 p-4 space-y-4">
          {error && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">
              {error}
            </div>
          )}

          <div className="space-y-2">
            <p className="text-xs text-slate-500">
              Paste the Payment Link URLs from Stripe. The CRM stamps each client&rsquo;s ID onto
              them, which is how a payment finds its way back to the right client. Whichever
              package a client is on, the link is just their monthly total.
            </p>
            {[
              ['Setup fee link', 'setup', 'https://buy.stripe.com/...'],
              ['What the setup fee link charges, in dollars (the client’s Billing tab offers it only to a client who owes exactly this)', 'setupAmount', '2500'],
              ['Setup fee link ($1,500)', 'setup1500', 'https://buy.stripe.com/...'],
              ['Setup fee link ($500)', 'setup500', 'https://buy.stripe.com/...'],
              ['Monthly subscription link ($998)', 'monthly', 'https://buy.stripe.com/...'],
              ['Monthly subscription link ($1,500)', 'monthly1500', 'https://buy.stripe.com/...'],
              ['Monthly subscription link ($2,500, Meta and Google)', 'monthly2500', 'https://buy.stripe.com/...'],
              ['Monthly subscription link ($3,500, Runs Without You)', 'monthly3500', 'https://buy.stripe.com/...'],
            ].map(([label, key, placeholder]) => (
              <div key={key}>
                <label className="block text-xs font-medium text-slate-600 mb-1">{label}</label>
                <input
                  value={draft[key]}
                  onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
                  placeholder={placeholder}
                  className="w-full px-3 py-2 border border-slate-300 rounded text-sm font-mono"
                />
              </div>
            ))}
            <button
              onClick={save}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition ${
                saved ? 'bg-green-600 text-white' : 'bg-slate-900 text-white hover:bg-slate-800'
              }`}
            >
              {saved ? '✓ Saved' : 'Save links'}
            </button>
          </div>

          <StripeImportPanel clients={clients} onDone={load} />

          <div className="pt-3 border-t border-slate-200">
            <h3 className="text-sm font-semibold text-slate-900 mb-1">Unmatched payments</h3>
            {unmatched.length === 0 ? (
              <p className="text-xs text-slate-500">
                Nothing waiting. Money that arrives without a client ID lands here instead of being
                lost.
              </p>
            ) : (
              <div className="space-y-2 mt-2">
                {unmatched.map((row) => (
                  <div
                    key={row.id}
                    data-unmatched={row.failed ? 'decline' : 'payment'}
                    className={`flex flex-col sm:flex-row sm:items-center gap-2 p-2.5 rounded-lg border ${row.failed ? 'bg-red-50 border-red-200' : 'bg-amber-50 border-amber-200'}`}
                  >
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-semibold text-slate-900">
                        {/* How Stripe sent it, in words: a one-time payment, a
                            subscription, its invoice, or a decline. "Setup" was
                            the CRM's booking type showing through, and a first
                            month paid through a one-time link read as a setup
                            fee. A decline is shown as one: assigning it records
                            the decline on the client's schedule, never a payment. */}
                        {row.failed && <span className="text-red-700">Card declined · </span>}
                        {money(row.amount)}{' '}
                        <span className="font-normal text-slate-500" data-unmatched-kind={unmatchedKind(row)}>
                          {unmatchedKind(row)}
                        </span>
                      </p>
                      <p className="text-[11px] text-slate-600 truncate">
                        {row.customer_email || row.stripe_customer_id || 'no email on the payment'}
                        {row.paid_date && ` · ${row.paid_date}`}
                        {row.failed &&
                          (row.next_attempt_at
                            ? ` · Stripe retries ${String(row.next_attempt_at).slice(0, 10)}`
                            : ' · Stripe has stopped retrying')}
                      </p>
                      {unmatchedNote(row) && <p className="text-[11px] text-amber-800">{unmatchedNote(row)}</p>}
                    </div>
                    <div className="flex gap-1.5 flex-shrink-0">
                      {!row.failed && (
                        <select
                          value={bookAsOf(row, bookAs[row.id])}
                          disabled={busy === row.id}
                          onChange={(e) => setBookAs((m) => ({ ...m, [row.id]: e.target.value }))}
                          title="What this is booked as on the client's schedule. A one-time payment can be a month's fee paid through a one-time link."
                          className="px-2 py-1.5 border border-slate-300 rounded text-xs bg-white"
                          data-book-as
                        >
                          <option value="monthly">Book as monthly</option>
                          <option value="setup">Book as setup fee</option>
                        </select>
                      )}
                      <select
                        defaultValue=""
                        disabled={busy === row.id}
                        onChange={(e) => assign(row, e.target.value)}
                        className="px-2 py-1.5 border border-slate-300 rounded text-xs bg-white"
                      >
                        <option value="">Assign to client...</option>
                        {clients.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                            {c.archived ? ' (archived)' : ''}
                          </option>
                        ))}
                      </select>
                      <button
                        onClick={() => dismiss(row)}
                        disabled={busy === row.id}
                        title="Not ours — dismisses this one payment. Nothing is remembered, so a new payment from them shows up again."
                        className="px-2 py-1.5 border border-slate-300 rounded text-xs bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-50 transition whitespace-nowrap"
                      >
                        Not this business
                      </button>
                    </div>
                  </div>
                ))}
                {unmatched.some((row) => row.failed) && (
                  <p className="text-[11px] text-slate-500">
                    A declined card lands here too when nobody is linked to the customer. Assigning
                    it records the decline on that client&rsquo;s schedule, not a payment; it clears
                    on its own when the money arrives.
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

// The monthly Payment Links and what each one actually charges. Pairing the
// two is what lets a client be offered the link that matches their fee rather
// than every link that happens to be configured.
const MONTHLY_TIERS = [
  { key: 'monthly', amount: 998, label: '$998/mo link' },
  { key: 'monthly1500', amount: 1500, label: '$1,500/mo link' },
  { key: 'monthly2500', amount: 2500, label: '$2,500/mo link' },
  { key: 'monthly3500', amount: 3500, label: '$3,500/mo link' },
]

// The per-client copy buttons, used on the client's own Payments card.
export function StripeLinkButtons({ clientId, stripeCustomerId, monthlyFee }) {
  const [links, setLinks] = useState(EMPTY_LINKS)
  const [copied, setCopied] = useState('')

  useEffect(() => {
    fetchStripeLinks().then(setLinks).catch(() => {})
  }, [])

  const copy = async (which, url) => {
    const ok = await copyText(url)
    setCopied(ok ? which : 'fail')
    setTimeout(() => setCopied(''), 2000)
  }

  // Offering a $1,500 client the $998 link is a wrong charge waiting to
  // happen, so when the fee matches a tier only that tier is shown. An amount
  // matching neither is left alone: a custom fee is a reason to show the
  // options, not to guess between them.
  const matching = MONTHLY_TIERS.filter((t) => t.amount === Number(monthlyFee))
  const tiers = matching.length > 0 ? matching : MONTHLY_TIERS

  const buttons = [
    ['setup', 'Setup fee link', links.setup],
    ...tiers.map((t) => [t.key, t.label, links[t.key]]),
  ].filter(([, , base]) => base)

  if (buttons.length === 0) return null

  return (
    <div className="flex flex-wrap items-center gap-2">
      {buttons.map(([key, label, base]) => {
        const url = clientLink(base, clientId)
        return (
          <button
            key={key}
            onClick={() => copy(key, url)}
            className={`px-2.5 py-1 rounded-lg text-xs font-medium transition ${
              copied === key
                ? 'bg-green-600 text-white'
                : 'bg-slate-100 text-slate-700 border border-slate-300 hover:bg-slate-200'
            }`}
          >
            {copied === key ? '✓ Copied' : `Copy ${label}`}
          </button>
        )
      })}
      {stripeCustomerId && (
        <span
          title={stripeCustomerId}
          className="text-[11px] text-green-700 bg-green-50 border border-green-200 rounded px-2 py-0.5"
        >
          ✓ Stripe connected
        </span>
      )}
    </div>
  )
}
