// What is deployed as the team-digest function.
//
// The function itself is index.ts beside this: that is where to read what it
// does and why. It is built into function.js (`npm run function-model -- team-digest`)
// and loaded from this repo at a pinned commit, because a function this long
// cannot be deployed by pasting it. After changing index.ts or what it
// imports: rebuild, push, put the new commit id in the address below, and
// deploy THIS file as the function's index.ts.
//
// Deploy with JWT verification ON, as it has been. That setting does not keep
// outsiders out, so the function checks who is calling itself
// (../_shared/callerGuard.js): the CRM's own service key, somebody on the
// team who is signed in, or a scheduled job with the jobs' own key.

import 'https://cdn.jsdelivr.net/gh/mikecesaroni/Marketing-Agency-Dashboard@ab1d4accb2a42a2b06dc4b9335e46fc533c10e5f/supabase/functions/team-digest/function.js'
