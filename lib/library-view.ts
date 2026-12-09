// The Library page's one list of books (app/(site)/(app)/(community)/library): what the circle has
// published, the EPUBs and PDFs the reader added and the ones others shared, each with what
// the reader keeps about it (lib/library.ts), and the filters and sorts the page offers. No React here,
// so scripts/library-check.ts can try it.

import type { WorkSummary } from "./community/api"
import { genreKey } from "./community/genres"
import { bookKey, type BookKind, type LibraryEntryView, type ReadingStatus } from "./library"
import type { OwnBookView } from "./own-books"

// Where a book comes from, as the source filter offers it.
export type LibrarySource = "circle" | "yours"
// "book" is one Ascrivia's reader opens as text: a published book.
export type LibraryFormat = "book" | "epub" | "pdf" | "cbz"

export interface LibraryItem {
  key: string
  kind: BookKind
  id: string
  title: string
  author: string
  source: LibrarySource
  format: LibraryFormat
  genres: string[]
  // The series it's in, if any: `key` bundles books whose series has the same name, whoever's they are.
  series: { key: string; name: string; index: number | null } | null
  // When it came to the Library: published, added, shared.
  addedAt: string
  // Its own page, for a published book; an upload opens in place.
  href: string | null
  // Where it's from, as its card says: "Published here", "Only you", "Shared by Theo".
  label: string
  private: boolean
  work?: WorkSummary
  upload?: OwnBookView
  entry: LibraryEntryView | null
}

const firstName = (name: string | null) => (name ?? "").trim().split(/\s+/)[0] || "someone"

const seriesOf = (name: string | null | undefined, index: number | null | undefined): LibraryItem["series"] => {
  const shown = (name ?? "").replace(/\s+/g, " ").trim()
  return shown ? { key: shown.toLowerCase(), name: shown, index: index ?? null } : null
}

export function libraryItems(input: {
  works: WorkSummary[]
  books: OwnBookView[]
  shared: OwnBookView[]
  entries: LibraryEntryView[]
}): LibraryItem[] {
  const entries = new Map(input.entries.map((entry) => [entry.book, entry]))
  const withEntry = (item: Omit<LibraryItem, "entry">): LibraryItem => ({ ...item, entry: entries.get(item.key) ?? null })
  const upload = (book: OwnBookView): LibraryItem =>
    withEntry({
      key: bookKey("own", book.id),
      kind: "own",
      id: book.id,
      title: book.title,
      author: book.author,
      source: book.mine ? "yours" : "circle",
      format: book.format,
      genres: book.genres,
      series: seriesOf(book.series, book.seriesIndex),
      addedAt: book.mine ? book.createdAt : (book.sharedAt ?? book.createdAt),
      href: null,
      label: book.mine ? (book.shared ? "Yours · shared with the circle" : "Only you") : `Shared by ${firstName(book.ownerName)}`,
      private: book.mine && !book.shared,
      upload: book,
    })
  return [
    ...input.works.map((work) =>
      withEntry({
        key: bookKey("work", work.id),
        kind: "work",
        id: work.id,
        title: work.title,
        author: work.author.displayName,
        source: "circle",
        format: "book",
        genres: work.genres,
        series: seriesOf(work.series, work.seriesIndex),
        addedAt: work.publishedAt,
        href: `/books/${work.id}`,
        label: "Published here",
        private: false,
        work,
      }),
    ),
    ...input.books.map(upload),
    ...input.shared.map(upload),
  ]
}

export const LIBRARY_TABS = ["all", "reading", "want", "finished"] as const
export type LibraryTab = (typeof LIBRARY_TABS)[number]
export const LIBRARY_SORTS = { added: "Recently added", read: "Recently read", title: "Title", author: "Author" } as const
export type LibrarySort = keyof typeof LIBRARY_SORTS
export const LIBRARY_FORMATS = { any: "Any", book: "Read in Ascrivia", epub: "EPUB", pdf: "PDF", cbz: "Comic (CBZ)" } as const
export type LibraryFormatFilter = keyof typeof LIBRARY_FORMATS

export interface LibraryFilters {
  tab: LibraryTab
  source: LibrarySource | "all"
  shelfId: string | null
  format: LibraryFormatFilter
  genre: string | null
  // One series' books, in its order (a series' key).
  series: string | null
  query: string
  sort: LibrarySort
}

export const NO_FILTERS: Omit<LibraryFilters, "tab" | "sort"> = { source: "all", shelfId: null, format: "any", genre: null, series: null, query: "" }

export const filtered = (filters: LibraryFilters) =>
  filters.source !== "all" || filters.shelfId !== null || filters.format !== "any" || filters.genre !== null || filters.series !== null || filters.query.trim() !== ""

// "The Time Machine" sorts under T for Time.
const sortTitle = (title: string) => title.replace(/^(the|a|an)\s+/i, "")

const compare: Record<LibrarySort, (left: LibraryItem, right: LibraryItem) => number> = {
  added: (left, right) => right.addedAt.localeCompare(left.addedAt),
  read: (left, right) => (right.entry?.readAt ?? "").localeCompare(left.entry?.readAt ?? "") || right.addedAt.localeCompare(left.addedAt),
  title: (left, right) => sortTitle(left.title).localeCompare(sortTitle(right.title)),
  author: (left, right) => left.author.localeCompare(right.author) || sortTitle(left.title).localeCompare(sortTitle(right.title)),
}

// A series in its own order: by number, then the unnumbered by title.
const inSeries = (left: LibraryItem, right: LibraryItem) =>
  (left.series?.index ?? Infinity) - (right.series?.index ?? Infinity) || sortTitle(left.title).localeCompare(sortTitle(right.title))

/** The books a tab and its filters show, in the order asked for. Ties keep the order they came in. */
export function filterLibrary(items: LibraryItem[], filters: LibraryFilters): LibraryItem[] {
  const words = filters.query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const genre = filters.genre ? genreKey(filters.genre) : null
  return items
    .filter(
      (item) =>
        (filters.tab === "all" || item.entry?.status === filters.tab) &&
        (filters.source === "all" || item.source === filters.source) &&
        (!filters.shelfId || (item.entry?.shelfIds.includes(filters.shelfId) ?? false)) &&
        (filters.format === "any" || item.format === filters.format) &&
        (!genre || item.genres.some((entry) => genreKey(entry) === genre)) &&
        (!filters.series || item.series?.key === filters.series) &&
        words.every((word) => `${item.title} ${item.author} ${item.series?.name ?? ""}`.toLowerCase().includes(word)),
    )
    .sort(filters.series ? inSeries : compare[filters.sort])
}

/** A series' name as most of its books spell it ("The Lamplight Cycle" over one book's "the lamplight cycle"); a tie goes to the earliest in the series. */
export function seriesName(books: LibraryItem[]): string {
  const counts = new Map<string, number>()
  for (const book of [...books].sort(inSeries)) if (book.series) counts.set(book.series.name, (counts.get(book.series.name) ?? 0) + 1)
  return [...counts].reduce((best, entry) => (entry[1] > best[1] ? entry : best), ["", 0])[0]
}

/** Two or more books of one series, shown as one. */
export interface SeriesBundle {
  // The series' key, as LibraryFilters.series takes it.
  key: string
  name: string
  // In the series' order.
  books: LibraryItem[]
}

/**
 * The books as the grid shows them: each series with two or more of them bundled into one, where its first
 * book in the order asked for would be; a book alone in its series stays a book.
 */
export function bundleSeries(items: LibraryItem[]): (LibraryItem | SeriesBundle)[] {
  const together = new Map<string, LibraryItem[]>()
  for (const item of items) if (item.series) together.set(item.series.key, [...(together.get(item.series.key) ?? []), item])
  const shown: (LibraryItem | SeriesBundle)[] = []
  for (const item of items) {
    const series = item.series
    const books = series ? (together.get(series.key) ?? []) : []
    if (!series || books.length < 2) shown.push(item)
    else if (books[0] === item) shown.push({ key: series.key, name: seriesName(books), books: [...books].sort(inSeries) })
  }
  return shown
}

export const isBundle = (entry: LibraryItem | SeriesBundle): entry is SeriesBundle => "books" in entry

/** The genres to choose from: every book's. */
export function libraryGenres(items: LibraryItem[]): string[] {
  const names = new Map<string, string>()
  for (const item of items) {
    for (const genre of item.genres) {
      const key = genreKey(genre)
      if (key && !names.has(key)) names.set(key, genre)
    }
  }
  return [...names.values()].sort((left, right) => left.localeCompare(right))
}

/** The books they're partway through, the most recently read first. */
export const continueReading = (items: LibraryItem[], limit = 6) =>
  items
    .filter((item) => item.entry?.status === "reading")
    .sort(compare.read)
    .slice(0, limit)

export const STATUS_LABELS: Record<ReadingStatus, string> = { want: "Want to read", reading: "Reading", finished: "Finished" }

export const percent = (fraction: number) => `${Math.round(Math.min(1, Math.max(0, fraction)) * 100)}%`

// A spreadsheet cell: quoted when it must be, and never read as a formula (a title can be anyone's words).
const csvCell = (value: string) => {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

/** Where each of their own books goes in an export (books/<title>.<epub|pdf|cbz>), each name once. */
export function libraryExportPaths(items: LibraryItem[]): Map<string, string> {
  const paths = new Map<string, string>()
  const taken = new Set<string>()
  for (const item of items) {
    if (!item.upload?.mine) continue
    const base = item.title.replace(/[\\/:*?"<>|]/g, " ").replace(/\s+/g, " ").trim().slice(0, 120) || "Untitled"
    let path = `books/${base}.${item.format}`
    for (let n = 2; taken.has(path.toLowerCase()); n += 1) path = `books/${base} (${n}).${item.format}`
    taken.add(path.toLowerCase())
    paths.set(item.key, path)
  }
  return paths
}

/** The Library as a spreadsheet (CSV): every book, what they keep about it, and where its file is in the export. */
export function libraryCsv(items: LibraryItem[], shelves: { id: string; name: string }[], files: Map<string, string> = new Map()): string {
  const shelfNames = new Map(shelves.map((shelf) => [shelf.id, shelf.name]))
  const rows = [
    ["Title", "Author", "Series", "Number", "Format", "From", "Status", "Progress", "Shelves", "Added", "Last read", "File"],
    ...items.map((item) => [
      item.title,
      item.author,
      item.series?.name ?? "",
      item.series?.index?.toString() ?? "",
      LIBRARY_FORMATS[item.format],
      item.label,
      item.entry?.status ? STATUS_LABELS[item.entry.status] : "",
      item.entry && item.entry.fraction > 0 ? percent(item.entry.fraction) : "",
      (item.entry?.shelfIds ?? []).flatMap((id) => shelfNames.get(id) ?? []).join("; "),
      item.addedAt.slice(0, 10),
      item.entry?.readAt?.slice(0, 10) ?? "",
      files.get(item.key) ?? "",
    ]),
  ]
  return rows.map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n"
}

/**
 * highlights.md for the export: each book's highlights, notes and bookmarks, in the order they were made,
 * or null when there are none.
 */
export function libraryMarksMarkdown(items: LibraryItem[]): string | null {
  const books = items.filter((item) => (item.entry?.marks.length ?? 0) > 0)
  if (books.length === 0) return null
  const quoted = (text: string) => text.split("\n").map((line) => `> ${line}`).join("\n")
  const sections = books.map((item) => {
    const marks = (item.entry?.marks ?? []).map((mark) => {
      const where = mark.chapter ? ` (${mark.chapter})` : ""
      if (mark.kind === "bookmark") return `- Bookmark${where}: “${mark.quote}…”`
      return [quoted(`“${mark.quote}”`) + where, ...(mark.note ? ["", mark.note] : [])].join("\n")
    })
    return [`## ${item.title}${item.author ? ` by ${item.author}` : ""}`, ...marks].join("\n\n")
  })
  return ["# Highlights", ...sections].join("\n\n") + "\n"
}
