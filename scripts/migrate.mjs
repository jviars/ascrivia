#!/usr/bin/env node
// Applies supabase/migrations/*.sql to the database in DATABASE_URL, in name order, each once and each
// in its own transaction, keeping track in public.schema_migrations (the same table Ascrivia has always
// used, so a database migrated before keeps its history). Use a direct connection, not a pooler in
// transaction mode. (From Crewtavo's scripts/migrate.mjs.)
//
// The server runs this as it starts (server/migrations.ts); `npm run db:migrate` runs it by hand. On a
// brand-new circle the database and the sign-in service start at the same moment, so it waits (up to
// ASCRIVIA_MIGRATE_WAIT seconds, 180 by default) for the database, and for the accounts table the
// sign-in service makes (auth.users). ASCRIVIA_MIGRATE_STATUS names a file to write the outcome to, for
// the server (lib/server/startup.ts): never a password or an address, only what kind of problem it was.
// ASCRIVIA_MIGRATIONS_DIR points somewhere other than supabase/migrations under the working folder.

import { readdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import postgres from "postgres"

const url = process.env.DATABASE_URL?.trim()
const statusFile = process.env.ASCRIVIA_MIGRATE_STATUS
const waitSeconds = Number(process.env.ASCRIVIA_MIGRATE_WAIT ?? 180)
const report = (status) => statusFile && writeFileSync(statusFile, JSON.stringify(status))

if (!url) {
  console.log("migrate: no DATABASE_URL set, so there's no database to update.")
  report({ ok: true, skipped: true })
  process.exit(0)
}

const dir = process.env.ASCRIVIA_MIGRATIONS_DIR || join(process.cwd(), "supabase/migrations")

// Errors that mean "not up yet" while a circle is starting, so worth waiting out.
const TRANSIENT = new Set(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "ETIMEDOUT", "EHOSTUNREACH", "ENETUNREACH", "ECONNRESET", "CONNECT_TIMEOUT", "57P03"])
const UNREACHABLE = new Set([...TRANSIENT, "SERVICES_NOT_READY"])

function problemOf(error) {
  if (error?.code === "28P01") return "wrong_password"
  if (error?.code === "SERVICES_NOT_READY") return "services_not_ready"
  if (UNREACHABLE.has(error?.code)) return "unreachable"
  if (error instanceof TypeError && /url/i.test(error.message)) return "bad_url"
  return "migration_failed"
}

let sql
let firstInstall
let current = null
try {
  const files = readdirSync(dir).filter((file) => /^\d+_.+\.sql$/.test(file)).sort()
  // No TLS on a private network: this machine, a docker compose service name ("db"), or Railway's
  // *.railway.internal. Anything else (a hosted database) requires it.
  const host = new URL(url).hostname
  const local = !host.includes(".") || host === "127.0.0.1" || host === "localhost" || host.endsWith(".railway.internal") || /sslmode=disable/.test(url)
  // Notices ("already exists, skipping") are noise, but a migration's warning is for whoever runs the
  // circle (something it couldn't do, and what to do instead), so that goes to the log.
  const onnotice = (notice) => notice.severity === "WARNING" && console.warn(`migrate: warning${current ? ` in ${current}` : ""}: ${notice.message}`)
  sql = postgres(url, { max: 1, prepare: false, ssl: local ? false : "require", onnotice, connect_timeout: 10 })

  const deadline = Date.now() + waitSeconds * 1000
  const until = async (ready, what) => {
    let logged = false
    for (;;) {
      try {
        if (await ready()) return
      } catch (error) {
        if (!TRANSIENT.has(error?.code) || Date.now() > deadline) throw error
      }
      if (Date.now() > deadline) throw Object.assign(new Error(`timed out waiting for ${what}`), { code: "SERVICES_NOT_READY" })
      if (!logged) console.log(`migrate: waiting for ${what}…`)
      logged = true
      await new Promise((resolve) => setTimeout(resolve, 2000))
    }
  }
  await until(async () => (await sql`select 1`, true), "the database")
  await until(async () => {
    const [row] = await sql`select to_regclass('auth.users') is not null as ready`
    return row.ready
  }, "the sign-in service to make its tables")

  // Two servers starting at once (a restart during a deploy) take turns.
  await sql`select pg_advisory_lock(hashtext('ascrivia:migrate'))`
  await sql`
    create table if not exists public.schema_migrations (
      name text primary key,
      applied_at timestamptz not null default now()
    )
  `
  // Only the server reads it.
  await sql`alter table public.schema_migrations enable row level security`
  await sql`revoke all on table public.schema_migrations from anon, authenticated`
  const applied = new Set((await sql`select name from public.schema_migrations`).map((row) => row.name))
  firstInstall = applied.size === 0

  let count = 0
  for (const file of files) {
    if (applied.has(file)) continue
    current = file
    const body = readFileSync(join(dir, file), "utf8")
    await sql.begin(async (tx) => {
      await tx.unsafe(body)
      await tx`insert into public.schema_migrations (name) values (${file})`
    })
    console.log(`migrate: applied ${file}`)
    count += 1
  }
  current = null
  console.log(count ? `migrate: ${count} migration${count === 1 ? "" : "s"} applied.` : "migrate: the database is up to date.")
  report({ ok: true, firstInstall, applied: count })
} catch (error) {
  const problem = problemOf(error)
  console.error(`migrate: failed${current ? ` in ${current}` : ""}:`, error?.message ?? error)
  report({ ok: false, firstInstall, problem, detail: problem === "migration_failed" ? `${current ?? "setup"}: ${error?.message ?? error}` : undefined })
  process.exitCode = 1
} finally {
  await sql?.end({ timeout: 5 })
}
