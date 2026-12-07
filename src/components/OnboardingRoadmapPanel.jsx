// The onboarding roadmap on a client's page.
//
// Created by the database when the signup form is first submitted. Clients
// who already had a form in, and anyone the trigger missed, get a button.
// Pressing it again does nothing if a roadmap is already there. Status is
// the task board's four. The milestone is the line a client update can use
// when the step is done.

import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../lib/supabaseClient'
import { readMe } from '../lib/tasksData'
import { copyText } from '../lib/intakeSummary'
import { Badge, Button, Card } from './ui'
import { ONBOARDING_STATUSES, onboardingRoadmapNote, onboardingStepsFor } from '../lib/onboardingRoadmap'

function missingTable(error) {
  const message = String(error?.message || error || '')
  return /client_onboarding_roadmaps|client_onboarding_steps|schema cache|does not exist|create_onboarding_roadmap/i.test(message)
}

function ownersOf(step) {
  if (Array.isArray(step?.owners)) return step.owners.filter(Boolean)
  if (Array.isArray(step?.owner)) return step.owner.filter(Boolean)
  return []
}

export default function OnboardingRoadmapPanel({ client, intake, answers }) {
  const [roadmap, setRoadmap] = useState(null)
  const [steps, setSteps] = useState([])
  const [schemaMissing, setSchemaMissing] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState('')
  const [creating, setCreating] = useState(false)
  const [copied, setCopied] = useState('')

  const load = useCallback(async () => {
    if (!client?.id) return
    const [head, body] = await Promise.all([
      supabase.from('client_onboarding_roadmaps').select('id, source, created_at, created_by').eq('client_id', client.id).maybeSingle(),
      supabase.from('client_onboarding_steps').select('id, step_key, title, owners, status, milestone_label, sort_order, completed_at').eq('client_id', client.id).order('sort_order'),
    ])
    const readError = head.error || body.error
    if (readError && missingTable(readError)) {
      setSchemaMissing(true)
      setLoaded(true)
      return
    }
    if (readError) {
      setError(readError.message)
      setLoaded(true)
      return
    }
    setSchemaMissing(false)
    setRoadmap(head.data || null)
    setSteps(body.data || [])
    setLoaded(true)
  }, [client?.id])

  useEffect(() => {
    load()
  }, [load])

  const preview = onboardingStepsFor(client, { answers: answers || {}, intake: intake || {} })
  const hasRoadmap = Boolean(roadmap) || steps.length > 0

  const create = async () => {
    setError('')
    setCreating(true)
    try {
      const { data, error: rpcError } = await supabase.rpc('create_onboarding_roadmap', {
        p_client_id: client.id,
        p_source: 'staff',
        p_by: readMe() || null,
      })
      if (rpcError) {
        if (missingTable(rpcError)) setSchemaMissing(true)
        else setError(rpcError.message)
        return
      }
      if (data && data.created === false && data.reason && data.reason !== 'already exists') {
        setError('The roadmap was not created.')
      }
      await load()
    } finally {
      setCreating(false)
    }
  }

  const setStatus = async (step, status) => {
    setError('')
    setSteps((list) => list.map((row) => (row.id === step.id ? { ...row, status } : row)))
    const { error: writeError } = await supabase.from('client_onboarding_steps').update({ status }).eq('id', step.id).eq('client_id', client.id)
    if (writeError) {
      setError(writeError.message)
      await load()
    }
  }

  const copyMilestone = async (step) => {
    const ok = await copyText(step.milestone_label)
    setCopied(ok ? step.step_key : '')
    if (ok) setTimeout(() => setCopied(''), 2000)
  }

  return (
    <Card padding="none" className="mb-6 scroll-mt-28 p-4 md:mb-8 md:scroll-mt-32 md:p-6" id="onboarding-roadmap" data-onboarding-roadmap>
      <h2 className="text-lg font-semibold tracking-tight text-slate-900">Onboarding roadmap</h2>
      <p className="mt-0.5 text-xs text-slate-500">
        One step per team, made once when the signup form comes in. The milestone is the line a client update can use when the step is done.
      </p>

      {schemaMissing && (
        <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-2 text-sm text-amber-900">
          The onboarding roadmap is not in the database yet. Run <span className="font-mono text-xs">supabase/onboarding-roadmap.sql</span> in the Supabase SQL editor, then reload.
        </p>
      )}
      {error && <p className="mt-3 rounded-lg border border-red-200 bg-red-50 p-2 text-sm text-red-700">{error}</p>}

      {loaded && !schemaMissing && !hasRoadmap && (
        <div className="mt-4">
          <p className="text-sm text-slate-700">{onboardingRoadmapNote(client, intake)}</p>
          <ul className="mt-3 space-y-2">
            {preview.map((step) => (
              <li key={step.key} className="text-sm text-slate-800" data-preview-step={step.key}>
                <span className="font-medium">{step.title}</span>
                <span className="text-slate-500"> · {step.owners.join(', ')} · {step.milestone}</span>
              </li>
            ))}
          </ul>
          <Button className="mt-4" variant="dark" onClick={create} disabled={creating} data-create-onboarding-roadmap>
            {creating ? 'Creating…' : 'Create onboarding roadmap'}
          </Button>
        </div>
      )}

      {loaded && !schemaMissing && hasRoadmap && (
        <ul className="mt-4 divide-y divide-slate-200">
          {steps.map((step) => {
            const done = step.status === 'done'
            return (
              <li key={step.id || step.step_key} className="py-3" data-onboarding-step={step.step_key}>
                <div className="flex flex-wrap items-baseline gap-2">
                  <h3 className="text-sm font-semibold text-slate-900">{step.title}</h3>
                  {done && <Badge tone="success">Done</Badge>}
                </div>
                <p className="mt-0.5 text-xs text-slate-500">Owner: {ownersOf(step).join(', ') || 'Unassigned'}</p>
                <div className="mt-2 flex flex-wrap items-end gap-3">
                  <label className="block text-xs text-slate-600">
                    Status
                    <select
                      className="mt-1 rounded-lg border border-slate-300 bg-white px-2 py-1 text-sm"
                      value={ONBOARDING_STATUSES.some((item) => item.key === step.status) ? step.status : 'todo'}
                      aria-label={`${step.title} status`}
                      onChange={(event) => setStatus(step, event.target.value)}
                    >
                      {ONBOARDING_STATUSES.map((status) => (
                        <option key={status.key} value={status.key}>
                          {status.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <p className="text-sm text-slate-700">
                    Client update: <span className="font-medium">{step.milestone_label}</span>
                  </p>
                  {done && (
                    <Button variant="outline" size="sm" onClick={() => copyMilestone(step)}>
                      {copied === step.step_key ? 'Copied' : 'Copy client update'}
                    </Button>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </Card>
  )
}
