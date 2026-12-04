// grok-hand-out: the CRM asks Grok (the xAI API, with the agency's own key)
// who should do each step of a client's 90-day roadmap, and hands the steps
// out as tasks. It runs by itself when a roadmap has been emailed, and when
// somebody presses "Hand out the steps" on the roadmap card.
//
// This file is only the hand-over. What it does and why is in handler.js
// beside this, which is bundled with the hand-out rules and the roadmap
// into model.js (`npm run grok-model`) and loaded from this repo at a
// pinned commit. A change is: rebuild, push, put the new commit id in the
// address below, deploy this file.
//
// Deploy with JWT verification OFF: the database calls it with no key, and
// each way in checks its own credential.
//
// Secrets: XAI_API_KEY (the agency's xAI key), and optionally XAI_MODEL.

import { createClient } from 'npm:@supabase/supabase-js@2'
import { createGrokHandOutHandler } from 'https://cdn.jsdelivr.net/gh/mikecesaroni/Marketing-Agency-Dashboard@37fdd987500489152c84875089d4e0c91c5b5f64/supabase/functions/grok-hand-out/model.js'

Deno.serve(createGrokHandOutHandler({ createClient, env: (name: string) => Deno.env.get(name) || '' }))
