// What is deployed as the ad-copy function.
//
// The function itself is index.ts beside this: that is where to read what it
// does and why. It is built into model.js (`npm run function-model -- ad-copy`),
// with ../_shared/offerFacts.js bundled in, and loaded from this repo at a
// pinned commit (since 2026-12-14, when it began reading the form's offer
// answers from a shared file; before that index.ts was pasted whole). After
// changing index.ts or ../_shared/offerFacts.js: rebuild, push, put the new
// commit id in the address below, and deploy THIS file as the function's
// index.ts. scripts/check-offer-facts.mjs fails when model.js is behind.
//
// Deploy with JWT verification ON, as it has been.

import 'https://cdn.jsdelivr.net/gh/mikecesaroni/Marketing-Agency-Dashboard@269cb0d79dba7d85855f53e87f661188a4df5620/supabase/functions/ad-copy/model.js'
