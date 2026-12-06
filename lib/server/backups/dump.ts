// Making the dump a backup is made of: pg_dump, in custom format (compressed, and what pg_restore reads),
// of the three schemas a circle lives in: public (the writing, images and everything the app keeps),
// auth (the sign-in service's accounts, with passwords hashed) and ascrivia_private (the writing rooms'
// edits). Its output is handed on as it is made, so the dump is never held whole in memory.
//
// pg_dump gets the database's address from DATABASE_URL through its own environment variables rather than the
// command line, so the password never shows up in the list of running programs, and gets nothing else of
// the server's environment (JWT_SECRET stays where it is). The Docker image has pg_dump 17 to match the
// circle's Postgres 17 (Dockerfile).
//
// No "server-only" here, so the tests can reach it.

import { spawn } from "node:child_process"
import { AppProblem } from "../apps"

export const DUMP_SCHEMAS = ["public", "auth", "ascrivia_private"] as const

// A dump of a circle takes seconds to minutes; one still going after this long is stuck.
const DUMP_LIMIT_MS = 45 * 60_000

export const PG_DUMP_MISSING =
  "This server has no pg_dump, which backups need. The Ascrivia image includes it; if you run Ascrivia some other way, install the PostgreSQL 17 client tools (they include pg_dump)."

/** The connection pg_dump is told about through PGHOST, PGPORT and the rest, from a postgres:// address. */
export function pgEnvironment(databaseUrl: string): Record<string, string> {
  let url: URL
  try {
    url = new URL(databaseUrl)
  } catch {
    throw new AppProblem("The database address this server was given isn’t valid, so there is nothing to back up.")
  }
  if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") throw new AppProblem("The database address this server was given isn’t a Postgres address, so there is nothing to back up.")
  const environment: Record<string, string> = {
    PGHOST: decodeURIComponent(url.hostname).replace(/^\[|\]$/g, ""),
    PGPORT: url.port || "5432",
    PGUSER: decodeURIComponent(url.username || "postgres"),
    PGDATABASE: decodeURIComponent(url.pathname.replace(/^\//, "")) || "postgres",
    PGAPPNAME: "ascrivia-backup",
    PGCONNECT_TIMEOUT: "30",
  }
  if (url.password) environment.PGPASSWORD = decodeURIComponent(url.password)
  const mode = url.searchParams.get("sslmode")
  if (mode) environment.PGSSLMODE = mode
  return environment
}

// A program started for a backup is given the search path and what it is told here, and none of the server's own
// environment (JWT_SECRET, DATABASE_URL, the Resend key).
const childEnvironment = (extra: Record<string, string> = {}): NodeJS.ProcessEnv => ({ PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin", ...extra }) as unknown as NodeJS.ProcessEnv

export function dumpArguments(): string[] {
  return ["--format=custom", ...DUMP_SCHEMAS.map((schema) => `--schema=${schema}`), "--lock-wait-timeout=60s", "--no-password"]
}

/** What pg_dump said went wrong, in plain words and without anything secret. */
export function dumpProblem(stderr: string, password: string | undefined): AppProblem {
  const text = password ? stderr.split(password).join("…") : stderr
  const last = text
    .split("\n")
    .map((line) => line.replace(/^pg_dump: (error: )?/, "").trim())
    .filter(Boolean)
    .pop()
  if (/server version mismatch|aborting because of/i.test(text)) {
    return new AppProblem("pg_dump on this server is older than the circle’s database, so it won’t make a backup. Install the PostgreSQL 17 client tools (the Ascrivia image has them).")
  }
  if (/password authentication failed|no password supplied/i.test(text)) return new AppProblem("pg_dump couldn’t sign in to the circle’s database.")
  if (/could not translate host name|could not connect|connection refused|timeout expired|Connection timed out/i.test(text)) {
    return new AppProblem("pg_dump couldn’t reach the circle’s database. Check that the database service is running.")
  }
  return new AppProblem(`pg_dump stopped before it finished${last ? `: “${last.slice(0, 200)}”` : "."}`)
}

export interface DumpOptions {
  // Tests: another program that behaves like pg_dump.
  command?: string
  args?: string[]
  environment?: Record<string, string>
  limitMs?: number
}

/**
 * Runs pg_dump and gives its output as a stream. It ends normally only if pg_dump finished cleanly: a dump that
 * stops half way throws instead, so whatever is reading it never mistakes a broken dump for a whole one.
 */
export async function* dumpDatabase(databaseUrl: string, options: DumpOptions = {}): AsyncGenerator<Buffer> {
  const environment = options.environment ?? pgEnvironment(databaseUrl)
  const child = spawn(options.command ?? "pg_dump", options.args ?? dumpArguments(), {
    env: childEnvironment({ LANG: "C", ...environment }),
    stdio: ["ignore", "pipe", "pipe"],
  })
  let stderr = ""
  child.stderr.on("data", (piece: Buffer) => {
    stderr = (stderr + piece.toString("utf8")).slice(-4000)
  })
  const failed: { error: Error | null } = { error: null }
  child.on("error", (error) => {
    failed.error = error
  })
  const closed = new Promise<number | null>((resolve) => {
    child.on("close", (code) => resolve(code))
    child.on("error", () => resolve(null))
  })
  const timer = setTimeout(() => child.kill("SIGTERM"), options.limitMs ?? DUMP_LIMIT_MS)
  let finished = false
  try {
    // A program that couldn't start leaves its output closed before anything was read; that's reported below, by what it was.
    try {
      for await (const piece of child.stdout) yield piece as Buffer
    } catch (error) {
      await closed
      if (!failed.error) throw error
    }
    const code = await closed
    if (failed.error && (failed.error as NodeJS.ErrnoException).code === "ENOENT") throw new AppProblem(PG_DUMP_MISSING)
    if (failed.error) throw new AppProblem(`pg_dump couldn’t start: ${failed.error.message}`)
    if (code !== 0) {
      if (code === null) throw new AppProblem("pg_dump took too long and was stopped. The backup wasn’t made.")
      throw dumpProblem(stderr, environment.PGPASSWORD)
    }
    finished = true
  } finally {
    clearTimeout(timer)
    // Stopped early (the upload failed): don't leave pg_dump running.
    if (!finished) child.kill("SIGTERM")
  }
}

/** The version pg_dump reports ("17.5"), or null if there is no pg_dump on this server. */
export function pgDumpVersion(command = "pg_dump"): Promise<string | null> {
  return new Promise((resolve) => {
    let output = ""
    let child: ReturnType<typeof spawn>
    try {
      child = spawn(command, ["--version"], { env: childEnvironment(), stdio: ["ignore", "pipe", "ignore"] })
    } catch {
      resolve(null)
      return
    }
    child.stdout?.on("data", (piece: Buffer) => {
      output += piece.toString("utf8")
    })
    child.on("error", () => resolve(null))
    child.on("close", (code) => resolve(code === 0 ? (/(\d+(?:\.\d+)*)/.exec(output)?.[1] ?? "") || null : null))
  })
}
