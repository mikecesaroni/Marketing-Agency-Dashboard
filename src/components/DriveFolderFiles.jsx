import { useEffect, useState } from 'react'
import { listDriveImages } from '../lib/driveAssets'
import { applyDriveSharing } from '../lib/driveFolderClient'
import { convertedLabel } from '../lib/driveLabels'
import { firstName } from '../lib/roadmapEmail'
import { supabase } from '../lib/supabaseClient'
import { VIEW_ONLY_WARNING, fillDriveMessage, folderUrl as messageLink } from '../../supabase/functions/_shared/driveFolders.js'
import DriveThumbImage from './DriveThumb'

// The client's Drive folder, shown beside the files they uploaded here.
//
// These are not CRM files and are not copied into the CRM, so they get their
// own block rather than being mixed into the uploaded list: nothing here can be
// renamed, deleted or included in "Download All", and a row that looks like the
// others but silently ignores those buttons would be worse than a separate one.
//
// The file list is read-only. Apply link sharing and Copy message call
// drive-folders, which is the function allowed to write. This page does not
// hold a Drive token.

const folderUrl = (id) => `https://drive.google.com/drive/folders/${id}`
const fileUrl = (id) => `https://drive.google.com/file/d/${id}/view`

export default function DriveFolderFiles({ clientId, driveFolderId, businessName = '', ownerName = '', driveShareError = '', onShared }) {
  const [files, setFiles] = useState(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [sharing, setSharing] = useState('edit')
  const [shareError, setShareError] = useState(driveShareError || '')
  const [shareNote, setShareNote] = useState('')
  const [sharingBusy, setSharingBusy] = useState(false)
  const [copied, setCopied] = useState(false)

  const load = async () => {
    if (!driveFolderId) return
    setLoading(true)
    setError('')
    try {
      setFiles(await listDriveImages(clientId))
    } catch (err) {
      setError(err.message)
      setFiles([])
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    setFiles(null)
    setShareError(driveShareError || '')
    if (driveFolderId) load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientId, driveFolderId, driveShareError])

  useEffect(() => {
    let stop = false
    supabase
      .from('drive_folder_settings')
      .select('link_sharing')
      .eq('id', 1)
      .maybeSingle()
      .then(({ data }) => {
        if (!stop && data?.link_sharing === 'view') setSharing('view')
      })
    return () => {
      stop = true
    }
  }, [clientId])

  const message = driveFolderId
    ? fillDriveMessage({ first_name: firstName(ownerName), business: businessName, drive_link: messageLink(driveFolderId) })
    : ''

  const copyMessage = async () => {
    try {
      await navigator.clipboard.writeText(message)
      setCopied(true)
    } catch {
      setCopied(false)
    }
  }

  const applySharing = async () => {
    setSharingBusy(true)
    setShareNote('')
    setError('')
    try {
      const data = await applyDriveSharing(clientId, driveFolderId)
      setShareError(data?.sharing_error || '')
      setShareNote(data?.sharing_error ? 'The folder stays linked. Drive would not change who can use the link.' : 'Link sharing is set.')
      onShared?.()
    } catch (err) {
      setShareNote(err.message)
    } finally {
      setSharingBusy(false)
    }
  }

  // Nothing linked yet. Worth saying where it gets linked rather than staying
  // silent, because the answer is not on this screen.
  if (!driveFolderId) {
    return (
      <div className="mt-6 pt-4 border-t border-slate-200">
        <h3 className="font-bold text-slate-900 text-sm">Google Drive</h3>
        <p className="text-xs text-slate-500 mt-1">
          No folder linked yet. One is made when their form comes in, or you can paste a link in
          Make Static Ads under either image picker&apos;s Drive tab.
        </p>
      </div>
    )
  }

  return (
    <div className="mt-6 pt-4 border-t border-slate-200">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
        <h3 className="font-bold text-slate-900 text-sm">
          Google Drive
          {files && <span className="text-xs font-normal text-slate-500"> ({files.length})</span>}
        </h3>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={load}
            disabled={loading}
            className="text-xs text-blue-600 hover:underline disabled:opacity-50"
          >
            {loading ? 'Reading...' : 'Refresh'}
          </button>
          <a
            href={folderUrl(driveFolderId)}
            target="_blank"
            rel="noreferrer"
            className="text-xs text-blue-600 hover:underline"
          >
            Open in Drive ↗
          </a>
        </div>
      </div>

      <p className="text-xs text-slate-500 mb-3">
        Live from the client&apos;s folder — not stored here. Anything they add shows up on
        refresh, and it is all usable in Make Static Ads.
      </p>

      <div className="mb-3 rounded-lg border border-slate-200 bg-slate-50 p-3" data-drive-client-message>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-semibold text-slate-800">Message for the client</p>
          <button type="button" onClick={copyMessage} className="text-xs font-medium text-blue-700 hover:underline" data-copy-drive-message>
            {copied ? 'Copied' : 'Copy message'}
          </button>
        </div>
        <p className="mt-2 whitespace-pre-wrap text-xs text-slate-700">{message}</p>
        <p className="mt-2 text-[11px] text-slate-500">Sending is off. Copy this and send it yourself. Nothing is emailed or texted.</p>
        {sharing === 'view' && (
          <p className="mt-2 rounded border border-amber-200 bg-amber-50 px-2 py-1.5 text-[11px] text-amber-900" data-drive-view-warning>
            {VIEW_ONLY_WARNING}
          </p>
        )}
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <button type="button" onClick={applySharing} disabled={sharingBusy} className="text-xs text-blue-700 hover:underline disabled:opacity-50" data-apply-drive-sharing>
            {sharingBusy ? 'Applying…' : 'Apply link sharing'}
          </button>
          {shareNote && <span className="text-[11px] text-slate-600">{shareNote}</span>}
        </div>
        {shareError && <p className="mt-2 text-[11px] text-amber-800">{shareError}</p>}
      </div>

      {error && <p className="text-xs text-red-600 mb-2">{error}</p>}

      {files && files.length > 0 && (
        <div className="grid grid-cols-3 sm:grid-cols-5 md:grid-cols-6 gap-2">
          {files.map((f) => (
            <a
              key={f.id}
              href={fileUrl(f.id)}
              target="_blank"
              rel="noreferrer"
              title={f.name}
              className="relative aspect-square rounded border border-slate-200 overflow-hidden hover:border-slate-400 transition block"
            >
              <DriveThumbImage clientId={clientId} file={f} />
              {f.converted && (
                // Drive converts these on the way through; without the tag a
                // file that works here but not in a Mac preview looks odd.
                <span className="absolute bottom-0 left-0 right-0 bg-black/55 text-white text-[9px] leading-4 text-center">
                  {convertedLabel(f.mime_type)}
                </span>
              )}
            </a>
          ))}
        </div>
      )}

      {files && files.length === 0 && !error && !loading && (
        <p className="text-xs text-slate-500">
          The folder is connected but has no images in it yet. Subfolders are not searched.
        </p>
      )}
    </div>
  )
}
