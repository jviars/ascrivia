// Books writers upload to read: an EPUB or a PDF of their own, in their Library.
// The file is kept the way images are (a "media" record, its bytes in the circle's bucket or the database:
// lib/server/files.ts). An EPUB also keeps the text the e-reader opens, made from it in the writer's
// browser (lib/epub-import.ts) and cleaned again here as every book the reader shows is (sanitizeReaderHtml).
// A PDF is shown page by page as it is (components/pdf-reader.tsx). A book is its uploader's alone (nobody
// else can list or open it, the circle's owner included) until they share it with the circle, saying
// they may: then everyone in the circle can read it, except anyone either of them has blocked, and the
// circle's owner or a co-owner can stop sharing it.
//
// No "server-only" here, so the tests can reach it.

import type { CloudDb, CloudRecord } from "../cloud/local-db"
import { createId } from "../cloud/local-db"
import { CommunityError } from "../community/api"
import type { MediaRecord, User } from "../community/types"
import { OWN_BOOK_GENRES_MAX, type OwnBookChange } from "../own-books"
import { READER_COVER_ID, sanitizeReaderHtml, type ReaderBook, type ReaderChapter } from "../reader-book"
import { htmlToPlainText } from "../snapshot-utils"
import type { OwnBookView } from "../own-books"
import { forgetLibraryBook } from "./library"

export type { OwnBookView }

export const OWN_BOOK_TYPES = { epub: "application/epub+zip", pdf: "application/pdf" } as const
export type OwnBookFormat = keyof typeof OWN_BOOK_TYPES

// How big a book may be: a bucket has room, the database's disk (0.5 GB on Railway's Free plan) less.
export const MAX_BOOK_BYTES = { bucket: 50 * 1024 * 1024, database: 15 * 1024 * 1024 }
// The text of an EPUB, as the reader opens it.
export const MAX_TEXT_BYTES = 20 * 1024 * 1024
export const MAX_BOOKS = 200
// Without a bucket, books share the database's disk with everyone's writing, so the whole circle's books
// together stay under this (their files; an EPUB's text adds a little more).
export const MAX_DATABASE_BOOK_BYTES = 100 * 1024 * 1024
const MAX_CHAPTERS = 3_000
const MAX_NAME = 300
const MAX_GENRE = 40

export interface OwnBookRecord extends CloudRecord {
  ownerId: string
  title: string
  author: string
  format: OwnBookFormat
  // The file as it was uploaded, and for an EPUB the text the reader opens: "media" records.
  fileId: string
  textId: string | null
  bytes: number
  words: number
  createdAt: string
  // Added after the first books: missing means none, not shared, a typeset cover.
  genres?: string[]
  coverId?: string | null
  shared?: boolean
  sharedAt?: string | null
}

export interface OwnBooksDeps {
  db: CloudDb
  userId: string
  // Whether the circle keeps files in a bucket, which allows bigger books.
  hasBucket: boolean
  now?: () => Date
}

const invalid = (message: string) => new CommunityError("invalid", message)

const view = (record: OwnBookRecord, viewerId: string, ownerName: string | null = null): OwnBookView => ({
  id: record.id,
  title: record.title,
  author: record.author,
  format: record.format,
  bytes: record.bytes,
  words: record.words,
  genres: record.genres ?? [],
  coverId: record.coverId ?? null,
  shared: record.shared === true,
  sharedAt: record.sharedAt ?? null,
  createdAt: record.createdAt,
  mine: record.ownerId === viewerId,
  ownerName: record.ownerId === viewerId ? null : ownerName,
})

/** What a file is, from its first bytes: a PDF, an EPUB (a zip), or neither. */
export function bookFormatOf(head: Uint8Array): OwnBookFormat | null {
  const text = String.fromCharCode(...head.slice(0, 5))
  if (text === "%PDF-") return "pdf"
  if (head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04) return "epub"
  return null
}

const words = (html: string) => htmlToPlainText(html).split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length

const cleanName = (value: unknown, fallback = ""): string => {
  const text = typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, MAX_NAME) : ""
  return text || fallback
}

/** A book's name from its file's, for a PDF that doesn't say its own: "the-hobbit.pdf" → "the hobbit". */
export const titleFromFileName = (name: string): string => cleanName(name.replace(/\.[a-z0-9]{1,5}$/i, "").replace(/[_-]+/g, " "), "Untitled")

/**
 * The text the browser made from an EPUB, as the reader may show it: every chapter's HTML cleaned again
 * here (the browser is never trusted with that), empty chapters dropped, and the cover first.
 */
export function cleanReaderBook(input: unknown, fallbackTitle: string): ReaderBook {
  const given = (input && typeof input === "object" ? input : {}) as { title?: unknown; author?: unknown; chapters?: unknown }
  if (!Array.isArray(given.chapters)) throw invalid("That EPUB’s text didn’t arrive. Try adding it again.")
  if (given.chapters.length > MAX_CHAPTERS) throw invalid("That EPUB has more chapters than Ascrivia’s reader opens.")
  const title = cleanName(given.title, fallbackTitle)
  const chapters: ReaderChapter[] = []
  for (const entry of given.chapters as unknown[]) {
    const chapter = (entry && typeof entry === "object" ? entry : {}) as { title?: unknown; html?: unknown }
    const html = sanitizeReaderHtml(typeof chapter.html === "string" ? chapter.html : "")
    const count = words(html)
    if (count === 0) continue
    chapters.push({ id: `c${chapters.length + 1}`, title: cleanName(chapter.title, `Chapter ${chapters.length + 1}`), html, wordCount: count, kind: "chapter" })
  }
  if (chapters.length === 0) throw invalid("Ascrivia couldn’t find any text in that EPUB.")
  return { title, author: cleanName(given.author), chapters: [{ id: READER_COVER_ID, title, html: "", wordCount: 0, kind: "cover" }, ...chapters] }
}

export interface AddBookInput {
  file: Blob
  fileName: string
  // An EPUB's text, made in the browser.
  text?: unknown
  // A PDF's own title and author, when the browser could read them.
  title?: unknown
  author?: unknown
}

/** Keeps a book for its owner: the file, an EPUB's text, and the record their shelf lists. */
export async function addOwnBook(deps: OwnBooksDeps, input: AddBookInput): Promise<OwnBookView> {
  const { db, userId } = deps
  const limit = deps.hasBucket ? MAX_BOOK_BYTES.bucket : MAX_BOOK_BYTES.database
  if (input.file.size === 0) throw invalid("That file is empty.")
  if (input.file.size > limit) throw invalid(`That book is bigger than the ${Math.round(limit / (1024 * 1024))} MB this circle takes.`)
  const format = bookFormatOf(new Uint8Array(await input.file.slice(0, 8).arrayBuffer()))
  if (!format) throw invalid("Choose an EPUB or a PDF.")
  if ((await db.count("ownBooks", { ownerId: userId })) >= MAX_BOOKS) throw new CommunityError("slow-down", `You have ${MAX_BOOKS} books, as many as your shelf holds. Remove one to add another.`)
  if (!deps.hasBucket) {
    const kept = (await db.find<OwnBookRecord>("ownBooks", {})).reduce((sum, book) => sum + (book.bytes || 0), 0)
    if (kept + input.file.size > MAX_DATABASE_BOOK_BYTES) {
      throw new CommunityError("slow-down", "The circle’s books already fill the room the database has for them. Once the circle has a bucket (the owner can see it in Settings → Usage), there’s room for more.")
    }
  }

  const fallback = titleFromFileName(input.fileName)
  const book = format === "epub" ? cleanReaderBook(input.text, fallback) : null
  const text = book ? new Blob([JSON.stringify(book)], { type: "application/json" }) : null
  if (text && text.size > MAX_TEXT_BYTES) throw invalid("That EPUB has more text than Ascrivia’s reader opens.")

  const at = (deps.now ?? (() => new Date()))().toISOString()
  const keep = async (blob: Blob, mime: string): Promise<string> => {
    const media: MediaRecord = { id: createId("file"), ownerId: userId, blob: blob.type === mime ? blob : new Blob([blob], { type: mime }), mime, width: 0, height: 0, createdAt: at }
    await db.put("media", media)
    return media.id
  }
  const fileId = await keep(input.file, OWN_BOOK_TYPES[format])
  const textId = text ? await keep(text, "application/json") : null
  const record: OwnBookRecord = {
    id: createId("book"),
    ownerId: userId,
    title: book?.title ?? cleanName(input.title, fallback),
    author: book?.author ?? cleanName(input.author),
    format,
    fileId,
    textId,
    bytes: input.file.size,
    words: book ? book.chapters.reduce((sum, chapter) => sum + chapter.wordCount, 0) : 0,
    createdAt: at,
  }
  await db.put("ownBooks", record)
  return view(record, userId)
}

const newestFirst = (left: OwnBookRecord, right: OwnBookRecord) => (left.createdAt < right.createdAt ? 1 : left.createdAt > right.createdAt ? -1 : 0)

/** Their books, newest first. */
export async function listOwnBooks(deps: Pick<OwnBooksDeps, "db" | "userId">): Promise<OwnBookView[]> {
  const records = await deps.db.find<OwnBookRecord>("ownBooks", { ownerId: deps.userId })
  return records.sort(newestFirst).map((record) => view(record, deps.userId))
}

async function blockedBetween(db: CloudDb, one: string, other: string): Promise<boolean> {
  const [first, second] = await Promise.all([db.get("blocks", `${one}:${other}`), db.get("blocks", `${other}:${one}`)])
  return Boolean(first || second)
}

/** The books others in the circle shared, newest shared first, leaving out anyone blocked either way. */
export async function listSharedBooks(deps: Pick<OwnBooksDeps, "db" | "userId">): Promise<OwnBookView[]> {
  const records = (await deps.db.find<OwnBookRecord>("ownBooks", { shared: true })).filter((record) => record.ownerId !== deps.userId)
  const owners = [...new Set(records.map((record) => record.ownerId))]
  const allowed = new Map<string, string>()
  for (const ownerId of owners) {
    const user = await deps.db.get<User>("users", ownerId)
    if (user && !(await blockedBetween(deps.db, deps.userId, ownerId))) allowed.set(ownerId, user.displayName)
  }
  return records
    .filter((record) => allowed.has(record.ownerId))
    .sort((left, right) => ((left.sharedAt ?? "") < (right.sharedAt ?? "") ? 1 : -1))
    .map((record) => view(record, deps.userId, allowed.get(record.ownerId) ?? null))
}

/** A book the reader may open: theirs, or one shared with the circle by someone neither has blocked. */
export async function readableOwnBook(db: CloudDb, userId: string, id: string): Promise<OwnBookRecord | null> {
  const record = typeof id === "string" && id ? await db.get<OwnBookRecord>("ownBooks", id) : null
  if (!record) return null
  if (record.ownerId === userId) return record
  return record.shared === true && !(await blockedBetween(db, userId, record.ownerId)) ? record : null
}

/** A book's file as it was uploaded, or for an EPUB `text`, what the reader opens. */
export async function ownBookFile(deps: Pick<OwnBooksDeps, "db" | "userId">, id: string, part: "file" | "text"): Promise<{ book: OwnBookView; blob: Blob } | null> {
  const record = await readableOwnBook(deps.db, deps.userId, id)
  const mediaId = record ? (part === "text" ? record.textId : record.fileId) : null
  if (!record || !mediaId) return null
  const media = await deps.db.get<MediaRecord>("media", mediaId)
  return media ? { book: view(record, deps.userId), blob: media.blob } : null
}

const cleanGenres = (value: unknown): string[] => {
  if (!Array.isArray(value)) throw invalid("Choose the book’s genres.")
  const genres: string[] = []
  for (const entry of value) {
    const genre = cleanName(entry).slice(0, MAX_GENRE)
    if (genre && !genres.some((known) => known.toLowerCase() === genre.toLowerCase())) genres.push(genre)
  }
  if (genres.length > OWN_BOOK_GENRES_MAX) throw invalid(`A book can have up to ${OWN_BOOK_GENRES_MAX} genres.`)
  return genres
}

/**
 * Changes one of their books: its name, author, genres and cover, and whether the circle can read it.
 * Sharing needs `rights`: they say they wrote it, it's in the public domain, or they may share it. The
 * circle's owner or a co-owner (`canTakeDown`) can stop sharing anyone's book, and change nothing else.
 */
export async function updateOwnBook(deps: Pick<OwnBooksDeps, "db" | "userId" | "now"> & { canTakeDown?: boolean }, id: string, input: OwnBookChange): Promise<OwnBookView | null> {
  const record = typeof id === "string" && id ? await deps.db.get<OwnBookRecord>("ownBooks", id) : null
  if (!record) return null
  const at = (deps.now ?? (() => new Date()))().toISOString()
  if (record.ownerId !== deps.userId) {
    if (!deps.canTakeDown || record.shared !== true || input.shared !== false) return null
    const next: OwnBookRecord = { ...record, shared: false, sharedAt: null }
    await deps.db.put("ownBooks", next)
    return view(next, deps.userId)
  }
  const next: OwnBookRecord = { ...record }
  if (input.title !== undefined) {
    next.title = cleanName(input.title)
    if (!next.title) throw invalid("Give the book a title.")
  }
  if (input.author !== undefined) next.author = cleanName(input.author)
  if (input.genres !== undefined) next.genres = cleanGenres(input.genres)
  if (input.coverId !== undefined && input.coverId !== record.coverId) {
    if (input.coverId !== null) {
      const media = typeof input.coverId === "string" && /^img_[a-z0-9]+$/i.test(input.coverId) ? await deps.db.get<MediaRecord>("media", input.coverId) : null
      if (!media || media.ownerId !== deps.userId) throw invalid("That cover didn’t arrive. Try adding it again.")
    }
    next.coverId = input.coverId
  }
  if (input.shared !== undefined) {
    if (typeof input.shared !== "boolean") throw invalid("Choose who can see this book.")
    if (input.shared && record.shared !== true && input.rights !== true) {
      throw invalid("To share a book with the circle, say that you wrote it, it’s in the public domain, or you may share it.")
    }
    next.shared = input.shared
    next.sharedAt = input.shared ? (record.shared === true ? (record.sharedAt ?? at) : at) : null
  }
  await deps.db.put("ownBooks", next)
  // A cover it had before goes with it.
  if (record.coverId && next.coverId !== record.coverId) await deps.db.delete("media", record.coverId)
  return view(next, deps.userId)
}

/** Takes one of their books out of the Library, files and all, and off every reader's shelves. */
export async function deleteOwnBook(deps: Pick<OwnBooksDeps, "db" | "userId">, id: string): Promise<boolean> {
  const record = typeof id === "string" && id ? await deps.db.get<OwnBookRecord>("ownBooks", id) : null
  if (!record || record.ownerId !== deps.userId) return false
  await deps.db.delete("ownBooks", record.id)
  for (const mediaId of [record.fileId, record.textId, record.coverId]) if (mediaId) await deps.db.delete("media", mediaId)
  await forgetLibraryBook(deps.db, `own:${record.id}`)
  return true
}
