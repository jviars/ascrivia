// In development, the settings in .env.local (npm run dev:stack writes them) and the other .env files,
// read before anything else in server.ts: Next loads them for itself, but only once it starts, after
// the server has read its port, database and secret. Values already in the environment win, and the
// files go in Next's order. A deployed server gets its settings from Railway or docker compose only.

import { existsSync } from "node:fs"
import { join } from "node:path"

if (process.env.NODE_ENV !== "production") {
  for (const file of [".env.development.local", ".env.local", ".env.development", ".env"]) {
    const path = join(process.cwd(), file)
    if (existsSync(path)) process.loadEnvFile(path)
  }
}
