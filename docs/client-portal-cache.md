# The client portal's cache

Since 2026-11-30 the tabs of a client's link open at once.

"Are you able to get rid of the couple second loading time every time I
click on the video scripts tab?" and then "let's dial in the cache on this so
it is seamless for users."

## What was slow

Every tab read its data again each time it was opened and showed a "Loading"
line until the answer came back. Video scripts was the worst: its read goes
through a function that pulls three months of ad rows to say what is working,
a couple of seconds every time.

## What happens now

- **A tab opens on what was read last**, with no loading line, and reads
  again behind it. If the fresh answer differs, the page updates in place.
- **The other tabs are read ahead.** A third of a second after any tab has
  drawn itself, the tab bar asks for what the other tabs open on (the
  numbers, whole-business revenue, the content list, billing, and the video
  scripts read). By the time one is tapped it is there, so even the first
  open of a tab is instant.
- **One request at a time per read.** A tab opened while its read-ahead is
  still out joins that request instead of asking twice.
- **A save beats a read that was already out.** A month the client just
  logged cannot be undone on screen by an older answer landing late, and it
  is on the Live KPIs tab as soon as it is saved.
- **Meta's pictures are asked for less.** The ad pictures and Meta's copies
  of older videos are kept ten minutes, then asked for again (their links
  are signed and expire). They are not read ahead: they are only asked for
  when the page that shows them is opened.

Measured in a browser on 2026-11-30 with the server slowed to real speeds
(2 seconds for video scripts, 0.3 to 0.5 for the rest): switching tabs took
about a tenth of a second with no loading line, where Video scripts took over
two seconds before.

## What still waits

- **The very first open of the link** in a browser tab: one read, as before.
- **A tab tapped within a second or two of that first open**, before its
  read-ahead has come back. It waits for the rest of that one request.
- **Opening the link again later** (a new browser tab, or the home-screen
  icon): the cache is memory only, so it starts empty.

## Nothing is written to the device

The cache lives in the page's memory. Closing the tab forgets it. Nothing of
a client's numbers is put in local storage, so nothing is left behind on a
shared phone or computer. This is on purpose, and the check pins it.

## The pieces

- `src/lib/portalCache.js`: the cache itself. No network, no storage.
- `src/lib/useCachedRead.js`: the hook a page reads through. Returns what is
  kept at once, refreshes behind, and gives the page `update` (for something
  the person just changed) and `reload` (Billing's "Check again").
- `src/lib/portalData.js`: the reads by name, which of them are read ahead,
  and how long Meta's links are kept.
- `src/lib/scriptStudioStore.js`: Video scripts keeps its own answer the
  same way (`cachedStudio`, `prefetchStudio`).
- `src/components/PortalTabs.jsx`: starts the read-ahead.
- `scripts/check-portal-cache.mjs`: the rules above, as tests.

Every read is still token-gated on the server and read-only. The cache
changes when a read is made, not what can be read.
