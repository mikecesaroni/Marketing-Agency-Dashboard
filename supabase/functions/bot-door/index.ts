// The Bot door: the one way an AI agent (a Grok Bot, or any other that can
// call a web address) works with the CRM.
//
// This file is only the hand-over: it loads the one library the door needs
// and gives it to the door's own logic, which lives in handler.js beside
// this (that is where to read what it does and why).
//
// handler.js, with the CRM's own rules bundled into it (the Ad Doctor, the
// Google Search rules, the roadmap), is model.js (`npm run bot-model`),
// loaded from this repo at a pinned commit. So a change to any of them is:
// rebuild, push, put the new commit id in the address below, deploy this
// file.
//
// Deploy with JWT verification OFF: the Bot's key is the credential, and the
// door checks it.

import { createClient } from 'npm:@supabase/supabase-js@2'
import { createBotDoorHandler } from 'https://cdn.jsdelivr.net/gh/mikecesaroni/Marketing-Agency-Dashboard@efdc58023707b6896387064555564102903ef8de/supabase/functions/bot-door/model.js'

Deno.serve(createBotDoorHandler({ createClient, env: (name: string) => Deno.env.get(name) || '' }))
