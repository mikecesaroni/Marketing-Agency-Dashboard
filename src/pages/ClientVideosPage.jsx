import { useEffect, useMemo, useRef, useState } from 'react'
import { useParams } from 'react-router-dom'
import PortalTabs from '../components/PortalTabs'
import PortalSidebar from '../components/PortalSidebar'
import { Panel } from '../components/reports/kit'
import { detailLine, downloadName, driveFileUrl, frameSrc, idsNeedingMeta, mergeClientVideos, usablePoster, wayToGet } from '../lib/clientVideos'
import { contentCounts, contentFeed, contentSummary, mainFile, mergeClientStatics, otherFiles, sectionsFor, staticDetail, staticDownloadName } from '../lib/clientContent'
import { downloadUrl, publicUrl } from '../lib/clientVideoStore'
import { SIGNED_LINK_AGE, metaLinksRead, portalRead } from '../lib/portalData'
import { useCachedRead } from '../lib/useCachedRead'
import { canShareFiles, fetchAsFile, shareFile } from '../lib/shareFile'

/**
 * A client's content, from the private token in their link: every video ad
 * and every image ad that went live on their account, to watch here and to
 * download or share and post on their own pages. The "Content" tab of the
 * client's one link (it was "Your videos" until 2026-11-30, and keeps the
 * /videos/<token> address so links already sent still work), on the same
 * dark surface as their numbers. No login and no agency chrome; nothing
 * here can change anything. Both lists come through client_videos_load;
 * the files we hold play and download from the bucket, the rest of the
 * videos play from Meta's own copy, fetched when the page opens.
 */

const AGENCY = 'The Working Class Marketing'
const BIG = 'inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl px-3 text-[15px] font-bold transition'
const ORANGE = 'bg-orange-500 text-white shadow-lg shadow-orange-900/30 hover:bg-orange-400'
const OUTLINE = 'border border-white/20 bg-white/[0.04] text-white hover:bg-white/10'

function DownloadIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 4v11M7 10l5 5 5-5M4 19h16" />
    </svg>
  )
}

function ShareIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 15V3M8 7l4-4 4 4M5 12v7a1 1 0 001 1h12a1 1 0 001-1v-7" />
    </svg>
  )
}

/**
 * Share: the file goes to the phone's own share menu, where Instagram,
 * Facebook and "Save to Photos" are. The file is fetched on the first tap
 * and kept, because a browser only opens the menu straight after a tap: a
 * large video can take longer than that, and then the button asks for one
 * more tap, which shares at once.
 */
function ShareButton({ url, name, type, title }) {
  const [state, setState] = useState('idle')
  const file = useRef(null)
  const go = async () => {
    if (state === 'loading') return
    try {
      if (!file.current) {
        setState('loading')
        file.current = await fetchAsFile(url, name, type)
      }
      const out = await shareFile(file.current, title)
      setState(out === 'blocked' ? 'ready' : 'idle')
    } catch {
      setState('error')
    }
  }
  if (state === 'error')
    return (
      <p className="flex min-h-[44px] items-center text-[13px] leading-snug text-slate-400" data-share-error>
        Could not share it. Use Download.
      </p>
    )
  return (
    <button type="button" onClick={go} className={`${BIG} ${state === 'ready' ? ORANGE : OUTLINE}`} data-share data-share-state={state}>
      <ShareIcon />
      {state === 'loading' ? 'Getting it…' : state === 'ready' ? 'Tap to share' : 'Share'}
    </button>
  )
}

/** The words we wrote for the ad, to paste under their own post. */
function CaptionButton({ text }) {
  const [copied, setCopied] = useState(false)
  if (!text) return null
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      // An older browser, or no permission: the selection way.
      const el = document.createElement('textarea')
      el.value = text
      el.setAttribute('readonly', '')
      el.style.position = 'fixed'
      el.style.opacity = '0'
      document.body.appendChild(el)
      el.select()
      document.execCommand('copy')
      el.remove()
    }
    setCopied(true)
    setTimeout(() => setCopied(false), 1800)
  }
  return (
    <button type="button" onClick={copy} title={text} className="mt-2 inline-flex min-h-[40px] w-full items-center justify-center rounded-xl px-3 text-[13px] font-semibold text-slate-300 ring-1 ring-inset ring-white/10 transition hover:bg-white/5" data-caption-copy>
      {copied ? 'Caption copied' : 'Copy the caption'}
    </button>
  )
}

/** The buttons under a video: our file as a download (and a share), else Meta's copy or their Drive, else a word. */
function GetIt({ v, metaReady, canShare }) {
  const way = wayToGet(v)
  if (way === 'download') {
    const name = downloadName(v)
    return (
      <div className={canShare ? 'grid grid-cols-2 gap-2' : ''}>
        <a href={downloadUrl(v.path, name)} download={name} className={`${BIG} ${ORANGE}`} data-video-download>
          <DownloadIcon />
          Download
        </a>
        {canShare && <ShareButton url={publicUrl(v.path)} name={name} type="video/mp4" title={v.name} />}
      </div>
    )
  }
  if (way === 'meta') {
    return (
      <a href={v.metaUrl} target="_blank" rel="noreferrer" className={`${BIG} ${OUTLINE}`} data-video-open>
        <DownloadIcon />
        Open the file
      </a>
    )
  }
  if (way === 'drive') {
    return (
      <a href={driveFileUrl(v.driveId)} target="_blank" rel="noreferrer" className={`${BIG} ${OUTLINE}`} data-video-drive>
        Open in your Google Drive
      </a>
    )
  }
  return (
    <p className="min-h-[44px] text-[13px] leading-snug text-slate-500" data-video-none>
      {metaReady ? 'This one is older than Meta keeps. Reply to your Monday email and we will send the file.' : 'Finding the file…'}
    </p>
  )
}

/** The thing that scrolls an element: the nearest ancestor that does, or null for the window. On this app it is the body, not the window. */
function scrollerOf(el) {
  for (let p = el?.parentElement; p; p = p.parentElement) {
    const flow = getComputedStyle(p).overflowY
    if ((flow === 'auto' || flow === 'scroll') && p.scrollHeight > p.clientHeight + 1) return p
  }
  return null
}

/** True once the element is on screen or close to it, and from then on. So a long page does not open every clip at once. */
function useNear(ref) {
  const [near, setNear] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el || near) return undefined
    if (typeof IntersectionObserver === 'undefined') {
      setNear(true)
      return undefined
    }
    // The margin only reaches past the edge of the thing that scrolls, so it has to be named.
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setNear(true), { root: scrollerOf(el), rootMargin: '600px 0px' })
    io.observe(el)
    return () => io.disconnect()
  }, [ref, near])
  return near
}

function VideoCard({ v, metaReady, canShare }) {
  const src = v.path ? publicUrl(v.path) : v.metaUrl || ''
  // The still before it plays. The cover saved with a video is a link Meta
  // signs for a few days, so most have run out: one that has (by its own
  // stamp, or by failing to load) is dropped, and the card shows a frame of
  // the clip itself instead, which cannot run out.
  const [coverFailed, setCoverFailed] = useState(false)
  const cover = coverFailed ? '' : usablePoster(v)
  useEffect(() => {
    if (!cover) return undefined
    let alive = true
    const img = new Image()
    img.onerror = () => alive && setCoverFailed(true)
    img.src = cover
    return () => {
      alive = false
    }
  }, [cover])
  const frame = useRef(null)
  const near = useNear(frame)
  // The frame is taken half a second in; the first press of play still starts the clip from its start.
  const started = useRef(false)
  const fromTheStart = (e) => {
    if (started.current) return
    started.current = true
    if (e.currentTarget.currentTime < 1) e.currentTarget.currentTime = 0
  }
  return (
    <Panel as="article" className="overflow-hidden" data-video-card={v.adId}>
      {/* The whole clip, whatever its shape: a vertical Reel and a square
          feed clip both sit inside the frame rather than being cropped. */}
      <div ref={frame} className="relative aspect-[4/5] bg-black" data-video-still={!src ? (cover ? 'cover' : 'none') : cover ? 'cover' : 'frame'}>
        {src && cover ? (
          <video src={src} poster={cover} controls preload="none" playsInline className="h-full w-full object-contain" aria-label={v.name} />
        ) : src ? (
          near && <video src={frameSrc(src)} controls preload="metadata" playsInline onPlay={fromTheStart} className="h-full w-full object-contain" aria-label={v.name} />
        ) : cover ? (
          <img src={cover} alt="" loading="lazy" className="h-full w-full object-contain" />
        ) : (
          <div className="flex h-full items-center justify-center px-4 text-center text-xs text-slate-500">{metaReady ? 'Preview not available' : ''}</div>
        )}
      </div>
      <div className="p-3">
        <p className="break-words text-sm font-semibold leading-snug text-white" data-video-name>
          {v.name}
        </p>
        <p className="mt-0.5 text-[12px] text-slate-500" data-video-detail>
          {detailLine(v)}
        </p>
        <div className="mt-3">
          <GetIt v={v} metaReady={metaReady} canShare={canShare} />
        </div>
        <CaptionButton text={v.caption} />
      </div>
    </Panel>
  )
}

/** One image ad: the picture, a download and a share of the portrait size, the other sizes, the caption. */
function ImageCard({ s, canShare }) {
  const main = mainFile(s)
  const rest = otherFiles(s)
  const name = staticDownloadName(s, main)
  return (
    <Panel as="article" className="overflow-hidden" data-image-card={s.stamp}>
      <div className="relative aspect-[4/5] bg-black">
        <img src={publicUrl(main.path)} alt={s.name} loading="lazy" className="h-full w-full object-contain" />
      </div>
      <div className="p-3">
        <p className="break-words text-sm font-semibold leading-snug text-white" data-image-name>
          {s.name}
        </p>
        <p className="mt-0.5 text-[12px] text-slate-500" data-image-detail>
          {staticDetail(s)}
        </p>
        <div className={`mt-3 ${canShare ? 'grid grid-cols-2 gap-2' : ''}`}>
          <a href={downloadUrl(main.path, name)} download={name} className={`${BIG} ${ORANGE}`} data-image-download>
            <DownloadIcon />
            Download
          </a>
          {canShare && <ShareButton url={publicUrl(main.path)} name={name} type="image/png" title={s.name} />}
        </div>
        {rest.length > 0 && (
          <p className="mt-2 text-[13px] leading-relaxed text-slate-400" data-image-sizes>
            Other sizes:{' '}
            {rest.map((f, i) => (
              <span key={f.path}>
                {i > 0 && ' · '}
                <a href={downloadUrl(f.path, staticDownloadName(s, f))} download={staticDownloadName(s, f)} className="font-semibold text-slate-200 underline decoration-white/30 underline-offset-2 hover:text-white" data-image-size={f.size}>
                  {f.label}
                </a>
              </span>
            ))}
          </p>
        )}
        <CaptionButton text={s.caption} />
      </div>
    </Panel>
  )
}

const FILTERS = [
  ['all', 'All'],
  ['videos', 'Videos'],
  ['images', 'Images'],
]

function SectionHeading({ children, count }) {
  return (
    <h2 className="mb-3 text-[12px] font-bold uppercase tracking-[0.18em] text-slate-400">
      {children} <span className="font-semibold tabular-nums text-slate-600">{count}</span>
    </h2>
  )
}

export default function ClientVideosPage() {
  const { token } = useParams()
  // The list, through the cache (src/lib/portalCache.js): the page opens
  // on what was read last and reads again behind it.
  const listRead = portalRead('videos', token)
  const { data, error } = useCachedRead(listRead.key, listRead.loader)
  const [filter, setFilter] = useState('all')

  // Meta's copy of the clips we do not hold, fetched after the list so the
  // page is up at once. Its links are signed and expire, so they are never
  // stored: kept in memory for ten minutes, then asked for again.
  const needMeta = useMemo(() => (data ? idsNeedingMeta(mergeClientVideos(data.videos)) : []), [data])
  const linksRead = metaLinksRead(token, needMeta)
  const { data: metaLinks } = useCachedRead(needMeta.length ? linksRead.key : null, linksRead.loader, { maxAge: SIGNED_LINK_AGE })
  const meta = useMemo(() => metaLinks || new Map(), [metaLinks])
  const metaReady = Boolean(data) && (!needMeta.length || metaLinks !== undefined)

  // The paper of the page to the edges of a phone (it was navy until the
  // tabs went light, 2026-11-30), and the tab named for the client.
  useEffect(() => {
    const was = document.body.style.background
    const title = document.title
    document.body.style.background = '#f8f7f5'
    document.title = data?.client?.name ? `Content for ${data.client.name}` : 'Content'
    return () => {
      document.body.style.background = was
      document.title = title
    }
  }, [data])

  const list = useMemo(() => mergeClientVideos(data?.videos, meta), [data, meta])
  const images = useMemo(() => mergeClientStatics(data?.statics), [data])
  // "All" is one list, newest first, whatever each thing is.
  const feed = useMemo(() => contentFeed(list, images), [list, images])
  // Asked once: whether this phone's share menu takes a file of each kind.
  const share = useMemo(() => ({ video: canShareFiles('video/mp4'), image: canShareFiles('image/png') }), [])

  if (data === undefined) return <div data-portal-page className="min-h-screen bg-[#070b14] p-6 text-sm text-slate-400">Opening your content…</div>
  if (data === null)
    return (
      <div data-portal-page className="min-h-screen bg-[#070b14] p-6">
        <div className="mx-auto max-w-md rounded-2xl border border-white/10 bg-[#0f1626] p-6 text-sm text-slate-300">
          This link is not valid or has been replaced. Reply to your weekly email and we will send a fresh one.
          {error && <p className="mt-2 text-xs text-slate-500">{error}</p>}
        </div>
      </div>
    )

  const name = data.client?.name || 'your company'
  const counts = contentCounts(list, images)
  const show = sectionsFor(filter)
  const showVideos = show.videos && list.length > 0
  const showImages = show.images && images.length > 0
  const grid = 'grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4'

  return (
    <div data-portal-page className="min-h-screen bg-[#070b14] text-slate-200 lg:pl-64" data-client-videos>
      {/* One link, several tabs: this is the content tab. */}
      <PortalSidebar token={token} active="videos" name={name} />
      <div className="mx-auto max-w-6xl px-4 pb-6 pt-2 md:px-8 md:pb-8 md:pt-3 lg:pt-6">
        <PortalTabs token={token} active="videos" dark />
        <header className="mt-5">
          <div className="mb-4 flex items-center gap-2.5">
            <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center overflow-hidden rounded-lg bg-[#f8f7f5]">
              <img src="/brand/wc-mark.jpg" alt="The Working Class" className="h-10 w-10 object-contain" />
            </span>
            <span className="text-sm font-semibold tracking-tight text-slate-200">{AGENCY}</span>
          </div>
          <p className="text-[12px] font-bold uppercase tracking-[0.18em] text-orange-400">Content</p>
          <h1 className="mt-1 break-words text-2xl font-semibold tracking-tight text-white sm:text-3xl">{name}</h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-400" data-videos-summary>
            {contentSummary(list, images)}
            {list.length + images.length > 0 ? ' Post them on your own Facebook, Instagram, Google profile or website: they are yours.' : ''}
          </p>
        </header>

        {counts.all === 0 ? (
          <Panel className="mt-6 p-6 text-sm leading-relaxed text-slate-400" data-videos-empty>
            When we publish a video or an image ad for you it shows up here the same day, to watch, download and post. Want a video sooner? Film a script from the Video scripts tab and send it over.
          </Panel>
        ) : (
          <>
            {/* Only worth a filter when there is some of each. */}
            {counts.videos > 0 && counts.images > 0 && (
              <div className="mt-5 flex gap-2" role="tablist" aria-label="What to show" data-content-filter>
                {FILTERS.map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    role="tab"
                    aria-selected={filter === key}
                    onClick={() => setFilter(key)}
                    className={`min-h-[40px] rounded-full px-4 text-sm font-semibold transition ${filter === key ? 'bg-white text-slate-900' : 'bg-white/[0.06] text-slate-300 hover:bg-white/10'}`}
                    data-filter={key}
                  >
                    {label} <span className="tabular-nums opacity-60">{counts[key]}</span>
                  </button>
                ))}
              </div>
            )}

            {show.feed && (
              <section className="mt-6" data-feed>
                <SectionHeading count={feed.length}>Newest first</SectionHeading>
                <div className={grid}>
                  {feed.map((f) =>
                    f.kind === 'video' ? <VideoCard key={f.key} v={f.item} metaReady={metaReady} canShare={share.video} /> : <ImageCard key={f.key} s={f.item} canShare={share.image} />
                  )}
                </div>
              </section>
            )}

            {showVideos && (
              <section className="mt-6" data-videos>
                <SectionHeading count={list.length}>Videos</SectionHeading>
                <div className={grid}>
                  {list.map((v) => (
                    <VideoCard key={v.adId} v={v} metaReady={metaReady} canShare={share.video} />
                  ))}
                </div>
              </section>
            )}

            {showImages && (
              <section className="mt-6" data-images>
                <SectionHeading count={images.length}>Images</SectionHeading>
                <div className={grid}>
                  {images.map((s) => (
                    <ImageCard key={s.stamp} s={s} canShare={share.image} />
                  ))}
                </div>
              </section>
            )}

            <Panel className="mt-6 p-5 text-sm leading-relaxed text-slate-400" data-videos-help>
              <p className="font-semibold text-slate-200">Posting from your phone</p>
              <p className="mt-1">
                {share.image || share.video ? 'Share opens your phone’s share menu: pick Instagram or Facebook to post it, or Save to put it in your Photos. ' : ''}
                Download puts the file in your Files app on an iPhone or your Downloads on Android. Copy the caption gives you the words we wrote for the ad, ready to paste under your post.
              </p>
              <p className="mt-2">Images come in up to three sizes: Portrait for Facebook and Instagram posts, Square for your Google profile, Story for Stories. Open the file on an older video shows Meta&apos;s copy in a new tab: press and hold the video to save it.</p>
            </Panel>
          </>
        )}

        <footer className="mt-6 px-1 pb-6 text-xs leading-relaxed text-slate-500">
          Every video and image ad we have published on your ad account, newest first. Questions? Reply to your Monday email and a real person answers.
          <div className="mt-1 text-slate-600">{AGENCY}</div>
        </footer>
      </div>
    </div>
  )
}
