// Which lead form and destination one Meta ad creative uses.
//
// The form id is lead_gen_form_id on a call to action. Meta puts that on the
// creative itself (an existing post), inside object_story_spec on link_data
// or video_data (including a carousel's child attachments and template_data),
// and on asset_feed_spec when the ad has a placement feed.
//
// destination:
//   instant_form  a lead_gen_form_id is present (a link on the same creative stays on `link`)
//   website       a link and no form
//   other         a creative we could read, with neither a form nor a link
//   unknown       no creative, or nothing on it we can read
//
// Plain JS, no Deno imports, so scripts/check-ad-lead-forms.mjs can run it
// in Node against sample creative JSON. Nothing here calls Meta.

const text = (v) => String(v ?? '').replace(/\s+/g, ' ').trim()

function pushCta(out, cta) {
  if (cta && typeof cta === 'object') out.push(cta)
}

/** Every call to action on the creative, in the order they are trusted. */
function ctasOf(creative) {
  const spec = creative?.object_story_spec || {}
  const feed = creative?.asset_feed_spec || {}
  const out = []
  pushCta(out, creative?.call_to_action)
  pushCta(out, spec.link_data?.call_to_action)
  for (const child of spec.link_data?.child_attachments || []) pushCta(out, child?.call_to_action)
  pushCta(out, spec.video_data?.call_to_action)
  pushCta(out, spec.template_data?.call_to_action)
  for (const child of spec.template_data?.child_attachments || []) pushCta(out, child?.call_to_action)
  for (const cta of feed.call_to_actions || []) pushCta(out, cta)
  return out
}

function firstText(values) {
  for (const value of values) {
    const hit = text(value)
    if (hit) return hit
  }
  return null
}

/**
 * creative: a Graph creative, or null.
 * Returns { lead_form_id, destination, link, cta_type }.
 * lead_form_id, link and cta_type are null when that part is absent.
 */
export function leadFormFromCreative(creative) {
  if (!creative || typeof creative !== 'object') {
    return { lead_form_id: null, destination: 'unknown', link: null, cta_type: null }
  }
  const spec = creative.object_story_spec || {}
  const feed = creative.asset_feed_spec || {}
  const ctas = ctasOf(creative)
  const leadFormId = firstText(ctas.map((cta) => cta?.value?.lead_gen_form_id))
  const link = firstText([
    spec.link_data?.link,
    spec.video_data?.call_to_action?.value?.link,
    ...ctas.map((cta) => cta?.value?.link),
    creative.object_url,
    ...(Array.isArray(feed.link_urls) ? feed.link_urls.map((row) => row?.website_url) : []),
    spec.template_data?.link,
    ...(Array.isArray(spec.link_data?.child_attachments) ? spec.link_data.child_attachments.map((row) => row?.link) : []),
  ])
  const ctaType = firstText([
    ...ctas.map((cta) => cta?.type),
    ...(Array.isArray(feed.call_to_action_types) ? feed.call_to_action_types : []),
    creative.call_to_action_type,
  ])
  const readable = Boolean(
    leadFormId ||
      link ||
      ctaType ||
      (spec && typeof spec === 'object' && Object.keys(spec).length) ||
      (feed && typeof feed === 'object' && Object.keys(feed).length)
  )
  if (!readable) return { lead_form_id: null, destination: 'unknown', link: null, cta_type: null }
  return {
    lead_form_id: leadFormId,
    destination: leadFormId ? 'instant_form' : link ? 'website' : 'other',
    link,
    cta_type: ctaType,
  }
}
