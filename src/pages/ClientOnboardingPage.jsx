import { useEffect, useMemo, useRef, useState } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import { supabase } from '../lib/supabaseClient'
import { announceForm } from '../lib/teamBriefClient'
import { firstName } from '../lib/roadmapEmail'
import DriveThankYou from '../components/DriveThankYou'
import { SLACK_WHY, slackInvite } from '../lib/slackInvite'
import { bookingLink } from '../lib/bookingLink'
import IntakeQuestion from '../components/IntakeQuestion'
import { judgeUpload } from '../lib/intakeUpload'
import {
  SECRET_MESSAGE,
  emptyAnswers,
  fieldVisible,
  firstMissingSection,
  formHasSecret,
  mergeAnswers,
  missingOnStep,
  prefillAccount,
  progress,
  splitAnswers,
  stepsFor,
} from '../lib/clientForm'

// The client form. The token in the URL is the only credential. Saves go
// through onboarding_link_save_intake and onboarding_link_save_ghl. Files
// go through the upload function, which signs one private path for this client.

const AGENCY = 'The Working Class Marketing'

function fieldId(key) {
  return `q-${key}`
}

export default function ClientOnboardingPage() {
  const { token } = useParams()
  const [params] = useSearchParams()
  const only = params.get('form') || ''
  const steps = useMemo(() => stepsFor(only), [only])

  const [index, setIndex] = useState(0)
  const [clientName, setClientName] = useState('')
  const [slack, setSlack] = useState('')
  const [driveUrl, setDriveUrl] = useState('')
  const [bookingUrl, setBookingUrl] = useState('')
  const [answers, setAnswers] = useState(emptyAnswers)
  const [uploads, setUploads] = useState([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [savedAt, setSavedAt] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [done, setDone] = useState(false)
  const [submittedBefore, setSubmittedBefore] = useState(false)
  const [missing, setMissing] = useState([])
  const [callAt, setCallAt] = useState('')

  const answersRef = useRef(answers)
  const ready = useRef(false)
  const dirty = useRef(false)
  const extraRef = useRef({})
  answersRef.current = answers

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const { data, error: rpcError } = await supabase.rpc('onboarding_link_load', { p_token: token })
      if (cancelled) return
      if (rpcError || !data) {
        setError('This link is not valid. It may have been replaced with a newer one. Please ask us for a fresh link.')
        setLoading(false)
        return
      }
      const next = mergeAnswers(emptyAnswers(), data.intake, data.ghl, data)
      setClientName(data.client_name || '')
      setSlack(slackInvite(data.slack_invite))
      setDriveUrl(data.drive_folder_url || '')
      setBookingUrl(bookingLink(data.booking_url))
      setAnswers(next)
      setUploads(Array.isArray(data.uploads) ? data.uploads : [])
      setCallAt(data.access_call_at || '')
      setSubmittedBefore(Boolean(data.intake_submitted_at))
      const loadedCheckup = data.intake?.checkup
      extraRef.current = { checkupBase: loadedCheckup && typeof loadedCheckup === 'object' && !Array.isArray(loadedCheckup) ? loadedCheckup : {}, loadedIntake: data.intake || {}, loadedGhl: data.ghl || {} }
      const start = firstMissingSection(steps, next, { uploads: data.uploads || [] })
      setIndex(start)
      ready.current = true
      setLoading(false)
    })()
    return () => {
      cancelled = true
    }
  }, [token, steps])

  const step = steps[index] || steps[0]
  const prog = progress(answers, steps, { uploads })
  const visible = (step?.fields || []).filter((field) => fieldVisible(field, answers))

  const change = (key, value) => {
    dirty.current = true
    setAnswers((prev) => ({ ...prev, [key]: value }))
    if (missing.includes(key)) setMissing((prev) => prev.filter((item) => item !== key))
  }

  const payload = (source) => {
    const filled = { ...prefillAccount(source), last_section: step?.key || '' }
    return splitAnswers(filled, extraRef.current)
  }

  const saveStep = async (submit) => {
    if (formHasSecret(answersRef.current)) {
      const err = new Error(SECRET_MESSAGE)
      err.code = 'secret'
      throw err
    }
    const sent = payload(answersRef.current)
    const tables = new Set(steps.flatMap((item) => item.fields.map((field) => field.table)))
    const wantsIntake = tables.has('intake') || tables.has('checkup')
    const wantsGhl = tables.has('ghl') || tables.has('address') || tables.has('rep')
    if (wantsIntake) {
      const { error: e } = await supabase.rpc('onboarding_link_save_intake', { p_token: token, p_data: sent.intake, p_submit: submit })
      if (e) throw e
      if (sent.intake.checkup) {
        extraRef.current = { ...extraRef.current, checkupBase: sent.intake.checkup, loadedIntake: { ...extraRef.current.loadedIntake, ...sent.intake } }
      }
    }
    if (wantsGhl && Object.keys(sent.ghl).length) {
      const { error: e } = await supabase.rpc('onboarding_link_save_ghl', { p_token: token, p_data: sent.ghl, p_submit: submit && wantsGhl })
      if (e) throw e
      extraRef.current = { ...extraRef.current, loadedGhl: { ...extraRef.current.loadedGhl, ...sent.ghl } }
    }
    dirty.current = false
    setSavedAt('Saved')
    return { intake: wantsIntake, ghl: wantsGhl && Object.keys(sent.ghl).length > 0 }
  }

  useEffect(() => {
    if (!ready.current || !dirty.current) return undefined
    const timer = setTimeout(() => {
      saveStep(false).catch((err) => setError(err.code === 'secret' || err.message === 'secret_refused' ? SECRET_MESSAGE : err.message))
    }, 1000)
    return () => clearTimeout(timer)
    // saveStep closes over the latest answers via the ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [answers, index])

  useEffect(() => {
    const send = () => {
      if (!ready.current || !dirty.current) return
      const sent = payload(answersRef.current)
      const body = JSON.stringify({ p_token: token, p_data: sent.intake, p_ghl: sent.ghl })
      const base = import.meta.env.VITE_SUPABASE_URL
      const key = import.meta.env.VITE_SUPABASE_ANON_KEY
      if (base) navigator.sendBeacon(`${base}/functions/v1/onboarding-beacon`, body)
      if (base && key) {
        fetch(`${base}/rest/v1/rpc/onboarding_link_save_intake`, {
          method: 'POST',
          keepalive: true,
          headers: { 'Content-Type': 'application/json', apikey: key, Authorization: `Bearer ${key}` },
          body: JSON.stringify({ p_token: token, p_data: sent.intake, p_submit: false }),
        }).catch(() => {})
      }
    }
    window.addEventListener('pagehide', send)
    return () => window.removeEventListener('pagehide', send)
  }, [token, step])

  const go = async (toIndex, { submit = false } = {}) => {
    setError('')
    setNotice('')
    if (toIndex > index || submit) {
      const gaps = missingOnStep(step, answers, { uploads })
      if (gaps.length) {
        setMissing(gaps)
        document.getElementById(fieldId(gaps[0]))?.scrollIntoView({ behavior: 'smooth', block: 'center' })
        return
      }
    }
    setSaving(true)
    try {
      const sent = await saveStep(submit)
      if (submit) {
        setDone(true)
        setSubmittedBefore(true)
        for (const form of ['intake', 'ghl']) if (sent[form]) announceForm(token, form).catch(() => {})
      } else {
        setIndex(Math.max(0, Math.min(steps.length - 1, toIndex)))
        setMissing([])
      }
      window.scrollTo({ top: 0, behavior: 'smooth' })
    } catch (err) {
      setError(err.code === 'secret' || String(err.message || '').includes('secret_refused') ? SECRET_MESSAGE : err.message || 'Something went wrong saving your answers.')
    } finally {
      setSaving(false)
    }
  }

  const onUpload = async (field, file) => {
    const problem = judgeUpload({ kind: field.uploadKind, fileName: file.name, byteSize: file.size }).error
    if (problem) {
      setError(problem)
      return
    }
    setError('')
    const prepared = await supabase.functions.invoke('onboarding-upload', {
      body: { token, action: 'prepare', kind: field.uploadKind, file_name: file.name, byte_size: file.size, content_type: file.type },
    })
    if (prepared.error || !prepared.data?.path) {
      setError(prepared.data?.error || 'We could not take that file yet. You can send it later.')
      return
    }
    const put = await supabase.storage.from('intake-files').uploadToSignedUrl(prepared.data.path, prepared.data.token, file)
    if (put.error) {
      setError('That file did not finish uploading. You can try again, or send it later.')
      return
    }
    const recorded = await supabase.functions.invoke('onboarding-upload', {
      body: { token, action: 'record', kind: field.uploadKind, file_name: file.name, byte_size: file.size, content_type: file.type, path: prepared.data.path },
    })
    if (recorded.error || !recorded.data?.id) {
      setError('The file uploaded, but we could not list it yet.')
      return
    }
    setUploads((prev) => [...prev, recorded.data])
  }

  if (loading) return <div className="grid min-h-screen place-items-center bg-slate-100 text-slate-500">Loading…</div>

  if (error && !clientName) {
    return (
      <div className="grid min-h-screen place-items-center bg-slate-100 p-6">
        <div className="max-w-md rounded-2xl border border-red-200 bg-red-50 p-5 text-sm text-red-700">{error}</div>
      </div>
    )
  }

  if (done) {
    const booked = answers.access_call?.choice === 'booked'
    const stages = ['Paid', 'Tell us about your business', booked ? 'Access call booked' : 'Book your access call', 'We build your account', 'Access call', 'Launch']
    return (
      <div className="min-h-screen bg-slate-100 px-4 py-8">
        <div className="mx-auto max-w-lg space-y-4 rounded-3xl bg-white p-6 shadow-xl">
          <h1 className="text-2xl font-bold text-slate-900">You are in{clientName ? `, ${clientName}` : ''}.</h1>
          <ol className="space-y-1 text-sm text-slate-600">
            {stages.map((label, i) => (
              <li key={label}>{i < 2 || (i === 2 && booked) ? '✓' : i === 2 ? '●' : '○'} {label}</li>
            ))}
          </ol>
          <p className="text-sm text-slate-700">
            {callAt ? `Your access call is ${callAt}.` : booked ? 'You booked your access call on the calendar.' : 'We will call you to book the access call.'}
          </p>
          <div className="rounded-2xl bg-slate-50 p-4 text-sm text-slate-700">
            <p className="font-semibold text-slate-900">What we will do on the call</p>
            <p className="mt-1">Connect Facebook and Instagram, Google Ads, Local Services, your Google Business Profile and your website. Then we set you up in your new CRM and download the app together.</p>
            <p className="mt-2">Have the owner there, whoever gets the Meta and Google codes, and whoever manages the website. Be at a computer, logged into those accounts.</p>
          </div>
          <p className="text-sm text-slate-700">Your 90-day plan is on its way to your email.</p>
          {only !== 'ghl' && <DriveThankYou token={token} firstName={firstName(answers.owner_name)} business={clientName} />}
          {slack && (
            <div className="space-y-2" data-form-slack>
              <a href={slack} target="_blank" rel="noreferrer" className="flex min-h-11 items-center justify-center rounded-xl bg-slate-900 px-4 text-sm font-semibold text-white">
                Join our Slack
              </a>
              <p className="text-xs text-slate-500">{SLACK_WHY}</p>
            </div>
          )}
          {driveUrl ? (
            <a href={driveUrl} target="_blank" rel="noreferrer" className="flex min-h-11 items-center justify-center rounded-xl border border-slate-300 px-4 text-sm font-semibold text-slate-800">
              Add more photos
            </a>
          ) : null}
          <button type="button" className="min-h-11 text-sm font-medium text-slate-600 underline" onClick={() => setDone(false)}>
            Edit my answers
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-slate-100 px-4 pb-28 pt-6">
      <div className="mx-auto max-w-lg">
        <header className="mb-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{AGENCY}</p>
          <p className="mt-1 text-sm text-slate-600" data-progress>{prog.label}</p>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-200">
            <div className="h-full bg-slate-900" style={{ width: `${prog.pct}%` }} />
          </div>
          <h1 className="mt-4 text-xl font-bold text-slate-900">Section {index + 1} of {steps.length} · {step.title}</h1>
          <p className="mt-1 text-sm text-slate-600">{step.blurb}</p>
          {savedAt ? <p className="mt-1 text-xs text-emerald-700">{savedAt}</p> : null}
        </header>
        {submittedBefore ? (
          <div className="mb-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-900">
            You have already sent this in. Change anything you like and submit again; we see the update.
          </div>
        ) : null}
        {submittedBefore && only !== 'ghl' ? (
          <div className="mb-3">
            <DriveThankYou token={token} firstName={firstName(answers.owner_name)} business={clientName} />
          </div>
        ) : null}
        {notice ? <p className="mb-3 text-sm text-emerald-700">{notice}</p> : null}
        {error ? <p className="mb-3 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p> : null}
        <div className="space-y-3">
          {visible.map((field) => (
            <IntakeQuestion
              key={field.key}
              field={field}
              answers={answers}
              files={uploads}
              invalid={missing.includes(field.key)}
              bookingUrl={bookingUrl}
              onChange={change}
              onUpload={onUpload}
            />
          ))}
        </div>
      </div>
      <div className="fixed inset-x-0 bottom-0 border-t border-slate-200 bg-white px-4 py-3">
        <div className="mx-auto flex max-w-lg gap-2">
          <button type="button" className="min-h-11 flex-1 rounded-xl border border-slate-300 text-sm font-semibold text-slate-700" disabled={index === 0 || saving} onClick={() => go(index - 1)}>
            Back
          </button>
          <button type="button" className="min-h-11 flex-1 rounded-xl border border-slate-300 text-sm font-semibold text-slate-700" disabled={saving} onClick={() => go(index, { submit: false }).then(() => setNotice('Saved. This link brings you back to the first question that still needs an answer.'))}>
            Save for later
          </button>
          <button type="button" className="min-h-11 flex-[1.4] rounded-xl bg-slate-900 text-sm font-semibold text-white" disabled={saving} onClick={() => go(index + 1, { submit: index === steps.length - 1 })}>
            {saving ? 'Saving…' : index === steps.length - 1 ? 'Send it in' : 'Continue'}
          </button>
        </div>
      </div>
    </div>
  )
}
