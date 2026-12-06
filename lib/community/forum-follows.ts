// Following and how books are read. Readers follow books and the writers behind them; new chapters of
// what they follow show on their Following shelf, and Lucy brings them the news when a writer publishes
// a new book or an update (announce). Writers can see how many follow a book and how far its readers
// get, never who.

import { QUERY_LIMIT, type CloudDb, type CloudWhere } from "../cloud/local-db"
import type { ReaderChapter } from "../reader-book"
import type { BookReport, CommunityApi, FollowedWork, FollowingView, FollowState, WorkSummary } from "./api"
import { DAY, HOUR, isString, now, quoted, type ForumKernel } from "./forum-kernel"
import type { Block, BookRead, Follow, FollowKind, Notification, PublishedWork, User } from "./types"
import { toUserCard } from "./user-card"

export type FollowsApi = Pick<CommunityApi, "setFollow" | "listFollowedBooks" | "getBookReport" | "recordBookReading">

// What the community service already knows how to do, lent to this one.
export interface FollowHelpers {
  loadUsers(ids: Iterable<string>): Promise<Map<string, User>>
  summarizeWork(work: PublishedWork, users: Map<string, User>, viewerId: string | null): WorkSummary
}

// Chapters out this recently count as new on the Following shelf.
export const NEW_CHAPTER_DAYS = 14
// Generous for a reader, small for a script.
const FOLLOWS_PER_HOUR = 120
const MAX_FOLLOWS = 2000
// Notifications are written this many at a time.
const NOTIFY_CHUNK = 200
// Readers' places in a book are kept to the chapter, so a reader paging through doesn't write each page.
const OPENED = 0.5
const FINISHED = 1
const FINISHED_FROM = 0.9

export const followId = (userId: string, kind: FollowKind, targetId: string) => `${userId}~${kind}~${targetId}`
const bookReadId = (workId: string, userId: string) => `${workId}~${userId}`

// Every record matching, a page at a time, in id order.
const queryEvery = async <T extends { id: string }>(db: CloudDb, collection: "follows" | "bookReads", where: CloudWhere): Promise<T[]> => {
  const all: T[] = []
  let after = ""
  for (;;) {
    const page = await db.query<T>(collection, { where: { ...where, ...(after ? { id: { gt: after } } : {}) }, orderBy: { field: "id" }, limit: QUERY_LIMIT })
    all.push(...page)
    if (page.length < QUERY_LIMIT) return all
    after = page[page.length - 1].id
  }
}

// Everyone following a book, through the book itself or its writer. An unlisted book's news reaches only
// those who follow the book (they have its link), never everyone following its writer. Readers blocked
// by or blocking the writer are left out, and so is the writer.
export async function followersOf(db: CloudDb, work: PublishedWork, options: { name?: boolean } = {}): Promise<string[]> {
  const withName = options.name ?? work.mode !== "unlisted"
  const [ofWork, ofName, blockedBy, blocking] = await Promise.all([
    queryEvery<Follow>(db, "follows", { kind: "work", targetId: work.id }),
    withName ? queryEvery<Follow>(db, "follows", { kind: "writer", targetId: work.ownerId }) : Promise.resolve([] as Follow[]),
    db.find<Block>("blocks", { blockerId: work.ownerId }),
    db.find<Block>("blocks", { blockedId: work.ownerId }),
  ])
  const blocked = new Set([...blockedBy.map((block) => block.blockedId), ...blocking.map((block) => block.blockerId), work.ownerId])
  const readers = new Set<string>()
  for (const follow of [...ofWork, ...ofName]) if (!blocked.has(follow.userId)) readers.add(follow.userId)
  return Array.from(readers).sort()
}

// Tells a book's followers about new chapters, or a writer's followers about a new book: Lucy brings it.
// Ids are fixed, so telling twice tells once.
export async function announce(db: CloudDb, work: PublishedWork, news: { kind: "new-chapter"; chapterIds: string[] } | { kind: "new-book" }) {
  if (news.kind === "new-book" && work.mode === "unlisted") return
  const followers = await followersOf(db, work, news.kind === "new-book" ? { name: true } : {})
  if (followers.length === 0) return
  const stamp = now()
  // Labels follow the writer's name in the bell: "Jane published a new chapter of …".
  let key = "book"
  let label = `published a new book, ${quoted(work.title)}.`
  if (news.kind === "new-chapter") {
    const chapters = news.chapterIds.map((id) => work.chapters.find((chapter) => chapter.id === id)).filter((chapter): chapter is ReaderChapter => Boolean(chapter))
    if (chapters.length === 0) return
    key = chapters[0].id
    label =
      chapters.length === 1
        ? `published a new chapter of ${quoted(work.title)}: ${chapters[0].title}`
        : `published ${chapters.length} new chapters of ${quoted(work.title)}.`
  }
  const notifications: Notification[] = followers.map((userId) => ({
    id: `ntf_${news.kind}_${work.id}_${key}_${userId}`,
    userId,
    kind: news.kind,
    actorId: work.ownerId,
    targetId: work.id,
    label,
    link: `/books/${work.id}`,
    read: false,
    createdAt: stamp,
  }))
  for (let start = 0; start < notifications.length; start += NOTIFY_CHUNK) await db.putMany("notifications", notifications.slice(start, start + NOTIFY_CHUNK))
}

export function createFollowService(kernel: ForumKernel, helpers: FollowHelpers): { api: FollowsApi } {
  const { db, invalid, notFound, forbidden, requireSignedIn, assertPace } = kernel

  // The writer's book, in the Library.
  const ownWork = async (userId: string, workId: unknown): Promise<PublishedWork> => {
    const work = isString(workId) ? (await db.query<PublishedWork>("published", { where: { id: workId }, limit: 1, listing: true }))[0] : null
    if (!work) throw notFound("That book could not be found.")
    if (work.ownerId !== userId) throw forbidden("Only the book's writer can do that.")
    return work
  }

  const targetExists = async (kind: FollowKind, targetId: string): Promise<{ ownerId: string } | null> => {
    if (kind === "work") {
      const work = (await db.query<PublishedWork>("published", { where: { id: targetId }, limit: 1, listing: true }))[0]
      return work ? { ownerId: work.ownerId } : null
    }
    const user = await db.get<User>("users", targetId)
    return user && !user.house ? { ownerId: user.id } : null
  }

  const api: FollowsApi = {
    async setFollow(input) {
      const viewer = await requireSignedIn()
      const kind = input?.kind
      if (kind !== "work" && kind !== "writer") throw invalid("Follow a book or a writer.")
      if (!isString(input.targetId)) throw invalid("Follow a book or a writer.")
      const target = await targetExists(kind, input.targetId)
      if (!target || viewer.blocked.has(target.ownerId)) throw notFound(kind === "work" ? "That book could not be found." : "That writer could not be found.")
      if (target.ownerId === viewer.id) throw invalid(kind === "work" ? "That's your own book." : "That's you.")
      const id = followId(viewer.id, kind, input.targetId)
      const existing = await db.get<Follow>("follows", id)
      let following = Boolean(existing)
      if (input.following === false) {
        if (existing) await db.delete("follows", id)
        following = false
      } else if (!existing) {
        await assertPace("follows", "userId", viewer.id, HOUR, FOLLOWS_PER_HOUR, "That's a lot of following in an hour. Try again in a little while.")
        if ((await db.count("follows", { userId: viewer.id })) >= MAX_FOLLOWS) throw invalid(`You can follow up to ${MAX_FOLLOWS} books and writers. Unfollow some first.`)
        await db.put("follows", { id, userId: viewer.id, kind, targetId: input.targetId, createdAt: now() } satisfies Follow)
        following = true
      }
      return { following, followerCount: await db.count("follows", { kind, targetId: input.targetId }) } satisfies FollowState
    },

    async listFollowedBooks() {
      const viewer = await requireSignedIn()
      const follows = await queryEvery<Follow>(db, "follows", { userId: viewer.id })
      const workIds = follows.filter((follow) => follow.kind === "work").map((follow) => follow.targetId)
      const writerIds = follows.filter((follow) => follow.kind === "writer").map((follow) => follow.targetId)
      const listing = (where: CloudWhere) => db.query<PublishedWork>("published", { where, limit: QUERY_LIMIT, listing: true })
      const [direct, byWriters] = await Promise.all([
        kernel.inChunks(workIds, (chunk) => listing({ id: { in: chunk } })),
        kernel.inChunks(writerIds, (chunk) => listing({ ownerId: { in: chunk } })),
      ])
      const followedWorks = new Set(workIds)
      const byId = new Map<string, PublishedWork>()
      for (const work of [...direct, ...byWriters]) {
        if (viewer.blocked.has(work.ownerId) || work.ownerId === viewer.id) continue
        // A writer's unlisted books stay with those who have the link.
        if (!followedWorks.has(work.id) && work.mode === "unlisted") continue
        byId.set(work.id, work)
      }
      const works = Array.from(byId.values())
      const users = await helpers.loadUsers([...works.map((work) => work.ownerId), ...writerIds])
      const recent = Date.now() - NEW_CHAPTER_DAYS * DAY
      const shelf: FollowedWork[] = works.map((work) => {
        const dates = work.chapterDates ?? {}
        const newChapters = work.chapters
          // Chapters that came out with the book aren't news on their own.
          .filter((chapter) => chapter.kind === "chapter" && dates[chapter.id] && dates[chapter.id] !== work.publishedAt && Date.parse(dates[chapter.id]) >= recent)
          .map((chapter) => ({ id: chapter.id, title: chapter.title, at: dates[chapter.id] }))
          .sort((left, right) => right.at.localeCompare(left.at))
          .slice(0, 3)
        return {
          ...helpers.summarizeWork(work, users, viewer.id),
          lastChapterAt: work.lastChapterAt ?? work.publishedAt,
          newChapters,
          followed: followedWorks.has(work.id),
        }
      })
      shelf.sort((left, right) => (right.lastChapterAt ?? "").localeCompare(left.lastChapterAt ?? ""))
      const writers = writerIds
        .map((id) => users.get(id))
        .filter((user): user is User => Boolean(user) && !viewer.blocked.has((user as User).id))
        .sort((left, right) => left.displayName.localeCompare(right.displayName))
        .map(toUserCard)
      return { works: shelf, writers } satisfies FollowingView
    },

    async getBookReport(workId) {
      const viewer = await requireSignedIn()
      const work = await ownWork(viewer.id, workId)
      const [ofWork, ofName, reads] = await Promise.all([
        queryEvery<Follow>(db, "follows", { kind: "work", targetId: work.id }),
        work.mode === "unlisted" ? Promise.resolve([] as Follow[]) : queryEvery<Follow>(db, "follows", { kind: "writer", targetId: work.ownerId }),
        queryEvery<BookRead>(db, "bookReads", { workId: work.id }),
      ])
      // Followers by the week they started, as a running total over the last twelve weeks.
      const week = (iso: string) => {
        const date = new Date(iso)
        date.setUTCHours(0, 0, 0, 0)
        date.setUTCDate(date.getUTCDate() - date.getUTCDay())
        return date.toISOString().slice(0, 10)
      }
      const weeks: string[] = []
      for (let ago = 11; ago >= 0; ago -= 1) weeks.push(week(new Date(Date.now() - ago * 7 * DAY).toISOString()))
      const starts = ofWork.map((follow) => week(follow.createdAt))
      const weekly = weeks.map((entry) => ({ week: entry, total: starts.filter((start) => start <= entry).length }))
      const dates = work.chapterDates ?? {}
      const chapters = work.chapters
        .filter((chapter) => chapter.kind === "chapter")
        .map((chapter) => ({
          id: chapter.id,
          title: chapter.title,
          releasedAt: dates[chapter.id] ?? null,
          reached: reads.filter((read) => (read.chapters[chapter.id] ?? 0) > 0).length,
          finished: reads.filter((read) => (read.chapters[chapter.id] ?? 0) >= FINISHED).length,
        }))
      return {
        followers: { total: ofWork.length, byName: ofName.length, weekly },
        readers: reads.length,
        chapters,
      } satisfies BookReport
    },

    async recordBookReading(workId, input) {
      const viewer = await requireSignedIn()
      if (!isString(workId) || !isString(input?.chapterId)) return
      const work = (await db.query<PublishedWork>("published", { where: { id: workId }, limit: 1, listing: true }))[0]
      if (!work || work.ownerId === viewer.id || viewer.blocked.has(work.ownerId)) return
      if (!work.chapters.some((chapter) => chapter.id === input.chapterId && chapter.kind === "chapter")) return
      const reached = Number(input.fraction) >= FINISHED_FROM ? FINISHED : OPENED
      const id = bookReadId(work.id, viewer.id)
      const existing = await db.get<BookRead>("bookReads", id)
      if ((existing?.chapters[input.chapterId] ?? 0) >= reached) return
      await db.put("bookReads", {
        id,
        workId: work.id,
        userId: viewer.id,
        chapters: { ...(existing?.chapters ?? {}), [input.chapterId]: reached },
        updatedAt: now(),
      } satisfies BookRead)
    },
  }

  return { api }
}
