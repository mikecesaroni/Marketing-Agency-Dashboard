// One row per platform, next to the call sheet.
//
// Status saves at once. A note, owner or account id saves when the field is
// left. The database stamps each step. Overdue is worked out from that stamp
// and the clock, so a row that sits still turns overdue on its own.

import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabaseClient'
import { Badge, Card } from './ui'
import {
  ACCESS_PLATFORMS,
  ACCESS_STATUSES,
  accessBoard,
  accessOverdue,
  accessWaitHours,
  accessWriteRow,
  requiredAccessPlatforms,
} from '../lib/accessTracker'

function missingTable(error) {
  const message = String(error?.message || error || '')
  return /client_access|schema cache|does not exist/i.test(message)
}

function stampText(iso) {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
}

function waitText(hours) {
  if (hours == null || hours < 48) return ''
  if (hours < 72) return `${hours} hours`
  return `${Math.floor(hours / 24)} days`
}

export default function AccessTrackerPanel({ client, intake, answers, onRows }) {
  const [rows, setRows] = useState(() => accessBoard([]))
  const [schemaMissing, setSchemaMissing] = useState(false)
  const [error, setError] = useState('')
  const [loaded, setLoaded] = useState(false)

  const load = useCallback(async () => {
    if (!client?.id) return
    const { data, error: readError } = await supabase.from('client_access').select('*').eq('client_id', client.id)
    if (readError && missingTable(readError)) {
      setSchemaMissing(true)
      setLoaded(true)
      onRows?.(null)
      return
    }
    if (readError) {
      setError(readError.message)
      setLoaded(true)
      return
    }
    setSchemaMissing(false)
    setRows(accessBoard(data || []))
    setLoaded(true)
    onRows?.(data || [])
  }, [client?.id, onRows])

  useEffect(() => {
    load()
  }, [load])

  const required = useMemo(
    () => new Set(requiredAccessPlatforms(client, { answers: answers || {}, intake: intake || {} })),
    [client, answers, intake]
  )

  const persist = async (row) => {
    const filled = Boolean(row?.id) || (row?.status && row.status !== 'not_started') || String(row?.owner_name || '').trim() || String(row?.account_ref || '').trim() || String(row?.note || '').trim()
    if (!filled) return
    setError('')
    let write
    try {
      write = accessWriteRow(client.id, row)
    } catch (err) {
      setError(err.message)
      return
    }
    const saved = await supabase.from('client_access').upsert(write, { onConflict: 'client_id,platform' }).select('id').single()
    if (saved.error) {
      if (missingTable(saved.error)) {
        setSchemaMissing(true)
        onRows?.(null)
        return
      }
      setError(saved.error.message)
      return
    }
    const { data } = await supabase.from('client_access').select('*').eq('client_id', client.id)
    if (data) {
      setRows(accessBoard(data))
      onRows?.(data)
    }
  }

  const change = (platform, patch, save) => {
    const current = rows.find((row) => row.platform === platform) || { platform, status: 'not_started' }
    const next = { ...current, ...patch }
    try {
      accessWriteRow(client.id, next)
    } catch (err) {
      setError(err.message)
      return
    }
    setError('')
    setRows((list) => list.map((row) => (row.platform === platform ? next : row)))
    if (save) persist(next)
  }

  return (
    <Card padding="none" className="mb-6 scroll-mt-28 p-4 md:mb-8 md:scroll-mt-32 md:p-6" data-access-tracker id="access-tracker">
      <h2 className="text-lg font-semibold tracking-tight text-slate-900">Access tracker</h2>
      <p className="mt-0.5 text-xs text-slate-500">
        One row per platform. A request or an invite that has not moved for more than 48 hours is overdue. Write where a credential lives, never the password or the code.
      </p>

      {schemaMissing && (
        <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-2 text-sm text-amber-900">
          The access tracker is not in the database yet. Run <span className="font-mono text-xs">supabase/access-tracker.sql</span> in the Supabase SQL editor, then reload.
        </p>
      )}
      {error && <p className="mt-3 rounded-lg border border-red-200 bg-red-50 p-2 text-sm text-red-700">{error}</p>}

      {loaded && !schemaMissing && (
        <ul className="mt-4 divide-y divide-slate-200">
          {ACCESS_PLATFORMS.map((platform) => {
            const row = rows.find((item) => item.platform === platform.key) || { platform: platform.key, status: 'not_started' }
            const overdue = accessOverdue(row)
            const hours = accessWaitHours(row)
            const needed = required.has(platform.key)
            const stamps = [
              row.requested_at ? `Requested ${stampText(row.requested_at)}` : '',
              row.invite_sent_at ? `Invite sent ${stampText(row.invite_sent_at)}` : '',
              row.accepted_at ? `Accepted ${stampText(row.accepted_at)}` : '',
              row.verified_at ? `Verified ${stampText(row.verified_at)}` : '',
            ].filter(Boolean)
            return (
              <li key={platform.key} className="py-3" data-platform={platform.key}>
                <div className="flex flex-wrap items-baseline gap-2">
                  <h3 className="text-sm font-semibold text-slate-900">{platform.label}</h3>
                  <span className="text-xs text-slate-500">{platform.covers}</span>
                  {needed ? <Badge tone="info">Required</Badge> : <span className="text-[11px] text-slate-400">Not required for launch</span>}
                  {overdue && (
                    <Badge tone="warning" data-overdue={platform.key}>
                      Overdue {waitText(hours)}
                    </Badge>
                  )}
                </div>
                <div className="mt-2 grid gap-2 md:grid-cols-4">
                  <label className="block text-xs text-slate-600">
                    Status
                    <select
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2 py-1 text-sm"
                      value={row.status || 'not_started'}
                      aria-label={`${platform.label} status`}
                      onChange={(event) => change(platform.key, { status: event.target.value }, true)}
                    >
                      {ACCESS_STATUSES.map((status) => (
                        <option key={status.key} value={status.key}>
                          {status.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block text-xs text-slate-600">
                    Who owns it
                    <input
                      className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1 text-sm"
                      value={row.owner_name || ''}
                      placeholder="Someone on our side"
                      aria-label={`${platform.label} owner`}
                      onChange={(event) => change(platform.key, { owner_name: event.target.value }, false)}
                      onBlur={() => persist(rows.find((item) => item.platform === platform.key) || row)}
                    />
                  </label>
                  <label className="block text-xs text-slate-600 md:col-span-2">
                    Account or id
                    <input
                      className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1 text-sm"
                      value={row.account_ref || ''}
                      placeholder="Ad account id, customer id, domain"
                      aria-label={`${platform.label} account id`}
                      onChange={(event) => change(platform.key, { account_ref: event.target.value }, false)}
                      onBlur={() => persist(rows.find((item) => item.platform === platform.key) || row)}
                    />
                  </label>
                </div>
                <label className="mt-2 block text-xs text-slate-600">
                  Note
                  <input
                    className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1 text-sm"
                    value={row.note || ''}
                    placeholder='Where it lives, such as "credential is in the password manager"'
                    aria-label={`${platform.label} note`}
                    onChange={(event) => change(platform.key, { note: event.target.value }, false)}
                    onBlur={() => persist(rows.find((item) => item.platform === platform.key) || row)}
                  />
                </label>
                {stamps.length > 0 && <p className="mt-1 text-[11px] text-slate-500">{stamps.join(' · ')}</p>}
              </li>
            )
          })}
        </ul>
      )}
    </Card>
  )
}
