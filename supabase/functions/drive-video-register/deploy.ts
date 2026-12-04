// What is deployed as the drive-video-register function.
//
// The function itself is index.ts beside this: that is where to read what it
// does and why. It is built into model.js (`npm run function-model -- drive-video-register`)
// and loaded from this repo at a pinned commit, because a function this long
// cannot be deployed by pasting it. After changing index.ts or what it
// imports: rebuild, push, put the new commit id in the address below, and
// deploy THIS file as the function's index.ts.
//
// Deploy with JWT verification ON, as it has been. That setting does not keep
// outsiders out, so the function checks who is calling itself, before
// anything else (../_shared/callerGuard.js): the CRM's own service key, or
// somebody on the team who is signed in.

import 'https://cdn.jsdelivr.net/gh/mikecesaroni/Marketing-Agency-Dashboard@44fa10394454642774d44e06e839d3ed6d82ce1c/supabase/functions/drive-video-register/model.js'
