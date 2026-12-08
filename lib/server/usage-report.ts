// Everything Settings → Usage shows, put together for GET /api/usage: what Railway charges (when the
// owner has connected it), how much room the circle takes in its database and how much memory the app
// holds (measured here, so it works on Railway, docker compose and a plain server alike), and each
// writer's share. Nothing here reads anyone's words: only sizes, counts and word totals.
//
// No "server-only" here, so the tests can reach it.

import { readFileSync } from "node:fs"
import { countProjectWords } from "../cloud/projects"
import { QUERY_LIMIT, type CloudDb } from "../cloud/local-db"
import { normalizeSiteSettings, SITE_SETTINGS_ID } from "../community/site"
import type { SiteRoleRecord, SiteSettings, User } from "../community/types"
import { roughMonthlyEstimate } from "../hosting"
import type { ProjectRecord } from "../cloud/project-storage"
import type { MemberShare, StorageReport, UsagePlatform, UsageReport } from "../usage"
import { hostingOverview, type HostingResult } from "./hosting"
import { railwayPages } from "./railway-links"
import { railwayConnection, type RailwayDeps } from "./railway-access"
import { platformOf } from "./stack"
import type { OwnerBookUsage, OwnerImageUsage, StorageUsage, WritingUsage } from "./usage-queries"
import type { FileStorageView } from "../usage"

/** The database's sizes as the queries in usage-queries.ts measure them. */
export interface Measured {
  storage: StorageUsage
  writing: WritingUsage[]
  images: OwnerImageUsage[]
  books: OwnerBookUsage[]
}

export interface UsageDeps extends RailwayDeps {
  // Measures the database (usage-queries.ts); null where there is none to measure.
  measure: (() => Promise<Measured>) | null
  adminIds?: ReadonlySet<string>
  // The app's memory in bytes right now.
  memory?: () => number
  // Where images and books are kept (lib/server/files.ts).
  files?: () => Promise<FileStorageView>
}

/** Memory the container holds, as its control group says, or null where that isn't readable (not Linux, not in a container). */
export function containerMemory(read: (path: string) => string = (path) => readFileSync(path, "utf8")): number | null {
  for (const path of ["/sys/fs/cgroup/memory.current", "/sys/fs/cgroup/memory/memory.usage_in_bytes"]) {
    try {
      const bytes = Number(read(path).trim())
      if (Number.isFinite(bytes) && bytes > 0) return bytes
    } catch {
      // Not here; try the next kind.
    }
  }
  return null
}

/**
 * How much memory the app holds. On Railway, the container's own count, which is what Railway bills (page
 * cache included); anywhere else, the process's resident memory.
 */
export function appMemoryBytes(platform: UsagePlatform, container: () => number | null = containerMemory): number {
  const rss = process.memoryUsage().rss
  return platform === "railway" ? Math.max(rss, container() ?? 0) : rss
}

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0)

/** The circle's storage as the screen shows it: the database in parts that add up to it, and what's in its bucket. */
export function storageReport(measured: Measured, files: FileStorageView | null = null): StorageReport {
  const { storage, writing } = measured
  const writingBytes = sum(writing.map((entry) => entry.bytes))
  const imageBytes = storage.images.bytes
  const bookBytes = storage.books.bytes
  const bucketBytes = storage.bucketBytes
  const roomBytes = storage.roomBytes
  return {
    databaseBytes: storage.databaseBytes,
    writingBytes,
    imageBytes,
    images: storage.images.images,
    bookBytes,
    books: storage.books.books,
    bucketBytes,
    files,
    roomBytes,
    // Whatever the database holds besides: sign-ins, the circle's board and settings, indexes and Postgres's own bookkeeping.
    otherBytes: Math.max(0, storage.databaseBytes - writingBytes - (imageBytes + bookBytes - bucketBytes) - (roomBytes ?? 0)),
  }
}

/** Everyone in the circle: every account but the circle's own and those being deleted. */
async function circleMembers(db: CloudDb): Promise<User[]> {
  return (await db.query<User>("users", { where: { house: null }, orderBy: { field: "displayName" }, limit: QUERY_LIMIT })).filter((user) => !user.deletionScheduledFor)
}

/** One writer's projects (not the trash) and the words in them, from listings, so no writing is read. */
export async function projectTotals(db: CloudDb, ownerId: string): Promise<{ projects: number; words: number }> {
  const records = await db.query<ProjectRecord>("projects", { where: { ownerId }, limit: QUERY_LIMIT, listing: true })
  const live = records.filter((record) => !record.deletedAt)
  return { projects: live.length, words: sum(live.map((record) => countProjectWords(record.project))) }
}

export async function memberShare(db: CloudDb, user: Pick<User, "id" | "displayName" | "handle">, measured: Measured | null): Promise<MemberShare> {
  const totals = await projectTotals(db, user.id)
  const writing = measured?.writing.find((entry) => entry.ownerId === user.id)
  const images = measured?.images.find((entry) => entry.ownerId === user.id)
  const books = measured?.books.find((entry) => entry.ownerId === user.id)
  const writingBytes = writing?.bytes ?? 0
  const imageBytes = images?.bytes ?? 0
  const bookBytes = books?.bytes ?? 0
  return {
    userId: user.id,
    displayName: user.displayName,
    handle: user.handle,
    projects: totals.projects,
    words: totals.words,
    images: images?.images ?? 0,
    imageBytes,
    books: books?.books ?? 0,
    bookBytes,
    writingBytes,
    totalBytes: writingBytes + imageBytes + bookBytes,
  }
}

export interface Viewer {
  userId: string
  role: "owner" | "admin" | null
}

export interface ReportOptions {
  // "Check again": ask Railway now rather than use what it said a moment ago.
  fresh?: boolean
  now?: Date
}

/** What Settings → Usage shows to `viewer`. */
export async function buildUsageReport(deps: UsageDeps, viewer: Viewer, options: ReportOptions = {}): Promise<UsageReport> {
  const now = options.now ?? new Date((deps.now ?? Date.now)())
  const platform = platformOf(deps.env)
  const [settings, members, roles] = await Promise.all([
    deps.db.get<SiteSettings>("siteSettings", SITE_SETTINGS_ID),
    circleMembers(deps.db),
    deps.db.find<SiteRoleRecord>("siteRoles", { role: "owner" }),
  ])
  const site = normalizeSiteSettings(settings)
  const ownerIds = new Set([...roles.map((role) => role.userId), ...(deps.adminIds ?? [])])
  const owner = members.find((member) => ownerIds.has(member.id))

  // A database that can't be measured just now leaves the storage part out rather than the whole page.
  let measured: Measured | null = null
  if (deps.measure) {
    try {
      measured = await deps.measure()
    } catch (error) {
      console.warn("Couldn't measure the database for Usage:", error instanceof Error ? error.message : error)
    }
  }
  const files = deps.files ? await deps.files().catch(() => null) : null
  const storage = measured ? storageReport(measured, files) : null
  const memoryBytes = (deps.memory ?? (() => appMemoryBytes(platform)))()

  let hosting: UsageReport["hosting"] = null
  let hostingProblem: string | null = null
  let railway: UsageReport["railway"] = null
  if (platform === "railway") {
    const result: HostingResult = await hostingOverview(deps, { fresh: options.fresh, now })
    if (result.kind === "ok") hosting = result.overview
    if (result.kind === "problem") hostingProblem = result.message
    // After the read, so a sign-in Railway just refused shows as lost.
    railway = await railwayConnection(deps)
  }

  const me = members.find((member) => member.id === viewer.userId)
  const you = await memberShare(deps.db, me ?? { id: viewer.userId, displayName: "You", handle: "" }, measured)
  const manages = viewer.role !== null
  const shares = manages ? await Promise.all(members.map((member) => memberShare(deps.db, member, measured))) : null

  return {
    checkedAt: now.toISOString(),
    platform,
    circle: { name: site.circleName, chipIn: site.chipIn ?? null, writers: members.length, owner: owner?.displayName ?? null },
    role: viewer.role,
    railway,
    hosting,
    hostingProblem,
    estimate: platform === "railway" && !hosting ? roughMonthlyEstimate({ appMemoryBytes: memoryBytes, databaseBytes: storage?.databaseBytes ?? 0 }) : null,
    pages: platform === "railway" ? railwayPages(deps.env) : null,
    storage,
    app: { memoryBytes },
    you,
    members: shares ? shares.sort((left, right) => right.totalBytes - left.totalBytes || left.displayName.localeCompare(right.displayName)) : null,
  }
}
