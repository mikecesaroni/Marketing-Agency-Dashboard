// Everything the grok-hand-out function runs, in one file with no imports
// of its own: its logic (handler.js) and, bundled into it, the Bot door's
// hand-out rules and the app's roadmap. Built by `npm run grok-model` into
// model.js beside this, which index.ts loads at a pinned commit. After
// changing handler.js or anything it imports: run it again, commit model.js,
// push, put the new commit id in index.ts, deploy.
// scripts/check-bot-door.mjs fails when model.js is behind the source.
export { createGrokHandOutHandler } from './handler.js'
