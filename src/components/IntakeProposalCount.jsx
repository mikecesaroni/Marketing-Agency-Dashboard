// How many intake drafts are waiting, across clients. Renders nothing when
// the queue is empty, and nothing when the table has not been created yet.

import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabaseClient'
import { Badge, Card } from './ui'

function missingTable(error) {
  const message = String(error?.message || error || '')
  return /intake_proposals|schema cache|does not exist/i.test(message)
}

export default function IntakeProposalCount() {
  const [groups, setGroups] = useState([])
  const [ready, setReady] = useState(false)

  useEffect(() => {
    let cancelled = false
    supabase
      .from('intake_proposals')
      .select('client_id, clients(name)')
      .eq('status', 'waiting')
      .then(({ data, error }) => {
        if (cancelled) return
        if (error) {
          setReady(true)
          if (!missingTable(error)) setGroups([])
          return
        }
        const byClient = new Map()
        for (const row of data || []) {
          const current = byClient.get(row.client_id) || { clientId: row.client_id, name: row.clients?.name || 'A client', count: 0 }
          current.count += 1
          byClient.set(row.client_id, current)
        }
        setGroups([...byClient.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)))
        setReady(true)
      })
    return () => {
      cancelled = true
    }
  }, [])

  const total = groups.reduce((sum, group) => sum + group.count, 0)
  if (!ready || total === 0) return null

  return (
    <Card padding="lg" className="mb-6 md:mb-8" data-intake-proposal-count={total}>
      <div className="mb-3 flex items-center gap-2">
        <h2 className="text-sm font-semibold tracking-tight text-slate-900">Intake drafts waiting</h2>
        <Badge tone="warning">{total}</Badge>
      </div>
      <ul className="space-y-1">
        {groups.map((group) => (
          <li key={group.clientId}>
            <Link to={`/client/${group.clientId}#call-sheet`} className="flex items-baseline justify-between gap-3 rounded-lg px-2 py-1.5 -mx-2 text-sm hover:bg-slate-50">
              <span className="min-w-0 truncate text-slate-800">{group.name}</span>
              <span className="shrink-0 text-xs font-medium text-amber-800">{group.count}</span>
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  )
}
