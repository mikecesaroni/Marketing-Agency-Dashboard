/**
 * Whether a client's ads are actually running.
 *
 * This exists because of Summit Water Pros. Their payment failed, Meta disabled
 * the ad account, the ads stopped — and nothing in the CRM said so. They were
 * still flagged meta_ads_active, the dashboard still counted them as live, and
 * the only evidence was an absence: spend that stopped arriving. No view was
 * looking for an absence, so the client paid for a month of ads that never ran.
 *
 * Two independent signals, because each catches what the other misses:
 *
 *   Meta's account status   says the account itself is blocked, and why. Exact,
 *                           and available the moment it happens.
 *   Spend that stopped      catches everything the account status never
 *                           mentions — every campaign paused, budget spent,
 *                           creative rejected, ad set out of schedule.
 */

// Meta's account_status. 1 is the only value that means ads can run; the rest
// are here so the alert can say which kind of stuck it is rather than printing
// a bare number at somebody.
const ACCOUNT_STATUS = {
  1: { label: 'active', ok: true },
  2: { label: 'disabled by Meta', ok: false },
  3: { label: 'unsettled — unpaid balance', ok: false },
  7: { label: 'pending risk review', ok: false },
  8: { label: 'pending settlement', ok: false },
  9: { label: 'in grace period', ok: false },
  100: { label: 'pending closure', ok: false },
  101: { label: 'closed', ok: false },
}

// Meta's disable_reason. 0 means "not disabled", so it is not listed.
//
// Checking the real accounts showed 0 even on one that was unsettled for an
// unpaid balance, so this is extra detail when present rather than the thing
// the alert relies on. The status carries the explanation.
const DISABLE_REASON = {
  1: 'ads policy violation',
  2: 'IP review',
  3: 'payment risk',
  4: 'account shut down',
  5: 'AFC review',
  6: 'business integrity review',
  7: 'permanently closed',
  8: 'unused reseller account',
  9: 'unused account',
}

// Cents matter here: the whole point of the Summit case is that $3.04 stopped
// a campaign, and rounding it to "$3" makes it look like a placeholder.
function formatMoney(n) {
  return `$${Number(n).toFixed(2)}`
}

export function accountStatusLabel(status) {
  if (status === null || status === undefined) return null
  return ACCOUNT_STATUS[status]?.label || `status ${status}`
}

export function accountStatusOk(status) {
  // An unknown status is treated as fine. Meta adds values, and inventing an
  // alarm for one nobody has seen would cry wolf on every client at once.
  if (status === null || status === undefined) return true
  const known = ACCOUNT_STATUS[status]
  return known ? known.ok : true
}

// How many days of no spend before a live client counts as gone quiet.
//
// Three, not two: today is always empty at 4am when the sync runs, and
// Meta's numbers for the last day or two are not to be trusted either. On
// 2026-10-21 Active Air's October 18 to 20 read as $0.15, $0.72 and $0 at
// the morning sync and as $44, $40 and $33 by the afternoon one, and "Meta
// ads stopped: 2 days without spend" went to the Slack channel on the
// strength of it. So: two FULL quiet days before it is a call, and the
// afternoon sync (17:00 UTC) corrects the morning's numbers the same day.
export const QUIET_DAYS = 3

const daysBetween = (from, to) =>
  Math.round((new Date(`${to}T00:00:00Z`) - new Date(`${from}T00:00:00Z`)) / 86400000)

/**
 * Client ids whose own Meta campaigns have spent at least once.
 *
 * `starts` is the client_ad_start rows (first_meta_spend_date). That date
 * leaves out campaigns the client was already running before the account
 * was connected (legacy_ad_campaigns), so a null date means our Meta ads
 * have not started. Returns null when the rows were not read, so a failed
 * read does not look like "nobody has started".
 */
export function ourMetaStartedIds(starts) {
  if (!Array.isArray(starts)) return null
  return starts.filter((r) => r?.client_id && r.first_meta_spend_date).map((r) => r.client_id)
}

function startedSet(ourMetaStarted) {
  if (ourMetaStarted instanceof Set) return ourMetaStarted
  if (Array.isArray(ourMetaStarted)) return new Set(ourMetaStarted)
  return null
}

/**
 * Clients whose ads should be running and are not.
 *
 * `delivery` is the client_ad_delivery view keyed by client id: last_spend_date
 * and the recent totals.
 *
 * Only clients marked meta_ads_active are considered. Somebody not launched yet
 * is a different job, already on the dashboard as "Meta not live yet", and
 * mixing the two would bury a real outage among clients who were never on.
 *
 * `ourMetaStarted` is the client ids from ourMetaStartedIds(), or that Set.
 * When it is passed, "days without spend" is only for a client whose own
 * Meta campaigns have spent. The delivery view counts every campaign on the
 * account, including the ones a previous agency left behind, and those can
 * go quiet days before we launch. A disabled account is still reported.
 * Omit the list when the start dates could not be read, and the older check
 * stands so a real stop is not hidden.
 */
export function adDeliveryAlerts(clients, delivery, todayDate, ourMetaStarted) {
  const out = []
  const started = startedSet(ourMetaStarted)

  for (const client of clients || []) {
    // Whoever is handed in: the dashboard's roster is clients only, the
    // morning brief's holds our own businesses too (2026-11-19), and an
    // unpaid ad account is news on either.
    if (client.archived) continue
    // On pause: not expected to be spending, so a quiet account is not news.
    if (client.paused_at) continue
    if (!client.meta_ads_active) continue

    const seen = delivery?.[client.id]
    const lastSpend = seen?.last_spend_date || null

    // Meta's word first: it is exact, and it explains the outage rather than
    // just reporting it.
    if (!accountStatusOk(client.meta_account_status)) {
      const reason = DISABLE_REASON[client.meta_disable_reason]
      const owed = Number(client.meta_account_balance)
      out.push({
        client,
        kind: 'account',
        headline: `Ad account ${accountStatusLabel(client.meta_account_status)}`,
        // The outstanding balance first when there is one, because it is the
        // actual instruction. Summit's ads stopped over $3.04.
        detail: [
          owed > 0 ? `${formatMoney(owed)} outstanding on the account.` : null,
          reason ? `Meta gives the reason as ${reason}.` : null,
          // In the grace period Meta keeps the ads running for a while after
          // a failed payment; every other status stops them.
          Number(client.meta_account_status) === 9
            ? 'Ads still run for now; pay it before the grace period ends or they stop.'
            : 'Ads are not delivering until this clears.',
        ]
          .filter(Boolean)
          .join(' '),
        balance: Number.isFinite(owed) ? owed : null,
        lastSpend,
        quietDays: lastSpend ? daysBetween(lastSpend, todayDate) : null,
        severity: 'critical',
      })
      continue
    }

    // Our Meta campaigns have not spent. A last-spend date on the account
    // can still be the previous agency's, from before we launched
    // (2026-12-18: Cool Vantage, "we havent even started"). That is
    // onboarding, not an outage. A client in the started list who then
    // went quiet is still flagged below.
    if (started && !started.has(client.id)) continue

    // A client who has never spent is not an outage — they may have launched
    // today, or the sync may not have caught up. "Meta not live yet" and the
    // launch checklist are where that belongs.
    if (!lastSpend) continue

    const quiet = daysBetween(lastSpend, todayDate)
    if (quiet >= QUIET_DAYS) {
      out.push({
        client,
        kind: 'quiet',
        headline: `No ad spend for ${quiet} days`,
        detail:
          'The account looks fine to Meta, so this is something inside it — paused campaigns, a spent budget, or a rejected ad.',
        lastSpend,
        quietDays: quiet,
        balance: null,
        severity: quiet >= 4 ? 'critical' : 'warning',
      })
    }
  }

  // Longest outage first. Every day of this is a day the client paid for
  // nothing, so time down is the right way to rank it.
  return out.sort(
    (a, b) =>
      (b.quietDays ?? 999) - (a.quietDays ?? 999) ||
      a.client.name.localeCompare(b.client.name)
  )
}
