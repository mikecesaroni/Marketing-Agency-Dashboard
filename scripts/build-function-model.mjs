// Builds an edge function into the one file that is actually deployed.
// Run: node scripts/build-function-model.mjs <function> [<function> ...]
//      (or: npm run function-model -- <function>)
//
// Some functions are too long to deploy by pasting their source, which is
// the only way a deploy can be made from a Claude session. So the function
// stays in index.ts, this builds it (and what it imports from this repo)
// into model.js beside it, and deploy.ts is the few lines that are deployed:
// they load that build from this repo at a pinned commit.
//
// An npm package a function imports (`npm:...`) is left as an import: the
// function's own runtime fetches it, as it always did.
//
// scripts/check-ad-function-lock.mjs uses buildFunction() too, and fails
// when a model.js is behind its source.
import { writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { rolldown } from 'rolldown'

const root = new URL('../', import.meta.url)

/** The build of supabase/functions/<name>/index.ts, as text. */
export async function buildFunction(name) {
  const bundle = await rolldown({ input: new URL(`supabase/functions/${name}/index.ts`, root).pathname, platform: 'neutral', logLevel: 'silent', external: [/^npm:/, /^jsr:/, /^https?:/] })
  const { output } = await bundle.generate({ format: 'esm' })
  return output[0].code
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const names = process.argv.slice(2)
  if (!names.length) {
    console.error('Which function? node scripts/build-function-model.mjs <function>')
    process.exit(1)
  }
  for (const name of names) {
    const code = await buildFunction(name)
    writeFileSync(new URL(`supabase/functions/${name}/model.js`, root), code)
    console.log(`${name}: model.js, ${(code.length / 1024).toFixed(1)} kB`)
  }
}
