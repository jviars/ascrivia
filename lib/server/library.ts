// What each reader keeps about the Library's books (lib/library.ts is the browser's side): a record per
// book they've marked, shelved or opened, with its status (want to read, reading, finished), the shelves
// it's on, how far they got and where, and the shelves themselves. Only ever theirs: nobody else, the
// circle's owner included, lists them.
//
// A book is "work:<id>" (published in the circle) or "own:<id>" (an uploaded EPUB or PDF, the reader's
// own or one shared with the circle). Each is checked when it's first marked, so a reader's records only
// name books they can open. Records of the classics ("classic:<id>"), taken out in 0.1.5, aren't listed.
//
// No "server-only" here, so the tests can reach it.

import type { CloudDb, CloudRecord, CloudWhere } from "../cloud/local-db"
import { createId } from "../cloud/local-db"
import { CommunityError } from "../community/api"
import type { PublishedWork } from "../community/types"
import {
  MARK_KINDS,
  MARK_NOTE_MAX,
  MARK_QUOTE_MAX,
  READING_STATUSES,
  SHELF_NAME_MAX,
  type LibraryEntryView,
  type MarkKind,
  type ReaderMark,
  type ReadingStatus,
  type ShelfView,
} from "../library"
import { readableOwnBook } from "./own-books"

export interface LibraryEntryRecord extends CloudRecord {
  userId: string
  book: string
  status: ReadingStatus | null
  shelfIds: string[]
  fraction: number
  place: string | null
  readAt: string | null
  // Missing on entries kept before there were marks.
  marks?: ReaderMark[]
  updatedAt: string
}

export interface ShelfRecord extends CloudRecord {
  ownerId: string
  name: string
  createdAt: string
}

export interface LibraryDeps {
  db: CloudDb
  userId: string
  now?: () => Date
}

export const MAX_SHELVES = 50
export const MAX_ENTRIES = 5_000
export const MAX_MARKS = 1_000
const MAX_PLACE = 500
// Past this, a book counts as read to the end.
export const FINISHED_AT = 0.99

const invalid = (message: string) => new CommunityError("invalid", message)
const stamp = (deps: LibraryDeps) => (deps.now ?? (() => new Date()))().toISOString()
const entryId = (userId: string, book: string) => `${userId}:${book}`
const BOOK = /^(work|own):([A-Za-z0-9_-]{1,100})$/

const entryView = (record: LibraryEntryRecord): LibraryEntryView => ({
  book: record.book,
  status: record.status,
  shelfIds: record.shelfIds,
  fraction: record.fraction,
  place: record.place,
  readAt: record.readAt,
  marks: record.marks ?? [],
})

const shelfView = (record: ShelfRecord): ShelfView => ({ id: record.id, name: record.name, createdAt: record.createdAt })

/** Each record matching `where`, a page at a time, for changes that take it out of the match. */
async function drain<T extends CloudRecord>(db: CloudDb, where: CloudWhere, change: (record: T) => Promise<void>): Promise<void> {
  for (;;) {
    const page = await db.query<T>("libraryEntries", { where, limit: 500 })
    for (const record of page) await change(record)
    if (page.length < 500) return
  }
}

async function blockedBetween(db: CloudDb, one: string, other: string): Promise<boolean> {
  const [first, second] = await Promise.all([db.get("blocks", `${one}:${other}`), db.get("blocks", `${other}:${one}`)])
  return Boolean(first || second)
}

/** Whether the reader can open this book: it's there, and nobody's blocked anybody. */
async function canOpen(deps: LibraryDeps, book: string): Promise<boolean> {
  const match = BOOK.exec(book)
  if (!match) return false
  const [, kind, id] = match
  if (kind === "own") return Boolean(await readableOwnBook(deps.db, deps.userId, id))
  const work = (await deps.db.query<PublishedWork>("published", { where: { id }, limit: 1, listing: true }))[0]
  return Boolean(work) && (work.ownerId === deps.userId || !(await blockedBetween(deps.db, deps.userId, work.ownerId)))
}

async function entryFor(deps: LibraryDeps, book: unknown): Promise<{ book: string; record: LibraryEntryRecord }> {
  if (typeof book !== "string" || !BOOK.test(book)) throw invalid("That isn’t a book in the Library.")
  const record = await deps.db.get<LibraryEntryRecord>("libraryEntries", entryId(deps.userId, book))
  if (record) return { book, record }
  if (!(await canOpen(deps, book))) throw new CommunityError("not-found", "That book isn’t in the Library any more.")
  if ((await deps.db.count("libraryEntries", { userId: deps.userId })) >= MAX_ENTRIES) throw new CommunityError("slow-down", "Your Library holds as many books as it can keep track of.")
  return {
    book,
    record: { id: entryId(deps.userId, book), userId: deps.userId, book, status: null, shelfIds: [], fraction: 0, place: null, readAt: null, updatedAt: stamp(deps) },
  }
}

/** Their books and shelves. */
export async function listLibrary(deps: LibraryDeps): Promise<{ entries: LibraryEntryView[]; shelves: ShelfView[] }> {
  const [entries, shelves] = await Promise.all([
    deps.db.find<LibraryEntryRecord>("libraryEntries", { userId: deps.userId }),
    deps.db.find<ShelfRecord>("shelves", { ownerId: deps.userId }),
  ])
  return { entries: entries.filter((entry) => BOOK.test(entry.book)).map(entryView), shelves: shelves.sort((left, right) => left.name.localeCompare(right.name)).map(shelfView) }
}

/** What they keep about one book, or null. */
export async function libraryEntry(deps: LibraryDeps, book: unknown): Promise<LibraryEntryView | null> {
  if (typeof book !== "string" || !BOOK.test(book)) return null
  const record = await deps.db.get<LibraryEntryRecord>("libraryEntries", entryId(deps.userId, book))
  return record ? entryView(record) : null
}

/** Sets a book's status, its shelves, or both. Only their own shelves count. */
export async function setLibraryEntry(deps: LibraryDeps, input: { book?: unknown; status?: unknown; shelfIds?: unknown }): Promise<LibraryEntryView> {
  const { record } = await entryFor(deps, input.book)
  const next = { ...record, updatedAt: stamp(deps) }
  if (input.status !== undefined) {
    if (input.status !== null && !READING_STATUSES.includes(input.status as ReadingStatus)) throw invalid("Choose want to read, reading or finished.")
    next.status = input.status as ReadingStatus | null
    // Marking it unread again starts it over.
    if (next.status === null || next.status === "want") Object.assign(next, { fraction: 0, place: null })
  }
  if (input.shelfIds !== undefined) {
    if (!Array.isArray(input.shelfIds)) throw invalid("Choose the shelves for this book.")
    const theirs = new Set((await deps.db.find<ShelfRecord>("shelves", { ownerId: deps.userId })).map((shelf) => shelf.id))
    next.shelfIds = [...new Set(input.shelfIds.filter((id): id is string => typeof id === "string" && theirs.has(id)))]
  }
  await deps.db.put("libraryEntries", next)
  return entryView(next)
}

/**
 * Keeps how far they've read and where. Reading past the start makes it a book they're reading; reaching
 * the end, one they've finished. A finished book stays finished when they go back to a favourite part.
 */
export async function saveLibraryPlace(deps: LibraryDeps, input: { book?: unknown; fraction?: unknown; place?: unknown }): Promise<LibraryEntryView> {
  const fraction = Number(input.fraction)
  if (!Number.isFinite(fraction)) throw invalid("That place in the book didn’t arrive.")
  if (typeof input.place !== "string" || input.place.length > MAX_PLACE) throw invalid("That place in the book didn’t arrive.")
  const { record } = await entryFor(deps, input.book)
  const at = stamp(deps)
  const reached = Math.min(1, Math.max(0, Math.round(fraction * 1000) / 1000))
  const status: ReadingStatus | null =
    record.status === "finished" || reached >= FINISHED_AT ? "finished" : reached > 0 ? "reading" : record.status
  const next: LibraryEntryRecord = { ...record, status, fraction: reached, place: input.place, readAt: at, updatedAt: at }
  await deps.db.put("libraryEntries", next)
  return entryView(next)
}

const oneLine = (value: unknown, max: number, what: string): string => {
  const text = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : ""
  if (text.length > max) throw invalid(`${what} can be up to ${max} letters.`)
  return text
}

const cleanNote = (value: unknown): string => {
  const note = typeof value === "string" ? value.replace(/\r\n?/g, "\n").trim() : ""
  if (note.length > MARK_NOTE_MAX) throw invalid(`A note can be up to ${MARK_NOTE_MAX} letters.`)
  return note
}

/** Adds a highlight or a bookmark. A bookmark on a page that has one already is the same bookmark. */
export async function addMark(
  deps: LibraryDeps,
  input: { book?: unknown; kind?: unknown; chapterId?: unknown; chapter?: unknown; quote?: unknown; note?: unknown },
): Promise<LibraryEntryView> {
  if (!MARK_KINDS.includes(input.kind as MarkKind)) throw invalid("Choose a highlight or a bookmark.")
  const kind = input.kind as MarkKind
  const chapterId = oneLine(input.chapterId, 200, "A chapter")
  const quote = oneLine(input.quote, MARK_QUOTE_MAX, "Marked words")
  if (!chapterId || !quote) throw invalid(kind === "highlight" ? "Select the words to highlight." : "That page couldn’t be bookmarked.")
  const { record } = await entryFor(deps, input.book)
  const marks = record.marks ?? []
  if (kind === "bookmark" && marks.some((mark) => mark.kind === "bookmark" && mark.chapterId === chapterId && mark.quote === quote)) return entryView(record)
  if (marks.length >= MAX_MARKS) throw new CommunityError("slow-down", `A book keeps up to ${MAX_MARKS} highlights and bookmarks. Remove one to add another.`)
  const at = stamp(deps)
  const mark: ReaderMark = { id: createId("mark"), kind, chapterId, chapter: oneLine(input.chapter, 200, "A chapter’s title"), quote, note: cleanNote(input.note), createdAt: at }
  const next: LibraryEntryRecord = { ...record, marks: [...marks, mark], updatedAt: at }
  await deps.db.put("libraryEntries", next)
  return entryView(next)
}

async function changeMark(deps: LibraryDeps, input: { book?: unknown; id?: unknown }, change: (marks: ReaderMark[], index: number) => ReaderMark[]): Promise<LibraryEntryView> {
  if (typeof input.book !== "string" || !BOOK.test(input.book)) throw invalid("That isn’t a book in the Library.")
  const record = await deps.db.get<LibraryEntryRecord>("libraryEntries", entryId(deps.userId, input.book))
  const marks = record?.marks ?? []
  const index = marks.findIndex((mark) => mark.id === input.id)
  if (!record || index < 0) throw new CommunityError("not-found", "That highlight isn’t there any more.")
  const next: LibraryEntryRecord = { ...record, marks: change(marks, index), updatedAt: stamp(deps) }
  await deps.db.put("libraryEntries", next)
  return entryView(next)
}

/** Changes a mark's note; an empty one takes it away. */
export const editMark = (deps: LibraryDeps, input: { book?: unknown; id?: unknown; note?: unknown }) => {
  const note = cleanNote(input.note)
  return changeMark(deps, input, (marks, index) => marks.map((mark, at) => (at === index ? { ...mark, note } : mark)))
}

export const removeMark = (deps: LibraryDeps, input: { book?: unknown; id?: unknown }) =>
  changeMark(deps, input, (marks, index) => marks.filter((_, at) => at !== index))

const cleanShelfName = (value: unknown): string => {
  const name = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : ""
  if (!name) throw invalid("Give the shelf a name.")
  if (name.length > SHELF_NAME_MAX) throw invalid(`A shelf’s name can be up to ${SHELF_NAME_MAX} letters.`)
  return name
}

async function nameIsFree(deps: LibraryDeps, name: string, except?: string): Promise<void> {
  const shelves = await deps.db.find<ShelfRecord>("shelves", { ownerId: deps.userId })
  if (shelves.some((shelf) => shelf.id !== except && shelf.name.toLowerCase() === name.toLowerCase())) throw invalid(`You already have a shelf called “${name}”.`)
}

export async function addShelf(deps: LibraryDeps, input: { name?: unknown }): Promise<ShelfView> {
  const name = cleanShelfName(input.name)
  if ((await deps.db.count("shelves", { ownerId: deps.userId })) >= MAX_SHELVES) throw new CommunityError("slow-down", `You have ${MAX_SHELVES} shelves, as many as fit. Delete one to make another.`)
  await nameIsFree(deps, name)
  const record: ShelfRecord = { id: createId("shelf"), ownerId: deps.userId, name, createdAt: stamp(deps) }
  await deps.db.put("shelves", record)
  return shelfView(record)
}

async function myShelf(deps: LibraryDeps, id: unknown): Promise<ShelfRecord> {
  const record = typeof id === "string" && id ? await deps.db.get<ShelfRecord>("shelves", id) : null
  if (!record || record.ownerId !== deps.userId) throw new CommunityError("not-found", "That shelf isn’t there any more.")
  return record
}

export async function renameShelf(deps: LibraryDeps, input: { id?: unknown; name?: unknown }): Promise<ShelfView> {
  const shelf = await myShelf(deps, input.id)
  const name = cleanShelfName(input.name)
  await nameIsFree(deps, name, shelf.id)
  const next = { ...shelf, name }
  await deps.db.put("shelves", next)
  return shelfView(next)
}

/** Deletes a shelf. Its books stay in the Library, on their other shelves. */
export async function deleteShelf(deps: LibraryDeps, input: { id?: unknown }): Promise<void> {
  const shelf = await myShelf(deps, input.id)
  await drain<LibraryEntryRecord>(deps.db, { userId: deps.userId, shelfIds: { has: shelf.id } }, (entry) =>
    deps.db.put("libraryEntries", { ...entry, shelfIds: entry.shelfIds.filter((id) => id !== shelf.id) }),
  )
  await deps.db.delete("shelves", shelf.id)
}

/** A book that's gone (an uploaded one deleted, a published one removed for good): off every reader's shelves. */
export async function forgetLibraryBook(db: CloudDb, book: string): Promise<void> {
  await drain<LibraryEntryRecord>(db, { book }, (entry) => db.delete("libraryEntries", entry.id))
}
