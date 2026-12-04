// What is deployed as the meta-funnel function.
//
// The function itself is index.ts beside this: that is where to read what it
// does and why. It is too long to deploy by pasting, so it is built into
// model.js (`npm run funnel-model`) and loaded from this repo at a pinned commit.
// After changing index.ts or what it imports: rebuild, push, put the new commit id in the
// address below, and deploy THIS file as the function's index.ts.
//
// Deploy with JWT verification OFF. The function checks who is calling
// itself, before anything else (../_shared/callerGuard.js): the CRM's own
// service key, or somebody on the team who is signed in.

import 'https://cdn.jsdelivr.net/gh/mikecesaroni/Marketing-Agency-Dashboard@0a8a9a6bc37d3e2067a74ec28649a16019d0b597/supabase/functions/meta-funnel/model.js'
