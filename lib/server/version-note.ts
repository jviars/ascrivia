// "Ascrivia was updated": when the server starts on a version other than the one it last recorded, Lucy brings
// everyone in the circle a note linking to Settings → About, which shows what changed in that version
// (lib/changelog.ts). A circle updates itself, so this is how its members hear about it.
//
// The version the server runs is recorded in the database (accountSecrets, "app-version"). The first time a
// circle is seen there is nothing to compare with, so it is only recorded: a brand-new circle was not
// "updated". Going back to an older version (a rollback) is recorded without a note. The note for each person
// has an id made from the version and their id and is written only if it isn't there, so a start that stops
// halfway and runs again tells nobody twice, and a note someone has read stays read. A note for an older version
// they hadn't read yet is marked read, so only the newest waits for them.
//
// No "server-only" here, so the tests can reach it.

import type { CloudRecord } from "../cloud/local-db"
import { HOUSE_USER_ID } from "../community/groups"
import type { Notification, User } from "../community/types"
import type { AppsDeps } from "./apps"

export const VERSION_ID = "app-version"

interface VersionRecord extends CloudRecord {
  version: string
  at: string
}

/** The three numbers of a release ("0.5.0", "v1.2.10-beta"), or null for anything else ("dev", ""). */
function numbersOf(version: string): [number, number, number] | null {
  const match = /^v?(\d+)\.(\d+)\.(\d+)/.exec(version.trim())
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null
}

/** Negative when `a` is the older release, positive when it's newer, 0 when they're the same; null when either isn't a release number. */
export function compareVersions(a: string, b: string): number | null {
  const left = numbersOf(a)
  const right = numbersOf(b)
  if (!left || !right) return null
  for (let index = 0; index < 3; index += 1) if (left[index] !== right[index]) return left[index] - right[index]
  return 0
}

/** The note one person gets. */
export function updateNotification(version: string, userId: string, at: Date): Notification {
  return {
    id: `ntf_updated_${version}_${userId}`,
    userId,
    kind: "updated",
    actorId: HOUSE_USER_ID,
    targetId: version,
    label: `says Ascrivia was updated to ${version}. See what’s new.`,
    link: "/settings?tab=about",
    read: false,
    createdAt: at.toISOString(),
  }
}

export type VersionOutcome = { kind: "same" | "first" | "rollback" | "unknown" } | { kind: "updated"; from: string; told: number }

/**
 * Compares the running version with the recorded one, brings everyone a note if it's a newer release, and records it.
 * Safe to call again: it only does anything when the version differs from what's recorded.
 */
export async function noteVersion(deps: Pick<AppsDeps, "db" | "now">, running: string | null | undefined): Promise<VersionOutcome> {
  const version = (running ?? "").trim().replace(/^v(?=\d)/i, "")
  if (!numbersOf(version)) return { kind: "unknown" }
  const now = new Date((deps.now ?? Date.now)())
  const record = async () => deps.db.put("accountSecrets", { id: VERSION_ID, version, at: now.toISOString() } satisfies VersionRecord)
  const stored = await deps.db.get<VersionRecord>("accountSecrets", VERSION_ID)
  if (!stored) {
    await record()
    return { kind: "first" }
  }
  if (stored.version === version) return { kind: "same" }
  const order = compareVersions(version, stored.version)
  if (order !== null && order < 0) {
    await record()
    return { kind: "rollback" }
  }
  let told = 0
  for (const user of await deps.db.getAll<User>("users")) {
    if (user.house || user.deletionScheduledFor) continue
    const note = updateNotification(version, user.id, now)
    if (await deps.db.commit({ collection: "notifications", id: note.id, create: note })) told += 1
    // Only the newest version's note waits for them: one they hadn't read yet is read now.
    for (const older of await deps.db.find<Notification>("notifications", { userId: user.id, kind: "updated", read: false })) {
      if (older.id !== note.id) await deps.db.put("notifications", { ...older, read: true } satisfies Notification)
    }
  }
  await record()
  return { kind: "updated", from: stored.version, told }
}

// Once for each server process: the first scheduled turn after it starts. Next compiles each route into a bundle of
// its own, so what's been done is kept where every bundle finds it.
const NOTED = Symbol.for("ascrivia.version-noted")

/** Notes the version the first time it's called in this process; a failure (the database not ready) is tried again on the next call. */
export async function noteVersionOnce(deps: Pick<AppsDeps, "db" | "now">, running: string | null | undefined): Promise<void> {
  const holder = globalThis as typeof globalThis & { [NOTED]?: string }
  if (holder[NOTED] === (running ?? "")) return
  try {
    const outcome = await noteVersion(deps, running)
    holder[NOTED] = running ?? ""
    if (outcome.kind === "updated") console.log(`Ascrivia was updated from ${outcome.from} to ${running}; ${outcome.told} people were told.`)
  } catch (error) {
    console.error("Couldn't check whether Ascrivia was updated:", error instanceof Error ? error.message : error)
  }
}
