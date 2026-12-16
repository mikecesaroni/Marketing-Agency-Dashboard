// The CRM updates post for a landing page: one short line, then a phone
// picture of the live page. The post itself is sent from the database
// (supabase/slack-page-and-optimize.sql, and the same two functions in
// supabase/slack-landing-page-preview-fix.sql) through the same incoming
// webhook the ad publish updates use (public.slack_webhook, vault
// slack_webhook_url). This module is that message, so a check can build a
// sample without a database. The SQL builds the same shape. Change them
// together.
//
// Screenshots are addresses Slack fetches. Nothing here runs a browser.
// Microlink's embed link returns the picture. The address waits until the
// load event and then 8000 milliseconds (waitUntil=load&waitForTimeout=8000)
// so an embedded HighLevel form is painted. A HighLevel form iframe
// (api.leadconnectorhq.com) appears 3–6 seconds after load, and networkidle
// never settles on those pages, so a shot taken earlier is a blank white
// box. A key is not put in the address: the address is visible in the channel.

const TEXT = 3000

const oneLine = (value) => String(value ?? '').replace(/\s+/g, ' ').trim()

/** Drops a tax id and asterisks, the way the channel line does, without Slack escapes. */
export function channelWords(raw) {
  return oneLine(String(raw ?? '').replace(/\b\d{2}-?\d{7}\b/g, '')).replace(/\*/g, '').trim()
}

/** Slack mrkdwn: the words, then &, < and > escaped so a name cannot break the line. */
export function channelPlain(raw) {
  return channelWords(raw).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/** The offer, one short line, or ''. */
export function offerText(raw, max = 140) {
  const text = channelWords(raw)
  if (!text) return ''
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`
}

const ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  rsquo: "'",
  lsquo: "'",
  rdquo: '"',
  ldquo: '"',
  ndash: '-',
  mdash: '-',
  hellip: '...',
}

function decode(value) {
  return String(value ?? '')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => {
      const n = parseInt(h, 16)
      return Number.isFinite(n) ? String.fromCodePoint(n) : _
    })
    .replace(/&#(\d+);/g, (_, d) => {
      const n = Number(d)
      return Number.isFinite(n) ? String.fromCodePoint(n) : _
    })
    .replace(/&([a-z]+);/gi, (m, name) => ENTITIES[name.toLowerCase()] ?? m)
}

function metaContent(html, attr, key) {
  const source = String(html || '')
  const a = new RegExp(`<meta\\b[^>]*\\b${attr}\\s*=\\s*["']${key}["'][^>]*\\bcontent\\s*=\\s*["']([^"']*)["']`, 'i')
  const b = new RegExp(`<meta\\b[^>]*\\bcontent\\s*=\\s*["']([^"']*)["'][^>]*\\b${attr}\\s*=\\s*["']${key}["']`, 'i')
  return decode((source.match(a)?.[1] || source.match(b)?.[1] || '').replace(/\s+/g, ' ').trim())
}

/**
 * The headline offer on a page: the first h1, then og:title, then the meta
 * description, then og:description. Blank when none of those are there.
 */
export function offerFromHtml(html) {
  const source = String(html || '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .slice(0, 400000)
  const h1 = source.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1]
  const fromH1 = h1 ? decode(h1.replace(/<[^>]+>/g, ' ')) : ''
  return offerText(fromH1 || metaContent(source, 'property', 'og:title') || metaContent(source, 'name', 'description') || metaContent(source, 'property', 'og:description'))
}

/** An https address on the public web, or ''. http and private hosts are left out of the fetch and the screenshot. */
export function publicHttps(raw) {
  const text = oneLine(raw)
  if (!/^https:\/\/\S+$/.test(text) || /[\s<>|]/.test(text) || text.length > 2000 || text.includes('@')) return ''
  let host = ''
  try {
    const u = new URL(text)
    if (u.protocol !== 'https:') return ''
    host = u.hostname.toLowerCase()
  } catch {
    return ''
  }
  if (!host.includes('.') || host.endsWith('.local') || host.endsWith('.internal') || host === 'localhost' || host.includes(':')) return ''
  const ip = host.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/)
  if (ip) {
    const a = Number(ip[1])
    const b = Number(ip[2])
    if (a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || a >= 224) return ''
  }
  return text
}

/** The address with one trailing slash dropped, so a repeat of the same page is the same key. */
export function urlKey(raw) {
  const live = oneLine(raw)
  if (!/^https?:\/\/\S+$/.test(live) || /[\s<>|]/.test(live)) return ''
  return live.replace(/\/+$/, '')
}

const SHOT = 'https://api.microlink.io/?url='

// waitUntil=load&waitForTimeout=8000: the HighLevel form iframe paints after
// the load event. An address longer than 2000 characters is left out.
function shot(pageUrl, query) {
  const live = publicHttps(pageUrl)
  if (!live) return ''
  const url = `${SHOT}${encodeURIComponent(live)}&screenshot=true&meta=false&embed=screenshot.url&${query}&waitUntil=load&waitForTimeout=8000`
  return url.length <= 2000 ? url : ''
}

/** Desktop and phone Microlink addresses. The channel post uses the phone one. Empty when the page is not a public https address. Both wait for an embedded HighLevel form (waitUntil=load&waitForTimeout=8000). */
export function screenshotUrls(pageUrl) {
  return {
    desktop: shot(pageUrl, 'viewport.width=1280&viewport.height=800'),
    phone: shot(pageUrl, 'viewport.width=390&viewport.height=844&viewport.isMobile=true'),
  }
}

/**
 * Whether this write should tell the channel. A page and a URL are told
 * once: the last posted URL is remembered, and the same one is not sent again.
 *
 * op: 'INSERT' or 'UPDATE'
 * oldUrl / newUrl: the stored addresses
 * oldPrimary / newPrimary: the is_primary flag
 * lastPostedUrl: the URL already sent for this page, or ''
 */
export function shouldAnnounce({ op = 'INSERT', oldUrl = '', newUrl = '', oldPrimary = false, newPrimary = false, lastPostedUrl = '' } = {}) {
  const next = urlKey(newUrl)
  if (!next || !/^https?:\/\//i.test(oneLine(newUrl))) return false
  const posted = urlKey(lastPostedUrl)
  if (posted && posted === next) return false
  if (String(op).toUpperCase() === 'INSERT') return true
  const prev = urlKey(oldUrl)
  const urlChanged = prev !== next
  const becamePrimary = newPrimary === true && oldPrimary !== true
  return urlChanged || becamePrimary
}

function imageBlock(url, alt, title) {
  if (!url) return null
  return {
    type: 'image',
    image_url: url,
    alt_text: channelWords(alt).slice(0, 2000) || title,
    title: { type: 'plain_text', text: title, emoji: false },
  }
}

/**
 * One Slack message. `verb` is "added" for a new page and "published" when
 * the link changes or the page is marked primary. The phone picture follows
 * the sentence. There is no desktop picture. Links do not unfurl.
 */
export function landingPageSlack({ clientName = '', pageName = '', offer = '', url = '', by = '', verb = 'added' } = {}) {
  const who = channelWords(by).slice(0, 80) || 'Someone'
  const client = channelWords(clientName).slice(0, 120) || 'A client'
  const page = channelWords(pageName).slice(0, 120) || 'Landing page'
  const line = offerText(offer)
  const live = oneLine(url)
  const action = verb === 'published' ? 'published' : 'added'
  const whoM = channelPlain(who)
  const clientM = channelPlain(client)
  const pageM = channelPlain(page)
  const offerM = line ? channelPlain(line) : ''
  const section = `:page_facing_up: *${whoM}* ${action} *${pageM}* for *${clientM}*${offerM ? `\n${offerM}` : ''}\n<${live}|View page>`
  const shots = screenshotUrls(live)
  const blocks = [
    { type: 'section', text: { type: 'mrkdwn', text: section.slice(0, TEXT) } },
    imageBlock(shots.phone, `${page} on a phone`, 'Phone'),
  ].filter(Boolean)
  const text = `${who} ${action} a landing page for ${client}: ${page}${line ? `. ${line}` : ''} ${live}`.trim()
  return {
    text,
    blocks,
    unfurl_links: false,
    unfurl_media: false,
  }
}
