"use client"

// The Library: every book a reader can read here, in one place. That's what the circle has published,
// the EPUBs, PDFs and comics they added (and the ones others shared with the circle), and the books by people
// they follow.
// - The tabs show the ones they're reading, want to read or have finished.
// - The filters narrow it by where a book is from, its format, its genre or a shelf of their own.
// - Two or more books of one series are bundled into one card, which opens to the series in its order.
// - The ⋯ beside each title opens the book's details (components/library/book-sheet.tsx).
// ?tab= picks a tab; ?from= (yours, circle, following) picks where books come from.

import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import FileSaver from "file-saver"
import JSZip from "jszip"
import { ArrowLeft, BookOpen, Download, Layers, Library, Lock, MoreHorizontal, Pencil, Plus, Search, SlidersHorizontal, Trash2, Upload } from "lucide-react"
import { BookCard, BookGrid } from "@/components/community/book-card"
import { EmptyNote, PageHeader } from "@/components/community/community-shell"
import { LibraryTabs } from "@/components/community/library-tabs"
import { uploadImage } from "@/components/community/image-upload"
import { UserAvatar } from "@/components/community/user-avatar"
import { EReader } from "@/components/e-reader"
import { BookSheet } from "@/components/library/book-sheet"
import { LibraryCover } from "@/components/library/library-cover"
import { useLibraryPlace } from "@/components/library/use-library-place"
import { PdfReader } from "@/components/pdf-reader"
import { PictureReader } from "@/components/picture-reader"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Progress } from "@/components/ui/progress"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { formatBytes } from "@/components/usage/format"
import { useCloudQuery } from "@/hooks/use-cloud-query"
import { getCommunity } from "@/lib/cloud/client"
import { formatRelativeTime } from "@/lib/community/text"
import { readCbz, readEpub } from "@/lib/epub-import"
import { addShelf, deleteShelf, getLibrary, renameShelf, SHELF_NAME_MAX, type LibraryEntryView, type ShelfView } from "@/lib/library"
import {
  bundleSeries,
  continueReading,
  filtered as isFiltered,
  filterLibrary,
  isBundle,
  LIBRARY_FORMATS,
  LIBRARY_SORTS,
  LIBRARY_TABS,
  libraryCsv,
  libraryExportPaths,
  libraryMarksMarkdown,
  libraryGenres,
  libraryItems,
  NO_FILTERS,
  seriesName,
  percent,
  STATUS_LABELS,
  type LibraryFilters,
  type LibraryFormatFilter,
  type LibraryItem,
  type LibrarySort,
  type LibraryTab,
  type SeriesBundle,
} from "@/lib/library-view"
import { notifyFailure, notifySuccess } from "@/lib/notify"
import { addOwnBook, listOwnBooks, OWN_BOOK_ACCEPT, ownBookFile, ownBookKind, ownBookText, rereadOwnBook, updateOwnBook, type OwnBookView } from "@/lib/own-books"
import { pdfDetails } from "@/lib/pdf-view"
import type { ReaderBook } from "@/lib/reader-book"
import { cn } from "@/lib/utils"

const SOURCES = { all: "Everything", circle: "The circle", yours: "Yours", following: "Following" } as const
type Source = keyof typeof SOURCES
const FROM: Record<string, Source> = { yours: "yours", circle: "circle", following: "following" }

const TAB_NAMES: Record<LibraryTab, string> = { all: "All books", reading: "Reading", want: "Want to read", finished: "Finished" }

// "the-hobbit_v2.pdf" → "the hobbit v2", for a book that doesn't say its own name.
const nameOf = (file: File) => file.name.replace(/\.[a-z0-9]{1,5}$/i, "").replace(/[_-]+/g, " ").trim() || "Untitled"

// What word processors write as a PDF's title when nobody gave it one.
const madeUpTitle = (title: string) => !title || /^(untitled|microsoft word - )|\.(docx?|pages|odt|rtf|txt|pdf|indd|tex)$/i.test(title)

// shortcut: an export is zipped in the browser's memory, so past this its books' files stay out (the list still comes); stream the zip if shelves grow past it.
const EXPORT_FILES_MAX = 1024 * 1024 * 1024

type Uploads = { books: OwnBookView[]; shared: OwnBookView[]; maxBytes: number; canTakeDown: boolean }
type Open = { item: LibraryItem; book: ReaderBook | null }
// A book on its way in: read in the browser, sent (`sent`, 0 to 1), then saved by the server.
type Adding = { name: string; size: number; step: "reading" | "sending" | "saving"; sent: number }

export default function LibraryPage() {
  return (
    <Suspense fallback={null}>
      <LibraryShelves />
    </Suspense>
  )
}

function LibraryShelves() {
  const params = useSearchParams()
  const tabParam = params.get("tab")
  const tab: LibraryTab = (LIBRARY_TABS as readonly string[]).includes(tabParam ?? "") ? (tabParam as LibraryTab) : "all"
  const [source, setSource] = useState<Source>(() => FROM[params.get("from") ?? ""] ?? (params.get("shelf") === "following" ? "following" : "all"))
  const [shelfId, setShelfId] = useState<string | null>(null)
  const [format, setFormat] = useState<LibraryFormatFilter>("any")
  const [genre, setGenre] = useState<string | null>(null)
  const [series, setSeries] = useState<string | null>(null)
  const [query, setQuery] = useState("")
  const [sort, setSort] = useState<LibrarySort>("added")
  const [filtersOpen, setFiltersOpen] = useState(false)

  const { data: works, error: worksError } = useCloudQuery(() => getCommunity().listLibrary(), [], { collections: ["published", "blocks", "users"] })
  const { data: sharedWithMe } = useCloudQuery(() => getCommunity().listSharedWithMe(), [], { collections: ["shares", "projects", "users", "blocks"] })
  const [uploads, setUploads] = useState<Uploads | null>(null)
  const [entries, setEntries] = useState<LibraryEntryView[] | null>(null)
  const [shelves, setShelves] = useState<ShelfView[]>([])
  const [problem, setProblem] = useState<string | null>(null)

  const [adding, setAdding] = useState<Adding | null>(null)
  const [exporting, setExporting] = useState(false)
  const [opening, setOpening] = useState<string | null>(null)
  const [open, setOpen] = useState<Open | null>(null)
  const [details, setDetails] = useState<LibraryItem | null>(null)
  const [naming, setNaming] = useState<{ shelf: ShelfView | null; name: string } | null>(null)
  const [deleting, setDeleting] = useState<ShelfView | null>(null)
  const input = useRef<HTMLInputElement>(null)

  // Counted up to ask for the reader's entries again, once where they got to in a book is saved.
  const [reloads, setReloads] = useState(0)
  useEffect(() => {
    getLibrary()
      .then((reply) => {
        setEntries(reply.entries)
        setShelves(reply.shelves)
      })
      .catch((error: unknown) => setProblem(error instanceof Error ? error.message : "Your Library couldn’t be opened. Try again in a moment."))
  }, [reloads])

  useEffect(() => {
    listOwnBooks()
      .then(setUploads)
      .catch((error: unknown) => setProblem(error instanceof Error ? error.message : "Your books couldn’t be listed. Try again in a moment."))
  }, [])

  const items = useMemo(
    () => libraryItems({ works: works ?? [], books: uploads?.books ?? [], shared: uploads?.shared ?? [], entries: entries ?? [] }),
    [entries, uploads, works],
  )
  const filters: LibraryFilters = { tab, source: source === "following" ? "all" : source, shelfId, format, genre, series, query, sort }
  const shown = filterLibrary(items, filters)
  const genres = useMemo(() => libraryGenres(items), [items])
  const continuing = continueReading(items)
  const narrowed = isFiltered(filters)
  const counts = {
    reading: items.filter((item) => item.entry?.status === "reading").length,
    want: items.filter((item) => item.entry?.status === "want").length,
  }
  const shelf = shelves.find((entry) => entry.id === shelfId) ?? null
  const ready = works !== undefined && uploads !== null && entries !== null

  const clearFilters = () => {
    setSource(NO_FILTERS.source)
    setShelfId(NO_FILTERS.shelfId)
    setFormat(NO_FILTERS.format)
    setGenre(NO_FILTERS.genre)
    setSeries(NO_FILTERS.series)
    setQuery(NO_FILTERS.query)
  }

  const putEntry = (entry: LibraryEntryView) => setEntries((current) => [...(current ?? []).filter((row) => row.book !== entry.book), entry])
  const putUpload = (book: OwnBookView) =>
    setUploads((current) =>
      current
        ? book.mine
          ? { ...current, books: current.books.map((row) => (row.id === book.id ? book : row)) }
          : { ...current, shared: book.shared ? current.shared.map((row) => (row.id === book.id ? book : row)) : current.shared.filter((row) => row.id !== book.id) }
        : current,
    )

  const add = async (file: File) => {
    const kind = ownBookKind(file)
    if (!kind) return notifyFailure(null, "Choose an EPUB, a PDF or a comic (CBZ).")
    const maxBytes = uploads?.maxBytes ?? 0
    if (maxBytes > 0 && file.size > maxBytes) return notifyFailure(null, `${file.name} is ${formatBytes(file.size)}. This circle takes books up to ${formatBytes(maxBytes)}.`)
    setAdding({ name: file.name, size: file.size, step: "reading", sent: 0 })
    try {
      let made: Parameters<typeof addOwnBook>[1]
      let cover: Blob | null = null
      if (kind !== "pdf") {
        const { cover: found, ...text } = await (kind === "cbz" ? readCbz : readEpub)(file, nameOf(file))
        cover = found
        made = { text }
      } else {
        const pdf = await pdfDetails(file).catch(() => {
          throw new Error("That PDF couldn’t be opened. It may be damaged, or locked with a password.")
        })
        made = { title: madeUpTitle(pdf.title) ? nameOf(file) : pdf.title, author: pdf.author }
      }
      setAdding((current) => current && { ...current, step: "sending" })
      let book = await addOwnBook(file, made, (sent) =>
        // A whole percent at a time; once it has all gone, the server is saving it.
        setAdding((current) => (current && Math.floor(sent * 100) !== Math.floor(current.sent * 100) ? { ...current, sent, step: sent >= 1 ? "saving" : "sending" } : current)),
      )
      setAdding((current) => current && { ...current, step: "saving" })
      // The EPUB's own cover, or a comic's first page, if it has one; the book is there either way.
      if (cover) {
        const coverId = await uploadImage(new File([cover], "cover", { type: cover.type }), "cover").catch(() => null)
        if (coverId) book = await updateOwnBook(book.id, { coverId }).catch(() => book)
      }
      setUploads((current) => (current ? { ...current, books: [book, ...current.books] } : current))
      notifySuccess(`${book.title} is in your Library. Only you can see it.`)
    } catch (error) {
      notifyFailure(error, `Couldn’t add ${file.name}. Try again.`)
    } finally {
      setAdding(null)
    }
  }

  // Library.zip: library.csv lists every book with what they keep about it, highlights.md their highlights,
  // notes and bookmarks, and books/ holds the files they added.
  const exportLibrary = async () => {
    setExporting(true)
    try {
      const zip = new JSZip()
      const paths = libraryExportPaths(items)
      const bytes = items.reduce((sum, item) => sum + (paths.has(item.key) ? (item.upload?.bytes ?? 0) : 0), 0)
      const withFiles = bytes <= EXPORT_FILES_MAX
      for (const item of withFiles ? items : []) {
        const path = paths.get(item.key)
        if (path) zip.file(path, await ownBookFile(item.id))
      }
      zip.file("library.csv", libraryCsv(items, shelves, withFiles ? paths : new Map()))
      const highlights = libraryMarksMarkdown(items)
      if (highlights) zip.file("highlights.md", highlights)
      FileSaver.saveAs(await zip.generateAsync({ type: "blob" }), "Library.zip")
      if (withFiles) notifySuccess(`Your Library is exported: ${items.length === 1 ? "1 book" : `${items.length} books`} in library.csv${paths.size > 0 ? `, and the ${paths.size === 1 ? "file" : `${paths.size} files`} you added` : ""}.`)
      else notifySuccess(`Your Library is exported to library.csv. The books you added come to ${formatBytes(bytes)}, more than a browser can zip at once, so their files stayed out.`)
    } catch (error) {
      notifyFailure(error, "Your Library couldn’t be exported. Try again.")
    } finally {
      setExporting(false)
    }
  }

  // A book they added before Ascrivia kept pictures is read again from its file, once, so its pictures show;
  // if that can't be done now, it opens as it was and is tried again next time.
  const withPictures = async (item: LibraryItem, book: ReaderBook): Promise<ReaderBook> => {
    try {
      const { cover: _cover, ...text } = await (item.format === "cbz" ? readCbz : readEpub)(new Blob([await ownBookFile(item.id)]), item.title)
      await rereadOwnBook(item.id, text)
      return (await ownBookText(item.id)).book
    } catch (error) {
      console.warn("Couldn't read the book's pictures again:", error)
      return book
    }
  }

  // A published book opens on its own page; an upload opens here.
  const read = async (item: LibraryItem) => {
    if (!item.upload) return
    if (item.format === "pdf") return setOpen({ item, book: null })
    setOpening(item.key)
    try {
      const { book, stale } = await ownBookText(item.id)
      setOpen({ item, book: stale ? await withPictures(item, book) : book })
    } catch (error) {
      notifyFailure(error, `Couldn’t open ${item.title}. Try again.`)
    } finally {
      setOpening(null)
    }
  }

  const place = useLibraryPlace(open?.item.key ?? null)
  const closeReader = () => {
    setOpen(null)
    // Where they got to shows on the card once the last page turn is saved.
    void place.flush().then(() => setReloads((count) => count + 1))
  }
  const pdfId = open && !open.book ? open.item.id : null
  const loadPdf = useCallback(() => ownBookFile(pdfId ?? ""), [pdfId])

  const saveShelfName = async () => {
    if (!naming) return
    try {
      const saved = naming.shelf ? await renameShelf(naming.shelf.id, naming.name) : await addShelf(naming.name)
      setShelves((current) => [...current.filter((entry) => entry.id !== saved.id), saved].sort((left, right) => left.name.localeCompare(right.name)))
      setNaming(null)
    } catch (error) {
      notifyFailure(error, "That shelf couldn’t be saved. Try again.")
    }
  }

  const removeShelf = async (target: ShelfView) => {
    try {
      await deleteShelf(target.id)
      setShelves((current) => current.filter((entry) => entry.id !== target.id))
      setEntries((current) => (current ?? []).map((entry) => ({ ...entry, shelfIds: entry.shelfIds.filter((id) => id !== target.id) })))
      if (shelfId === target.id) setShelfId(null)
    } catch (error) {
      notifyFailure(error, `Couldn’t delete ${target.name}. Try again.`)
    }
  }

  const seriesHeading = series ? seriesName(items.filter((item) => item.series?.key === series)) || null : null
  const heading = seriesHeading ?? shelf?.name ?? TAB_NAMES[tab]

  return (
    <div>
      <PageHeader
        title="Library"
        description="Every book you can read here, in one place: what the circle has published and your own EPUBs, PDFs and comics."
        actions={
          <>
            <Button variant="outline" disabled={!ready || exporting} onClick={() => void exportLibrary()}>
              <Download />
              {exporting ? "Exporting…" : "Export"}
            </Button>
            <Button disabled={adding !== null || uploads === null} onClick={() => input.current?.click()}>
              <Upload />
              {adding ? "Adding…" : "Add a book"}
            </Button>
          </>
        }
      />
      <input
        ref={input}
        type="file"
        accept={OWN_BOOK_ACCEPT}
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ""
          if (file) void add(file)
        }}
      />
      {adding ? <AddingBook adding={adding} /> : null}
      <LibraryTabs active={tab} counts={counts} sharedCount={sharedWithMe?.length} />

      <div className="mb-6 space-y-3">
        <div className="flex gap-2">
          <label className="relative min-w-0 flex-1">
            <span className="sr-only">Search your Library</span>
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input className="h-11 rounded-xl bg-card pl-10" type="search" placeholder="Search your Library" value={query} onChange={(event) => setQuery(event.target.value)} />
          </label>
          <Button variant="outline" className="h-11 sm:hidden" aria-expanded={filtersOpen} onClick={() => setFiltersOpen(!filtersOpen)}>
            <SlidersHorizontal />
            Filter
          </Button>
        </div>
        <div className={cn("flex-wrap items-center gap-2", filtersOpen ? "flex" : "hidden sm:flex")}>
          <div className="inline-flex flex-wrap gap-1 rounded-xl bg-overlay/[0.06] p-1" role="group" aria-label="Where books come from">
            {(Object.keys(SOURCES) as Source[]).map((entry) => (
              <button
                key={entry}
                type="button"
                aria-pressed={source === entry}
                onClick={() => setSource(entry)}
                className={cn(
                  "min-h-10 rounded-[9px] px-3 text-sm",
                  source === entry ? "bg-card font-semibold shadow-[0_1px_2px_rgb(60_40_20/0.18)]" : "font-medium text-muted-foreground hover:text-foreground",
                )}
              >
                {SOURCES[entry]}
              </button>
            ))}
          </div>
          {source === "following" ? null : (
            <>
              <Choice label="Format" value={format} onChange={(value) => setFormat(value as LibraryFormatFilter)} options={LIBRARY_FORMATS} />
              <Choice
                label="Genre"
                value={genre ?? "any"}
                onChange={(value) => setGenre(value === "any" ? null : value)}
                options={{ any: "Any", ...Object.fromEntries(genres.map((name) => [name, name])) }}
              />
              <Choice label="Sort" value={sort} onChange={(value) => setSort(value as LibrarySort)} options={LIBRARY_SORTS} />
            </>
          )}
        </div>
      </div>

      {source === "following" ? (
        <FollowingShelf />
      ) : (
        <>
          {tab === "all" && !narrowed && continuing.length > 0 ? (
            <section className="mb-8" aria-labelledby="continue-reading">
              <h2 id="continue-reading" className="mb-3 font-serif text-xl">
                Continue reading
              </h2>
              <div className="-mx-1 flex gap-3 overflow-x-auto px-1 pb-2 [scrollbar-width:thin]">
                {continuing.map((item) => (
                  <ContinueCard key={item.key} item={item} onRead={() => void read(item)} />
                ))}
              </div>
            </section>
          ) : null}

          <section className="mb-8" aria-labelledby="your-shelves">
            <h2 id="your-shelves" className="mb-1 font-serif text-xl">
              Your shelves
            </h2>
            <p className="mb-3 text-[13px] text-muted-foreground">Sort any book onto shelves of your own, from the ⋯ beside its title. Only you see them.</p>
            <div className="flex flex-wrap gap-2">
              {shelves.map((entry) => {
                const on = shelfId === entry.id
                const count = (entries ?? []).filter((row) => row.shelfIds.includes(entry.id)).length
                return (
                  <button
                    key={entry.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setShelfId(on ? null : entry.id)}
                    className={cn(
                      "inline-flex min-h-10 items-center gap-2 rounded-full px-3.5 text-sm",
                      on ? "bg-foreground font-semibold text-background" : "bg-card font-medium shadow-[inset_0_0_0_1px_hsl(var(--border))] hover:bg-secondary",
                    )}
                  >
                    {entry.name}
                    <span className={cn("text-[13px]", on ? "text-background/75" : "text-muted-foreground")}>{count}</span>
                  </button>
                )
              })}
              <button
                type="button"
                onClick={() => setNaming({ shelf: null, name: "" })}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-full px-3.5 text-sm font-medium text-primary shadow-[inset_0_0_0_1px_hsl(var(--border))] hover:bg-secondary"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                New shelf
              </button>
            </div>
          </section>

          <div className="mb-4 flex flex-wrap items-baseline gap-x-3 gap-y-1">
            {series ? (
              <Button variant="ghost" size="sm" className="-ml-2 self-center" onClick={() => setSeries(null)} aria-label="Back to all your books">
                <ArrowLeft />
              </Button>
            ) : null}
            <h2 className="font-serif text-xl">{heading}</h2>
            {ready ? <span className="text-sm text-muted-foreground">{shown.length === 1 ? "1 book" : `${shown.length.toLocaleString()} books`}</span> : null}
            {shelf ? (
              <span className="flex gap-1">
                <Button variant="ghost" size="sm" onClick={() => setNaming({ shelf, name: shelf.name })}>
                  <Pencil />
                  Rename
                </Button>
                <Button variant="ghost" size="sm" className="text-destructive-text" onClick={() => setDeleting(shelf)}>
                  <Trash2 />
                  Delete shelf
                </Button>
              </span>
            ) : null}
            {narrowed ? (
              <button type="button" className="ml-auto min-h-10 text-sm font-medium text-primary underline-offset-2 hover:underline" onClick={clearFilters}>
                Clear filters
              </button>
            ) : null}
          </div>

          {problem || worksError ? (
            <p className="text-sm text-destructive-text">{problem ?? worksError?.message}</p>
          ) : !ready ? null : shown.length === 0 ? (
            <EmptyNote icon={<Library className="h-6 w-6" />} title={narrowed ? "Nothing here matches" : `Nothing under ${heading} yet`}>
              {narrowed
                ? "Clear the filters to see everything."
                : tab === "reading"
                  ? "Open any book and it shows here while you’re partway through."
                  : tab === "want"
                    ? "Mark a book Want to read from the ⋯ beside its title, and it waits for you here."
                    : "Books you reach the end of show here."}
            </EmptyNote>
          ) : (
            <BookGrid>
              {(series ? shown : bundleSeries(shown)).map((entry) =>
                isBundle(entry) ? (
                  <SeriesCard key={`series:${entry.key}`} bundle={entry} onOpen={() => setSeries(entry.key)} />
                ) : (
                  <LibraryCard key={entry.key} item={entry} numbered={series !== null} opening={opening === entry.key} onRead={() => void read(entry)} onDetails={() => setDetails(entry)} />
                ),
              )}
            </BookGrid>
          )}
        </>
      )}

      <BookSheet
        item={details}
        shelves={shelves}
        canTakeDown={uploads?.canTakeDown ?? false}
        onClose={() => setDetails(null)}
        onRead={(item) => void read(item)}
        onSaved={(_, change) => {
          if (change.entry) putEntry(change.entry)
          if (change.upload) putUpload(change.upload)
        }}
        onRemoved={(item) => {
          setUploads((current) => (current ? { ...current, books: current.books.filter((row) => row.id !== item.id) } : current))
          setEntries((current) => (current ?? []).filter((row) => row.book !== item.key))
        }}
        onShelfAdded={(added) => setShelves((current) => [...current, added].sort((left, right) => left.name.localeCompare(right.name)))}
      />

      <Dialog open={naming !== null} onOpenChange={(isOpen) => !isOpen && setNaming(null)}>
        <DialogContent className="sm:max-w-md">
          <form
            className="space-y-5"
            onSubmit={(event) => {
              event.preventDefault()
              void saveShelfName()
            }}
          >
            <DialogHeader>
              <DialogTitle>{naming?.shelf ? "Rename the shelf" : "A new shelf"}</DialogTitle>
              <DialogDescription>Only you see your shelves. A book can be on as many as you like.</DialogDescription>
            </DialogHeader>
            <Input
              aria-label="Shelf name"
              autoFocus
              maxLength={SHELF_NAME_MAX}
              placeholder="Research for book 2"
              value={naming?.name ?? ""}
              onChange={(event) => setNaming((current) => (current ? { ...current, name: event.target.value } : current))}
            />
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setNaming(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={!naming?.name.trim()}>
                {naming?.shelf ? "Rename" : "Make the shelf"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <AlertDialog open={deleting !== null} onOpenChange={(isOpen) => !isOpen && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {deleting?.name}?</AlertDialogTitle>
            <AlertDialogDescription>The shelf goes. Its books stay in your Library, and on any other shelves they’re on.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => {
                if (deleting) void removeShelf(deleting)
                setDeleting(null)
              }}
            >
              Delete shelf
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {open?.book?.layout === "pictures" ? <PictureReader book={open.book} progressKey={open.item.key} library={place} onClose={closeReader} /> : null}
      {open?.book && open.book.layout !== "pictures" ? <EReader book={open.book} progressKey={open.item.key} library={place} onClose={closeReader} /> : null}
      {open && !open.book ? <PdfReader title={open.item.title} load={loadPdf} progressKey={open.item.key} library={place} onClose={closeReader} /> : null}
    </div>
  )
}

function Choice({ label, value, options, onChange }: { label: string; value: string; options: Record<string, string>; onChange: (value: string) => void }) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className="h-11 w-auto min-w-36 gap-2 rounded-xl bg-card" aria-label={label}>
        <span className="text-muted-foreground">{label}</span>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {Object.entries(options).map(([key, name]) => (
          <SelectItem key={key} value={key}>
            {name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

/** A book on its way into the Library: what's happening, and how much of it has been sent. */
function AddingBook({ adding }: { adding: Adding }) {
  const sent = Math.floor(adding.sent * 100)
  const doing =
    adding.step === "reading" ? "Reading the book…" : adding.step === "sending" ? `Uploading · ${sent}% of ${formatBytes(adding.size)}` : "Saving it to your Library…"
  return (
    <div role="status" className="mb-6 rounded-xl border border-border/70 bg-card p-4">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-sm">
        <span className="min-w-0 truncate font-medium">{adding.name}</span>
        <span className="text-muted-foreground">{doing}</span>
      </div>
      <Progress
        value={adding.step === "saving" ? 100 : adding.step === "sending" ? sent : 0}
        aria-label={`Adding ${adding.name}`}
        className={cn("h-1.5 bg-overlay/[0.08]", adding.step === "saving" && "animate-pulse")}
      />
    </div>
  )
}

// Opening a published book from here goes straight to the reader on its page.
const readHref = (item: LibraryItem) => (item.href ? `${item.href}?read=1` : null)

function ContinueCard({ item, onRead }: { item: LibraryItem; onRead: () => void }) {
  const fraction = item.entry?.fraction ?? 0
  const body = (
    <>
      <LibraryCover item={item} className="w-14 shrink-0" />
      <span className="min-w-0 flex-1">
        <span className="line-clamp-2 text-[15px] font-semibold leading-snug">{item.title}</span>
        <span className="mt-0.5 block text-[13px] text-muted-foreground">
          {percent(fraction)}
          {item.entry?.readAt ? ` · read ${formatRelativeTime(item.entry.readAt)}` : ""}
        </span>
        <span className="mt-2 block h-1 overflow-hidden rounded-full bg-overlay/[0.08]" aria-hidden="true">
          <span className="block h-full rounded-full bg-primary" style={{ width: percent(fraction) }} />
        </span>
      </span>
    </>
  )
  const className = "flex w-72 shrink-0 items-center gap-3 rounded-xl bg-card p-3 text-left shadow-[inset_0_0_0_1px_hsl(var(--border))] hover:bg-secondary"
  const href = readHref(item)
  return href ? (
    <Link href={href} className={className}>
      {body}
    </Link>
  ) : (
    <button type="button" className={className} onClick={onRead}>
      {body}
    </button>
  )
}

// Two or more books of one series as one: their covers stacked, the series' name, and how many there are.
function SeriesCard({ bundle, onOpen }: { bundle: SeriesBundle; onOpen: () => void }) {
  const [first, ...rest] = bundle.books
  const authors = [...new Set(bundle.books.map((book) => book.author).filter(Boolean))]
  const finished = bundle.books.filter((book) => book.entry?.status === "finished").length
  return (
    <div className="group min-w-0">
      <button
        type="button"
        onClick={onOpen}
        aria-label={`${bundle.name}: a series of ${bundle.books.length} books`}
        className="block w-full min-w-0 rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4"
      >
        {/* As tall as a single cover (2:3): the front one is 90% wide, so the rest of its height is room for the two behind. */}
        <span className="relative block pr-[10%] pt-[15%] transition-transform group-hover:-translate-y-1">
          {rest
            .slice(0, 2)
            .reverse()
            .map((book, at, behind) => (
              <span key={book.key} className={cn("absolute w-[90%] brightness-[0.92]", at === behind.length - 1 ? "left-[5%] top-[7.5%]" : "left-[10%] top-0")} aria-hidden="true">
                <LibraryCover item={book} />
              </span>
            ))}
          <LibraryCover item={first} className="relative" />
        </span>
        <span className="mt-3 line-clamp-2 block break-words text-[15px] font-semibold leading-snug">{bundle.name}</span>
        <span className="block truncate text-xs text-muted-foreground">{authors.join(", ")}</span>
      </button>
      <p className="mt-1 flex items-center gap-1 truncate text-xs text-muted-foreground">
        <Layers className="h-3 w-3 shrink-0" aria-hidden="true" />
        {bundle.books.length} books{finished > 0 ? ` · ${finished} finished` : ""}
      </p>
    </div>
  )
}

function LibraryCard({ item, numbered = false, opening, onRead, onDetails }: { item: LibraryItem; numbered?: boolean; opening: boolean; onRead: () => void; onDetails: () => void }) {
  const status = item.entry?.status ?? null
  const fraction = item.entry?.fraction ?? 0
  const cover = (
    <span className="relative block">
      <LibraryCover item={item} className="transition-transform group-hover:-translate-y-1" />
      {opening ? <span className="absolute inset-0 flex items-center justify-center bg-black/35 text-sm font-semibold text-white">Opening…</span> : null}
    </span>
  )
  const text = (
    <>
      <span className="line-clamp-2 block break-words text-[15px] font-semibold leading-snug">{item.title}</span>
      <span className="block truncate text-xs text-muted-foreground">{item.author}</span>
    </>
  )
  const linkClass = "block w-full min-w-0 rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4"
  // The cover and the words under it open the book; the ⋯ sits beside the title, off the cover's own lettering.
  const open = (children: ReactNode, className: string, focusable: boolean) =>
    item.href ? (
      <Link href={item.href} className={className} tabIndex={focusable ? undefined : -1} aria-hidden={focusable ? undefined : true}>
        {children}
      </Link>
    ) : (
      <button type="button" className={className} onClick={onRead} aria-label={`Read ${item.title}`} tabIndex={focusable ? undefined : -1} aria-hidden={focusable ? undefined : true}>
        {children}
      </button>
    )
  return (
    <div className="group min-w-0">
      {open(
        <>
          {cover}
          {item.href ? <span className="sr-only">{item.title}</span> : null}
        </>,
        linkClass,
        true,
      )}
      <div className="mt-3 flex items-start gap-1">
        {open(text, cn(linkClass, "flex-1"), false)}
        <button
          type="button"
          onClick={onDetails}
          aria-label={`${item.title}: your reading, shelves${item.upload?.mine ? " and details" : ""}`}
          className="-mr-2 -mt-1.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <MoreHorizontal className="h-4 w-4" />
        </button>
      </div>
      {status === "reading" ? (
        <span className="mt-1.5 block h-1 overflow-hidden rounded-full bg-overlay/[0.08]" aria-hidden="true">
          <span className="block h-full rounded-full bg-primary" style={{ width: percent(fraction) }} />
        </span>
      ) : null}
      <p className="mt-1 flex items-center gap-1 truncate text-xs text-muted-foreground">
        {item.format !== "book" ? <span className="rounded-sm bg-overlay/[0.08] px-1 text-[10px] font-bold uppercase tracking-wide">{item.format}</span> : null}
        {item.private ? <Lock className="h-3 w-3 shrink-0" aria-label="Only you can see it" /> : null}
        {numbered && item.series?.index != null ? `Book ${item.series.index} · ` : ""}
        {item.label}
      </p>
      {status ? (
        <p className={cn("mt-0.5 text-xs font-semibold", status === "finished" ? "text-success-text" : "text-primary")}>
          {STATUS_LABELS[status]}
          {status === "reading" ? ` · ${percent(fraction)}` : ""}
        </p>
      ) : null}
    </div>
  )
}

// Books the reader follows, and books by writers they follow, newest chapter first.
function FollowingShelf() {
  const { data, error } = useCloudQuery(() => getCommunity().listFollowedBooks(), [], { collections: ["follows", "published", "users", "blocks"] })
  if (error) return <p className="text-sm text-destructive-text">{error.message}</p>
  if (!data) return null
  if (data.works.length === 0 && data.writers.length === 0) {
    return (
      <EmptyNote icon={<BookOpen className="h-6 w-6" />} title="Nothing followed yet">
        Follow a book from its page, or a writer from theirs, and their new chapters show up here.
      </EmptyNote>
    )
  }
  return (
    <div className="space-y-8">
      {data.writers.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="mr-1 text-sm text-muted-foreground">Writers you follow</span>
          {data.writers.map((writer) => (
            <Link
              key={writer.id}
              href={`/u/${writer.handle}`}
              className="inline-flex min-h-11 items-center gap-2 rounded-full py-1 pl-1 pr-3 text-sm font-medium shadow-[inset_0_0_0_1px_hsl(var(--border))] hover:bg-secondary"
            >
              <UserAvatar user={writer} size="xs" />
              {writer.displayName}
            </Link>
          ))}
        </div>
      ) : null}
      {data.works.length === 0 ? (
        <p className="text-sm text-muted-foreground">The writers you follow haven’t published anything you can read yet.</p>
      ) : (
        <BookGrid>
          {data.works.map((work) => (
            <BookCard
              key={work.id}
              work={work}
              note={work.newChapters.length > 0 ? `New: ${work.newChapters[0].title} · ${formatRelativeTime(work.newChapters[0].at)}` : undefined}
            />
          ))}
        </BookGrid>
      )}
    </div>
  )
}
