// Landing pages for the Bot door, read live from landing_pages.
//
// Publish used to take the website on the client's Meta card. The page an
// ad should open is the one saved under Content > Landing pages. This file
// only reads that table. The choice of which page is in src/lib/landingPages.js,
// the same one the publish screen uses.

import { NO_LANDING_PAGE, landingPagesForBot } from '../../../src/lib/landingPages.js'

const COLS = 'id, client_id, url, label, purpose, offer, is_primary, created_at'

/** Every landing page, or one client's. Newest-first is the caller's job. */
export async function readLandingPages(supabase, clientId) {
  let query = supabase.from('landing_pages').select(COLS)
  if (clientId) query = query.eq('client_id', clientId)
  const { data, error } = await query
  if (error) throw new Error(error.message)
  return data || []
}

/** Rows grouped by client, for the clients list. */
export function pagesByClient(rows) {
  const by = new Map()
  for (const row of rows || []) {
    if (!row?.client_id) continue
    if (!by.has(row.client_id)) by.set(row.client_id, [])
    by.get(row.client_id).push(row)
  }
  return by
}

/** {"action":"landing_pages","client_id":"..."}. Read only. */
export async function landingPagesAction({ supabase, client }) {
  const pages = landingPagesForBot(await readLandingPages(supabase, client.id))
  return {
    status: 200,
    body: {
      client: { id: client.id, name: client.name },
      landing_pages: pages,
      note: pages.length
        ? 'publish uses the page marked primary. Pass link, an https address, on an ad to send that ad somewhere else. The website on the Meta card is never used.'
        : NO_LANDING_PAGE,
    },
  }
}
