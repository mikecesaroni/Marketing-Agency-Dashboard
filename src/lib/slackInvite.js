// The Slack invite a new client is sent.
//
// "Add Slack link into copy message or have it in the form. And say this
// will be our primary form of communication going forward so join now."
// (2026-12-04). One invite link goes out in three places: the signup link's
// "Copy message", the client's signup page, and the onboarding form's
// thank-you screen.
//
// THE LINK IS SAVED IN SETTINGS, NEVER IN THE CODE. This repo is public and
// the link lets whoever holds it into the workspace. It is typed on the
// Clients page, under Signup link, and read back by the two token functions
// that feed the client's pages (supabase/client-slack-invite.sql).
//
// Pure: scripts/check-client-signup.mjs runs it.

/** The app_settings key holding the invite. */
export const SLACK_INVITE_KEY = 'client_slack_invite'

/** Why they should join, in the owner's words, kept whole. */
export const SLACK_WHY = 'This will be our primary form of communication going forward, so join now.'

/**
 * The invite as it may go to a client: an https address on slack.com, or ''
 * for anything else. A saved value that is not one is never shown.
 */
export function slackInvite(value) {
  const raw = String(value || '').trim()
  if (!raw) return ''
  try {
    const u = new URL(raw)
    const host = u.hostname.toLowerCase()
    if (u.protocol !== 'https:') return ''
    if (host !== 'slack.com' && !host.endsWith('.slack.com')) return ''
    return u.href
  } catch {
    return ''
  }
}

/** The lines the signup message ends with. None when no invite is saved. */
export function slackMessageLines(value) {
  const link = slackInvite(value)
  return link ? ['', 'Also join our Slack here:', link, SLACK_WHY] : []
}
