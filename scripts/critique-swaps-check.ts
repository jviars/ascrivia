// Checks the circle's critique swaps (lib/server/critique-swaps.ts), without a database: putting one up,
// offers, picking one sharing each piece with the other writer for notes (and only then), saying notes
// are sent, and swaps going with an account.
// Run with `npm run test:critique-swaps`.

import assert from "node:assert/strict"
import { createMemoryDb } from "../lib/cloud/local-db"
import type { Share } from "../lib/community/types"
import {
  acceptSwapOffer,
  listCritiqueSwaps,
  markSwapNotesSent,
  offerCritiqueSwap,
  postCritiqueSwap,
  withdrawCritiqueSwap,
  withdrawSwapOffer,
} from "../lib/server/critique-swaps"

const results: { name: string; error?: string }[] = []

async function test(name: string, run: () => void | Promise<void>) {
  try {
    await run()
    results.push({ name })
  } catch (error) {
    results.push({ name, error: error instanceof Error ? (error.stack ?? error.message) : String(error) })
  }
}

const project = (id: string, ownerId: string, name: string, deletedAt: string | null = null) => ({
  id,
  ownerId,
  revision: 1,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
  deletedAt,
  draftCompleteAt: null,
  importedWords: 0,
  project: { metadata: { name }, documents: { d1: { id: "d1", title: "One", content: "<p>three little words</p>", wordCount: 3 } }, settings: {} },
})

async function circle() {
  const db = createMemoryDb()
  for (const [id, displayName] of [["usr_ada", "Ada"], ["usr_bo", "Bo"], ["usr_cy", "Cy"]]) {
    await db.put("users", { id, handle: displayName.toLowerCase(), displayName, pronouns: "", avatarColor: "#000000", avatarMediaId: null })
  }
  await db.put("projects", project("prj_ada", "usr_ada", "The Lighthouse"))
  await db.put("projects", project("prj_bo", "usr_bo", "Salt Roads"))
  await db.put("projects", project("prj_cy", "usr_cy", "Glass Hours"))
  await db.put("projects", project("prj_bin", "usr_cy", "In the trash", "2026-12-02T00:00:00.000Z"))
  let clock = Date.parse("2026-12-08T10:00:00.000Z")
  const now = () => new Date((clock += 1000))
  return { db, ada: { db, userId: "usr_ada", now }, bo: { db, userId: "usr_bo", now }, cy: { db, userId: "usr_cy", now } }
}

const refuses = async (run: () => Promise<unknown>, words: RegExp) => assert.rejects(run, (error: Error) => words.test(error.message))
const shareOf = async (db: ReturnType<typeof createMemoryDb>, projectId: string) => (await db.find<Share>("shares", { projectId }))[0] ?? null

async function main() {
  await test("a swap is put up with one's own project, and others see it", async () => {
    const { ada, bo, cy } = await circle()
    await refuses(() => postCritiqueSwap(ada, { projectId: "prj_bo", wants: "Pacing" }), /your projects/)
    await refuses(() => postCritiqueSwap(cy, { projectId: "prj_bin", wants: "Pacing" }), /your projects/)
    await refuses(() => postCritiqueSwap(ada, { projectId: "prj_ada", wants: " " }), /what you'd like/)
    const swap = await postCritiqueSwap(ada, { projectId: "prj_ada", about: "A literary short story", wants: "Does the ending land?" })
    assert.deepEqual([swap.piece.title, swap.piece.words, swap.status, swap.role], ["The Lighthouse", 3, "open", "owner"])
    const seen = await listCritiqueSwaps(bo)
    assert.deepEqual([seen.open.map((each) => each.owner.displayName), seen.mine], [["Ada"], []])
    assert.deepEqual((await listCritiqueSwaps(ada)).open, [])
  })

  await test("picking an offer shares each piece with the other for notes, and only then", async () => {
    const { db, ada, bo, cy } = await circle()
    const { id } = await postCritiqueSwap(ada, { projectId: "prj_ada", wants: "Does the ending land?" })
    await refuses(() => offerCritiqueSwap(ada, { id, projectId: "prj_ada" }), /your own/)
    await refuses(() => offerCritiqueSwap(bo, { id, projectId: "prj_ada" }), /your projects/)
    await offerCritiqueSwap(bo, { id, projectId: "prj_bo", note: "Mine's a novella opening" })
    await offerCritiqueSwap(cy, { id, projectId: "prj_cy" })
    // Offering shares nothing yet, and Ada hears of each offer.
    assert.equal(await db.count("shares", {}), 0)
    assert.equal((await db.find("notifications", { userId: "usr_ada", kind: "critique-swap" })).length, 2)
    const mine = (await listCritiqueSwaps(ada)).mine[0]
    assert.deepEqual(mine.offers.map((offer) => [offer.from.displayName, offer.piece.title, offer.note]), [["Bo", "Salt Roads", "Mine's a novella opening"], ["Cy", "Glass Hours", ""]])
    assert.equal((await listCritiqueSwaps(bo)).open[0].myOffer?.piece.title, "Salt Roads")
    // Cy takes theirs back.
    await withdrawSwapOffer(cy, id)
    // Ada already shares hers with Cy to read; Bo is new.
    await db.put("shares", { id: "shr_ada", ownerId: "usr_ada", projectId: "prj_ada", chapterIds: ["d1"], grants: [{ userId: "usr_cy", role: "reader", grantedAt: "2026-12-01T00:00:00.000Z" }], createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z" })
    const offerId = mine.offers[0].id
    await refuses(() => acceptSwapOffer(bo, { id, offerId }), /Only the one/)
    const matched = await acceptSwapOffer(ada, { id, offerId })
    assert.deepEqual([matched.status, matched.partner?.displayName, matched.partnerPiece?.title, matched.readHref?.startsWith("/read/shr_")], ["matched", "Bo", "Salt Roads", true])
    // Ada's share keeps its chapters and Cy, and gains Bo for notes; Bo's is made for Ada.
    const adas = await shareOf(db, "prj_ada")
    assert.deepEqual([adas?.chapterIds, adas?.grants.map((grant) => [grant.userId, grant.role])], [["d1"], [["usr_cy", "reader"], ["usr_bo", "commenter"]]])
    const bos = await shareOf(db, "prj_bo")
    assert.deepEqual([bos?.ownerId, bos?.chapterIds, bos?.grants.map((grant) => [grant.userId, grant.role])], ["usr_bo", null, [["usr_ada", "commenter"]]])
    assert.equal((await listCritiqueSwaps(bo)).mine[0].readHref, "/read/shr_ada")
    await refuses(() => acceptSwapOffer(ada, { id, offerId }), /already picked/)
    await refuses(() => withdrawCritiqueSwap(ada, id), /already swapping/)
    assert.deepEqual((await listCritiqueSwaps(cy)).open, [])

    // Notes sent, one then the other.
    await refuses(() => markSwapNotesSent(cy, id), /taken down/)
    const half = await markSwapNotesSent(bo, id)
    assert.deepEqual([half.status, half.mineSent, half.theirsSent], ["matched", true, false])
    const done = await markSwapNotesSent(ada, id)
    assert.deepEqual([done.status, done.mineSent, done.theirsSent], ["done", true, true])
  })

  await test("blocks keep swaps apart, and a swap is taken down with its offers", async () => {
    const { db, ada, bo, cy } = await circle()
    const { id } = await postCritiqueSwap(ada, { projectId: "prj_ada", wants: "Anything" })
    await db.put("blocks", { id: "usr_ada:usr_cy", blockerId: "usr_ada", blockedId: "usr_cy", createdAt: "2026-12-01T00:00:00.000Z" })
    assert.deepEqual((await listCritiqueSwaps(cy)).open, [])
    await refuses(() => offerCritiqueSwap(cy, { id, projectId: "prj_cy" }), /taken down/)
    await offerCritiqueSwap(bo, { id, projectId: "prj_bo" })
    await refuses(() => withdrawCritiqueSwap(bo, id), /Only the one/)
    await withdrawCritiqueSwap(ada, id)
    assert.deepEqual([await db.count("critiqueSwaps", {}), await db.count("critiqueOffers", {})], [0, 0])
  })

  await test("a writer's swaps and offers go with their account", async () => {
    const { db, ada, bo, cy } = await circle()
    const one = await postCritiqueSwap(ada, { projectId: "prj_ada", wants: "Anything" })
    await offerCritiqueSwap(bo, { id: one.id, projectId: "prj_bo" })
    const two = await postCritiqueSwap(cy, { projectId: "prj_cy", wants: "Dialogue" })
    await offerCritiqueSwap(ada, { id: two.id, projectId: "prj_ada" })
    const { deleteAccountData } = await import("../lib/community/removal")
    const { createForumKernel } = await import("../lib/community/forum-kernel")
    const kernel = createForumKernel({ db, getActorId: () => "usr_ada", isServerOwner: () => false, notify: async () => {}, addActivity: async () => {} })
    await deleteAccountData(kernel, "usr_ada")
    assert.deepEqual((await db.find("critiqueSwaps", {})).map((swap) => swap.id), [two.id])
    assert.equal(await db.count("critiqueOffers", {}), 0)
  })

  for (const result of results) console.log(`${result.error ? "✗" : "✓"} ${result.name}${result.error ? `\n${result.error}` : ""}`)
  const failed = results.filter((result) => result.error).length
  console.log(`\n${results.length - failed}/${results.length} critique swap checks passed`)
  if (failed) process.exit(1)
}

void main()
