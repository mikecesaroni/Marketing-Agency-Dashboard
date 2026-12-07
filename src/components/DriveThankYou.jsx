import { useEffect, useState } from 'react'
import { ensureDriveFolder } from '../lib/driveFolderClient'
import { fillDriveMessage } from '../../supabase/functions/_shared/driveFolders.js'

// The form's thank-you. When the client has a Drive link, the approved
// message is shown filled in. Nothing is emailed or texted. A view-only
// warning is for staff, on the client page, not here.

export default function DriveThankYou({ token, firstName, business }) {
  const [state, setState] = useState({ status: 'loading', url: '', note: '' })

  useEffect(() => {
    let stop = false
    let timer = 0
    let tries = 0
    const tick = async () => {
      try {
        const data = await ensureDriveFolder(token)
        if (stop) return
        if (data?.folder_url) {
          setState({ status: 'ready', url: data.folder_url, note: data.sharing_error ? String(data.sharing_error) : '' })
          return
        }
        if (data?.pending && tries < 8) {
          tries += 1
          setState({ status: 'loading', url: '', note: '' })
          timer = window.setTimeout(tick, 2000)
          return
        }
        setState({ status: 'later', url: '', note: data?.note || 'Your folder is not ready on this page yet. Reopen this page in a minute, or we will send the link.' })
      } catch {
        if (!stop) setState({ status: 'later', url: '', note: 'Your folder is not ready on this page yet. Reopen this page in a minute, or we will send the link.' })
      }
    }
    tick()
    return () => {
      stop = true
      window.clearTimeout(timer)
    }
  }, [token])

  if (state.status === 'loading') {
    return (
      <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-left" data-drive-thank-you>
        <p className="text-sm font-semibold text-slate-900">What happens next</p>
        <p className="mt-1 text-sm text-slate-600">Setting up your shared folder…</p>
      </div>
    )
  }

  if (state.status !== 'ready' || !state.url) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-left" data-drive-thank-you>
        <p className="text-sm font-semibold text-slate-900">What happens next</p>
        <p className="mt-1 text-sm text-slate-600">{state.note}</p>
      </div>
    )
  }

  const message = fillDriveMessage({ first_name: firstName, business, drive_link: state.url })
  const at = message.indexOf(state.url)
  const before = at >= 0 ? message.slice(0, at) : message
  const after = at >= 0 ? message.slice(at + state.url.length) : ''

  return (
    <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-left" data-drive-thank-you>
      <p className="text-sm font-semibold text-slate-900">What happens next</p>
      <p className="mt-2 whitespace-pre-wrap text-sm text-slate-700" data-drive-message>
        {before}
        {at >= 0 && (
          <a href={state.url} target="_blank" rel="noreferrer" className="font-medium text-blue-700 underline">
            {state.url}
          </a>
        )}
        {after}
      </p>
      {state.note && <p className="mt-2 text-xs text-slate-500">{state.note}</p>}
    </div>
  )
}
