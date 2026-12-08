// Checks what readers keep about the Library's books (lib/server/library.ts), without a database: marking a
// book, only books they can open, how far they read making it one they're reading or have finished, their
// shelves, and nothing of it reaching anyone else.
// Run with `npm run test:library`.

import assert from "node:assert/strict"
import { createMemoryDb } from "../lib/cloud/local-db"
import { CLASSICS } from "../lib/classics/catalog"
import type { WorkSummary } from "../lib/community/api"
import { continueReading, filterLibrary, libraryGenres, libraryItems, NO_FILTERS, type LibraryFilters } from "../lib/library-view"
import type { OwnBookView } from "../lib/own-books"
import {
  addShelf,
  deleteShelf,
  forgetLibraryBook,
  libraryEntry,
  listLibrary,
  MAX_SHELVES,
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

const CLASSIC = `classic:${CLASSICS[0].id}`

function circle() {
  const db = createMemoryDb()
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
    const { db, ada } = circle()
    const entry = await setLibraryEntry(ada, { book: CLASSIC, status: "want" })
    assert.deepEqual([entry.book, entry.status, entry.fraction, entry.shelfIds], [CLASSIC, "want", 0, []])
    await assert.rejects(setLibraryEntry(ada, { book: "classic:not-a-classic", status: "want" }), /isn’t in the Library/)
    await assert.rejects(setLibraryEntry(ada, { book: "somewhere:else", status: "want" }), /isn’t a book/)
    await assert.rejects(setLibraryEntry(ada, { book: CLASSIC, status: "borrowed" }), /want to read, reading or finished/)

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
    const { ada } = circle()
    const place = JSON.stringify({ chapterId: "c3", pageIndex: 2 })
    let entry = await saveLibraryPlace(ada, {
      book: CLASSIC,
      fraction: 0,
      place,
    })
    assert.equal(entry.status, null, "opening it isn't reading it")
    entry = await saveLibraryPlace(ada, {
      book: CLASSIC,
      fraction: 0.4213,
      place,
    })
    assert.deepEqual([entry.status, entry.fraction, entry.place], ["reading", 0.421, place])
    assert.ok(entry.readAt)
    entry = await saveLibraryPlace(ada, { book: CLASSIC, fraction: 1, place })
    assert.equal(entry.status, "finished")
    entry = await saveLibraryPlace(ada, {
      book: CLASSIC,
      fraction: 0.2,
      place,
    })
    assert.deepEqual([entry.status, entry.fraction], ["finished", 0.2], "going back to a favourite part keeps it finished")

    entry = await setLibraryEntry(ada, { book: CLASSIC, status: "want" })
    assert.deepEqual([entry.status, entry.fraction, entry.place], ["want", 0, null], "wanting to read it again starts it over")
    await assert.rejects(saveLibraryPlace(ada, { book: CLASSIC, fraction: "far", place }), /didn’t arrive/)
    await assert.rejects(
      saveLibraryPlace(ada, {
        book: CLASSIC,
        fraction: 0.5,
        place: "x".repeat(600),
      }),
      /didn’t arrive/,
    )
    assert.equal((await libraryEntry(ada, CLASSIC))?.status, "want")
    assert.equal(await libraryEntry(ada, "nonsense"), null)
  })

  await test("shelves are a reader's own: named once, renamed, and deleted without losing the books on them", async () => {
    const { ada, bo } = circle()
    const research = await addShelf(ada, { name: "  Research   for book 2 " })
    assert.equal(research.name, "Research for book 2")
    await assert.rejects(addShelf(ada, { name: "research FOR book 2" }), /already have a shelf/)
    await assert.rejects(addShelf(ada, { name: " " }), /Give the shelf a name/)
    await assert.rejects(addShelf(ada, { name: "x".repeat(61) }), /up to 60/)
    const comfort = await addShelf(ada, { name: "Comfort reads" })
    const theirs = await addShelf(bo, { name: "Bo's shelf" })

    const entry = await setLibraryEntry(ada, {
      book: CLASSIC,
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

    const others = await listLibrary(bo)
    assert.deepEqual([others.entries, others.shelves.map((shelf) => shelf.name)], [[], ["Bo's shelf"]], "nothing of Ada's reaches Bo")
  })

  await test("a reader has only so many shelves", async () => {
    const { ada } = circle()
    for (let index = 0; index < MAX_SHELVES; index += 1) await addShelf(ada, { name: `Shelf ${index}` })
    await assert.rejects(addShelf(ada, { name: "One more" }), /as many as fit/)
  })

  await test("a book that's gone comes off every reader's shelves", async () => {
    const { db, ada, bo } = circle()
    await db.put("ownBooks", {
      id: "book_cy",
      ownerId: "usr_cy",
      shared: true,
    })
    await setLibraryEntry(ada, { book: "own:book_cy", status: "want" })
    await setLibraryEntry(bo, { book: "own:book_cy", status: "reading" })
    await setLibraryEntry(bo, { book: CLASSIC, status: "want" })
    await forgetLibraryBook(db, "own:book_cy")
    assert.deepEqual(
      (await db.find<{ id: string; book: string }>("libraryEntries", {})).map((entry) => entry.book),
      [CLASSIC],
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
      classics: CLASSICS.slice(0, 2),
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
        },
        {
          book: "own:book_mine",
          status: "reading",
          shelfIds: [],
          fraction: 0.1,
          place: null,
          readAt: "2026-12-07T10:00:00.000Z",
        },
        {
          book: `classic:${CLASSICS[0].id}`,
          status: "finished",
          shelfIds: ["shelf_a"],
          fraction: 1,
          place: null,
          readAt: "2026-12-01T00:00:00.000Z",
        },
      ],
    })
    const label = (key: string) => items.find((item) => item.key === key)?.label
    assert.deepEqual(
      [label("work:wrk_1"), label("own:book_mine"), label("own:book_shared"), label("own:book_theo"), label(`classic:${CLASSICS[0].id}`)],
      ["Published here", "Only you", "Yours · shared with the circle", "Shared by Theo", "Classic"],
    )
    const find = (change: Partial<LibraryFilters>) =>
      filterLibrary(items, {
        tab: "all",
        sort: "added",
        ...NO_FILTERS,
        ...change,
      }).map((item) => item.title)

    assert.deepEqual(find({}).slice(0, 4), ["Instructions to Light-Keepers", "A Packet", "Bird by Bird", "The Salt Orchard"], "newest first, the classics last")
    assert.deepEqual(find({ tab: "reading", sort: "read" }), ["Bird by Bird", "The Salt Orchard"])
    assert.deepEqual(find({ source: "yours", sort: "title" }), ["Bird by Bird", "A Packet"], "titles sort without their article")
    assert.deepEqual(find({ source: "circle", format: "pdf" }), ["Instructions to Light-Keepers"], "others' shared uploads are the circle's")
    assert.deepEqual(
      find({ format: "book", shelfId: "shelf_a", sort: "title" }),
      [CLASSICS[0].title, "The Salt Orchard"].sort((a, b) => a.replace(/^(the|a|an)\s+/i, "").localeCompare(b.replace(/^(the|a|an)\s+/i, ""))),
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
    assert.ok(libraryGenres(items).includes("Craft") && !libraryGenres(items).includes("Classics"))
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
