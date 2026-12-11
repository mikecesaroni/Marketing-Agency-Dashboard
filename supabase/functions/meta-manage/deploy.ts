// What is deployed as the meta-manage function.
//
// The function itself is index.ts beside this: that is where to read what it
// does and why. It is too long to deploy by pasting, so it is built into
// model.js (`npm run manage-model`) and loaded from this repo at a pinned commit.
// After changing index.ts or what it imports: rebuild, push, put the new commit id in the
// address below, and deploy THIS file as the function's index.ts.
//
// Deploy with JWT verification ON, as it has been. That setting alone lets
// the site's public key through, so the function also checks who is calling
// itself, before anything else (../_shared/callerGuard.js): the CRM's own
// service key, or somebody on the team who is signed in.

import 'https://cdn.jsdelivr.net/gh/mikecesaroni/Marketing-Agency-Dashboard@0f2d51e19629f5db8e7efbf31ad4535370a70902/supabase/functions/meta-manage/model.js'
