// What is deployed as the monthly-report function.
//
// The function itself is index.ts beside this: that is where to read what it
// does and why. It is built into model.js (`npm run function-model -- monthly-report`)
// and loaded from this repo at a pinned commit, because that is how a deploy
// is made from a Claude session. After changing index.ts or what it imports:
// rebuild, push, put the new commit id in the address below, and deploy THIS
// file as the function's index.ts.
//
// Deploy with JWT verification ON, as it has been. That setting does not keep
// outsiders out, so the function checks who is calling itself
// (../_shared/callerGuard.js): the CRM's own service key, somebody on the
// team who is signed in, or a scheduled job with the jobs' own key.

import 'https://cdn.jsdelivr.net/gh/mikecesaroni/Marketing-Agency-Dashboard@97fe9a37f80edc4b4953a4ac23584800ee8d4fd8/supabase/functions/monthly-report/model.js'
