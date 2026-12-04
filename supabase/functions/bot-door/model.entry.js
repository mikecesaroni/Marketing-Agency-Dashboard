// The whole Bot door, in one file with no imports of its own: its logic
// (handler.js) and, bundled into it, the CRM's own rules it hands a Bot (the
// Ad Doctor, the Google Search rules, the roadmap and the hand-out). Built
// by `npm run bot-model` into model.js beside this, which index.ts loads at
// a pinned commit. After changing handler.js or anything it imports: run it
// again, commit model.js, push, put the new commit id in index.ts, deploy.
// scripts/check-bot-door.mjs fails when model.js is behind the source.
export { createBotDoorHandler } from './handler.js'
