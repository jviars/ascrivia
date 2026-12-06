// How starting up went: server.ts applies the database migrations as it starts (scripts/migrate.mjs)
// and records the outcome here, for /api/health (Railway waits on it before sending writers to a new
// deployment) and /api/setup (the setup page explains a failure in plain words). Unset when nothing
// ran them, such as a server with no database configured.
//
// Next compiles route handlers into bundles of their own, apart from server.ts, so the state lives on
// globalThis rather than in this module. No "server-only": server.ts imports this file too.

export type MigrationProblem = "wrong_password" | "unreachable" | "bad_url" | "services_not_ready" | "migration_failed"

export interface Startup {
  state: "migrating" | "ready" | "failed"
  // No migrations had been applied before: a brand-new circle, not an update.
  firstInstall?: boolean
  problem?: MigrationProblem
  // For migration_failed: which file and what Postgres said (never a password or address).
  detail?: string
}

const KEY = Symbol.for("ascrivia.startup")

type WithStartup = typeof globalThis & { [KEY]?: Startup | null }

export const startup = (): Startup | null => (globalThis as WithStartup)[KEY] ?? null

export const setStartup = (next: Startup | null) => {
  ;(globalThis as WithStartup)[KEY] = next
}

// The setup page's last look at the sign-in service (app/api/setup), kept for a few seconds because
// the page asks often. It lives here, on globalThis, so the route that sets the circle up can have it
// looked at again at once: the next visitor shouldn't be sent to set up a circle that has an owner now.
const CHECK_KEY = Symbol.for("ascrivia.setup-check")

type WithCheck = typeof globalThis & { [CHECK_KEY]?: unknown }

export const lastSetupCheck = <T>(): T | null => ((globalThis as WithCheck)[CHECK_KEY] as T | undefined) ?? null

export const rememberSetupCheck = (check: unknown) => {
  ;(globalThis as WithCheck)[CHECK_KEY] = check
}

export const forgetSetupCheck = () => rememberSetupCheck(null)
