// Checks what readers keep about the Library's books (lib/server/library.ts), without a database: marking a
// book, only books they can open, how far they read making it one they're reading or have finished, their
// shelves, and nothing of it reaching anyone else.
// Run with `npm run test:library`.

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { createMemoryDb } from "../lib/cloud/local-db"
import type { WorkSummary } from "../lib/community/api"
import { bundleSeries, continueReading, filterLibrary, isBundle, libraryCsv, libraryExportPaths, libraryGenres, libraryItems, libraryMarksMarkdown, NO_FILTERS, type LibraryFilters } from "../lib/library-view"
import type { OwnBookView } from "../lib/own-books"
import {
  addMark,
  addShelf,
  deleteShelf,
  editMark,
  forgetLibraryBook,
  libraryEntry,
  listLibrary,
  MAX_SHELVES,
  removeMark,
  renameShelf,
  saveLibraryPlace,
  setLibraryEntry,
} from "../lib/server/library"

const results: { name: string; error?: string }[] = []

async function test(name: string, run: () => void | Promise<void>) {
  try {
    await run()
    results.push({ name })
  } catch (error) {
    results.push({
      name,
      error: error instanceof Error ? (error.stack ?? error.message) : String(error),
    })
  }
}

// A published book everyone in the circle can open.
const BOOK = "work:wrk_open"

async function circle() {
  const db = createMemoryDb()
  await db.put("published", { id: "wrk_open", ownerId: "usr_cy", chapters: [] })
  let clock = Date.parse("2026-12-08T10:00:00.000Z")
  const now = () => new Date((clock += 1000))
  return {
    db,
    ada: { db, userId: "usr_ada", now },
    bo: { db, userId: "usr_bo", now },
  }
}

async function main() {
  await test("a reader marks books they can open, and only those", async () => {
    const { db, ada } = await circle()
    const entry = await setLibraryEntry(ada, { book: BOOK, status: "want" })
    assert.deepEqual([entry.book, entry.status, entry.fraction, entry.shelfIds], [BOOK, "want", 0, []])
    await assert.rejects(setLibraryEntry(ada, { book: "work:not-a-work", status: "want" }), /isn’t in the Library/)
    await assert.rejects(setLibraryEntry(ada, { book: "classic:emma", status: "want" }), /isn’t a book/, "the classics are gone")
    await assert.rejects(setLibraryEntry(ada, { book: "somewhere:else", status: "want" }), /isn’t a book/)
    await assert.rejects(setLibraryEntry(ada, { book: BOOK, status: "borrowed" }), /want to read, reading or finished/)

    await db.put("published", {
      id: "wrk_bo",
      ownerId: "usr_bo",
      chapters: [],
    })
    assert.equal((await setLibraryEntry(ada, { book: "work:wrk_bo", status: "want" })).status, "want")
    await db.put("blocks", {
      id: "usr_bo:usr_ada",
      blockerId: "usr_bo",
      blockedId: "usr_ada",
      createdAt: "",
    })
    await db.put("published", {
      id: "wrk_bo2",
      ownerId: "usr_bo",
      chapters: [],
    })
    await assert.rejects(setLibraryEntry(ada, { book: "work:wrk_bo2", status: "want" }), /isn’t in the Library/, "not a book by someone who blocked them")

    await db.put("ownBooks", {
      id: "book_bo",
      ownerId: "usr_bo",
      shared: false,
    })
    await assert.rejects(setLibraryEntry(ada, { book: "own:book_bo", status: "want" }), /isn’t in the Library/, "not someone's private upload")
    await db.put("ownBooks", {
      id: "book_cy",
      ownerId: "usr_cy",
      shared: true,
    })
    assert.equal((await setLibraryEntry(ada, { book: "own:book_cy", status: "want" })).status, "want")
  })

  await test("reading past the start makes it a book they're reading, and reaching the end one they've finished", async () => {
    const { ada } = await circle()
    const place = JSON.stringify({ chapterId: "c3", pageIndex: 2 })
    let entry = await saveLibraryPlace(ada, {
      book: BOOK,
      fraction: 0,
      place,
    })
    assert.equal(entry.status, null, "opening it isn't reading it")
    entry = await saveLibraryPlace(ada, {
      book: BOOK,
      fraction: 0.4213,
      place,
    })
    assert.deepEqual([entry.status, entry.fraction, entry.place], ["reading", 0.421, place])
    assert.ok(entry.readAt)
    entry = await saveLibraryPlace(ada, { book: BOOK, fraction: 1, place })
    assert.equal(entry.status, "finished")
    entry = await saveLibraryPlace(ada, {
      book: BOOK,
      fraction: 0.2,
      place,
    })
    assert.deepEqual([entry.status, entry.fraction], ["finished", 0.2], "going back to a favourite part keeps it finished")

    entry = await setLibraryEntry(ada, { book: BOOK, status: "want" })
    assert.deepEqual([entry.status, entry.fraction, entry.place], ["want", 0, null], "wanting to read it again starts it over")
    await assert.rejects(saveLibraryPlace(ada, { book: BOOK, fraction: "far", place }), /didn’t arrive/)
    await assert.rejects(
      saveLibraryPlace(ada, {
        book: BOOK,
        fraction: 0.5,
        place: "x".repeat(600),
      }),
      /didn’t arrive/,
    )
    assert.equal((await libraryEntry(ada, BOOK))?.status, "want")
    assert.equal(await libraryEntry(ada, "nonsense"), null)
  })

  await test("highlights and bookmarks are a reader's own, checked, and kept with the book", async () => {
    const { ada, bo } = await circle()
    let entry = await addMark(ada, { book: BOOK, kind: "highlight", chapterId: "c1", chapter: "One", quote: "  It was a   dark night. ", note: "Lovely" })
    assert.deepEqual(entry.marks.map((mark) => [mark.kind, mark.quote, mark.note, mark.chapter]), [["highlight", "It was a dark night.", "Lovely", "One"]])
    const highlight = entry.marks[0].id
    entry = await addMark(ada, { book: BOOK, kind: "bookmark", chapterId: "c2", chapter: "Two", quote: "The morning came" })
    const again = await addMark(ada, { book: BOOK, kind: "bookmark", chapterId: "c2", chapter: "Two", quote: "The morning came" })
    assert.equal(again.marks.length, 2, "a page bookmarked twice is one bookmark")
    entry = await editMark(ada, { book: BOOK, id: highlight, note: "Lovelier" })
    assert.equal(entry.marks[0].note, "Lovelier")
    entry = await removeMark(ada, { book: BOOK, id: highlight })
    assert.deepEqual(entry.marks.map((mark) => mark.kind), ["bookmark"])
    assert.deepEqual((await libraryEntry(ada, BOOK))?.marks.map((mark) => mark.quote), ["The morning came"], "kept with the book")
    assert.equal(await libraryEntry(bo, BOOK), null, "nobody else sees them")
    await assert.rejects(removeMark(bo, { book: BOOK, id: entry.marks[0].id }), /isn’t there/)
    await assert.rejects(addMark(ada, { book: BOOK, kind: "underline", chapterId: "c1", quote: "x" }), /highlight or a bookmark/)
    await assert.rejects(addMark(ada, { book: BOOK, kind: "highlight", chapterId: "c1", quote: "   " }), /Select the words/)
    await assert.rejects(addMark(ada, { book: BOOK, kind: "highlight", chapterId: "c1", quote: "x".repeat(301) }), /up to 300/)
    await assert.rejects(addMark(ada, { book: BOOK, kind: "highlight", chapterId: "c1", quote: "x", note: "y".repeat(2001) }), /up to 2000/)
    await assert.rejects(addMark(ada, { book: "work:not-a-work", kind: "highlight", chapterId: "c1", quote: "x" }), /isn’t in the Library/)
    // Kept with the place: saving a place keeps the marks.
    entry = await saveLibraryPlace(ada, { book: BOOK, fraction: 0.5, place: "{}" })
    assert.equal(entry.marks.length, 1)
  })

  await test("shelves are a reader's own: named once, renamed, and deleted without losing the books on them", async () => {
    const { db, ada, bo } = await circle()
    const research = await addShelf(ada, { name: "  Research   for book 2 " })
    assert.equal(research.name, "Research for book 2")
    await assert.rejects(addShelf(ada, { name: "research FOR book 2" }), /already have a shelf/)
    await assert.rejects(addShelf(ada, { name: " " }), /Give the shelf a name/)
    await assert.rejects(addShelf(ada, { name: "x".repeat(61) }), /up to 60/)
    const comfort = await addShelf(ada, { name: "Comfort reads" })
    const theirs = await addShelf(bo, { name: "Bo's shelf" })

    const entry = await setLibraryEntry(ada, {
      book: BOOK,
      shelfIds: [research.id, comfort.id, theirs.id, research.id, 7],
    })
    assert.deepEqual(entry.shelfIds.sort(), [research.id, comfort.id].sort(), "only their own shelves, once each")
    assert.equal(entry.status, null)

    assert.equal((await renameShelf(ada, { id: research.id, name: "Book two research" })).name, "Book two research")
    await assert.rejects(renameShelf(ada, { id: research.id, name: "Comfort Reads" }), /already have a shelf/)
    await assert.rejects(renameShelf(bo, { id: research.id, name: "Mine" }), /isn’t there/)
    await assert.rejects(deleteShelf(bo, { id: research.id }), /isn’t there/)

    await deleteShelf(ada, { id: research.id })
    const library = await listLibrary(ada)
    assert.deepEqual(
      library.shelves.map((shelf) => shelf.name),
      ["Comfort reads"],
    )
    assert.deepEqual(
      library.entries.map((row) => row.shelfIds),
      [[comfort.id]],
      "the book stays, on its other shelf",
    )

    await db.put("libraryEntries", { ...(await libraryEntry(ada, BOOK))!, id: "usr_ada:classic:emma", userId: "usr_ada", book: "classic:emma" })
    assert.equal((await listLibrary(ada)).entries.length, 1, "a classic marked before 0.1.5 isn't listed")

    const others = await listLibrary(bo)
    assert.deepEqual([others.entries, others.shelves.map((shelf) => shelf.name)], [[], ["Bo's shelf"]], "nothing of Ada's reaches Bo")
  })

  await test("a reader has only so many shelves", async () => {
    const { ada } = await circle()
    for (let index = 0; index < MAX_SHELVES; index += 1) await addShelf(ada, { name: `Shelf ${index}` })
    await assert.rejects(addShelf(ada, { name: "One more" }), /as many as fit/)
  })

  await test("a book that's gone comes off every reader's shelves", async () => {
    const { db, ada, bo } = await circle()
    await db.put("ownBooks", {
      id: "book_cy",
      ownerId: "usr_cy",
      shared: true,
    })
    await setLibraryEntry(ada, { book: "own:book_cy", status: "want" })
    await setLibraryEntry(bo, { book: "own:book_cy", status: "reading" })
    await setLibraryEntry(bo, { book: BOOK, status: "want" })
    await forgetLibraryBook(db, "own:book_cy")
    assert.deepEqual(
      (await db.find<{ id: string; book: string }>("libraryEntries", {})).map((entry) => entry.book),
      [BOOK],
    )
  })

  await test("the Library page lists every kind of book as one, and its filters and sorts find the right ones", () => {
    const work = {
      id: "wrk_1",
      title: "The Salt Orchard",
      author: { displayName: "Maya Okafor" },
      genres: ["Fantasy"],
      publishedAt: "2026-12-01T00:00:00.000Z",
      coverColor: "#2f6b4f",
      coverMediaId: null,
    } as unknown as WorkSummary
    const upload = (id: string, change: Partial<OwnBookView>): OwnBookView => ({
      id,
      title: id,
      author: "",
      format: "pdf",
      bytes: 1,
      words: 0,
      genres: [],
      series: null,
      seriesIndex: null,
      coverId: null,
      shared: false,
      sharedAt: null,
      createdAt: "2026-12-05T00:00:00.000Z",
      mine: true,
      ownerName: null,
      ...change,
    })
    const items = libraryItems({
      works: [work],
      books: [
        upload("book_mine", {
          title: "Bird by Bird",
          author: "Anne Lamott",
          format: "epub",
          genres: ["Craft"],
        }),
        upload("book_shared", {
          title: "A Packet",
          shared: true,
          sharedAt: "2026-12-06T00:00:00.000Z",
          createdAt: "2026-12-06T00:00:00.000Z",
        }),
      ],
      shared: [
        upload("book_theo", {
          title: "Instructions to Light-Keepers",
          mine: false,
          shared: true,
          ownerName: "Theo Lindqvist",
          sharedAt: "2026-12-07T00:00:00.000Z",
        }),
      ],
      entries: [
        {
          book: "work:wrk_1",
          status: "reading",
          shelfIds: ["shelf_a"],
          fraction: 0.6,
          place: null,
          readAt: "2026-12-07T09:00:00.000Z",
          marks: [],
        },
        {
          book: "own:book_mine",
          status: "reading",
          shelfIds: ["shelf_a"],
          fraction: 0.1,
          place: null,
          readAt: "2026-12-07T10:00:00.000Z",
          marks: [],
        },
      ],
    })
    const label = (key: string) => items.find((item) => item.key === key)?.label
    assert.deepEqual(
      [label("work:wrk_1"), label("own:book_mine"), label("own:book_shared"), label("own:book_theo")],
      ["Published here", "Only you", "Yours · shared with the circle", "Shared by Theo"],
    )
    const find = (change: Partial<LibraryFilters>) =>
      filterLibrary(items, {
        tab: "all",
        sort: "added",
        ...NO_FILTERS,
        ...change,
      }).map((item) => item.title)

    assert.deepEqual(find({}).slice(0, 4), ["Instructions to Light-Keepers", "A Packet", "Bird by Bird", "The Salt Orchard"], "newest first")
    assert.deepEqual(find({ tab: "reading", sort: "read" }), ["Bird by Bird", "The Salt Orchard"])
    assert.deepEqual(find({ source: "yours", sort: "title" }), ["Bird by Bird", "A Packet"], "titles sort without their article")
    assert.deepEqual(find({ source: "circle", format: "pdf" }), ["Instructions to Light-Keepers"], "others' shared uploads are the circle's")
    assert.deepEqual(
      find({ shelfId: "shelf_a", sort: "title" }),
      ["Bird by Bird", "The Salt Orchard"],
    )
    assert.deepEqual(
      find({ genre: "fantasies", query: "okafor salt" }),
      ["The Salt Orchard"],
      "genres match as the circle's genres do; every word searched for must be there",
    )
    assert.deepEqual(
      continueReading(items).map((item) => item.title),
      ["Bird by Bird", "The Salt Orchard"],
    )
    assert.deepEqual(libraryGenres(items), ["Craft", "Fantasy"])

    // Exported: every book in the list, their own files beside it, and a title never read as a formula.
    const paths = libraryExportPaths(items)
    assert.deepEqual([...paths.values()], ["books/Bird by Bird.epub", "books/A Packet.pdf"], "only the books they added")
    const twice = libraryExportPaths([items[1], { ...items[1], key: "own:again", title: "Bird/by:Bird" }])
    assert.deepEqual([...twice.values()], ["books/Bird by Bird.epub", "books/Bird by Bird (2).epub"])
    const csv = libraryCsv([...items, { ...items[3], key: "own:evil", title: '=HYPERLINK("x"), "y"' }], [{ id: "shelf_a", name: "Lamps" }], paths).split("\r\n")
    assert.equal(csv[0], "Title,Author,Series,Number,Format,From,Status,Progress,Shelves,Added,Last read,File")
    assert.equal(csv[2], "Bird by Bird,Anne Lamott,,,EPUB,Only you,Reading,10%,Lamps,2026-12-05,2026-12-07,books/Bird by Bird.epub")
    assert.equal(csv[5], `"'=HYPERLINK(""x""), ""y""",,,,PDF,Shared by Theo,,,,2026-12-07,,`)
    assert.equal(libraryMarksMarkdown(items), null, "no highlights.md without highlights")
    const mark = (kind: "highlight" | "bookmark", quote: string, note = "") => ({ id: quote, kind, chapterId: "c1", chapter: "One", quote, note, createdAt: "" })
    const marked = { ...items[1], entry: { ...items[1].entry!, marks: [mark("highlight", "Bird by bird.", "Her brother's homework.\nStill true."), mark("bookmark", "Short assignments")] } }
    assert.equal(
      libraryMarksMarkdown([items[0], marked]),
      "# Highlights\n\n## Bird by Bird by Anne Lamott\n\n> “Bird by bird.” (One)\n\nHer brother's homework.\nStill true.\n\n- Bookmark (One): “Short assignments…”\n",
    )
  })

  await test("books of one series are bundled into one, and open to the series in its order", () => {
    const book = (id: string, series: string | null, seriesIndex: number | null, createdAt: string): OwnBookView => ({
      id,
      title: id,
      author: "Isuna Hasekura",
      format: "epub",
      bytes: 1,
      words: 0,
      genres: [],
      series,
      seriesIndex,
      coverId: null,
      shared: false,
      sharedAt: null,
      createdAt,
      mine: true,
      ownerName: null,
    })
    const work = { id: "wrk_2", title: "Lamplight 1", author: { displayName: "Maya" }, genres: [], publishedAt: "2026-12-04T00:00:00.000Z", series: "Lamplight", seriesIndex: 1 } as unknown as WorkSummary
    const items = libraryItems({
      works: [work],
      books: [
        book("Volume 3", "Spice and Wolf", 3, "2026-12-07T00:00:00.000Z"),
        book("Alone", null, null, "2026-12-06T00:00:00.000Z"),
        book("Volume 1", " spice  and wolf ", 1, "2026-12-05T00:00:00.000Z"),
        book("Volume 2", "Spice and Wolf", 2, "2026-12-01T00:00:00.000Z"),
        book("Side Story", "Spice and Wolf", null, "2026-12-03T00:00:00.000Z"),
        book("Volume 2.5", "Spice and Wolf", 2.5, "2026-12-02T00:00:00.000Z"),
      ],
      shared: [],
      entries: [],
    })
    const shown = filterLibrary(items, { tab: "all", sort: "added", ...NO_FILTERS })
    const grid = bundleSeries(shown).map((entry) => (isBundle(entry) ? `${entry.name}: ${entry.books.map((item) => item.title).join(", ")}` : entry.title))
    assert.deepEqual(
      grid,
      ["Spice and Wolf: Volume 1, Volume 2, Volume 2.5, Volume 3, Side Story", "Alone", "Lamplight 1"],
      "a series where its newest book is, named as most of its books spell it, its books by number and the unnumbered last; one alone in its series stays a book",
    )
    assert.deepEqual(
      filterLibrary(items, { tab: "all", sort: "title", ...NO_FILTERS, series: "spice and wolf" }).map((item) => item.title),
      ["Volume 1", "Volume 2", "Volume 2.5", "Volume 3", "Side Story"],
      "an open series is in its own order, whatever the sort",
    )
    assert.deepEqual(filterLibrary(items, { tab: "all", sort: "added", ...NO_FILTERS, query: "wolf" }).length, 5, "a series' name finds its books")
  })

  await test("Listen's voice files are only ever the pinned ones, checked by size and hash", async () => {
    const { isVoiceFileName, VOICE_FILES, voiceFileUrl } = await import("../lib/read-aloud/voice-files")
    const { fetchVoiceFile } = await import("../lib/server/voice-files")
    for (const name of ["../paradee.onnx", "paradee.onnx/x", "constructor", "", "PARADEE.ONNX"]) assert.equal(isVoiceFileName(name), false, name)
    assert.equal(voiceFileUrl("paradee.onnx"), `/api/voice/paradee.onnx?v=${VOICE_FILES["paradee.onnx"].sha256.slice(0, 12)}`)
    const answering = (bytes: Uint8Array) => (async () => new Response(bytes as BodyInit)) as typeof fetch
    const size = VOICE_FILES["paradee.json"].bytes
    await assert.rejects(fetchVoiceFile("paradee.json", answering(new Uint8Array(size))), /isn't the file it should be/, "same size, other bytes")
    await assert.rejects(fetchVoiceFile("paradee.json", answering(new Uint8Array(size + 1))), /bigger than it should be/)
    await assert.rejects(fetchVoiceFile("paradee.json", (async () => new Response("gone", { status: 404 })) as typeof fetch), /answered 404/)
    // The image carries them, so a circle never fetches them.
    const dockerfile = readFileSync(new URL("../Dockerfile", import.meta.url), "utf8")
    const runtime = dockerfile.slice(dockerfile.lastIndexOf("\nFROM "))
    assert.ok(dockerfile.indexOf("scripts/fetch-voice.ts") < dockerfile.lastIndexOf("\nFROM "), "downloaded as the image builds")
    assert.match(runtime, /COPY --from=build \/src\/voice-files \.\/voice-files/)
  })

  const failed = results.filter((result) => result.error)
  for (const result of results) console.log(`${result.error ? "FAIL" : "pass"}  ${result.name}${result.error ? `\n      ${result.error}` : ""}`)
  console.log(`\n${results.length - failed.length}/${results.length} passed`)
  if (failed.length > 0) process.exit(1)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
