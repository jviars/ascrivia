// A real Postgres for the checks that can run against one: `npm run test:postgres` runs them all
// (scripts/postgres-db-check.ts, then the community and project checks with COMMUNITY_TEST_DB=postgres).
//
// TEST_DATABASE_URL names it (in the shell, or in .env.local). It's brought up to date first by the
// same script the server runs as it starts (scripts/migrate.mjs), so it needs what a circle's database
// has: the roles and sign-in tables of the image in deploy/postgres. `npm run dev:stack` starts one
// (its DATABASE_URL works here), or on its own:
//
//   docker build -t ascrivia-db deploy/postgres
//   docker run -d --name ascrivia-test-db -e POSTGRES_PASSWORD=test -p 127.0.0.1:55432:5432 ascrivia-db
//   TEST_DATABASE_URL=postgres://postgres:test@127.0.0.1:55432/postgres npm run test:postgres
//
// Every check keeps its records under a throwaway prefix and clears them afterwards, but never point
// this at a circle writers use.

import { execFileSync } from "node:child_process"
import { resolve } from "node:path"
import { connectPostgres, type Sql } from "../lib/server/postgres"

const ROOT = resolve(import.meta.dirname, "..")

export function testDatabaseUrl(): string {
  const url = process.env.TEST_DATABASE_URL?.trim()
  if (!url) throw new Error("Set TEST_DATABASE_URL to a Postgres for tests (scripts/test-database.ts says how to start one).")
  return url
}

/** Brings the test database up to date with supabase/migrations, then connects to it. */
export function openTestDatabase(): Sql {
  const url = testDatabaseUrl()
  execFileSync(process.execPath, [resolve(ROOT, "scripts/migrate.mjs")], {
    cwd: ROOT,
    stdio: "inherit",
    // A database that isn't there fails within seconds rather than after the server's three minutes.
    env: { ...process.env, DATABASE_URL: url, ASCRIVIA_MIGRATIONS_DIR: resolve(ROOT, "supabase/migrations"), ASCRIVIA_MIGRATE_WAIT: "20" },
  })
  return connectPostgres(url)
}

/** A prefix for one test's collections and images, so its records never meet anyone else's. */
export const testPrefix = () => `test_${Math.random().toString(36).slice(2, 10)}:`
