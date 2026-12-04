// Everything the roadmap-email function runs, in one file with no imports
// of its own: the function's logic (handler.js) and, bundled into it, the
// app's roadmap, its PDF drawing and its email wording. Built by
// `npm run roadmap-model` into model.js beside this, which index.ts loads at
// a pinned commit. After changing handler.js or any file it imports: run it
// again, commit model.js, push, put the new commit id in index.ts, deploy.
// scripts/check-roadmap.mjs fails when model.js is behind the source.
export { createRoadmapEmailHandler } from './handler.js'
