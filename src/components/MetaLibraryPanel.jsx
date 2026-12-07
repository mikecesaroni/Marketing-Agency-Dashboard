import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../lib/supabaseClient'
import { readFunctionError } from '../lib/functionError'
import { toUploadable } from '../lib/imageUpload'
import { MAX_FILES, MAX_IMAGE_BYTES } from '../../supabase/functions/_shared/mediaLibrary.js'
import { Button, Card } from './ui'

// A video dropped here is stored first, then Meta fetches that address.
// The file bucket refuses anything over 50 MB (the free plan). A larger
// video has to be a link, the same kind drive_file gives a Bot.
const STORAGE_VIDEO_MAX = 50 * 1024 * 1024

const mb = (n) => `${Math.round(n / (1024 * 1024))} MB`

function isVideo(file) {
  const name = String(file?.name || '')
  const type = String(file?.type || '').toLowerCase()
  return type.startsWith('video/') || /\.(mp4|mov|m4v|webm)$/i.test(name)
}

async function asDataUrl(file) {
  const data = await new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = () => reject(new Error('Could not read that file.'))
    reader.readAsDataURL(file)
  })
  return data
}

/**
 * Drop pictures and videos on a client and send them to that client's Meta
 * media library. No ad is made. The list under the button is media_uploads.
 * The page is already behind sign-in; meta-publish checks the caller again.
 */
export default function MetaLibraryPanel({ client }) {
  const [rows, setRows] = useState([])
  const [queue, setQueue] = useState([])
  const [link, setLink] = useState('')
  const [linkLabel, setLinkLabel] = useState('')
  const [dragging, setDragging] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [results, setResults] = useState([])

  const load = useCallback(async () => {
    const { data, error: err } = await supabase
      .from('media_uploads')
      .select('id, label, media_type, meta_id, status, error, who, who_kind, created_at')
      .eq('client_id', client.id)
      .order('created_at', { ascending: false })
      .limit(50)
    if (err) {
      setError(err.message)
      return
    }
    setRows(data || [])
  }, [client.id])

  useEffect(() => {
    load()
  }, [load])

  const addFiles = async (fileList) => {
    const picked = Array.from(fileList || [])
    if (!picked.length) return
    setError('')
    const next = []
    for (const original of picked) {
      if (queue.length + next.length >= MAX_FILES) {
        setError(`Up to ${MAX_FILES} files at a time.`)
        break
      }
      try {
        if (isVideo(original)) {
          if (original.size > STORAGE_VIDEO_MAX) {
            setError(`${original.name} is over ${mb(STORAGE_VIDEO_MAX)}. A video that big has to be a link.`)
            continue
          }
          const label = original.name.replace(/\.[^.]+$/, '').slice(0, 80) || 'Video'
          next.push({ key: `${Date.now()}-${next.length}`, label, kind: 'video', file: original, url: '' })
        } else {
          const file = await toUploadable(original)
          if (file.size > MAX_IMAGE_BYTES) {
            setError(`${file.name} is over ${mb(MAX_IMAGE_BYTES)}. Export it smaller.`)
            continue
          }
          const label = file.name.replace(/\.[^.]+$/, '').slice(0, 80) || 'Picture'
          next.push({ key: `${Date.now()}-${next.length}`, label, kind: 'image', file, url: '' })
        }
      } catch (err) {
        setError(err.message || 'That file could not be read.')
      }
    }
    if (next.length) setQueue((q) => [...q, ...next].slice(0, MAX_FILES))
  }

  const addLink = () => {
    const url = link.trim()
    if (!url) return
    if (queue.length >= MAX_FILES) {
      setError(`Up to ${MAX_FILES} files at a time.`)
      return
    }
    setQueue((q) => [...q, { key: `${Date.now()}-link`, label: (linkLabel || 'Video').trim().slice(0, 80), kind: 'video', file: null, url }])
    setLink('')
    setLinkLabel('')
    setError('')
  }

  const upload = async () => {
    if (!queue.length || busy) return
    setBusy(true)
    setError('')
    setResults([])
    const files = []
    // Pictures Meta has already copied by the time this returns can come
    // out of the bucket. A video stays: Meta fetches that address after the
    // call, so deleting it now would hand Meta a missing file.
    const pictures = []
    try {
      for (const item of queue) {
        if (item.kind === 'video' && item.url) {
          files.push({ label: item.label || 'Video', type: 'video', url: item.url })
          continue
        }
        if (item.kind === 'video') {
          const ext = (item.file.name.split('.').pop() || 'mp4').toLowerCase().replace(/[^a-z0-9]/g, '') || 'mp4'
          const path = `library/${client.id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`
          const { error: upErr } = await supabase.storage.from('client-files').upload(path, item.file, { contentType: item.file.type || 'video/mp4' })
          if (upErr) throw upErr
          const { data } = supabase.storage.from('client-files').getPublicUrl(path)
          files.push({ label: item.label || 'Video', type: 'video', url: data.publicUrl })
          continue
        }
        // A picture Meta will copy into the library. Small ones go in the
        // request. Larger ones are fetched from the file bucket, the same
        // way a video is, so the request stays a sensible size.
        if (item.file.size > 1500 * 1024) {
          const ext = (item.file.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg'
          const path = `library/${client.id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`
          const { error: upErr } = await supabase.storage.from('client-files').upload(path, item.file, { contentType: item.file.type || 'image/jpeg' })
          if (upErr) throw upErr
          pictures.push(path)
          const { data } = supabase.storage.from('client-files').getPublicUrl(path)
          files.push({ label: item.label || 'Picture', type: 'image', url: data.publicUrl })
        } else {
          files.push({ label: item.label || 'Picture', type: 'image', data: await asDataUrl(item.file) })
        }
      }
      const { data, error: fnErr } = await supabase.functions.invoke('meta-publish', { body: { action: 'upload_media', client_id: client.id, files } })
      if (fnErr) throw new Error((await readFunctionError(fnErr)).detail || fnErr.message)
      if (data?.error) throw new Error(String(data.error))
      setResults(Array.isArray(data?.files) ? data.files : [])
      setQueue([])
      await load()
    } catch (err) {
      setError(err.message || 'The upload did not go through.')
    } finally {
      if (pictures.length) await supabase.storage.from('client-files').remove(pictures).catch(() => {})
      setBusy(false)
    }
  }

  const paused = Boolean(client.paused_at)
  const connected = Boolean(client.meta_ad_account_id)
  const canSend = connected && !paused

  return (
    <Card id="meta-library" padding="lg" className="scroll-mt-28 md:scroll-mt-32">
      <h2 className="text-lg font-bold text-slate-900 md:text-xl">Meta library</h2>
      <p className="mt-1 text-sm text-slate-600">
        Drop pictures or a video and send them to this client&rsquo;s Meta media library. No ad, ad set or campaign is made. Pictures are PNG or JPEG, {mb(MAX_IMAGE_BYTES)} each, {MAX_FILES} files at a time. A video file here can be {mb(STORAGE_VIDEO_MAX)}; a larger one goes in as a link.
      </p>

      {!connected && <p className="mt-3 text-sm text-amber-800">Connect a Meta ad account on this page first.</p>}
      {paused && <p className="mt-3 text-sm text-amber-800">This client is paused, so nothing is uploaded to Meta.</p>}

      {canSend && (
        <>
          <div
            className={`mt-3 rounded-lg border border-dashed px-4 py-6 text-center text-sm ${dragging ? 'border-blue-400 bg-blue-50 text-blue-800' : 'border-slate-300 text-slate-600'}`}
            onDragOver={(e) => {
              e.preventDefault()
              setDragging(true)
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault()
              setDragging(false)
              addFiles(e.dataTransfer.files)
            }}
          >
            Drag images or videos here, or
            <label className="ml-1 cursor-pointer font-medium text-blue-700 hover:underline">
              choose files
              <input
                type="file"
                accept="image/png,image/jpeg,image/heic,image/heif,.png,.jpg,.jpeg,.heic,video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm"
                multiple
                className="hidden"
                onChange={(e) => {
                  addFiles(e.target.files)
                  e.target.value = ''
                }}
              />
            </label>
          </div>

          {queue.length > 0 && (
            <ul className="mt-3 space-y-2">
              {queue.map((item) => (
                <li key={item.key} className="flex flex-wrap items-center gap-2">
                  <span className="w-16 text-xs uppercase text-slate-500">{item.kind}</span>
                  <input
                    value={item.label}
                    onChange={(e) => setQueue((q) => q.map((x) => (x.key === item.key ? { ...x, label: e.target.value.slice(0, 80) } : x)))}
                    className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                    aria-label="Name in the Meta library"
                  />
                  <button type="button" className="text-xs text-slate-500 hover:text-slate-800" onClick={() => setQueue((q) => q.filter((x) => x.key !== item.key))}>
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          )}

          <div className="mt-3 flex flex-wrap items-end gap-2">
            <label className="block min-w-[12rem] flex-1 text-xs text-slate-600">
              Video link, if you are not dropping the file
              <input value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            </label>
            <label className="block w-40 text-xs text-slate-600">
              Name
              <input value={linkLabel} onChange={(e) => setLinkLabel(e.target.value)} placeholder="Winter spot" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            </label>
            <Button type="button" size="sm" variant="outline" onClick={addLink}>
              Add the link
            </Button>
          </div>

          <Button className="mt-3" disabled={busy || queue.length === 0} onClick={upload}>
            {busy ? 'Uploading…' : 'Upload to Meta library'}
          </Button>
        </>
      )}

      {error && <p className="mt-3 text-sm text-red-700">{error}</p>}

      {results.length > 0 && (
        <ul className="mt-3 space-y-1 text-sm">
          {results.map((r, i) => (
            <li key={`${r.label}-${i}`} className={r.status === 'uploaded' ? 'text-green-800' : 'text-red-700'}>
              {r.label || 'File'}: {r.status === 'uploaded' ? (r.image_hash ? `in the library (${r.image_hash})` : `in the library (video ${r.video_id})`) : r.error || 'did not upload'}
            </li>
          ))}
        </ul>
      )}

      <div className="mt-5 border-t border-slate-200 pt-4">
        <p className="text-sm font-semibold text-slate-900">Uploaded to this library</p>
        {rows.length === 0 ? (
          <p className="mt-2 text-sm text-slate-500">Nothing has been uploaded to this client&rsquo;s Meta library yet.</p>
        ) : (
          <ul className="mt-2 space-y-2">
            {rows.map((r) => (
              <li key={r.id} className="rounded-lg border border-slate-200 px-3 py-2">
                <p className="text-sm font-medium text-slate-900">{r.label}</p>
                <p className="text-xs text-slate-500">
                  {r.media_type === 'video' ? 'Video' : 'Image'}
                  {' · '}
                  {r.status === 'uploaded' ? 'In the library' : 'Meta said no'}
                  {' · '}
                  {r.who}
                  {r.who_kind === 'bot' ? ' (bot)' : ''}
                  {' · '}
                  {r.created_at ? new Date(r.created_at).toLocaleString() : ''}
                </p>
                {r.meta_id && <p className="mt-0.5 break-all font-mono text-[11px] text-slate-500">{r.meta_id}</p>}
                {r.error && <p className="mt-0.5 text-xs text-red-700">{r.error}</p>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  )
}
