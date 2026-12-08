// The Bot door: add and edit a client's landing pages.
//
// add_landing_page { client_id, name, url, primary?, why }
// update_landing_page { client_id, landing_page_id, name?, url?, primary?, why }
//
// The rows are landing_pages, the same table Content > Landing pages writes.
// name is the label. url is stored as an https address. purpose on a new
// row is other, which is what the form saves when nobody picks one. notes
// stays empty. added_by is the Bot. There is no delete.
//
// primary true sets is_primary. Publish uses a marked row ahead of the
// newest Meta page (src/lib/landingPages.js). One client has one marked
// row: the previous mark is cleared, and that clear is its own log row.
// The list itself has no primary switch. A row with the flag off is still
// the page publish uses when the usual order picks it.
//
// Needs you_may.edit_landing_pages. Full access turns that on. The key's
// hands have to be on. A real change is one bot_actions row and counts
// toward the day's changes. A duplicate url, and an update that changes
// nothing, write no row. There is no Put back button. Call
// update_landing_page again with the previous name, url and primary. A
// person removes an added page on the client page. The hosted page is
// not touched.
//
// Plain JavaScript with the database handed in, bundled into model.js
// (`npm run bot-model`) and run in Node by scripts/check-bot-door.mjs.

import { landingPagesForBot, pageTitle } from '../../../src/lib/landingPages.js'
import { handsLimits, handsPowers, spendsAChange } from './handsActions.js'
import { readLandingPages } from './landingPages.js'

const NOT_ON = 'This key can only propose. An admin turns on "Let it act on its own" for it on the Team page. Until then, use propose.'
const NOT_TICKED = 'This key may not edit landing pages. An admin ticks "Edit landing pages" for it on the Team page. Until then, propose it in a note.'
const URL_ERROR = 'url has to be an https address, like https://example.com/your-page.'
const clip = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n)

/** The address with the host lower-cased and one trailing slash dropped, so a repeat is the same row. */
function addressKey(url) {
  try {
    const u = new URL(String(url || '').trim())
    const path = u.pathname.replace(/\/+$/, '')
    return `${u.protocol}//${u.hostname}${path}${u.search}`
  } catch {
    return String(url || '').trim().replace(/\/+$/, '')
  }
}

/** An https URL, or an error. A bare host and http are refused. */
function httpsUrl(raw) {
  const text = String(raw ?? '').trim()
  if (!text) return { error: `url is needed: an https address, like https://example.com/your-page.` }
  if (/\s/.test(text) || /^http:\/\//i.test(text)) return { error: URL_ERROR }
  let u
  try {
    u = new URL(text)
  } catch {
    return { error: URL_ERROR }
  }
  if (u.protocol !== 'https:' || !u.hostname.includes('.')) return { error: URL_ERROR }
  return { url: u.toString() }
}

function cleanName(raw) {
  if (raw === undefined || raw === null) return { missing: true }
  const name = String(raw).replace(/\s+/g, ' ').trim()
  if (!name) return { error: 'name is needed, up to 200 characters.' }
  if (name.length > 200) return { error: 'name has to be 200 characters or fewer.' }
  return { name }
}

function cleanPrimary(raw) {
  if (raw === undefined) return { missing: true }
  if (raw !== true && raw !== false) return { error: 'primary has to be true or false.' }
  return { primary: raw }
}

function snapshot(row, primary) {
  return { id: row.id, name: pageTitle(row), url: String(row.url || '').trim(), purpose: row.purpose || 'other', primary: primary === true }
}

function samePage(row, url) {
  return addressKey(row?.url) === addressKey(url)
}

async function writeLog(supabase, row) {
  const written = await supabase.from('bot_actions').insert(row)
  if (written.error) throw new Error(written.error.message)
}

/**
 * add_landing_page and update_landing_page.
 * A duplicate url returns the saved row with changed false.
 * primary true clears the previous is_primary and logs that too.
 */
export async function landingPageActions({ supabase, action, body, bot, key, client, now = new Date() }) {
  const powers = handsPowers(key)
  if (!powers.acting) return { status: 403, body: { error: NOT_ON, you_can_act: false, you_may: { edit_landing_pages: false } } }
  if (!powers.edit_landing_pages) return { status: 403, body: { error: NOT_TICKED, you_may: { edit_landing_pages: false } } }

  const why = clip(body.why, 500)
  if (!why) return { status: 400, body: { error: 'why is needed: the reason, up to 500 characters.' } }

  const adding = action === 'add_landing_page'
  const name = cleanName(body.name)
  if (name.error) return { status: 400, body: { error: name.error } }
  if (adding && name.missing) return { status: 400, body: { error: 'name is needed, up to 200 characters.' } }

  const primary = cleanPrimary(body.primary)
  if (primary.error) return { status: 400, body: { error: primary.error } }
  const wantPrimary = primary.missing ? (adding ? false : undefined) : primary.primary

  let url = null
  if (adding || body.url !== undefined) {
    const checked = httpsUrl(body.url)
    if (checked.error) return { status: 400, body: { error: adding && !String(body.url ?? '').trim() ? 'url is needed: an https address, like https://example.com/your-page.' : checked.error } }
    url = checked.url
  }

  const pages = await readLandingPages(supabase, client.id)
  const pageId = String(body.landing_page_id || '').trim()
  const current = adding ? null : pages.find((p) => String(p.id) === pageId)
  if (!adding && !pageId) return { status: 400, body: { error: 'landing_page_id is needed: the id from the landing_pages action.' } }
  if (!adding && !current) return { status: 400, body: { error: 'That landing page is not on this client. Nothing was written.' } }
  if (!adding && name.missing && url === null && wantPrimary === undefined) return { status: 400, body: { error: 'Say what to change: name, url or primary.' } }

  const duplicate = pages.find((p) => url && samePage(p, url) && String(p.id) !== String(current?.id || ''))
  if (duplicate) {
    const saved = landingPagesForBot(pages).find((p) => String(p.id) === String(duplicate.id))
    return {
      status: 200,
      body: {
        client_id: client.id,
        name: client.name,
        changed: false,
        landing_page: saved,
        note: 'That URL is already saved for this client. Nothing was written.',
      },
    }
  }

  const storedName = current ? String(current.label || '').replace(/\s+/g, ' ').trim() : ''
  const nextName = name.missing ? pageTitle(current) : name.name
  const nextUrl = url || String(current.url)
  const nextPrimary = wantPrimary === undefined ? current.is_primary === true : wantPrimary
  const wasPrimary = current ? current.is_primary === true : false
  const nameChanged = !adding && !name.missing && name.name !== storedName
  const urlChanged = !adding && url !== null && addressKey(url) !== addressKey(current.url)
  const primaryChanged = adding ? nextPrimary : nextPrimary !== wasPrimary
  if (!adding && !nameChanged && !urlChanged && !primaryChanged) {
    return {
      status: 200,
      body: {
        client_id: client.id,
        name: client.name,
        changed: false,
        landing_page: landingPagesForBot(pages).find((p) => String(p.id) === String(current.id)),
        note: 'Nothing was different. Nothing was written.',
      },
    }
  }

  const olds = nextPrimary ? pages.filter((p) => p.is_primary === true && String(p.id) !== String(current?.id || '')) : []
  const needed = 1 + olds.length
  const limits = handsLimits(key)
  const dayAgo = new Date(now.getTime() - 86400000).toISOString()
  const mine = await supabase.from('bot_actions').select('kind, status').eq('bot', bot).gte('created_at', dayAgo)
  if (mine.error) throw new Error(mine.error.message)
  const used = (mine.data || []).filter(spendsAChange).length
  const left = Math.max(0, limits.max_per_day - used)
  if (used >= limits.max_per_day || needed > left) {
    const error = used >= limits.max_per_day
      ? `You have made ${limits.max_per_day} changes in the last day, which is your limit. Propose the rest.`
      : `This would be ${needed} changes and you have ${left} left today. Propose the rest.`
    return { status: 400, body: { error, changes_left_today: left } }
  }

  const stamp = now.toISOString()
  const cleared = []
  for (const old of olds) {
    const saved = await supabase.from('landing_pages').update({ is_primary: false, updated_at: stamp }).eq('id', old.id)
    if (saved.error) {
      await writeLog(supabase, {
        client_id: client.id,
        bot,
        kind: 'update_landing_page',
        platform: 'crm',
        level: 'landing_page',
        object_id: old.id,
        object_name: pageTitle(old),
        before: snapshot(old, true),
        after: snapshot({ ...old, is_primary: false }, false),
        summary: `Could not clear the primary landing page "${pageTitle(old)}" on ${client.name}`,
        why,
        status: 'failed',
        result: clip(saved.error.message, 500),
      })
      return { status: 500, body: { error: 'The landing page could not be saved.' } }
    }
    cleared.push(old)
  }

  const id = adding ? crypto.randomUUID() : current.id
  const before = adding ? {} : snapshot(current, wasPrimary)
  const after = { id, name: nextName, url: nextUrl, purpose: adding ? 'other' : current.purpose || 'other', primary: nextPrimary }
  const patch = adding
    ? { id, client_id: client.id, url: nextUrl, label: nextName, purpose: 'other', notes: '', added_by: bot, is_primary: nextPrimary, updated_at: stamp }
    : { ...(nameChanged ? { label: nextName } : {}), ...(urlChanged ? { url: nextUrl } : {}), ...(primaryChanged ? { is_primary: nextPrimary } : {}), updated_at: stamp }
  const saved = adding
    ? await supabase.from('landing_pages').insert(patch)
    : await supabase.from('landing_pages').update(patch).eq('id', current.id)
  if (saved.error) {
    for (const old of cleared) {
      const back = await supabase.from('landing_pages').update({ is_primary: true, updated_at: stamp }).eq('id', old.id)
      if (back.error) {
        await writeLog(supabase, {
          client_id: client.id,
          bot,
          kind: 'update_landing_page',
          platform: 'crm',
          level: 'landing_page',
          object_id: old.id,
          object_name: pageTitle(old),
          before: snapshot(old, true),
          after: snapshot({ ...old, is_primary: false }, false),
          summary: `Cleared the primary landing page "${pageTitle(old)}" on ${client.name}`,
          why,
          status: 'done',
        })
      }
    }
    await writeLog(supabase, {
      client_id: client.id,
      bot,
      kind: adding ? 'add_landing_page' : 'update_landing_page',
      platform: 'crm',
      level: 'landing_page',
      object_id: id,
      object_name: nextName,
      before,
      after,
      summary: `Could not ${adding ? 'add' : 'update'} the landing page "${nextName}" on ${client.name}`,
      why,
      status: 'failed',
      result: clip(saved.error.message, 500),
    })
    return { status: 500, body: { error: 'The landing page could not be saved.' } }
  }

  for (const old of cleared) {
    await writeLog(supabase, {
      client_id: client.id,
      bot,
      kind: 'update_landing_page',
      platform: 'crm',
      level: 'landing_page',
      object_id: old.id,
      object_name: pageTitle(old),
      before: snapshot(old, true),
      after: snapshot({ ...old, is_primary: false }, false),
      summary: `Cleared the primary landing page "${pageTitle(old)}" on ${client.name}`,
      why,
      status: 'done',
    })
  }

  await writeLog(supabase, {
    client_id: client.id,
    bot,
    kind: adding ? 'add_landing_page' : 'update_landing_page',
    platform: 'crm',
    level: 'landing_page',
    object_id: id,
    object_name: nextName,
    before,
    after,
    summary: adding ? `Added the landing page "${nextName}" on ${client.name}` : `Updated the landing page "${nextName}" on ${client.name}`,
    why,
    status: 'done',
  })

  const fresh = landingPagesForBot(await readLandingPages(supabase, client.id))
  const landing = fresh.find((p) => String(p.id) === String(id))
  const clearedOut = cleared.map((old) => fresh.find((p) => String(p.id) === String(old.id))).filter(Boolean)
  const note = adding
    ? cleared.length
      ? 'Added under Content > Landing pages. It is the primary page, and the previous primary was cleared. Both are in the activity log. There is no Put back button and no delete. Call update_landing_page with the previous values. A person removes an added page on the client page.'
      : 'Added under Content > Landing pages, with purpose other. There is no Put back button and no delete. Call update_landing_page to change it. A person removes an added page on the client page.'
    : cleared.length
      ? 'Updated. It is the primary page, and the previous primary was cleared. Both are in the activity log. Call update_landing_page with the previous values to put it back.'
      : 'Updated. Call update_landing_page with the previous name, url and primary to put it back. There is no Put back button.'

  return {
    status: 200,
    body: {
      client_id: client.id,
      name: client.name,
      changed: true,
      landing_page: landing,
      ...(clearedOut.length ? { cleared_primary: clearedOut } : {}),
      note,
    },
  }
}
