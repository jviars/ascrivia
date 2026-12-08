// The Library page's one list of books (app/(site)/(app)/(community)/library): what the circle has
// published, the classics, the EPUBs and PDFs the reader added and the ones others shared, each with what
// the reader keeps about it (lib/library.ts), and the filters and sorts the page offers. No React here,
// so scripts/library-check.ts can try it.

import { CLASSICS_GENRE, type ClassicSummary } from "./classics/catalog"
import type { WorkSummary } from "./community/api"
import { genreKey } from "./community/genres"
import { bookKey, type BookKind, type LibraryEntryView, type ReadingStatus } from "./library"
import type { OwnBookView } from "./own-books"

// Where a book comes from, as the source filter offers it.
export type LibrarySource = "circle" | "classic" | "yours"
// "book" is one Ascrivia's reader opens as text: a published book or a classic.
export type LibraryFormat = "book" | "epub" | "pdf"

export interface LibraryItem {
  key: string
  kind: BookKind
  id: string
  title: string
  author: string
  source: LibrarySource
  format: LibraryFormat
  genres: string[]
  // When it came to the Library: published, added, shared. Classics have always been here ("").
  addedAt: string
  // Its own page, for a published book or a classic; an upload opens in place.
  href: string | null
  // Where it's from, as its card says: "Published here", "Classic", "Only you", "Shared by Theo".
  label: string
  private: boolean
  work?: WorkSummary
  classic?: ClassicSummary
  upload?: OwnBookView
  entry: LibraryEntryView | null
}

const firstName = (name: string | null) => (name ?? "").trim().split(/\s+/)[0] || "someone"

export function libraryItems(input: {
  works: WorkSummary[]
  classics: ClassicSummary[]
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
        addedAt: work.publishedAt,
        href: `/books/${work.id}`,
        label: "Published here",
        private: false,
        work,
      }),
    ),
    ...input.books.map(upload),
    ...input.shared.map(upload),
    ...input.classics.map((classic) =>
      withEntry({
        key: bookKey("classic", classic.id),
        kind: "classic",
        id: classic.id,
        title: classic.title,
        author: classic.author,
        source: "classic",
        format: "book",
        genres: classic.genres,
        addedAt: "",
        href: `/classics/${classic.id}`,
        label: "Classic",
        private: false,
        classic,
      }),
    ),
  ]
}

export const LIBRARY_TABS = ["all", "reading", "want", "finished"] as const
export type LibraryTab = (typeof LIBRARY_TABS)[number]
export const LIBRARY_SORTS = { added: "Recently added", read: "Recently read", title: "Title", author: "Author" } as const
export type LibrarySort = keyof typeof LIBRARY_SORTS
export const LIBRARY_FORMATS = { any: "Any", book: "Read in Ascrivia", epub: "EPUB", pdf: "PDF" } as const
export type LibraryFormatFilter = keyof typeof LIBRARY_FORMATS

export interface LibraryFilters {
  tab: LibraryTab
  source: LibrarySource | "all"
  shelfId: string | null
  format: LibraryFormatFilter
  genre: string | null
  query: string
  sort: LibrarySort
}

export const NO_FILTERS: Omit<LibraryFilters, "tab" | "sort"> = { source: "all", shelfId: null, format: "any", genre: null, query: "" }

export const filtered = (filters: LibraryFilters) =>
  filters.source !== "all" || filters.shelfId !== null || filters.format !== "any" || filters.genre !== null || filters.query.trim() !== ""

// "The Time Machine" sorts under T for Time.
const sortTitle = (title: string) => title.replace(/^(the|a|an)\s+/i, "")

const compare: Record<LibrarySort, (left: LibraryItem, right: LibraryItem) => number> = {
  added: (left, right) => right.addedAt.localeCompare(left.addedAt),
  read: (left, right) => (right.entry?.readAt ?? "").localeCompare(left.entry?.readAt ?? "") || right.addedAt.localeCompare(left.addedAt),
  title: (left, right) => sortTitle(left.title).localeCompare(sortTitle(right.title)),
  author: (left, right) => left.author.localeCompare(right.author) || sortTitle(left.title).localeCompare(sortTitle(right.title)),
}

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
        words.every((word) => `${item.title} ${item.author}`.toLowerCase().includes(word)),
    )
    .sort(compare[filters.sort])
}

/** The genres to choose from: every book's, but not "Classics", which the source filter covers. */
export function libraryGenres(items: LibraryItem[]): string[] {
  const names = new Map<string, string>()
  const skip = genreKey(CLASSICS_GENRE)
  for (const item of items) {
    for (const genre of item.genres) {
      const key = genreKey(genre)
      if (key && key !== skip && !names.has(key)) names.set(key, genre)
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
