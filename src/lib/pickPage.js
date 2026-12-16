// Which Facebook Page is this client's, out of everything the token can see.
//
// The token manages every client's Page, so "the Pages Meta returns" is a
// list of eleven businesses. discover_assets ranks them by how many of the
// account's ads already post as each, which is decisive once ads exist and
// says nothing before: with every count at zero the first in the list was
// being suggested, and Perfect Breeze was saved with Tito's Page.
//
// Order of evidence: a Page the account's ads already use; the only Page
// there is; a Page whose name matches the client's; otherwise nothing, and
// a blank is left for a person.

const STOP = new Set(['llc', 'inc', 'co', 'company', 'corp', 'ltd', 'the', 'and', 'of', 'services', 'service', 'group'])

function tokens(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/[’']/g, '')
    .split(/[^a-z0-9]+/)
    .filter((t) => t && !STOP.has(t))
}

function squash(name) {
  return tokens(name).join('')
}

/**
 * How alike two business names are.
 *
 * Shared words count, weighted by where they sit in the client's name: the
 * brand comes first ("Active Air"), the trade last ("Heating and Cooling"),
 * and a Page that shares only the trade words is another business in the
 * same trade. Unweighted, "Active Air Heating and Cooling" tied between
 * "Active Air" and "Belk Heating & Cooling". One name inside the other once
 * the spaces are gone ("Plumbquick" in "Plumb Quick Company") counts as a
 * full match.
 */
export function nameScore(clientName, pageName) {
  const a = tokens(clientName)
  const b = tokens(pageName)
  if (a.length === 0 || b.length === 0) return 0
  const full = (a.length * (a.length + 1)) / 2
  let shared = 0
  a.forEach((t, i) => {
    if (b.includes(t)) shared += a.length - i
  })
  const sa = squash(clientName)
  const sb = squash(pageName)
  const contained = sa.length >= 5 && sb.length >= 5 && (sa.includes(sb) || sb.includes(sa)) ? full : 0
  return Math.max(shared, contained)
}

/**
 * pages: [{id, name, ads_using}] as discover_assets returns them.
 * extraNames: optional. A string, a list of strings, or { extraNames }.
 *   The ad account name and the business name from meta_ad_accounts. Used
 *   only when the client name itself does not match a Page, so a client
 *   row named "Anthony Sagrero" can still land on "ESM Electric". Callers
 *   that pass only the name and the pages are unchanged.
 * Returns a Page id or null.
 */
function extraNameList(extraNames) {
  if (extraNames == null || extraNames === false) return []
  if (typeof extraNames === 'string') return extraNames.trim() ? [extraNames.trim()] : []
  if (Array.isArray(extraNames)) return extraNames.map((n) => String(n ?? '').trim()).filter(Boolean)
  if (typeof extraNames === 'object') return extraNameList(extraNames.extraNames ?? [extraNames.name, extraNames.business_name])
  return []
}

/** A unique name winner, or null when nothing matches or two Pages tie. `decided` is false only when the name matched nothing. */
function nameWinner(clientName, list) {
  const scored = list.map((p) => ({ id: p.id, score: nameScore(clientName, p.name) })).sort((a, b) => b.score - a.score)
  if (!scored.length || scored[0].score === 0) return { decided: false, id: null }
  if (scored.length > 1 && scored[1].score === scored[0].score) return { decided: true, id: null }
  return { decided: true, id: scored[0].id }
}

export function pickPage(clientName, pages, extraNames) {
  const list = (Array.isArray(pages) ? pages : []).filter((p) => p && p.id)
  if (list.length === 0) return null

  const used = list.filter((p) => (Number(p.ads_using) || 0) > 0).sort((a, b) => b.ads_using - a.ads_using)
  if (used.length > 0) return used[0].id

  if (list.length === 1) return list[0].id

  const primary = nameWinner(clientName, list)
  if (primary.decided) return primary.id

  const extras = extraNameList(extraNames)
  let bestId = null
  let bestScore = 0
  let tie = false
  for (const name of extras) {
    const scored = list.map((p) => ({ id: p.id, score: nameScore(name, p.name) })).sort((a, b) => b.score - a.score)
    if (!scored.length || scored[0].score === 0) continue
    if (scored.length > 1 && scored[1].score === scored[0].score) continue
    const top = scored[0]
    if (top.score > bestScore) {
      bestId = top.id
      bestScore = top.score
      tie = false
    } else if (top.score === bestScore && top.id !== bestId) {
      tie = true
    }
  }
  if (!bestId || tie) return null
  return bestId
}
