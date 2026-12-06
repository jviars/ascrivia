// Whether the circle is ready, for the setup page (and the gate that sends people there while it
// isn't). Public, so it only ever says whether each piece is in place, never a value: no addresses,
// keys or names.
//
//   ready       everything's running and up to date
//   platform    where it runs (railway, compose, server), so help can name the right place
//   database    ok, starting (being updated), not_connected (settings missing), unreachable (the
//               database or sign-in isn't answering), migration_failed (see migration)
//   migration   what went wrong updating the database, when it did
//   needsOwner  nobody has an account yet: the first person to open the circle sets it up
//   codeSource  where the setup code that takes comes from, so the page can say where to find it:
//               "variable" (ASCRIVIA_SETUP_CODE) or "derived" (from JWT_SECRET, shown in the log).
//               Never the code itself.

import { lastSetupCheck, rememberSetupCheck, startup, type MigrationProblem } from "@/lib/server/startup"
import { setupCodeSource } from "@/lib/server/setup-code"
import { authServiceUrl, getAuthAdmin, platformOf } from "@/lib/server/stack"

export const dynamic = "force-dynamic"

type DatabaseStatus = "ok" | "starting" | "not_connected" | "unreachable" | "migration_failed"

interface Check {
  database: "ok" | "unreachable"
  anyAccount: boolean
}

// The sign-in service is asked at most this often; the setup page polls. The last look is kept where
// the route that sets the circle up can reach it (lib/server/startup.ts), to have it looked at again.
const CACHE_MS = 10_000

const connected = () => Boolean(process.env.DATABASE_URL?.trim() && process.env.JWT_SECRET)

// The sign-in service answers, and through it the database it keeps accounts in.
async function check(): Promise<Check> {
  try {
    const health = await fetch(`${authServiceUrl()}/health`, { signal: AbortSignal.timeout(8_000) })
    if (!health.ok) return { database: "unreachable", anyAccount: false }
    const { data, error } = await getAuthAdmin().auth.admin.listUsers({ page: 1, perPage: 1 })
    if (error) return { database: "unreachable", anyAccount: false }
    return { database: "ok", anyAccount: data.users.length > 0 }
  } catch {
    return { database: "unreachable", anyAccount: false }
  }
}

const checked = (): Promise<Check> => {
  const cached = lastSetupCheck<{ at: number; check: Promise<Check> }>()
  if (cached && Date.now() - cached.at <= CACHE_MS) return cached.check
  const next = { at: Date.now(), check: check() }
  rememberSetupCheck(next)
  return next.check
}

export async function GET() {
  const run = startup()
  let database: DatabaseStatus
  let migration: { problem: MigrationProblem; detail: string | null } | null = null
  let anyAccount = false
  if (run?.state === "migrating") database = "starting"
  else if (run?.state === "failed") {
    database = "migration_failed"
    migration = { problem: run.problem ?? "migration_failed", detail: run.detail ?? null }
  } else if (!connected()) database = "not_connected"
  else {
    const result = await checked()
    database = result.database
    anyAccount = result.anyAccount
  }
  const ready = database === "ok"
  const needsOwner = ready && !anyAccount
  return Response.json(
    { ready, platform: platformOf(), database, migration, needsOwner, codeSource: needsOwner ? setupCodeSource() : null },
    { headers: { "cache-control": "no-store" } },
  )
}
