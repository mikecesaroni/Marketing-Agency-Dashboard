// What the roadmap-email function needs from the app, in one file with no
// imports of its own: the roadmap, its PDF drawing and its email. Built by
// `npm run roadmap-model` into model.js beside this, which the function
// loads at a pinned commit (see index.ts). After changing any of the files
// below, run it again and commit model.js; scripts/check-roadmap.mjs fails
// when model.js is behind the source.
export { buildRoadmap } from '../../../src/lib/roadmap.js'
export { createRoadmapPdf, roadmapFileName } from '../../../src/lib/roadmapPdfCore.js'
export { emailAddress, roadmapEmail } from '../../../src/lib/roadmapEmail.js'
