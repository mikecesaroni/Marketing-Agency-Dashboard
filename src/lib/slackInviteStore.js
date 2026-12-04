// The Slack invite a new client is sent: the read and the write (the pure
// half is slackInvite.js). One row in app_settings, which only signed-in
// staff can read or change; the client's pages get it through their own
// token functions.

import { supabase } from './supabaseClient'
import { SLACK_INVITE_KEY, slackInvite } from './slackInvite.js'

/** The saved invite, or '' when none is saved. */
export async function loadSlackInvite() {
  const { data, error } = await supabase.from('app_settings').select('value').eq('key', SLACK_INVITE_KEY).maybeSingle()
  if (error) throw error
  return slackInvite(data?.value)
}

/** Saves the invite. An empty value clears it, and the message and pages go out without it. */
export async function saveSlackInvite(value) {
  const clean = slackInvite(value)
  if (String(value || '').trim() && !clean) throw new Error('That is not a Slack invite link. It starts with https://join.slack.com/')
  const { error } = await supabase.from('app_settings').upsert({ key: SLACK_INVITE_KEY, value: clean, updated_at: new Date().toISOString() }, { onConflict: 'key' })
  if (error) throw error
  return clean
}
