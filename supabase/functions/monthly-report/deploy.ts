// What is deployed as the monthly-report function.
//
// The function itself is index.ts beside this: that is where to read what it
// does and why. It is built into model.js (`npm run function-model -- monthly-report`)
// and loaded from this repo at a pinned commit, because that is how a deploy
// is made from a Claude session. After changing index.ts or what it imports:
// rebuild, push, put the new commit id in the address below, and deploy THIS
// file as the function's index.ts.
//
// Deploy with JWT verification ON, as it has been.

import 'https://cdn.jsdelivr.net/gh/mikecesaroni/Marketing-Agency-Dashboard@d57e6c0f88e24249e410edde137e4cb056a4de6d/supabase/functions/monthly-report/model.js'
