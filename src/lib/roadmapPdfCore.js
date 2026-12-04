// The 90-day roadmap as a PDF: the document, drawn from the object
// buildRoadmap() makes (src/lib/roadmap.js).
//
// "A 90 day roadmap for each client that is beautifully designed into a
// PDF." (2026-12-04)
//
// It wears the agency's look, the one the client's own pages wear
// (src/client-theme.css): the dark slate and gold, Anton for headings, DM
// Sans for reading. Letter size. A cover, where they stand, the plan at a
// glance, a section for each of the three phases, and what we need from
// them. The numbers a step quotes are footnoted to their source on the last
// page.
//
// ONE DRAWING, TWO PLACES. The same document is made in the browser, when
// somebody presses Download PDF, and on the server, when it is emailed to
// the client the moment their form comes in ("make it so it automatically
// emails it to the client after it's made"). The two load the PDF library
// in different ways, so this file imports neither it nor React: whoever
// draws hands both in to createRoadmapPdf(). roadmapPdf.js does that for
// the app and for Node; the roadmap-email function does it for the server
// (supabase/functions/roadmap-email). Written with createElement and no
// JSX, so every one of them can load it as it is.

import { dayLabel } from './roadmap.js'

const C = {
  page: '#0d1b23',
  deep: '#0a141a',
  card: '#12212b',
  lift: '#172e3d',
  line: '#345f7a',
  gold: '#e0a02a',
  goldText: '#e6b456',
  goldWash: '#fbf3df',
  paper: '#f8f7f5',
  white: '#ffffff',
  ink: '#0b0f14',
  body: '#334155',
  muted: '#64748b',
  hair: '#e4dfd5',
  danger: '#d2472c',
  warning: '#c98d1f',
  success: '#2f9469',
  dim: '#94a3b8',
}
const TONE = { danger: C.danger, warning: C.warning, success: C.success, dim: C.dim }
const LEVEL_TONE = { unknown: 'dim', missing: 'danger', weak: 'warning', solid: 'success', strong: 'success' }

const W = 612
const H = 792
const M = 42 // the page margin

const head = (size, color = C.ink, extra = {}) => ({ fontFamily: 'Anton', fontSize: size, color, textTransform: 'uppercase', lineHeight: 1.05, ...extra })
const sans = (size, color = C.body, weight = 400, extra = {}) => ({ fontFamily: 'DM Sans', fontSize: size, color, fontWeight: weight, lineHeight: 1.4, ...extra })
const label = (color = C.gold, size = 7.5, extra = {}) => sans(size, color, 700, { letterSpacing: 1.4, textTransform: 'uppercase', lineHeight: 1.2, ...extra })

/**
 * The line at the foot of every inside page. Its text sets no line height:
 * the library (4.9) prints nothing at all for a pinned block anchored to the
 * bottom of the page when the text inside it sets one, and the page number
 * silently goes missing. scripts/check-roadmap.mjs holds this style to that.
 */
const footText = { fontFamily: 'DM Sans', fontSize: 7, fontWeight: 500, color: C.muted }
// A PHASE FITS ONE PAGE. Six steps with a line of evidence each can run a
// few lines over, and the last card would land alone on a page of its own.
// So the height a phase's cards will take is estimated from how much they
// say, and when it is more than the page holds the cards are drawn a little
// smaller: never under 86 percent, where the reading stops being easy.
const PHASE_ROOM = 600 // points under the phase header, above the footer
const lines = (text, perLine) => Math.max(1, Math.ceil(String(text || '').length / perLine))
/** Roughly how tall a step's card is at full size, in points. */
export function stepHeight(step) {
  const title = lines(step.title, 62) * 13
  const why = step.why ? lines(`${step.why}  (${step.source})`, 124) * 10.3 + 2 : 0
  const sides = Math.max(lines(step.us, step.you ? 74 : 122), step.you ? lines(step.you, 44) : 0) * 10.8 + 9.5
  return 7 + title + why + 4.5 + sides + 4.5 + 15 + 5.5 + 5.5
}
/** The size a phase's cards are drawn at: 1, or a little under when they would not fit. */
export function phaseScale(steps) {
  const need = (steps || []).reduce((n, s) => n + stepHeight(s), 0)
  return need <= PHASE_ROOM ? 1 : Math.max(0.86, PHASE_ROOM / need)
}

/** "December 4, 2026" from 2026-12-04. */
const longDate = (iso) => {
  const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
  return `${months[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8, 10))}, ${iso.slice(0, 4)}`
}

/** The file name a roadmap downloads as: "Northside-Heating-90-Day-Roadmap.pdf". */
export function roadmapFileName(name) {
  const clean = String(name || '')
    .normalize('NFKD')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
  return `${clean || 'Client'}-90-Day-Roadmap.pdf`
}

/**
 * The drawing, given the two libraries it is drawn with:
 *
 *   h    React's createElement
 *   pdf  the pieces of @react-pdf/renderer: Circle, Document, Font, Image,
 *        Page, Path, Svg, Text, View
 *
 * Returns { roadmapDocument }.
 */
export function createRoadmapPdf(h, { Circle, Document, Font, Image, Page, Path, Svg, Text, View }) {
  let fontsFor = ''
  /** Registers the two families once per set of font addresses. */
  function registerFonts(fonts) {
    const key = JSON.stringify(fonts)
    if (fontsFor === key) return
    Font.register({ family: 'Anton', src: fonts.anton })
    Font.register({
      family: 'DM Sans',
      fonts: [
        { src: fonts.regular, fontWeight: 400 },
        { src: fonts.medium, fontWeight: 500 },
        { src: fonts.bold, fontWeight: 700 },
      ],
    })
    // Words are never split across lines: a hyphenated "Goo-gle" reads cheap.
    Font.registerHyphenationCallback((word) => [word])
    fontsFor = key
  }

  /** The small gold square and the spaced-out label the agency's pages open a section with. */
  const Eyebrow = ({ children, color = C.gold }) =>
    h(View, { style: { flexDirection: 'row', alignItems: 'center' } }, h(View, { style: { width: 7, height: 7, backgroundColor: color, marginRight: 6 } }), h(Text, { style: label(color) }, children))

  /** A tick, drawn: the reading font has no check mark in it. */
  const Tick = ({ size = 8, color = C.success }) => h(Svg, { width: size, height: size, viewBox: '0 0 24 24' }, h(Path, { d: 'M4 12.5l5 5L20 6.5', stroke: color, strokeWidth: 3.2, fill: 'none', strokeLinecap: 'round', strokeLinejoin: 'round' }))

  /** The score as a ring: the track, and an arc for the share of 100. */
  function ScoreRing({ score, size = 132, stroke = 11, track = C.hair, ink = C.ink }) {
    const r = (size - stroke) / 2
    const c = size / 2
    const share = Math.max(0, Math.min(100, Number(score) || 0)) / 100
    const end = share >= 0.999 ? 0.999 : share
    const angle = end * 2 * Math.PI - Math.PI / 2
    const x = c + r * Math.cos(angle)
    const y = c + r * Math.sin(angle)
    const arc = `M ${c} ${c - r} A ${r} ${r} 0 ${end > 0.5 ? 1 : 0} 1 ${x.toFixed(2)} ${y.toFixed(2)}`
    return h(
      View,
      { style: { width: size, height: size } },
      h(Svg, { width: size, height: size, viewBox: `0 0 ${size} ${size}` }, h(Circle, { cx: c, cy: c, r, stroke: track, strokeWidth: stroke, fill: 'none' }), share > 0 ? h(Path, { d: arc, stroke: C.gold, strokeWidth: stroke, fill: 'none', strokeLinecap: 'round' }) : null),
      h(
        View,
        { style: { position: 'absolute', top: 0, left: 0, width: size, height: size, alignItems: 'center', justifyContent: 'center' } },
        h(Text, { style: head(size * 0.34, ink, { lineHeight: 1.2 }) }, score === null || score === undefined ? '?' : String(score)),
        h(Text, { style: label(C.muted, 6.2, { marginTop: 1 }) }, 'out of 100')
      )
    )
  }

  const Footer = ({ name }) =>
    h(
      View,
      { fixed: true, style: { position: 'absolute', left: M, right: M, bottom: 22, flexDirection: 'row', justifyContent: 'space-between', borderTopWidth: 0.75, borderTopColor: C.hair, paddingTop: 7 } },
      h(Text, { style: footText }, `The Working Class Marketing  ·  90-day growth roadmap${name ? `  ·  ${name}` : ''}`),
      h(Text, { style: footText, render: ({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}` })
    )

  const PageTitle = ({ eyebrow, title, sub }) =>
    h(View, { style: { marginBottom: 16 } }, h(Eyebrow, null, eyebrow), h(Text, { style: head(30, C.ink, { marginTop: 7 }) }, title), sub ? h(Text, { style: sans(9.5, C.body, 400, { marginTop: 10, maxWidth: 430 }) }, sub) : null)

  // ------------------------------------------------------------------ the cover

  function Cover({ r, logo, prepared }) {
    const name = r.name || 'Your business'
    const size = name.length <= 14 ? 62 : name.length <= 22 ? 50 : name.length <= 34 ? 40 : 32
    return h(
      Page,
      { size: 'LETTER', style: { backgroundColor: C.page } },
      // A big quiet 90 behind everything, and a gold rule down the left edge.
      h(Text, { style: head(430, C.card, { position: 'absolute', right: -34, top: 96, lineHeight: 1 }) }, '90'),
      h(View, { style: { position: 'absolute', left: 0, top: 0, width: 7, height: H, backgroundColor: C.gold } }),
      h(
        View,
        { style: { paddingLeft: M + 8, paddingRight: M, paddingTop: 44, height: H } },
        h(
          View,
          { style: { flexDirection: 'row', alignItems: 'center' } },
          logo ? h(View, { style: { width: 34, height: 34, borderRadius: 6, backgroundColor: C.paper, overflow: 'hidden', marginRight: 10 } }, h(Image, { src: logo, style: { width: 34, height: 34 } })) : null,
          h(Text, { style: head(13, C.white, { letterSpacing: 0.6 }) }, 'The Working Class Marketing')
        ),
        h(
          View,
          { style: { marginTop: 150 } },
          h(Eyebrow, { color: C.goldText }, '90-day growth roadmap'),
          h(Text, { style: head(size, C.white, { marginTop: 12, maxWidth: 470 }) }, name),
          h(Text, { style: sans(12.5, '#b6c6d1', 400, { marginTop: 14, maxWidth: 360, lineHeight: 1.5 }) }, 'Where your marketing stands today, and what we do about it over the next 90 days, in order.')
        ),
        h(
          View,
          { style: { position: 'absolute', left: M + 8, right: M, bottom: 54 } },
          h(
            View,
            { style: { flexDirection: 'row', marginBottom: 22 } },
            ...r.phases.map((p, i) =>
              h(
                View,
                { key: p.key, style: { flex: 1, backgroundColor: C.lift, borderTopWidth: 3, borderTopColor: C.gold, paddingVertical: 12, paddingHorizontal: 12, marginRight: i < r.phases.length - 1 ? 10 : 0 } },
                h(Text, { style: label(C.goldText, 7) }, `Days ${p.from} to ${p.to}`),
                h(Text, { style: head(16, C.white, { marginTop: 6 }) }, p.name),
                h(Text, { style: sans(8, '#9fb3c1', 500, { marginTop: 5 }) }, p.dates)
              )
            )
          ),
          h(Text, { style: sans(8.5, '#8ea4b3', 500) }, `Prepared ${prepared}  ·  ${dayLabel(r.start)} to ${dayLabel(r.end)}`)
        )
      )
    )
  }

  // ------------------------------------------------------------------ where they stand

  function AreaCard({ area, width }) {
    const tone = TONE[LEVEL_TONE[area.level]]
    return h(
      View,
      { style: { width, minHeight: 88, backgroundColor: C.white, borderWidth: 0.75, borderColor: C.hair, borderLeftWidth: 3, borderLeftColor: tone, paddingVertical: 8, paddingHorizontal: 9 } },
      h(
        View,
        { style: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' } },
        h(Text, { style: sans(9.1, C.ink, 700, { flex: 1, paddingRight: 6, lineHeight: 1.22 }) }, area.name),
        h(Text, { style: head(15, area.score === null ? C.dim : C.ink, { lineHeight: 1 }) }, area.score === null ? '?' : String(area.score))
      ),
      h(Text, { style: label(tone, 6.4, { marginTop: 3 }) }, area.levelLabel),
      h(View, { style: { height: 3, backgroundColor: C.hair, marginTop: 4 } }, h(View, { style: { height: 3, width: `${area.score || 0}%`, backgroundColor: tone } })),
      h(Text, { style: sans(7.9, C.body, 400, { marginTop: 5, lineHeight: 1.35 }) }, area.finding || 'Not answered on the form yet.')
    )
  }

  function Standing({ r }) {
    const gap = 8
    const width = (W - 2 * M - 2 * gap) / 3
    return h(
      Page,
      { size: 'LETTER', style: { backgroundColor: C.paper, paddingTop: 40, paddingHorizontal: M, paddingBottom: 50 } },
      h(PageTitle, { eyebrow: 'Today', title: 'Where you stand', sub: 'Twelve parts of your marketing, scored from your own answers. The low ones are where the money is leaking, and where the plan starts.' }),
      h(
        View,
        { style: { flexDirection: 'row', marginBottom: 12 } },
        h(
          View,
          { style: { width: 168, alignItems: 'center', backgroundColor: C.white, borderWidth: 0.75, borderColor: C.hair, paddingVertical: 14, paddingHorizontal: 10, marginRight: 12 } },
          h(ScoreRing, { score: r.score, size: 112, stroke: 10 }),
          h(Text, { style: head(13, C.ink, { marginTop: 10, textAlign: 'center' }) }, r.headline),
          r.goal ? h(Text, { style: sans(7.6, C.muted, 500, { marginTop: 5, textAlign: 'center' }) }, `You want most: ${r.goal.toLowerCase()}`) : null
        ),
        h(
          View,
          { style: { flex: 1, backgroundColor: C.page, paddingVertical: 14, paddingHorizontal: 16 } },
          h(Eyebrow, { color: C.goldText }, r.leaks.length ? 'What is costing you most' : 'Nothing is leaking'),
          ...(r.leaks.length
            ? r.leaks.map((x, i) =>
                h(
                  View,
                  { key: x.key, style: { flexDirection: 'row', marginTop: i ? 9 : 10 } },
                  h(Text, { style: head(20, C.gold, { width: 24, lineHeight: 1 }) }, String(i + 1)),
                  h(View, { style: { flex: 1 } }, h(Text, { style: sans(10.4, C.white, 700, { lineHeight: 1.25 }) }, x.name), h(Text, { style: sans(8.8, '#b6c6d1', 400, { marginTop: 2, lineHeight: 1.35 }) }, x.finding))
                )
              )
            : [h(Text, { key: 'ok', style: sans(9, '#b6c6d1', 400, { marginTop: 10 }) }, 'Every part that was answered scores 70 or better. This roadmap is about scaling what already works.')]),
          r.strengths.length
            ? h(View, { style: { marginTop: 12, borderTopWidth: 0.75, borderTopColor: C.line, paddingTop: 9 } }, h(Text, { style: label('#8ea4b3', 6.5) }, 'Already working'), h(Text, { style: sans(8.2, C.white, 500, { marginTop: 3, lineHeight: 1.35 }) }, r.strengths.slice(0, 6).map((x) => x.name).join('  ·  ')))
            : null
        )
      ),
      // Four rows of three. Each row is as tall as its tallest card, and never splits.
      ...[0, 3, 6, 9].map((at) =>
        h(View, { key: at, wrap: false, style: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'stretch', marginBottom: 7 } }, ...r.areas.slice(at, at + 3).map((area) => h(AreaCard, { key: area.key, area, width })))
      ),
      h(Footer, { name: r.name })
    )
  }

  // ------------------------------------------------------------------ the plan at a glance

  const AddonTag = () => h(Text, { style: sans(5.8, C.warning, 700, { letterSpacing: 0.8, textTransform: 'uppercase', borderWidth: 0.75, borderColor: C.warning, paddingHorizontal: 3, paddingTop: 1.5, paddingBottom: 0.5, marginLeft: 5, lineHeight: 1.1 }) }, 'Add-on')

  function Glance({ r }) {
    const anyAddon = r.phases.some((p) => p.steps.some((s) => s.addon))
    return h(
      Page,
      { size: 'LETTER', style: { backgroundColor: C.paper, paddingTop: 40, paddingHorizontal: M, paddingBottom: 50 } },
      h(PageTitle, { eyebrow: 'The next 90 days', title: 'The plan at a glance', sub: 'Three phases, in this order on purpose: catch what you already get, then bring in more, then put money behind what is proven.' }),
      h(
        View,
        { style: { flexDirection: 'row' } },
        ...r.phases.map((p, i) =>
          h(
            View,
            { key: p.key, style: { flex: 1, marginRight: i < 2 ? 9 : 0, backgroundColor: C.white, borderWidth: 0.75, borderColor: C.hair } },
            h(View, { style: { backgroundColor: C.page, paddingVertical: 10, paddingHorizontal: 11 } }, h(Text, { style: label(C.goldText, 6.6) }, `Phase ${p.key}  ·  ${p.dates}`), h(Text, { style: head(17, C.white, { marginTop: 5 }) }, p.name)),
            h(
              View,
              { style: { paddingVertical: 8, paddingHorizontal: 11 } },
              ...p.steps.map((s, n) =>
                h(
                  View,
                  { key: s.id, style: { flexDirection: 'row', paddingVertical: 6.5, borderTopWidth: n ? 0.75 : 0, borderTopColor: C.hair } },
                  h(Text, { style: head(11.5, C.gold, { width: 17, lineHeight: 1.2 }) }, String(n + 1)),
                  h(View, { style: { flex: 1 } }, h(Text, { style: sans(9.2, C.ink, 500, { lineHeight: 1.3 }) }, s.title), s.addon ? h(View, { style: { flexDirection: 'row', marginTop: 2, marginLeft: -5 } }, h(AddonTag)) : null)
                )
              )
            )
          )
        )
      ),
      r.targets.length
        ? h(
            View,
            { style: { marginTop: 20 } },
            h(Eyebrow, null, 'Where we are aiming by day 90'),
            h(
              View,
              { style: { flexDirection: 'row', marginTop: 9 } },
              ...r.targets.map((t, i) =>
                h(
                  View,
                  { key: t.label, style: { flex: 1, marginRight: i < r.targets.length - 1 ? 8 : 0, backgroundColor: C.white, borderWidth: 0.75, borderColor: C.hair, borderTopWidth: 3, borderTopColor: C.gold, paddingVertical: 9, paddingHorizontal: 9 } },
                  h(Text, { style: label(C.muted, 6.4) }, t.label),
                  h(Text, { style: head(17, C.ink, { marginTop: 7 }) }, t.to),
                  h(Text, { style: sans(7.8, C.muted, 500, { marginTop: 5 }) }, `Today: ${t.from}`)
                )
              )
            )
          )
        : null,
      r.math ? h(View, { style: { marginTop: 12, backgroundColor: C.goldWash, borderLeftWidth: 3, borderLeftColor: C.gold, paddingVertical: 10, paddingHorizontal: 13 } }, h(Text, { style: label(C.warning, 6.6) }, 'What a lead is worth to you'), h(Text, { style: sans(9.2, C.ink, 400, { marginTop: 4 }) }, r.math.text)) : null,
      r.win ? h(View, { style: { marginTop: 10, backgroundColor: C.page, paddingVertical: 11, paddingHorizontal: 13 } }, h(Text, { style: label(C.goldText, 6.6) }, 'A win, in your words'), h(Text, { style: sans(10.5, C.white, 500, { marginTop: 4, lineHeight: 1.4 }) }, `“${r.win}”`)) : null,
      h(
        Text,
        { style: sans(7.2, C.muted, 400, { marginTop: 10 }) },
        `These are targets, not guarantees. They move with your budget, the season and how fast leads are answered.${anyAddon ? ' A step marked add-on is outside your current plan: ask us about adding it.' : ''}`
      ),
      h(Footer, { name: r.name })
    )
  }

  // ------------------------------------------------------------------ a phase

  const Side = ({ title, children, width, k = 1 }) => h(View, { style: width ? { width } : { flex: 1, paddingRight: 12 } }, h(Text, { style: label(C.muted, 6 * k) }, title), h(Text, { style: sans(8.1 * k, C.body, 400, { marginTop: 2 * k, lineHeight: 1.33 }) }, children))

  function StepCard({ step, number, k = 1 }) {
    return h(
      View,
      { wrap: false, style: { flexDirection: 'row', backgroundColor: C.white, borderWidth: 0.75, borderColor: C.hair, marginBottom: 5.5 * k } },
      h(View, { style: { width: 32, backgroundColor: C.page, alignItems: 'center', paddingTop: 9 * k } }, h(Text, { style: head(17 * k, C.gold, { lineHeight: 1 }) }, String(number))),
      h(
        View,
        { style: { flex: 1, paddingTop: 7 * k, paddingBottom: 5.5 * k, paddingHorizontal: 12 } },
        // The title, with the part of the marketing it belongs to at the right.
        h(
          View,
          { style: { flexDirection: 'row', alignItems: 'flex-start' } },
          h(Text, { style: sans(10.6 * k, C.ink, 700, { flex: 1, paddingRight: 10, lineHeight: 1.22 }) }, step.title),
          h(View, { style: { flexDirection: 'row', alignItems: 'center', paddingTop: 3 } }, h(Text, { style: label(C.warning, 6) }, step.areaName), step.addon ? h(AddonTag) : null)
        ),
        step.why ? h(Text, { style: sans(7.7 * k, C.muted, 500, { marginTop: 2 * k, lineHeight: 1.33 }) }, `${step.why}${step.source ? `  (${step.source})` : ''}`) : null,
        h(View, { style: { flexDirection: 'row', marginTop: 4.5 * k } }, h(Side, { title: 'We do', k }, step.us), step.you ? h(Side, { title: 'You do', width: 178, k }, step.you) : null),
        h(View, { style: { flexDirection: 'row', alignItems: 'center', marginTop: 4.5 * k, paddingTop: 4 * k, borderTopWidth: 0.75, borderTopColor: C.hair } }, h(Tick, { size: 7.5 }), h(Text, { style: sans(7.8 * k, C.ink, 500, { marginLeft: 5, flex: 1, lineHeight: 1.28 }) }, `Done when: ${step.done}`))
      )
    )
  }

  function PhasePage({ r, phase }) {
    const k = phaseScale(phase.steps)
    return h(
      Page,
      { size: 'LETTER', style: { backgroundColor: C.paper, paddingTop: 30, paddingHorizontal: M, paddingBottom: 44 } },
      h(
        View,
        { style: { backgroundColor: C.page, marginHorizontal: -M, marginTop: -30, paddingHorizontal: M, paddingTop: 24, paddingBottom: 15, marginBottom: 11, overflow: 'hidden' } },
        h(Text, { style: head(96, C.card, { position: 'absolute', right: 30, top: -2, lineHeight: 1 }) }, `0${phase.key}`),
        h(Eyebrow, { color: C.goldText }, `Phase ${phase.key}  ·  Days ${phase.from} to ${phase.to}  ·  ${phase.dates}`),
        h(Text, { style: head(29, C.white, { marginTop: 7 }) }, phase.name),
        h(Text, { style: sans(9.6, '#b6c6d1', 400, { marginTop: 8, maxWidth: 380 }) }, phase.goal)
      ),
      ...(phase.steps.length ? phase.steps.map((s, i) => h(StepCard, { key: s.id, step: s, number: i + 1, k })) : [h(Text, { key: 'none', style: sans(9.5, C.body) }, 'Nothing new to build in this phase. The time goes into the phases either side of it.')]),
      h(Footer, { name: r.name })
    )
  }

  // ------------------------------------------------------------------ the last page

  const Box = () => h(View, { style: { width: 9, height: 9, borderWidth: 1, borderColor: C.ink, marginRight: 8, marginTop: 1.5 } })

  function Closing({ r }) {
    const more = [...r.later.map((s) => ({ ...s, tag: 'After day 90' })), ...r.extras.map((s) => ({ ...s, tag: 'Add-on' }))]
    const score = [
      ['A report every week', 'What was spent, what it brought in, what each lead cost, and what we changed.'],
      ['A live dashboard', 'Your own link. Open it any time, on your phone, with no login.'],
      ['A review at day 90', 'Every number against this roadmap, and the next 90 days built from what it shows.'],
    ]
    return h(
      Page,
      { size: 'LETTER', style: { backgroundColor: C.paper, paddingTop: 40, paddingHorizontal: M, paddingBottom: 50 } },
      h(PageTitle, { eyebrow: 'To get started', title: 'What we need from you', sub: 'A short list. Most of it takes a minute, and the sooner it is in, the sooner day one starts.' }),
      h(
        View,
        { style: { backgroundColor: C.white, borderWidth: 0.75, borderColor: C.hair, paddingVertical: 6, paddingHorizontal: 14 } },
        ...r.needs.map((n, i) => h(View, { key: n, wrap: false, style: { flexDirection: 'row', paddingVertical: 7, borderTopWidth: i ? 0.75 : 0, borderTopColor: C.hair } }, h(Box), h(Text, { style: sans(9.2, C.ink, 500, { flex: 1, lineHeight: 1.35 }) }, n)))
      ),
      h(View, { style: { marginTop: 20 } }, h(Eyebrow, null, 'How we keep score')),
      h(
        View,
        { style: { flexDirection: 'row', marginTop: 9 } },
        ...score.map(([title, line], i) => h(View, { key: title, style: { flex: 1, marginRight: i < 2 ? 9 : 0, backgroundColor: C.page, paddingVertical: 12, paddingHorizontal: 12 } }, h(Text, { style: head(13, C.white) }, title), h(Text, { style: sans(8.2, '#b6c6d1', 400, { marginTop: 5, lineHeight: 1.4 }) }, line)))
      ),
      more.length
        ? h(
            View,
            { style: { marginTop: 20 } },
            h(Eyebrow, null, 'Also worth doing'),
            h(Text, { style: sans(8.2, C.muted, 400, { marginTop: 4 }) }, 'Not on the three phases: either more than 90 days holds, or outside your current plan. Ask us about any of them.'),
            h(
              View,
              { style: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 7 } },
              ...more.slice(0, 12).map((s) =>
                h(View, { key: s.id, wrap: false, style: { width: '50%', flexDirection: 'row', paddingVertical: 3.5, paddingRight: 10 } }, h(Text, { style: sans(8.4, C.gold, 700, { width: 10 }) }, '·'), h(View, { style: { flex: 1 } }, h(Text, { style: sans(8.4, C.ink, 500, { lineHeight: 1.3 }) }, s.title), h(Text, { style: label(C.muted, 5.8) }, s.tag)))
              )
            )
          )
        : null,
      r.sources.length
        ? h(
            View,
            { wrap: false, style: { marginTop: 20, borderTopWidth: 0.75, borderTopColor: C.hair, paddingTop: 9 } },
            h(Text, { style: label(C.muted, 6.2) }, 'Where the numbers in this roadmap come from'),
            ...r.sources.map((s) => h(Text, { key: s.source, style: sans(7, C.muted, 400, { marginTop: 2.5, lineHeight: 1.3 }) }, `${s.source}: ${s.url}`))
          )
        : null,
      h(Footer, { name: r.name })
    )
  }

  /**
   * The document for a roadmap.
   *
   *   roadmap   what buildRoadmap() returned, with ready true
   *   fonts     { anton, regular, medium, bold }: addresses (the browser) or
   *             file paths (Node) of the four font files in public/fonts
   *   logo      the agency mark, an address or a path; left off when ''
   *   prepared  the day it is made, YYYY-MM-DD
   */
  function roadmapDocument({ roadmap, fonts, logo = '', prepared = '' }) {
    registerFonts(fonts)
    const r = roadmap
    const made = longDate(/^\d{4}-\d{2}-\d{2}$/.test(prepared) ? prepared : r.start)
    return h(
      Document,
      { title: `90-day growth roadmap${r.name ? `: ${r.name}` : ''}`, author: 'The Working Class Marketing', subject: 'Where your marketing stands and the plan for the next 90 days', creator: 'The Working Class Marketing', producer: 'The Working Class Marketing' },
      h(Cover, { r, logo, prepared: made }),
      h(Standing, { r }),
      h(Glance, { r }),
      ...r.phases.map((p) => h(PhasePage, { key: p.key, r, phase: p })),
      h(Closing, { r })
    )
  }

  return { roadmapDocument }
}
