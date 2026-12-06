// Brings the database up to date as the server starts: scripts/migrate.mjs runs as a separate process,
// so a failure is reported (lib/server/startup.ts, then /api/health and the setup page) rather than
// taking the server down. Railway waits on /api/health, so writers stay on the previous deployment
// until it's done.

import { spawn } from "node:child_process"
import { existsSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { setStartup, type MigrationProblem } from "../lib/server/startup"

// The built server's copy (scripts/build-server.mjs puts it next to dist/server.mjs), or the source.
export function migrateScript(cwd = process.cwd()): string | null {
  return [join(cwd, "dist/migrate.mjs"), join(cwd, "scripts/migrate.mjs")].find((path) => existsSync(path)) ?? null
}

interface Outcome {
  ok?: boolean
  skipped?: boolean
  firstInstall?: boolean
  problem?: MigrationProblem
  detail?: string
}

export function migrate(script: string): Promise<void> {
  setStartup({ state: "migrating" })
  const statusFile = join(tmpdir(), `ascrivia-migrate-${process.pid}.json`)
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [script], { env: { ...process.env, ASCRIVIA_MIGRATE_STATUS: statusFile }, stdio: "inherit" })
    const finish = () => {
      let outcome: Outcome
      try {
        outcome = JSON.parse(readFileSync(statusFile, "utf8")) as Outcome
        rmSync(statusFile, { force: true })
      } catch {
        outcome = { ok: false, problem: "migration_failed", detail: "The database update stopped without saying how it went." }
      }
      if (outcome.ok && outcome.skipped) setStartup(null)
      else if (outcome.ok) setStartup({ state: "ready" })
      else setStartup({ state: "failed", firstInstall: outcome.firstInstall, problem: outcome.problem ?? "migration_failed", detail: outcome.detail })
      resolve()
    }
    child.on("exit", finish)
    child.on("error", (error) => {
      console.error("Couldn't start the database update:", error.message)
      setStartup({ state: "failed", problem: "migration_failed", detail: "The database update couldn't start." })
      resolve()
    })
  })
}
