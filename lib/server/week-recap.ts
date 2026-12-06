// The Sunday recap's facts: what happened in the circle in the last seven days, and what happened for one
// writer. Counts, names and titles only, never anyone's writing. Read with a handful of dated queries, each
// capped, so a recap costs the database very little however long the circle has been going.
//
// No "server-only" here, so the tests can reach it.

import type { CloudDb } from "../cloud/local-db"
import { threadHref } from "../community/groups"
import type { GroupEvent, PublishedWork, SprintRecord, Thread, User } from "../community/types"

export const WEEK_MS = 7 * 24 * 60 * 60_000
const LIST = 5

export interface RecapLink {
  title: string
  // Who made it.
  by: string
  // A path on the circle's site.
  href: string
}

export interface Recap {
  circle: {
    // Words written in the circle's sprints (the ones planned on the board), and by how many writers.
    words: number
    writers: number
    // Sprints that were held.
    sprints: number
    books: RecapLink[]
    // How many in all, when more than are listed.
    bookCount: number
    threads: RecapLink[]
    threadCount: number
    joined: string[]
    joinedCount: number
  }
  mine: {
    // Words, sprints and minutes from every sprint they ran in the editor.
    words: number
    sprints: number
    minutes: number
    // Notifications they haven't read.
    waiting: number
  }
}

const newestFirst = <T extends { createdAt: string }>(records: T[]) => [...records].sort((left, right) => right.createdAt.localeCompare(left.createdAt))

/** The week before `now`: the circle's, and `userId`'s own. */
export async function buildRecap(db: CloudDb, userId: string, now: Date): Promise<Recap> {
  const since = new Date(now.getTime() - WEEK_MS).toISOString()
  const until = now.toISOString()
  const [sprints, events, works, threads, joined, waiting] = await Promise.all([
    db.query<SprintRecord>("sprints", { where: { endedAt: { gte: since, lte: until } }, limit: 1000 }),
    db.query<GroupEvent>("groupEvents", { where: { startsAt: { gte: since, lte: until } }, limit: 200 }),
    db.query<PublishedWork>("published", { where: { publishedAt: { gte: since, lte: until } }, orderBy: { field: "publishedAt", direction: "desc" }, limit: 100, listing: true }),
    db.query<Thread>("threads", { where: { createdAt: { gte: since, lte: until } }, orderBy: { field: "createdAt", direction: "desc" }, limit: 100 }),
    db.query<User>("users", { where: { createdAt: { gte: since, lte: until } }, limit: 100 }),
    db.count("notifications", { userId, read: false }),
  ])
  const together = sprints.filter((sprint) => Boolean(sprint.eventId))
  const mine = sprints.filter((sprint) => sprint.userId === userId)
  const shelf = works.filter((work) => work.mode !== "unlisted")
  const board = threads.filter((thread) => thread.state === "visible")
  const members = newestFirst(joined.filter((user) => !user.house && !user.deletionScheduledFor))

  // The names that go with a title.
  const nameIds = new Set<string>([...shelf.slice(0, LIST).map((work) => work.ownerId), ...board.slice(0, LIST).map((thread) => thread.authorId)])
  const names = new Map<string, string>()
  for (const id of nameIds) names.set(id, (await db.get<User>("users", id))?.displayName ?? "Someone")
  const nameOf = (id: string) => names.get(id) ?? "Someone"

  return {
    circle: {
      words: together.reduce((sum, sprint) => sum + Math.max(0, sprint.words), 0),
      writers: new Set(together.map((sprint) => sprint.userId)).size,
      sprints: events.filter((event) => !event.cancelledAt).length,
      books: shelf.slice(0, LIST).map((work) => ({ title: work.title, by: nameOf(work.ownerId), href: `/books/${work.id}` })),
      bookCount: shelf.length,
      threads: board.slice(0, LIST).map((thread) => ({ title: thread.title, by: nameOf(thread.authorId), href: threadHref(thread.id) })),
      threadCount: board.length,
      joined: members.slice(0, LIST).map((user) => user.displayName),
      joinedCount: members.length,
    },
    mine: {
      words: mine.reduce((sum, sprint) => sum + Math.max(0, sprint.words), 0),
      sprints: mine.length,
      minutes: mine.reduce((sum, sprint) => sum + Math.max(0, sprint.minutes), 0),
      waiting,
    },
  }
}

const plural = (count: number, one: string, many: string) => `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`

/** A list of names as words: "Ben", "Ben and Ines", "Ben, Ines and Cass". */
export const listOf = (names: string[]): string => (names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`)

/** What a recap says, as lines for the email: the circle's week, then the writer's own. */
export function recapLines(recap: Recap): { circle: { text: string; href?: string }[]; mine: { text: string; href?: string }[]; quiet: boolean } {
  const { circle, mine } = recap
  const lines: { text: string; href?: string }[] = []
  if (circle.words > 0) lines.push({ text: `${plural(circle.words, "word", "words")} written together in sprints, by ${plural(circle.writers, "writer", "writers")}.` })
  if (circle.sprints > 0) lines.push({ text: `${plural(circle.sprints, "sprint", "sprints")} held.` })
  for (const book of circle.books) lines.push({ text: `New on the shelf: “${book.title}” by ${book.by}.`, href: book.href })
  if (circle.bookCount > circle.books.length) lines.push({ text: `…and ${circle.bookCount - circle.books.length} more new ${circle.bookCount - circle.books.length === 1 ? "book" : "books"} on the shelf.` })
  for (const thread of circle.threads) lines.push({ text: `New on the board: “${thread.title}”, started by ${thread.by}.`, href: thread.href })
  if (circle.threadCount > circle.threads.length) lines.push({ text: `…and ${circle.threadCount - circle.threads.length} more new ${circle.threadCount - circle.threads.length === 1 ? "thread" : "threads"} on the board.` })
  if (circle.joinedCount > 0) {
    const more = circle.joinedCount - circle.joined.length
    lines.push({ text: `${circle.joinedCount === 1 ? "Joined" : "New writers"} this week: ${listOf(circle.joined)}${more > 0 ? ` and ${more} more` : ""}.` })
  }
  const own: { text: string; href?: string }[] = []
  if (mine.sprints > 0) own.push({ text: `You wrote ${plural(mine.words, "word", "words")} in ${plural(mine.sprints, "sprint", "sprints")} (${plural(mine.minutes, "minute", "minutes")}).`, href: "/home" })
  else own.push({ text: "You didn’t run a sprint this week. A short one is a good way back in." , href: "/home" })
  if (mine.waiting > 0) own.push({ text: `${plural(mine.waiting, "note is", "notes are")} waiting for you in the bell.`, href: "/home" })
  return { circle: lines, mine: own, quiet: lines.length === 0 }
}
