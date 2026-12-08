// Checks that the server's database (lib/cloud/postgres-db.ts) answers exactly as the memory store the
// other checks use (createMemoryDb in lib/cloud/local-db.ts): the same records written to both, then
// the same reads compared, on the cases where SQL and JavaScript are easiest to tell apart (missing
// fields and nulls, case and punctuation in sort order, LIKE's wildcards, numbers stored as text,
// listings), and the revision checks, commits and images. Needs a real Postgres: run with
// `npm run test:db:postgres` (scripts/test-database.ts says how to start one).

import assert from "node:assert/strict"
import { createMemoryDb, QUERY_LIMIT, type CloudCollection, type CloudDb, type CloudQuery, type CloudRecord, type CloudWhere } from "../lib/cloud/local-db"
import { blobKey, createPostgresDb, type BlobStore, type PostgresCloudDb } from "../lib/cloud/postgres-db"
import { moveFilesToBucket } from "../lib/server/files"
import type { MediaRecord } from "../lib/community/types"
import {
  collectionUsage,
  databaseBytes,
  imageUsage,
  imageUsageByOwner,
  imageUsageOf,
  storageUsage,
  writingRoomBytes,
  writingUsageByOwner,
  writingUsageOf,
} from "../lib/server/usage-queries"
import { openTestDatabase, testPrefix } from "./test-database"

const results: { name: string; error?: string }[] = []

async function test(name: string, run: () => void | Promise<void>) {
  try {
    await run()
    results.push({ name })
  } catch (error) {
    results.push({ name, error: error instanceof Error ? (error.stack ?? error.message) : String(error) })
  }
}

const sql = openTestDatabase()
const made: PostgresCloudDb[] = []

// The two stores side by side, each empty, the database one under a prefix of its own.
const pair = () => {
  const prefix = testPrefix()
  const postgres = createPostgresDb(sql, { collectionPrefix: prefix })
  made.push(postgres)
  const memory = createMemoryDb()
  return {
    prefix,
    postgres,
    memory,
    // The same write to both.
    async put<T extends CloudRecord>(collection: CloudCollection, values: T[]) {
      for (const value of values) {
        await memory.put(collection, value)
        await postgres.put(collection, value)
      }
    },
    // The same read from both, which must agree.
    async same<T>(read: (db: CloudDb) => Promise<T>, message?: string): Promise<T> {
      const [fromMemory, fromPostgres] = await Promise.all([read(memory), read(postgres)])
      assert.deepEqual(fromPostgres, fromMemory, message)
      return fromPostgres
    },
  }
}

const ids = (records: CloudRecord[]) => records.map((record) => record.id)
// Any record, for commits' writes.
const record = (value: { id: string } & Record<string, unknown>): CloudRecord => value
const byId = <T extends CloudRecord>(records: T[]) => [...records].sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0))

// Records that differ in all the ways SQL and JavaScript might disagree about, made in id order (so
// records that tie in a sort come out in the same order from both). Sorts only ever mix strings with
// missing fields or nulls, never with numbers: the memory store compares those as numbers, and the
// contract is strings (CloudQuery in lib/cloud/local-db.ts).
const PEOPLE = [
  { id: "p01", name: "alba", tag: "a-b", score: "0005", due: null, revision: 1, flags: ["blue", "red"], grants: [{ userId: "u1", role: "reader" }], at: "2026-10-01T09:00:00.000Z", note: null },
  { id: "p02", name: "Bram", tag: "ab", score: "0010", due: "b", revision: 2, flags: ["red"], grants: [{ userId: "u2", role: "editor" }], at: "2026-10-01T09:00:00.000Z" },
  { id: "p03", name: "_cleo", tag: "a_b", score: "0003", due: "a", revision: 3, flags: [], grants: [], at: "2026-10-02T00:00:00.000Z", note: "x" },
  { id: "p04", name: "Dee%", tag: "A-B", due: "c", revision: 4, flags: ["green"], at: "2026-09-30T23:59:59.999Z" },
  { id: "p05", name: "émile", tag: "a\\b", score: "0010", due: "a", revision: 5, live: true, at: "2026-10-03T00:00:00.000Z" },
  { id: "p06", name: "Zed", tag: "a*b", score: 7, due: "B", revision: 6, live: false, flags: ["blue"], grants: [{ userId: "u1", role: "editor" }] },
  { id: "p07", name: "zed", tag: "Zz", score: "0001", due: "_", revision: 7, live: "true" },
]

async function main() {
  await test("filters agree: equal, missing and null, lists, ranges, searches and lists held", async () => {
    const db = pair()
    await db.put("users", PEOPLE)
    const wheres: CloudWhere[] = [
      {},
      { name: "Bram" },
      { name: "bram" },
      { revision: 3 },
      { live: true },
      { live: false },
      { note: null },
      { at: null },
      { score: { in: ["0010", "0003"] } },
      { score: { in: [] } },
      { score: { in: [null] } },
      { live: { in: [true] } },
      { at: { gte: "2026-10-01T09:00:00.000Z" } },
      { at: { gt: "2026-10-01T09:00:00.000Z", lt: "2026-10-03T00:00:00.000Z" } },
      { at: { lte: "2026-10-01" } },
      { score: { gt: "0004" } },
      { score: {} },
      { name: { search: "ZE" } },
      { name: { search: "%" } },
      { name: { search: "_" } },
      { tag: { search: "a_b" } },
      { tag: { search: "a\\b" } },
      { tag: { search: "*" } },
      { name: { search: "ÉMILE" } },
      { flags: { has: "red" } },
      { flags: { has: "purple" } },
      { grants: { has: { userId: "u1" } } },
      { grants: { has: { userId: "u1", role: "editor" } } },
      { id: "p03" },
      { id: { in: ["p01", "p07", "nobody"] } },
      { id: { gte: "p05" } },
      { name: { search: "e" }, flags: { has: "blue" } },
    ]
    for (const where of wheres) {
      await db.same(async (store) => byId(await store.query("users", { where, limit: QUERY_LIMIT })), `query ${JSON.stringify(where)}`)
      await db.same((store) => store.count("users", where), `count ${JSON.stringify(where)}`)
    }
  })

  await test("sorting agrees: by character code, missing fields first going up and last going down, ties in order", async () => {
    const db = pair()
    await db.put("users", PEOPLE)
    const queries: CloudQuery[] = [
      { orderBy: { field: "name" }, limit: 10 },
      { orderBy: { field: "name", direction: "desc" }, limit: 10 },
      { orderBy: { field: "tag" }, limit: 10 },
      { orderBy: { field: "at" }, limit: 10 },
      { orderBy: { field: "at", direction: "desc" }, limit: 10 },
      { orderBy: { field: "at", direction: "desc" }, limit: 3 },
      { where: { at: { gte: "2026-10-01" } }, orderBy: { field: "at", direction: "desc" }, limit: 10 },
      { where: { at: { gte: "2026-10-01" } }, orderBy: { field: "at" }, limit: 10 },
      { orderBy: { field: "due" }, limit: 10 },
      { orderBy: { field: "due", direction: "desc" }, limit: 10 },
      { where: { score: { gt: "0000" } }, orderBy: { field: "score", direction: "desc" }, limit: 4 },
      { where: { due: { in: ["a", "B", "c"] } }, orderBy: { field: "due", direction: "desc" }, limit: 10 },
      { orderBy: { field: "id", direction: "desc" }, limit: 5 },
      { orderBy: { field: "id" }, limit: 2 },
      { where: { flags: { has: "red" } }, orderBy: { field: "name" }, limit: 1 },
    ]
    for (const query of queries) await db.same(async (store) => ids(await store.query("users", query)), `query ${JSON.stringify(query)}`)
  })

  await test("only plain field names and page-sized limits are accepted", async () => {
    const db = pair()
    for (const limit of [0, -1, QUERY_LIMIT + 1, Number.NaN]) {
      await assert.rejects(() => db.postgres.query("users", { limit }), /between 1 and 1000/)
      await assert.rejects(() => db.memory.query("users", { limit }), /between 1 and 1000/)
    }
    for (const field of ["name'; drop table public.records; --", "a.b", "data->>x", "", "1st"]) {
      await assert.rejects(() => db.postgres.query("users", { where: { [field]: "x" }, limit: 1 }), /can't filter on/)
      await assert.rejects(() => db.postgres.query("users", { orderBy: { field }, limit: 1 }), /can't filter on/)
      await assert.rejects(() => db.postgres.count("users", { [field]: { gt: "a" } }), /can't filter on/)
    }
    const [row] = await sql<{ present: boolean }[]>`select to_regclass('public.records') is not null as present`
    assert.equal(row.present, true)
  })

  await test("find, get and getAll agree, with listings leaving out chapters' text, pages' writing and snapshots' text", async () => {
    const db = pair()
    await db.put("users", PEOPLE)
    await db.same(async (store) => byId(await store.find("users", { tag: "ab" })))
    await db.same(async (store) => byId(await store.find("users", { note: null })))
    await db.same(async (store) => byId(await store.find("users", { live: true, revision: 5 })))
    await db.same((store) => store.get("users", "p04"))
    await db.same((store) => store.get("users", "nobody"))
    await db.put("published", [
      { id: "w1", ownerId: "u1", title: "Book", chapters: [{ id: "c1", title: "One", html: "<p>text</p>", words: 1 }, { id: "c2", title: "Two", html: "<p>more</p>" }] },
      { id: "w2", ownerId: "u2", title: "Empty", chapters: [] },
    ])
    await db.put("projects", [
      {
        id: "pr1",
        ownerId: "u1",
        revision: 1,
        project: { name: "Novel", documents: { d1: { content: "<p>secret</p>", wordCount: 2, hash: "h1", research: false }, d2: { content: "<p>notes</p>", wordCount: 1, research: true } } },
      },
    ])
    await db.put("snapshots", [{ id: "pr1:d1:s1", projectId: "pr1", documentId: "d1", content: "<p>old</p>", createdAt: "2026-10-01T00:00:00.000Z", wordCount: 1 }])
    for (const collection of ["users", "published", "projects", "snapshots"] as const) {
      const listings = await db.same(async (store) => byId(await store.getAll(collection)), `getAll ${collection}`)
      if (collection !== "users") assert.ok(!JSON.stringify(listings).match(/secret|text<|<p>old|<p>more/), `${collection} listings carry writing`)
      await db.same(async (store) => byId(await store.query(collection, { listing: true, limit: 10 })), `listing query ${collection}`)
      await db.same(async (store) => byId(await store.query(collection, { limit: 10 })), `whole query ${collection}`)
    }
    const whole = await db.postgres.get<{ project: { documents: Record<string, { content: string }> } } & CloudRecord>("projects", "pr1")
    assert.equal(whole?.project.documents.d1.content, "<p>secret</p>")
  })

  await test("writes agree: putMany keeps the last of each id, over several batches in one go, and delete", async () => {
    const db = pair()
    const many = Array.from({ length: 1203 }, (_, index) => ({ id: `n${String(index % 1100).padStart(5, "0")}`, value: index, kind: index % 3 === 0 ? "fizz" : "plain" }))
    await db.memory.putMany("readerReactions", many)
    await db.postgres.putMany("readerReactions", many)
    await db.same((store) => store.count("readerReactions"))
    await db.same((store) => store.count("readerReactions", { kind: "fizz" }))
    await db.same((store) => store.get("readerReactions", "n00005"))
    await db.same(async (store) => ids(await store.query("readerReactions", { where: { kind: "fizz" }, orderBy: { field: "id", direction: "desc" }, limit: 7 })))
    await db.memory.delete("readerReactions", "n00005")
    await db.postgres.delete("readerReactions", "n00005")
    await db.same((store) => store.get("readerReactions", "n00005"))
    await db.same((store) => store.count("readerReactions"))
    await db.memory.putMany("readerReactions", [])
    await db.postgres.putMany("readerReactions", [])
    // Undefined fields drop out, and a value can be replaced whole.
    await db.put("readerReactions", [{ id: "n00001", value: undefined, kept: "yes" }])
    await db.same((store) => store.get("readerReactions", "n00001"))
    assert.ok(db.postgres.changed.has("readerReactions"))
  })

  await test("revision checks agree: a save from an older revision writes nothing", async () => {
    const db = pair()
    await db.put("projects", [{ id: "pr1", ownerId: "u1", revision: 3, title: "Three" }])
    for (const [expected, title] of [
      [2, "stale"],
      [3, "four"],
      [3, "again"],
      [4, "five"],
    ] as const) {
      await db.same((store) => store.putIfRevision("projects", { id: "pr1", ownerId: "u1", revision: expected + 1, title }, expected), `putIfRevision ${expected}`)
      await db.same((store) => store.get("projects", "pr1"))
    }
    await db.same((store) => store.putIfRevision("projects", { id: "nobody", revision: 1 }, 0))
    await db.same((store) => store.get("projects", "nobody"))
  })

  await test("commits agree: all or nothing, create only once, patches only at the revision, writes deduplicated", async () => {
    const db = pair()
    const step = (label: string, run: (store: CloudDb) => Promise<boolean>) => db.same(run, label)
    await step("patch a record that isn't there", (store) => store.commit({ collection: "projects", id: "pr1", patch: { title: "x" } }, [{ collection: "projectDocs", put: { id: "pr1:a" } }]))
    await db.same((store) => store.get("projectDocs", "pr1:a"))
    await step("create", (store) =>
      store.commit({ collection: "projects", id: "pr1", create: record({ id: "pr1", ownerId: "u1", revision: 1, title: "One", subtitle: "kept" }) }, [
        { collection: "projectDocs", put: record({ id: "pr1:a", projectId: "pr1", text: "first" }) },
        { collection: "projectDocs", put: record({ id: "pr1:b", projectId: "pr1", text: "second" }) },
      ]),
    )
    await step("create again", (store) => store.commit({ collection: "projects", id: "pr1", create: record({ id: "pr1", revision: 9 }) }, [{ collection: "projectDocs", delete: "pr1:a" }]))
    await step("patch at the wrong revision", (store) =>
      store.commit({ collection: "projects", id: "pr1", patch: { revision: 5, title: "Lost" }, ifRevision: 4 }, [{ collection: "projectDocs", delete: "pr1:b" }]),
    )
    await step("patch at the right revision", (store) =>
      store.commit({ collection: "projects", id: "pr1", patch: { revision: 2, title: "Two", subtitle: null, gone: undefined }, ifRevision: 1 }, [
        { collection: "projectDocs", put: record({ id: "pr1:a", projectId: "pr1", text: "replaced first" }) },
        { collection: "projectDocs", put: record({ id: "pr1:a", projectId: "pr1", text: "replaced twice" }) },
        { collection: "projectDocs", delete: "pr1:b" },
        { collection: "snapshots", put: record({ id: "pr1:a:s1", projectId: "pr1", content: "<p>then</p>" }) },
      ]),
    )
    await step("patch with no revision check", (store) => store.commit({ collection: "projects", id: "pr1", patch: { title: "Any" } }))
    await step("delete then put the same record", (store) =>
      store.commit({ collection: "projects", id: "pr1", patch: { revision: 3 }, ifRevision: 2 }, [
        { collection: "projectDocs", delete: "pr1:c" },
        { collection: "projectDocs", put: record({ id: "pr1:c", projectId: "pr1", text: "third" }) },
      ]),
    )
    for (const collection of ["projects", "projectDocs", "snapshots"] as const) await db.same(async (store) => byId(await store.find(collection, {})), collection)
    await assert.rejects(() => db.postgres.commit({ collection: "media", id: "img_x", create: { id: "img_x" } }), /Images can't be committed/)
    await assert.rejects(() => db.postgres.commit({ collection: "projects", id: "pr1", patch: {} }, [{ collection: "media", delete: "img_x" }]), /Images can't be committed/)
  })

  await test("two saves from the same revision at once: exactly one lands", async () => {
    const db = pair()
    await db.postgres.put("projects", { id: "pr1", revision: 1, title: "One" })
    const outcomes = await Promise.all(
      ["left", "right", "middle"].map((title) => db.postgres.commit({ collection: "projects", id: "pr1", patch: { revision: 2, title }, ifRevision: 1 })),
    )
    assert.equal(outcomes.filter(Boolean).length, 1)
    const saves = await Promise.all([3, 4].map((revision) => db.postgres.putIfRevision("projects", { id: "pr1", revision, title: `r${revision}` }, 2)))
    assert.equal(saves.filter(Boolean).length, 1)
  })

  await test("images: the bytes come back with their type, the record reads without them, and both go together", async () => {
    const db = pair()
    const bytes = new Uint8Array(70_000).map((_, index) => (index * 31) % 256)
    const image: MediaRecord = { id: "img_abc", ownerId: "u1", blob: new Blob([bytes], { type: "image/png" }), mime: "image/png", width: 3, height: 2, createdAt: "2026-10-01T00:00:00.000Z" }
    await db.put("media", [image, { ...image, id: "img_def", ownerId: "u2", blob: new Blob([bytes.slice(0, 10)], { type: "image/webp" }), mime: "image/webp" }])
    const back = await db.postgres.get<MediaRecord>("media", "img_abc")
    assert.ok(back)
    assert.equal(back.blob.type, "image/png")
    assert.deepEqual(new Uint8Array(await back.blob.arrayBuffer()), bytes)
    const { blob: _blob, ...rest } = image
    assert.deepEqual({ ...back, blob: null }, { ...rest, blob: null })
    // Reads other than get leave the bytes where they are.
    const listed = await db.postgres.query<MediaRecord>("media", { where: { id: "img_abc" }, limit: 1 })
    assert.deepEqual(listed, [rest])
    await db.same((store) => store.count("media", { ownerId: "u1" }))
    await db.same(async (store) => ids(await store.find("media", { ownerId: "u2" })))
    const stored = await sql<{ owner_id: string; size: number; mime: string }[]>`
      select owner_id, size, mime from public.media_blobs where id = any(${sql.array([`${db.prefix}img_abc`, `${db.prefix}img_def`])}::text[]) order by size desc
    `
    assert.deepEqual(stored.map((row) => ({ ...row })), [
      { owner_id: "u1", size: 70_000, mime: "image/png" },
      { owner_id: "u2", size: 10, mime: "image/webp" },
    ])
    // A new picture under the same id replaces the old one.
    await db.postgres.put("media", { ...image, blob: new Blob([bytes.slice(0, 5)], { type: "image/png" }) })
    assert.equal((await (await db.postgres.get<MediaRecord>("media", "img_abc"))?.blob.arrayBuffer())?.byteLength, 5)
    await db.memory.delete("media", "img_abc")
    await db.postgres.delete("media", "img_abc")
    await db.same((store) => store.get("media", "img_abc"))
    const [left] = await sql<{ count: number }[]>`select count(*)::integer as count from public.media_blobs where id = ${`${db.prefix}img_abc`}`
    assert.equal(left.count, 0)
    assert.equal(await db.postgres.get("media", "img_nothing"), null)
  })

  await test("clearAll empties only its own prefix, records and images alike, and refuses without one", async () => {
    const mine = pair()
    const theirs = pair()
    await mine.postgres.put("users", { id: "u1", name: "mine" })
    await theirs.postgres.put("users", { id: "u1", name: "theirs" })
    await mine.postgres.put("media", { id: "img_1", ownerId: "u1", blob: new Blob(["x"], { type: "image/png" }), mime: "image/png", width: 1, height: 1, createdAt: "2026-10-01T00:00:00.000Z" })
    await mine.postgres.clearAll()
    assert.equal(await mine.postgres.get("users", "u1"), null)
    assert.equal(await mine.postgres.get("media", "img_1"), null)
    assert.deepEqual(await theirs.postgres.get("users", "u1"), { id: "u1", name: "theirs" })
    await assert.rejects(() => createPostgresDb(sql).clearAll(), /only allowed on a prefixed test database/)
  })

  await test("files in a bucket: new ones go there, old ones move, reads and deletes reach it, and a lost one comes back from a backup", async () => {
    const prefix = testPrefix()
    const kept = new Map<string, Buffer>()
    const store: BlobStore = {
      put: async (key, bytes) => void kept.set(key, Buffer.from(bytes)),
      get: async (key) => kept.get(key) ?? null,
      delete: async (key) => void kept.delete(key),
    }
    let bucket: BlobStore | null = null
    const backups = new Map<string, Buffer>()
    const db = createPostgresDb(sql, { collectionPrefix: prefix, files: async () => bucket, recover: async (id, size) => (backups.get(id)?.length === size ? backups.get(id)! : null) })
    made.push(db)
    const file = (id: string, text: string, mime: string): MediaRecord => ({ id, ownerId: "u_ada", blob: new Blob([text], { type: mime }), mime, width: 0, height: 0, createdAt: "2026-12-01T00:00:00Z" })
    const where = async () =>
      (await sql<{ id: string; in_bucket: boolean; size: number }[]>`select id, bytes is null as in_bucket, size from public.media_blobs where starts_with(id, ${prefix}) order by id`).map((row) => [
        row.id.slice(prefix.length),
        row.in_bucket,
        row.size,
      ])
    const text = async (id: string) => (await (await db.get<MediaRecord>("media", id))?.blob.text()) ?? null

    await db.put("media", file("img_old", "old picture", "image/png"))
    bucket = store
    await db.put("media", file("file_book", "%PDF-1.7 a book", "application/pdf"))
    assert.deepEqual(await where(), [["file_book", true, 15], ["img_old", false, 11]], "with a bucket, the database keeps only the note")
    assert.deepEqual([...kept.keys()], [blobKey(`${prefix}file_book`)])
    assert.equal(await text("file_book"), "%PDF-1.7 a book")
    assert.equal((await db.get<MediaRecord>("media", "file_book"))?.blob.type, "application/pdf")

    assert.deepEqual(await moveFilesToBucket(sql, store, { prefix }), { moved: 1, left: 0 })
    assert.deepEqual(await where(), [["file_book", true, 15], ["img_old", true, 11]])
    assert.equal(await text("img_old"), "old picture")

    kept.delete(blobKey(`${prefix}img_old`))
    backups.set(`${prefix}img_old`, Buffer.from("old picture"))
    assert.equal(await text("img_old"), "old picture", "back from the backup")
    assert.ok(kept.has(blobKey(`${prefix}img_old`)), "and kept in the bucket again")
    kept.delete(blobKey(`${prefix}file_book`))
    assert.equal(await db.get("media", "file_book"), null, "a file nobody has reads as no file")

    bucket = null
    kept.delete(blobKey(`${prefix}img_old`))
    assert.equal(await text("img_old"), "old picture", "without a bucket, back from the backup into the database")
    assert.deepEqual((await where())[1], ["img_old", false, 11])

    bucket = store
    await db.put("media", file("img_new", "new", "image/png"))
    await db.delete("media", "img_new")
    assert.ok(!kept.has(blobKey(`${prefix}img_new`)), "deleting a file removes it from the bucket")

    // A bucket that won't take a file: it's kept in the database instead, and moved once the bucket works.
    bucket = { ...store, put: async () => Promise.reject(new Error("403 Forbidden")) }
    await db.put("media", file("img_later", "later", "image/png"))
    assert.deepEqual((await where()).find((row) => row[0] === "img_later"), ["img_later", false, 5])
    assert.equal(await text("img_later"), "later")
    bucket = store
    // It, and img_old from the backup above.
    assert.deepEqual(await moveFilesToBucket(sql, store, { prefix }), { moved: 2, left: 0 })
    assert.deepEqual((await where()).find((row) => row[0] === "img_later"), ["img_later", true, 5])
  })

  await test("two moves into the bucket at once (two servers during a redeploy) lose nothing, and a file deleted on its way leaves nothing behind", async () => {
    const prefix = testPrefix()
    const pause = (ms: number) => new Promise((done) => setTimeout(done, ms))
    for (const gap of [0, 20]) {
      const kept = new Map<string, Buffer>()
      // A bucket a little slow to answer, so the two moves overlap.
      const store: BlobStore = {
        put: async (key, bytes) => (await pause(2 + Math.random() * 6), void kept.set(key, Buffer.from(bytes))),
        get: async (key) => (await pause(2 + Math.random() * 6), kept.get(key) ?? null),
        delete: async (key) => (await pause(2 + Math.random() * 6), void kept.delete(key)),
      }
      for (let index = 0; index < 12; index += 1) {
        await sql`insert into public.media_blobs (id, owner_id, mime, bytes, size) values (${`${prefix}img_${String(index).padStart(2, "0")}`}, 'u_ada', 'image/png', ${Buffer.from(`picture ${index}`)}, 9)`
      }
      const first = moveFilesToBucket(sql, store, { prefix })
      await pause(gap)
      const second = moveFilesToBucket(sql, store, { prefix })
      await sql`delete from public.media_blobs where id = ${`${prefix}img_11`} and bytes is not null`
      await Promise.all([first, second])
      const rows = await sql<{ id: string; in_bucket: boolean }[]>`select id, bytes is null as in_bucket from public.media_blobs where starts_with(id, ${prefix})`
      assert.deepEqual(rows.filter((row) => row.in_bucket && !kept.has(blobKey(row.id))), [], `gap ${gap} ms: every moved file is in the bucket`)
      assert.deepEqual([...kept.keys()].filter((key) => !rows.some((row) => blobKey(row.id) === key)), [], `gap ${gap} ms: nothing in the bucket without a row`)
      await sql`delete from public.media_blobs where starts_with(id, ${prefix})`
    }
  })

  await test("usage: the database, each collection, images, and each writer's writing and images", async () => {
    const { postgres: db, prefix } = pair()
    const options = { collectionPrefix: prefix }
    const words = (count: number, seed: number) => Array.from({ length: count }, (_, index) => `w${(index * seed) % 997}`).join(" ")
    // Ada has two projects (one in the trash), a book on the shelf, one taken off it and a series;
    // Bo has one small project. A page whose project is gone belongs to nobody.
    await db.putMany("projects", [
      { id: "pr_a1", ownerId: "u_ada", revision: 1, title: "Long" },
      { id: "pr_a2", ownerId: "u_ada", revision: 1, title: "Trashed", trashedAt: "2026-10-01T00:00:00.000Z" },
      { id: "pr_b1", ownerId: "u_bo", revision: 1, title: "Short" },
    ])
    await db.putMany("projectDocs", [
      { id: "pr_a1:d1", projectId: "pr_a1", content: `<p>${words(20_000, 7)}</p>`, wordCount: 20_000 },
      { id: "pr_a1:d2", projectId: "pr_a1", content: `<p>${words(5_000, 11)}</p>`, wordCount: 5_000 },
      { id: "pr_a2:d1", projectId: "pr_a2", content: "<p>gone</p>", wordCount: 1 },
      { id: "pr_b1:d1", projectId: "pr_b1", content: "<p>short</p>", wordCount: 1 },
      { id: "pr_lost:d1", projectId: "pr_lost", content: "<p>orphan</p>", wordCount: 1 },
    ])
    await db.putMany("snapshots", [
      { id: "pr_a1:d1:s1", projectId: "pr_a1", documentId: "d1", content: `<p>${words(3_000, 13)}</p>`, createdAt: "2026-10-01T00:00:00.000Z" },
      { id: "pr_b1:d1:s1", projectId: "pr_b1", documentId: "d1", content: "<p>sh</p>", createdAt: "2026-10-01T00:00:00.000Z" },
    ])
    await db.put("published", { id: "w_a", ownerId: "u_ada", title: "Long", chapters: [{ id: "c1", html: `<p>${words(2_000, 17)}</p>` }] })
    await db.put("unpublished", { id: "w_a2", ownerId: "u_ada", title: "Old", chapters: [], unpublishedAt: "2026-10-01T00:00:00.000Z" })
    await db.put("series", { id: "se_a", ownerId: "u_ada", title: "Saga", bible: [] })
    await db.put("users", { id: "u_ada", handle: "ada" })
    const image = (id: string, ownerId: string, size: number): MediaRecord => ({
      id,
      ownerId,
      blob: new Blob([new Uint8Array(size)], { type: "image/png" }),
      mime: "image/png",
      width: 1,
      height: 1,
      createdAt: "2026-10-01T00:00:00.000Z",
    })
    await db.putMany("media", [image("img_1", "u_ada", 1_000), image("img_2", "u_ada", 2_500), image("img_3", "u_bo", 300)])

    const collections = await collectionUsage(sql, options)
    const of = (collection: string) => collections.find((entry) => entry.collection === collection)
    assert.deepEqual(
      collections.map((entry) => [entry.collection, entry.records]).sort(),
      [["media", 3], ["projectDocs", 5], ["projects", 3], ["published", 1], ["series", 1], ["snapshots", 2], ["unpublished", 1], ["users", 1]],
    )
    assert.ok(collections.every((entry) => entry.bytes > 0))
    assert.deepEqual([...collections].sort((left, right) => right.bytes - left.bytes), collections, "largest first")

    const ada = await writingUsageOf(sql, "u_ada", options)
    const bo = await writingUsageOf(sql, "u_bo", options)
    assert.equal(ada.projects, 2)
    assert.equal(bo.projects, 1)
    assert.equal(ada.bytes, Object.values(ada.parts).reduce((sum, bytes) => sum + bytes, 0))
    assert.ok(ada.parts.pages > bo.parts.pages && ada.parts.snapshots > bo.parts.snapshots && ada.parts.projects > 0)
    assert.ok(ada.parts.books > 0 && ada.parts.series > 0)
    assert.equal(bo.parts.books + bo.parts.series, 0)
    assert.deepEqual(await writingUsageOf(sql, "u_nobody", options), { ownerId: "u_nobody", projects: 0, bytes: 0, parts: { projects: 0, pages: 0, snapshots: 0, books: 0, series: 0 } })
    const everyone = await writingUsageByOwner(sql, options)
    assert.deepEqual(everyone, [ada, bo])
    // Every writer's share adds up to the collections themselves, apart from the page nobody owns.
    assert.equal(ada.parts.projects + bo.parts.projects, of("projects")?.bytes)
    assert.equal(ada.parts.snapshots + bo.parts.snapshots, of("snapshots")?.bytes)
    assert.equal(ada.parts.books, (of("published")?.bytes ?? 0) + (of("unpublished")?.bytes ?? 0))
    assert.ok(ada.parts.pages + bo.parts.pages < (of("projectDocs")?.bytes ?? 0))

    assert.deepEqual(await imageUsage(sql, options), { images: 3, bytes: 3_800 })
    assert.deepEqual(await imageUsageOf(sql, "u_ada", options), { images: 2, bytes: 3_500 })
    assert.deepEqual(await imageUsageOf(sql, "u_nobody", options), { images: 0, bytes: 0 })
    assert.deepEqual(await imageUsageByOwner(sql, options), [
      { ownerId: "u_ada", images: 2, bytes: 3_500 },
      { ownerId: "u_bo", images: 1, bytes: 300 },
    ])

    const storage = await storageUsage(sql, options)
    assert.deepEqual(storage.collections, collections)
    assert.deepEqual({ images: storage.images.images, bytes: storage.images.bytes }, { images: 3, bytes: 3_800 })
    assert.ok(storage.images.tableBytes >= 3_800)
    // The database holds more than records and images: indexes elsewhere, sign-ins, Postgres's own.
    assert.ok(storage.recordsBytes > 0 && storage.databaseBytes > storage.recordsBytes + storage.images.tableBytes)
    assert.ok((await databaseBytes(sql)) > 0)
    assert.ok(storage.roomBytes === null || storage.roomBytes >= 0)
    assert.equal(storage.roomBytes, await writingRoomBytes(sql))
  })

  for (const db of made) await db.clearAll().catch(() => {})
  await sql.end()

  const failed = results.filter((result) => result.error)
  for (const result of results) {
    console.log(`${result.error ? "FAIL" : "pass"}  ${result.name}${result.error ? `\n      ${result.error}` : ""}`)
  }
  console.log(`\n${results.length - failed.length}/${results.length} passed (Postgres and memory agree)`)
  if (failed.length > 0) process.exit(1)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
