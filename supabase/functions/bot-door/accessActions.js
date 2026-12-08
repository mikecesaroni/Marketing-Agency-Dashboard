// Copy-paste access messages for the Bot door. Read only.
//
// The words are the CRM's own builders, the same ones the Copy buttons use
// (Quick copy, the client page, the channel panels). Nothing here is rewritten,
// so a Bot cannot drift from what a person would paste.
//
// website and ghl have no saved client message. The call sheet, the onboarding
// call, the access tracker, intake and the agent guide only tell the person on
// the phone what to do. onboardingMessage.js is the form and photo ask (and,
// in ghl mode, the registration form), not an access grant. Those two come
// back empty rather than with words we made up.

import { buildGbpSetupMessage } from '../../../src/lib/gbpSetupMessage.js'
import { buildGoogleAdsAccessMessage, buildGoogleAdsLinkWalkthrough } from '../../../src/lib/googleAdsAccessMessage.js'
import { buildLsaSetupMessage } from '../../../src/lib/lsaSetupMessage.js'
import { META_ACCESS_WATCHOUTS, buildMetaSetupMessage } from '../../../src/lib/metaSetupMessage.js'

export const ACCESS_GUIDE = {
  what: 'The copy-paste messages the CRM already sends when it asks a client for access. Read only. The words are the CRM builders, the same as the Copy buttons.',
  rules: [
    'Any open key. A paused client is still readable. Nothing is written, and no bot_actions row is added.',
    'Leave platform off for every platform: a one-line what, whether a message exists, and the messages.',
    'platform is gbp, lsa, google_ads, meta, website or ghl.',
    'google_ads version is short (the usual text) or steps (every click). Off means short. The list puts short in message and the long one in steps.',
    'client_id is optional. For meta, the message uses app_settings.meta_business_id, the same field the client page uses. If none is saved, the placeholder stays and note says so.',
    'website and ghl have no saved client message. message is null. Do not write one.',
    'watchouts on meta are for the person sending it, not for the client.',
  ],
  access_instructions: {
    platform: 'optional: gbp, lsa, google_ads, meta, website or ghl',
    client_id: 'optional uuid from clients. A paused client is fine',
    version: 'optional, google_ads only: short or steps',
  },
}

const NONE = 'No saved message in the CRM for this yet.'
const NO_PORTFOLIO = 'No business portfolio ID saved (app_settings.meta_business_id). The message carries the placeholder.'
const UUID = /^[0-9a-f-]{36}$/i

const PLATFORMS = [
  { platform: 'gbp', what: 'They add our email as Manager on the Google Business Profile.', source: 'src/lib/gbpSetupMessage.js' },
  { platform: 'lsa', what: 'They get verified with Google, then add our email as Admin.', source: 'src/lib/lsaSetupMessage.js' },
  { platform: 'google_ads', what: 'They allow our domain, then add our email as a user.', source: 'src/lib/googleAdsAccessMessage.js' },
  { platform: 'meta', what: 'They add our email with full control on the Page and the ad account.', source: 'src/lib/metaSetupMessage.js' },
  { platform: 'website', what: 'Website, domain and DNS access.', source: '' },
  { platform: 'ghl', what: 'GoHighLevel access.', source: '' },
]

const byName = new Map(PLATFORMS.map((spec) => [spec.platform, spec]))

async function portfolioId(supabase) {
  const { data, error } = await supabase.from('app_settings').select('value').eq('key', 'meta_business_id').maybeSingle()
  if (error) throw new Error(error.message)
  return String(data?.value || '').trim()
}

async function clientIfGiven(supabase, raw) {
  if (raw == null || raw === '') return null
  const id = String(raw)
  if (!UUID.test(id)) return { error: 'client_id is not an active client, from the clients action.' }
  const { data, error } = await supabase.from('clients').select('id, archived').eq('id', id).maybeSingle()
  if (error) throw new Error(error.message)
  if (!data || data.archived) return { error: 'client_id is not an active client, from the clients action.' }
  return { client: data }
}

function metaFields(id) {
  return { watchouts: META_ACCESS_WATCHOUTS, note: id ? '' : NO_PORTFOLIO }
}

function messageFor(spec, { id, version, list }) {
  if (spec.platform === 'gbp') return { message: buildGbpSetupMessage() }
  if (spec.platform === 'lsa') return { message: buildLsaSetupMessage() }
  if (spec.platform === 'google_ads') {
    const steps = version === 'steps'
    return {
      message: steps ? buildGoogleAdsLinkWalkthrough() : buildGoogleAdsAccessMessage(),
      steps: list ? buildGoogleAdsLinkWalkthrough() : '',
    }
  }
  if (spec.platform === 'meta') return { message: buildMetaSetupMessage(id), ...metaFields(id) }
  return { message: null, note: NONE }
}

function row(spec, built, { list }) {
  const out = list
    ? { platform: spec.platform, what: spec.what, has_message: built.message != null, message: built.message }
    : { platform: spec.platform, message: built.message }
  if (list && built.steps) out.steps = built.steps
  if (built.watchouts) out.watchouts = built.watchouts
  if (spec.source && built.message != null) out.source = spec.source
  if (built.note) out.note = built.note
  return out
}

/** {"action":"access_instructions"}. Read only. No bot_actions row. */
export async function accessActions({ supabase, body }) {
  const platform = String(body.platform ?? '').trim()
  const version = String(body.version ?? '').trim()
  const spec = platform ? byName.get(platform) : null
  if (platform && !spec) return { status: 400, body: { error: 'platform is gbp, lsa, google_ads, meta, website or ghl.' } }
  if (version && (platform !== 'google_ads' || (version !== 'short' && version !== 'steps'))) {
    return { status: 400, body: { error: 'version is short or steps, and only for google_ads.' } }
  }
  const who = await clientIfGiven(supabase, body.client_id)
  if (who?.error) return { status: 400, body: { error: who.error } }

  const needsMeta = !platform || platform === 'meta'
  const id = needsMeta ? await portfolioId(supabase) : ''
  if (!spec) {
    return { status: 200, body: { platforms: PLATFORMS.map((item) => row(item, messageFor(item, { id, version: 'short', list: true }), { list: true })) } }
  }
  return { status: 200, body: row(spec, messageFor(spec, { id, version: version || 'short', list: false }), { list: false }) }
}
