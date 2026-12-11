// The ads inside a Slack post to the CRM updates channel.
//
// A publish or a switch-on follows the sentence with each ad: its name, the
// client and the ad set, the picture (a video's thumbnail, with a link to
// the file), the primary text and the headline, and a link to Ads Manager.
// A pause or a switch-off is that sentence alone. No image block, and
// unfurl_links and unfurl_media are false so a link in the line cannot
// preview a picture.
//
// One message, not a thread. The sentence stays the plain-text fallback.
// A missing picture on a publish or a switch-on is left out rather than
// failing the post. Slack allows 50 blocks and 3000 characters in a text field.

const BLOCKS = 50
const TEXT = 3000
const ADS = 20
const PRIMARY = 700

const oneLine = (value) => String(value ?? '').replace(/\s+/g, ' ').trim()
const esc = (value) => oneLine(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const clip = (value, n) => {
  const text = oneLine(value)
  return text.length <= n ? text : `${text.slice(0, Math.max(0, n - 1)).trimEnd()}…`
}

/** An https address Slack can fetch. Anything else is left out of the post. */
export function slackHttps(url) {
  const u = String(url || '').trim()
  if (!u.startsWith('https://') || u.length > 3000 || /[\s<>|]/.test(u)) return ''
  try {
    return new URL(u).protocol === 'https:' ? u : ''
  } catch {
    return ''
  }
}

/** A picture Slack's image block will accept: https, and a png, jpeg or gif when the address says. */
export function slackImageUrl(url) {
  const u = slackHttps(url)
  if (!u) return ''
  const path = u.split('?')[0].split('#')[0]
  const ext = path.match(/\.([a-z0-9]{1,5})$/i)
  // A Meta thumbnail often ends in a size, not a file type. A clip or an svg does not go in an image block.
  if (!ext || /^(png|jpe?g|gif|webp)$/i.test(ext[1]) || /^\d+$/.test(ext[1])) return u
  return ''
}

/** The public address of a file in the client-files bucket. */
export function publicFileUrl(supabaseUrl, path) {
  const base = String(supabaseUrl || '').replace(/\/$/, '')
  const file = String(path || '').trim()
  if (!base.startsWith('https://') || !file || file.startsWith('drive:') || file.includes('..')) return ''
  return slackHttps(`${base}/storage/v1/object/public/client-files/${file.split('/').map(encodeURIComponent).join('/')}`)
}

/**
 * Ads Manager opened on this ad. Empty unless both ids are the numeric ones
 * Meta uses, so a stand-in id never becomes a link to the wrong account.
 */
export function adsManagerUrl(accountId, adId) {
  const act = String(accountId || '').trim().replace(/^act_/i, '')
  const id = String(adId || '').trim()
  if (!/^\d{3,30}$/.test(act) || !/^\d{5,30}$/.test(id)) return ''
  return `https://adsmanager.facebook.com/adsmanager/manage/ads?act=${act}&selected_ad_ids=${id}`
}

/** Prefer a png or jpeg. A webp is kept only when it is the only picture. */
export function bestImage(images) {
  if (!images) return ''
  if (typeof images === 'string') return slackImageUrl(images)
  const urls = ['feed', 'square', 'story'].map((key) => slackImageUrl(images[key])).filter(Boolean)
  return urls.find((url) => /\.(png|jpe?g|gif)(\?|#|$)/i.test(url)) || urls[0] || ''
}

const link = (url, label) => (url ? `<${url}|${esc(label)}>` : '')

function readAd(raw) {
  const ad = raw || {}
  const video = Boolean(ad.video || ad.video_id || ad.kind === 'video')
  return {
    name: clip(ad.name || ad.ad_name || ad.adId || ad.ad_id || 'an ad', 200),
    client: clip(ad.client || ad.client_name || '', 200),
    adset: clip(ad.adset || ad.adset_name || '', 200),
    primaryText: oneLine(ad.primaryText ?? ad.primary_text ?? ''),
    headline: clip(ad.headline || '', 300),
    imageUrl: slackImageUrl(ad.imageUrl || ad.image_url),
    videoUrl: video ? slackHttps(ad.videoUrl || ad.video_url) : '',
    adId: String(ad.adId || ad.ad_id || '').trim(),
    accountId: String(ad.accountId || ad.ad_account_id || '').trim(),
    previewUrl: slackHttps(ad.previewUrl || ad.preview_shareable_link),
  }
}

function adText(ad) {
  const lines = [`*${esc(ad.name)}*`]
  const where = [ad.client, ad.adset ? `ad set ${ad.adset}` : ''].filter(Boolean).join(' · ')
  if (where) lines.push(esc(where))
  if (ad.headline) lines.push(`*Headline:* ${esc(ad.headline)}`)
  const links = [link(ad.previewUrl, 'Preview'), link(adsManagerUrl(ad.accountId, ad.adId), 'Open in Ads Manager'), link(ad.videoUrl, 'Watch the video')].filter(Boolean)
  const head = lines.join('\n')
  const tail = links.length ? `\n${links.join(' · ')}` : ''
  let primary = ad.primaryText
  let text = `${head}${tail}`
  if (primary) {
    const cap = Math.min(primary.length, PRIMARY)
    for (let n = cap; n >= 0; n -= 40) {
      const shown = n < primary.length ? `${primary.slice(0, n).trimEnd()}…` : primary
      const mid = shown ? `\n${esc(shown)}` : ''
      text = `${head}${mid}${tail}`
      if (text.length <= TEXT) break
    }
  }
  if (text.length > TEXT) text = `${head}${tail}`.slice(0, TEXT)
  return text
}

function blocksForAd(raw) {
  const ad = readAd(raw)
  const blocks = [{ type: 'section', text: { type: 'mrkdwn', text: adText(ad) } }]
  if (ad.imageUrl) {
    const title = clip(ad.name || 'Ad creative', 2000)
    blocks.push({
      type: 'image',
      image_url: ad.imageUrl,
      alt_text: clip(`Ad creative: ${title}`, 2000),
      title: { type: 'plain_text', text: title, emoji: false },
    })
  }
  return blocks
}

/**
 * The blocks for each ad, after the summary. `room` is how many blocks are
 * left in the message. Past that, one context line says how many were left out.
 */
export function adCreativeBlocks(ads, { room = 48 } = {}) {
  const list = (Array.isArray(ads) ? ads : []).filter(Boolean)
  const blocks = []
  let shown = 0
  for (const ad of list) {
    if (shown >= ADS) break
    const piece = blocksForAd(ad)
    const more = list.length - shown - 1
    const reserve = more > 0 ? 1 : 0
    if (blocks.length + piece.length + reserve > room) break
    blocks.push(...piece)
    shown += 1
  }
  const hidden = list.length - shown
  if (hidden > 0 && blocks.length < room) {
    blocks.push({ type: 'context', elements: [{ type: 'mrkdwn', text: `And ${hidden} more ${hidden === 1 ? 'ad' : 'ads'} in this same post.` }] })
  }
  return blocks.slice(0, room)
}

/**
 * One Slack message. `summary` is the sentence the channel already gets,
 * kept as `text` and, when pictures are included, as the first block.
 *
 * `images` is true for a publish or a switch-on: each ad follows in the
 * same message, picture included. It is false for a pause or a switch-off:
 * the sentence only, with unfurling off, even when the ads passed in have
 * a picture. The caller decides. Default true, so a publish stays as it was.
 */
export function adCreativeSlack({ summary = '', ads = [], images = true } = {}) {
  const text = String(summary ?? '').trim()
  if (!images) return { text, unfurl_links: false, unfurl_media: false }
  const blocks = []
  if (text) blocks.push({ type: 'section', text: { type: 'mrkdwn', text: text.slice(0, TEXT) } })
  blocks.push(...adCreativeBlocks(ads, { room: BLOCKS - blocks.length }))
  return { text, blocks: blocks.slice(0, BLOCKS) }
}

/**
 * The ads a status change should show. An ad is itself. An ad set is each
 * ad already read with it. A campaign is not expanded.
 *
 * ads: { id, name, adset_id | ad_set_id }
 * adsets: { id, name }
 */
export function adsForStatus({ level, id, name, ads = [], adsets = [], clientName = '', accountId = '' } = {}) {
  const sets = new Map((adsets || []).map((set) => [String(set.id), String(set.name || set.id)]))
  const setIdOf = (ad) => String(ad.ad_set_id || ad.adset_id || '')
  if (level === 'ad') {
    const ad = (ads || []).find((item) => String(item.id) === String(id))
    return [{ name: name || ad?.name || id, client: clientName, adset: sets.get(setIdOf(ad || {})) || '', adId: String(id), accountId }]
  }
  if (level !== 'adset' && level !== 'ad_set') return []
  return (ads || [])
    .filter((ad) => setIdOf(ad) === String(id))
    .map((ad) => ({ name: ad.name || ad.id, client: clientName, adset: name || sets.get(String(id)) || '', adId: String(ad.id), accountId }))
}

const by = (rows, key) => {
  const map = new Map()
  for (const row of rows || []) {
    const id = String(row?.[key] ?? '').trim()
    if (id && !map.has(id)) map.set(id, row)
  }
  return map
}

/**
 * Fills picture and copy from rows the CRM already stored. Nothing here
 * calls Meta. A field the caller already has is kept.
 *
 * published: published_ads rows. saved: saved_ads. files: client_files.
 * videos: ad_videos rows, with thumb_url, storage_path and copy.
 */
export function decorateAds(ads, { published = [], saved = [], files = [], videos = [], supabaseUrl = '', clientName = '', accountId = '' } = {}) {
  const publishedById = by(published, 'ad_id')
  const savedByStamp = by(saved, 'stamp')
  const videoById = by(videos, 'meta_video_id')
  const pictures = new Map()
  for (const file of files || []) {
    const path = String(file?.storage_path || '')
    const match = path.match(/\/(\d+)-(\w+)\.(png|jpe?g|gif|webp)$/i)
    if (!match) continue
    const url = publicFileUrl(supabaseUrl, path)
    if (!url) continue
    if (!pictures.has(match[1])) pictures.set(match[1], {})
    pictures.get(match[1])[match[2].toLowerCase()] = url
  }
  return (Array.isArray(ads) ? ads : []).filter(Boolean).map((ad) => {
    const pub = publishedById.get(String(ad.adId || ad.ad_id || '')) || {}
    const stamp = String(pub.stamp || ad.stamp || '')
    const video = videoById.get(String(pub.video_id || ad.video_id || '')) || {}
    const copy = video.copy && typeof video.copy === 'object' ? video.copy : {}
    const row = stamp ? savedByStamp.get(stamp) || {} : {}
    const image = slackImageUrl(ad.imageUrl || ad.image_url) || bestImage(pictures.get(stamp)) || slackImageUrl(video.thumb_url)
    const file = video.storage_path ? publicFileUrl(supabaseUrl, video.storage_path) : ''
    const videoUrl = slackHttps(ad.videoUrl || ad.video_url) || file
    const isVideo = Boolean(ad.video || ad.kind === 'video' || pub.video_id || ad.video_id || video.meta_video_id)
    return {
      ...ad,
      name: ad.name || ad.ad_name || pub.ad_name || ad.adId || ad.ad_id || 'an ad',
      ad_name: ad.ad_name || ad.name || pub.ad_name || null,
      client: ad.client || clientName,
      adset: ad.adset || ad.adset_name || pub.adset_name || '',
      adset_name: ad.adset_name || ad.adset || pub.adset_name || '',
      primary_text: ad.primary_text || ad.primaryText || row.primary_text || copy.primary_text || '',
      primaryText: ad.primaryText || ad.primary_text || row.primary_text || copy.primary_text || '',
      headline: ad.headline || row.headline || copy.headline || '',
      image_url: image,
      imageUrl: image,
      video_url: isVideo ? videoUrl : '',
      videoUrl: isVideo ? videoUrl : '',
      video_id: ad.video_id || pub.video_id || video.meta_video_id || null,
      ad_id: ad.ad_id || ad.adId || pub.ad_id || '',
      adId: ad.adId || ad.ad_id || pub.ad_id || '',
      ad_account_id: ad.ad_account_id || ad.accountId || pub.ad_account_id || accountId || '',
      accountId: ad.accountId || ad.ad_account_id || pub.ad_account_id || accountId || '',
      campaign_name: ad.campaign_name,
    }
  })
}

/**
 * The same fill, read from the CRM. A failure throws so the caller can post
 * the names it already has. No Meta call.
 */
export async function storedCreatives({ supabase, supabaseUrl = '', clientId, clientName = '', accountId = '', ads = [] }) {
  const list = (Array.isArray(ads) ? ads : []).filter(Boolean)
  const ids = [...new Set(list.map((ad) => String(ad.adId || ad.ad_id || '').trim()).filter(Boolean))]
  if (!ids.length) return decorateAds(list, { supabaseUrl, clientName, accountId })
  const published = await supabase.from('published_ads').select('ad_id, ad_name, stamp, video_id, adset_name, ad_account_id').eq('client_id', clientId).in('ad_id', ids)
  if (published.error) throw new Error(published.error.message)
  const rows = published.data || []
  const stamps = [...new Set(rows.map((row) => String(row.stamp || '').trim()).filter(Boolean))]
  const videoIds = [...new Set(rows.map((row) => String(row.video_id || '').trim()).filter(Boolean))]
  const [saved, files, clips] = await Promise.all([
    stamps.length ? supabase.from('saved_ads').select('stamp, primary_text, headline').eq('client_id', clientId).in('stamp', stamps) : Promise.resolve({ data: [], error: null }),
    stamps.length ? supabase.from('client_files').select('storage_path').eq('client_id', clientId) : Promise.resolve({ data: [], error: null }),
    videoIds.length ? supabase.from('ad_videos').select('meta_video_id, thumb_url, storage_path, copy').eq('client_id', clientId).in('meta_video_id', videoIds) : Promise.resolve({ data: [], error: null }),
  ])
  for (const result of [saved, files, clips]) if (result.error) throw new Error(result.error.message)
  return decorateAds(list, { published: rows, saved: saved.data || [], files: files.data || [], videos: clips.data || [], supabaseUrl, clientName, accountId })
}
