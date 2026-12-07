// What is deployed as the meta-publish function.
//
// The function itself is index.ts beside this: that is where to read what it
// does and why. It is too long to deploy by pasting, so it is built into
// model.js (`npm run publish-model`) and loaded from this repo at a pinned commit.
// After changing index.ts or what it imports: rebuild, push, put the new commit id in the
// address below, and deploy THIS file as the function's index.ts.
//
// Deploy with JWT verification OFF. The function checks who is calling
// itself, before anything else (../_shared/callerGuard.js): the CRM's own
// service key, or somebody on the team who is signed in.

import 'https://cdn.jsdelivr.net/gh/mikecesaroni/Marketing-Agency-Dashboard@4e7d8ab70857b5c9bf110d040e1dea3322ff39e8/supabase/functions/meta-publish/model.js'
