// The email a client's 90-day roadmap goes out in: the words, and who it
// goes to. The PDF itself is the attachment (roadmapPdfCore.js).
//
// "Make it so it automatically emails it to the client after it's made."
// (2026-12-04) It is sent by the roadmap-email function the moment their
// onboarding form comes in, and again whenever somebody on the team presses
// "Email to client" on the roadmap card.
//
// Short on purpose. The roadmap says everything; the email says what it is,
// the order of the three phases, and that we will go through it together.
// The score is left out of the email: a number with no page around it reads
// as a grade, and the PDF gives it its context.
//
// Pure, with no imports: scripts/check-roadmap.mjs runs it, and it rides in
// the function's bundle.

const esc = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')

/** The first name to greet, from the owner's name on the form. '' when there is none to use. */
export function firstName(owner) {
  const word = String(owner ?? '')
    .trim()
    .split(/[\s,&/]+/)[0]
    .replace(/[^\p{L}'-]/gu, '')
  return word.length >= 2 && word.length <= 24 ? word : ''
}

/** One email address, trimmed and lower case, or '' when it is not one. */
export function emailAddress(value) {
  const v = String(value ?? '').trim().toLowerCase()
  return /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[a-z]{2,}$/.test(v) && v.length <= 200 ? v : ''
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/**
 * Where a client's roadmap email stands, for the card on their page, from
 * the newest row of roadmap_emails (null when it has never been tried).
 * Returns { tone, text }.
 */
export function emailStatus(row) {
  if (!row) return { tone: 'dim', text: 'Not emailed to them yet. It goes by itself when their form comes in.' }
  if (row.status === 'sending') return { tone: 'dim', text: 'Being emailed to them now.' }
  if (row.status === 'sent') {
    const at = new Date(row.updated_at || row.created_at)
    const day = Number.isNaN(at.getTime()) ? '' : ` on ${MONTHS[at.getMonth()]} ${at.getDate()}`
    const how = row.auto ? ', when their form came in' : row.sent_by ? `, by ${row.sent_by}` : ''
    return { tone: 'ok', text: `Emailed to ${row.to_email || 'them'}${day}${how}.` }
  }
  return { tone: 'bad', text: `Not emailed to them: ${row.detail || 'no reason was given.'}` }
}

const list = (items) => (items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`)

/**
 * The email for a roadmap: { subject, text, html }.
 *
 *   roadmap  what buildRoadmap() returned, with ready true
 *   owner    the owner's name off their form, for the greeting
 */
export function roadmapEmail({ roadmap, owner = '' }) {
  const r = roadmap
  const first = firstName(owner)
  const hello = first ? `Hi ${first},` : 'Hi,'
  const leaks = r.leaks.map((x) => x.name)
  const count = ['', 'one thing', 'two things', 'three things'][leaks.length] || ''
  const costing = leaks.length ? `The ${count} costing you most right now: ${list(leaks)}. They are where the plan starts.` : 'Nothing is leaking badly, so this roadmap is about scaling what already works.'
  const intro = 'Thanks for filling in your form. Your 90-day roadmap is attached.'
  const what = 'It shows where your marketing stands today across twelve areas, and what we do about it over the next 90 days, in this order:'
  const close = 'We will go through it together on your onboarding call. If anything in it looks off, reply to this email and tell us.'
  const sign = 'The Working Class Marketing'
  const phases = r.phases.map((p, i) => ({ n: i + 1, name: p.name, dates: p.dates }))

  const text = [hello, '', intro, '', what, ...phases.map((p) => `${p.n}. ${p.name} (${p.dates})`), '', costing, '', close, '', sign].join('\n')

  const p = (inner) => `<p style="margin:0 0 16px;font-size:15px;line-height:1.55;color:#1f2937;">${inner}</p>`
  const html = `<!doctype html>
<html lang="en"><body style="margin:0;padding:0;background:#f4f2ee;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f2ee;"><tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;background:#ffffff;font-family:Arial,Helvetica,sans-serif;">
<tr><td style="background:#0d1b23;padding:22px 28px;border-left:6px solid #e0a02a;">
<div style="font-size:11px;letter-spacing:2px;text-transform:uppercase;color:#e6b456;font-weight:bold;">90-day growth roadmap</div>
<div style="margin-top:6px;font-size:22px;line-height:1.25;color:#ffffff;font-weight:bold;">${esc(r.name || 'Your business')}</div>
</td></tr>
<tr><td style="padding:26px 28px 10px;">
${p(esc(hello))}
${p(esc(intro))}
${p(esc(what))}
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 18px;">
${phases.map((x) => `<tr><td style="padding:4px 12px 4px 0;font-size:20px;font-weight:bold;color:#e0a02a;vertical-align:top;">${x.n}</td><td style="padding:4px 0;font-size:15px;line-height:1.4;color:#1f2937;"><strong>${esc(x.name)}</strong><br><span style="font-size:13px;color:#64748b;">${esc(x.dates)}</span></td></tr>`).join('\n')}
</table>
${p(esc(costing))}
${p(esc(close))}
${p(`<strong>${esc(sign)}</strong>`)}
</td></tr>
<tr><td style="padding:14px 28px 22px;border-top:1px solid #e4dfd5;font-size:12px;line-height:1.5;color:#64748b;">Your roadmap is the PDF attached to this email.</td></tr>
</table>
</td></tr></table>
</body></html>`

  return { subject: `Your 90-day roadmap${r.name ? `, ${r.name}` : ''}`, text, html }
}
