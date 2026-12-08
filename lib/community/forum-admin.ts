// What the circle's owner and co-owners look after from Settings → People: who's in the circle,
// suspending someone for a while, and taking a book down. Their roles and the circle's settings are in
// forum-site.ts.

import type { CloudWhere } from "../cloud/local-db"
import type { AdminWriterView, CommunityApi } from "./api"
import { activeSuspension, DAY, daysFrom, isoIn, isString, now, quoted, type ForumKernel } from "./forum-kernel"
import { HOUSE_USER_ID, MODERATION_REASON_MAX, THREAD_PAGE_SIZE } from "./groups"
import { mediaOwnerOf } from "./media"
import { cleanUserText } from "./text"
import type { PublishedWork, Suspension, User, WorkNote } from "./types"
import { toUserCard } from "./user-card"

export type AdminApi = Pick<
  CommunityApi,
  "getAdminOverview" | "adminFindWriters" | "adminListWriters" | "listSuspended" | "suspendWriter" | "unsuspendWriter" | "takeDownBook"
>

export function createAdminService(kernel: ForumKernel): AdminApi {
  const { db, notify, invalid, notFound, requireSite, siteRoleOf } = kernel
  const requireManager = (message?: string) => requireSite("manage", message)

  // Their roles come along, so the buttons that depend on them (a reset link, deleting an account) show
  // only where they'd work.
  // When someone last saved their writing: their newest project's save time, from the listing so no
  // writing is read.
  const lastActiveAt = async (userId: string): Promise<string | null> => {
    const [newest] = await db.query<{ id: string; updatedAt: string }>("projects", {
      where: { ownerId: userId, deletedAt: null },
      orderBy: { field: "updatedAt", direction: "desc" },
      limit: 1,
      listing: true,
    })
    return newest?.updatedAt ?? null
  }

  const toAdminWriters = async (users: User[]): Promise<AdminWriterView[]> => {
    const members = users.filter((user) => !user.house)
    const [roles, active] = await Promise.all([
      Promise.all(members.map((user) => siteRoleOf(user.id))),
      Promise.all(members.map((user) => lastActiveAt(user.id))),
    ])
    return members.map((user, index) => ({
      user: toUserCard(user),
      role: roles[index],
      suspension: activeSuspension(user),
      createdAt: user.createdAt,
      lastActiveAt: active[index],
      deletionScheduledFor: user.deletionScheduledFor ?? null,
    }))
  }

  return {
    async getAdminOverview() {
      await requireManager()
      const [writers, newWriters, suspended, problems, errors] = await Promise.all([
        // Not the circle's own account.
        db.count("users", { house: null }),
        db.count("users", { house: null, createdAt: { gte: isoIn(-7 * DAY) } }),
        db.count("users", { suspended: true }),
        db.count("feedback", { kind: "problem", status: "open" }),
        db.count("feedback", { kind: "error", status: "open" }),
      ])
      return { writers, newWriters, suspended, problems, errors }
    },

    async adminListWriters(options) {
      await requireManager()
      const where: CloudWhere = { house: null }
      // The cursor is the last writer's sign-up time; two sign-ups in the same millisecond could share a page edge.
      if (isString(options?.cursor)) where.createdAt = { lt: options.cursor }
      const rows = await db.query<User>("users", { where, orderBy: { field: "createdAt", direction: "desc" }, limit: THREAD_PAGE_SIZE + 1 })
      const page = rows.slice(0, THREAD_PAGE_SIZE)
      const last = page[page.length - 1]
      return { items: await toAdminWriters(page), next: rows.length > THREAD_PAGE_SIZE && last ? last.createdAt : null }
    },

    async adminFindWriters(search) {
      await requireManager()
      const term = typeof search === "string" ? search.trim().replace(/^@/, "").slice(0, 60) : ""
      if (!term) return []
      const [byHandle, byName] = await Promise.all([
        db.query<User>("users", { where: { handle: { search: term } }, orderBy: { field: "handle" }, limit: 20 }),
        db.query<User>("users", { where: { displayName: { search: term } }, orderBy: { field: "displayName" }, limit: 20 }),
      ])
      const seen = new Set<string>()
      return toAdminWriters([...byHandle, ...byName].filter((user) => !seen.has(user.id) && Boolean(seen.add(user.id))))
    },

    async listSuspended() {
      await requireManager()
      return toAdminWriters(await db.query<User>("users", { where: { suspended: true }, orderBy: { field: "handle" }, limit: 200 }))
    },

    async suspendWriter(userId, input) {
      const viewer = await requireManager("Only the circle's owner and co-owners can suspend accounts.")
      if (!isString(userId)) throw notFound("That writer could not be found.")
      if (userId === viewer.id) throw invalid("You can't suspend yourself.")
      if (await siteRoleOf(userId)) throw invalid("The circle's owners and co-owners can't be suspended. Take away their role first.")
      const user = await db.get<User>("users", userId)
      if (!user || user.house) throw notFound("That writer could not be found.")
      const days = daysFrom(input?.days)
      const reason = cleanUserText(input?.reason, MODERATION_REASON_MAX) || "The circle's owner paused your account."
      const suspension: Suspension = { reason, until: days ? isoIn(days * DAY) : null, by: viewer.id, at: now() }
      // Only these fields, so a profile change saved meanwhile stays.
      await db.commit({ collection: "users", id: user.id, patch: { suspension, suspended: true } satisfies Partial<User> })
    },

    async unsuspendWriter(userId) {
      await requireManager("Only the circle's owner and co-owners can lift suspensions.")
      const user = isString(userId) ? await db.get<User>("users", userId) : null
      if (!user || !user.suspended) return
      await db.commit({ collection: "users", id: user.id, patch: { suspension: null, suspended: false } satisfies Partial<User> })
    },

    async takeDownBook(workId, reason) {
      await requireManager("Only the circle's owner and co-owners can take books down.")
      const [work] = isString(workId) ? await db.query<PublishedWork>("published", { where: { id: workId }, limit: 1, listing: true }) : []
      if (!work) throw notFound("That book could not be found.")
      const why = cleanUserText(reason, MODERATION_REASON_MAX)
      for (const note of await db.find<WorkNote>("workNotes", { workId: work.id })) await db.delete("workNotes", note.id)
      await db.delete("published", work.id)
      // The cover goes too, in case the picture was the problem; the project keeps its typeset cover.
      if (work.coverMediaId && (await mediaOwnerOf(db, work.coverMediaId)) === work.ownerId) await db.delete("media", work.coverMediaId)
      // The circle's own account tells the writer, so it reads as the circle's decision rather than one person's.
      await notify(work.ownerId, "content-removed", HOUSE_USER_ID, work.id, `took ${quoted(work.title)} out of the Library${why ? `: ${why}` : ""}. Your project is still yours.`, `/projects`)
    },
  }
}
