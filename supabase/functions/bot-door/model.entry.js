// The Bot door's roadmap work, with the app's roadmap bundled into it, in
// one file with no imports of its own. Built by `npm run bot-model` into
// model.js beside this, which index.ts loads at a pinned commit. After
// changing roadmapActions.js or the roadmap itself (src/lib/roadmap.js and
// what it imports): run it again, commit model.js, push, put the new commit
// id in index.ts, deploy. scripts/check-bot-door.mjs fails when model.js is
// behind the source.
export { MAX_ASSIGNMENTS, roadmapActions, roadmapFlags } from './roadmapActions.js'
