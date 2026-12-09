// The shape of the circle's records and the database interface every store implements: Postgres on
// the server (postgres-db.ts) and the in-memory store the tests run against (createMemoryDb).
// lib/cloud/projects.ts and lib/community/local-api.ts are the only code that reads it. Also the
// browser's change events, which tell open pages which collections a call changed.

export const CLOUD_COLLECTIONS = [
  "meta",
  "users",
  "projects",
  // A project's pages, one record each, and the snapshots of them (lib/cloud/project-storage.ts).
  "projectDocs",
  "snapshots",
  "media",
  "blocks",
  // The circle itself, with its threads and the replies under them, who follows and has read a thread,
  // and the links that let friends make an account.
  "groups",
  "shares",
  "readerComments",
  "published",
  "workNotes",
  "badgeAwards",
  "activity",
  "notifications",
  "sprints",
  "readerReactions",
  "readingProgress",
  "challenges",
  "challengeEntries",
  "threads",
  "threadComments",
  "threadMarks",
  "groupInvites",
  // The circle's sprints together, and its own pages.
  "groupEvents",
  "eventRsvps",
  "groupPages",
  // Who looks after the circle, and its settings.
  "siteRoles",
  "siteSettings",
  // Problems sent from the account menu, and errors from writers' browsers.
  "feedback",
  // Queries and submissions to agents, magazines, contests and presses (lib/submissions.ts).
  "submissions",
  // Books gathered into a series, with the story bible they share (lib/cloud/series.ts).
  "series",
  // Readers following books and writers, and how far readers get in books.
  "follows",
  "bookReads",
  // Books taken out of the Library, kept a while so they can come back (lib/grace-periods.ts).
  "unpublished",
  // What only the server keeps about getting back in: the owner's spare keys (as hashes) and the one
  // use of the server's recovery code (lib/server/spare-keys.ts, lib/server/recovery.ts). Never
  // reachable from the browser's calls.
  "accountSecrets",
  // The apps the owner turned on, with their settings sealed, and each writer's own switches and settings
  // for the personal ones (lib/server/apps.ts). Only the server reads them.
  "apps",
  "appPreferences",
  // One record per writer for the first-run guide on the desk: whether they hid it, and the steps they did
  // that the circle can't see for itself (lib/server/getting-started.ts). Only the server reads it.
  "gettingStarted",
  // Books writers upload to read, for the one who uploaded it or, when they share it, the circle
  // (lib/server/own-books.ts). Their files are "media" records. Only the server reads them.
  "ownBooks",
  // What each reader keeps about the Library's books (its status, shelves and how far they got) and the
  // shelves they made (lib/server/library.ts). Only the server reads them, for that reader.
  "libraryEntries",
  "shelves",
  // The circle's book clubs, who's in each and what they said about each chapter (lib/server/book-clubs.ts).
  // Only the server reads them, and sends a chapter's thread only to members who've read that far.
  "bookClubs",
  "bookClubMembers",
  "bookClubPosts",
  // Critique swaps the circle's writers put up, and the offers on them (lib/server/critique-swaps.ts). Only
  // the server reads them.
  "critiqueSwaps",
  "critiqueOffers",
  // Round-robin stories and their passages (lib/server/round-robin.ts). Only the server reads them, and
  // sends a story whole only once it's finished.
  "roundRobins",
  "roundRobinPassages",
] as const

export type CloudCollection = (typeof CLOUD_COLLECTIONS)[number]

export interface CloudRecord {
  id: string
}

export type CloudValue = string | number | boolean | null

export type CloudMatch = Record<string, CloudValue>

// A condition on one top-level field: equal to a value, one of several values, within a range of
// strings (ISO dates, and sort keys such as a thread's hotKey), containing some text in any case, or
// a list holding a value or an entry with these fields (a share's grants: { has: { userId } }).
export type CloudCondition =
  | CloudValue
  | { in: CloudValue[] }
  | { gt?: string; gte?: string; lt?: string; lte?: string }
  | { search: string }
  | { has: CloudValue | CloudMatch }

export type CloudWhere = Record<string, CloudCondition>

// One page of a collection. Strings sort by character code, which is why sort keys are built from
// fixed-width digits (lib/community/groups.ts).
export interface CloudQuery {
  where?: CloudWhere
  orderBy?: { field: string; direction?: "asc" | "desc" }
  // At most this many records, and never more than QUERY_LIMIT: queries are for pages.
  limit: number
  // Listings rather than whole records (see toListing), for pages that show titles and counts.
  listing?: boolean
}

export const QUERY_LIMIT = 1000

// Another record written or removed in the same step as a commit.
export type CloudWrite = { collection: CloudCollection; put: CloudRecord } | { collection: CloudCollection; delete: string }

// The record a commit is about: a project with its pages and snapshots changes in one step.
export interface CloudCommit {
  collection: CloudCollection
  id: string
  // Top-level fields to set on the stored record; the others stay as stored. Nothing happens if
  // there's no record. A field can be cleared with null, not undefined.
  patch?: Record<string, unknown>
  // Or a whole new record, written only if none has this id yet.
  create?: CloudRecord
  // With patch: only while the stored record is still at this revision.
  ifRevision?: number
}

export interface CloudDb {
  get<T extends CloudRecord>(collection: CloudCollection, id: string): Promise<T | null>
  // Every record in a collection, as a listing: see toListing for what a listing leaves out.
  getAll<T extends CloudRecord>(collection: CloudCollection): Promise<T[]>
  // Records whose top-level fields equal every value in match, e.g. { ownerId }. A real database
  // answers this from an index instead of loading the whole collection.
  find<T extends CloudRecord>(collection: CloudCollection, match: CloudMatch): Promise<T[]>
  // One sorted page of whole records. Prefer this to getAll and find for anything that grows.
  query<T extends CloudRecord>(collection: CloudCollection, query: CloudQuery): Promise<T[]>
  // How many records meet every condition.
  count(collection: CloudCollection, where?: CloudWhere): Promise<number>
  put<T extends CloudRecord>(collection: CloudCollection, value: T): Promise<void>
  putMany<T extends CloudRecord>(collection: CloudCollection, values: T[]): Promise<void>
  // Writes value only while the stored record is still at expectedRevision, in one step.
  // Returns false, writing nothing, when someone saved a newer revision first.
  putIfRevision<T extends CloudRecord>(collection: CloudCollection, value: T, expectedRevision: number): Promise<boolean>
  // Changes one record and writes or removes others, all or nothing. Returns false, changing nothing,
  // when the record isn't there (or is, for create) or has moved past ifRevision.
  commit(change: CloudCommit, writes?: CloudWrite[]): Promise<boolean>
  delete(collection: CloudCollection, id: string): Promise<void>
  clearAll(): Promise<void>
}

export const matchesRecord = (record: object, match: CloudMatch): boolean =>
  Object.entries(match).every(([key, value]) => (record as Record<string, unknown>)[key] === value)

const meetsCondition = (value: unknown, condition: CloudCondition): boolean => {
  // A field a record doesn't have counts as null, as it does in the database.
  if (condition === null) return value === null || value === undefined
  if (typeof condition !== "object") return value === condition
  if ("in" in condition) return condition.in.some((entry) => entry === value)
  if ("search" in condition) return typeof value === "string" && value.toLowerCase().includes(condition.search.toLowerCase())
  if ("has" in condition) {
    const wanted = condition.has
    if (!Array.isArray(value)) return false
    if (wanted === null || typeof wanted !== "object") return value.some((entry) => entry === wanted)
    return value.some((entry) => Boolean(entry) && typeof entry === "object" && matchesRecord(entry, wanted))
  }
  if (typeof value !== "string") return false
  if (condition.gt !== undefined && !(value > condition.gt)) return false
  if (condition.gte !== undefined && !(value >= condition.gte)) return false
  if (condition.lt !== undefined && !(value < condition.lt)) return false
  if (condition.lte !== undefined && !(value <= condition.lte)) return false
  return true
}

export const meetsWhere = (record: object, where: CloudWhere = {}): boolean =>
  Object.entries(where).every(([field, condition]) => meetsCondition((record as Record<string, unknown>)[field], condition))

const compareValues = (left: unknown, right: unknown): number => {
  if (left === right) return 0
  if (left === undefined || left === null) return -1
  if (right === undefined || right === null) return 1
  return (left as string | number) < (right as string | number) ? -1 : 1
}

// What the database does for query(), for the store that keeps records in memory.
export const runQuery = <T>(values: T[], query: CloudQuery): T[] => {
  if (!(query.limit > 0) || query.limit > QUERY_LIMIT) throw new Error(`Queries return between 1 and ${QUERY_LIMIT} records.`)
  const matched = values.filter((value) => meetsWhere(value as object, query.where))
  const order = query.orderBy
  if (order) {
    const sign = order.direction === "desc" ? -1 : 1
    matched.sort((left, right) => sign * compareValues((left as Record<string, unknown>)[order.field], (right as Record<string, unknown>)[order.field]))
  }
  return matched.slice(0, query.limit)
}

// Listings never need a published book's chapter text, a project's writing or a snapshot's text: of
// each document a listing keeps only its word count, whether it's research and its hash, which is
// all that lists, stats, permission checks and saves read. getAll returns listings, and so does query
// when asked; get and find always return whole records. A real database then doesn't send every book
// in the library to answer "what's new", or a whole manuscript to check who may save it.
// supabase/migrations/0004_listings.sql and 0005_project_storage.sql do the same in SQL.
export const toListing = <T>(collection: CloudCollection, value: T): T => {
  if (collection === "projects") {
    const project = (value as { project?: { documents?: unknown } }).project
    const documents = project?.documents
    if (!documents || typeof documents !== "object" || Array.isArray(documents)) return value
    const kept: Record<string, Record<string, unknown>> = {}
    for (const [id, document] of Object.entries(documents as Record<string, Record<string, unknown> | null>)) {
      const entry: Record<string, unknown> = {}
      if (document?.wordCount != null) entry.wordCount = document.wordCount
      if (document?.research != null) entry.research = document.research
      if (document?.hash != null) entry.hash = document.hash
      kept[id] = entry
    }
    return { ...value, project: { ...project, documents: kept } }
  }
  if (collection === "snapshots") {
    const { content: _content, ...rest } = value as Record<string, unknown>
    return rest as T
  }
  if (collection !== "published") return value
  const chapters = (value as { chapters?: unknown }).chapters
  if (!Array.isArray(chapters)) return value
  return {
    ...value,
    chapters: chapters.map((chapter) => {
      if (!chapter || typeof chapter !== "object") return chapter
      const { html: _html, ...rest } = chapter as Record<string, unknown>
      return rest
    }),
  }
}

const revisionOf = (record: unknown): unknown => (record as { revision?: unknown } | null | undefined)?.revision

// A commit's other writes, the last one kept where two touch the same record.
export const dedupeWrites = (writes: CloudWrite[]): CloudWrite[] => {
  const byKey = new Map<string, CloudWrite>()
  for (const write of writes) {
    const id = "put" in write ? write.put.id : write.delete
    const key = `${write.collection}\u0000${id}`
    byKey.delete(key)
    byKey.set(key, write)
  }
  return Array.from(byKey.values())
}

// What a commit leaves in place of `current`, or null when it can't go ahead.
const committed = (change: CloudCommit, current: unknown): object | null => {
  if (change.create) return current === undefined || current === null ? change.create : null
  if (current === undefined || current === null) return null
  if (change.ifRevision !== undefined && revisionOf(current) !== change.ifRevision) return null
  // As in the database, a field left undefined in the patch keeps its stored value.
  const patch = Object.fromEntries(Object.entries(change.patch ?? {}).filter(([, value]) => value !== undefined))
  return { ...(current as object), ...patch }
}

export const committedCollections = (change: CloudCommit, writes: CloudWrite[] = []): CloudCollection[] =>
  Array.from(new Set([change.collection, ...writes.map((write) => write.collection)]))

// Ids start with the time they were made, so sorting by id sorts by age (the moderation log, snapshots).
// Ids made within the same millisecond would then fall in random order, so each one takes a later
// time than the last; the random part after it stays random.
let lastIdTime = 0

export const createId = (prefix: string): string => {
  const random =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID().replace(/-/g, "").slice(0, 16)
      : Math.random().toString(36).slice(2, 12)
  lastIdTime = Math.max(Date.now(), lastIdTime + 1)
  return `${prefix}_${lastIdTime.toString(36)}${random}`
}

// Copies plain data the way a round trip through storage would, but keeps Blobs as they are.
const cloneValue = <T>(value: T): T => {
  if (value === null || typeof value !== "object") return value
  if (typeof Blob !== "undefined" && value instanceof Blob) return value
  if (Array.isArray(value)) return value.map((entry) => cloneValue(entry)) as T
  const copy: Record<string, unknown> = {}
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (entry === undefined) continue
    copy[key] = cloneValue(entry)
  }
  return copy as T
}

export function createMemoryDb(): CloudDb {
  const tables = new Map<CloudCollection, Map<string, unknown>>()
  const table = (collection: CloudCollection) => {
    let entries = tables.get(collection)
    if (!entries) {
      entries = new Map()
      tables.set(collection, entries)
    }
    return entries
  }

  return {
    async get<T extends CloudRecord>(collection: CloudCollection, id: string) {
      const value = table(collection).get(id)
      return value === undefined ? null : cloneValue(value as T)
    },
    async getAll<T extends CloudRecord>(collection: CloudCollection) {
      return Array.from(table(collection).values()).map((value) => toListing(collection, cloneValue(value as T)))
    },
    async find<T extends CloudRecord>(collection: CloudCollection, match: CloudMatch) {
      return Array.from(table(collection).values())
        .filter((value) => matchesRecord(value as object, match))
        .map((value) => cloneValue(value as T))
    },
    async query<T extends CloudRecord>(collection: CloudCollection, query: CloudQuery) {
      return runQuery(Array.from(table(collection).values()) as T[], query).map((value) =>
        query.listing ? toListing(collection, cloneValue(value)) : cloneValue(value),
      )
    },
    async count(collection: CloudCollection, where?: CloudWhere) {
      return Array.from(table(collection).values()).filter((value) => meetsWhere(value as object, where)).length
    },
    async put<T extends CloudRecord>(collection: CloudCollection, value: T) {
      table(collection).set(value.id, cloneValue(value))
    },
    async putMany<T extends CloudRecord>(collection: CloudCollection, values: T[]) {
      for (const value of values) table(collection).set(value.id, cloneValue(value))
    },
    async putIfRevision<T extends CloudRecord>(collection: CloudCollection, value: T, expectedRevision: number) {
      if (revisionOf(table(collection).get(value.id)) !== expectedRevision) return false
      table(collection).set(value.id, cloneValue(value))
      return true
    },
    async commit(change: CloudCommit, writes: CloudWrite[] = []) {
      const next = committed(change, table(change.collection).get(change.id))
      if (!next) return false
      table(change.collection).set(change.id, cloneValue(next))
      for (const write of dedupeWrites(writes)) {
        if ("put" in write) table(write.collection).set(write.put.id, cloneValue(write.put))
        else table(write.collection).delete(write.delete)
      }
      return true
    },
    async delete(collection: CloudCollection, id: string) {
      table(collection).delete(id)
    },
    async clearAll() {
      tables.clear()
    },
  }
}

/* ---------- change events ----------------------------------------------
   Every call to the server announces which collections it changed, here and
   in other tabs, so open pages can load fresh data the way a live server
   connection would. */

const CHANGE_CHANNEL = "ascrivia-cloud"

type CloudChangeListener = (collections: CloudCollection[]) => void

const listeners = new Set<CloudChangeListener>()
let channel: BroadcastChannel | null | undefined

const getChannel = (): BroadcastChannel | null => {
  if (channel !== undefined) return channel
  channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(CHANGE_CHANNEL)
  channel?.addEventListener("message", (event: MessageEvent<CloudCollection[]>) => {
    if (Array.isArray(event.data)) notifyListeners(event.data)
  })
  return channel
}

const notifyListeners = (collections: CloudCollection[]) => {
  for (const listener of Array.from(listeners)) listener(collections)
}

export const announceCloudChange = (collections: CloudCollection[]) => {
  notifyListeners(collections)
  getChannel()?.postMessage(collections)
}

export const subscribeCloudChanges = (listener: CloudChangeListener): (() => void) => {
  getChannel()
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
