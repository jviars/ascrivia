// How projects are kept in Ascrivia's database: the circle's Postgres (lib/cloud/postgres-db.ts), or
// memory in tests (lib/cloud/local-db.ts). A project is three kinds of record:
//
//   projects     the project's own record: who owns it, its revision and dates, its cover, and the
//                project itself with each page summed up as { wordCount, research?, hash }
//   projectDocs  each page, one record each, with its hash
//   snapshots    each snapshot of a page
//
// So a save writes the project's record and just the pages that changed, together in one step
// (CloudDb.commit), and a page's snapshots stay put until someone opens its history. Projects saved
// before this kept every page, snapshots and all, inside the project's record ("layout 1"). They're
// read as they are, and rewritten this way the first time they're opened or saved.

import { documentHash, projectFingerprint, shellJson } from "../project-fingerprint"
import {
  computeContentHash,
  draftSnapshotIds,
  extractEmbeddedSnapshots,
  normalizeSnapshot,
  type DocumentData,
  type DocumentSnapshot,
  type PageSnapshot,
  type AscriviaProject,
  type ResearchItemType,
  type SnapshotSummary,
} from "../project-types"
import { createId, QUERY_LIMIT, type CloudCommit, type CloudDb, type CloudRecord, type CloudWhere, type CloudWrite } from "./local-db"

export const PROJECT_LAYOUT = 2

export interface ProjectRecord extends CloudRecord {
  ownerId: string
  project: AscriviaProject
  // Goes up by one on every save. A save based on an older revision is refused instead of overwriting.
  revision: number
  createdAt: string
  updatedAt: string
  deletedAt: string | null
  draftCompleteAt: string | null
  // Words the project already held when it came into the account; see lib/community/stats.ts.
  importedWords: number
  // A picture the owner chose to show on the cover instead of the typeset title. Kept beside the
  // manuscript rather than in it, so saves from the editor never carry it away. Missing on older projects.
  coverMediaId?: string | null
  // How the record is kept: PROJECT_LAYOUT, or missing on projects from before it.
  layout?: number
  // The text hash (computeContentHash) of each page's newest snapshot, so the editor can tell whether
  // a new one would only repeat it without reading the page's history.
  snapshotHeads?: Record<string, string>
  // Set on a project as it's handed out (never stored): who is opening it. Editors make every change to
  // the text a suggestion (lib/collab/access.ts), so the phone app, which has no writing rooms, learns
  // it here.
  role?: "owner" | "co-writer" | "editor"
}

export interface ProjectSummary {
  id: string
  ownerId: string
  name: string
  wordCount: number
  revision: number
  createdAt: string
  updatedAt: string
  deletedAt: string | null
  draftCompleteAt: string | null
  coverMediaId: string | null
}

export type ProjectStoreErrorCode = "signed-out" | "not-found" | "forbidden" | "conflict" | "incomplete" | "invalid"

export class ProjectStoreError extends Error {
  code: ProjectStoreErrorCode

  constructor(code: ProjectStoreErrorCode, message: string) {
    super(message)
    this.name = "ProjectStoreError"
    this.code = code
  }
}

// What the project's record says about each page.
export interface DocumentSummary {
  wordCount: number
  // Just whether it's research, and what kind; the page has the rest.
  research?: { type: ResearchItemType }
  hash: string
}

export type ProjectShell = Omit<AscriviaProject, "documents"> & { documents: Record<string, DocumentSummary> }

export type StoredProject = Omit<ProjectRecord, "project"> & { project: ProjectShell; layout: typeof PROJECT_LAYOUT }

export interface StoredDocument extends CloudRecord {
  projectId: string
  documentId: string
  hash: string
  document: DocumentData
}

export interface StoredSnapshot extends CloudRecord, Omit<DocumentSnapshot, "id"> {
  projectId: string
  documentId: string
  snapshotId: string
}

// A project has at most this many pages, and a page this long an id.
export const MAX_DOCUMENTS = 10_000
const MAX_DOCUMENT_ID = 200
const MAX_SNAPSHOT_ID = 120
// Ids that would mean something else as keys of a plain object.
const RESERVED_IDS = new Set(["__proto__", "constructor", "prototype"])

export const isStoredLayout = (record: { layout?: unknown } | null | undefined): boolean => record?.layout === PROJECT_LAYOUT

// Ids are encoded, so a page or snapshot id with a colon in it can't run into another record's.
export const documentRecordId = (projectId: string, documentId: string) => `${projectId}:${encodeURIComponent(documentId)}`
export const snapshotRecordId = (projectId: string, documentId: string, snapshotId: string) =>
  `${projectId}:${encodeURIComponent(documentId)}:${encodeURIComponent(snapshotId)}`

export const isDocumentId = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= MAX_DOCUMENT_ID && !RESERVED_IDS.has(value) && !value.includes("\u0000")

const isSnapshotId = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= MAX_SNAPSHOT_ID && !RESERVED_IDS.has(value) && !value.includes("\u0000")

const isObject = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value)

export const summarizeDocument = (document: DocumentData): DocumentSummary => {
  const wordCount = Number(document.wordCount)
  const research = isObject(document.research) && typeof document.research.type === "string" ? { type: document.research.type } : undefined
  return { wordCount: Number.isFinite(wordCount) ? wordCount : 0, ...(research ? { research } : {}), hash: documentHash(document) }
}

// A page as it's kept: without snapshots, which older projects and browsers still carry inside it.
const withoutSnapshots = (document: Record<string, unknown>): DocumentData => {
  const { snapshots: _snapshots, ...rest } = document
  return rest as unknown as DocumentData
}

const documentRecord = (projectId: string, documentId: string, hash: string, document: DocumentData): StoredDocument => ({
  id: documentRecordId(projectId, documentId),
  projectId,
  documentId,
  hash,
  document,
})

// Every record matching where, a page of QUERY_LIMIT at a time, in id order.
const queryAll = async <T extends CloudRecord>(db: CloudDb, collection: "projectDocs" | "snapshots", where: CloudWhere, listing = false): Promise<T[]> => {
  const found: T[] = []
  for (let after: string | null = null; ; ) {
    const page: T[] = await db.query<T>(collection, {
      where: after === null ? where : { ...where, id: { gt: after } },
      orderBy: { field: "id" },
      limit: QUERY_LIMIT,
      listing,
    })
    found.push(...page)
    if (page.length < QUERY_LIMIT) return found
    after = page[page.length - 1].id
  }
}

/* ---------- reading ------------------------------------------------------------------------------ */

// A project put back together from its record and pages, or null when they don't agree yet (a save
// landed between reading the record and reading the pages).
const assemble = (record: StoredProject, stored: StoredDocument[]): ProjectRecord | null => {
  const byId = new Map(stored.map((entry) => [entry.documentId, entry]))
  const documents: Record<string, DocumentData> = {}
  for (const [id, summary] of Object.entries(record.project.documents)) {
    const entry = byId.get(id)
    if (!entry || entry.hash !== summary.hash) return null
    documents[id] = entry.document
  }
  return { ...record, project: { ...record.project, documents } }
}

// A project from before PROJECT_LAYOUT as the editor reads it: its pages without their snapshots.
const legacyAsRecord = (record: ProjectRecord): ProjectRecord => {
  const documents: Record<string, DocumentData> = {}
  for (const [id, document] of Object.entries(record.project?.documents ?? {})) {
    documents[id] = isObject(document) ? withoutSnapshots(document) : document
  }
  return { ...record, project: { ...record.project, documents } }
}

export const loadDocuments = (db: CloudDb, projectId: string) => queryAll<StoredDocument>(db, "projectDocs", { projectId })

// The whole project, pages and all, for anyone allowed to read it (callers check). Null when there's
// no such project. Doesn't change anything, so it suits pages that only read.
export async function loadProject(db: CloudDb, projectId: string): Promise<ProjectRecord | null> {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const record = await db.get<ProjectRecord | StoredProject>("projects", projectId)
    if (!record) return null
    if (!isStoredLayout(record)) return legacyAsRecord(record as ProjectRecord)
    const assembled = assemble(record as StoredProject, await loadDocuments(db, projectId))
    if (assembled) return assembled
  }
  throw new ProjectStoreError("conflict", "This project is being saved right now. Try again in a moment.")
}

/* ---------- writing ------------------------------------------------------------------------------ */

// The project's record and page writes for a whole project (a new one, or one being rewritten from
// layout 1). Snapshots it carries inside its pages come out with the rest.
const splitWholeProject = (projectId: string, project: AscriviaProject) => {
  const documents: Record<string, DocumentSummary> = {}
  const writes: CloudWrite[] = []
  for (const [documentId, raw] of Object.entries(project.documents ?? {})) {
    if (!isDocumentId(documentId)) throw new ProjectStoreError("invalid", "A page in that project has an id Ascrivia can't keep.")
    if (!isObject(raw)) throw new ProjectStoreError("invalid", "A page in that project is missing.")
    const document = withoutSnapshots(raw)
    const summary = summarizeDocument(document)
    documents[documentId] = summary
    writes.push({ collection: "projectDocs", put: documentRecord(projectId, documentId, summary.hash, document) })
  }
  if (Object.keys(documents).length > MAX_DOCUMENTS) throw new ProjectStoreError("invalid", `A project can have at most ${MAX_DOCUMENTS.toLocaleString()} pages.`)
  const shell: ProjectShell = { ...project, documents }
  return { shell, writes, embedded: extractEmbeddedSnapshots(project) }
}

// How many snapshots each page keeps, from the project's settings.
const snapshotLimit = (project: Pick<AscriviaProject, "settings">): number => {
  const limit = Math.round(Number(project.settings?.snapshotSettings?.maxSnapshotsPerDocument))
  return Number.isFinite(limit) ? Math.min(500, Math.max(10, limit)) : 50
}

// Past its limit, a page keeps the last snapshot of each day for a year.
const DAILY_HISTORY_MS = 365 * 86_400_000

export interface SnapshotPlan {
  writes: CloudWrite[]
  // Each touched page's newest snapshot hash.
  heads: Record<string, string>
  // Ids of the given snapshots the account now holds, or has a copy of already.
  stored: string[]
}

const byAge = (left: { createdAt: string; snapshotId: string }, right: { createdAt: string; snapshotId: string }) =>
  left.createdAt === right.createdAt ? left.snapshotId.localeCompare(right.snapshotId) : left.createdAt.localeCompare(right.createdAt)

// Writes that add snapshots to the pages the project has, as the editor would: a snapshot that only
// repeats the page's newest one isn't kept again, and a page keeps its newest `limit`. Snapshots of
// pages the project doesn't have (yet, or any more) are left out of `stored`.
export async function planSnapshots(
  db: CloudDb,
  projectId: string,
  project: Pick<ProjectShell, "documents" | "settings">,
  entries: PageSnapshot[],
  // The snapshots the pages have already, when the caller knows (a new project has none).
  options: { existing?: Map<string, StoredSnapshot[]>; at?: string } = {},
): Promise<SnapshotPlan> {
  const plan: SnapshotPlan = { writes: [], heads: {}, stored: [] }
  const limit = snapshotLimit(project)
  const dailyFrom = new Date(Date.parse(options.at ?? new Date().toISOString()) - DAILY_HISTORY_MS).toISOString()
  // A frozen draft's pages are kept while the draft is: never skipped as a repeat, never pruned.
  const draftPages = draftSnapshotIds(project.settings)
  const isDraftPage = (documentId: string, snapshotId: string) => draftPages.has(`${documentId}\u0000${snapshotId}`)
  const byDocument = new Map<string, DocumentSnapshot[]>()
  for (const entry of entries) {
    if (!isObject(entry) || !isDocumentId(entry.documentId) || !Object.hasOwn(project.documents, entry.documentId)) continue
    const snapshot = normalizeSnapshot(entry.snapshot, "")
    if (!snapshot || !isSnapshotId(snapshot.id)) continue
    // The hash the editor compares with comes from the text itself, never from what was sent.
    const list = byDocument.get(entry.documentId) ?? []
    list.push({ ...snapshot, contentHash: computeContentHash(snapshot.content) })
    byDocument.set(entry.documentId, list)
  }

  for (const [documentId, added] of byDocument) {
    const existing = options.existing
      ? (options.existing.get(documentId) ?? [])
      : await queryAll<StoredSnapshot>(db, "snapshots", { projectId, documentId }, true)
    const kept = existing.map((entry) => ({ createdAt: entry.createdAt, snapshotId: entry.snapshotId, contentHash: entry.contentHash, fresh: false }))
    const ids = new Set(kept.map((entry) => entry.snapshotId))
    for (const snapshot of added.sort((left, right) => byAge({ createdAt: left.createdAt, snapshotId: left.id }, { createdAt: right.createdAt, snapshotId: right.id }))) {
      if (ids.has(snapshot.id)) {
        plan.stored.push(snapshot.id)
        continue
      }
      kept.sort(byAge)
      const newest = kept[kept.length - 1]
      plan.stored.push(snapshot.id)
      if (newest && newest.contentHash === snapshot.contentHash && newest.createdAt <= snapshot.createdAt && !isDraftPage(documentId, snapshot.id)) continue
      ids.add(snapshot.id)
      kept.push({ createdAt: snapshot.createdAt, snapshotId: snapshot.id, contentHash: snapshot.contentHash, fresh: true })
      const { id: snapshotId, ...rest } = snapshot
      const record: StoredSnapshot = { ...rest, id: snapshotRecordId(projectId, documentId, snapshotId), projectId, documentId, snapshotId }
      plan.writes.push({ collection: "snapshots", put: record })
    }
    kept.sort(byAge)
    // Once a page has more than it keeps, the older ones thin to the last of each day, and go after a
    // year. Drafts' pages don't count.
    const prunable = kept.filter((entry) => !isDraftPage(documentId, entry.snapshotId))
    const lastOfDay = new Map(prunable.map((entry) => [entry.createdAt.slice(0, 10), entry.snapshotId]))
    const older = prunable.slice(0, Math.max(0, prunable.length - limit))
    for (const entry of older.filter((item) => item.createdAt < dailyFrom || lastOfDay.get(item.createdAt.slice(0, 10)) !== item.snapshotId)) {
      const id = snapshotRecordId(projectId, documentId, entry.snapshotId)
      plan.writes = plan.writes.filter((write) => !("put" in write) || write.put.id !== id)
      if (!entry.fresh) plan.writes.push({ collection: "snapshots", delete: id })
    }
    const newest = kept[kept.length - 1]
    if (newest) plan.heads[documentId] = newest.contentHash
  }
  return plan
}

const snapshotsOf = async (db: CloudDb, projectId: string, documentIds: string[]) => {
  const writes: CloudWrite[] = []
  for (const documentId of documentIds) {
    for (const entry of await queryAll<StoredSnapshot>(db, "snapshots", { projectId, documentId }, true)) {
      writes.push({ collection: "snapshots", delete: entry.id })
    }
  }
  return writes
}

// A new project in the account, written in one step with its pages and snapshots. Null if a project
// with this id is already there.
export async function storeNewProject(
  db: CloudDb,
  base: Omit<ProjectRecord, "project" | "layout" | "snapshotHeads">,
  project: AscriviaProject,
  snapshots: PageSnapshot[] = [],
): Promise<StoredProject | null> {
  const { shell, writes, embedded } = splitWholeProject(base.id, project)
  const plan = await planSnapshots(db, base.id, shell, [...embedded, ...snapshots], { existing: new Map() })
  const record: StoredProject = { ...base, project: shell, layout: PROJECT_LAYOUT, snapshotHeads: plan.heads }
  return (await db.commit({ collection: "projects", id: base.id, create: record }, [...writes, ...plan.writes])) ? record : null
}

// Rewrites a project from layout 1 in place, keeping its revision so an editor that has it open saves
// on as before. Null if it changed meanwhile.
export async function upgradeProject(db: CloudDb, record: ProjectRecord): Promise<StoredProject | null> {
  if (isStoredLayout(record)) return record as unknown as StoredProject
  const { shell, writes, embedded } = splitWholeProject(record.id, record.project)
  const plan = await planSnapshots(db, record.id, shell, embedded, { existing: new Map() })
  const upgraded: StoredProject = { ...record, project: shell, layout: PROJECT_LAYOUT, snapshotHeads: plan.heads }
  const done = await db.commit(
    { collection: "projects", id: record.id, patch: { project: shell, layout: PROJECT_LAYOUT, snapshotHeads: plan.heads }, ifRevision: record.revision },
    [...writes, ...plan.writes],
  )
  return done ? upgraded : null
}

// The project's record as PROJECT_LAYOUT keeps it (from the listing, so no pages are read), rewriting
// one from layout 1 first. Null if there's no such project.
export async function loadStoredProject(db: CloudDb, projectId: string): Promise<StoredProject | null> {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const listing = (await db.query<StoredProject>("projects", { where: { id: projectId }, limit: 1, listing: true }))[0] ?? null
    if (!listing) return null
    if (isStoredLayout(listing)) return listing
    const whole = await db.get<ProjectRecord>("projects", projectId)
    if (!whole) return null
    const upgraded = await upgradeProject(db, whole)
    if (upgraded) return upgraded
  }
  throw new ProjectStoreError("conflict", "This project is being saved right now. Try again in a moment.")
}

export interface ProjectChangesInput {
  // The project with just the pages that changed, or with all of them.
  project: AscriviaProject
  // Every page the project has now.
  documentIds: string[]
}

export type SaveOutcome =
  | { ok: true; record: StoredProject; fingerprint: string; written: number }
  | { ok: false; reason: "conflict" }
  | { ok: false; reason: "incomplete"; missing: string[] }

// Saves a project on top of `stored` (its record at baseRevision): the project's record, the pages
// that are new or changed, and the removal of pages that are gone, with their snapshots, in one step.
// A page left out of input.project must be unchanged since baseRevision; one the account doesn't have
// makes the save "incomplete", and the editor sends every page instead.
export async function saveProjectChanges(
  db: CloudDb,
  stored: StoredProject,
  input: ProjectChangesInput,
  baseRevision: number,
  now = new Date().toISOString(),
): Promise<SaveOutcome> {
  if (stored.revision !== baseRevision) return { ok: false, reason: "conflict" }
  const ids = input.documentIds
  if (!Array.isArray(ids) || ids.length > MAX_DOCUMENTS || !ids.every(isDocumentId) || new Set(ids).size !== ids.length) {
    throw new ProjectStoreError("invalid", "That save lists its pages wrong, so it wasn't saved.")
  }
  const provided = input.project.documents
  if (!isObject(provided)) throw new ProjectStoreError("invalid", "That project is missing parts it needs, so it wasn't saved.")
  const listed = new Set(ids)
  for (const id of Object.keys(provided)) {
    if (!listed.has(id)) throw new ProjectStoreError("invalid", "That save has a page it doesn't list, so it wasn't saved.")
  }

  const documents: Record<string, DocumentSummary> = {}
  const writes: CloudWrite[] = []
  const missing: string[] = []
  for (const documentId of ids) {
    const raw = provided[documentId]
    const before = Object.hasOwn(stored.project.documents, documentId) ? stored.project.documents[documentId] : undefined
    if (raw === undefined) {
      if (!before?.hash) missing.push(documentId)
      else documents[documentId] = before
      continue
    }
    if (!isObject(raw)) throw new ProjectStoreError("invalid", "A page in that project is missing.")
    const document = withoutSnapshots(raw)
    const summary = summarizeDocument(document)
    documents[documentId] = summary
    if (before?.hash === summary.hash) continue
    writes.push({ collection: "projectDocs", put: documentRecord(stored.id, documentId, summary.hash, document) })
  }
  if (missing.length > 0) return { ok: false, reason: "incomplete", missing }

  const written = writes.length
  const removed = Object.keys(stored.project.documents).filter((id) => !listed.has(id))
  for (const documentId of removed) writes.push({ collection: "projectDocs", delete: documentRecordId(stored.id, documentId) })
  writes.push(...(await snapshotsOf(db, stored.id, removed)))

  const shell: ProjectShell = { ...input.project, documents }
  // Snapshots an older browser sent inside its pages are kept the usual way.
  const plan = await planSnapshots(db, stored.id, shell, extractEmbeddedSnapshots({ documents: provided }))
  writes.push(...plan.writes)
  const heads = { ...(stored.snapshotHeads ?? {}), ...plan.heads }
  for (const documentId of removed) delete heads[documentId]

  const record: StoredProject = { ...stored, project: shell, revision: baseRevision + 1, updatedAt: now, snapshotHeads: heads }
  const done = await db.commit(
    { collection: "projects", id: stored.id, patch: { project: shell, revision: record.revision, updatedAt: now, snapshotHeads: heads }, ifRevision: baseRevision },
    writes,
  )
  if (!done) return { ok: false, reason: "conflict" }
  const hashes = Object.fromEntries(Object.entries(documents).map(([id, summary]) => [id, summary.hash]))
  return { ok: true, record, fingerprint: projectFingerprint(shellJson(shell), hashes), written }
}

/* ---------- snapshots ------------------------------------------------------------------------------ */

const toSummary = (entry: StoredSnapshot): SnapshotSummary => ({
  id: entry.snapshotId,
  createdAt: entry.createdAt,
  ...(entry.note ? { note: entry.note } : {}),
  contentHash: entry.contentHash,
  wordCount: entry.wordCount,
  trigger: entry.trigger,
})

const toSnapshot = (entry: StoredSnapshot): DocumentSnapshot => ({ ...toSummary(entry), content: entry.content })

// A page's snapshots without their text, newest first: all of them, since a page can keep its limit
// and a year of days besides.
export async function listSnapshots(db: CloudDb, projectId: string, documentId: string): Promise<SnapshotSummary[]> {
  const entries = await queryAll<StoredSnapshot>(db, "snapshots", { projectId, documentId }, true)
  return entries.sort((left, right) => byAge(right, left)).map(toSummary)
}

export async function getSnapshot(db: CloudDb, projectId: string, documentId: string, snapshotId: string): Promise<DocumentSnapshot | null> {
  if (!isDocumentId(documentId) || !isSnapshotId(snapshotId)) return null
  const entry = await db.get<StoredSnapshot>("snapshots", snapshotRecordId(projectId, documentId, snapshotId))
  return entry && entry.projectId === projectId && entry.documentId === documentId ? toSnapshot(entry) : null
}

// Every snapshot of every page, for a backup.
export async function exportSnapshots(db: CloudDb, projectId: string): Promise<PageSnapshot[]> {
  const entries = await queryAll<StoredSnapshot>(db, "snapshots", { projectId })
  return entries.sort(byAge).map((entry) => ({ documentId: entry.documentId, snapshot: toSnapshot(entry) }))
}

// A snapshot id for one made on the server.
export const newSnapshotId = () => createId("snapshot")

/* ---------- removing ------------------------------------------------------------------------------ */

// Removes records in one step per batch, alongside a record that stays put until the end (the change
// itself is empty), so even a long book goes in a few requests rather than one per page.
const REMOVE_BATCH = 500
export async function removeRecords(db: CloudDb, anchor: { collection: CloudCommit["collection"]; id: string }, removals: CloudWrite[]): Promise<void> {
  for (let start = 0; start < removals.length; start += REMOVE_BATCH) {
    const batch = removals.slice(start, start + REMOVE_BATCH)
    // The anchor is gone already when someone else finished first; remove what's left one at a time.
    if (!(await db.commit({ collection: anchor.collection, id: anchor.id, patch: {} }, batch))) {
      for (const write of batch) if ("delete" in write) await db.delete(write.collection, write.delete)
    }
  }
}

// A project gone for good: its record, every page, and every snapshot. Callers check who may.
export async function purgeProject(db: CloudDb, projectId: string): Promise<void> {
  const [pages, snapshots] = await Promise.all([
    queryAll<StoredDocument>(db, "projectDocs", { projectId }, true),
    queryAll<StoredSnapshot>(db, "snapshots", { projectId }, true),
  ])
  await removeRecords(db, { collection: "projects", id: projectId }, [
    ...pages.map((entry): CloudWrite => ({ collection: "projectDocs", delete: entry.id })),
    ...snapshots.map((entry): CloudWrite => ({ collection: "snapshots", delete: entry.id })),
  ])
  await db.delete("projects", projectId)
}
