// Checks the circle's book clubs (lib/server/book-clubs.ts), without a database: starting one for a book on
// the shelf at a pace, each chapter's thread reaching only members who've read that far (said so, or
// finished it in the reader), who can post and take posts down, and a club going with its book or its
// members' accounts.
// Run with `npm run test:book-clubs`.

import assert from "node:assert/strict"
import { chapterDue } from "../lib/book-clubs"
import { createMemoryDb } from "../lib/cloud/local-db"
import { forgetBook } from "../lib/community/removal"
import {
  addClubPost,
  bookClub,
  clubThread,
  endBookClub,
  joinBookClub,
  leaveBookClub,
  listBookClubs,
  removeClubPost,
  setClubReadThrough,
  startBookClub,
} from "../lib/server/book-clubs"

const results: { name: string; error?: string }[] = []

async function test(name: string, run: () => void | Promise<void>) {
  try {
    await run()
    results.push({ name })
  } catch (error) {
    results.push({ name, error: error instanceof Error ? (error.stack ?? error.message) : String(error) })
  }
}

const chapter = (id: string, kind: "cover" | "chapter" = "chapter") => ({ id, title: id === "cov" ? "Cover" : `Chapter ${id}`, html: "", wordCount: 100, kind })

async function circle() {
  const db = createMemoryDb()
  await db.put("published", { id: "wrk_book", ownerId: "usr_cy", title: "The Lighthouse", mode: "full", excerptChapters: 0, chapters: [chapter("cov", "cover"), chapter("1"), chapter("2"), chapter("3")] })
  await db.put("published", { id: "wrk_hidden", ownerId: "usr_cy", title: "Unlisted", mode: "unlisted", excerptChapters: 0, chapters: [chapter("1")] })
  await db.put("published", { id: "wrk_taste", ownerId: "usr_cy", title: "A Taste", mode: "excerpt", excerptChapters: 2, chapters: [chapter("1"), chapter("2"), chapter("3")] })
  for (const [id, displayName] of [["usr_ada", "Ada"], ["usr_bo", "Bo"], ["usr_cy", "Cy"]]) {
    await db.put("users", { id, handle: displayName.toLowerCase(), displayName, pronouns: "", avatarColor: "#000000", avatarMediaId: null })
  }
  let clock = Date.parse("2026-12-08T10:00:00.000Z")
  const now = () => new Date((clock += 1000))
  return { db, ada: { db, userId: "usr_ada", now }, bo: { db, userId: "usr_bo", now }, cy: { db, userId: "usr_cy", now } }
}

const refuses = async (run: () => Promise<unknown>, words: RegExp) => assert.rejects(run, (error: Error) => words.test(error.message))

async function main() {
  await test("a club reads a book on the shelf at a pace, and its starter is in it", async () => {
    const { ada } = await circle()
    await refuses(() => startBookClub(ada, { workId: "wrk_hidden", startsOn: "2026-12-14", chaptersPerWeek: 1 }), /shelf/)
    await refuses(() => startBookClub(ada, { workId: "wrk_gone", startsOn: "2026-12-14", chaptersPerWeek: 1 }), /shelf/)
    await refuses(() => startBookClub(ada, { workId: "wrk_book", startsOn: "next week", chaptersPerWeek: 1 }), /day/)
    await refuses(() => startBookClub(ada, { workId: "wrk_book", startsOn: "2026-12-14", chaptersPerWeek: 4 }), /a week/)
    const club = await startBookClub(ada, { workId: "wrk_book", startsOn: "2026-12-14", chaptersPerWeek: 2 })
    assert.deepEqual([club.title, club.joined, club.mine, club.memberCount, club.readThrough], ["The Lighthouse", true, true, 1, -1])
    // The cover isn't a chapter; two a week.
    assert.deepEqual(club.chapters.map((c) => [c.title, c.due, c.open]), [["Chapter 1", "2026-12-14", false], ["Chapter 2", "2026-12-14", false], ["Chapter 3", "2026-12-21", false]])
    assert.equal(chapterDue("2026-12-28", 1, 1), "2027-01-04")
    // An excerpt reads only as far as it shows.
    const taste = await startBookClub(ada, { workId: "wrk_taste", startsOn: "2026-12-14", chaptersPerWeek: 1 })
    assert.equal(taste.chapters.length, 2)
    assert.deepEqual((await listBookClubs(ada)).map((c) => c.title).sort(), ["A Taste", "The Lighthouse"])
    assert.deepEqual((await listBookClubs(ada, "wrk_taste")).map((c) => c.title), ["A Taste"])
  })

  await test("a chapter's thread reaches only members who've read that far", async () => {
    const { db, ada, bo, cy } = await circle()
    const { id } = await startBookClub(ada, { workId: "wrk_book", startsOn: "2026-12-14", chaptersPerWeek: 1 })
    await refuses(() => addClubPost(ada, { id, chapter: 0, body: "The keeper knew." }), /once you've read/)
    await setClubReadThrough(ada, { id, chapter: 1 })
    await addClubPost(ada, { id, chapter: 0, body: "The keeper knew all along." })
    await addClubPost(ada, { id, chapter: 1, body: "The storm!" })
    await refuses(() => addClubPost(ada, { id, chapter: 1, body: " " }), /Write something/)

    // Not in the club: no thread, no posting.
    await refuses(() => clubThread(cy, id, 0), /Join/)
    await refuses(() => addClubPost(cy, { id, chapter: 0, body: "hi" }), /Join/)

    // In it but hasn't read: counts, never words.
    const joined = await joinBookClub(bo, id)
    assert.deepEqual(joined.chapters.map((c) => [c.open, c.postCount]), [[false, 1], [false, 1], [false, 0]])
    await refuses(() => clubThread(bo, id, 0), /once you've read/)
    await refuses(() => addClubPost(bo, { id, chapter: 0, body: "Is it the keeper?" }), /once you've read/)

    // Finishing chapter 1 in the reader opens its thread, and only its.
    await db.put("bookReads", { id: "usr_bo~wrk_book", workId: "wrk_book", userId: "usr_bo", chapters: { "1": 1, "2": 0.5 }, updatedAt: "2026-12-09T00:00:00.000Z" })
    const read = await bookClub(bo, id)
    assert.deepEqual([read.readThrough, read.chapters.map((c) => c.open)], [0, [true, false, false]])
    assert.deepEqual((await clubThread(bo, id, 0)).map((p) => [p.author.displayName, p.body, p.removable]), [["Ada", "The keeper knew all along.", false]])
    await refuses(() => clubThread(bo, id, 1), /once you've read/)
    await refuses(() => clubThread(bo, id, 7), /isn't in the book/)
    // Saying so by hand opens the rest; it never goes past the book.
    await refuses(() => setClubReadThrough(bo, { id, chapter: 3 }), /isn't in the book/)
    assert.equal((await setClubReadThrough(bo, { id, chapter: 2 })).readThrough, 2)
    // Saying less than the reader shows keeps what the reader shows.
    await setClubReadThrough(bo, { id, chapter: -1 })
    assert.equal((await bookClub(bo, id)).readThrough, 0)
  })

  await test("posts come down by their writer or the club's starter, and a blocked writer's stay out of sight", async () => {
    const { db, ada, bo, cy } = await circle()
    const { id } = await startBookClub(ada, { workId: "wrk_book", startsOn: "2026-12-14", chaptersPerWeek: 1 })
    await setClubReadThrough(ada, { id, chapter: 0 })
    await joinBookClub(bo, id)
    await joinBookClub(cy, id)
    await setClubReadThrough(bo, { id, chapter: 0 })
    await setClubReadThrough(cy, { id, chapter: 0 })
    const adas = await addClubPost(ada, { id, chapter: 0, body: "Ada's thought" })
    const bos = await addClubPost(bo, { id, chapter: 0, body: "Bo's thought" })
    await refuses(() => removeClubPost(cy, { id, postId: adas.id }), /Only the one/)
    await refuses(() => removeClubPost(bo, { id, postId: adas.id }), /Only the one/)
    await db.put("blocks", { id: "blk_1", blockerId: "usr_cy", blockedId: "usr_bo", createdAt: "2026-12-09T00:00:00.000Z" })
    assert.deepEqual((await clubThread(cy, id, 0)).map((p) => p.body), ["Ada's thought"])
    assert.deepEqual((await clubThread(bo, id, 0)).map((p) => p.body), ["Ada's thought", "Bo's thought"])
    await removeClubPost(ada, { id, postId: bos.id })
    await removeClubPost(ada, { id, postId: adas.id })
    assert.deepEqual(await clubThread(ada, id, 0), [])
  })

  await test("leaving, ending, and a club going with its book or a member's account", async () => {
    const { db, ada, bo } = await circle()
    const { id } = await startBookClub(ada, { workId: "wrk_book", startsOn: "2026-12-14", chaptersPerWeek: 1 })
    await joinBookClub(bo, id)
    await joinBookClub(bo, id)
    assert.equal((await bookClub(ada, id)).memberCount, 2)
    await refuses(() => leaveBookClub(ada, id), /End it/)
    await refuses(() => endBookClub(bo, id), /Only the one who started/)
    await setClubReadThrough(bo, { id, chapter: 0 })
    await addClubPost(bo, { id, chapter: 0, body: "Bo was here" })

    // A member's account going takes their posts and their place in clubs.
    const { deleteAccountData } = await import("../lib/community/removal")
    const { createForumKernel } = await import("../lib/community/forum-kernel")
    const kernel = createForumKernel({ db, getActorId: () => "usr_bo", isServerOwner: () => false, notify: async () => {}, addActivity: async () => {} })
    await deleteAccountData(kernel, "usr_bo")
    assert.equal(await db.count("bookClubPosts", {}), 0)
    assert.equal((await bookClub(ada, id)).memberCount, 1)

    await endBookClub(ada, id)
    await refuses(() => bookClub(ada, id), /ended/)
    assert.equal(await db.count("bookClubMembers", {}), 0)

    // A book gone for good takes its clubs.
    const again = await startBookClub(ada, { workId: "wrk_book", startsOn: "2026-12-14", chaptersPerWeek: 1 })
    await setClubReadThrough(ada, { id: again.id, chapter: 0 })
    await addClubPost(ada, { id: again.id, chapter: 0, body: "Still here" })
    await db.delete("published", "wrk_book")
    assert.equal((await bookClub(ada, again.id)).bookHere, false)
    await forgetBook(db, "wrk_book")
    assert.deepEqual([await db.count("bookClubs", {}), await db.count("bookClubMembers", {}), await db.count("bookClubPosts", {})], [0, 0, 0])
  })

  for (const result of results) console.log(`${result.error ? "✗" : "✓"} ${result.name}${result.error ? `\n${result.error}` : ""}`)
  const failed = results.filter((result) => result.error).length
  console.log(`\n${results.length - failed}/${results.length} book club checks passed`)
  if (failed) process.exit(1)
}

void main()
