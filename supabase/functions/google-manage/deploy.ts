// What is deployed as the google-manage function.
//
// The function itself is index.ts beside this: that is where to read what it
// does and why. It is built into model.js (`npm run function-model -- google-manage`)
// and loaded from this repo at a pinned commit, because that is how a deploy
// is made from a Claude session. After changing index.ts or what it imports:
// rebuild, push, put the new commit id in the address below, and deploy THIS
// file as the function's index.ts.
//
// Deploy with JWT verification ON. The function also checks who is calling
// itself (../_shared/callerGuard.js): the CRM's own service key, or somebody
// on the team who is signed in.

import 'https://cdn.jsdelivr.net/gh/mikecesaroni/Marketing-Agency-Dashboard@899e3ea20cb8b98447f8ae6f9dc7ceae84a49ccf/supabase/functions/google-manage/model.js'
