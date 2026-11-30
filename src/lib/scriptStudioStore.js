import { supabase } from './supabaseClient'
import { readFunctionError } from './functionError'
import { publicLink } from './publicSite'

/**
 * The Video Script Studio, the network half. The client's page talks to
 * the script-studio Edge Function and nothing else: the token in the link
 * names the client, the function gathers the facts and holds the key. The
 * pure half (menus, picks, the brief, the parser) is shared with the
 * function in supabase/functions/_shared/scriptStudio.js.
 */
async function call(body) {
  const { data, error } = await supabase.functions.invoke('script-studio', { body })
  if (error) {
    const { status, detail } = await readFunctionError(error)
    if (status === 404 || /not found|404/i.test(detail)) {
      throw new Error('The script studio is not switched on yet. Your agency will sort it out.')
    }
    throw new Error(detail || 'Something went wrong. Try again in a moment.')
  }
  if (data?.error) throw new Error(data.error)
  return data
}

// The studio's opening read is the slow one: the function reads three
// months of ad rows to say what is working, which takes a couple of
// seconds. "Are you able to get rid of the couple second loading time
// every time I click on the video scripts tab" (2026-11-30): the answer is
// kept for the life of the browser tab, so coming back to the page shows it
// at once and refreshes behind it, and any other tab of the client's link
// asks for it ahead of time (prefetchStudio, from PortalTabs).
const studioCache = new Map() // token -> the last load answer
const studioPending = new Map() // token -> the load in flight

/** The last answer for this link, or null when it has not been read yet. */
export const cachedStudio = (token) => studioCache.get(token) || null

/** Keeps the page's current state, so a script written a moment ago is there on the way back. */
export function rememberStudio(token, data) {
  if (token && data) studioCache.set(token, data)
}

/** The opening read. Two callers at once share one request. */
export function loadStudio(token) {
  if (studioPending.has(token)) return studioPending.get(token)
  const run = call({ token, action: 'load' })
    .then((d) => {
      rememberStudio(token, d)
      return d
    })
    .finally(() => studioPending.delete(token))
  studioPending.set(token, run)
  return run
}

/** Asks ahead of time, quietly: a failure here is the page's to report when it is opened. */
export function prefetchStudio(token) {
  if (!token || studioCache.has(token) || studioPending.has(token)) return
  loadStudio(token).catch(() => {})
}
export const writeScript = (token, ask, playbook) => call({ token, action: 'write', ask, playbook })
export const reviseScript = (token, id, change, playbook, extra = '') => call({ token, action: 'revise', id, change, extra, playbook })
export const setScriptStatus = (token, id, status) => call({ token, action: 'status', id, status })
export const saveVoice = (token, voice) => call({ token, action: 'voice', voice })

/** The client's link, on the client-facing address when there is one. */
export const scriptsLink = (token) => publicLink(`/scripts/${token}`)

/** The topics written in the last `days`, so the picks move on. */
export function topicsUsedRecently(rows = [], days = 7, now = Date.now()) {
  const since = now - days * 86400000
  return [...new Set((rows || []).filter((r) => new Date(r.created_at).getTime() >= since).map((r) => r.ask?.topic).filter(Boolean))]
}

/** The client's scripts for the CRM card, newest first. */
export async function fetchClientScripts(clientId, limit = 30) {
  const { data, error } = await supabase
    .from('video_scripts')
    .select('id, created_at, made_by, ask, script, status, filmed_at')
    .eq('client_id', clientId)
    .order('created_at', { ascending: false })
    .limit(limit)
  if (error) throw error
  return data || []
}
