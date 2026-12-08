// Books writers upload to read: an EPUB or a PDF of their own, on a shelf only they see (Library → Your books).
// The file is kept the way images are (a "media" record, its bytes in the circle's bucket or the database:
// lib/server/files.ts). An EPUB also keeps the text the e-reader opens, made from it in the writer's
// browser (lib/epub-import.ts) and cleaned again here as every book the reader shows is (sanitizeReaderHtml).
// A PDF is shown page by page as it is (components/pdf-reader.tsx). Nobody else can list or open them, the
// circle's owner included: they're someone's own copy.
//
// No "server-only" here, so the tests can reach it.

import type { CloudDb, CloudRecord } from "../cloud/local-db"
import { createId } from "../cloud/local-db"
import { CommunityError } from "../community/api"
import type { MediaRecord } from "../community/types"
import { READER_COVER_ID, sanitizeReaderHtml, type ReaderBook, type ReaderChapter } from "../reader-book"
import { htmlToPlainText } from "../snapshot-utils"
import type { OwnBookView } from "../own-books"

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
}

export interface OwnBooksDeps {
  db: CloudDb
  userId: string
  // Whether the circle keeps files in a bucket, which allows bigger books.
  hasBucket: boolean
  now?: () => Date
}

const invalid = (message: string) => new CommunityError("invalid", message)

const view = (record: OwnBookRecord): OwnBookView => ({
  id: record.id,
  title: record.title,
  author: record.author,
  format: record.format,
  bytes: record.bytes,
  words: record.words,
  createdAt: record.createdAt,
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
  return view(record)
}

/** Their shelf, newest first. */
export async function listOwnBooks(deps: Pick<OwnBooksDeps, "db" | "userId">): Promise<OwnBookView[]> {
  const records = await deps.db.find<OwnBookRecord>("ownBooks", { ownerId: deps.userId })
  return records.sort((left, right) => (left.createdAt < right.createdAt ? 1 : left.createdAt > right.createdAt ? -1 : 0)).map(view)
}

/** One of their books, or null: someone else's is as good as not there. */
async function mine(deps: Pick<OwnBooksDeps, "db" | "userId">, id: string): Promise<OwnBookRecord | null> {
  const record = typeof id === "string" && id ? await deps.db.get<OwnBookRecord>("ownBooks", id) : null
  return record && record.ownerId === deps.userId ? record : null
}

/** A book's file as it was uploaded, or for an EPUB `text`, what the reader opens. */
export async function ownBookFile(deps: Pick<OwnBooksDeps, "db" | "userId">, id: string, part: "file" | "text"): Promise<{ book: OwnBookView; blob: Blob } | null> {
  const record = await mine(deps, id)
  const mediaId = record ? (part === "text" ? record.textId : record.fileId) : null
  if (!record || !mediaId) return null
  const media = await deps.db.get<MediaRecord>("media", mediaId)
  return media ? { book: view(record), blob: media.blob } : null
}

/** Takes a book off their shelf, files and all. */
export async function deleteOwnBook(deps: Pick<OwnBooksDeps, "db" | "userId">, id: string): Promise<boolean> {
  const record = await mine(deps, id)
  if (!record) return false
  await deps.db.delete("ownBooks", record.id)
  for (const mediaId of [record.fileId, record.textId]) if (mediaId) await deps.db.delete("media", mediaId)
  return true
}
