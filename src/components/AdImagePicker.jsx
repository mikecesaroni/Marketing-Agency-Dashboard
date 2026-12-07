import { useEffect, useMemo, useState } from 'react'
import { copyText } from '../lib/intakeSummary'
import DriveThumbImage from './DriveThumb'
import { publicUrl } from '../lib/savedAds'
import { isHeic } from '../lib/imageUpload'
import { fileKindLabel, fileKindTitle, imagesOnly, isImageFile } from '../lib/driveFileKind'
import {
  drivePath,
  driveFileId,
  isDrivePath,
  listDriveImages,
  saveDriveFolder,
  driveServiceAccount,
} from '../lib/driveAssets'

// Picks the background photo or the logo for an ad, from either source.
//
// Two sources, one selection. "Uploaded" is the CRM's own bucket, fed by drag
// and drop or the file button. "Drive" reads the client's linked folder live, so
// a photo taken on a job site an hour ago is pickable without anyone uploading
// it. Whichever is used, the value handed back is a single string the rest of
// the Studio already knows how to carry.
//
// Defined at module scope rather than inside AdStudioPanel: a component
// declared during render is a different type on every keystroke, so React
// unmounts and remounts it, which would drop the Drive listing and every
// thumbnail each time a letter was typed into the hook field.

const IMAGE_TYPES = /^image\/(png|jpeg|webp|gif)$/

/** One Drive thumbnail. Loads its own bytes so the grid fills in progressively. */
function DriveThumb({ client, file, selected, onPick }) {
  return (
    <button
      type="button"
      onClick={() => onPick(file)}
      title={file.name}
      className={`relative aspect-square rounded border overflow-hidden transition ${
        selected ? 'border-blue-600 ring-2 ring-blue-200' : 'border-slate-300 hover:border-slate-400'
      }`}
    >
      <DriveThumbImage clientId={client.id} file={file} />
      {selected && (
        <span className="absolute top-1 right-1 bg-blue-600 text-white rounded-full w-4 h-4 text-[10px] leading-4 text-center">
          ✓
        </span>
      )}
      {/* iPhone photos are HEIC, which no browser can decode; Drive converts
          them on the way through, so they work like any other photo and the
          tag is only here so a 5MB .HEIC in an ad is not a surprise. The word
          used to be hardcoded, so every format Drive had to render was
          labelled HEIC, videos included. */}
      {fileKindLabel(file) && (
        <span
          title={fileKindTitle(file)}
          className="absolute bottom-0 left-0 right-0 bg-black/55 text-white text-[9px] leading-4 text-center"
        >
          {fileKindLabel(file)}
        </span>
      )}
    </button>
  )
}

/**
 * One uploaded photo, as a tile. The bucket is public, so the thumbnail is
 * just the file; the browser scales it. A HEIC cannot be shown (only Safari
 * decodes it), so it gets a labelled tile instead and converts when picked.
 */
function UploadedThumb({ file, selected, converting, onPick }) {
  const [broken, setBroken] = useState(false)
  const heic = isHeic(file.storage_path)
  return (
    <button
      type="button"
      onClick={() => onPick(file)}
      title={file.file_name}
      className={`relative aspect-square rounded border overflow-hidden bg-slate-50 transition ${
        selected ? 'border-blue-600 ring-2 ring-blue-200' : 'border-slate-300 hover:border-slate-400'
      }`}
    >
      {heic || broken ? (
        <span className="absolute inset-0 flex flex-col items-center justify-center gap-0.5 px-1 text-center text-[10px] leading-tight text-slate-500">
          <span className="truncate w-full">{file.file_name}</span>
          <span className="text-slate-400">{converting ? 'converting…' : heic ? 'iPhone photo · tap to convert' : 'no preview'}</span>
        </span>
      ) : (
        <img
          src={publicUrl(file.storage_path)}
          alt={file.file_name}
          loading="lazy"
          onError={() => setBroken(true)}
          className="w-full h-full object-cover"
        />
      )}
      {selected && (
        <span className="absolute top-1 right-1 bg-blue-600 text-white rounded-full w-4 h-4 text-[10px] leading-4 text-center">
          ✓
        </span>
      )}
      {heic && !converting && (
        <span className="absolute bottom-0 left-0 right-0 bg-black/55 text-white text-[9px] leading-4 text-center">HEIC</span>
      )}
    </button>
  )
}

export default function AdImagePicker({
  client,
  files,
  value,
  onChange,
  onUpload,
  label,
  driveFolderId,
  onRefresh,
  converting = '',
  onFolderSaved,
}) {
  const [source, setSource] = useState('files')
  const [dragging, setDragging] = useState(false)
  const [driveFiles, setDriveFiles] = useState(null)
  const [driveError, setDriveError] = useState('')
  const [addingFolder, setAddingFolder] = useState(false)
  const [loadingDrive, setLoadingDrive] = useState(false)
  const [folderInput, setFolderInput] = useState('')
  const [serviceEmail, setServiceEmail] = useState('')
  const [savingFolder, setSavingFolder] = useState(false)

  const loadDrive = async () => {
    if (!driveFolderId) return
    setLoadingDrive(true)
    setDriveError('')
    try {
      setDriveFiles(await listDriveImages(client.id))
    } catch (err) {
      setDriveError(err.message)
      setDriveFiles([])
    } finally {
      setLoadingDrive(false)
    }
  }

  // Only when the Drive tab is actually opened. Listing a folder on mount would
  // spend a Drive round trip for every client page view, most of which never
  // touch the Studio.
  useEffect(() => {
    if (source === 'drive' && driveFolderId && driveFiles === null) loadDrive()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, driveFolderId])

  useEffect(() => {
    if (source !== 'drive' || driveFolderId || serviceEmail) return
    driveServiceAccount()
      .then(setServiceEmail)
      // A missing email is not worth an error banner; the docs still say what
      // to do, and the link box below works either way.
      .catch(() => {})
  }, [source, driveFolderId, serviceEmail])

  const linkFolder = async (additional = false) => {
    setSavingFolder(true)
    setDriveError('')
    try {
      const saved = await saveDriveFolder(client.id, folderInput, { additional })
      onFolderSaved?.(saved)
      setFolderInput('')
      setDriveFiles(null)
    } catch (err) {
      if (err.linked && err.folderId) {
        onFolderSaved?.(err.folderId)
        setFolderInput('')
        setDriveFiles(null)
      }
      setDriveError(err.message)
    } finally {
      setSavingFolder(false)
    }
  }

  const handleDrop = (e) => {
    e.preventDefault()
    setDragging(false)
    const file = [...(e.dataTransfer?.files || [])].find((f) => IMAGE_TYPES.test(f.type))
    if (file) onUpload(file)
  }

  // ONE LISTING, THREE PICKERS. The Drive call returns images, videos and
  // PDFs because the video picker and the files list read the same response.
  // This is the photo picker, so it shows the photos; a video offered here is
  // how Active Air's logo came to be an mp4.
  const drivePhotos = useMemo(() => (driveFiles ? imagesOnly(driveFiles) : null), [driveFiles])

  // What the current pick is called, so the selection is legible without
  // hunting for which thumbnail has a tick on it.
  const selectedFile = isDrivePath(value) ? driveFiles?.find((f) => f.id === driveFileId(value)) : null
  const selectedName = (() => {
    if (!value) return ''
    if (isDrivePath(value)) return selectedFile?.name || 'Drive photo'
    return files.find((f) => f.storage_path === value)?.file_name || value.split('/').pop()
  })()
  // A pick made before this picker filtered, or carried in by a saved recipe.
  // Said plainly, because the only symptom otherwise is a red error on the tab.
  const badPick = Boolean(selectedFile) && !isImageFile(selectedFile)

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault()
        setDragging(true)
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={handleDrop}
      className={`rounded-lg border-2 border-dashed p-2 transition ${
        dragging ? 'border-blue-500 bg-blue-50' : 'border-transparent'
      }`}
    >
      <div className="flex items-center justify-between mb-1 gap-2">
        <label className="block text-xs font-medium text-slate-600">{label}</label>
        <div className="flex gap-1">
          {['files', 'drive'].map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setSource(s)}
              className={`px-2 py-0.5 rounded text-[11px] font-medium transition ${
                source === s ? 'bg-slate-800 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {s === 'files' ? 'Uploaded' : 'Drive'}
            </button>
          ))}
        </div>
      </div>

      {source === 'files' ? (
        <div className="space-y-1.5">
          {/* A grid, like the Drive tab, rather than a dropdown of file names:
              a name like IMG_8721 says nothing about which photo it is. */}
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-slate-500">
              {files.length} photo{files.length === 1 ? '' : 's'} uploaded
            </span>
            <span className="flex items-center gap-2">
              {value && !isDrivePath(value) && (
                <button type="button" onClick={() => onChange('')} className="text-[11px] text-slate-500 hover:underline">
                  Clear
                </button>
              )}
              {onRefresh && (
                <button
                  type="button"
                  onClick={onRefresh}
                  title="Reload the list — photos uploaded elsewhere, or from a phone, show up here"
                  className="text-[11px] text-blue-600 hover:underline"
                >
                  Refresh
                </button>
              )}
              <label className="px-2 py-1 bg-slate-100 border border-slate-300 rounded text-[11px] cursor-pointer hover:bg-slate-200 whitespace-nowrap">
                Upload
                <input
                  type="file"
                  accept="image/*,.heic,.heif"
                  className="hidden"
                  onChange={(e) => e.target.files?.[0] && onUpload(e.target.files[0])}
                />
              </label>
            </span>
          </div>

          {files.length > 0 ? (
            <div className="grid grid-cols-4 gap-1.5 max-h-44 overflow-y-auto">
              {files.map((f) => (
                <UploadedThumb
                  key={f.storage_path}
                  file={f}
                  selected={value === f.storage_path}
                  converting={converting === f.storage_path}
                  onPick={(picked) => onChange(picked.storage_path)}
                />
              ))}
            </div>
          ) : (
            <p className="text-[11px] text-slate-500">
              Nothing uploaded for {client.name} yet. Drop a photo here or use Upload.
            </p>
          )}
        </div>
      ) : !driveFolderId ? (
        <div className="space-y-1.5">
          <p className="text-[11px] text-slate-500 leading-snug">
            In Drive, set this client&apos;s folder to <strong>Anyone with the link</strong> (Viewer) and share it as <strong>Viewer</strong> with{' '}
            {serviceEmail ? (
              <button
                type="button"
                onClick={() => copyText(serviceEmail)}
                title="Copy"
                className="font-mono text-[10px] bg-slate-100 px-1 py-0.5 rounded hover:bg-slate-200 break-all"
              >
                {serviceEmail}
              </button>
            ) : (
              'the service account'
            )}
            , then paste the folder link here.
          </p>
          <div className="flex gap-2">
            <input
              value={folderInput}
              onChange={(e) => setFolderInput(e.target.value)}
              placeholder="https://drive.google.com/drive/folders/..."
              className="flex-1 px-2 py-1.5 border border-slate-300 rounded text-xs min-w-0"
            />
            <button
              type="button"
              onClick={linkFolder}
              disabled={savingFolder || !folderInput.trim()}
              className="px-2 py-1.5 bg-blue-600 text-white rounded text-xs font-medium disabled:opacity-50 whitespace-nowrap"
            >
              {savingFolder ? 'Linking...' : 'Link'}
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-1.5">
          {/* A SECOND FOLDER. Clients really do share more than one, and until
              now there was one slot, so the second had nowhere to go and
              simply never appeared. Both folders are read together, newest
              file first across them. */}
          {addingFolder ? (
            <div className="flex gap-2">
              <input
                value={folderInput}
                onChange={(e) => setFolderInput(e.target.value)}
                placeholder="Another folder link — share it with the same address first"
                className="flex-1 min-w-0 px-2 py-1.5 border border-slate-300 rounded text-xs"
              />
              <button
                type="button"
                onClick={async () => {
                  await linkFolder(true)
                  setAddingFolder(false)
                }}
                disabled={savingFolder || !folderInput.trim()}
                className="px-2 py-1.5 bg-blue-600 text-white rounded text-xs font-medium disabled:opacity-50 whitespace-nowrap"
              >
                {savingFolder ? 'Linking...' : 'Add'}
              </button>
              <button
                type="button"
                onClick={() => setAddingFolder(false)}
                className="text-[11px] text-slate-500 underline"
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setAddingFolder(true)}
              className="text-[11px] text-slate-500 underline hover:text-slate-800"
            >
              + Add another Drive folder
            </button>
          )}
          <div className="flex items-center justify-between">
            <span className="text-[11px] text-slate-500">
              {loadingDrive
                ? 'Reading the folder...'
                : `${drivePhotos?.length ?? 0} photo${drivePhotos?.length === 1 ? '' : 's'}`}
            </span>
            <button
              type="button"
              onClick={loadDrive}
              disabled={loadingDrive}
              className="text-[11px] text-blue-600 hover:underline disabled:opacity-50"
            >
              Refresh
            </button>
          </div>

          {drivePhotos && drivePhotos.length > 0 && (
            <div className="grid grid-cols-4 gap-1.5 max-h-44 overflow-y-auto">
              {drivePhotos.map((f) => (
                <DriveThumb
                  key={f.id}
                  client={client}
                  file={f}
                  selected={value === drivePath(f.id)}
                  onPick={(picked) => onChange(drivePath(picked.id))}
                />
              ))}
            </div>
          )}

          {drivePhotos && drivePhotos.length === 0 && !driveError && !loadingDrive && (
            <p className="text-[11px] text-slate-500">
              {driveFiles.length > 0
                ? `That folder has ${driveFiles.length} file${driveFiles.length === 1 ? '' : 's'}, none of them photos. Videos go in the video ad.`
                : 'No images in that folder.'}
            </p>
          )}
        </div>
      )}

      {driveError && <p className="text-[11px] text-red-600 mt-1">{driveError}</p>}

      {badPick && (
        <p className="mt-1 rounded border border-amber-200 bg-amber-50 px-2 py-1 text-[11px] text-amber-800">
          {selectedName} is a {fileKindLabel(selectedFile) || 'file'}, not a photo, so it cannot be painted onto the
          artboard.{' '}
          <button type="button" onClick={() => onChange('')} className="underline">
            Clear it
          </button>{' '}
          and pick a photo, or use it on the video ad.
        </p>
      )}

      <p className="text-[11px] text-slate-400 mt-1 truncate">
        {selectedName ? `Using: ${selectedName}` : 'Nothing picked · drag an image here to upload'}
      </p>
    </div>
  )
}
