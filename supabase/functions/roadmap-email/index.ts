// roadmap-email: emails a client their 90-day roadmap, as a PDF, the moment
// their onboarding form comes in, and again when somebody on the team
// presses "Email to client" on the roadmap card.
//
// This file is only the hand-over: it loads the libraries the function
// needs and gives them to the function's own logic, which lives in
// handler.js beside this (that is where to read what it does and why).
//
// handler.js, with the app's roadmap, PDF drawing and email wording bundled
// into it, is model.js (`npm run roadmap-model`), loaded from this repo at a
// pinned commit; the fonts and the mark come from the same commit. So a
// change to any of them is: rebuild, push, put the new commit id in the two
// addresses below, deploy this file.
//
// Deploy with JWT verification OFF: the database calls it with no key, and
// each way in checks its own credential.

import { createClient } from 'npm:@supabase/supabase-js@2'
import { createElement } from 'npm:react@19.2.7'
import { Circle, Document, Font, Image, Page, Path, Svg, Text, View, renderToBuffer } from 'npm:@react-pdf/renderer@4.9.2'
import { createRoadmapEmailHandler } from 'https://cdn.jsdelivr.net/gh/mikecesaroni/Marketing-Agency-Dashboard@a2a0f94cf786ac9aa6fd1b174ca30913234f4e09/supabase/functions/roadmap-email/model.js'

Deno.serve(
  createRoadmapEmailHandler({
    createClient,
    createElement,
    pdf: { Circle, Document, Font, Image, Page, Path, Svg, Text, View },
    renderToBuffer,
    env: (name: string) => Deno.env.get(name) || '',
    assets: 'https://cdn.jsdelivr.net/gh/mikecesaroni/Marketing-Agency-Dashboard@a2a0f94cf786ac9aa6fd1b174ca30913234f4e09/public',
  })
)
