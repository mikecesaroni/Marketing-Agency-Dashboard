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

import 'https://cdn.jsdelivr.net/gh/mikecesaroni/Marketing-Agency-Dashboard@83f9a9c6ef418e029f7216b63d15d753276d4621/supabase/functions/team-digest/function.js'
