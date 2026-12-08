// Books writers upload to read: an EPUB, a PDF or a comic (CBZ) of their own, in their Library.
// The file is kept the way images are (a "media" record, its bytes in the circle's bucket or the database:
// lib/server/files.ts). An EPUB also keeps the text the e-reader opens, made from it in the writer's
// browser (lib/epub-import.ts) and cleaned again here as every book the reader shows is (sanitizeReaderHtml).
// The pictures an EPUB's text shows, and a comic's pages, are taken out of the file here and kept one by one
// (keepPictures), each read for what it really is (PNG, JPEG, WebP or GIF) and shown from a signed link
// (app/api/books/[id]/pictures). A PDF is shown page by page as it is (components/pdf-reader.tsx). A book is its uploader's alone (nobody
// else can list or open it, the circle's owner included) until they share it with the circle, saying
// they may: then everyone in the circle can read it, except anyone either of them has blocked, and the
// circle's owner or a co-owner can stop sharing it.
//
// No "server-only" here, so the tests can reach it.

import JSZip from "jszip"
import { readImageSize, sniffAsset } from "../appearance/asset-sniff"
import type { CloudDb, CloudRecord } from "../cloud/local-db"
import { createId } from "../cloud/local-db"
import { CommunityError } from "../community/api"
import type { MediaRecord, User } from "../community/types"
import { OWN_BOOK_GENRES_MAX, type OwnBookChange } from "../own-books"
import { READER_COVER_ID, sanitizeImportedHtml, sanitizeReaderHtml, type ReaderBook, type ReaderChapter } from "../reader-book"
import { readSigned, SIGNING_LABELS, signValue } from "../signing"
import { htmlToPlainText } from "../snapshot-utils"
import type { OwnBookView } from "../own-books"
import { forgetLibraryBook } from "./library"

export type { OwnBookView }

export const OWN_BOOK_TYPES = { epub: "application/epub+zip", pdf: "application/pdf", cbz: "application/vnd.comicbook+zip" } as const
export type OwnBookFormat = keyof typeof OWN_BOOK_TYPES

// How big a book may be: a bucket has room, the database's disk (0.5 GB on Railway's Free plan) less.
export const MAX_BOOK_BYTES = { bucket: 50 * 1024 * 1024, database: 15 * 1024 * 1024 }
// The text of an EPUB, as the reader opens it.
export const MAX_TEXT_BYTES = 20 * 1024 * 1024
export const MAX_BOOKS = 200
// Without a bucket, books share the database's disk with everyone's writing, so the whole circle's books
// together stay under this (their files; an EPUB's text adds a little more).
export const MAX_DATABASE_BOOK_BYTES = 100 * 1024 * 1024
// 2: the text shows the book's pictures (0.1.6). An EPUB's older text is read again from its file the next
// time its owner opens it (rereadOwnBook).
export const READER_TEXT_VERSION = 2
const MAX_CHAPTERS = 3_000
// A book's pictures: how many, and how big one may be once unpacked.
export const MAX_PICTURES = 3_000
const MAX_PICTURE_BYTES = 25 * 1024 * 1024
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
  series?: string | null
  seriesIndex?: number | null
  coverId?: string | null
  shared?: boolean
  sharedAt?: string | null
  // The pictures its text shows ("pic:N" is pictureIds[N]), "media" records like the file, and their bytes together.
  pictureIds?: string[]
  pictureBytes?: number
  // How its text was made (READER_TEXT_VERSION); missing is 1, before Ascrivia kept a book's pictures.
  textVersion?: number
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
  series: record.series ?? null,
  seriesIndex: record.seriesIndex ?? null,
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

// A book's number in its series: 0 to 9999, to two places ("2.5" is a side story between 2 and 3).
const cleanSeriesIndex = (value: unknown): number | null => {
  const number = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : Number.NaN
  return Number.isFinite(number) && number >= 0 && number <= 9999 ? Math.round(number * 100) / 100 : null
}

/** A book's name from its file's, for a PDF that doesn't say its own: "the-hobbit.pdf" → "the hobbit". */
export const titleFromFileName = (name: string): string => cleanName(name.replace(/\.[a-z0-9]{1,5}$/i, "").replace(/[_-]+/g, " "), "Untitled")

/** A picture kept for a book: its place in the book's pictures ("pic:N"), and its size. */
export interface KeptPicture {
  index: number
  width: number
  height: number
}

/** Keeps the picture at this path in the book's file, or null when there isn't one Ascrivia shows there. */
export type KeepPicture = (path: string) => Promise<KeptPicture | null>

const attribute = (tag: string, name: string): string | null => {
  const value = new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1]
  return value === undefined ? null : value.replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&")
}
const escapeAttribute = (value: string) => value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;")

/**
 * The text the browser made from an EPUB or a comic, as the reader may show it: every chapter's HTML cleaned
 * again here (the browser is never trusted with that), its pictures ("zip:<path in the file>") kept by
 * `keepPicture` and shown as "pic:N" (without it, left out), chapters with neither words nor pictures
 * dropped, and the cover first.
 */
export async function cleanReaderBook(input: unknown, fallbackTitle: string, keepPicture: KeepPicture | null = null): Promise<ReaderBook> {
  const given = (input && typeof input === "object" ? input : {}) as { title?: unknown; author?: unknown; chapters?: unknown; layout?: unknown; direction?: unknown }
  if (!Array.isArray(given.chapters)) throw invalid("That EPUB’s text didn’t arrive. Try adding it again.")
  if (given.chapters.length > MAX_CHAPTERS) throw invalid("That EPUB has more chapters than Ascrivia’s reader opens.")
  const title = cleanName(given.title, fallbackTitle)
  const chapters: ReaderChapter[] = []
  for (const entry of given.chapters as unknown[]) {
    const chapter = (entry && typeof entry === "object" ? entry : {}) as { title?: unknown; html?: unknown }
    const cleaned = sanitizeImportedHtml(typeof chapter.html === "string" ? chapter.html : "")
    let html = ""
    let pictures = 0
    let at = 0
    // The cleaned HTML's tags are regular (attributes quoted, "<" and ">" in them escaped), so a picture is one match.
    for (const match of cleaned.matchAll(/<img\b[^>]*>/g)) {
      html += cleaned.slice(at, match.index)
      at = match.index + match[0].length
      const path = /^zip:(.+)$/.exec(attribute(match[0], "src") ?? "")?.[1]
      let kept: KeptPicture | null = null
      try {
        kept = path && keepPicture ? await keepPicture(decodeURIComponent(path)) : null
      } catch (error) {
        if (error instanceof CommunityError) throw error
      }
      if (!kept) continue
      pictures += 1
      const alt = escapeAttribute((attribute(match[0], "alt") ?? "").slice(0, MAX_NAME))
      html += `<img src="pic:${kept.index}" alt="${alt}"${kept.width > 0 && kept.height > 0 ? ` width="${kept.width}" height="${kept.height}"` : ""}>`
    }
    html += cleaned.slice(at)
    html = sanitizeReaderHtml(html)
    const count = words(html)
    if (count === 0 && pictures === 0) continue
    chapters.push({ id: `c${chapters.length + 1}`, title: cleanName(chapter.title, pictures > 0 && count === 0 ? "" : `Chapter ${chapters.length + 1}`), html, wordCount: count, kind: "chapter" })
  }
  if (chapters.length === 0) throw invalid("Ascrivia couldn’t find any text in that EPUB.")
  const book: ReaderBook = { title, author: cleanName(given.author), chapters: [{ id: READER_COVER_ID, title, html: "", wordCount: 0, kind: "cover" }, ...chapters] }
  // Read a page or two at a time only when every chapter is a picture: a comic, a manga, a picture book.
  if (given.layout === "pictures" && chapters.every((chapter) => chapter.html.includes("<img"))) book.layout = "pictures"
  if (given.direction === "rtl") book.direction = "rtl"
  return book
}

const GIF = /^GIF8[79]a/
/** What a picture in a book really is, from its first bytes, and its size: never by its name. */
export function bookPictureKind(bytes: Uint8Array): { mime: string; width: number; height: number } | null {
  if (bytes.length >= 10 && GIF.test(String.fromCharCode(...bytes.subarray(0, 6)))) {
    return { mime: "image/gif", width: bytes[6] | (bytes[7] << 8), height: bytes[8] | (bytes[9] << 8) }
  }
  const sniffed = sniffAsset(bytes)
  if (sniffed?.kind !== "image") return null
  const size = readImageSize(bytes, sniffed.mime)
  return { mime: sniffed.mime, width: size?.width ?? 0, height: size?.height ?? 0 }
}

/**
 * Takes the pictures out of a book's file (a zip) as its text asks for them, keeping each once, in order,
 * as a "media" record the book owns. `budget` is how many bytes they may come to together.
 */
function keepPictures(deps: Pick<OwnBooksDeps, "db" | "userId">, file: Blob, at: string, budget: number) {
  const ids: string[] = []
  let bytes = 0
  const known = new Map<string, Promise<KeptPicture | null>>()
  let zip: Promise<JSZip> | null = null
  const keep = async (path: string): Promise<KeptPicture | null> => {
    zip ??= file.arrayBuffer().then((buffer) => JSZip.loadAsync(buffer))
    const entry = (await zip).file(path)
    if (!entry || entry.dir) return null
    // shortcut: JSZip only says how big an entry unpacks to in its internals; read it so a "zip bomb" isn't unpacked.
    const unpacked = (entry as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0
    if (unpacked > MAX_PICTURE_BYTES) return null
    if (ids.length >= MAX_PICTURES) throw invalid(`That book has more than ${MAX_PICTURES} pictures, more than Ascrivia’s reader shows.`)
    const data = await entry.async("uint8array")
    const kind = data.length <= MAX_PICTURE_BYTES ? bookPictureKind(data) : null
    if (!kind) return null
    bytes += data.length
    if (bytes > budget) throw invalid("That book’s pictures come to more than this circle has room for.")
    const media: MediaRecord = { id: createId("file"), ownerId: deps.userId, blob: new Blob([data as BlobPart], { type: kind.mime }), mime: kind.mime, width: kind.width, height: kind.height, createdAt: at }
    ids.push(media.id)
    await deps.db.put("media", media)
    return { index: ids.length - 1, width: kind.width, height: kind.height }
  }
  return {
    ids,
    bytes: () => bytes,
    // Each path once, however many times the text shows it.
    keep: (path: string) => {
      let kept = known.get(path)
      if (!kept) known.set(path, (kept = keep(path)))
      return kept
    },
  }
}

// The series an EPUB or a comic said it's in, as the browser read it: kept only when it names one.
const seriesOf = (text: unknown): Pick<OwnBookRecord, "series" | "seriesIndex"> => {
  const given = (text && typeof text === "object" ? text : {}) as { series?: unknown; seriesIndex?: unknown }
  const series = cleanName(given.series)
  return series ? { series, seriesIndex: cleanSeriesIndex(given.seriesIndex) } : {}
}

export interface AddBookInput {
  file: Blob
  fileName: string
  // What the browser says the file is, for the one thing its first bytes can't tell: a comic is a zip too.
  format?: unknown
  // An EPUB's or a comic's text, made in the browser.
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
  const sniffed = bookFormatOf(new Uint8Array(await input.file.slice(0, 8).arrayBuffer()))
  if (!sniffed) throw invalid("Choose an EPUB, a PDF or a comic (CBZ).")
  const format: OwnBookFormat = sniffed === "epub" && input.format === "cbz" ? "cbz" : sniffed
  if ((await db.count("ownBooks", { ownerId: userId })) >= MAX_BOOKS) throw new CommunityError("slow-down", `You have ${MAX_BOOKS} books, as many as your shelf holds. Remove one to add another.`)
  // Without a bucket, books share the database's disk: a book's file and its pictures count.
  const room = deps.hasBucket ? Infinity : MAX_DATABASE_BOOK_BYTES - (await db.find<OwnBookRecord>("ownBooks", {})).reduce((sum, book) => sum + (book.bytes || 0) + (book.pictureBytes || 0), 0)
  const full = () => new CommunityError("slow-down", "The circle’s books already fill the room the database has for them. Once the circle has a bucket (the owner can see it in Settings → Usage), there’s room for more.")
  if (input.file.size > room) throw full()

  const at = (deps.now ?? (() => new Date()))().toISOString()
  const fallback = titleFromFileName(input.fileName)
  // A comic's pages, and an EPUB's pictures, together no bigger than the file could unpack to, and than there's room for.
  const pictures = keepPictures(deps, input.file, at, Math.min(limit * 2, room - input.file.size))
  const kept: string[] = []
  try {
    const book = format === "pdf" ? null : await cleanReaderBook(input.text, fallback, pictures.keep)
    const text = book ? new Blob([JSON.stringify(book)], { type: "application/json" }) : null
    if (text && text.size > MAX_TEXT_BYTES) throw invalid("That EPUB has more text than Ascrivia’s reader opens.")

    const keep = async (blob: Blob, mime: string): Promise<string> => {
      const media: MediaRecord = { id: createId("file"), ownerId: userId, blob: blob.type === mime ? blob : new Blob([blob], { type: mime }), mime, width: 0, height: 0, createdAt: at }
      await db.put("media", media)
      kept.push(media.id)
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
      ...seriesOf(input.text),
      ...(pictures.ids.length > 0 ? { pictureIds: pictures.ids, pictureBytes: pictures.bytes() } : {}),
      ...(book ? { textVersion: READER_TEXT_VERSION } : {}),
    }
    await db.put("ownBooks", record)
    return view(record, userId)
  } catch (error) {
    // Nothing of a book that wasn't kept stays behind.
    for (const id of [...kept, ...pictures.ids]) await db.delete("media", id).catch(() => undefined)
    throw error
  }
}

/**
 * Gives `next` the chapter ids `old` had for the same chapters (in order, by title or by words), so a place
 * kept in the old text ("c7", page 3) is still that chapter; a chapter the old text left out gets a new id.
 */
function keepChapterIds(old: ReaderBook, next: ReaderBook): void {
  const before = old.chapters.filter((chapter) => chapter.kind !== "cover")
  let at = 0
  next.chapters.forEach((chapter, index) => {
    if (chapter.kind === "cover") return
    const match = before.findIndex((entry, offset) => offset >= at && (entry.title === chapter.title || (entry.wordCount > 0 && entry.wordCount === chapter.wordCount)))
    if (match >= 0) {
      chapter.id = before[match].id
      at = match + 1
    } else chapter.id = `n${index}`
  })
}

/** Whether a book's text was made before Ascrivia kept its pictures (one that has some was made since), so its owner's browser should read the file again. */
const staleText = (record: OwnBookRecord): boolean => record.format !== "pdf" && !!record.textId && (record.textVersion ?? (record.pictureIds ? 2 : 1)) < READER_TEXT_VERSION

/**
 * Makes one of their books' text again from the file it was added with, as `text` their browser read it
 * now, keeping its pictures: for a book added before Ascrivia kept them. Its title, author and shelves stay,
 * its chapters keep their ids (keepChapterIds), and it's done once: a book whose text is current is left as
 * it is. False if it isn't theirs.
 */
export async function rereadOwnBook(deps: OwnBooksDeps, id: string, text: unknown): Promise<boolean> {
  const { db, userId } = deps
  const record = typeof id === "string" && id ? await db.get<OwnBookRecord>("ownBooks", id) : null
  if (!record || record.ownerId !== userId) return false
  if (!staleText(record)) return true
  const [file, oldText] = await Promise.all([db.get<MediaRecord>("media", record.fileId), db.get<MediaRecord>("media", record.textId ?? "")])
  if (!file || !oldText) return false
  const limit = deps.hasBucket ? MAX_BOOK_BYTES.bucket : MAX_BOOK_BYTES.database
  // The file is counted already; its pictures have what's left.
  const room = deps.hasBucket ? Infinity : MAX_DATABASE_BOOK_BYTES - (await db.find<OwnBookRecord>("ownBooks", {})).reduce((sum, book) => sum + (book.bytes || 0) + (book.pictureBytes || 0), 0)
  const at = (deps.now ?? (() => new Date()))().toISOString()
  const pictures = keepPictures(deps, file.blob, at, Math.min(limit * 2, room))
  const kept: string[] = []
  try {
    const book = await cleanReaderBook(text, record.title, pictures.keep)
    keepChapterIds(JSON.parse(await oldText.blob.text()) as ReaderBook, book)
    const blob = new Blob([JSON.stringify(book)], { type: "application/json" })
    if (blob.size > MAX_TEXT_BYTES) throw invalid("That EPUB has more text than Ascrivia’s reader opens.")
    const media: MediaRecord = { id: createId("file"), ownerId: userId, blob, mime: "application/json", width: 0, height: 0, createdAt: at }
    await db.put("media", media)
    kept.push(media.id)
    const now = await db.get<OwnBookRecord>("ownBooks", record.id)
    // Another of their devices read it again meanwhile, and kept its own.
    if (!now || now.textId !== record.textId) {
      for (const mediaId of [...kept, ...pictures.ids]) await db.delete("media", mediaId)
      return true
    }
    await db.put("ownBooks", {
      ...now,
      textId: media.id,
      words: book.chapters.reduce((sum, chapter) => sum + chapter.wordCount, 0),
      pictureIds: pictures.ids,
      pictureBytes: pictures.bytes(),
      textVersion: READER_TEXT_VERSION,
      // A book added before series were read gets the one its file names; one the reader set or cleared stays.
      ...(now.series === undefined ? seriesOf(text) : {}),
    } satisfies OwnBookRecord)
    for (const mediaId of [record.textId, ...(record.pictureIds ?? [])]) if (mediaId) await db.delete("media", mediaId)
    return true
  } catch (error) {
    for (const mediaId of [...kept, ...pictures.ids]) await db.delete("media", mediaId).catch(() => undefined)
    throw error
  }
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

/**
 * A book's file as it was uploaded, or for an EPUB `text`, what the reader opens, how many pictures it shows,
 * and whether its owner is asking for text made before Ascrivia kept pictures (`stale`: rereadOwnBook).
 */
export async function ownBookFile(deps: Pick<OwnBooksDeps, "db" | "userId">, id: string, part: "file" | "text"): Promise<{ book: OwnBookView; blob: Blob; pictures: number; stale: boolean } | null> {
  const record = await readableOwnBook(deps.db, deps.userId, id)
  const mediaId = record ? (part === "text" ? record.textId : record.fileId) : null
  if (!record || !mediaId) return null
  const media = await deps.db.get<MediaRecord>("media", mediaId)
  const stale = part === "text" && record.ownerId === deps.userId && staleText(record)
  return media ? { book: view(record, deps.userId), blob: media.blob, pictures: record.pictureIds?.length ?? 0, stale } : null
}

// A book's pictures are shown with <img>, which can't send the reader's sign-in, so the reader gets a link
// signed for them and that book, good for a day (made the same within an hour, so their browser keeps
// what it has already shown). Each picture is still only given while they may read the book.
const HOUR = 60 * 60
export const pictureLinkExpiry = (now: number): number => (Math.floor(now / 1000 / HOUR) + 25) * HOUR

/** The address of a book's pictures for this reader, "{n}" standing for the picture. */
export async function bookPicturesUrl(secret: string, bookId: string, userId: string, now: number): Promise<string> {
  const token = await signValue(secret, SIGNING_LABELS.bookPictures, `${bookId}:${userId}:${pictureLinkExpiry(now)}`)
  return `/api/books/${encodeURIComponent(bookId)}/pictures/{n}?t=${encodeURIComponent(token)}`
}

/** Picture `index` of a book, for the link's reader, if the link is good and they may still read it. */
export async function ownBookPicture(db: CloudDb, secret: string, bookId: string, index: number, token: unknown, now: number): Promise<{ blob: Blob; mime: string; until: number } | null> {
  const value = await readSigned(secret, SIGNING_LABELS.bookPictures, token)
  const [forBook, userId, until] = value ? value.split(":") : []
  const expires = Number(until)
  if (forBook !== bookId || !userId || !Number.isFinite(expires) || expires * 1000 < now) return null
  if (!Number.isInteger(index) || index < 0) return null
  const record = await readableOwnBook(db, userId, bookId)
  const mediaId = record?.pictureIds?.[index]
  const media = mediaId ? await db.get<MediaRecord>("media", mediaId) : null
  return media ? { blob: media.blob, mime: media.mime, until: expires } : null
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
 * Changes one of their books: its name, author, genres, series and cover, and whether the circle can read it.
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
  if (input.series !== undefined) {
    next.series = cleanName(input.series) || null
    if (!next.series) next.seriesIndex = null
  }
  if (input.seriesIndex !== undefined) next.seriesIndex = next.series ? cleanSeriesIndex(input.seriesIndex) : null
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
  for (const mediaId of [record.fileId, record.textId, record.coverId, ...(record.pictureIds ?? [])]) if (mediaId) await deps.db.delete("media", mediaId)
  await forgetLibraryBook(deps.db, `own:${record.id}`)
  return true
}
