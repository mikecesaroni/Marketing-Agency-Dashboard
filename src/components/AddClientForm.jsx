import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabaseClient'
import { FOUNDATION, TIERS, TIER_BY_NUMBER } from '../lib/clientTiers'
import { announceClient } from '../lib/teamBriefClient'
import { createOnboardingTasks, readMe } from '../lib/tasksData'
import { ONBOARDING_OWNER } from '../lib/onboardingTasks'
import { setupChoices } from '../lib/clientSignup'
import { signupLinks } from '../lib/clientSignupStore'

/**
 * A new client: the name, the package they signed for, and their Meta ad
 * account if it is already known. The package is picked here rather than
 * guessed later from the fee ("when we add a new client we pick which tier
 * they are on"), it sets the monthly and setup fees, and the moment the
 * client lands the Slack channel hears "new client added to the agency",
 * with the tier and the dollars. Ken's onboarding tasks (landing page with
 * the tracking the package calls for, GHL account and user, A2P, letting
 * them know how to access their account) are made at the same time and the
 * channel hears those too, in one post.
 */
export default function AddClientForm({ onSuccess, onClose }) {
  const [name, setName] = useState('')
  const [tier, setTier] = useState('')
  const [adAccountId, setAdAccountId] = useState('')
  // The setup fee: '' is the plan's own; else 'standard', '1500', '500' or 'none'
  // ("have it be an option when adding a new client", 2026-12-02).
  const [setup, setSetup] = useState('')
  const [links, setLinks] = useState({})
  const [accounts, setAccounts] = useState([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  // Set once the client exists but something after it went wrong (the
  // channel, Ken's tasks): the form stays open to say so, with a Close
  // button, instead of closing over a notice nobody could read.
  const [madeWithNotice, setMadeWithNotice] = useState(false)

  // Offered here so a client can be pointed at their ad account during
  // onboarding rather than having to come back for it later.
  useEffect(() => {
    Promise.all([
      supabase.from('meta_ad_accounts').select('ad_account_id, name, business_name').order('name'),
      supabase.from('clients').select('name, meta_ad_account_id').not('meta_ad_account_id', 'is', null),
    ]).then(([accountsRes, clientsRes]) => {
      const takenBy = {}
      for (const c of clientsRes.data || []) takenBy[c.meta_ad_account_id] = c.name
      setAccounts((accountsRes.data || []).map((a) => ({ ...a, takenBy: takenBy[a.ad_account_id] })))
    })
    // What the saved setup fee links charge, for the choices under the plan.
    signupLinks()
      .then(setLinks)
      .catch(() => {})
  }, [])

  // The setup fees on offer: the saved standard one (when there is one), $500 and none.
  const fees = setupChoices(links).filter((c) => c.key !== 'standard' || c.ready)
  const planSetup = tier === FOUNDATION.key ? FOUNDATION.setup : TIER_BY_NUMBER[Number(tier)]?.setup || 0
  // What is lit: the one picked, else the plan's own fee.
  const setupOn = setup || (fees.find((c) => c.key !== 'none' && c.amount === planSetup)?.key ?? 'none')

  const handleSubmit = async (e) => {
    e.preventDefault()
    setError('')
    setLoading(true)

    // The Foundation is the plan with no ads: no tier number, its own column.
    const foundation = tier === FOUNDATION.key
    const picked = foundation ? FOUNDATION : TIER_BY_NUMBER[Number(tier)]
    if (!picked) {
      setError('Pick the package they signed for.')
      setLoading(false)
      return
    }

    try {
      const { data: row, error: err } = await supabase
        .from('clients')
        .insert({
          name: name.trim(),
          tier: foundation ? null : picked.tier,
          ...(foundation ? { foundation: true } : {}),
          // The package IS the price. Changeable on their page if the deal
          // differs; the pipeline and the brief read the tier, not the fee.
          monthly_fee: picked.price,
          setup_fee: setup ? fees.find((c) => c.key === setup)?.amount || 0 : picked.setup,
          meta_budget_per_day: 0,
          lsa_budget_per_day: 0,
          meta_ad_account_id: adAccountId || null,
        })
        .select('id')
        .single()

      if (err) throw err

      const notices = []
      // The channel hears it now. Best effort: the client exists either way,
      // and a channel that is not connected is not a reason to block the form.
      try {
        const out = await announceClient(row.id)
        if (out?.posted === false && out?.error) notices.push(`Slack did not take the post: ${out.error}`)
      } catch (postErr) {
        notices.push(`The channel was not told: ${postErr.message}`)
      }

      // Ken's onboarding tasks, by the package ("when we add a new client,
      // automatically add tasks for Ken"). Best effort too: a client without
      // them is a client whose tasks get made by hand (the button on their
      // page under Tasks), not a failed add.
      // Those tasks are the ad setup (landing page, pixel), so a client with
      // no ads gets none of them made for it.
      if (foundation) {
        notices.push(`They are on ${FOUNDATION.name}, so no ad setup tasks were made. Add their tasks from their page, under Tasks, and log their scorecard there each month.`)
      } else {
        try {
          await createOnboardingTasks({ id: row.id, name: name.trim(), tier: picked.tier }, readMe())
        } catch (taskErr) {
          notices.push(`${ONBOARDING_OWNER}'s onboarding tasks were not made (${taskErr.message}). Add them from their page, under Tasks.`)
        }
      }

      setName('')
      setTier('')
      setSetup('')
      setAdAccountId('')
      onSuccess()
      if (notices.length) {
        setNotice(`${name.trim()} was added. ${notices.join(' ')}`)
        setMadeWithNotice(true)
        return
      }
      onClose()
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  if (madeWithNotice) {
    return (
      <div className="space-y-4" data-added-with-notice>
        <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-amber-800 text-sm">{notice}</div>
        <button type="button" onClick={onClose} className="w-full bg-slate-200 text-slate-900 py-2.5 rounded-lg font-medium hover:bg-slate-300 transition">
          Close
        </button>
      </div>
    )
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div>
        <label className="block text-sm font-medium text-slate-700 mb-2">Business Name *</label>
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="w-full px-4 py-3 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-400"
          placeholder="e.g. John's Plumbing"
          autoFocus
          required
        />
      </div>

      <div>
        <label className="block text-sm font-medium text-slate-700 mb-2">Package *</label>
        <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Package">
          {TIERS.map((t) => {
            const on = Number(tier) === t.tier
            return (
              <label
                key={t.tier}
                className={`cursor-pointer rounded-lg border px-3 py-2.5 text-sm transition ${on ? 'border-blue-500 bg-blue-50 ring-2 ring-blue-200' : 'border-slate-300 hover:border-slate-400'}`}
                title={t.includes.join(' · ')}
                data-tier-option={t.tier}
              >
                <input type="radio" name="tier" value={t.tier} checked={on} onChange={() => setTier(String(t.tier))} className="sr-only" required />
                <span className="block font-semibold text-slate-900">{t.short}</span>
                <span className="block text-xs text-slate-600">
                  ${t.price.toLocaleString()}/mo{t.setup ? ` + $${t.setup.toLocaleString()} setup` : ''}
                </span>
              </label>
            )
          })}
          {/* The plan with no ads, on a line of its own under the three ad packages. */}
          <label
            className={`cursor-pointer rounded-lg border px-3 py-2.5 text-sm transition sm:col-span-3 ${tier === FOUNDATION.key ? 'border-blue-500 bg-blue-50 ring-2 ring-blue-200' : 'border-slate-300 hover:border-slate-400'}`}
            title={FOUNDATION.includes.join(' · ')}
            data-tier-option={FOUNDATION.key}
          >
            <input type="radio" name="tier" value={FOUNDATION.key} checked={tier === FOUNDATION.key} onChange={() => setTier(FOUNDATION.key)} className="sr-only" required />
            <span className="font-semibold text-slate-900">{FOUNDATION.short}</span>
            <span className="ml-2 text-xs text-slate-600">
              ${FOUNDATION.price}/mo · no ads: website, SEO, Google profile, reviews, customer list
            </span>
          </label>
        </div>
        <p className="text-xs text-slate-500 mt-1">
          Sets their monthly fee and the steps on their plan. The channel is told the moment they are added, and {ONBOARDING_OWNER}'s onboarding tasks are made for them: landing page with the Meta pixel (Google Ads tracking too from $2,500), GHL account and user, A2P, letting them know how to access their account.
        </p>
      </div>

      <div>
        <label className="block text-sm font-medium text-slate-700 mb-2">Setup fee</label>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Setup fee">
          {fees.map((c) => {
            const on = setupOn === c.key
            return (
              <label
                key={c.key}
                className={`cursor-pointer rounded-lg border px-3 py-2 text-sm transition ${on ? 'border-blue-500 bg-blue-50 ring-2 ring-blue-200' : 'border-slate-300 hover:border-slate-400'}`}
                data-setup-option={c.key}
              >
                <input type="radio" name="setup-fee" checked={on} onChange={() => setSetup(c.key)} className="sr-only" />
                <span className="font-semibold text-slate-900">{c.key === 'none' ? 'No setup fee' : `$${c.amount.toLocaleString()}`}</span>
              </label>
            )
          })}
        </div>
        <p className="text-xs text-slate-500 mt-1">One time. Their Billing tab offers the Stripe link that charges it.</p>
      </div>

      {accounts.length > 0 && (
        <div>
          <label className="block text-sm font-medium text-slate-700 mb-2">
            Meta ad account <span className="font-normal text-slate-500">(optional)</span>
          </label>
          <select
            value={adAccountId}
            onChange={(e) => setAdAccountId(e.target.value)}
            className="w-full px-4 py-3 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-400"
          >
            <option value="">Connect later</option>
            {accounts.map((a) => (
              <option key={a.ad_account_id} value={a.ad_account_id}>
                {a.name || a.business_name || a.ad_account_id}
                {a.takenBy ? ` — already on ${a.takenBy}` : ''}
              </option>
            ))}
          </select>
          <p className="text-xs text-slate-500 mt-1">
            Connects their Meta spend and leads. Changeable any time on their page.
          </p>
        </div>
      )}

      <p className="text-sm text-slate-500">
        You'll fill in the rest (industry, market, budgets) in the intake form after creating the
        client.
      </p>

      {error && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-red-700 text-sm">
          {error}
        </div>
      )}
      {notice && <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-amber-800 text-sm">{notice}</div>}

      <div className="flex gap-2 pt-4">
        <button
          type="submit"
          disabled={loading}
          className="flex-1 bg-blue-600 text-white py-2.5 rounded-lg font-medium hover:bg-blue-700 disabled:opacity-50 transition"
        >
          {loading ? 'Creating...' : 'Create Client'}
        </button>
        <button
          type="button"
          onClick={onClose}
          className="flex-1 bg-slate-200 text-slate-900 py-2.5 rounded-lg font-medium hover:bg-slate-300 transition"
        >
          Cancel
        </button>
      </div>
    </form>
  )
}
