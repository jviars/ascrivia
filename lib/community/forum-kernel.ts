// What every part of the circle's services shares: who is asking and what they may do, reading and
// writing records safely, and turning threads and replies into what a viewer sees. lib/community/forum.ts
// (the board and invites), forum-admin.ts, forum-site.ts, forum-events.ts, forum-follows.ts,
// forum-submissions.ts and forum-feedback.ts are built on it.
//
// Who may do what:
// - Everyone in the circle reads its board, posts, replies, plans sprints and edits its pages, unless
//   they're suspended. Blocks hide writers from each other either way.
// - The owner and co-owners (lib/community/site.ts) also pin, lock, remove and restore threads and
//   replies, take down books and challenges, invite friends, suspend accounts and rename the circle.
//   Only owners choose co-owners and delete someone else's account.

import type { CloudCollection, CloudDb, CloudRecord } from "../cloud/local-db"
import { CommunityError, type CommentView, type ThreadView, type UserCard } from "./api"
import { CIRCLE_ID, CIRCLE_SLUG, normalizeComment, normalizeThread } from "./groups"
import { DEFAULT_CIRCLE_NAME, higherRole, normalizeSiteSettings, SITE_SETTINGS_ID, siteCan, type SiteCapability } from "./site"
import type { ActivityEvent, ActivityKind, Block, Group, NotificationKind, SiteRole, SiteRoleRecord, SiteSettings, Suspension, Thread, ThreadComment, ThreadMark, User } from "./types"
import { missingUserCard, toUserCard } from "./user-card"

export interface ForumContext {
  db: CloudDb
  getActorId: () => string | null
  // Accounts that are always owners, set on the server (ASCRIVIA_ADMIN_IDS).
  isServerOwner: (userId: string) => boolean
  notify: (userId: string, kind: NotificationKind, actorId: string, targetId: string | null, label: string, link?: string) => Promise<void>
  addActivity: (actorId: string, kind: ActivityKind, extra?: Partial<ActivityEvent>) => Promise<void>
}

export const MINUTE = 60_000
export const HOUR = 60 * MINUTE
export const DAY = 24 * HOUR

export const now = () => new Date().toISOString()
export const isoIn = (milliseconds: number) => new Date(Date.now() + milliseconds).toISOString()
export const isString = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 200
export const markId = (threadId: string, userId: string) => `${threadId}:${userId}`

export const excerptOf = (text: string, length = 140) => {
  const flat = text.replace(/\s+/g, " ").trim()
  return flat.length > length ? `${flat.slice(0, length - 1)}…` : flat
}
export const quoted = (title: string) => `“${excerptOf(title, 60)}”`

export const daysFrom = (value: unknown, max = 3650): number | null => {
  if (value === null || value === undefined) return null
  const days = Math.round(Number(value))
  if (!Number.isFinite(days) || days < 1) return null
  return Math.min(days, max)
}

export const activeUntil = (until: string | null | undefined) => !until || until > now()

export const activeSuspension = (user: Pick<User, "suspension"> | null | undefined): Suspension | null => {
  const suspension = user?.suspension
  return suspension && activeUntil(suspension.until) ? suspension : null
}

export const suspendedMessage = (suspension: Suspension) => {
  const until = suspension.until ? ` until ${new Date(suspension.until).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })}` : ""
  return `Your account is suspended${until}. ${suspension.reason}`.trim()
}

// The circle as it's kept, or as it starts out before the server has made it (lib/community/forum-setup.ts).
export const circleRecord = (raw: Partial<Group> | null | undefined, at = new Date(0).toISOString()): Group => ({
  id: CIRCLE_ID,
  name: raw?.name || DEFAULT_CIRCLE_NAME,
  slug: CIRCLE_SLUG,
  description: typeof raw?.description === "string" ? raw.description : "",
  coverColor: typeof raw?.coverColor === "string" ? raw.coverColor : "#7a3b2e",
  ownerId: raw?.ownerId ?? "",
  house: true,
  createdAt: raw?.createdAt ?? at,
  updatedAt: raw?.updatedAt ?? raw?.createdAt ?? at,
  revision: typeof raw?.revision === "number" ? raw.revision : 0,
})

export interface Viewer {
  id: string | null
  user: User | null
  // Owner or co-owner of the circle.
  role: SiteRole | null
  // Writers this viewer blocked or was blocked by.
  blocked: Set<string>
}

export interface Participant extends Viewer {
  id: string
  user: User
}

export function createForumKernel(context: ForumContext) {
  const { db, getActorId, isServerOwner, notify, addActivity } = context

  const invalid = (message: string) => new CommunityError("invalid", message)
  const forbidden = (message = "You can't do that.") => new CommunityError("forbidden", message)
  const notFound = (message = "That couldn't be found.") => new CommunityError("not-found", message)
  const slowDown = (message: string) => new CommunityError("slow-down", message)

  /* ---------- who looks after the circle, and its settings ------------------ */

  const siteRoleOf = async (userId: string | null): Promise<SiteRole | null> => {
    if (!userId) return null
    const record = await db.get<SiteRoleRecord>("siteRoles", userId)
    return higherRole(isServerOwner(userId) ? "owner" : null, record?.role ?? null)
  }

  const loadSettings = async (): Promise<SiteSettings> => normalizeSiteSettings(await db.get<SiteSettings>("siteSettings", SITE_SETTINGS_ID))

  const loadCircle = async (): Promise<Group> => circleRecord(await db.get<Group>("groups", CIRCLE_ID))

  /* ---------- who is asking -------------------------------------------- */

  const blockedSetFor = async (userId: string) => {
    const [mine, theirs] = await Promise.all([db.find<Block>("blocks", { blockerId: userId }), db.find<Block>("blocks", { blockedId: userId })])
    return new Set([...mine.map((block) => block.blockedId), ...theirs.map((block) => block.blockerId)])
  }

  const loadViewer = async (): Promise<Viewer> => {
    const id = getActorId()
    if (!id) return { id: null, user: null, role: null, blocked: new Set() }
    const [user, blocked, role] = await Promise.all([db.get<User>("users", id), blockedSetFor(id), siteRoleOf(id)])
    return { id, user, role: user ? role : null, blocked }
  }

  const requireSignedIn = async (): Promise<Participant> => {
    const viewer = await loadViewer()
    if (!viewer.id) throw new CommunityError("signed-out", "Sign in to do that.")
    if (!viewer.user) throw new CommunityError("signed-out", "This account no longer exists. Sign in again.")
    return viewer as Participant
  }

  // Signed in and not suspended: allowed to post, reply, plan sprints, and edit pages.
  const requireParticipant = async (): Promise<Participant> => {
    const viewer = await requireSignedIn()
    const suspension = activeSuspension(viewer.user)
    if (suspension) throw forbidden(suspendedMessage(suspension))
    return viewer
  }

  const requireSite = async (capability: SiteCapability, message = "Only the circle's owner and co-owners can do that."): Promise<Participant> => {
    const viewer = await requireSignedIn()
    if (!siteCan(viewer.role, capability)) throw forbidden(message)
    return viewer
  }

  // The owner or a co-owner.
  const looksAfter = (viewer: Viewer) => siteCan(viewer.role, "manage")

  // Too many of something in a short time. Counts the writer's own records, so it holds across devices.
  const assertPace = async (collection: CloudCollection, field: string, userId: string, windowMs: number, max: number, message: string) => {
    const recent = await db.count(collection, { [field]: userId, createdAt: { gte: isoIn(-windowMs) } })
    if (recent >= max) throw slowDown(message)
  }

  /* ---------- records ---------------------------------------------------- */

  // Changes a record only if nobody changed it in between, so a reply count and an edit landing at the
  // same moment can't undo each other. A count kept on the record is taken inside change, after each
  // read: a count from before someone else's reply then can't be written over theirs, because that
  // write misses its revision and counts again.
  const patch = async <T extends CloudRecord & { revision?: number }>(
    collection: CloudCollection,
    id: string,
    change: (current: T) => T | Promise<T>,
    attempts = 8,
  ): Promise<T> => {
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      const current = await db.get<T>(collection, id)
      if (!current) throw notFound()
      const next = await change(current)
      if (typeof current.revision !== "number") {
        const written = { ...next, revision: 1 }
        await db.put(collection, written)
        return written
      }
      const written = { ...next, revision: current.revision + 1 }
      if (await db.putIfRevision(collection, written, current.revision)) return written
    }
    throw slowDown("Lots of writers are doing that at once. Try again in a moment.")
  }

  const patchThread = (threadId: string, change: (thread: Thread) => Thread | Promise<Thread>) =>
    patch<Thread>("threads", threadId, (raw) => change(normalizeThread(raw))).then(normalizeThread)
  const patchComment = (commentId: string, change: (comment: ThreadComment) => ThreadComment | Promise<ThreadComment>) =>
    patch<ThreadComment>("threadComments", commentId, (raw) => change(normalizeComment(raw))).then(normalizeComment)

  const getThreadRecord = async (threadId: unknown) => {
    const thread = isString(threadId) ? await db.get<Thread>("threads", threadId) : null
    return thread ? normalizeThread(thread) : null
  }

  const requireThread = async (threadId: unknown) => {
    const thread = await getThreadRecord(threadId)
    if (!thread) throw notFound("That thread could not be found.")
    return thread
  }

  const requireComment = async (commentId: unknown) => {
    const comment = isString(commentId) ? await db.get<ThreadComment>("threadComments", commentId) : null
    if (!comment) throw notFound("That reply could not be found.")
    return normalizeComment(comment)
  }

  const inChunks = async <T>(ids: string[], load: (chunk: string[]) => Promise<T[]>): Promise<T[]> => {
    const unique = Array.from(new Set(ids.filter(Boolean)))
    const chunks: string[][] = []
    for (let start = 0; start < unique.length; start += 100) chunks.push(unique.slice(start, start + 100))
    return (await Promise.all(chunks.map(load))).flat()
  }

  const byIds = <T extends CloudRecord>(collection: CloudCollection, ids: string[]) =>
    inChunks(ids, (chunk) => db.query<T>(collection, { where: { id: { in: chunk } }, limit: chunk.length }))

  const cardsFor = async (ids: string[]): Promise<Map<string, UserCard>> => {
    const users = await byIds<User>("users", ids)
    return new Map(users.map((user) => [user.id, toUserCard(user)]))
  }

  const cardIn = (cards: Map<string, UserCard>, id: string) => cards.get(id) ?? missingUserCard(id)

  const notifyMany = async (userIds: Iterable<string>, kind: NotificationKind, actorId: string, targetId: string | null, label: string, link?: string) => {
    for (const userId of new Set(userIds)) await notify(userId, kind, actorId, targetId, label, link)
  }

  /* ---------- threads and replies as the viewer sees them --------------- */

  const concealRemoval = <T extends { reason: string }>(record: T | null, sees: boolean): T | null => (record && !sees ? { ...record, reason: "" } : record)

  // Body and excerpt left out when the thread was removed (for anyone but its writer and those who look
  // after the circle) or deleted by its writer.
  const threadView = (thread: Thread, cards: Map<string, UserCard>, viewer: Viewer, mark?: ThreadMark | null): ThreadView => {
    const mine = Boolean(viewer.id) && thread.authorId === viewer.id
    const moderator = looksAfter(viewer)
    const sees = moderator || mine
    const concealed = thread.state === "deleted" || (thread.state === "removed" && !sees)
    return {
      thread: {
        ...thread,
        body: concealed ? "" : thread.body,
        excerpt: concealed ? null : thread.excerpt,
        removal: concealRemoval(thread.removal, sees),
      },
      // No card for a writer whose account is gone, so the thread reads "[deleted]".
      author: thread.state === "deleted" ? null : (cards.get(thread.authorId) ?? null),
      canEdit: mine && thread.state === "visible",
      canDelete: mine && thread.state !== "deleted",
      canModerate: moderator,
      newReplies: mark?.lastReadAt ? Math.max(0, thread.commentCount - mark.lastReadCount) : 0,
      following: mark?.following === true,
    }
  }

  const commentView = (comment: ThreadComment, cards: Map<string, UserCard>, viewer: Viewer, lastReadAt: string | null): CommentView => {
    const mine = Boolean(viewer.id) && comment.authorId === viewer.id
    const moderator = looksAfter(viewer)
    const sees = moderator || mine
    const hidden = viewer.blocked.has(comment.authorId)
    const concealed = hidden || comment.state === "deleted" || (comment.state === "removed" && !sees)
    const gone = hidden || comment.state === "deleted" || !cards.has(comment.authorId)
    return {
      comment: {
        ...comment,
        body: concealed ? "" : comment.body,
        quote: concealed ? null : comment.quote,
        removal: concealRemoval(comment.removal, sees),
      },
      author: gone ? null : (cards.get(comment.authorId) ?? null),
      hidden,
      canEdit: mine && comment.state === "visible",
      canDelete: mine && comment.state !== "deleted",
      canModerate: moderator,
      isNew: Boolean(lastReadAt) && !mine && comment.createdAt > (lastReadAt as string),
      moreBelow: false,
    }
  }

  // Threads as the viewer sees them: none from writers blocked either way.
  const toThreadViews = async (raw: Thread[], viewer: Viewer): Promise<ThreadView[]> => {
    const threads = raw.map(normalizeThread).filter((thread) => thread.state === "deleted" || !viewer.blocked.has(thread.authorId))
    if (threads.length === 0) return []
    const [cards, marks] = await Promise.all([
      cardsFor(threads.map((thread) => thread.authorId)),
      viewer.id ? byIds<ThreadMark>("threadMarks", threads.map((thread) => markId(thread.id, viewer.id as string))) : Promise.resolve([] as ThreadMark[]),
    ])
    const markFor = new Map(marks.map((mark) => [mark.threadId, mark]))
    return threads.map((thread) => threadView(thread, cards, viewer, markFor.get(thread.id)))
  }

  return {
    db,
    isServerOwner,
    notify,
    notifyMany,
    addActivity,
    invalid,
    forbidden,
    notFound,
    slowDown,
    siteRoleOf,
    loadSettings,
    loadCircle,
    loadViewer,
    requireSignedIn,
    requireParticipant,
    requireSite,
    looksAfter,
    assertPace,
    patch,
    patchThread,
    patchComment,
    getThreadRecord,
    requireThread,
    requireComment,
    inChunks,
    byIds,
    cardsFor,
    cardIn,
    threadView,
    commentView,
    toThreadViews,
  }
}

export type ForumKernel = ReturnType<typeof createForumKernel>
