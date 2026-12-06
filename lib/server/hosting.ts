// What Railway charges for the circle, read through the owner's Railway connection (railway-access.ts),
// and the twice-a-day check that brings the owner and co-owners a warning (through Lucy and the bell)
// before the trial runs out, the bill goes over the plan, or the disk fills. The pricing, forecast and
// warnings themselves are lib/hosting.ts.
//
// Railway allows a free or trial account about 100 API requests an hour and one read of the circle is
// five or six, so a read is kept for five minutes and shared by everyone who opens Usage; "Check again"
// asks sooner but not more than once a minute, and no more than a few reads an hour in all. Every query is
// optional: whatever Railway doesn't share is left out and named in `missing`.
//
// No "server-only" here, so the tests can reach it.

import type { CloudDb, CloudRecord } from "../cloud/local-db"
import { HOUSE_USER_ID } from "../community/groups"
import type { Notification, SiteRoleRecord, User } from "../community/types"
import { assembleOverview, LAPSED_WARNING, readWindows, STEP_SECONDS, type HostingOverview, type HostingWarning } from "../hosting"
import { projectDetails, projectUsage, RailwayError, usageMetrics, volumeSizes, type RailwayAccess } from "./railway"
import { railwayAccess, railwayConnection, railwayLapsed, type RailwayDeps } from "./railway-access"
import { platformOf } from "./stack"

const DAY_MS = 24 * 60 * 60_000
/** A read is shared by everyone for this long. */
export const CACHE_MS = 5 * 60_000
/** "Check again" asks Railway at most this often. */
export const FRESH_GAP_MS = 60_000
/** Reads of Railway in an hour, however they were asked for. */
export const READS_PER_HOUR = 8
/** Sent warnings are forgotten after this long, so one that comes back later is sent again. */
export const REMEMBER_MS = 90 * DAY_MS

export type HostingResult =
  | { kind: "ok"; overview: HostingOverview }
  | { kind: "not-connected" }
  // Railway stopped accepting the sign-in: the owner connects again.
  | { kind: "lost"; message: string }
  // Railway didn't answer just now; trying again later may work.
  | { kind: "problem"; message: string }

/** null: Railway didn't give that part (refused, or didn't answer). Anything else is a bug, and is thrown. */
async function optional<T>(work: Promise<T>): Promise<T | null> {
  try {
    return await work
  } catch (error) {
    if (error instanceof RailwayError) return null
    throw error
  }
}

/** Everything Railway shares about what the circle costs, and what needs doing about it. */
export async function readHosting(env: Record<string, string | undefined>, access: RailwayAccess, now = new Date()): Promise<HostingOverview> {
  // The project has to answer: without it the connection itself is broken, and the error says what to do.
  const project = await projectDetails(env, access)
  const windows = readWindows(project, now)
  const [usage, recent, sinceMade, metrics, volumes] = await Promise.all([
    optional(projectUsage(env, access, new Date(windows.period.start), now)),
    windows.wantsRate ? optional(projectUsage(env, access, windows.rateFrom, now)) : null,
    windows.trialFrom ? optional(projectUsage(env, access, windows.trialFrom, now)) : null,
    optional(usageMetrics(env, access, new Date(now.getTime() - 7 * DAY_MS), STEP_SECONDS)),
    optional(volumeSizes(env, access)),
  ])
  return assembleOverview({ now, project, windows, usage, recent, sinceMade, metrics, volumes })
}

/* ---------- keeping a read, and counting them ---------------------------------------------------- */

// Next compiles each route into a bundle of its own, so what the routes share lives on globalThis.
const STATE = Symbol.for("ascrivia.hosting")
interface HostingState {
  cached: { at: number; overview: HostingOverview } | null
  reads: number[]
  // A read of Railway that's under way, which anyone else asking meanwhile waits for instead of asking again.
  inflight: Promise<HostingResult> | null
}
const state = (): HostingState => {
  const holder = globalThis as typeof globalThis & { [STATE]?: HostingState }
  return (holder[STATE] ??= { cached: null, reads: [], inflight: null })
}

/** Forgets the last read: after connecting or removing access, or in a test. */
export const forgetHosting = () => {
  const held = state()
  held.cached = null
  held.reads = []
  held.inflight = null
}

const readsInTheLastHour = (now: number) => state().reads.filter((at) => now - at < 60 * 60_000).length

export interface HostingOptions {
  // "Check again": ask Railway now rather than wait for the five minutes to pass.
  fresh?: boolean
  // The scheduled check: ask now, however recently and however often Railway has been asked.
  force?: boolean
  now?: Date
}

export async function hostingOverview(deps: RailwayDeps, options: HostingOptions = {}): Promise<HostingResult> {
  const now = options.now ?? new Date((deps.now ?? Date.now)())
  const at = now.getTime()
  const connection = await railwayConnection(deps)
  if (connection.state === "not-connected") {
    forgetHosting()
    return { kind: "not-connected" }
  }
  if (connection.state === "lost") {
    forgetHosting()
    return { kind: "lost", message: connection.error ?? "" }
  }

  const held = state()
  const cached = held.cached
  const age = cached ? at - cached.at : Number.POSITIVE_INFINITY
  if (cached && !options.force) {
    if (age < (options.fresh ? FRESH_GAP_MS : CACHE_MS)) return { kind: "ok", overview: cached.overview }
    // Asked about as often as Railway allows already: the last read is the best there is.
    if (readsInTheLastHour(at) >= READS_PER_HOUR) return { kind: "ok", overview: cached.overview }
  }

  // Two writers opening Usage at once make one read, not two.
  if (held.inflight) return held.inflight
  const reading = readFromRailway(deps, now, cached?.overview ?? null)
  held.inflight = reading
  try {
    return await reading
  } finally {
    if (held.inflight === reading) held.inflight = null
  }
}

/** Asks Railway, once, and keeps what it says. `last` is the read before, which stands in when Railway can't answer. */
async function readFromRailway(deps: RailwayDeps, now: Date, last: HostingOverview | null): Promise<HostingResult> {
  const held = state()
  const at = now.getTime()
  let access: RailwayAccess | null
  try {
    access = await railwayAccess(deps)
  } catch (error) {
    if (!(error instanceof RailwayError)) throw error
    return last ? { kind: "ok", overview: last } : { kind: "problem", message: error.message }
  }
  if (!access) {
    // Refreshing the sign-in was just refused: it's lost from now on.
    forgetHosting()
    return { kind: "lost", message: (await railwayConnection(deps)).error ?? "" }
  }

  held.reads = [...held.reads.filter((when) => at - when < 60 * 60_000), at]
  try {
    const overview = await readHosting(deps.env, access, now)
    held.cached = { at, overview }
    return { kind: "ok", overview }
  } catch (error) {
    if (!(error instanceof RailwayError)) throw error
    if (error.denied) {
      // A good sign-in that Railway says doesn't reach the project: connect again.
      await railwayLapsed(deps, error)
      forgetHosting()
      return { kind: "lost", message: (await railwayConnection(deps)).error ?? error.message }
    }
    return last ? { kind: "ok", overview: last } : { kind: "problem", message: error.message }
  }
}

/* ---------- the twice-a-day check ------------------------------------------------------------------ */

export const HOSTING_ALERTS_ID = "hosting-alerts"

// The keys of the warnings already brought, with when. Only the server reads it.
export interface HostingAlertsRecord extends CloudRecord {
  sent: Record<string, string>
}

/** Everyone who looks after the circle and has an account in it: the owners and co-owners, and any ASCRIVIA_ADMIN_IDS. */
export async function caretakers(db: CloudDb, adminIds: Iterable<string> = []): Promise<string[]> {
  const ids = new Set<string>([...(await db.getAll<SiteRoleRecord>("siteRoles")).map((role) => role.userId), ...adminIds])
  const found: string[] = []
  for (const id of ids) {
    const user = await db.get<User>("users", id)
    if (user && !user.house && !user.deletionScheduledFor) found.push(id)
  }
  return found.sort()
}

export interface HostingCheckDeps extends RailwayDeps {
  // Accounts that are always owners (ASCRIVIA_ADMIN_IDS).
  adminIds?: Iterable<string>
}

/** The notification a warning becomes: from the circle's own account, to one of its caretakers, to open Usage. */
export function warningNotification(warning: HostingWarning, userId: string, at: Date): Notification {
  return {
    // One per warning, person and day, so two checks at once bring one.
    id: `ntf_hosting_${warning.key}_${at.toISOString().slice(0, 10)}_${userId}`,
    userId,
    kind: "hosting",
    actorId: HOUSE_USER_ID,
    targetId: null,
    label: warning.note,
    link: "/settings?tab=usage",
    read: false,
    createdAt: at.toISOString(),
  }
}

/**
 * The warnings in `warnings` that haven't been brought in the last 90 days, and the record of what has been
 * brought once they have been. A warning that went away and came back inside the 90 days isn't brought again;
 * the lost-connection warning is forgotten once Railway is connected so losing it again is.
 */
export function dueWarnings(
  warnings: HostingWarning[],
  before: Record<string, string>,
  now: Date,
  options: { connected: boolean },
): { due: HostingWarning[]; sent: Record<string, string> } {
  const recent = (key: string) => {
    const when = Date.parse(before[key] ?? "")
    return Number.isFinite(when) && now.getTime() - when < REMEMBER_MS
  }
  const due = warnings.filter((warning) => !recent(warning.key))
  const kept = Object.fromEntries(Object.keys(before).filter((key) => recent(key) && !(options.connected && key === LAPSED_WARNING.key)).map((key) => [key, before[key]]))
  return { due, sent: { ...kept, ...Object.fromEntries(due.map((warning) => [warning.key, now.toISOString()])) } }
}

/** The "hosting" task, twice a day: brings the owner and co-owners each new warning, once. */
export async function checkHosting(deps: HostingCheckDeps): Promise<Record<string, unknown>> {
  if (platformOf(deps.env) !== "railway") return { skipped: "not on Railway" }
  const now = new Date((deps.now ?? Date.now)())
  const result = await hostingOverview(deps, { force: true, now })
  let warnings: HostingWarning[] = []
  let connected = false
  if (result.kind === "ok") {
    warnings = result.overview.warnings
    connected = true
  } else if (result.kind === "lost") {
    warnings = [LAPSED_WARNING]
  } else if (result.kind === "not-connected") {
    // Never connected is the owner's choice (Usage works without it): nothing to warn about.
    return { connection: "none", sent: 0 }
  } else {
    // Railway didn't answer: nothing is learned, and nothing already brought is forgotten.
    return { connection: "unreachable", sent: 0 }
  }

  const record = await deps.db.get<HostingAlertsRecord>("accountSecrets", HOSTING_ALERTS_ID)
  const before = record?.sent ?? {}
  const { due, sent } = dueWarnings(warnings, before, now, { connected })
  let brought = 0
  if (due.length > 0) {
    for (const userId of await caretakers(deps.db, deps.adminIds)) {
      for (const warning of due) {
        await deps.db.put("notifications", warningNotification(warning, userId, now))
        brought += 1
      }
    }
  }
  if (JSON.stringify(sent) !== JSON.stringify(before)) await deps.db.put("accountSecrets", { id: HOSTING_ALERTS_ID, sent } satisfies HostingAlertsRecord)
  return { connection: connected ? "connected" : "lost", warnings: warnings.length, brought }
}
