// Who is calling a function that changes a client's ad account.
//
// meta-publish and meta-manage act with the agency's own Meta token, which
// reaches every client's ad account. Until 2026-12-04 neither looked at who
// was asking. meta-publish ran with no key at all (checked that day: a call
// with no key came back with a client's campaigns), and meta-manage with the
// site's public key, which anybody can read out of the site. So anyone with
// a function's address and a client's id could list an account, publish
// into it, switch ads on or move a budget. A client's id is not a secret: it
// is in the address of every picture they have in the public bucket.
//
// Now a call has to come from one of two places, and nowhere else:
//
//   THE CRM ITSELF, with the project's service key. That is the Bot door,
//   the chat on a client's page, and the scheduled jobs: code that runs on
//   the server and holds the key as a secret.
//
//   SOMEBODY ON THE TEAM, SIGNED IN. The browser sends that person's own
//   session. Auth is asked whose it is, and they have to have a row in
//   profiles (the Team page). A made-up token, the public key, or an account
//   somebody signed up for without being added to the team gets nothing.
//
//   A SCHEDULED JOB, where a function says a schedule calls it (cron: true).
//   The jobs send a key of their own in x-cron-key, made at random and kept
//   in the vault (supabase/cron-key.sql). Until then the jobs sent only the
//   public key, so a function a schedule calls could not tell its own
//   schedule from a stranger: the weekly report would email every client
//   for anyone who asked.
//
// If the check itself cannot be made (auth is not answering), the call is
// refused. A lock that opens when it breaks is not a lock.
//
// Plain JavaScript with what it needs handed in, so
// scripts/check-ad-function-lock.mjs runs the real thing in Node.

const same = (a, b) => {
  // Compared in full, so how long it takes says nothing about where they differ.
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

const SIGN_IN = 'Sign in to the CRM first. This can only be done by somebody on the team who is signed in.'

/**
 * Makes the check. env(name) gives the secret or setting of that name, or
 * ''. cron: true also lets in a scheduled job that sends the jobs' own key.
 * The check takes the request and answers { ok: true, who } or
 * { ok: false, status, error, reason }.
 */
export function createCallerGuard({ env, fetch: call = fetch, cron = false }) {
  // The jobs' key, kept for the life of this instance so the database is
  // asked once and not on every run.
  let jobsKey = ''
  const readJobsKey = async (supabaseUrl, serviceKey) => {
    const res = await call(`${supabaseUrl}/rest/v1/rpc/cron_key`, { method: 'POST', headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, 'Content-Type': 'application/json' }, body: '{}' })
    if (!res.ok) throw new Error('the jobs key could not be read')
    const key = await res.json().catch(() => '')
    return typeof key === 'string' ? key : ''
  }

  return async function callerCheck(req) {
    const supabaseUrl = env('SUPABASE_URL')
    const serviceKey = env('SUPABASE_SERVICE_ROLE_KEY')
    const bearer = String(req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim()
    const given = cron ? String(req.headers.get('x-cron-key') || '').trim() : ''
    if (!bearer && !given) return { ok: false, status: 401, reason: 'no_key', error: SIGN_IN }
    if (!supabaseUrl || !serviceKey) return { ok: false, status: 503, reason: 'not_set_up', error: 'This function cannot check who is calling, so it will not act. The project secrets are missing.' }
    if (bearer && same(bearer, serviceKey)) return { ok: true, who: 'the CRM' }

    if (given) {
      try {
        if (!jobsKey || !same(given, jobsKey)) jobsKey = await readJobsKey(supabaseUrl, serviceKey)
      } catch {
        return { ok: false, status: 503, reason: 'check_failed', error: 'Could not check the scheduled job just now. It will run again.' }
      }
      if (jobsKey && same(given, jobsKey)) return { ok: true, who: 'a scheduled job' }
      return { ok: false, status: 401, reason: 'wrong_job_key', error: SIGN_IN }
    }

    try {
      // Whose session is this. The service key only gets the question to
      // auth; the answer is about the token in Authorization.
      const res = await call(`${supabaseUrl}/auth/v1/user`, { headers: { apikey: serviceKey, Authorization: `Bearer ${bearer}` } })
      if (!res.ok) {
        // Auth being down is not the same as auth saying no.
        if (res.status >= 500) return { ok: false, status: 503, reason: 'check_failed', error: 'Could not check who is signed in just now. Try again in a moment.' }
        return { ok: false, status: 401, reason: 'not_a_session', auth_status: res.status, error: SIGN_IN }
      }
      const user = await res.json().catch(() => null)
      const id = String((user && user.id) || '')
      if (!/^[0-9a-f-]{36}$/i.test(id)) return { ok: false, status: 401, reason: 'not_a_session', auth_status: res.status, error: SIGN_IN }

      // On the team: a row in profiles, which only an admin adds.
      const team = await call(`${supabaseUrl}/rest/v1/profiles?select=user_id&user_id=eq.${id}&limit=1`, { headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` } })
      if (!team.ok) return { ok: false, status: 503, reason: 'check_failed', error: 'Could not check who is signed in just now. Try again in a moment.' }
      const rows = await team.json().catch(() => [])
      if (!Array.isArray(rows) || rows.length === 0) return { ok: false, status: 403, reason: 'not_on_the_team', error: 'Only somebody on the team can do this.' }
      return { ok: true, who: id }
    } catch {
      return { ok: false, status: 503, reason: 'check_failed', error: 'Could not check who is signed in just now. Try again in a moment.' }
    }
  }
}
