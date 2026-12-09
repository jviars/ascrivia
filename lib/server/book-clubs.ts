// The circle's book clubs (lib/book-clubs.ts is the browser's side). Any member can start one for a book
// on the circle's shelf, join or leave one, and talk in its chapters' threads. A chapter's thread is
// sent only to members who've read that far: the furthest chapter they finished in the reader (bookReads)
// or said they'd read, whichever is further. The one who started a club can take posts down and end it.
//
// No "server-only" here, so the tests can reach it.

import type { CloudDb, CloudRecord } from "../cloud/local-db"
import { createId, QUERY_LIMIT } from "../cloud/local-db"
import { CommunityError } from "../community/api"
import type { Block, BookRead, PublishedWork, User } from "../community/types"
import { missingUserCard, toUserCard } from "../community/user-card"
import { CLUB_PACES, CLUB_POST_MAX, chapterDue, type BookClubSummary, type BookClubView, type ClubChapter, type ClubPost } from "../book-clubs"

export interface BookClubRecord extends CloudRecord {
  workId: string
  // The book's title when the club started, for when it's off the shelf.
  title: string
  startedBy: string
  startsOn: string
  chaptersPerWeek: number
  createdAt: string
}

// The id is `${clubId}:${userId}`.
export interface BookClubMemberRecord extends CloudRecord {
  clubId: string
  userId: string
  // The last chapter they said they'd read, from 0, or -1.
  readThrough: number
  joinedAt: string
}

export interface BookClubPostRecord extends CloudRecord {
  clubId: string
  chapter: number
  authorId: string
  body: string
  createdAt: string
}

export interface BookClubDeps {
  db: CloudDb
  userId: string
  now?: () => Date
}

export const MAX_CLUBS_STARTED = 20
export const MAX_POSTS_PER_CHAPTER = 1000

const invalid = (message: string) => new CommunityError("invalid", message)
const notFound = () => new CommunityError("not-found", "That book club has ended, or never was.")
const stamp = (deps: BookClubDeps) => (deps.now ?? (() => new Date()))().toISOString()
const memberId = (clubId: string, userId: string) => `${clubId}:${userId}`
const DATE = /^\d{4}-\d{2}-\d{2}$/

/** The chapters a club reads: the book's, past its cover, as far as an excerpt shows. */
const clubChapters = (work: PublishedWork | null) => {
  if (!work) return []
  const shown = work.mode === "excerpt" ? work.chapters.slice(0, Math.max(0, work.excerptChapters)) : work.chapters
  return shown.filter((chapter) => chapter.kind !== "cover")
}

async function cards(db: CloudDb, ids: string[]) {
  const unique = [...new Set(ids)]
  const users = await Promise.all(unique.map((id) => db.get<User>("users", id)))
  return new Map(unique.map((id, index) => [id, users[index] ? toUserCard(users[index] as User) : missingUserCard(id)]))
}

async function requireClub(deps: BookClubDeps, id: unknown) {
  if (typeof id !== "string" || !id) throw notFound()
  const club = await deps.db.get<BookClubRecord>("bookClubs", id)
  if (!club) throw notFound()
  return club
}

async function requireMembership(deps: BookClubDeps, club: BookClubRecord) {
  const member = await deps.db.get<BookClubMemberRecord>("bookClubMembers", memberId(club.id, deps.userId))
  if (!member) throw invalid("Join the club to talk in it.")
  return member
}

/** How far a member has read: what they said, or the furthest chapter they finished in the reader. */
async function readThrough(deps: BookClubDeps, club: BookClubRecord, chapters: { id: string }[], member: BookClubMemberRecord | null) {
  if (!member) return -1
  const reads = await deps.db.find<BookRead>("bookReads", { workId: club.workId, userId: deps.userId })
  let furthest = member.readThrough
  for (const read of reads) {
    chapters.forEach((chapter, index) => {
      if ((read.chapters[chapter.id] ?? 0) >= 1 && index > furthest) furthest = index
    })
  }
  return Math.min(furthest, chapters.length - 1)
}

async function summaries(deps: BookClubDeps, clubs: BookClubRecord[]): Promise<BookClubSummary[]> {
  const people = await cards(deps.db, clubs.map((club) => club.startedBy))
  return Promise.all(
    clubs.map(async (club) => {
      const [work, memberCount, joined] = await Promise.all([
        deps.db.get<PublishedWork>("published", club.workId),
        deps.db.count("bookClubMembers", { clubId: club.id }),
        deps.db.get<BookClubMemberRecord>("bookClubMembers", memberId(club.id, deps.userId)),
      ])
      return {
        id: club.id,
        workId: club.workId,
        title: work?.title ?? club.title,
        startedBy: people.get(club.startedBy) ?? missingUserCard(club.startedBy),
        startsOn: club.startsOn,
        chaptersPerWeek: club.chaptersPerWeek,
        chapterCount: clubChapters(work).length,
        memberCount,
        joined: Boolean(joined),
        bookHere: Boolean(work),
        createdAt: club.createdAt,
      }
    }),
  )
}

/** The circle's clubs, the ones they're in first, then newest; with a work, only that book's. */
export async function listBookClubs(deps: BookClubDeps, workId?: string | null): Promise<BookClubSummary[]> {
  const clubs = await deps.db.query<BookClubRecord>("bookClubs", { where: workId ? { workId } : {}, orderBy: { field: "createdAt", direction: "desc" }, limit: QUERY_LIMIT })
  const list = await summaries(deps, clubs)
  return list.sort((a, b) => Number(b.joined) - Number(a.joined))
}

export async function bookClub(deps: BookClubDeps, id: unknown): Promise<BookClubView> {
  const club = await requireClub(deps, id)
  const [work, member, memberRecords] = await Promise.all([
    deps.db.get<PublishedWork>("published", club.workId),
    deps.db.get<BookClubMemberRecord>("bookClubMembers", memberId(club.id, deps.userId)),
    deps.db.query<BookClubMemberRecord>("bookClubMembers", { where: { clubId: club.id }, orderBy: { field: "joinedAt" }, limit: QUERY_LIMIT }),
  ])
  const chapters = clubChapters(work)
  const through = await readThrough(deps, club, chapters, member)
  const counts = await Promise.all(chapters.map((_, index) => deps.db.count("bookClubPosts", { clubId: club.id, chapter: index })))
  const people = await cards(deps.db, memberRecords.map((record) => record.userId))
  const [summary] = await summaries(deps, [club])
  return {
    ...summary,
    members: memberRecords.map((record) => people.get(record.userId) ?? missingUserCard(record.userId)),
    chapters: chapters.map(
      (chapter, index): ClubChapter => ({
        index,
        id: chapter.id,
        title: chapter.title,
        due: chapterDue(club.startsOn, club.chaptersPerWeek, index),
        open: index <= through,
        postCount: counts[index],
      }),
    ),
    readThrough: through,
    mine: club.startedBy === deps.userId,
  }
}

/** A chapter's thread, oldest first, for a member who's read that far. */
export async function clubThread(deps: BookClubDeps, id: unknown, chapter: unknown): Promise<ClubPost[]> {
  const club = await requireClub(deps, id)
  const member = await requireMembership(deps, club)
  const chapters = clubChapters(await deps.db.get<PublishedWork>("published", club.workId))
  if (typeof chapter !== "number" || !Number.isInteger(chapter) || chapter < 0 || chapter >= chapters.length) throw invalid("That chapter isn't in the book.")
  if (chapter > (await readThrough(deps, club, chapters, member))) throw invalid("This chapter's thread opens once you've read it.")
  const [posts, mine, theirs] = await Promise.all([
    deps.db.query<BookClubPostRecord>("bookClubPosts", { where: { clubId: club.id, chapter }, orderBy: { field: "createdAt" }, limit: MAX_POSTS_PER_CHAPTER }),
    deps.db.find<Block>("blocks", { blockerId: deps.userId }),
    deps.db.find<Block>("blocks", { blockedId: deps.userId }),
  ])
  const hidden = new Set([...mine.map((block) => block.blockedId), ...theirs.map((block) => block.blockerId)])
  const shown = posts.filter((post) => !hidden.has(post.authorId))
  const people = await cards(deps.db, shown.map((post) => post.authorId))
  return shown.map((post) => ({
    id: post.id,
    chapter: post.chapter,
    author: people.get(post.authorId) ?? missingUserCard(post.authorId),
    body: post.body,
    createdAt: post.createdAt,
    removable: post.authorId === deps.userId || club.startedBy === deps.userId,
  }))
}

export async function startBookClub(deps: BookClubDeps, input: Record<string, unknown>): Promise<BookClubView> {
  const { workId, startsOn, chaptersPerWeek } = input
  if (typeof workId !== "string" || !workId) throw invalid("Pick a book for the club.")
  const work = await deps.db.get<PublishedWork>("published", workId)
  if (!work || work.mode === "unlisted") throw invalid("A book club reads a book on the circle's shelf.")
  if (clubChapters(work).length === 0) throw invalid("That book has no chapters to read yet.")
  if (typeof startsOn !== "string" || !DATE.test(startsOn) || Number.isNaN(Date.parse(`${startsOn}T00:00:00.000Z`))) throw invalid("Pick the day the first chapter is read by.")
  if (typeof chaptersPerWeek !== "number" || !(CLUB_PACES as readonly number[]).includes(chaptersPerWeek)) throw invalid("Pick how many chapters a week.")
  if ((await deps.db.count("bookClubs", { startedBy: deps.userId })) >= MAX_CLUBS_STARTED)
    throw new CommunityError("slow-down", `You can run up to ${MAX_CLUBS_STARTED} book clubs at once. End one to start another.`)
  const at = stamp(deps)
  const club: BookClubRecord = { id: createId("clb"), workId, title: work.title, startedBy: deps.userId, startsOn, chaptersPerWeek, createdAt: at }
  await deps.db.put("bookClubs", club)
  await deps.db.put("bookClubMembers", { id: memberId(club.id, deps.userId), clubId: club.id, userId: deps.userId, readThrough: -1, joinedAt: at } satisfies BookClubMemberRecord)
  return bookClub(deps, club.id)
}

export async function joinBookClub(deps: BookClubDeps, id: unknown): Promise<BookClubView> {
  const club = await requireClub(deps, id)
  const existing = await deps.db.get<BookClubMemberRecord>("bookClubMembers", memberId(club.id, deps.userId))
  if (!existing) await deps.db.put("bookClubMembers", { id: memberId(club.id, deps.userId), clubId: club.id, userId: deps.userId, readThrough: -1, joinedAt: stamp(deps) } satisfies BookClubMemberRecord)
  return bookClub(deps, club.id)
}

/** Leaves a club. Their posts stay in its threads; the one who started it ends it instead. */
export async function leaveBookClub(deps: BookClubDeps, id: unknown): Promise<void> {
  const club = await requireClub(deps, id)
  if (club.startedBy === deps.userId) throw invalid("You started this club. End it instead, or stay on.")
  await deps.db.delete("bookClubMembers", memberId(club.id, deps.userId))
}

export async function setClubReadThrough(deps: BookClubDeps, input: Record<string, unknown>): Promise<BookClubView> {
  const club = await requireClub(deps, input.id)
  const member = await requireMembership(deps, club)
  const chapters = clubChapters(await deps.db.get<PublishedWork>("published", club.workId))
  const { chapter } = input
  if (typeof chapter !== "number" || !Number.isInteger(chapter) || chapter < -1 || chapter >= chapters.length) throw invalid("That chapter isn't in the book.")
  await deps.db.put("bookClubMembers", { ...member, readThrough: chapter } satisfies BookClubMemberRecord)
  return bookClub(deps, club.id)
}

export async function addClubPost(deps: BookClubDeps, input: Record<string, unknown>): Promise<ClubPost> {
  const club = await requireClub(deps, input.id)
  const member = await requireMembership(deps, club)
  const chapters = clubChapters(await deps.db.get<PublishedWork>("published", club.workId))
  const { chapter } = input
  if (typeof chapter !== "number" || !Number.isInteger(chapter) || chapter < 0 || chapter >= chapters.length) throw invalid("That chapter isn't in the book.")
  if (chapter > (await readThrough(deps, club, chapters, member))) throw invalid("This chapter's thread opens once you've read it.")
  const body = typeof input.body === "string" ? input.body.trim() : ""
  if (!body) throw invalid("Write something first.")
  if (body.length > CLUB_POST_MAX) throw invalid(`Keep it to ${CLUB_POST_MAX.toLocaleString()} characters.`)
  if ((await deps.db.count("bookClubPosts", { clubId: club.id, chapter })) >= MAX_POSTS_PER_CHAPTER) throw new CommunityError("slow-down", "This chapter's thread is full.")
  const post: BookClubPostRecord = { id: createId("cpo"), clubId: club.id, chapter, authorId: deps.userId, body, createdAt: stamp(deps) }
  await deps.db.put("bookClubPosts", post)
  const people = await cards(deps.db, [deps.userId])
  return { id: post.id, chapter, author: people.get(deps.userId) ?? missingUserCard(deps.userId), body, createdAt: post.createdAt, removable: true }
}

export async function removeClubPost(deps: BookClubDeps, input: Record<string, unknown>): Promise<void> {
  const club = await requireClub(deps, input.id)
  const post = typeof input.postId === "string" ? await deps.db.get<BookClubPostRecord>("bookClubPosts", input.postId) : null
  if (!post || post.clubId !== club.id) throw new CommunityError("not-found", "That post is already gone.")
  if (post.authorId !== deps.userId && club.startedBy !== deps.userId) throw invalid("Only the one who wrote it, or started the club, can take it down.")
  await deps.db.delete("bookClubPosts", post.id)
}

/** Ends a club: its threads and who was in it go with it. Only the one who started it. */
export async function endBookClub(deps: BookClubDeps, id: unknown): Promise<void> {
  const club = await requireClub(deps, id)
  if (club.startedBy !== deps.userId) throw invalid("Only the one who started the club can end it.")
  await forgetBookClub(deps.db, club.id)
}

/** A club and everything in it, gone. */
export async function forgetBookClub(db: CloudDb, clubId: string): Promise<void> {
  for (const [collection, where] of [
    ["bookClubPosts", { clubId }],
    ["bookClubMembers", { clubId }],
  ] as const) {
    for (;;) {
      const page = await db.query<CloudRecord>(collection, { where, limit: 500 })
      for (const record of page) await db.delete(collection, record.id)
      if (page.length < 500) break
    }
  }
  await db.delete("bookClubs", clubId)
}
