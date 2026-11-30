# The client's videos

## 2026-11-30: every clip the editor put in is there to download

"Can we make it, if not already, where all videos dropped into the CRM from
the editor show up in the client facing dashboard in Content for them to
download. For example if it was published manually then cleared from the
Content new drop area."

It was not already. A clip reached the client's Content tab only through an
ad the CRM itself had published. One the team published by hand in Ads
Manager and then cleared from the new videos area, or one not published
yet, never got there: **58 of the 130 clips on file, across 16 clients**.

Now `client_videos_load` (`supabase/client-content.sql`, applied that day)
also returns every clip in `ad_videos` that has a file and that no ad of
ours points at, as source `upload`. On the page:

- It is its own card: the ad name or headline written for it (else its file
  name, tidied), "Added Nov 4", and Download. Its caption too, where copy
  was written.
- **Published by hand: one card, not two.** The ad shows up through the sync
  with no file, and the clip shows up as an upload. The database cannot tell
  they are the same video (it does not store which video an Ads Manager ad
  plays) but Meta can, and the page already asks Meta about those ads. Once
  it answers, an upload with the same Meta video id is folded into the ad:
  the ad keeps its name and "Live since" date and gains our file to
  download (`foldUploads` in `src/lib/clientVideos.js`). For a moment
  before Meta answers both cards are on the page.
- An upload no ad matches stays as its own card. That includes a clip **not
  published yet**: the client can see and download it as soon as the editor
  puts it in. A clip whose upload to Meta failed is left out, because its
  file may be bad.

Checked against the live data after the change: all 130 clips on file are
listed for their clients (468 videos in all, up from 410), and in a browser
with made-up clips for the fold. Not checked by opening a real client's page.

## 2026-11-30: a preview on every clip we can play

"Are we able to get previews for all videos? Some are showing up as black."

Why they were black: the cover saved with a video we publish
(`ad_videos.thumb_url`) is a link Meta signs, and the link stops working
about four days after it is saved. On the day this was looked at, 126 of the
129 saved covers had run out. A card with a dead cover drew nothing but
black, because a cover was "there" and so the clip itself was never opened.

Now (`VideoCard` in `src/pages/ClientVideosPage.jsx`, the rules in
`src/lib/clientVideos.js`):

- A cover is used only while its link still works. Meta writes the moment a
  link runs out into the link itself (`oe=`), so a dead one is skipped
  without asking for it; one that fails to load anyway is dropped too.
- With no usable cover, **the card shows a frame of the clip itself**, half
  a second in (an ad often opens on black). That comes from our own file or
  Meta's copy of it, so it cannot run out. The first press of play still
  starts the clip from the start.
- Clips are opened only as their card comes near the screen, so a long page
  does not start thirty downloads at once.

What still has no preview: a video with no file anywhere (made in Ads
Manager long enough ago that Meta no longer hands it out). The card says so
and how to get the file from us.

Not changed: the covers the team sees in the CRM's own video lists use the
same saved link and go blank the same way. The lasting fix there is to save
a cover of our own in the bucket when a video is uploaded.

Checked in a browser with a test clip that opens on black: expired cover,
broken cover, no cover and Meta's copy with no picture all show a frame; a
good cover is used; pressing play starts at 0:00. Not checked on an iPhone,
where browsers are stricter about loading video before a tap.

## 2026-11-30: one list, newest first

"Can we have the content page be organized by most recently published even
if it is static or video." Until then All showed every video and then every
image, so a picture published yesterday sat under a video from two months
ago. Now **All is one list, videos and images together, newest first**
(`contentFeed` in `src/lib/clientContent.js`). The Videos and Images buttons
still show one kind each. Anything with no date goes last, and the order is
by the moment it was published, whatever time zone that was written in.

## 2026-11-30: the tab is Content, with the images too

"Make the client facing CRM videos tab Content, and also have all the
statics there. We want them to easily be able to post all videos and statics
organically as well. So make them easy to download or whatever."

- **The name.** The tab reads **Content** in the bar and the sidebar, the
  page says Content, a saved home-screen icon is "My Content" and a pasted
  link previews as "Your content for <business>" (`public/og-your-content.png`).
  The address is still `/videos/<token>` and the tab's key is still `videos`,
  so every link already sent keeps working. (A `/content/` address would
  also collide with the CRM's own Content page.)
- **The images.** Under the videos, every static the CRM published for the
  client: one card each (the same picture often runs in several ad sets and
  shows once), newest first, with its headline, the day it first went out
  and how many sizes it has. A client says "images", so that is the word on
  the page. Only published ones: a draft nobody sent is never shown to a
  client. Statics made straight in Ads Manager are not listed, because we
  hold no file for them.
- **Download.** The big button downloads the **Portrait** size (the feed
  file, what a Facebook or Instagram post wants) under the ad's headline;
  "Other sizes: Square · Story" download the rest.
- **Share.** On a phone whose browser can share files, a **Share** button
  beside Download on every image and on every video we hold the file for.
  It opens the phone's own share menu, where Instagram, Facebook and Save
  to Photos are, which is the shortest road to posting. The file is fetched
  on the tap and kept; a browser only opens the menu straight after a tap,
  so when a large video takes longer the button turns into "Tap to share"
  and the second tap shares at once. No Share where the browser cannot
  (most desktops): Download is still there.
- **Copy the caption.** Where we wrote copy for the ad (every published
  static; a video the CRM wrote copy for), one button copies the primary
  text to paste under their own post.
- **Filter.** All, Videos, Images with counts, shown only when a client
  has some of each.

How it is wired: `client_videos_load` gained `statics` (and `caption` on a
video) and is defined in `supabase/client-content.sql` from now on (applied
live 2026-11-30). A static's files are the `client_files` rows under
`ads/<client>/<stamp>-<size>.png` for each stamp in `published_ads` with a
`size_key`; its name is the saved ad's hook, its caption the saved ad's
primary text. The pure half is `src/lib/clientContent.js`, the share menu
`src/lib/shareFile.js`, the page still `src/pages/ClientVideosPage.jsx`.
Pinned by `scripts/check-client-content.mjs`.

Every video ad that has gone live on a client's ad account, on their own
link, to watch and to download and post on their own pages. It is the
"Your videos" tab of the client's one link (`/videos/<token>`, the same
token as their Live KPIs and Video scripts tabs), and the Live KPIs tab
carries the same download on every video ad's card.

## What a client sees

- **The tab.** `src/pages/ClientVideosPage.jsx`, on the same dark surface
  as the dashboard. One card per video ad, newest first: the clip playing
  in place, its whole name as it is in the ad account, "Published Oct 9"
  (the day the CRM created the ad) or "Live since Oct 9" (the first day an
  ad made in Ads Manager reported), and its length and shape when known.
- **Under each card, one of:** Download (our file, under the ad's name);
  Open the file (Meta's copy, in a new tab, saved from the player); Open in
  your Google Drive (a clip published from their folder); or a line saying
  the clip is older than Meta keeps and to reply to the Monday email.
- **At the top,** how many video ads have gone live and how many are files
  to download, then a note on getting a video onto a phone. With nothing
  live yet, a line pointing at the Video scripts tab.
- **On the Live KPIs tab,** a video ad's card and its full-size view carry
  "Download video" or "Open video file", and "All your videos" above the
  cards opens this tab.

The download is a real download, not a page that plays the clip: the
bucket is on another origin, so an anchor's `download` attribute alone is
ignored, and Supabase's `?download=<name>` sets the disposition server
side instead (`downloadUrl` in `src/lib/clientVideoStore.js`). A phone
puts the file in Files (iPhone) or Downloads (Android).

## Where the videos come from

`client_videos_load(p_token)` in `supabase/client-videos.sql`, token-gated
like `client_dashboard_load`: the token names the client, the function
runs as definer, and it returns the client's name and the list, nothing
else. Two kinds of row, told apart by `source`:

- **crm**: published through the CRM (`published_ads` rows with a
  `video_id`, or with no `size_key` from before `video_id` existed, since
  sizes belong to artboards). The clip itself is in the `client-files`
  bucket when the CRM uploaded it (`ad_videos`, joined on the Meta video
  id), so the row carries its `storage_path`, `file_name`, Meta's poster
  frame, and the length and size the CRM measured. A clip published from
  the client's Drive folder has a `drive:` path and no bucket object.
- **synced**: made straight in Ads Manager and known only from the nightly
  sync (`ad_daily` rows that reported video plays, not already in
  `published_ads`). No file of ours.

For every row with no file of ours, the page asks the `client-dashboard`
function for Meta's own copy (`action: 'videos'` with the ad ids, sixty at
a time). The function keeps the ids to the ones `client_videos_load` lists
for that token, so a request can name nothing that is not the client's
own, then fetches the creatives and the playable `source` the way the
dashboard does. The link is signed and expires; it is used at once and
never stored. Meta stops handing it over for old enough videos, which is
the "older than Meta keeps" line.

`client_link_name` learned the `videos` kind at the same time, so a link
pasted into a message shows "Your videos for <business>" with its own
card (`public/og-your-videos.png`, `netlify/lib/preview.js`).

## Files

- `supabase/client-videos.sql`: `client_videos_load`, and `client_link_name`
  with the `videos` kind (also updated in `script-studio.sql`). Applied
  live; re-run the file to apply again.
- `supabase/functions/client-dashboard/index.ts`: the `videos` action.
- `src/lib/clientVideos.js` (pure: the shaping, the way to get a clip, the
  download name, the words), `src/lib/clientVideoStore.js` (the calls and
  the bucket links), `src/pages/ClientVideosPage.jsx`.
- `src/pages/ClientDashboardPage.jsx`: `videoLink`, the card and lightbox
  links, "All your videos".
- `src/lib/clientPortal.js`, `src/components/PortalTabs.jsx` (the third
  tab and its icon; on a phone the icon sits over the label so three fit),
  `src/App.jsx` (both route lists), `src/lib/publicSite.js`,
  `src/components/HelpChat.jsx`, `netlify/lib/preview.js`,
  `netlify/edge-functions/client-preview.ts`, `netlify.toml`.
- `scripts/check-client-videos.mjs`, plus the portal, public-site and
  link-preview checks.
