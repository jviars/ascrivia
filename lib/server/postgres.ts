// The server's connections to the circle's Postgres (DATABASE_URL): one small pool for the whole
// process. Next compiles each route handler into a bundle of its own, apart from server.ts, so the
// pool lives on globalThis rather than in this module; otherwise every route would open its own.
//
// No "server-only": server.ts closes the pool through this file as it stops, and the tests use it.

import postgres from "postgres"

export type Sql = postgres.Sql

// A circle is a few writers on a small database, and every connection costs the database memory.
const POOL_SIZE = 5

// No TLS on a private network: this machine, a docker compose service name ("db"), or Railway's
// *.railway.internal. Anything else (a hosted database) requires it. scripts/migrate.mjs decides the
// same way.
export const isPrivateDatabase = (url: string): boolean => {
  const host = new URL(url).hostname.replace(/^\[|\]$/g, "")
  return (
    !host.includes(".") ||
    host === "127.0.0.1" ||
    host === "localhost" ||
    host === "::1" ||
    host.endsWith(".railway.internal") ||
    /sslmode=disable/.test(url)
  )
}

/** A pool of connections to the database at `url`. Most code wants sharedSql() instead. */
export function connectPostgres(url: string, options: { max?: number } = {}): Sql {
  return postgres(url, {
    max: options.max ?? POOL_SIZE,
    // Connections nobody has used for a while are closed, so a quiet circle holds none open.
    idle_timeout: 30,
    connect_timeout: 10,
    ssl: isPrivateDatabase(url) ? false : "require",
    // Notices ("already exists, skipping") are noise in the server's log.
    onnotice: () => {},
    connection: { application_name: "ascrivia" },
  })
}

const KEY = Symbol.for("ascrivia.postgres")

type WithPool = typeof globalThis & { [KEY]?: { url: string; sql: Sql } }

const holder = () => globalThis as WithPool

/**
 * The server's shared pool for DATABASE_URL. Throws when there's no database configured, so a route
 * answers that the server isn't ready rather than pretending there's nothing there.
 */
export function sharedSql(): Sql {
  const url = process.env.DATABASE_URL?.trim()
  if (!url) throw new Error("Ascrivia's server has no database: DATABASE_URL is missing. The Railway template and docker compose set it for you.")
  const current = holder()[KEY]
  if (current?.url === url) return current.sql
  // A different address (only ever in development, after .env.local changes): let the old pool go.
  if (current) void current.sql.end({ timeout: 5 }).catch(() => {})
  const sql = connectPostgres(url)
  holder()[KEY] = { url, sql }
  return sql
}

/** Closes the shared pool, letting queries under way finish first (for at most `timeout` seconds). */
export async function closeSharedSql(timeout = 5): Promise<void> {
  const current = holder()[KEY]
  if (!current) return
  holder()[KEY] = undefined
  await current.sql.end({ timeout })
}
