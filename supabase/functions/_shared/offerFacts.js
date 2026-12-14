// Every offer answer on the onboarding form, read one way for every writer.
//
// 2026-12-14: "does the onboarding form ask for offers they run" and then
// "fix the offers so the writers use them". The form's section 3 asks a
// dozen offer questions, and they land in three places: the intake row
// (3.1 the offer, 3.2 the headline, 3.3 the small print, 3.7 the guarantee,
// 3.8 the warranties, 3.9 financing yes or no), the call sheet (3.5 which
// offers are OK in ads, 3.6 offers never to run, 3.10 to 3.12 the financing
// provider, terms, minimum job and disclaimer: the client's own answer in
// client_call_sheet.answers until the team confirms it into a column) and
// client_offers (3.4 the specials, each with an end date and the client's
// OK). The writers read only some of it, under the wrong names: the offer
// went to the ad copy writer as "what the button says", the warranties
// stood in for the offer, and the specials, the never-run list and the
// financing terms reached nobody.
//
// This reads all of it the same way for the ad copy writer (ad-copy), the
// script writer (script-studio) and the chat (clientBrief.js), and says it
// as labelled lines a prompt can carry. Plain JavaScript with no imports:
// the browser, the Deno functions and the Node checks share it.

/** The columns this reads, for the select in each loader. */
export const OFFER_INTAKE_COLUMNS = 'cta_offering,offer_headline,offer_fine_print,guarantee,current_offers_guarantees,financing_available,financing_answer'
export const OFFER_SHEET_COLUMNS = 'offers_ok_to_advertise,offers_never_run,financing_available,financing_provider,financing_terms,financing_min_job,financing_disclaimer,answers'
export const OFFER_ROW_COLUMNS = 'kind,name,terms,price,starts_on,ends_on,ok_to_advertise,client_ok'

// The call sheet's question numbers for the answers the form writes there.
const N = { okInAds: 59, neverRun: 60, provider: 68, terms: 69, minJob: 70, disclaimer: 72 }

// What the form's warranty chips look like, so a warranties answer is never
// mistaken for an offer. Older clients typed real offers into the same
// column, back when it was "current offers and guarantees".
const WARRANTY_ONLY = /^(parts|labor|labour|manufacturer|satisfaction|none)(\s*,\s*(parts|labor|labour|manufacturer|satisfaction|none))*\.?$/i

/** Any answer as one line of text: a string, a list of chips, or a small group. */
function textOf(v) {
  if (v === null || v === undefined) return ''
  if (Array.isArray(v)) return v.map(textOf).filter(Boolean).join(', ')
  if (typeof v === 'object') return Object.values(v).map(textOf).filter(Boolean).join(', ')
  return String(v)
}
const clean = (v) => textOf(v).replace(/\s+/g, ' ').trim()

/** A call-sheet answer: the team's confirmed column first, else what the client wrote on the form. */
function sheetAnswer(sheet, column, n) {
  const confirmed = clean(sheet?.[column])
  if (confirmed) return confirmed
  const raw = sheet?.answers?.[String(n)]
  return clean(raw && typeof raw === 'object' && !Array.isArray(raw) && 'value' in raw ? raw.value : raw)
}

/** "ok", "not_in_ads", "none" or "" from question 3.5, in whichever words it was saved. */
function okInAdsOf(words) {
  const w = String(words || '').toLowerCase()
  if (!w) return ''
  if (/do not|don't|not on ads|not in ads/.test(w)) return 'not_in_ads'
  if (/^none\b|none right now|no offers/.test(w)) return 'none'
  return 'ok'
}

const specialWords = (s) => `${[s.name, s.terms].filter(Boolean).join(': ')}${s.ends_on ? ` (ends ${s.ends_on})` : ''}`

/**
 * The offers on file for one client.
 *
 * intake: the onboarding_intake row. sheet: the client_call_sheet row (with
 * answers). offers: client_offers rows. today: 'YYYY-MM-DD', so a special
 * past its end date is left out.
 */
export function offerFacts({ intake = {}, sheet = {}, offers = [], today = '' } = {}) {
  const i = intake || {}
  const day = String(today || '').slice(0, 10)
  const main = clean(i.cta_offering)
  const headline = clean(i.offer_headline)
  const okInAds = okInAdsOf(sheetAnswer(sheet, 'offers_ok_to_advertise', N.okInAds))

  // The specials list (3.4): still running, and OK to advertise. The team's
  // own tick wins; without it, the client's tick, unless the client said
  // none of their offers go on ads.
  const specials = (Array.isArray(offers) ? offers : [])
    .filter((r) => r && (r.kind || 'special') !== 'membership')
    .map((r) => ({ name: clean(r.name), terms: clean(r.terms) || clean(r.price), ends_on: r.ends_on ? String(r.ends_on).slice(0, 10) : '', ok: r.ok_to_advertise, client_ok: r.client_ok }))
    .filter((r) => r.name || r.terms)
    .filter((r) => !r.ends_on || !day || r.ends_on >= day)
    .filter((r) => r.ok === true || (r.ok !== false && r.client_ok !== false && okInAds !== 'not_in_ads' && okInAds !== 'none'))
    .map(({ name, terms, ends_on }) => ({ name, terms, ends_on }))

  const legacy = clean(i.current_offers_guarantees)
  const legacyIsOffer = legacy && !WARRANTY_ONLY.test(legacy)
  // The offer to run: the headline in the client's own words when both are
  // there, else whichever is; then a running special; then an older
  // client's typed offers.
  const lead = headline && main ? (main.toLowerCase().includes(headline.toLowerCase()) ? main : `${headline} (in their words: ${main})`) : headline || main
  const offer = lead || (specials[0] ? specialWords(specials[0]) : '') || (legacyIsOffer ? legacy : '')

  const answer = clean(i.financing_answer).toLowerCase()
  const confirmedFinancing = typeof sheet?.financing_available === 'boolean' ? sheet.financing_available : null
  const available =
    confirmedFinancing !== null
      ? confirmedFinancing
      : i.financing_available === true || answer === 'yes'
        ? true
        : i.financing_available === false || answer === 'no'
          ? false
          : null

  return {
    offer,
    smallPrint: clean(i.offer_fine_print),
    specials,
    okInAds,
    neverRun: sheetAnswer(sheet, 'offers_never_run', N.neverRun),
    guarantee: clean(i.guarantee),
    // Shown as warranties unless it is the offer itself (an older client's).
    warranties: legacy && legacy !== offer ? legacy : '',
    financing: {
      available,
      provider: sheetAnswer(sheet, 'financing_provider', N.provider),
      terms: sheetAnswer(sheet, 'financing_terms', N.terms),
      minJob: sheetAnswer(sheet, 'financing_min_job', N.minJob),
      disclaimer: sheetAnswer(sheet, 'financing_disclaimer', N.disclaimer),
    },
    has: Boolean(offer || specials.length),
  }
}

/** Financing as one line a writer can act on. */
export function financingWords(f) {
  if (!f || f.available === null || f.available === undefined) return ''
  if (f.available === false) return 'No. Never mention financing, payments or nothing down.'
  return [
    `Yes. ${f.terms ? `Advertise it as: ${f.terms}` : 'Say low monthly payments (no monthly figure is on file, so never give one)'}`,
    f.provider ? `through ${f.provider}` : '',
    f.minJob ? `minimum job ${f.minJob}` : '',
  ]
    .filter(Boolean)
    .join(', ')
    .concat(f.disclaimer ? `. Required disclaimer: ${f.disclaimer}` : '')
}

/** The offers as labelled lines, [label, value], empty ones left out. */
export function offerLines(facts) {
  const f = facts || {}
  return [
    ['The offer to run', f.offer],
    ['Small print on the offer', f.smallPrint],
    ['Specials running now (OK to advertise)', (f.specials || []).map(specialWords).join('; ')],
    ['Offers they never want run (never write these)', f.neverRun],
    ['Guarantee', f.guarantee],
    ['Warranties', f.warranties],
    ['Financing', financingWords(f.financing)],
  ].filter(([, v]) => String(v || '').trim())
}

/** The same lines as text, one a line. */
export const offersText = (facts) => offerLines(facts).map(([label, value]) => `${label}: ${value}`).join('\n')
