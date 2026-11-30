# The client-facing look

Since 2026-11-30 every page a client opens wears the look of the agency's
website, workingclassgroup.com ("make the client facing CRM match the vibe
and scheme colors etc of our website"). The team's CRM is unchanged.

## What it is

Read off the site's own stylesheet that day:

| | |
|---|---|
| Page | paper `#f8f7f5` with white cards; the sidebar is navy `#0a141a`. The signup page, which has no sidebar, is the site's navy `#0d1b23` |
| Accent | gold `#e0a02a`, with near-black ink `#0b0f14` on it (never white) |
| Header | paper `#f8f7f5` with a 3px gold rule under it |
| Headings and buttons | Anton, upper case |
| Everything else | DM Sans |
| Corners | 3px and 4px; only a true circle is round |
| Buttons | gold, with a hard offset shadow that lifts on hover and presses on click |
| Focus ring | `#ffd166`, 3px |

On the pages:

- **Phone**: the tab bar is the site's header, paper from edge to edge with
  the gold rule, the tab that is open in gold.
- **Computer**: the sidebar opens with the same paper header; the open page
  is gold. Under the header the client's name sits on a band of its own, a
  step lighter than the sidebar (`#172e3d`), shown whole on two lines if it
  needs them, so it reads as a label and the tabs under it read as the
  things to click.
- **Titles** are Anton capitals with the site's gold square before the
  eyebrow. Section titles too.
- **Primary buttons** (Save, Pay, Open Revenue Tracking) are the site's gold
  button. Links are gold.
- **The thing a client is asked to do** (log last month) is the site's card
  with a gold left edge.
- **The growth graph** is gold: `#bd841c` on a white card and `#c98d1f` on
  navy, the steps of the site's gold that pass the chart checks on each (the
  site's own gold is too light for a bar).
- **Every tab is light.** The first pass (earlier the same day) made Live
  KPIs, Content, Revenue Tracking and Billing navy like the site's hero.
  Then: "I like the white background here so we can decipher side tab from
  screen area. Make all tabs like that", about Video scripts. So all five
  tabs sit on paper with white cards, and the navy sidebar reads as a
  separate thing beside them.
- **The other light pages** (weekly report, ad approval, the onboarding
  form) have the same headings, gold buttons (ink shadow) and corners.
- **What stays dark on a light tab**: a picture or video on black, the
  full-size view of an ad, and a chart's readout.

Status colours are not branded: green still means up or good, red down or
bad, and Meta and Google keep their own colours on the charts.

## How it works

One stylesheet, `src/client-theme.css`, and one class.

- `App.jsx` puts `wc-client` on `<html>` while a client page is open: the
  token pages listed in `src/lib/publicSite.js`, and every page of the
  client-facing site. It is set before the first paint and follows the
  address.
- Every rule in the stylesheet starts with `html.wc-client`, so none of it
  can reach the CRM even though the two share components (the report kit,
  the revenue tracker).
- Most of the skin is a **remap**. Tailwind 4 writes its palette, corner
  radii and font as CSS variables, so inside the scope "orange" (the CRM's
  accent) is the site's gold, "sky" (the CRM's link blue) is gold, and the
  radii are the site's. No client page had to be rewritten.
- The rest is a short list of rules for what a remap cannot say: the hex
  backgrounds written into classes, gold needing dark text, Anton on
  headings, the gold button, the paper tab bar.
- **The light tabs are the same trick, turned over.** Those four pages are
  built from the CRM's dark report kit (white type, white hairlines, white
  washes). Their roots carry `data-portal-page`, and inside the content
  (never the sidebar) the palette is turned over: "white" is the ink, the
  slate greys swap ends, and the light greens, reds and golds become their
  dark steps. Inside anything that stays dark (`data-lightbox`, a `bg-black`
  class, the chart readout's `bg-[#0b1220]`) it is turned back. The check
  makes sure every colour turned over is also turned back.
- The fonts load from Google Fonts in both shells (`client.html`,
  `index.html`), as Anton already did.

## Changing it

- **The site changed colour**: the tokens at the top of
  `src/client-theme.css` are the site's; change them there and in
  `scripts/check-client-theme.mjs`, which pins them.
- **A new client page**: it is skinned as soon as its address is a public
  prefix. Use the same classes the other pages use (the check lists the
  ones the skin leans on) and look at it at phone width.
- **A page restyled in the CRM**: if it drops a class the skin leans on, the
  check fails and names it.

Checked in a browser on 2026-11-30 at phone and desktop widths on all nine
client pages (KPIs, video scripts, Content, Revenue Tracking, Billing,
signup, weekly report, ad approval, onboarding form), with made-up data, and
again on the four tabs after they went light, with the full-size ad view and
the chart readout open. The Reports page of the CRM was checked beside them
and is unchanged. Not checked on a real phone, and not with a real client's
data.
