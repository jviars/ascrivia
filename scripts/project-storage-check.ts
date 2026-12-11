// Checks how projects are kept (lib/cloud/project-storage.ts): in pieces, saved a page at a time,
// projects from before upgraded in place, and snapshots kept apart. Run with `npm run test:projects`.
// `npm run test:projects:postgres` runs the same checks against a real Postgres (TEST_DATABASE_URL,
// brought up to date first: scripts/test-database.ts), each under a throwaway prefix that is cleared
// afterwards.

import assert from "node:assert/strict"
import { createMemoryDb, type CloudCommit, type CloudDb, type CloudRecord, type CloudWrite } from "../lib/cloud/local-db"
import {
  documentRecordId,
  isStoredLayout,
  loadProject,
  PROJECT_LAYOUT,
  snapshotRecordId,
  type StoredDocument,
  type StoredProject,
  type StoredSnapshot,
} from "../lib/cloud/project-storage"
import { createLocalProjectStore, ProjectStoreError, type ProjectRecord, type ProjectStore } from "../lib/cloud/projects"
import { createPostgresDb } from "../lib/cloud/postgres-db"
import type { Share, User } from "../lib/community/types"
import { buildProjectFile, loadProjectFile } from "../lib/project-io"
import { canonicalJson, changedDocumentIds, fingerprintProject, projectState, stateFingerprint } from "../lib/project-fingerprint"
import { computeContentHash, createEmptyProject, normalizeProject, type DocumentData, type DocumentSnapshot, type PageSnapshot, type AscriviaProject } from "../lib/project-types"
import { openTestDatabase, testPrefix } from "./test-database"

const testSql = process.env.COMMUNITY_TEST_DB === "postgres" ? openTestDatabase() : null
const testDbs: CloudDb[] = []

// A database that counts what each commit writes, and how many bytes it sends.
interface Counted extends CloudDb {
  commits: { change: CloudCommit; writes: CloudWrite[]; bytes: number }[]
}

const makeDb = (): Counted => {
  const inner = testSql ? createPostgresDb(testSql, { collectionPrefix: testPrefix() }) : createMemoryDb()
  if (testSql) testDbs.push(inner)
  const commits: Counted["commits"] = []
  return {
    ...inner,
    commits,
    async commit(change, writes = []) {
      commits.push({ change, writes, bytes: JSON.stringify({ change, writes }).length })
      return inner.commit(change, writes)
    },
  }
}

const results: { name: string; error?: string }[] = []

async function test(name: string, run: () => void | Promise<void>) {
  try {
    await run()
    results.push({ name })
  } catch (error) {
    results.push({ name, error: error instanceof Error ? (error.stack ?? error.message) : String(error) })
  }
}

const expectError = async (run: () => Promise<unknown>, code: string) => {
  try {
    await run()
  } catch (error) {
    assert.equal((error as { code?: string }).code, code, `expected ${code}, got ${(error as Error).message}`)
    return
  }
  assert.fail(`expected a ${code} error`)
}

const ADA = "u_ada"
const BO = "u_bo"
const DAY = 86_400_000

// Writers in these tests are new accounts unless a test makes them older: nothing waits on how long
// someone has been in the circle.
const writer = (id: string, createdAt = new Date().toISOString()) => ({ id, handle: id.replace(/^u_/, ""), displayName: id, createdAt }) as unknown as User
const ensureWriter = async (db: CloudDb, userId: string) => {
  if (!(await db.get("users", userId))) await db.put("users", writer(userId))
}
// Each call waits for the writer's account to exist first.
const storeFor = (db: CloudDb, userId: string | null): ProjectStore => {
  const store = createLocalProjectStore(db, () => userId)
  const ready = userId ? ensureWriter(db, userId) : Promise.resolve()
  return new Proxy(store, {
    get(target, key, receiver) {
      const value = Reflect.get(target, key, receiver)
      return typeof value === "function" ? async (...args: unknown[]) => (await ready, (value as (...rest: unknown[]) => unknown).apply(target, args)) : value
    },
  })
}

const page = (base: DocumentData, html: string): DocumentData => ({ ...base, content: html, wordCount: html.replace(/<[^>]*>/g, " ").split(/\s+/).filter(Boolean).length })

// A novel of `chapters` pages of about `words` words each.
const novel = (name: string, chapters: number, words = 300): AscriviaProject => {
  const empty = createEmptyProject(name)
  const base = Object.values(empty.documents)[0]
  const documents: Record<string, DocumentData> = {}
  const children = []
  for (let index = 0; index < chapters; index += 1) {
    const id = `doc-${index}`
    const text = Array.from({ length: words }, (_, word) => `word${(word * 7 + index) % 97}`).join(" ")
    documents[id] = page(base, `<p>${text}</p>`)
    children.push({ id, label: `Chapter ${index + 1}`, type: "document" as const })
  }
  return normalizeProject({ ...empty, treeStructure: [{ id: "root", label: name, type: "folder", children }], documents })
}

const snapshot = (id: string, createdAt: string, content: string, extra: Partial<DocumentSnapshot> = {}): DocumentSnapshot => ({
  id,
  createdAt,
  contentHash: computeContentHash(content),
  content,
  wordCount: 1,
  trigger: "manual",
  ...extra,
})

const edit = (project: AscriviaProject, id: string, html: string): AscriviaProject => ({
  ...project,
  documents: { ...project.documents, [id]: page(project.documents[id], html) },
})

// The save the editor sends: just the pages that changed since `saved`.
const changesFrom = (project: AscriviaProject, saved: AscriviaProject | null) => {
  const ids = changedDocumentIds(projectState(project), saved ? projectState(saved) : null)
  return { project: { ...project, documents: Object.fromEntries(ids.map((id) => [id, project.documents[id]])) }, documentIds: Object.keys(project.documents) }
}

const storedDocs = async (db: CloudDb, projectId: string) =>
  (await db.query<StoredDocument>("projectDocs", { where: { projectId }, limit: 1000 })).map((entry) => entry.documentId).sort()

const storedSnapshots = async (db: CloudDb, projectId: string) => db.query<StoredSnapshot>("snapshots", { where: { projectId }, limit: 1000 })

// A project as it was kept before PROJECT_LAYOUT: whole pages, snapshots inside, in one record.
const legacyRecord = (id: string, project: AscriviaProject, snapshotsByPage: Record<string, DocumentSnapshot[]>, revision = 7): ProjectRecord => ({
  id,
  ownerId: ADA,
  project: {
    ...project,
    documents: Object.fromEntries(Object.entries(project.documents).map(([pageId, document]) => [pageId, { ...document, snapshots: snapshotsByPage[pageId] ?? [] }])),
  } as AscriviaProject,
  revision,
  createdAt: "2026-09-01T00:00:00.000Z",
  updatedAt: "2026-09-02T00:00:00.000Z",
  deletedAt: null,
  draftCompleteAt: null,
  importedWords: 0,
  coverMediaId: "med_1",
})

async function main() {
  await test("commits are all or nothing on this database", async () => {
    const db = makeDb()
    await db.put("projects", { id: "p1", revision: 1, keep: "yes", data: "a" })
    // Moved past the revision: nothing is written, not even the other records.
    assert.equal(await db.commit({ collection: "projects", id: "p1", patch: { data: "b" }, ifRevision: 2 }, [{ collection: "projectDocs", put: { id: "p1:x" } }]), false)
    assert.equal((await db.get<{ id: string; data: string }>("projects", "p1"))?.data, "a")
    assert.equal(await db.get("projectDocs", "p1:x"), null)
    // A patch sets the fields it names, keeps the rest, and leaves undefined ones as they were.
    assert.equal(await db.commit({ collection: "projects", id: "p1", patch: { data: "c", keep: undefined }, ifRevision: 1 }, [{ collection: "projectDocs", put: { id: "p1:x" } }]), true)
    const after = await db.get<{ id: string; data: string; keep: string }>("projects", "p1")
    assert.equal(after?.data, "c")
    assert.equal(after?.keep, "yes")
    assert.ok(await db.get("projectDocs", "p1:x"))
    // Create only if there isn't one; deletes and puts of the same record keep the last.
    assert.equal(await db.commit({ collection: "projects", id: "p1", create: { id: "p1" } }), false)
    assert.equal(await db.commit({ collection: "projects", id: "missing", patch: { data: "x" } }), false)
    assert.equal(
      await db.commit({ collection: "projects", id: "p2", create: { id: "p2", revision: 1 } as CloudRecord }, [
        { collection: "projectDocs", put: { id: "p2:y" } },
        { collection: "projectDocs", delete: "p2:y" },
        { collection: "projectDocs", delete: "p1:x" },
      ]),
      true,
    )
    assert.equal(await db.get("projectDocs", "p2:y"), null)
    assert.equal(await db.get("projectDocs", "p1:x"), null)
  })

  await test("a new project is kept in pieces and reads back as it was", async () => {
    const db = makeDb()
    const store = storeFor(db, ADA)
    const record = await store.create("Ada's Novel")
    const stored = await db.get<StoredProject>("projects", record.id)
    assert.ok(stored && isStoredLayout(stored))
    assert.equal(stored.layout, PROJECT_LAYOUT)
    for (const summary of Object.values(stored.project.documents)) {
      assert.deepEqual(Object.keys(summary).sort(), ["hash", "wordCount"])
    }
    assert.deepEqual(await storedDocs(db, record.id), Object.keys(record.project.documents).sort())
    const again = await store.get(record.id)
    assert.equal(fingerprintProject(again.project), fingerprintProject(record.project))
    assert.equal((await store.list())[0].name, "Ada's Novel")
  })

  await test("saving one changed page writes that page and the project's record, nothing else", async () => {
    const db = makeDb()
    const store = storeFor(db, ADA)
    const imported = await store.importProject(novel("Forty", 40))
    const opened = await store.get(imported.id)
    const edited = edit(opened.project, "doc-7", "<p>A new seventh chapter.</p>")
    db.commits.length = 0
    const receipt = await store.saveChanges(imported.id, changesFrom(edited, opened.project), { baseRevision: opened.revision })
    assert.equal(receipt.revision, opened.revision + 1)
    assert.equal(receipt.fingerprint, stateFingerprint(projectState(edited)))
    assert.equal(db.commits.length, 1)
    const [{ writes }] = db.commits
    assert.deepEqual(writes.map((write) => ("put" in write ? `put ${write.put.id}` : `delete ${write.delete}`)), [`put ${documentRecordId(imported.id, "doc-7")}`])
    const back = await store.get(imported.id)
    assert.equal(fingerprintProject(back.project), fingerprintProject(edited))
    // Sending every page, unchanged ones and all, still writes only the changed one.
    db.commits.length = 0
    const again = edit(back.project, "doc-8", "<p>And the eighth.</p>")
    await store.save(imported.id, again, { baseRevision: back.revision })
    assert.equal(db.commits[0].writes.length, 1)
    // Nothing changed: the project's record moves to the next revision and no page is written.
    db.commits.length = 0
    const same = await store.get(imported.id)
    await store.saveChanges(imported.id, changesFrom(same.project, same.project), { baseRevision: same.revision })
    assert.equal(db.commits[0].writes.length, 0)
  })

  await test("a save is far smaller than the whole project with its history", async () => {
    const db = makeDb()
    const store = storeFor(db, ADA)
    // About 80,000 words in 40 chapters, each with 20 snapshots, the way they used to ride along.
    const book = novel("Long Book", 40, 2000)
    const withHistory = JSON.stringify({
      ...book,
      documents: Object.fromEntries(
        Object.entries(book.documents).map(([id, document]) => [
          id,
          { ...document, snapshots: Array.from({ length: 20 }, (_, index) => snapshot(`s${index}`, `2026-10-0${1 + (index % 9)}T00:00:00.000Z`, document.content)) },
        ]),
      ),
    }).length
    const imported = await store.importProject(book)
    const opened = await store.get(imported.id)
    const edited = edit(opened.project, "doc-3", `${opened.project.documents["doc-3"].content}<p>One more line.</p>`)
    db.commits.length = 0
    const request = JSON.stringify(changesFrom(edited, opened.project)).length
    await store.saveChanges(imported.id, changesFrom(edited, opened.project), { baseRevision: opened.revision })
    const written = db.commits[0].bytes
    console.log(`      autosave of one chapter: ${(request / 1024).toFixed(0)} KB sent, ${(written / 1024).toFixed(0)} KB written; before: ${(withHistory / 1024 / 1024).toFixed(1)} MB each way`)
    assert.ok(request < withHistory / 20, `${request} vs ${withHistory}`)
    assert.ok(written < withHistory / 20, `${written} vs ${withHistory}`)
  })

  await test("adding and deleting pages; a deleted page takes its snapshots with it", async () => {
    const db = makeDb()
    const store = storeFor(db, ADA)
    const imported = await store.importProject(novel("Pages", 3))
    let current = await store.get(imported.id)
    await store.addSnapshots(imported.id, [
      { documentId: "doc-0", snapshot: snapshot("s1", "2026-10-01T00:00:00.000Z", "<p>zero</p>") },
      { documentId: "doc-1", snapshot: snapshot("s2", "2026-10-01T00:00:00.000Z", "<p>one</p>") },
    ])
    current = await store.get(imported.id)
    assert.deepEqual(Object.keys(current.snapshotHeads ?? {}).sort(), ["doc-0", "doc-1"])
    const added = { ...current.project, documents: { ...current.project.documents, "doc-new": page(current.project.documents["doc-0"], "<p>New</p>") } }
    const { "doc-1": _gone, ...remaining } = added.documents as Record<string, DocumentData>
    const next = { ...added, documents: remaining }
    await store.saveChanges(imported.id, changesFrom(next, current.project), { baseRevision: current.revision })
    assert.deepEqual(await storedDocs(db, imported.id), ["doc-0", "doc-2", "doc-new"])
    assert.deepEqual((await storedSnapshots(db, imported.id)).map((entry) => entry.documentId), ["doc-0"])
    const back = await store.get(imported.id)
    assert.deepEqual(Object.keys(back.snapshotHeads ?? {}), ["doc-0"])
    assert.equal(fingerprintProject(back.project), fingerprintProject(next))
  })

  await test("a save that leaves out a page the account doesn't have is refused as incomplete, writing nothing", async () => {
    const db = makeDb()
    const store = storeFor(db, ADA)
    const record = await store.create("Draft")
    const first = Object.keys(record.project.documents)[0]
    const withNew = { ...record.project, documents: { ...record.project.documents, "doc-x": page(record.project.documents[first], "<p>x</p>") } }
    // The editor believes the account has doc-x already, so it doesn't send it.
    await expectError(
      () => store.saveChanges(record.id, { project: { ...withNew, documents: {} }, documentIds: Object.keys(withNew.documents) }, { baseRevision: record.revision }),
      "incomplete",
    )
    assert.equal((await store.get(record.id)).revision, record.revision)
    // Sending every page works.
    const receipt = await store.saveChanges(record.id, { project: withNew, documentIds: Object.keys(withNew.documents) }, { baseRevision: record.revision })
    assert.equal(receipt.fingerprint, stateFingerprint(projectState(withNew)))
  })

  await test("a save from an older revision is refused and writes nothing; of two at once, one wins", async () => {
    const db = makeDb()
    const store = storeFor(db, ADA)
    const record = await store.create("Draft")
    const id = Object.keys(record.project.documents)[0]
    const one = edit(record.project, id, "<p>One</p>")
    const two = edit(record.project, id, "<p>Two</p>")
    const outcomes = await Promise.allSettled([
      store.saveChanges(record.id, changesFrom(one, record.project), { baseRevision: record.revision }),
      store.saveChanges(record.id, changesFrom(two, record.project), { baseRevision: record.revision }),
    ])
    assert.equal(outcomes.filter((outcome) => outcome.status === "fulfilled").length, 1)
    const refused = outcomes.find((outcome) => outcome.status === "rejected") as PromiseRejectedResult
    assert.equal((refused.reason as ProjectStoreError).code, "conflict")
    const back = await store.get(record.id)
    const winner = outcomes[0].status === "fulfilled" ? one : two
    assert.equal(back.project.documents[id].content, winner.documents[id].content)
    await expectError(() => store.saveChanges(record.id, changesFrom(one, record.project), { baseRevision: record.revision }), "conflict")
  })

  await test("saves that don't make sense are refused", async () => {
    const db = makeDb()
    const store = storeFor(db, ADA)
    const record = await store.create("Draft")
    const base = { baseRevision: record.revision }
    const ids = Object.keys(record.project.documents)
    await expectError(() => store.saveChanges(record.id, { project: record.project, documentIds: "nope" as unknown as string[] }, base), "invalid")
    await expectError(() => store.saveChanges(record.id, { project: record.project, documentIds: [...ids, ...ids] }, base), "invalid")
    await expectError(() => store.saveChanges(record.id, { project: record.project, documentIds: [] }, base), "invalid")
    await expectError(() => store.saveChanges(record.id, { project: { ...record.project, documents: { [ids[0]]: "text" as unknown as DocumentData } }, documentIds: ids }, base), "invalid")
    await expectError(() => store.saveChanges(record.id, { project: { ...record.project, documents: { __proto__: record.project.documents[ids[0]] } as never }, documentIds: ["__proto__"] }, base), "invalid")
    await expectError(() => store.saveChanges(record.id, { project: { metadata: null } as unknown as AscriviaProject, documentIds: ids }, base), "invalid")
    await expectError(() => store.saveChanges(record.id, null as never, base), "invalid")
    await expectError(() => store.saveChanges(record.id, changesFrom(record.project, null), { baseRevision: "1" as unknown as number }), "invalid")
    await expectError(() => store.saveChanges(42 as unknown as string, changesFrom(record.project, null), base), "not-found")
    assert.equal((await store.get(record.id)).revision, record.revision)
  })

  await test("a project from before opens as it was, and is upgraded in place keeping its revision and snapshots", async () => {
    const db = makeDb()
    const project = novel("Old", 3)
    const snapshots = {
      "doc-0": [snapshot("a", "2026-09-01T10:00:00.000Z", "<p>first</p>"), snapshot("snapshot-2026-09-02T10:00:00.000Z-1", "2026-09-02T10:00:00.000Z", "<p>second</p>", { note: "kept" })],
      "doc-2": [snapshot("c", "2026-09-03T10:00:00.000Z", "<p>third</p>")],
    }
    await db.put("projects", legacyRecord("prj_old", project, snapshots))
    // Read-only pages read it as it is, without changing it.
    const read = await loadProject(db, "prj_old")
    assert.equal(read && "snapshots" in read.project.documents["doc-0"], false)
    assert.equal(isStoredLayout(await db.get<StoredProject>("projects", "prj_old")), false)
    // Opening it in the editor upgrades it.
    const store = storeFor(db, ADA)
    const opened = await store.get("prj_old")
    assert.equal(opened.revision, 7)
    assert.equal(opened.coverMediaId, "med_1")
    assert.equal(fingerprintProject(opened.project), fingerprintProject(project))
    const stored = await db.get<StoredProject>("projects", "prj_old")
    assert.ok(isStoredLayout(stored))
    assert.equal(stored?.coverMediaId, "med_1")
    const listed = await store.listSnapshots("prj_old", "doc-0")
    assert.deepEqual(listed.map((entry) => entry.id), ["snapshot-2026-09-02T10:00:00.000Z-1", "a"])
    assert.equal(listed[0].note, "kept")
    assert.equal("content" in listed[0], false)
    assert.equal((await store.getSnapshot("prj_old", "doc-0", "a"))?.content, "<p>first</p>")
    assert.equal(opened.snapshotHeads?.["doc-0"], computeContentHash("<p>second</p>"))
    // An editor that had it open before the upgrade saves on at the same revision.
    await store.saveChanges("prj_old", changesFrom(edit(opened.project, "doc-1", "<p>new</p>"), opened.project), { baseRevision: 7 })
    assert.equal((await store.get("prj_old")).revision, 8)
  })

  await test("a project from before that's saved without being opened first is upgraded first, keeping its snapshots", async () => {
    const db = makeDb()
    const project = novel("Old", 2)
    await db.put("projects", legacyRecord("prj_old", project, { "doc-1": [snapshot("z", "2026-09-01T10:00:00.000Z", "<p>z</p>")] }))
    const store = storeFor(db, ADA)
    const edited = edit(project, "doc-0", "<p>changed</p>")
    // The editor has nothing to compare with, so it sends every page.
    await store.save("prj_old", edited, { baseRevision: 7 })
    assert.deepEqual((await store.listSnapshots("prj_old", "doc-1")).map((entry) => entry.id), ["z"])
    assert.equal(fingerprintProject((await store.get("prj_old")).project), fingerprintProject(edited))
  })

  await test("snapshots an older browser sends inside its pages are kept apart, once", async () => {
    const db = makeDb()
    const store = storeFor(db, ADA)
    const record = await store.create("Draft")
    const id = Object.keys(record.project.documents)[0]
    const old = snapshot("old-1", "2026-10-01T00:00:00.000Z", "<p>before</p>")
    const sent = { ...record.project, documents: { [id]: { ...record.project.documents[id], content: "<p>after</p>", snapshots: [old] } } } as unknown as AscriviaProject
    const echoed = await store.save(record.id, sent, { baseRevision: record.revision })
    // An older browser checks the project it gets back against the one it sent.
    assert.equal(canonicalJson(echoed.project), canonicalJson(sent))
    await store.save(record.id, sent, { baseRevision: echoed.revision })
    assert.deepEqual((await store.listSnapshots(record.id, id)).map((entry) => entry.id), ["old-1"])
    const kept = await db.get<StoredDocument>("projectDocs", documentRecordId(record.id, id))
    assert.equal(kept && "snapshots" in kept.document, false)
  })

  await test("the phone app keeps snapshots inside its pages and reads them back with listSnapshots and getSnapshot", async () => {
    const db = makeDb()
    const store = storeFor(db, ADA)
    const record = await store.create("Draft")
    const id = Object.keys(record.project.documents)[0]
    // Ascrivia for phones saves whole projects, with the snapshots it took inside each page (lib/project/project_model.dart in jviars/ascrivia-mobile).
    const taken = snapshot("snapshot-1791500000000-a1b2c", "2026-10-09T12:00:00.000Z", "<p>the first draft</p>", { note: "Before the rewrite" })
    const sent = { ...record.project, documents: { [id]: { ...record.project.documents[id], content: "<p>the second draft</p>", snapshots: [taken] } } } as unknown as AscriviaProject
    await store.save(record.id, sent, { baseRevision: record.revision })
    // Opening the project again gives the page without them; its History asks for them apart.
    const reopened = await store.get(record.id)
    assert.equal("snapshots" in (reopened.project.documents[id] as object), false)
    const listed = await store.listSnapshots(record.id, id)
    assert.deepEqual(listed.map((entry) => [entry.id, entry.note]), [["snapshot-1791500000000-a1b2c", "Before the rewrite"]])
    assert.equal("content" in listed[0], false)
    assert.equal((await store.getSnapshot(record.id, id, listed[0].id))?.content, "<p>the first draft</p>")
  })

  await test("adding snapshots: repeats aren't kept twice, a page keeps its newest, and unsaved pages wait", async () => {
    const db = makeDb()
    const store = storeFor(db, ADA)
    const project = novel("Snaps", 2)
    project.settings.snapshotSettings.maxSnapshotsPerDocument = 10
    const record = await store.importProject(project)
    const entries: PageSnapshot[] = Array.from({ length: 15 }, (_, index) => ({
      documentId: "doc-0",
      snapshot: snapshot(`s${String(index).padStart(2, "0")}`, `2026-10-01T00:00:${String(index).padStart(2, "0")}.000Z`, `<p>version ${index}</p>`),
    }))
    const stored = await store.addSnapshots(record.id, [...entries, { documentId: "doc-unsaved", snapshot: snapshot("u1", "2026-10-02T00:00:00.000Z", "<p>u</p>") }])
    assert.equal(stored.length, 15)
    assert.equal(stored.includes("u1"), false)
    const listed = await store.listSnapshots(record.id, "doc-0")
    assert.equal(listed.length, 10)
    assert.equal(listed[0].id, "s14")
    assert.equal(listed.at(-1)?.id, "s05")
    // The same text again isn't kept, though it counts as held; sending one twice changes nothing.
    const repeat = await store.addSnapshots(record.id, [
      { documentId: "doc-0", snapshot: snapshot("again", "2026-10-03T00:00:00.000Z", "<p>version 14</p>") },
      entries[14],
    ])
    assert.deepEqual(repeat.sort(), ["again", "s14"])
    assert.equal((await store.listSnapshots(record.id, "doc-0")).length, 10)
    // The hash is worked out from the text, not taken from what was sent.
    await store.addSnapshots(record.id, [{ documentId: "doc-1", snapshot: { ...snapshot("lie", "2026-10-04T00:00:00.000Z", "<p>real</p>"), contentHash: "forged" } }])
    assert.equal((await store.get(record.id)).snapshotHeads?.["doc-1"], computeContentHash("<p>real</p>"))
    // Things that aren't snapshots are left out.
    const junk = await store.addSnapshots(record.id, [
      null,
      { documentId: "doc-1" },
      { documentId: "doc-1", snapshot: { createdAt: "x" } },
      { documentId: "doc-1", snapshot: snapshot("bad\u0000id", "2026-10-05T00:00:00.000Z", "<p>n</p>") },
      { documentId: "__proto__", snapshot: snapshot("p", "2026-10-05T00:00:00.000Z", "<p>p</p>") },
    ] as unknown as PageSnapshot[])
    assert.deepEqual(junk, [])
    await expectError(() => store.addSnapshots(record.id, "nope" as unknown as PageSnapshot[]), "invalid")
    await expectError(() => store.addSnapshots(record.id, Array.from({ length: 501 }, () => entries[0])), "invalid")
  })

  await test("page and snapshot ids with colons can't run into each other", async () => {
    const db = makeDb()
    const store = storeFor(db, ADA)
    const base = createEmptyProject("Ids")
    const template = Object.values(base.documents)[0]
    const project = normalizeProject({
      ...base,
      treeStructure: [{ id: "root", label: "Ids", type: "folder", children: [{ id: "a", label: "A", type: "document" }, { id: "a:b", label: "AB", type: "document" }] }],
      documents: { a: page(template, "<p>a</p>"), "a:b": page(template, "<p>ab</p>") },
    })
    const record = await store.importProject(project)
    await store.addSnapshots(record.id, [
      { documentId: "a", snapshot: snapshot("b:c", "2026-10-01T00:00:00.000Z", "<p>from a</p>") },
      { documentId: "a:b", snapshot: snapshot("c", "2026-10-01T00:00:00.000Z", "<p>from a:b</p>") },
    ])
    assert.notEqual(snapshotRecordId(record.id, "a", "b:c"), snapshotRecordId(record.id, "a:b", "c"))
    assert.equal((await store.getSnapshot(record.id, "a", "b:c"))?.content, "<p>from a</p>")
    assert.equal((await store.getSnapshot(record.id, "a:b", "c"))?.content, "<p>from a:b</p>")
    assert.equal(fingerprintProject((await store.get(record.id)).project), fingerprintProject(project))
  })

  await test("only the owner and co-writers reach a project's pages and snapshots", async () => {
    const db = makeDb()
    const ada = storeFor(db, ADA)
    const bo = storeFor(db, BO)
    const record = await ada.importProject(novel("Private", 2))
    await ada.addSnapshots(record.id, [{ documentId: "doc-0", snapshot: snapshot("s", "2026-10-01T00:00:00.000Z", "<p>secret</p>") }])
    await expectError(() => bo.get(record.id), "forbidden")
    await expectError(() => bo.listSnapshots(record.id, "doc-0"), "forbidden")
    await expectError(() => bo.getSnapshot(record.id, "doc-0", "s"), "forbidden")
    await expectError(() => bo.exportSnapshots(record.id), "forbidden")
    await expectError(() => bo.addSnapshots(record.id, [{ documentId: "doc-0", snapshot: snapshot("x", "2026-10-01T00:00:00.000Z", "<p>x</p>") }]), "forbidden")
    await expectError(() => bo.saveChanges(record.id, changesFrom(record.project, null), { baseRevision: record.revision }), "forbidden")
    await expectError(() => storeFor(db, null).listSnapshots(record.id, "doc-0"), "signed-out")
    // Bo's own project can't be used to reach Ada's snapshots.
    const own = await bo.create("Bo's")
    assert.equal(await bo.getSnapshot(own.id, "doc-0", "s"), null)
    // A co-writer can.
    const share: Share = { id: "shr_1", ownerId: ADA, projectId: record.id, chapterIds: null, grants: [{ userId: BO, role: "co-writer", grantedAt: "2026-10-01T00:00:00.000Z" }], createdAt: "2026-10-01T00:00:00.000Z", updatedAt: "2026-10-01T00:00:00.000Z" }
    await db.put("shares", share)
    assert.equal((await bo.getSnapshot(record.id, "doc-0", "s"))?.content, "<p>secret</p>")
    const opened = await bo.get(record.id)
    await bo.saveChanges(record.id, changesFrom(edit(opened.project, "doc-1", "<p>Bo was here</p>"), opened.project), { baseRevision: opened.revision })
    // Only the owner renames, trashes or covers it.
    await expectError(() => bo.rename(record.id, "Mine"), "forbidden")
    await expectError(() => bo.trash(record.id), "forbidden")
  })

  await test("renaming, trashing, covers and finishing a draft never undo a save made meanwhile", async () => {
    const db = makeDb()
    const store = storeFor(db, ADA)
    const record = await store.create("Draft")
    const id = Object.keys(record.project.documents)[0]
    await store.saveChanges(record.id, changesFrom(edit(record.project, id, "<p>Saved</p>"), record.project), { baseRevision: record.revision })
    await db.put("media", { id: "med_ok", ownerId: ADA, blob: new Blob(["x"], { type: "image/png" }), mime: "image/png", width: 1, height: 1, createdAt: "2026-10-01T00:00:00.000Z" })
    await store.trash(record.id)
    await store.restore(record.id)
    await store.setCover(record.id, "med_ok")
    await db.commit({ collection: "projects", id: record.id, patch: { draftCompleteAt: "2026-10-05T00:00:00.000Z" } })
    const back = await store.get(record.id)
    assert.equal(back.project.documents[id].content, "<p>Saved</p>")
    assert.equal(back.revision, record.revision + 1, "fields beside the project don't move its revision")
    assert.equal(back.coverMediaId, "med_ok")
    assert.equal(back.deletedAt, null)
    // A rename is a save of the name: it takes the next revision and keeps the pages.
    const renamed = await store.rename(record.id, "Better Name")
    assert.equal(renamed.name, "Better Name")
    const after = await store.get(record.id)
    assert.equal(after.revision, back.revision + 1)
    assert.equal(after.project.documents[id].content, "<p>Saved</p>")
    assert.equal(after.project.metadata.name, "Better Name")
  })

  await test("a project read while a save lands in between is read again; one that never agrees says so", async () => {
    const db = makeDb()
    const store = storeFor(db, ADA)
    const record = await store.create("Draft")
    const id = Object.keys(record.project.documents)[0]
    // A page that doesn't match what the project's record says (as if read halfway through a save).
    const kept = await db.get<StoredDocument>("projectDocs", documentRecordId(record.id, id))
    assert.ok(kept)
    await db.put<StoredDocument>("projectDocs", { ...kept, hash: "different" })
    await expectError(() => store.get(record.id), "conflict")
    await db.put("projectDocs", kept as StoredDocument)
    assert.ok(await store.get(record.id))
  })

  await test("a .ascrivia file carries every snapshot, and importing it brings them back", async () => {
    const db = makeDb()
    const store = storeFor(db, ADA)
    const record = await store.importProject(novel("Backed Up", 2))
    await store.addSnapshots(record.id, [
      { documentId: "doc-0", snapshot: snapshot("s1", "2026-10-01T00:00:00.000Z", "<p>one</p>", { note: "first" }) },
      { documentId: "doc-1", snapshot: snapshot("s2", "2026-10-02T00:00:00.000Z", "<p>two</p>") },
    ])
    const exported = await store.exportSnapshots(record.id)
    assert.deepEqual(exported.map((entry) => `${entry.documentId}/${entry.snapshot.id}`), ["doc-0/s1", "doc-1/s2"])
    const zip = await buildProjectFile({ project: (await store.get(record.id)).project, snapshots: exported, draftCompleteAt: null, importedWords: 0, cover: null, series: null })
    const loaded = await loadProjectFile(new Uint8Array(await zip.arrayBuffer()))
    const copy = await store.importProject(loaded.project, { snapshots: loaded.snapshots })
    assert.notEqual(copy.id, record.id)
    assert.equal((await store.getSnapshot(copy.id, "doc-0", "s1"))?.note, "first")
    assert.deepEqual((await store.exportSnapshots(copy.id)).map((entry) => entry.snapshot.content), ["<p>one</p>", "<p>two</p>"])
  })

  await test("listings carry each page's word count and hash, and no writing", async () => {
    const db = makeDb()
    const store = storeFor(db, ADA)
    const record = await store.importProject(novel("Listed", 2))
    await store.addSnapshots(record.id, [{ documentId: "doc-0", snapshot: snapshot("s1", "2026-10-01T00:00:00.000Z", "<p>words</p>") }])
    const [listing] = await db.query<StoredProject>("projects", { where: { id: record.id }, limit: 1, listing: true })
    for (const summary of Object.values(listing.project.documents)) assert.deepEqual(Object.keys(summary).sort(), ["hash", "wordCount"])
    const [snapshotListing] = await db.query<StoredSnapshot>("snapshots", { where: { projectId: record.id }, limit: 1, listing: true })
    assert.equal("content" in snapshotListing, false)
    assert.equal((await store.list())[0].wordCount, 600)
  })

  /* ---------- manuscripts and history ---------- */

  await test("an account holds as many manuscripts as it likes, made or brought in, and none is ever read-only", async () => {
    const db = makeDb()
    const store = storeFor(db, ADA)
    const first = await store.create("First")
    await store.create("Second")
    await store.importProject(novel("Imported", 1))
    await store.trash(first.id)
    await store.create("Third")
    assert.equal((await store.list()).length, 3)
    assert.equal((await store.list({ trashed: true })).length, 1)
    const opened = await store.get(first.id)
    assert.equal("readOnly" in opened, false)
    await store.saveChanges(first.id, changesFrom(edit(opened.project, Object.keys(opened.project.documents)[0], "<p>still mine</p>"), opened.project), { baseRevision: opened.revision })
  })

  await test("history shows every snapshot a page keeps, however old, and backups keep every one", async () => {
    const db = makeDb()
    const store = storeFor(db, ADA)
    const record = await store.importProject(novel("History", 1))
    const old = new Date(Date.now() - 60 * DAY).toISOString()
    const recent = new Date(Date.now() - 2 * DAY).toISOString()
    await store.addSnapshots(record.id, [
      { documentId: "doc-0", snapshot: snapshot("old", old, "<p>old</p>") },
      { documentId: "doc-0", snapshot: snapshot("recent", recent, "<p>recent</p>") },
    ])
    assert.deepEqual((await store.listSnapshots(record.id, "doc-0")).map((entry) => entry.id).sort(), ["old", "recent"])
    assert.equal((await store.getSnapshot(record.id, "doc-0", "old"))?.content, "<p>old</p>")
    assert.equal((await store.exportSnapshots(record.id)).length, 2)
  })

  await test("past its limit a page keeps the last snapshot of each day for a year, and history shows all of it", async () => {
    const db = makeDb()
    const store = storeFor(db, ADA)
    const project = novel("A year", 1)
    project.settings.snapshotSettings.maxSnapshotsPerDocument = 10
    const record = await store.importProject(project)
    const daysAgo = (days: number, hour: number) => {
      const at = new Date(Date.now() - days * DAY)
      at.setUTCHours(hour, 0, 0, 0)
      return at.toISOString()
    }
    // A morning and an evening on days across the year, and one from before it.
    const days = [400, 300, 200, 100, 45, 5]
    const old = days.flatMap((ago) => [
      { documentId: "doc-0", snapshot: snapshot(`d${ago}-am`, daysAgo(ago, 9), `<p>${ago} morning</p>`) },
      { documentId: "doc-0", snapshot: snapshot(`d${ago}-pm`, daysAgo(ago, 21), `<p>${ago} evening</p>`) },
    ])
    await store.addSnapshots(record.id, old)
    // A busy start to today, more than the page's ten, all on today's date (minutes before now
    // would cross into yesterday just after midnight).
    const midnight = new Date()
    midnight.setUTCHours(0, 0, 0, 0)
    const today = Array.from({ length: 30 }, (_, index) => ({
      documentId: "doc-0",
      snapshot: snapshot(`t${String(index).padStart(2, "0")}`, new Date(midnight.getTime() + index * 1000).toISOString(), `<p>today ${index}</p>`),
    }))
    await store.addSnapshots(record.id, today.slice(0, 15))
    await store.addSnapshots(record.id, today.slice(15))

    const listed = (await store.listSnapshots(record.id, "doc-0")).map((entry) => entry.id)
    assert.deepEqual(listed.slice(0, 10), today.slice(20).map((entry) => entry.snapshot.id).reverse(), "today's newest ten")
    assert.deepEqual(listed.slice(10), ["d5-pm", "d45-pm", "d100-pm", "d200-pm", "d300-pm"], "the last of each earlier day in the year")
    assert.equal((await store.getSnapshot(record.id, "doc-0", "d300-pm"))?.content, "<p>300 evening</p>")
    assert.equal((await store.exportSnapshots(record.id)).length, 15, "nothing else is kept")
  })

  await test("a frozen draft's pages are kept past the page's limit, and stay as history after the draft goes", async () => {
    const db = makeDb()
    const store = storeFor(db, ADA)
    const project = novel("Drafted", 1)
    project.settings.snapshotSettings.maxSnapshotsPerDocument = 10
    const old = new Date(Date.now() - 60 * DAY).toISOString()
    const content = project.documents["doc-0"].content
    project.settings.drafts = [
      { id: "draft-1", name: "Draft 1", createdAt: old, pages: { "doc-0": { snapshotId: "frozen", words: 1, hash: computeContentHash(content) } }, order: ["doc-0"], titles: { "doc-0": "Scene" }, wordCount: 1 },
    ]
    const record = await store.importProject(project)
    // The page's text as it is: a draft's copy is kept even though it repeats the newest snapshot.
    await store.addSnapshots(record.id, [{ documentId: "doc-0", snapshot: snapshot("before", old, content) }])
    await store.addSnapshots(record.id, [{ documentId: "doc-0", snapshot: snapshot("frozen", old, content, { trigger: "draft" }) }])
    // Twelve more push the page past its ten.
    await store.addSnapshots(
      record.id,
      Array.from({ length: 12 }, (_, index) => ({ documentId: "doc-0", snapshot: snapshot(`n${String(index).padStart(2, "0")}`, new Date(Date.now() - (12 - index) * 60_000).toISOString(), `<p>v${index}</p>`) })),
    )
    const listed = (await store.listSnapshots(record.id, "doc-0")).map((entry) => entry.id)
    assert.ok(listed.includes("frozen"), "the draft's page went")
    assert.ok(listed.includes("before"), "the last ordinary snapshot of that day went")
    assert.equal((await store.getSnapshot(record.id, "doc-0", "frozen"))?.content, content)
    assert.equal(listed.filter((id) => id.startsWith("n")).length, 10)
    // Without the draft, its page is ordinary history again: the last snapshot of its day, kept for a year.
    const reopened = await store.get(record.id)
    await store.save(record.id, normalizeProject({ ...reopened.project, settings: { ...reopened.project.settings, drafts: [] } }), { baseRevision: reopened.revision })
    assert.equal((await store.get(record.id)).project.settings.drafts?.length ?? 0, 0)
    assert.equal((await store.getSnapshot(record.id, "doc-0", "frozen"))?.content, content)
  })

  await test("a co-writer saves alongside the owner, with nothing on either account to unlock it", async () => {
    const db = makeDb()
    const owner = storeFor(db, ADA)
    const record = await owner.create("Together")
    await db.put("shares", {
      id: "shr_together",
      ownerId: ADA,
      projectId: record.id,
      chapterIds: null,
      grants: [{ userId: BO, role: "co-writer", grantedAt: "2026-10-01T00:00:00.000Z" }],
      createdAt: "2026-10-01T00:00:00.000Z",
      updatedAt: "2026-10-01T00:00:00.000Z",
    } satisfies Share)
    const coWriter = storeFor(db, BO)
    const opened = await coWriter.get(record.id)
    assert.equal(opened.role, "co-writer")
    const id = Object.keys(opened.project.documents)[0]
    const saved = await coWriter.saveChanges(record.id, changesFrom(edit(opened.project, id, "<p>mine</p>"), opened.project), { baseRevision: opened.revision })
    const reopened = await owner.get(record.id)
    assert.equal(reopened.revision, saved.revision)
    await owner.saveChanges(record.id, changesFrom(edit(reopened.project, id, "<p>theirs</p>"), reopened.project), { baseRevision: reopened.revision })
  })

  for (const db of testDbs) await db.clearAll().catch(() => {})
  await testSql?.end()

  const failed = results.filter((result) => result.error)
  for (const result of results) {
    console.log(`${result.error ? "FAIL" : "pass"}  ${result.name}${result.error ? `\n      ${result.error}` : ""}`)
  }
  console.log(`\n${results.length - failed.length}/${results.length} passed${testSql ? " (Postgres)" : ""}`)
  if (failed.length > 0) process.exit(1)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
