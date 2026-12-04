// What is deployed as the meta-publish function.
//
// The function itself is index.ts beside this: that is where to read what it
// does and why. It is too long to deploy by pasting, so it is built into
// model.js (`npm run publish-model`) and loaded from this repo at a pinned commit.
// After changing index.ts: rebuild, push, put the new commit id in the
// address below, and deploy THIS file as the function's index.ts.
//
// Deploy with JWT verification OFF, as it has been.

import 'https://cdn.jsdelivr.net/gh/mikecesaroni/Marketing-Agency-Dashboard@COMMIT/supabase/functions/meta-publish/model.js'
