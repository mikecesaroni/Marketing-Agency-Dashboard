import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabaseClient'
import { Button, Card, Field, Input } from './ui'

const LOCATION = /^[A-Za-z0-9]{8,40}$/

/**
 * Admin only. Saves a client's HighLevel location id and private integration
 * token through ghl_location_token_set. The token box is write-only: nothing
 * here reads the token back or puts it on the page after a save.
 */
export default function GhlLocationTokenPanel({ clientId }) {
  const [locationId, setLocationId] = useState('')
  const [draft, setDraft] = useState('')
  const [status, setStatus] = useState(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)

  const loadStatus = async (id) => {
    setLoading(true)
    const { data, error: err } = await supabase.rpc('ghl_location_token_status', { p_client_id: id })
    setLoading(false)
    if (err) {
      if (/ghl_location_token_status|schema cache|does not exist/i.test(err.message || '')) {
        setStatus({ missing: true })
        return
      }
      setError(err.message)
      return
    }
    const row = data || { token_set: false }
    setStatus(row)
    if (row.location_id) setLocationId(row.location_id)
  }

  useEffect(() => {
    if (!clientId) return undefined
    let live = true
    supabase.rpc('ghl_location_token_status', { p_client_id: clientId }).then(({ data, error: err }) => {
      if (!live) return
      setLoading(false)
      if (err) {
        if (/ghl_location_token_status|schema cache|does not exist/i.test(err.message || '')) {
          setStatus({ missing: true })
          return
        }
        setError(err.message)
        return
      }
      const row = data || { token_set: false }
      setStatus(row)
      if (row.location_id) setLocationId(row.location_id)
    })
    return () => {
      live = false
    }
  }, [clientId])

  const save = async (event) => {
    event.preventDefault()
    setError('')
    setSaved(false)
    const location = locationId.trim()
    const token = draft.trim()
    if (!LOCATION.test(location)) {
      setError('The location id is the sub-account id from HighLevel, 8 to 40 letters and numbers.')
      return
    }
    if (token.length < 20 || /\s/.test(token)) {
      setError('Paste the private integration token. It is not shown again after you save.')
      return
    }
    setSaving(true)
    const { data, error: err } = await supabase.rpc('ghl_location_token_set', {
      p_client_id: clientId,
      p_location_id: location,
      p_token: token,
    })
    setSaving(false)
    if (err) {
      setError(err.message)
      return
    }
    if (!data?.saved) {
      setError('That did not save.')
      return
    }
    setDraft('')
    setSaved(true)
    await loadStatus(clientId)
  }

  const setAt = status?.updated_at ? new Date(status.updated_at) : null
  const when = setAt && !Number.isNaN(setAt.getTime())
    ? setAt.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })
    : ''

  return (
    <Card id="ghl-token" padding="lg" className="mb-6 scroll-mt-28 md:mb-8 md:scroll-mt-32">
      <h2 className="text-lg font-bold text-slate-900 md:text-xl">HighLevel location token</h2>
      <p className="mt-1 max-w-2xl text-sm text-slate-600">
        The sub-account id and a private integration token, for the call sync when the agency token cannot read that location. The token is write-only.
      </p>
      {loading ? (
        <p className="mt-3 text-sm text-slate-500">Checking whether a token is saved…</p>
      ) : status?.missing ? (
        <p className="mt-3 text-sm text-slate-500">Run supabase/call-leads.sql again so this page can say whether a token is saved. Saving still uses the existing function.</p>
      ) : status?.token_set ? (
        <p className="mt-3 text-sm text-slate-700" data-ghl-token-set>
          A token is saved{when ? ` · ${when}` : ''}. The token is not shown. Paste a new one to replace it.
        </p>
      ) : (
        <p className="mt-3 text-sm text-slate-700" data-ghl-token-set>No token saved yet.</p>
      )}
      {saved && <p className="mt-2 text-sm text-green-700">Saved. The token was not kept on this page.</p>}
      <form onSubmit={save} className="mt-4 grid max-w-xl gap-3" autoComplete="off">
        <Field label="Location id" htmlFor="ghl-location-id" hint="The sub-account id from HighLevel.">
          <Input id="ghl-location-id" value={locationId} onChange={(e) => setLocationId(e.target.value)} autoComplete="off" spellCheck={false} />
        </Field>
        <Field label="Private integration token" htmlFor="ghl-location-token" hint="Write-only. After you save, this page only says that a token is set, and when.">
          <Input id="ghl-location-token" type="password" value={draft} onChange={(e) => setDraft(e.target.value)} autoComplete="new-password" spellCheck={false} />
        </Field>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div>
          <Button type="submit" variant="dark" disabled={saving}>{saving ? 'Saving…' : 'Save token'}</Button>
        </div>
      </form>
    </Card>
  )
}
