// Cross-client list of access requests that have sat for more than 48 hours.
// Computed here from the step timestamps, so it cannot go stale. Renders
// nothing when there is nothing overdue, and nothing when the table has not
// been created yet.

import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabaseClient'
import { overdueAccessItems } from '../lib/accessTracker'
import { Badge, Card } from './ui'

function missingTable(error) {
  const message = String(error?.message || error || '')
  return /client_access|schema cache|does not exist/i.test(message)
}

function statusWord(status) {
  return status === 'invite_sent' ? 'invite sent' : 'requested'
}

function waitText(hours) {
  if (hours == null) return ''
  if (hours < 72) return `${hours} hours`
  const days = Math.floor(hours / 24)
  return `${days} day${days === 1 ? '' : 's'}`
}

export default function OverdueAccessList() {
  const [items, setItems] = useState([])
  const [ready, setReady] = useState(false)

  useEffect(() => {
    let cancelled = false
    supabase
      .from('client_access')
      .select('client_id, platform, status, requested_at, invite_sent_at, updated_at, owner_name, clients(name, archived)')
      .in('status', ['requested', 'invite_sent'])
      .then(({ data, error }) => {
        if (cancelled) return
        if (error) {
          setReady(true)
          if (!missingTable(error)) setItems([])
          return
        }
        setItems(overdueAccessItems(data || []))
        setReady(true)
      })
    return () => {
      cancelled = true
    }
  }, [])

  if (!ready || items.length === 0) return null

  return (
    <Card padding="lg" className="mb-6 md:mb-8" data-overdue-access>
      <div className="mb-3 flex items-center gap-2">
        <h2 className="text-sm font-semibold tracking-tight text-slate-900">Overdue access</h2>
        <Badge tone="warning">{items.length}</Badge>
      </div>
      <ul className="space-y-1">
        {items.map((item) => (
          <li key={item.key}>
            <Link
              to={`/client/${item.clientId}#access-tracker`}
              className="flex items-baseline justify-between gap-3 rounded-lg px-2 py-1.5 -mx-2 text-sm hover:bg-slate-50"
            >
              <span className="min-w-0 truncate text-slate-800">
                {item.clientName}
                <span className="text-slate-500">
                  {' '}
                  · {item.label} · {statusWord(item.status)}
                  {item.owner ? ` · ${item.owner}` : ''}
                </span>
              </span>
              <span className="shrink-0 text-xs font-medium text-amber-800">{waitText(item.hours)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  )
}
