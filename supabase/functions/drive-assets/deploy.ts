// What is deployed as the drive-assets function.
//
// The function itself is index.ts beside this: that is where to read what it
// does and why. It is built into model.js (`npm run function-model -- drive-assets`)
// and loaded from this repo at a pinned commit, because a function this long
// cannot be deployed by pasting it. After changing index.ts or what it
// imports: rebuild, push, put the new commit id in the address below, and
// deploy THIS file as the function's index.ts.
//
// Deploy with JWT verification OFF, as it has been. That setting does not keep
// outsiders out, so the function checks who is calling itself, before
// anything else (../_shared/callerGuard.js): the CRM's own service key, or
// somebody on the team who is signed in.

import 'https://cdn.jsdelivr.net/gh/mikecesaroni/Marketing-Agency-Dashboard@1fe2449d4f7a75c980d1b53a0033633400ee9109/supabase/functions/drive-assets/model.js'
