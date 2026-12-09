// What is deployed as the script-studio function.
//
// The function itself is index.ts beside this: that is where to read what it
// does and why. It is built into model.js (`npm run function-model -- script-studio`),
// with ../_shared/scriptStudio.js bundled in, and loaded from this repo at a
// pinned commit, because the two files together are too long to deploy by
// pasting them. After changing index.ts or ../_shared/scriptStudio.js:
// rebuild, push, put the new commit id in the address below, and deploy THIS
// file as the function's index.ts. scripts/check-script-studio.mjs fails
// when model.js is behind its source.
//
// Deploy with JWT verification ON, as it has been: the client's page calls
// it with the anon key, and the token in the body names the client.

import 'https://cdn.jsdelivr.net/gh/mikecesaroni/Marketing-Agency-Dashboard@9c1965ff67f00b09d650ba6a54c773fc9ab79af1/supabase/functions/script-studio/model.js'
