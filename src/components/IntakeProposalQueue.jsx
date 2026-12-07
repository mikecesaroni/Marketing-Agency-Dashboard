// Drafts a Bot filed for this client. Accept copies one into the call sheet
// as confirmed. Reject drops it. The Bot never writes the call sheet itself.

import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../lib/supabaseClient'
import { addLandingPage } from '../lib/landingPagesStore'
import { whoAmI } from '../lib/completeStep'
import { Badge, Button, Card } from './ui'
import {
  QUESTIONS,
  SECRET_MESSAGE,
  applyProposal,
  blankState,
  buildSheetRow,
  contactRows,
  contactsFromRows,
  einLast4,
  sheetFromRow,
  sheetWriteKeys,
  text,
} from '../lib/callSheet'

const OFFER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function missingTable(error) {
  const message = String(error?.message || error || '')
  return /intake_proposals|schema cache|does not exist/i.test(message)
}

function changedPatch(next, prev, keys) {
  const patch = {}
  for (const key of keys) {
    let a = next?.[key] ?? null
    let b = prev?.[key] ?? null
    if (typeof a === 'string') a = a.trim() || null
    if (typeof b === 'string') b = b.trim() || null
    if (a === b) continue
    if (String(a ?? '') === String(b ?? '') && typeof a !== 'boolean' && typeof b !== 'boolean') continue
    patch[key] = a
  }
  return patch
}

function newId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID()
  return '00000000-0000-4000-8000-000000000000'
}

function questionPrompt(row) {
  const n = Number(row.question_number)
  return QUESTIONS.find((question) => question.n === n)?.prompt || row.field || 'Draft'
}

function preview(row) {
  const value = row.value
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    if (row.question_number === 20 || row.field === 'ein') return `····${einLast4(value.ein || '')}`
    if (text(value.name) && (row.field === 'offer' || row.question_number === 56)) return text(value.name)
    return Object.entries(value)
      .map(([key, item]) => `${key}: ${item === true ? 'yes' : item === false ? 'no' : text(item)}`)
      .join(' · ')
  }
  const raw = text(value)
  if (/^\d{2}-?\d{7}$/.test(raw.replace(/\s/g, ''))) return `····${einLast4(raw)}`
  return raw
}

export default function IntakeProposalQueue({ client, onChanged }) {
  const [rows, setRows] = useState([])
  const [missing, setMissing] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')

  const load = useCallback(async () => {
    if (!client?.id) return
    const { data, error: readError } = await supabase
      .from('intake_proposals')
      .select('id, question_number, field, value, source, note, bot, created_at, status')
      .eq('client_id', client.id)
      .eq('status', 'waiting')
      .order('created_at', { ascending: true })
    if (readError) {
      if (missingTable(readError)) setMissing(true)
      else setError(readError.message)
      setRows([])
      return
    }
    setMissing(false)
    setRows(data || [])
  }, [client?.id])

  useEffect(() => {
    load()
  }, [load])

  const decide = async (row, status) => {
    setBusy(row.id)
    setError('')
    try {
      if (status === 'accepted') await copyIn(client.id, row)
      const by = await whoAmI().catch(() => '')
      const saved = await supabase
        .from('intake_proposals')
        .update({ status, decided_at: new Date().toISOString(), decided_by: by || null })
        .eq('id', row.id)
        .eq('status', 'waiting')
        .select('id')
      if (saved.error) throw saved.error
      if (!saved.data?.length) throw new Error('Someone already decided that draft.')
      await load()
      onChanged?.()
    } catch (err) {
      setError(err.code === 'secret' ? SECRET_MESSAGE : err.message)
    } finally {
      setBusy('')
    }
  }

  if (missing) {
    return (
      <Card padding="lg" className="mb-4" data-intake-proposals>
        <p className="text-sm text-amber-800">The intake draft queue is not in this database yet. Run supabase/intake-proposals.sql in the SQL editor.</p>
      </Card>
    )
  }

  return (
    <Card padding="lg" className="mb-4" data-intake-proposals>
      <div className="mb-2 flex items-center gap-2">
        <h2 className="text-sm font-semibold tracking-tight text-slate-900">Intake drafts</h2>
        {rows.length > 0 && <Badge tone="warning">{rows.length}</Badge>}
      </div>
      <p className="text-xs text-slate-500">A Bot filed these. Accept copies one onto the call sheet as confirmed. Reject drops it. Nothing is written until you accept.</p>
      {error && <p className="mt-2 text-sm text-red-700">{error}</p>}
      {rows.length === 0 ? (
        <p className="mt-3 text-sm text-slate-500">No drafts waiting.</p>
      ) : (
        <ul className="mt-3 space-y-2">
          {rows.map((row) => (
            <li key={row.id} className="rounded-lg border border-slate-200 p-3" data-intake-proposal={row.id}>
              <p className="text-sm font-medium text-slate-900">
                {row.question_number ? `${row.question_number}. ` : ''}
                {questionPrompt(row)}
              </p>
              <p className="mt-1 whitespace-pre-wrap text-sm text-slate-800">{preview(row)}</p>
              <p className="mt-1 text-[11px] text-slate-500">
                {row.bot || 'A Bot'}
                {row.source ? ` · ${row.source}` : ''}
                {row.note ? ` · ${row.note}` : ''}
              </p>
              <div className="mt-2 flex gap-2">
                <Button size="sm" disabled={busy === row.id} onClick={() => decide(row, 'accepted')} data-accept-proposal>
                  {busy === row.id ? 'Saving…' : 'Accept'}
                </Button>
                <Button size="sm" variant="outline" disabled={busy === row.id} onClick={() => decide(row, 'rejected')} data-reject-proposal>
                  Reject
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}

async function copyIn(clientId, proposal) {
  const [sheetRes, contactRes, offerRes, ghlRes, pageRes, intakeRes] = await Promise.all([
    supabase.from('client_call_sheet').select('*').eq('client_id', clientId).maybeSingle(),
    supabase.from('client_contacts').select('*').eq('client_id', clientId),
    supabase.from('client_offers').select('*').eq('client_id', clientId),
    supabase.from('ghl_setup').select('*').eq('client_id', clientId).maybeSingle(),
    supabase.from('landing_pages').select('id, url').eq('client_id', clientId),
    supabase.from('onboarding_intake').select('*').eq('client_id', clientId).maybeSingle(),
  ])
  for (const res of [sheetRes, contactRes, offerRes, intakeRes]) {
    if (res.error) throw res.error
  }
  const before = {
    ...blankState(),
    sheet: sheetFromRow(sheetRes.data),
    contacts: contactsFromRows(contactRes.data),
    offers: offerRes.data || [],
    ghl: ghlRes.error ? {} : ghlRes.data || {},
    intake: intakeRes.data || {},
    landingPages: pageRes.error ? [] : pageRes.data || [],
  }
  const { state: next, landingUrl } = applyProposal(before, proposal)
  const row = buildSheetRow(clientId, next.sheet)
  const sheetWrite = await supabase.from('client_call_sheet').upsert(row, { onConflict: 'client_id' })
  if (sheetWrite.error) throw sheetWrite.error
  const contacts = contactRows(clientId, next.contacts)
  if (contacts.length) {
    const contactWrite = await supabase.from('client_contacts').upsert(contacts, { onConflict: 'client_id,role' })
    if (contactWrite.error) throw contactWrite.error
  }
  const keys = sheetWriteKeys()
  const intakePatch = changedPatch(next.intake, before.intake, keys.intake)
  if (Object.keys(intakePatch).length) {
    const write = before.intake?.id
      ? await supabase.from('onboarding_intake').update(intakePatch).eq('id', before.intake.id)
      : await supabase.from('onboarding_intake').insert({ client_id: clientId, ...intakePatch })
    if (write.error) throw write.error
  }
  const ghlPatch = changedPatch(next.ghl, before.ghl, keys.ghl)
  if (Object.keys(ghlPatch).length) {
    const write = before.ghl?.id
      ? await supabase.from('ghl_setup').update({ ...ghlPatch, updated_at: new Date().toISOString() }).eq('id', before.ghl.id)
      : await supabase.from('ghl_setup').insert({ client_id: clientId, ...ghlPatch })
    if (write.error) throw write.error
  }
  const added = (next.offers || []).filter((offer) => text(offer.name) && !(before.offers || []).some((old) => old.id && old.id === offer.id))
  for (const offer of added) {
    const id = OFFER_ID.test(offer.id || '') ? offer.id : newId()
    const offerWrite = await supabase.from('client_offers').insert({
      id,
      client_id: clientId,
      kind: offer.kind || 'special',
      name: text(offer.name),
      terms: text(offer.terms),
      starts_on: text(offer.starts_on) || null,
      ends_on: text(offer.ends_on) || null,
      ok_to_advertise: offer.ok_to_advertise === true,
      price: text(offer.price),
      includes: text(offer.includes),
    })
    if (offerWrite.error) throw offerWrite.error
  }
  if (landingUrl && !(before.landingPages || []).some((page) => text(page.url) === landingUrl)) {
    await addLandingPage(clientId, { url: landingUrl, purpose: 'meta', label: '' })
  }
}
