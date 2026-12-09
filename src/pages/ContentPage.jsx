import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import Layout from '../components/Layout'
import DriveFolderFiles from '../components/DriveFolderFiles'
import VideoDropBoard from '../components/VideoDropBoard'
import StaticDropBoard from '../components/StaticDropBoard'
import LookPicker from '../components/LookPicker'
import { Card, Input } from '../components/ui'
import { planLabel, templatesFor } from '../lib/adBatch'
import { supabase } from '../lib/supabaseClient'
import { fetchAllRows } from '../lib/pagedQuery'
import { removeDriveFolder, saveDriveFolder } from '../lib/driveAssets'
import { fetchAllLandingPages } from '../lib/landingPagesStore'
import { LandingPagesList } from '../components/LandingPagesPanel'
import { ago, folderUrl, hubStats, rollupClients, searchClients, sortForContent } from '../lib/contentHub'
import { DROPS_RESET_KEY, dropStats, syncedAdRows, videoDrops } from '../lib/videoLaunch'
import { staticDrops } from '../lib/staticDrops'

/**
 * Content: the creative side of the CRM behind three doors.
 *
 *   Make Static Ads  design static ads for a client (the Ad Studio, renamed 2026-11-04)
 *   Google Drive  every client's folders: open in Drive, browse, download,
 *                 link a folder that is missing
 *   Publish       take saved ads and videos live on Meta
 *
 * The Studio and Publish already exist on each client's page. What did not
 * exist was a way in that starts from the JOB rather than the client: "I am
 * publishing this afternoon, who has creative ready?" Each door opens the
 * same client list, ordered by recent creative activity, and lands on the
 * client page with the right tool already open (?open=studio | publish).
 */

const DOORS = [
  {
    key: 'studio',
    title: 'Make Static Ads',
    blurb: 'Ads written and laid out from the client’s brief, photos and logo.',
    cta: 'Pick the client',
    tone: 'from-orange-500 to-amber-400',
    ring: 'group-hover:ring-orange-300',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className="h-8 w-8">
        <path d="M12 3l1.8 4.6L18.5 9.4l-4.7 1.8L12 15.8l-1.8-4.6L5.5 9.4l4.7-1.8L12 3Z" />
        <path d="M19 15l.8 2.2 2.2.8-2.2.8L19 21l-.8-2.2-2.2-.8 2.2-.8L19 15Z" />
        <path d="M5 16l.6 1.4 1.4.6-1.4.6L5 20l-.6-1.4L3 18l1.4-.6L5 16Z" />
      </svg>
    ),
    stat: (s) => [`${s.saved} saved ads`, `${s.clients} clients`],
  },
  {
    key: 'drive',
    title: 'Google Drive',
    blurb: 'Every client’s folders. Browse, download, link one.',
    cta: 'See every client’s folders',
    tone: 'from-blue-600 to-cyan-400',
    ring: 'group-hover:ring-blue-300',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className="h-8 w-8">
        <path d="M3 8.5A2.5 2.5 0 0 1 5.5 6h4l2 2.5h7A2.5 2.5 0 0 1 21 11v6.5A2.5 2.5 0 0 1 18.5 20h-13A2.5 2.5 0 0 1 3 17.5v-9Z" />
        <path d="M12 11.5v5M9.8 14.3 12 16.5l2.2-2.2" />
      </svg>
    ),
    stat: (s) => [`${s.folders} folders`, `${s.withDrive} of ${s.clients} clients linked`],
  },
  {
    key: 'pages',
    title: 'Landing pages',
    blurb: 'Where the ads send people. Copy, add, see who has none.',
    cta: 'See every client’s pages',
    tone: 'from-violet-600 to-fuchsia-400',
    ring: 'group-hover:ring-violet-300',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className="h-8 w-8">
        <rect x="3" y="4" width="18" height="16" rx="2.5" />
        <path d="M3 9h18M7 6.5h.01M10 6.5h.01" />
        <path d="M7 13h6M7 16h10" />
      </svg>
    ),
    stat: (s) => [`${s.pages} pages`, `${s.withPages} of ${s.clients} clients have one`],
  },
  {
    // 2026-11-16: "add in create lead form as option". Opens the client's
    // instant form builder (the Studio's form tab) on their client page.
    key: 'forms',
    title: 'Create lead form',
    blurb: 'Meta instant forms, with a live phone preview.',
    cta: 'Pick the client',
    tone: 'from-rose-600 to-pink-400',
    ring: 'group-hover:ring-rose-300',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className="h-8 w-8">
        <rect x="5" y="3" width="14" height="18" rx="2.5" />
        <path d="M8.5 8h7M8.5 12h7M8.5 16h4" />
      </svg>
    ),
    stat: (s) => [`${s.clients} clients`, 'Meta instant forms'],
  },
  {
    key: 'publish',
    title: 'Publish',
    blurb: 'Videos and statics out the door, into the funnel.',
    cta: 'Who needs a new ad',
    tone: 'from-emerald-600 to-teal-400',
    ring: 'group-hover:ring-emerald-300',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className="h-8 w-8">
        <path d="M4.5 12 20 4.5 16.5 20l-5-6.5L4.5 12Z" />
        <path d="M11.5 13.5 20 4.5" />
      </svg>
    ),
    stat: (s) => [
      s.drops ? `${s.drops.due} at 10+ days` : `${s.readyToPublish} with creative ready`,
      s.drops ? `${s.drops.done} fresh · ${s.live} ads live` : `${s.live} ads live`,
    ],
  },
]

// The five doors sit in one row from laptop width up (2026-11-17, "make so
// this is all in one line not 2 rows"), so each card is compact: a short
// line under the title, the way in and the two counts stacked at the foot.
// The full description is the section's subtitle once a door is open.
function Door({ door, stats, onOpen }) {
  const [a, b] = stats ? door.stat(stats) : ['', '']
  return (
    <button
      type="button"
      onClick={onOpen}
      data-door={door.key}
      className={`group relative flex min-h-[13.5rem] flex-col overflow-hidden rounded-3xl bg-gradient-to-br ${door.tone} p-5 text-left text-white shadow-lg ring-4 ring-transparent transition hover:-translate-y-0.5 hover:shadow-xl ${door.ring}`}
    >
      <div className="flex items-start justify-between">
        <span className="rounded-2xl bg-white/20 p-2.5 backdrop-blur [&>svg]:h-6 [&>svg]:w-6">{door.icon}</span>
        <span className="text-xl opacity-70 transition group-hover:translate-x-1 group-hover:opacity-100">→</span>
      </div>
      <h2 className="mt-4 text-xl font-bold leading-tight tracking-tight">{door.title}</h2>
      <p className="mt-1.5 text-sm leading-snug text-white/85">{door.blurb}</p>
      <div className="mt-auto space-y-1.5 pt-4">
        <span className="block text-xs font-medium text-white/80">{door.cta}</span>
        {stats && (
          <span className="block text-xs text-white/90">
            <span className="block font-semibold">{a}</span>
            <span className="block text-white/70">{b}</span>
          </span>
        )}
      </div>
    </button>
  )
}

function Pill({ children, tone = 'slate' }) {
  const cls = {
    slate: 'bg-slate-100 text-slate-600',
    green: 'bg-green-100 text-green-800',
    blue: 'bg-blue-50 text-blue-800',
    amber: 'bg-amber-100 text-amber-800',
  }[tone]
  return <span className={`rounded-md px-1.5 py-0.5 text-[11px] font-medium ${cls}`}>{children}</span>
}

/**
 * One client, as a card that opens the right tool on the client page. With a
 * `secondary` link the card has two ways in: the whole card is the first, a
 * small link in the corner is the second.
 */
function ClientCard({ row, href, lines, primary, secondary }) {
  return (
    <div className="relative">
      <Link
        to={href}
        className="group flex h-full flex-col rounded-2xl border border-slate-200 bg-white p-4 shadow-sm transition hover:-translate-y-px hover:border-slate-300 hover:shadow"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate font-semibold text-slate-900">{row.name}</p>
            <p className="truncate text-xs text-slate-500">
              {row.industry || 'Client'}
              {row.internal ? ' · internal' : ''}
            </p>
          </div>
          <span className="text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-slate-600">→</span>
        </div>
        <div className="mt-3 flex flex-wrap gap-1.5">{lines}</div>
        <p className="mt-3 text-xs font-medium text-blue-700 opacity-0 transition group-hover:opacity-100">{primary}</p>
      </Link>
      {secondary && (
        <Link
          to={secondary.href}
          className="absolute bottom-4 right-4 text-[11px] text-slate-400 underline-offset-2 hover:text-slate-700 hover:underline"
          data-secondary
        >
          {secondary.label}
        </Link>
      )}
    </div>
  )
}

/** Google Drive: folders, browse, download, link one that is missing, or unlink one. */
function DriveCard({ row, onLinked }) {
  const [open, setOpen] = useState(false)
  const [linking, setLinking] = useState(false)
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // Folder id waiting on a yes before it is unlinked.
  const [removing, setRemoving] = useState('')

  const unlink = async () => {
    if (!removing) return
    setBusy(true)
    setError('')
    try {
      await removeDriveFolder(row.id, removing)
      setRemoving('')
      onLinked()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  const link = async () => {
    if (!draft.trim()) return
    setBusy(true)
    setError('')
    try {
      await saveDriveFolder(row.id, draft, { additional: row.folders.length > 0 })
      setDraft('')
      setLinking(false)
      onLinked()
    } catch (err) {
      if (err.linked) {
        setDraft('')
        setLinking(false)
        onLinked()
      }
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card padding="none" className="overflow-hidden">
      <div className="flex flex-wrap items-center gap-2 px-4 py-3">
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold text-slate-900">
            {/* The name opens the photo view: every file, big, newest added first. */}
            <Link to={row.folders.length ? `/content/drive/${row.id}` : `/client/${row.id}`} className="hover:underline">
              {row.name}
            </Link>
          </p>
          <p className="truncate text-xs text-slate-500">
            {row.industry || 'Client'}
            {row.internal ? ' · internal' : ''}
          </p>
        </div>
        {row.folders.length > 0 && (
          <Link
            to={`/content/drive/${row.id}`}
            className="rounded-lg bg-slate-900 px-2.5 py-1 text-xs font-medium text-white hover:bg-slate-700"
          >
            View photos
          </Link>
        )}
        {row.folders.length === 0 ? (
          <Pill tone="amber">No folder linked</Pill>
        ) : (
          <>
            {row.folders.map((f, i) => (
              <span key={f} className="inline-flex items-stretch overflow-hidden rounded-lg border border-blue-200 bg-blue-50 text-xs font-medium text-blue-800">
                <a href={folderUrl(f)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 px-2.5 py-1 hover:bg-blue-100">
                  {row.folders.length > 1 ? `Folder ${i + 1}` : 'Open in Drive'} ↗
                </a>
                {/* Unlink from the CRM only. Nothing in Drive is touched. */}
                <button
                  type="button"
                  onClick={() => {
                    setRemoving(f)
                    setLinking(false)
                  }}
                  aria-label={`Remove ${row.folders.length > 1 ? `folder ${i + 1}` : 'this folder'} from ${row.name}`}
                  title="Remove this folder from the CRM"
                  className="border-l border-blue-200 px-1.5 text-blue-400 hover:bg-red-50 hover:text-red-700"
                >
                  ×
                </button>
              </span>
            ))}
            <button
              type="button"
              onClick={() => setOpen((v) => !v)}
              className={`rounded-lg px-2.5 py-1 text-xs font-medium ${open ? 'bg-slate-900 text-white' : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50'}`}
            >
              {open ? 'Hide files' : 'Browse files'}
            </button>
          </>
        )}
        <button
          type="button"
          onClick={() => {
            setLinking((v) => !v)
            setRemoving('')
          }}
          className="text-xs text-slate-500 hover:text-slate-900 hover:underline"
        >
          {row.folders.length ? '+ folder' : 'Link a folder'}
        </button>
      </div>

      {removing && (
        <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 bg-amber-50 px-4 py-3 text-xs text-amber-900">
          <span className="flex-1">
            Remove this folder from {row.name} in the CRM? The folder and its files stay in Google Drive. Nothing is deleted there.
          </span>
          <button type="button" onClick={unlink} disabled={busy} className="rounded-lg bg-red-700 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40">
            {busy ? 'Removing…' : 'Remove from CRM'}
          </button>
          <button type="button" onClick={() => setRemoving('')} className="text-xs text-amber-900 hover:underline">
            Keep it
          </button>
          {error && <p className="w-full text-xs text-red-700">{error}</p>}
        </div>
      )}

      {linking && (
        <div className="border-t border-slate-100 bg-slate-50 px-4 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="min-w-[16rem] flex-1">
              <Input
                size="sm"
                autoFocus
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && link()}
                placeholder="Paste the Drive folder link or ID"
              />
            </div>
            <button type="button" onClick={link} disabled={busy || !draft.trim()} className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40">
              {busy ? 'Linking…' : 'Link'}
            </button>
            <button type="button" onClick={() => setLinking(false)} className="text-xs text-slate-500 hover:underline">
              Cancel
            </button>
          </div>
          <p className="mt-1.5 text-[11px] text-slate-500">
            The folder has to be shared with the CRM&apos;s service account first; the client page says which address. Shared drives need a Manager to add it.
          </p>
          {error && <p className="mt-1 text-xs text-red-700">{error}</p>}
        </div>
      )}

      {open && row.folders.length > 0 && (
        <div className="border-t border-slate-100 px-4 pb-4">
          {/* The same read-only browser the client page shows: live from
              Drive, click a file to open it there (view, download, share). */}
          <DriveFolderFiles clientId={row.id} driveFolderId={row.folders[0]} />
          {row.folders.length > 1 && (
            <p className="mt-2 text-[11px] text-slate-500">
              Images from every linked folder are shown together. Use the folder buttons above to open a specific one in Drive.
            </p>
          )}
        </div>
      )}
    </Card>
  )
}

/** Landing pages: one client's list, with add, copy, edit and remove. */
function PagesCard({ row, onChange }) {
  return (
    <Card padding="none" className="px-4 py-3">
      <div className="mb-1 flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold text-slate-900">
            <Link to={`/client/${row.id}#landing-pages`} className="hover:underline">
              {row.name}
            </Link>
          </p>
          <p className="truncate text-xs text-slate-500">
            {row.industry || 'Client'}
            {row.internal ? ' · internal' : ''}
          </p>
        </div>
        {row.pages.length === 0 ? <Pill tone="amber">No page yet</Pill> : <Pill tone="blue">{row.pages.length} page{row.pages.length === 1 ? '' : 's'}</Pill>}
      </div>
      <LandingPagesList clientId={row.id} clientName={row.name} pages={row.pages} onChange={onChange} compact />
    </Card>
  )
}

const SECTION_META = {
  studio: {
    title: 'Make ads',
    hint: 'Pick a client. Make Static Ads opens on their page and writes the ads from their brief, with their photo and logo: 3 in the looks the Studio chooses, or tick templates below first (one and how many, or a few for one each). Edit any of them, then save them all. Or open it empty to design by hand.',
  },
  drive: {
    title: 'Google Drive',
    hint: 'Every client’s linked folders. Open in Drive to download or upload; browse here to see what is in them.',
  },
  pages: {
    title: 'Landing pages',
    hint: 'Every client’s pages in one list. Copy a link, open it, or add the new one so the team can find it. Clients with none are at the top.',
  },
  forms: {
    title: 'Create lead form',
    hint: 'Pick the client. Their instant form builder opens on their page: pick the questions, write the intro and the thank-you page, add a cover photo, and see it on a phone as you go. The form is made on their Facebook Page.',
  },
  publish: {
    title: 'Publish',
    hint: 'Pick the client. Their publish page has the videos and the saved statics side by side, newest first, then the words, where it goes and the button. Everything is created paused. "Build a funnel" on a card opens the funnel builder instead.',
  },
}

export default function ContentPage() {
  const [params, setParams] = useSearchParams()
  const tab = params.get('tab') || ''
  // The template plan for "Make ads": which looks are ticked (in order) and
  // how many; carried to the client page in the link (?templates=a,b&make=N).
  const [picked, setPicked] = useState([])
  const [count, setCount] = useState(3)
  const [choosing, setChoosing] = useState(false)
  const plan = templatesFor(picked, count)
  const makeN = plan.length || count
  const makeHref = (id) => `/client/${id}?open=studio&make=${makeN}${plan.length ? `&templates=${plan.join(',')}` : ''}`
  const [data, setData] = useState(null)
  const [drops, setDrops] = useState(null)
  // The static board's rows: clients with a dropped image waiting.
  const [staticRows, setStaticRows] = useState(null)
  // The raw client rows, for the drop zone: it needs the Meta account id,
  // which the rollup rows do not carry.
  const [clientRows, setClientRows] = useState([])
  const [error, setError] = useState('')
  const [q, setQ] = useState('')

  const load = async () => {
    try {
      const [clients, saved, published, videos, files, reset, synced, pages, statics] = await Promise.all([
        supabase.from('clients').select('id,name,industry,archived,is_internal,drive_folder_id,extra_drive_folder_ids,meta_ad_account_id,meta_page_id,paused_at,bot_full_meta').order('name'),
        fetchAllRows(() => supabase.from('saved_ads').select('client_id,created_at').order('created_at').order('id')),
        fetchAllRows(() => supabase.from('published_ads').select('client_id,created_at,status,size_key,video_id,ad_name,stamp').order('created_at').order('id')),
        supabase.from('ad_videos').select('client_id,created_at,status,meta_video_id,thumb_url,storage_path,file_name,drop_dismissed_at'),
        // Only the clips: the table also holds every photo ever uploaded.
        supabase.from('client_files').select('client_id,storage_path,file_name,date_uploaded,uploaded_by,drop_note,drop_dismissed_at').ilike('file_type', 'video/%'),
        // "Start fresh": clips from before this moment are not new.
        supabase.from('app_settings').select('value').eq('key', DROPS_RESET_KEY).maybeSingle(),
        // The newest ad Meta reports per client, whether or not the CRM made
        // it. An account run from Ads Manager still has ads.
        supabase.from('client_newest_ad').select('client_id,ad_id,ad_name,first_seen,is_video'),
        // A missing table must not take the whole tab down with it.
        fetchAllLandingPages().catch(() => []),
        // The editor's dropped statics (src/lib/staticDrops.js): only the
        // files the static drop zone put in, never the Studio's own saves.
        supabase.from('client_files').select('client_id,storage_path,file_name,date_uploaded,uploaded_by,drop_note,drop_dismissed_at,made_by_bot,bot_approved_at,bot_approved_by').eq('drop_kind', 'static'),
      ])
      if (clients.error) throw clients.error
      if (videos.error) throw videos.error
      setData(sortForContent(rollupClients(clients.data || [], saved, published, videos.data || [], pages)))
      setDrops(videoDrops(clients.data || [], [...published, ...syncedAdRows(synced?.data || [])], videos.data || [], new Date(), files.data || [], reset?.data?.value || ''))
      setStaticRows(staticDrops(clients.data || [], published, statics?.data || [], new Date(), reset?.data?.value || ''))
      setClientRows(clients.data || [])
      setError('')
    } catch (err) {
      setError(err.message)
      setData([])
    }
  }

  useEffect(() => {
    load()
  }, [])

  // Clears every "new clip dropped in" flag: anything already in the CRM
  // stops counting, and only clips dropped from now on show.
  const resetDrops = async () => {
    const { error: err } = await supabase
      .from('app_settings')
      .upsert({ key: DROPS_RESET_KEY, value: new Date().toISOString(), updated_at: new Date().toISOString() }, { onConflict: 'key' })
    if (err) {
      setError(err.message)
      return
    }
    await load()
  }

  const stats = useMemo(() => (data ? { ...hubStats(data), drops: drops ? dropStats(drops) : null } : null), [data, drops])
  const rows = useMemo(() => (data ? searchClients(data, q) : []), [data, q])
  const openTab = (key) => setParams(key ? { tab: key } : {})
  const meta = SECTION_META[tab]

  return (
    <Layout
      title={meta ? meta.title : 'Content'}
      subtitle={meta ? meta.hint : 'Design it, find it, ship it. Every client behind each door.'}
      actions={
        meta ? (
          <button type="button" onClick={() => openTab('')} className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-700 hover:bg-slate-50">
            ← All content
          </button>
        ) : null
      }
    >
      {error && (
        <Card tone="danger" padding="sm" className="mb-3 text-sm text-red-800">
          {error}
        </Card>
      )}

      {!meta ? (
        /* THE HUB: three doors, and under them the week's video board,
           because the week's job is the video board. */
        <div className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5" data-doors>
            {DOORS.map((d) => (
              <Door key={d.key} door={d} stats={stats} onOpen={() => openTab(d.key)} />
            ))}
          </div>
          {/* The two drop boxes side by side, the clips on the left and the
              finished images on the right, each as deep as the other ("make
              the videos and statics box drops be side by side where the
              video one is now; they can be larger deeper boxes"). */}
          <div className="grid gap-4 xl:grid-cols-2 xl:items-stretch" data-drop-boxes>
            <VideoDropBoard rows={drops} clients={clientRows} onDropped={load} onReset={resetDrops} compact className="h-full min-h-[28rem]" />
            <StaticDropBoard rows={staticRows} clients={clientRows} onDropped={load} className="h-full min-h-[28rem]" />
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Door switcher + search, so moving between the three is one click. */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-xl bg-slate-100 p-1 text-sm">
              {DOORS.map((d) => (
                <button
                  key={d.key}
                  type="button"
                  onClick={() => openTab(d.key)}
                  className={`rounded-lg px-3.5 py-1.5 font-medium transition ${tab === d.key ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
                >
                  {d.title}
                </button>
              ))}
            </div>
            <div className="ml-auto w-56">
              <Input size="sm" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a client" />
            </div>
          </div>

          {/* THE WEEK'S BOARD, then every client. One click on a client is
              their publish page with the clips and the saved statics; the
              funnel builder is the small link on the card. */}
          {tab === 'publish' && !q && (
            <div className="grid gap-4 xl:grid-cols-2 xl:items-stretch" data-drop-boxes>
              <VideoDropBoard rows={drops} clients={clientRows} onDropped={load} onReset={resetDrops} className="h-full" />
              <StaticDropBoard rows={staticRows} clients={clientRows} onDropped={load} className="h-full" />
            </div>
          )}

          {tab === 'publish' && (
            <p className="text-xs font-medium text-slate-700">Publish: pick the client</p>
          )}

          {/* THE PLAN. What clicking a client below makes: 3 ads in the looks
              the Studio chooses, or the templates ticked here. The picker is
              folded until asked for, so the door stays one click. */}
          {tab === 'studio' && (
            <div className="rounded-2xl border border-orange-200 bg-orange-50/60 p-3" data-make-plan>
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="font-semibold text-orange-900" data-make-plan-label>
                  {planLabel(picked, count)} for the client you click.
                </span>
                <span className="text-xs text-orange-800">
                  {plan.length ? 'Each ad written to its template.' : 'The Studio picks the templates from the words and the season.'}
                </span>
                <button
                  type="button"
                  onClick={() => setChoosing((v) => !v)}
                  className="rounded-lg border border-orange-300 bg-white px-2.5 py-1 text-xs font-medium text-orange-900 hover:bg-orange-100"
                  data-choose-templates
                >
                  {choosing ? 'Hide the templates' : picked.length ? 'Change the templates' : 'Choose templates'}
                </button>
                {picked.length > 0 && (
                  <button type="button" onClick={() => setPicked([])} className="text-xs text-slate-500 underline hover:text-slate-800">
                    Let the Studio pick
                  </button>
                )}
              </div>
              {choosing && (
                <div className="mt-3">
                  <LookPicker picked={picked} onPicked={setPicked} count={count} onCount={setCount} />
                </div>
              )}
            </div>
          )}

          {data === null ? (
            <p className="text-sm text-slate-500">Loading…</p>
          ) : rows.length === 0 ? (
            <Card padding="lg" className="text-center text-sm text-slate-500">
              No client matches.
            </Card>
          ) : tab === 'drive' ? (
            <div className="space-y-2">
              {rows.map((r) => (
                <DriveCard key={r.id} row={r} onLinked={load} />
              ))}
            </div>
          ) : tab === 'pages' ? (
            <div className="space-y-2">
              {/* Clients with no page yet first: that is the gap to fill. */}
              {[...rows]
                .sort((a, b) => ((a.pages.length === 0) === (b.pages.length === 0) ? 0 : a.pages.length === 0 ? -1 : 1))
                .map((r) => (
                  <PagesCard key={r.id} row={r} onChange={load} />
                ))}
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {rows.map((r) => (
                <ClientCard
                  key={r.id}
                  row={r}
                  href={tab === 'studio' ? makeHref(r.id) : tab === 'forms' ? `/client/${r.id}?open=form` : `/publish/${r.id}`}
                  primary={tab === 'studio' ? `${planLabel(picked, count)} →` : tab === 'forms' ? 'Create a lead form →' : 'Publish videos and statics →'}
                  secondary={
                    tab === 'studio'
                      ? { href: `/client/${r.id}?open=studio`, label: 'Open empty' }
                      : tab === 'forms'
                        ? null
                        : { href: `/funnel/${r.id}`, label: 'Build a funnel' }
                  }
                  lines={
                    tab === 'forms' ? (
                      <Pill tone={r.metaPage ? 'blue' : 'amber'}>{r.metaPage ? 'Facebook Page set' : 'No Facebook Page ID yet'}</Pill>
                    ) : tab === 'studio' ? (
                      <>
                        <Pill tone={r.saved ? 'blue' : 'slate'}>{r.saved} saved ad{r.saved === 1 ? '' : 's'}</Pill>
                        <Pill tone={r.folders.length ? 'blue' : 'amber'}>{r.folders.length ? 'Drive linked' : 'No Drive folder'}</Pill>
                        {r.lastActivity && <Pill>last work {ago(r.lastActivity)}</Pill>}
                      </>
                    ) : (
                      <>
                        <Pill tone={r.saved ? 'green' : 'slate'}>{r.saved} ad{r.saved === 1 ? '' : 's'} ready</Pill>
                        <Pill tone={r.videos ? 'green' : 'slate'}>{r.videos} video{r.videos === 1 ? '' : 's'}</Pill>
                        <Pill tone={r.live ? 'blue' : 'slate'}>{r.live} live</Pill>
                        {r.lastPublished && <Pill>published {ago(r.lastPublished)}</Pill>}
                      </>
                    )
                  }
                />
              ))}
            </div>
          )}
        </div>
      )}
    </Layout>
  )
}
