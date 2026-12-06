#!/usr/bin/env node
// Builds the server that runs a circle (server.ts), after `next build` has built the app:
//
//   dist/server.mjs    the server, bundled (its packages stay in node_modules)
//   dist/migrate.mjs   the database update it runs as it starts (scripts/migrate.mjs, as it is)
//
// Run it with `npm start` (NODE_ENV=production node dist/server.mjs) from the project folder: the
// server finds .next, public and supabase/migrations there. Next's standalone output can't be used
// with a custom server, so the image ships the production node_modules alongside.

import { copyFileSync, mkdirSync, rmSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { build } from "esbuild"

const root = join(dirname(fileURLToPath(import.meta.url)), "..")
const out = join(root, "dist")

rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })

await build({
  entryPoints: [join(root, "server.ts")],
  outfile: join(out, "server.mjs"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  // Packages load from node_modules at run time, as Next itself does; only the server's own code
  // (server.ts, server/, and the few lib/ files it uses) goes in the bundle.
  packages: "external",
  tsconfig: join(root, "tsconfig.json"),
  sourcemap: "linked",
  logLevel: "warning",
  // Some dependencies still call require(); give the ESM output a require that works.
  banner: { js: "import { createRequire as __ascriviaCreateRequire } from 'node:module'; const require = __ascriviaCreateRequire(import.meta.url);" },
})
copyFileSync(join(root, "scripts/migrate.mjs"), join(out, "migrate.mjs"))
console.log("Server built: dist/server.mjs (run it with npm start).")
