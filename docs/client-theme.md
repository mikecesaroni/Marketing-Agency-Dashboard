# The client-facing look

Since 2026-11-30 every page a client opens wears the look of the agency's
website, workingclassgroup.com ("make the client facing CRM match the vibe
and scheme colors etc of our website"). The team's CRM is unchanged.

## What it is

Read off the site's own stylesheet that day:

| | |
|---|---|
| Page | navy `#0d1b23`, deeper `#0a141a` for the sidebar, `#12212b` for cards |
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
  is gold.
- **Titles** are Anton capitals with the site's gold square before the
  eyebrow. Section titles too.
- **Primary buttons** (Save, Pay, Open Revenue Tracking) are the site's gold
  button. Links are gold.
- **The thing a client is asked to do** (log last month) is the site's card:
  lifted navy with a gold left edge.
- **The growth graph** is gold: `#c98d1f`, the step of the site's gold that
  passes the chart checks on the navy card (the site's own gold is too light).
- **The light pages** (video scripts, weekly report, ad approval, the
  onboarding form) keep their light ground, now the paper of the site's
  header, with the same headings, gold buttons (ink shadow) and corners.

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
signup, weekly report, ad approval, onboarding form), with made-up data. The
Reports page of the CRM was checked beside them and is unchanged. Not checked
on a real phone, and not with a real client's data.
