import { useEffect, useState } from 'react'
import { Button, Card } from './ui'
import { DRIVE_CLIENT_MESSAGE, VIEW_ONLY_WARNING } from '../../supabase/functions/_shared/driveFolders.js'
import { driveFolderStatus, previewDriveBackfill, runDriveBackfill, setDriveParent, setDriveSharing } from '../lib/driveFolderClient'

// Team page: where new client folders are made. The parent id is pasted
// here. It is not stored in the repo. Sending the client message is off.

function Backfill({ compact = false }) {
  const [count, setCount] = useState(null)
  const [sample, setSample] = useState([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [report, setReport] = useState('')

  const preview = async () => {
    setBusy(true)
    setError('')
    setReport('')
    try {
      const data = await previewDriveBackfill()
      setCount(Number(data.count) || 0)
      setSample(data.sample || [])
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  const run = async () => {
    setBusy(true)
    setError('')
    let created = 0
    let failed = 0
    let guard = 0
    try {
      let remaining = 1
      while (remaining > 0 && guard < 40) {
        guard += 1
        const data = await runDriveBackfill()
        created += Number(data.created) || 0
        failed += Number(data.failed) || 0
        remaining = Number(data.remaining) || 0
        setReport(`${created} made${failed ? `, ${failed} failed` : ''}. ${remaining} still without a folder.`)
        if (!data.created && !data.failed && !data.skipped) break
      }
      setCount(null)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={compact ? '' : 'mt-4 border-t border-slate-200 pt-4'} data-drive-backfill>
      <p className="text-sm font-medium text-slate-900">Create Drive folders for clients without one</p>
      <p className="mt-1 text-xs text-slate-500">Counts first. A client who already has a link is skipped. Nothing is overwritten.</p>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={preview}>
          {busy && count === null ? 'Counting…' : 'Count clients without a folder'}
        </Button>
        {count !== null && count > 0 && (
          <Button type="button" size="sm" variant="dark" disabled={busy} onClick={run}>
            {busy ? 'Creating…' : `Create ${count}`}
          </Button>
        )}
      </div>
      {count === 0 && <p className="mt-2 text-xs text-slate-600">Every client already has a folder.</p>}
      {count > 0 && sample.length > 0 && <p className="mt-2 text-xs text-slate-600">{sample.join(', ')}{count > sample.length ? ` and ${count - sample.length} more` : ''}</p>}
      {report && <p className="mt-2 text-xs text-slate-700">{report}</p>}
      {error && <p className="mt-2 text-xs text-red-700">{error}</p>}
    </div>
  )
}

export function DriveBackfill() {
  return (
    <Card padding="md">
      <Backfill compact />
    </Card>
  )
}

export default function DriveFolderSettings() {
  const [status, setStatus] = useState(null)
  const [folderId, setFolderId] = useState('')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const load = async () => {
    setError('')
    try {
      const data = await driveFolderStatus()
      setStatus(data)
      setFolderId(data.parent_folder_id || '')
    } catch (err) {
      setError(err.message)
    }
  }

  useEffect(() => {
    load()
  }, [])

  const saveParent = async () => {
    setBusy('parent')
    setError('')
    setNotice('')
    try {
      await setDriveParent(folderId.trim())
      setNotice(folderId.trim() ? 'Parent folder saved.' : 'Parent folder cleared.')
      await load()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy('')
    }
  }

  const saveSharing = async (sharing) => {
    setBusy('sharing')
    setError('')
    setNotice('')
    try {
      const data = await setDriveSharing(sharing)
      setNotice(data.note || 'Saved.')
      await load()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy('')
    }
  }

  const sharing = status?.link_sharing === 'view' ? 'view' : 'edit'

  return (
    <Card padding="lg" className="mb-8" data-drive-folder-settings>
      <h2 className="text-lg font-semibold text-slate-900">Client Drive folders</h2>
      <p className="mt-1 text-sm text-slate-600">
        When a client sends in the form, a folder named after the business is made under the parent you paste here, with Logos, Job Photos, Videos and Docs inside it. Share that parent with the service account as Editor first.
        {status?.service_account ? ` The account is ${status.service_account}.` : ' The account address shows here once the function is deployed.'}
      </p>
      <p className="mt-2 text-sm text-slate-600">
        The parent is WCM Client Media. Paste its folder id. It is not saved until you paste it here. If Drive says the service account has no storage, put that parent in a Shared Drive and add the account as a Content manager.
      </p>
      <label className="mt-3 block text-xs font-medium text-slate-700">
        Parent folder id
        <input
          value={folderId}
          onChange={(e) => setFolderId(e.target.value)}
          placeholder="From the Drive link, the id after /folders/"
          className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          data-drive-parent-id
        />
      </label>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" disabled={busy === 'parent'} onClick={saveParent}>
          {busy === 'parent' ? 'Saving…' : 'Save parent folder'}
        </Button>
        {status?.parent_folder_name && <span className="text-xs text-slate-600">{status.parent_folder_name}</span>}
        {status?.parent_folder_id && (
          <span className={`text-xs ${status.parent_visible ? 'text-emerald-700' : 'text-amber-700'}`}>
            {status.parent_visible ? 'The service account can see it.' : status.parent_error || 'The service account cannot see it yet.'}
          </span>
        )}
      </div>

      <fieldset className="mt-4" data-drive-sharing>
        <legend className="text-sm font-medium text-slate-900">Anyone with the link</legend>
        <label className="mt-2 flex items-start gap-2 text-sm text-slate-700">
          <input type="radio" name="drive-sharing" checked={sharing === 'edit'} disabled={busy === 'sharing' || !status} onChange={() => saveSharing('edit')} />
          <span>Can edit. They can add files without signing in. This is the usual.</span>
        </label>
        <label className="mt-2 flex items-start gap-2 text-sm text-slate-700">
          <input type="radio" name="drive-sharing" checked={sharing === 'view'} disabled={busy === 'sharing' || !status} onChange={() => saveSharing('view')} data-drive-sharing-view />
          <span>Can view. They can look, not add. Existing folders stay as they are until someone presses Apply link sharing on that client.</span>
        </label>
        {sharing === 'view' && (
          <p className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900" data-drive-view-warning>
            {VIEW_ONLY_WARNING}
          </p>
        )}
      </fieldset>

      <div className="mt-4">
        <p className="text-sm font-medium text-slate-900">Message to the client</p>
        <p className="mt-1 text-xs text-slate-500">Sending is off. Nothing is emailed or texted. Copy it from the client page when you want to send it yourself.</p>
        <textarea readOnly disabled value={DRIVE_CLIENT_MESSAGE} rows={8} className="mt-2 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700" data-drive-message-template />
      </div>

      <Backfill />
      {notice && <p className="mt-3 text-sm text-emerald-700">{notice}</p>}
      {error && <p className="mt-3 text-sm text-red-700">{error}</p>}
    </Card>
  )
}
