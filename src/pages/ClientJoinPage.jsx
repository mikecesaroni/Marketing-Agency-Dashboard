import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useParams } from 'react-router-dom'
import { Panel } from '../components/reports/kit'
import { signupPlan } from '../lib/clientSignup'
import { loadSignup } from '../lib/clientSignupStore'
import { SLACK_WHY } from '../lib/slackInvite'

/**
 * A new client's signup, from the private token in the link the agency sent
 * them (/join/<token>): the plan they are starting, the payments to make
 * (the setup fee when there is one, and the monthly plan), and then their
 * onboarding form, which opens once any payment is in (both, before
 * 2026-12-15).
 *
 * Nothing here charges anyone. The buttons open Stripe's own checkout,
 * stamped with this signup's id; the webhook books the payment and makes
 * the client, and this page finds out by asking again every few seconds
 * while it is open. It reads through client_signup_load and can change
 * nothing in the CRM. docs/client-signup.md.
 *
 * THEY STAY ON THIS PAGE ("can we make it so they stay on same page when
 * they pay the fees and it does not open a new window to pay each fee then
 * they have to come back to fill out the form", 2026-12-02). Stripe's
 * checkout cannot be drawn inside another page, so it opens in a small
 * window over this one. This page watches for the payment and runs that
 * window: when the setup fee lands it sends the same window on to the
 * monthly plan, when nothing is left to pay it closes it, and then it
 * opens the onboarding form here by itself. Nobody has to find their way
 * back. Where a browser will not open the small window (most phones), the
 * button is the plain link it always was and opens a tab.
 */

const AGENCY = 'The Working Class Marketing'
const CHECK_EVERY_MS = 5000
// While a checkout window is open the page asks more often, so the window
// moves on within a breath of the payment landing.
const CHECK_WHILE_PAYING_MS = 2000
// How long "your payment is in" stays up before the form opens.
const FORM_OPENS_AFTER_MS = 1600
// Stripe can send people back to /join/back when a payment is done (each
// Payment Link's "After payment" setting). That address closes the checkout
// window, or on a phone goes back to the signup this browser had open,
// which is remembered under this key.
const RETURN_TOKEN = 'back'
const REMEMBER_KEY = 'wc-join'

/** The checkout, in a small window in the middle of this one. null when the browser refuses. */
function openCheckout(href) {
  try {
    const w = 520
    const h = 760
    const left = Math.max(0, Math.round((window.screenX || 0) + ((window.outerWidth || w) - w) / 2))
    const top = Math.max(0, Math.round((window.screenY || 0) + ((window.outerHeight || h) - h) / 2))
    return window.open(href, 'wc-checkout', `popup=yes,width=${w},height=${h},left=${left},top=${top}`) || null
  } catch {
    return null
  }
}

const money = (n) => `$${(Number(n) || 0).toLocaleString('en-US')}`

function Tick({ className = 'h-4 w-4' }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </svg>
  )
}

/** The button that goes to Stripe (its own small window; a new tab where that is refused) or to the form (this tab). */
function GoButton({ href, children, newTab = false, ...rest }) {
  return (
    <a
      href={href}
      {...(newTab ? { target: '_blank', rel: 'noreferrer' } : {})}
      className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-orange-500 px-5 text-[15px] font-bold text-white shadow-lg shadow-orange-900/30 transition hover:bg-orange-400 sm:w-auto"
      {...rest}
    >
      {children}
      <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d={newTab ? 'M7 17L17 7M9 7h8v8' : 'M5 12h14M13 6l6 6-6 6'} />
      </svg>
    </a>
  )
}

/**
 * One numbered step. state: done | now | later. A done step folds to its
 * title and a tick; the one to do now is lit; a later one is dimmed.
 */
function Step({ number, state, title, amount, children, ...rest }) {
  const done = state === 'done'
  const later = state === 'later'
  return (
    <Panel as="section" className={`p-5 sm:p-6 ${later ? 'opacity-60' : ''} ${state === 'now' ? 'ring-1 ring-orange-400/40' : ''}`} data-step-state={state} {...rest}>
      <div className="flex items-start gap-4">
        <span
          className={`flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full text-sm font-bold ${
            done ? 'bg-emerald-400/15 text-emerald-300 ring-1 ring-inset ring-emerald-400/30' : state === 'now' ? 'bg-orange-500 text-white' : 'bg-white/5 text-slate-400 ring-1 ring-inset ring-white/15'
          }`}
        >
          {done ? <Tick /> : number}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <h2 className="text-lg font-semibold tracking-tight text-white">{title}</h2>
            {amount && <p className="text-lg font-semibold tabular-nums text-white">{amount}</p>}
          </div>
          <div className="mt-2 space-y-4 text-sm leading-relaxed text-slate-300">{children}</div>
        </div>
      </div>
    </Panel>
  )
}

/** Shown in place of a pay button while its checkout window is open. */
function Waiting({ children, onStop }) {
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-white/10 bg-white/[0.04] p-4 sm:flex-row sm:items-center sm:justify-between" data-pay-waiting>
      <p className="flex items-start gap-2.5 text-slate-200">
        <span className="relative mt-1.5 flex h-2 w-2 flex-shrink-0" aria-hidden="true">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-orange-400 opacity-70" />
          <span className="relative inline-flex h-2 w-2 rounded-full bg-orange-400" />
        </span>
        <span>{children}</span>
      </p>
      <button type="button" onClick={onStop} className="min-h-[40px] flex-shrink-0 rounded-lg border border-white/15 px-3 text-sm font-semibold text-slate-200 hover:bg-white/10">
        Close the window
      </button>
    </div>
  )
}

function LinkComing() {
  return (
    <p className="text-slate-400" data-join-nolink>
      Your payment link is on its way. Reply to whoever sent you this page and we will get it to you today.
    </p>
  )
}

/**
 * Where Stripe sends people when a payment is done, if its links are set to
 * (/join/back). In the checkout window it closes the window; the signup
 * page behind it is already watching. Anywhere else it goes back to the
 * signup this browser had open.
 */
function BackFromStripe() {
  // In the checkout window, or a page of its own (a phone, where the checkout is a tab).
  const [viaWindow] = useState(() => {
    try {
      return Boolean(window.opener && !window.opener.closed)
    } catch {
      return false
    }
  })
  const [lost, setLost] = useState(false)
  useEffect(() => {
    let token = ''
    try {
      token = localStorage.getItem(REMEMBER_KEY) || ''
    } catch {
      token = ''
    }
    // In the checkout window the signup page behind it is in charge: it
    // sends this window on to the next payment, or shuts it. It is given a
    // few seconds to, then the window closes itself.
    const id = setTimeout(
      () => {
        if (viaWindow) window.close()
        if (/^[A-Za-z0-9_-]{20,}$/.test(token)) window.location.replace(`/join/${token}`)
        else setLost(true)
      },
      viaWindow ? 8000 : 400
    )
    return () => clearTimeout(id)
  }, [viaWindow])
  return (
    <div className="min-h-screen bg-[#070b14] p-6" data-join-back>
      <div className="mx-auto max-w-md rounded-2xl border border-white/10 bg-[#0f1626] p-6 text-sm leading-relaxed text-slate-300">
        <p className="text-base font-semibold text-white">Payment received. Thank you.</p>
        <p className="mt-1">{lost ? 'Open the link we sent you to finish signing up. You can close this page.' : viaWindow ? 'One moment…' : 'Taking you back to your signup…'}</p>
      </div>
    </div>
  )
}

export default function ClientJoinPage() {
  const { token } = useParams()
  return token === RETURN_TOKEN ? <BackFromStripe /> : <Signup token={token} />
}

function Signup({ token }) {
  const [data, setData] = useState(undefined)
  const [error, setError] = useState('')
  const [checking, setChecking] = useState(false)
  // The checkout window this page opened, and which payment it is on
  // ('setup' or 'monthly'); '' when none is open.
  const payWindow = useRef(null)
  const [paying, setPaying] = useState('')
  // Whether this visit saw the signup unpaid: only then does the form open
  // by itself when the money lands.
  const sawUnpaid = useRef(false)
  const [formOpening, setFormOpening] = useState(false)

  const load = useCallback(async () => {
    try {
      const row = await loadSignup(token)
      setData(row || null)
      setError('')
    } catch (err) {
      setError(err.message)
      // A failed re-check keeps what is on screen; only a first load with
      // nothing to show becomes the "not valid" card.
      setData((had) => (had === undefined ? null : had))
    }
  }, [token])

  useEffect(() => {
    load()
  }, [load])

  const plan = useMemo(() => (data ? signupPlan(data) : null), [data])
  const stage = plan?.stage || ''

  // So /join/back can find its way here on a phone, where the checkout is a tab.
  useEffect(() => {
    try {
      if (data) localStorage.setItem(REMEMBER_KEY, token)
    } catch {
      /* no storage: the return page says to open the link again */
    }
  }, [data, token])

  const closePay = useCallback(() => {
    try {
      payWindow.current?.close()
    } catch {
      /* already gone */
    }
    payWindow.current = null
    setPaying('')
  }, [])

  // A pay button: the checkout in a small window over this page. When the
  // browser refuses the window the click is left alone, and the link opens
  // a tab the way it always did.
  const payHere = (kind, href) => (e) => {
    const w = openCheckout(href)
    if (!w) return
    e.preventDefault()
    payWindow.current = w
    setPaying(kind)
  }

  // This page keeps asking until the payment shows: every few seconds while
  // it is in front, at once when they come back to it, and faster while a
  // checkout window is open. It stops when there is nothing left to wait for.
  useEffect(() => {
    if (!stage || stage === 'done') return undefined
    const tick = () => {
      // They shut the checkout window themselves: back to the buttons.
      if (paying && payWindow.current?.closed) {
        payWindow.current = null
        setPaying('')
      }
      if (paying || document.visibilityState === 'visible') load()
    }
    const timer = setInterval(tick, paying ? CHECK_WHILE_PAYING_MS : CHECK_EVERY_MS)
    document.addEventListener('visibilitychange', tick)
    window.addEventListener('focus', tick)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', tick)
      window.removeEventListener('focus', tick)
    }
  }, [stage, load, paying])

  // The payment the open window was on has landed: send the same window on
  // to the monthly plan when that is still owed, else close it.
  const setupOwed = plan?.setup.status === 'due'
  const monthlyOn = plan?.monthly.status === 'active'
  const nextLink = plan?.monthly.link || ''
  useEffect(() => {
    if (!paying) return
    if (paying === 'setup' && !setupOwed) {
      const w = payWindow.current
      if (!monthlyOn && nextLink && w && !w.closed) {
        try {
          w.location.href = nextLink
          setPaying('monthly')
          return
        } catch {
          /* the window will not be steered: close it, the button is on the page */
        }
      }
      closePay()
    } else if (paying === 'monthly' && monthlyOn) {
      closePay()
    }
  }, [paying, setupOwed, monthlyOn, nextLink, closePay])

  // Paid while this page was open: the form opens here by itself.
  const formPath = plan?.form.status === 'open' ? plan.form.path : ''
  useEffect(() => {
    if (stage === 'pay') sawUnpaid.current = true
    if (stage !== 'form' || !sawUnpaid.current || !formPath) return undefined
    setFormOpening(true)
    const id = setTimeout(() => window.location.assign(formPath), FORM_OPENS_AFTER_MS)
    return () => clearTimeout(id)
  }, [stage, formPath])

  // Dark to the edges on a phone, and the tab named for the business.
  useEffect(() => {
    const was = document.body.style.background
    const title = document.title
    document.body.style.background = '#0d1b23'
    document.title = plan?.name ? `Get started: ${plan.name}` : 'Get started'
    return () => {
      document.body.style.background = was
      document.title = title
    }
  }, [plan?.name])

  const check = async () => {
    setChecking(true)
    await load()
    setChecking(false)
  }

  if (data === undefined) return <div className="min-h-screen bg-[#070b14] p-6 text-sm text-slate-400">Opening your page…</div>
  if (data === null)
    return (
      <div className="min-h-screen bg-[#070b14] p-6">
        <div className="mx-auto max-w-md rounded-2xl border border-white/10 bg-[#0f1626] p-6 text-sm text-slate-300" data-join-invalid>
          This link is not valid or has been replaced. Reply to whoever sent it and we will send a fresh one.
          {error && <p className="mt-2 text-xs text-slate-500">{error}</p>}
        </div>
      </div>
    )

  const { setup, monthly, form } = plan
  const pkg = monthly.package
  const hasSetup = setup.status !== 'none'
  // The steps in order, numbered as they are shown: a waived setup fee is
  // not a step at all.
  const setupState = setup.status === 'paid' ? 'done' : 'now'
  const monthlyState = monthly.status === 'active' ? 'done' : hasSetup && setup.status !== 'paid' ? 'later' : 'now'
  const formState = form.status === 'done' ? 'done' : form.status === 'open' ? 'now' : 'later'
  let n = 0

  return (
    <div className="min-h-screen bg-[#070b14] text-slate-200" data-client-join data-stage={plan.stage}>
      <div className="mx-auto max-w-2xl px-4 pb-10 pt-6 md:px-8 md:pt-10">
        <header>
          <div className="mb-5 flex items-center gap-2.5">
            <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center overflow-hidden rounded-lg bg-[#f8f7f5]">
              <img src="/brand/wc-mark.jpg" alt="The Working Class" className="h-10 w-10 object-contain" data-brand-logo />
            </span>
            <span className="text-sm font-semibold tracking-tight text-slate-200">{AGENCY}</span>
          </div>
          <p className="text-[12px] font-bold uppercase tracking-[0.18em] text-orange-400">{plan.stage === 'done' ? 'You are in' : 'Get started'}</p>
          <h1 className="mt-1 break-words text-2xl font-semibold tracking-tight text-white sm:text-3xl">{plan.name ? `Welcome, ${plan.name}` : 'Welcome'}</h1>
          <p className="mt-2 text-sm leading-relaxed text-slate-400">
            {plan.stage === 'done'
              ? 'Everything is in. Here is what you signed up for.'
              : `${hasSetup ? 'Three' : 'Two'} quick steps and we get to work. Payments run through Stripe, so your card details go to Stripe and never to us.`}
          </p>
        </header>

        <Panel as="section" className="mt-6 p-5 sm:p-6" data-join-plan>
          <p className="text-[12px] font-bold uppercase tracking-[0.18em] text-orange-400">Your plan</p>
          <h2 className="mt-1 text-xl font-semibold tracking-tight text-white sm:text-2xl">{pkg.name}</h2>
          <p className="mt-1 text-3xl font-semibold tracking-tight text-white">
            {money(monthly.amount)}
            <span className="ml-1.5 text-base font-medium text-slate-400">a month</span>
            {hasSetup && <span className="ml-2 text-base font-medium text-slate-400">+ {money(setup.amount)} setup, one time</span>}
          </p>
          {pkg.line && <p className="mt-1 text-sm text-slate-400">{pkg.line}</p>}
          {pkg.includes.length > 0 && (
            <ul className="mt-4 grid gap-1.5 sm:grid-cols-2" data-join-includes>
              {pkg.includes.map((line) => (
                <li key={line} className="flex items-start gap-2 text-sm leading-snug text-slate-300">
                  <span className="mt-0.5 flex-shrink-0 text-emerald-400">
                    <Tick />
                  </span>
                  <span>{line}</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <div className="mt-4 space-y-4">
          {hasSetup && (
            <Step number={++n} state={setupState} title="Pay the setup fee" amount={money(setup.amount)} data-join-setup={setup.status}>
              {setup.status === 'paid' ? (
                <p>Paid. Thank you.</p>
              ) : (
                <>
                  <p>One payment that gets your account built, your creative made and your first ads live.</p>
                  {setup.link ? (
                    paying === 'setup' ? (
                      <Waiting onStop={closePay}>Finish paying in the Stripe window. This page moves on by itself when it goes through.</Waiting>
                    ) : (
                      <GoButton href={setup.link} newTab onClick={payHere('setup', setup.link)} data-pay-button="setup">
                        Pay the {money(setup.amount)} setup fee
                      </GoButton>
                    )
                  ) : (
                    <LinkComing />
                  )}
                </>
              )}
            </Step>
          )}

          <Step number={++n} state={monthlyState} title="Start your monthly plan" amount={`${money(monthly.amount)} a month`} data-join-monthly={monthly.status}>
            {monthly.status === 'active' ? (
              <p>Started. Stripe charges the card on file each month and sends you a receipt.</p>
            ) : (
              <>
                <p>
                  Stripe charges {money(monthly.amount)} a month to the card you enter, starting today, and sends you a receipt each month.
                </p>
                {monthly.link ? (
                  paying === 'monthly' ? (
                    <Waiting onStop={closePay}>Finish in the Stripe window. This page moves on by itself when your plan has started.</Waiting>
                  ) : (
                    <GoButton href={monthly.link} newTab onClick={payHere('monthly', monthly.link)} data-pay-button="monthly">
                      Start your {money(monthly.amount)} a month plan
                    </GoButton>
                  )
                ) : (
                  <LinkComing />
                )}
              </>
            )}
          </Step>

          <Step number={++n} state={formState} title="Tell us about your business" data-join-form={form.status}>
            {form.status === 'done' ? (
              <p>Your form is in. Thank you.</p>
            ) : form.status === 'open' ? (
              <>
                {formOpening && (
                  <p className="font-semibold text-emerald-300" data-form-opening>
                    Your payment is in. Opening your form…
                  </p>
                )}
                <p>Tell us about the business, the offers, and the photos. It takes about 15 minutes and saves as you go.</p>
                {/* Open before the second payment since 2026-12-15: say what is still owed. */}
                {!plan.paid && (
                  <p className="text-slate-400" data-form-before-paid>
                    You can start this now. {monthly.status !== 'active' ? 'Your monthly plan still needs to start before we get to work, and its button is above.' : `The ${money(setup.amount)} setup fee is still to pay, and its button is above.`}
                  </p>
                )}
                <GoButton href={form.path} data-form-button>
                  Fill out your onboarding form
                </GoButton>
              </>
            ) : (
              <p className="text-slate-400">A form about your business, your offers and your photos. It opens here as soon as your first payment is in.</p>
            )}
          </Step>
        </div>

        {/* The Slack invite, at every stage ("this will be our primary form of
            communication going forward so join now", 2026-12-04). Not a
            numbered step: nothing here can tell whether they joined. */}
        {plan.slack && (
          <Panel as="section" className="mt-4 p-5 sm:p-6" data-join-slack>
            <h2 className="text-base font-semibold text-white">Join our Slack</h2>
            <p className="mt-1 text-sm leading-relaxed text-slate-300">{SLACK_WHY}</p>
            <a
              href={plan.slack}
              target="_blank"
              rel="noreferrer"
              className="mt-3 inline-flex min-h-[44px] w-full items-center justify-center rounded-xl border border-white/15 bg-white/[0.04] px-5 text-sm font-semibold text-white transition hover:bg-white/10 sm:w-auto"
              data-slack-button
            >
              Join our Slack
            </a>
          </Panel>
        )}

        {plan.stage === 'done' ? (
          <Panel className="mt-4 p-5 text-sm leading-relaxed text-slate-300 sm:p-6" data-join-done>
            <p className="text-base font-semibold text-white">You are all set.</p>
            <p className="mt-1">We have your payment and your form. We will reach out to book your onboarding call, and we start building from what you told us.</p>
          </Panel>
        ) : (
          plan.stage === 'pay' && (
            <Panel className="mt-4 flex flex-col gap-3 p-4 text-sm text-slate-400 sm:flex-row sm:items-center sm:justify-between" data-join-refresh>
              <span>Stripe opens in its own small window. When your payment goes through, this page moves on by itself. It can take a minute to show.</span>
              <button type="button" onClick={check} disabled={checking} className="min-h-[40px] flex-shrink-0 rounded-lg border border-white/15 bg-white/[0.04] px-3 text-sm font-semibold text-white hover:bg-white/10 disabled:opacity-50">
                {checking ? 'Checking…' : 'Check again'}
              </button>
            </Panel>
          )
        )}

        <footer className="mt-6 px-1 text-xs leading-relaxed text-slate-500">
          Payments are processed by Stripe. Questions? Reply to whoever sent you this page and a real person answers.
          <div className="mt-1 text-slate-600">{AGENCY}</div>
        </footer>
      </div>
    </div>
  )
}
