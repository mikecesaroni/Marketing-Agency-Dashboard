// The scribe's copy of the master question list, on the client page.
//
// One question per row, in the order of the call. Typing saves itself.
// A value that arrived from the signup form shows a Confirm tag until
// someone on the call accepts it. The launch gate at the top is the same
// list the database checks before a client can be marked ready for ads.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../lib/supabaseClient'
import { signupExtras } from '../lib/clientForm'
import { GHL_SETUP_SECTIONS } from '../lib/ghlSetupFields'
import { checkupAnswerCount } from '../lib/marketingCheckup'
import { addLandingPage } from '../lib/landingPagesStore'
import { whoAmI } from '../lib/completeStep'
import { Button, Card, Input, Select, Textarea } from './ui'
import {
  CONTACT_ROLES,
  QUESTIONS,
  QUESTION_BY_NUMBER,
  SECTIONS,
  SECRET_MESSAGE,
  applyPartEdit,
  blankOffer,
  blankState,
  buildSheetRow,
  confirmQuestion,
  containsSecret,
  contactRows,
  contactsFromRows,
  launchGateMissing,
  einLast4,
  questionView,
  sheetFromRow,
  sheetProgress,
  text,
} from '../lib/callSheet'

const GAP = {
  'financing yes/no': 67,
  'financing provider and terms': 68,
  'advertised phone verified against the website': 111,
  'offers ok to advertise': 59,
  'approved and banned claims': 100,
  '24/7 yes/no': 51,
  'a landing page': 162,
  'a named 2FA contact': 8,
  'Meta access accepted': '#access-tracker',
  'Google Ads access accepted': '#access-tracker',
  'Google LSA access accepted': '#access-tracker',
  'Google Business Profile access accepted': '#access-tracker',
  'website and DNS access accepted': '#access-tracker',
  'GoHighLevel access accepted': '#access-tracker',
  'LC Phone access accepted': '#access-tracker',
}

const INTAKE_KEYS = [
  ...new Set(
    QUESTIONS.flatMap((question) =>
      (question.parts || []).flatMap((part) => [part.home === 'intake' ? part.key : null, part.mirror?.[0] === 'intake' ? part.mirror[1] : null])
    )
  ),
].filter(Boolean)

const GHL_KEYS = [
  ...new Set(QUESTIONS.flatMap((question) => (question.parts || []).filter((part) => part.home === 'ghl').map((part) => part.key))),
]
// The EIN is shown as the last 4 digits and is not written back, so a save
// cannot replace the full number with those four digits.
const GHL_WRITE_KEYS = GHL_KEYS.filter((key) => key !== 'ein')

function missingTable(error) {
  const message = String(error?.message || error || '')
  return /client_call_sheet|client_contacts|client_offers|schema cache|does not exist/i.test(message)
}

function changedPatch(next, prev, keys) {
  const patch = {}
  for (const key of keys) {
    let a = next?.[key] ?? null
    let b = prev?.[key] ?? null
    if (typeof a === 'string') a = a.trim() || null
    if (typeof b === 'string') b = b.trim() || null
    if (typeof a === 'number' && Number(b) === a) continue
    if (a === b) continue
    if (String(a ?? '') === String(b ?? '') && typeof a !== 'boolean' && typeof b !== 'boolean') continue
    patch[key] = a
  }
  return patch
}

const OFFER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function newOfferId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID()
  const bytes = Array.from({ length: 16 }, () => Math.floor(Math.random() * 256))
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = bytes.map((byte) => byte.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

function yesNoValue(value) {
  if (value === true || /^(yes|true|y)$/i.test(String(value ?? '').trim())) return 'yes'
  if (value === false || /^(no|false|n)$/i.test(String(value ?? '').trim())) return 'no'
  return ''
}

export default function CallSheetPanel({ client, intake, onIntake, onReady, onClient, accessRows = null, onAnswers }) {
  const [state, setState] = useState(() => ({ ...blankState(), intake: intake || {} }))
  const [schemaMissing, setSchemaMissing] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState('')
  const [saveState, setSaveState] = useState('idle')
  const [gateOnly, setGateOnly] = useState(false)
  const [open, setOpen] = useState(() => new Set([1, 8, 12]))
  const [marking, setMarking] = useState(false)
  const [pageUrl, setPageUrl] = useState('')
  const [addingPage, setAddingPage] = useState(false)
  const stateRef = useRef(state)
  const savedRef = useRef({ intake: intake || {}, ghl: {} })
  const loadedRef = useRef(false)
  const timer = useRef(null)
  const saving = useRef(false)
  const saveAgain = useRef(false)
  const waiters = useRef([])
  const intakeRef = useRef(intake)
  intakeRef.current = intake
  stateRef.current = state

  const load = useCallback(async () => {
    if (!client?.id) return
    setError('')
    const [sheetRes, contactRes, offerRes, ghlRes, pageRes] = await Promise.all([
      supabase.from('client_call_sheet').select('*').eq('client_id', client.id).maybeSingle(),
      supabase.from('client_contacts').select('*').eq('client_id', client.id),
      supabase.from('client_offers').select('*').eq('client_id', client.id).order('updated_at'),
      supabase.from('ghl_setup').select('*').eq('client_id', client.id).maybeSingle(),
      supabase.from('landing_pages').select('id, url, label, purpose').eq('client_id', client.id).order('created_at'),
    ])
    const firstError = [sheetRes, contactRes, offerRes].find((res) => res.error)?.error
    if (firstError && missingTable(firstError)) {
      setSchemaMissing(true)
      setLoaded(true)
      return
    }
    if (firstError) {
      setError(firstError.message)
      setLoaded(true)
      return
    }
    const ghl = ghlRes.error ? {} : ghlRes.data || {}
    const next = {
      sheet: sheetFromRow(sheetRes.data),
      intake: { ...(intakeRef.current || {}) },
      ghl,
      contacts: contactsFromRows(contactRes.data),
      offers: offerRes.data || [],
      landingPages: pageRes.error ? [] : pageRes.data || [],
    }
    savedRef.current = { intake: { ...next.intake }, ghl: { ...ghl } }
    loadedRef.current = true
    stateRef.current = next
    setState(next)
    setSchemaMissing(false)
    setLoaded(true)
  }, [client?.id])

  useEffect(() => {
    loadedRef.current = false
    setLoaded(false)
    load()
  }, [load])

  const gateCtx = useMemo(() => ({ ...state, client, access: accessRows }), [state, client, accessRows])
  const progress = useMemo(() => sheetProgress(gateCtx), [gateCtx])

  useEffect(() => {
    onAnswers?.(state.sheet?.answers || {})
  }, [state.sheet?.answers, onAnswers])

  const flush = useCallback(async () => {
    if (!loadedRef.current || !client?.id) return
    if (saving.current) {
      saveAgain.current = true
      return new Promise((resolve, reject) => waiters.current.push({ resolve, reject }))
    }
    saving.current = true
    setSaveState('saving')
    let failure = null
    try {
      do {
        saveAgain.current = false
        const snapshot = stateRef.current
        const row = buildSheetRow(client.id, snapshot.sheet)
        const sheetWrite = await supabase.from('client_call_sheet').upsert(row, { onConflict: 'client_id' })
        if (sheetWrite.error) throw sheetWrite.error

        const rows = contactRows(client.id, snapshot.contacts)
        if (rows.length) {
          const contactWrite = await supabase.from('client_contacts').upsert(rows, { onConflict: 'client_id,role' })
          if (contactWrite.error) throw contactWrite.error
        }
        const keepRoles = new Set(rows.map((row) => row.role))
        const clearRoles = Object.keys(snapshot.contacts).filter((role) => CONTACT_ROLES.includes(role) && !keepRoles.has(role))
        if (clearRoles.length) {
          const cleared = await supabase.from('client_contacts').delete().eq('client_id', client.id).in('role', clearRoles)
          if (cleared.error) throw cleared.error
        }

        const intakePatch = changedPatch(snapshot.intake, savedRef.current.intake, INTAKE_KEYS)
        if (Object.keys(intakePatch).length) {
          const existing = await supabase.from('onboarding_intake').select('id').eq('client_id', client.id).maybeSingle()
          if (existing.error) throw existing.error
          const write = existing.data?.id
            ? await supabase.from('onboarding_intake').update(intakePatch).eq('id', existing.data.id)
            : await supabase.from('onboarding_intake').insert({ client_id: client.id, ...intakePatch })
          if (write.error) throw write.error
          savedRef.current.intake = { ...savedRef.current.intake, ...intakePatch }
          onIntake?.({ ...(intakeRef.current || {}), ...snapshot.intake })
          const clientPatch = {}
          if (intakePatch.business_name) clientPatch.name = intakePatch.business_name
          if (intakePatch.industry_trade) clientPatch.industry = intakePatch.industry_trade
          if (intakePatch.service_area) clientPatch.market = intakePatch.service_area
          if (Object.keys(clientPatch).length) {
            const clientWrite = await supabase.from('clients').update(clientPatch).eq('id', client.id)
            if (clientWrite.error) throw clientWrite.error
            onClient?.(clientPatch)
          }
        }

        const ghlPatch = changedPatch(snapshot.ghl, savedRef.current.ghl, GHL_WRITE_KEYS)
        if (Object.keys(ghlPatch).length) {
          const existing = await supabase.from('ghl_setup').select('id').eq('client_id', client.id).maybeSingle()
          if (existing.error) throw existing.error
          const write = existing.data?.id
            ? await supabase.from('ghl_setup').update({ ...ghlPatch, updated_at: new Date().toISOString() }).eq('id', existing.data.id)
            : await supabase.from('ghl_setup').insert({ client_id: client.id, ...ghlPatch })
          if (write.error) throw write.error
          savedRef.current.ghl = { ...savedRef.current.ghl, ...ghlPatch }
        }

        const keepOffers = (snapshot.offers || []).filter((offer) => text(offer.name) || text(offer.terms))
        for (const offer of keepOffers) {
          if (!OFFER_ID.test(offer.id || '')) offer.id = newOfferId()
        }
        if (keepOffers.length) {
          const offerWrite = await supabase.from('client_offers').upsert(
            keepOffers.map((offer) => ({
              id: offer.id,
              client_id: client.id,
              kind: offer.kind || 'special',
              name: text(offer.name),
              terms: text(offer.terms),
              starts_on: text(offer.starts_on) || null,
              ends_on: text(offer.ends_on) || null,
              ok_to_advertise: offer.ok_to_advertise === true,
              price: text(offer.price),
              includes: text(offer.includes),
              updated_at: new Date().toISOString(),
            }))
          )
          if (offerWrite.error) throw offerWrite.error
        }
        const existingOffers = await supabase.from('client_offers').select('id').eq('client_id', client.id)
        if (existingOffers.error) throw existingOffers.error
        const keepIds = new Set(keepOffers.map((offer) => offer.id).filter(Boolean))
        const dropIds = (existingOffers.data || []).map((offer) => offer.id).filter((id) => !keepIds.has(id))
        if (dropIds.length) {
          const dropped = await supabase.from('client_offers').delete().in('id', dropIds)
          if (dropped.error) throw dropped.error
        }
      } while (saveAgain.current)
      setSaveState('saved')
      setError('')
    } catch (err) {
      failure = err
      setSaveState('error')
      setError(err.code === 'secret' ? SECRET_MESSAGE : err.message)
    } finally {
      saving.current = false
      const pending = waiters.current.splice(0)
      if (failure) pending.forEach(({ reject }) => reject(failure))
      else pending.forEach(({ resolve }) => resolve())
    }
    if (failure) throw failure
  }, [client?.id, onIntake, onClient])

  const schedule = useCallback(() => {
    setSaveState('pending')
    clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      flush().catch(() => {})
    }, 450)
  }, [flush])

  useEffect(() => () => clearTimeout(timer.current), [])

  const commit = (next) => {
    stateRef.current = next
    setState(next)
    schedule()
  }

  const edit = (question, part, raw) => {
    try {
      commit(applyPartEdit(stateRef.current, question, part, raw))
      setError('')
    } catch (err) {
      setError(err.message)
    }
  }

  const confirm = (question) => {
    try {
      commit(confirmQuestion(stateRef.current, question))
      setError('')
    } catch (err) {
      setError(err.message)
    }
  }

  const editOffers = (offers) => commit({ ...stateRef.current, offers })

  const jumpTo = (n) => {
    if (String(n).startsWith('#')) {
      document.getElementById(String(n).slice(1))?.scrollIntoView({ block: 'start' })
      return
    }
    const question = QUESTION_BY_NUMBER.get(Number(n))
    if (!question) return
    setGateOnly(false)
    setOpen((prev) => new Set([...prev, question.section]))
    requestAnimationFrame(() => {
      const node = document.getElementById(`q-${question.n}`)
      node?.scrollIntoView({ block: 'center' })
      node?.querySelector('input, select, textarea')?.focus()
    })
  }

  const mark = async (ready) => {
    setMarking(true)
    setError('')
    try {
      clearTimeout(timer.current)
      await flush()
      const pages = await supabase.from('landing_pages').select('id, url, label, purpose').eq('client_id', client.id).order('created_at')
      if (!pages.error) {
        const next = { ...stateRef.current, landingPages: pages.data || [] }
        stateRef.current = next
        setState(next)
      }
      const missing = launchGateMissing({ ...stateRef.current, client, access: accessRows })
      if (ready && missing.length) {
        setError(`Still missing: ${missing.join(', ')}`)
        return
      }
      const { error: writeError } = await supabase.from('clients').update({ ready_for_ads: ready }).eq('id', client.id)
      if (writeError) throw writeError
      onReady?.(ready)
    } catch (err) {
      setError(err.message)
    } finally {
      setMarking(false)
    }
  }

  const addPage = async () => {
    setAddingPage(true)
    setError('')
    try {
      const page = await addLandingPage(client.id, { url: pageUrl, label: '', purpose: 'meta', addedBy: whoAmI() })
      setPageUrl('')
      const next = { ...stateRef.current, landingPages: [...(stateRef.current.landingPages || []), page] }
      stateRef.current = next
      setState(next)
    } catch (err) {
      setError(err.message)
    } finally {
      setAddingPage(false)
    }
  }

  const visible = (question) => !gateOnly || question.gate || question.type === 'landing'
  const extras = signupExtras(intake?.checkup)

  return (
    <Card padding="none" className="mb-6 p-4 md:mb-8 md:p-6" data-call-sheet>
      <div className="sticky top-16 z-10 -mx-4 bg-white/95 px-4 pb-3 backdrop-blur md:-mx-6 md:px-6">
        <div className="flex flex-col gap-2 md:flex-row md:items-start md:justify-between">
          <div className="min-w-0">
            <h2 className="text-lg font-semibold tracking-tight text-slate-900">Onboarding call sheet</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Fill it on the call. It saves as you type. A grey Confirm means the answer was already on file and has not been checked.
            </p>
            {(extras.callTime || extras.notes) && (
              <div className="mt-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700" data-signup-extras>
                <p className="text-xs font-semibold text-slate-900">From the signup form, before the call</p>
                {extras.callTime && <p className="mt-1">Best time for the call: {extras.callTime}</p>}
                {extras.notes && <p className="mt-1 whitespace-pre-wrap">Anything else: {extras.notes}</p>}
              </div>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-slate-500" data-save-state={saveState}>
              {saveState === 'saving' || saveState === 'pending' ? 'Saving…' : saveState === 'saved' ? 'Saved' : saveState === 'error' ? 'Not saved' : ''}
            </span>
            {client?.ready_for_ads ? (
              <span className="inline-flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-2.5 py-1 text-xs font-medium text-green-800" data-ready-for-ads="yes">
                Ready for ads
                <button type="button" onClick={() => mark(false)} disabled={marking} className="underline-offset-2 hover:underline disabled:opacity-50">
                  Undo
                </button>
              </span>
            ) : (
              <Button type="button" size="sm" variant="dark" onClick={() => mark(true)} disabled={marking || progress.missing.length > 0} data-mark-ready>
                {marking ? 'Checking…' : 'Mark ready for ads'}
              </Button>
            )}
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-3">
          <div className="h-2 w-36 overflow-hidden rounded-full bg-slate-200" aria-hidden="true">
            <div className={`h-full ${progress.gateDone === progress.gateTotal ? 'bg-green-500' : 'bg-blue-500'}`} style={{ width: `${Math.round((progress.gateDone / progress.gateTotal) * 100)}%` }} />
          </div>
          <span className="text-sm font-semibold tabular-nums text-slate-700" data-gate-progress>
            Launch gate {progress.gateDone}/{progress.gateTotal}
          </span>
          <span className="text-xs tabular-nums text-slate-500">
            {progress.filled}/{progress.total} filled ({Math.round((progress.filled / progress.total) * 100)}%) · {progress.confirmed} confirmed
          </span>
        </div>

        {progress.missing.length > 0 && (
          <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2" data-gate-missing>
            <p className="text-xs font-semibold text-amber-900">Still needed before ads can be marked ready</p>
            <ul className="mt-1 flex flex-wrap gap-1.5">
              {progress.missing.map((item) => (
                <li key={item}>
                  <button type="button" onClick={() => jumpTo(GAP[item])} className="rounded-full bg-white px-2 py-0.5 text-[11px] font-medium text-amber-900 ring-1 ring-amber-200 hover:bg-amber-100">
                    {item}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <label className="text-xs text-slate-600">
            Jump to{' '}
            <select
              className="ml-1 rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs"
              defaultValue=""
              onChange={(event) => {
                if (event.target.value) jumpTo(event.target.value)
                event.target.value = ''
              }}
            >
              <option value="">section</option>
              {SECTIONS.map((section) => (
                <option key={section.n} value={section.from}>
                  {section.n}. {section.title}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            onClick={() => setGateOnly((value) => !value)}
            className={`rounded-lg border px-2 py-1 text-xs font-medium ${gateOnly ? 'border-amber-300 bg-amber-50 text-amber-900' : 'border-slate-300 bg-white text-slate-700'}`}
            aria-pressed={gateOnly}
          >
            {gateOnly ? 'Showing launch gate' : 'Launch gate only'}
          </button>
        </div>
      </div>

      {schemaMissing && (
        <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-2 text-sm text-amber-900">
          The call sheet tables are not in the database yet. Run <span className="font-mono text-xs">supabase/call-sheet.sql</span> in the Supabase SQL editor, then reload.
        </p>
      )}
      {error && <p className="mt-3 rounded-lg border border-red-200 bg-red-50 p-2 text-sm text-red-700">{error}</p>}

      {loaded && !schemaMissing && (
        <div className="mt-2">
          {SECTIONS.map((section) => {
            const questions = QUESTIONS.filter((question) => question.section === section.n && visible(question))
            if (!questions.length) return null
            const sectionView = questions.map((question) => questionView(question, state))
            const done = sectionView.filter((view) => view.confirmed || (view.filled && !view.prefilled)).length
            return (
              <details key={section.n} open={open.has(section.n) || gateOnly} className="border-b border-slate-200 py-2">
                <summary
                  className="flex cursor-pointer list-none items-baseline gap-2 py-1"
                  onClick={(event) => {
                    event.preventDefault()
                    setOpen((prev) => {
                      const next = new Set(prev)
                      if (next.has(section.n)) next.delete(section.n)
                      else next.add(section.n)
                      return next
                    })
                  }}
                >
                  <h3 className="text-sm font-semibold text-slate-900">
                    {section.n}. {section.title}
                  </h3>
                  <span className="text-xs tabular-nums text-slate-500">
                    {done}/{questions.length}
                  </span>
                </summary>
                <p className="mb-2 text-xs text-slate-500">{section.blurb}</p>
                <div>
                  {questions.map((question) => (
                    <QuestionRow
                      key={question.n}
                      question={question}
                      view={questionView(question, state)}
                      offers={state.offers}
                      pages={state.landingPages}
                      checkup={state.intake?.checkup}
                      pageUrl={pageUrl}
                      addingPage={addingPage}
                      onPageUrl={setPageUrl}
                      onAddPage={addPage}
                      onEdit={edit}
                      onConfirm={confirm}
                      onOffers={editOffers}
                    />
                  ))}
                  {section.n === 2 && <GhlOnFile ghl={state.ghl} />}
                </div>
              </details>
            )
          })}
        </div>
      )}
    </Card>
  )
}

function QuestionRow({ question, view, offers, pages, checkup, pageUrl, addingPage, onPageUrl, onAddPage, onEdit, onConfirm, onOffers }) {
  return (
    <div id={`q-${question.n}`} className="border-t border-slate-100 py-2.5">
      <div className="flex flex-wrap items-baseline gap-2">
        <span className="w-8 shrink-0 text-xs tabular-nums text-slate-400">{question.n}</span>
        <p className="text-sm font-medium text-slate-900">{question.prompt}</p>
        {question.gate && <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-800">Launch gate</span>}
        {view.prefilled && (
          <button type="button" onClick={() => onConfirm(question)} className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700 ring-1 ring-slate-200 hover:bg-slate-200">
            Confirm
          </button>
        )}
        {view.confirmed && !view.prefilled && <span className="text-[11px] font-medium text-green-700">Confirmed</span>}
      </div>
      {question.help && <p className="ml-8 mt-0.5 text-[11px] text-slate-500">{question.help}</p>}
      {question.type === 'note' && <p className="ml-8 mt-1 text-xs text-slate-600">{question.note}</p>}
      {question.type === 'checkup' && (
        <p className="ml-8 mt-1 text-xs text-slate-600">
          {checkupAnswerCount(checkup) > 0 ? `${checkupAnswerCount(checkup)} checkup answers on file.` : 'No checkup answers yet.'}{' '}
          <a href="#roadmap" className="text-blue-700 hover:underline">
            Open the roadmap
          </a>
        </p>
      )}
      {question.type === 'offers' && <OfferEditor offers={offers} onChange={onOffers} />}
      {question.type === 'landing' && (
        <LandingEditor pages={pages} pageUrl={pageUrl} adding={addingPage} onPageUrl={onPageUrl} onAdd={onAddPage} />
      )}
      {question.parts?.length > 0 && (
        <div className={`ml-8 mt-1.5 grid gap-2 ${question.parts.length > 1 ? 'sm:grid-cols-2' : ''}`}>
          {question.parts.map((part) => {
            const partView = view.parts?.find((item) => item.part.key === part.key && item.part.role === part.role) || { value: '' }
            return <PartField key={`${part.home}-${part.role || ''}-${part.key}`} question={question} part={part} view={partView} onEdit={onEdit} wide={part.type === 'long' || question.parts.length === 1} />
          })}
        </div>
      )}
    </div>
  )
}

function PartField({ question, part, view, onEdit, wide }) {
  const id = `q${question.n}-${part.role || part.home}-${part.key}`
  const label = question.parts.length > 1 || part.home === 'contact' ? part.label : null
  const common = { id, size: 'sm' }
  let control
  if (part.type === 'yesno') {
    control = (
      <Select
        {...common}
        value={yesNoValue(view.value)}
        onKeyDown={(event) => {
          const key = event.key.toLowerCase()
          if (key !== 'y' && key !== 'n') return
          event.preventDefault()
          onEdit(question, part, key === 'y')
        }}
        onChange={(event) => onEdit(question, part, event.target.value === '' ? null : event.target.value === 'yes')}
      >
        <option value="">—</option>
        <option value="yes">Yes</option>
        <option value="no">No</option>
      </Select>
    )
  } else if (part.type === 'choice') {
    control = (
      <Select {...common} value={view.value || ''} onChange={(event) => onEdit(question, part, event.target.value)}>
        <option value="">—</option>
        {(part.options || []).map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </Select>
    )
  } else if (part.type === 'check') {
    control = (
      <label htmlFor={id} className="flex items-center gap-2 py-1 text-sm text-slate-800">
        <input id={id} type="checkbox" checked={view.value === true} onChange={(event) => onEdit(question, part, event.target.checked)} className="h-4 w-4 rounded border-slate-300" />
        Verified against the website
      </label>
    )
  } else if (part.home === 'ghl' && part.key === 'ein') {
    const last = einLast4(view.value)
    control = <p className="text-sm text-slate-800" data-ein-last4>{last ? `····${last}` : 'Not on the GoHighLevel form yet'}</p>
  } else if (part.type === 'long') {
    control = <Textarea {...common} rows={2} value={view.value ?? ''} onChange={(event) => onEdit(question, part, event.target.value)} />
  } else if (part.type === 'date') {
    control = <Input {...common} type="date" value={text(view.value).slice(0, 10)} onChange={(event) => onEdit(question, part, event.target.value)} />
  } else {
    const inputType = part.type === 'email' ? 'email' : part.type === 'tel' ? 'tel' : part.type === 'number' ? 'text' : 'text'
    control = (
      <Input
        {...common}
        type={inputType}
        inputMode={part.type === 'number' ? 'decimal' : undefined}
        value={view.value ?? ''}
        onChange={(event) => onEdit(question, part, event.target.value)}
      />
    )
  }
  return (
    <div className={wide ? 'sm:col-span-2' : ''}>
      {label && part.type !== 'check' && (
        <label htmlFor={id} className="mb-0.5 block text-[11px] font-medium text-slate-500">
          {label}
        </label>
      )}
      {control}
    </div>
  )
}

function OfferEditor({ offers, onChange }) {
  const rows = offers || []
  const update = (index, patch) => onChange(rows.map((row, i) => (i === index ? { ...row, ...patch } : row)))
  return (
    <div className="ml-8 mt-1.5 space-y-2">
      {rows.map((row, index) => (
        <div key={row.id || index} className="grid gap-2 rounded-lg border border-slate-200 p-2 sm:grid-cols-2">
          <Input size="sm" placeholder="Offer name" value={row.name || ''} onChange={(event) => update(index, { name: event.target.value })} aria-label="Offer name" />
          <Select size="sm" value={row.kind || 'special'} onChange={(event) => update(index, { kind: event.target.value })} aria-label="Offer kind">
            <option value="special">Special</option>
            <option value="discount">Discount</option>
            <option value="membership">Membership</option>
          </Select>
          <Textarea size="sm" rows={2} className="sm:col-span-2" placeholder="Terms" value={row.terms || ''} onChange={(event) => update(index, { terms: event.target.value })} aria-label="Offer terms" />
          <Input size="sm" type="date" value={text(row.starts_on).slice(0, 10)} onChange={(event) => update(index, { starts_on: event.target.value })} aria-label="Starts" />
          <Input size="sm" type="date" value={text(row.ends_on).slice(0, 10)} onChange={(event) => update(index, { ends_on: event.target.value })} aria-label="Ends" />
          <label className="flex items-center gap-2 text-sm text-slate-800 sm:col-span-2">
            <input type="checkbox" checked={row.ok_to_advertise === true} onChange={(event) => update(index, { ok_to_advertise: event.target.checked })} />
            OK to advertise
            <button type="button" onClick={() => onChange(rows.filter((_, i) => i !== index))} className="ml-auto text-xs text-slate-500 hover:text-red-700">
              Remove
            </button>
          </label>
        </div>
      ))}
      <button
        type="button"
        onClick={() => onChange([...rows, blankOffer(newOfferId())])}
        className="text-xs font-medium text-blue-700 hover:underline"
      >
        + Add an offer
      </button>
    </div>
  )
}

const GHL_ALREADY_A_QUESTION = new Set(GHL_KEYS)
const GHL_EXTRA_LABELS = Object.fromEntries(GHL_SETUP_SECTIONS.flatMap((section) => section.fields.map(([key, label]) => [key, label])))
GHL_EXTRA_LABELS.sample_sms_message = 'Sample text message'

function GhlOnFile({ ghl }) {
  const rows = Object.entries(GHL_EXTRA_LABELS)
    .filter(([key]) => !GHL_ALREADY_A_QUESTION.has(key) && key !== 'ein')
    .map(([key, label]) => {
      const value = ghl?.[key]
      if (value == null || text(value) === '' || containsSecret(value)) return null
      return { key, label, value: text(value) }
    })
    .filter(Boolean)
  return (
    <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3" data-ghl-on-file>
      <p className="text-xs font-semibold text-slate-800">Also on the GoHighLevel setup form</p>
      <p className="mt-0.5 text-[11px] text-slate-500">Read only. Change these on the GoHighLevel setup form.</p>
      {rows.length === 0 ? (
        <p className="mt-2 text-xs text-slate-500">Nothing else on file yet.</p>
      ) : (
        <dl className="mt-2 space-y-1.5">
          {rows.map((row) => (
            <div key={row.key}>
              <dt className="text-[11px] font-medium text-slate-500">{row.label}</dt>
              <dd className="whitespace-pre-wrap text-sm text-slate-800">{row.value}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  )
}

function LandingEditor({ pages, pageUrl, adding, onPageUrl, onAdd }) {
  const list = (pages || []).filter((page) => text(page.url))
  return (
    <div className="ml-8 mt-1.5 space-y-2">
      {list.length === 0 ? (
        <p className="text-xs text-slate-500">No landing page saved yet.</p>
      ) : (
        <ul className="space-y-1">
          {list.map((page) => (
            <li key={page.id || page.url} className="truncate text-xs">
              <a href={page.url} target="_blank" rel="noreferrer" className="text-blue-700 hover:underline">
                {page.label || page.url}
              </a>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-2">
        <Input size="sm" className="min-w-0 flex-1" placeholder="https://…" value={pageUrl} onChange={(event) => onPageUrl(event.target.value)} aria-label="Landing page URL" onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            onAdd()
          }
        }} />
        <Button type="button" size="sm" variant="outline" onClick={onAdd} disabled={adding || !text(pageUrl)}>
          {adding ? 'Adding…' : 'Add page'}
        </Button>
      </div>
      <a href="#landing-pages" className="inline-block text-[11px] text-slate-500 hover:underline">
        Open the landing pages list
      </a>
    </div>
  )
}
