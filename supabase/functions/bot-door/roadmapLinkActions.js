// The client's private Roadmap link, for a Bot to hand them in Slack.
//
// Read only. It does not mint a dashboard token (that is a write: New link
// on Client dashboards), it does not insert a bot_actions row, and it does
// not count toward the day's limits. A paused client is included, the same
// as every other client read. An archived client never reaches this file:
// the door's clientFor already refused them.
//
// The plan itself is buildClientRoadmap(), the same cut of the answers the
// public page and the PDF use.

import { PUBLIC_APP_URL_KEY } from '../../../src/lib/publicSite.js'
import { buildClientRoadmap, clientLinkBase, roadmapLinkUrl, roadmapPdfStart, roadmapStepCount } from '../../../src/lib/clientRoadmap.js'

const newest = (rows, field) =>
  [...(rows || [])].filter((row) => row?.[field]).sort((a, b) => String(b[field]).localeCompare(String(a[field])))[0] || null

const oldest = (rows, field) =>
  [...(rows || [])].filter((row) => row?.[field]).sort((a, b) => String(a[field]).localeCompare(String(b[field])))[0] || null

/**
 * { status, body } for roadmap_link. body is
 * { client_id, client_name, url, has_roadmap, step_count, generated_at? }.
 * url is null, with a note, when the client has no private link yet.
 */
export async function roadmapLinkActions({ supabase, clientId, appUrl }) {
  const { data: client } = await supabase
    .from('clients')
    .select('id, name, archived, paused_at, dashboard_token, tier, foundation, monthly_fee')
    .eq('id', clientId)
    .maybeSingle()
  if (!client || client.archived) return { status: 400, body: { error: 'client_id is needed: the id of an active client, from the clients action.' } }

  const [{ data: intake }, { data: links }, { data: emails }, { data: setting }] = await Promise.all([
    supabase
      .from('onboarding_intake')
      .select('business_name, reviews_count, reviews_star_rating, most_profitable_service, service_area, service_radius_miles, industry_trade, target_cities, current_offers_guarantees, busy_season, main_goal, checkup')
      .eq('client_id', clientId)
      .maybeSingle(),
    supabase.from('onboarding_links').select('intake_submitted_at').eq('client_id', clientId),
    supabase.from('roadmap_emails').select('created_at, status').eq('client_id', clientId),
    supabase.from('app_settings').select('value').eq('key', PUBLIC_APP_URL_KEY).maybeSingle(),
  ])

  const sent = newest((emails || []).filter((row) => row.status === 'sent'), 'created_at')
  const submitted = oldest(links, 'intake_submitted_at')
  const start = roadmapPdfStart({ emailedAt: sent?.created_at || null, submittedAt: submitted?.intake_submitted_at || null })
  const roadmap = buildClientRoadmap({ client, intake, start })
  const url = roadmapLinkUrl(clientLinkBase(setting?.value, appUrl), client.dashboard_token)

  const body = {
    client_id: client.id,
    client_name: client.name || '',
    url,
    has_roadmap: Boolean(roadmap.ready),
    step_count: roadmapStepCount(roadmap),
  }
  if (sent?.created_at) body.generated_at = sent.created_at
  if (!url) body.note = 'This client has no private link yet. Making one is a write (New link on Client dashboards). This read does not make one.'
  return { status: 200, body }
}
