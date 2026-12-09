// Checks the circle's round-robin stories (lib/server/round-robin.ts), without a database: starting one,
// each writer seeing only the last passage, never two in a row, a stale passage refused, the whole story
// shown only once finished, and passages going with an account.
// Run with `npm run test:round-robin`.

import assert from "node:assert/strict"
import { createMemoryDb } from "../lib/cloud/local-db"
import { addPassage, deleteRoundRobin, finishRoundRobin, listRoundRobins, roundRobin, startRoundRobin } from "../lib/server/round-robin"

const results: { name: string; error?: string }[] = []

async function test(name: string, run: () => void | Promise<void>) {
  try {
    await run()
    results.push({ name })
  } catch (error) {
    results.push({ name, error: error instanceof Error ? (error.stack ?? error.message) : String(error) })
  }
}

async function circle() {
  const db = createMemoryDb()
  for (const [id, displayName] of [["usr_ada", "Ada"], ["usr_bo", "Bo"], ["usr_cy", "Cy"]]) {
    await db.put("users", { id, handle: displayName.toLowerCase(), displayName, pronouns: "", avatarColor: "#000000", avatarMediaId: null })
  }
  let clock = Date.parse("2026-12-08T10:00:00.000Z")
  const now = () => new Date((clock += 1000))
  return { db, ada: { db, userId: "usr_ada", now }, bo: { db, userId: "usr_bo", now }, cy: { db, userId: "usr_cy", now } }
}

const refuses = async (run: () => Promise<unknown>, words: RegExp) => assert.rejects(run, (error: Error) => words.test(error.message))

async function main() {
  await test("each writer sees only the last passage, and never writes two in a row", async () => {
    const { ada, bo, cy } = await circle()
    await refuses(() => startRoundRobin(ada, { title: " ", opening: "It was dark.", length: 4 }), /title/)
    await refuses(() => startRoundRobin(ada, { title: "The Ferry", opening: "It was dark.", length: 5 }), /how many passages/)
    const started = await startRoundRobin(ada, { title: "The Ferry", opening: "The ferry left without its captain.", length: 4 })
    assert.deepEqual([started.passageCount, started.yourTurn, started.wroteLast, started.passages.map((p) => [p.body, p.author])], [1, false, true, [["The ferry left without its captain.", null]]])
    const first = started.passages[0].id
    await refuses(() => addPassage(ada, { id: started.id, after: first, body: "Again me" }), /Someone else goes next/)

    // Bo and Cy both start from the opening; Bo gets there first.
    const afterBo = await addPassage(bo, { id: started.id, after: first, body: "Nobody on board noticed." })
    await refuses(() => addPassage(cy, { id: started.id, after: first, body: "A gull screamed." }), /new last one/)
    // Cy sees only Bo's passage, unnamed.
    const seen = await roundRobin(cy, started.id)
    assert.deepEqual([seen.passageCount, seen.passages.map((p) => [p.index, p.body, p.author])], [2, [[1, "Nobody on board noticed.", null]]])
    await addPassage(cy, { id: started.id, after: afterBo.passages[0].id, body: "Except the cat." })
    assert.deepEqual((await listRoundRobins(bo)).map((story) => [story.title, story.passageCount, story.writerCount, story.yourTurn, story.wroteIn]), [["The Ferry", 3, 3, true, true]])
  })

  await test("the whole story shows, with who wrote what, only once it's finished", async () => {
    const { db, ada, bo, cy } = await circle()
    const story = await startRoundRobin(ada, { title: "The Ferry", opening: "One.", length: 4 })
    let last = story.passages[0].id
    for (const [writer, body] of [[bo, "Two."], [cy, "Three."]] as const) last = (await addPassage(writer, { id: story.id, after: last, body })).passages[0].id
    const done = await addPassage(ada, { id: story.id, after: last, body: "Four." })
    assert.deepEqual([done.finished, done.passages.map((p) => [p.body, p.author?.displayName])], [true, [["One.", "Ada"], ["Two.", "Bo"], ["Three.", "Cy"], ["Four.", "Ada"]]])
    await refuses(() => addPassage(bo, { id: story.id, after: done.passages[3].id, body: "Five." }), /finished/)
    // The others hear it's done; the one who finished it doesn't.
    assert.deepEqual((await db.find<{ id: string; userId: string }>("notifications", { kind: "round-robin" })).map((n) => n.userId).sort(), ["usr_bo", "usr_cy"])
  })

  await test("its starter can finish it early or take it down, and passages go with an account", async () => {
    const { db, ada, bo } = await circle()
    const story = await startRoundRobin(ada, { title: "Short", opening: "Begin.", length: 10 })
    await addPassage(bo, { id: story.id, after: story.passages[0].id, body: "Middle." })
    await refuses(() => finishRoundRobin(bo, story.id), /Only the one/)
    await refuses(() => deleteRoundRobin(bo, story.id), /Only the one/)
    const ended = await finishRoundRobin(ada, story.id)
    assert.deepEqual([ended.finished, ended.passages.length], [true, 2])

    const { deleteAccountData } = await import("../lib/community/removal")
    const { createForumKernel } = await import("../lib/community/forum-kernel")
    const kernel = createForumKernel({ db, getActorId: () => "usr_bo", isServerOwner: () => false, notify: async () => {}, addActivity: async () => {} })
    await deleteAccountData(kernel, "usr_bo")
    assert.deepEqual((await roundRobin(ada, story.id)).passages.map((p) => p.body), ["Begin."])

    await deleteRoundRobin(ada, story.id)
    assert.deepEqual([await db.count("roundRobins", {}), await db.count("roundRobinPassages", {})], [0, 0])
  })

  for (const result of results) console.log(`${result.error ? "✗" : "✓"} ${result.name}${result.error ? `\n${result.error}` : ""}`)
  const failed = results.filter((result) => result.error).length
  console.log(`\n${results.length - failed}/${results.length} round-robin checks passed`)
  if (failed) process.exit(1)
}

void main()
