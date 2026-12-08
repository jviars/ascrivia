// How much room the circle's writing takes, measured in its own Postgres, for the Usage screen
// (Settings → Usage): the whole database, each kind of record, images, the books writers upload to read,
// writing rooms, and each writer's share. Images' and books' sizes come from their rows in media_blobs,
// wherever their bytes are: the database, or the circle's bucket (lib/server/files.ts). Read-only, and only sizes and counts: nothing here reads anyone's words.
//
// Sizes are what Postgres keeps on disk for each value, compressed where it compressed it, so they add
// up to a little less than the database itself, which also holds indexes, sign-ins and its own
// bookkeeping.
//
// No "server-only": the checks in scripts/postgres-db-check.ts run these against a test database.

import type postgres from "postgres"
import type { CloudCollection } from "../cloud/local-db"

type Sql = postgres.Sql

export interface UsageOptions {
  // As createPostgresDb's: only records and images stored under this prefix are counted, under their
  // names without it. Tests only; a circle's own records have none.
  collectionPrefix?: string
}

export interface CollectionUsage {
  collection: string
  records: number
  bytes: number
}

export interface ImageUsage {
  images: number
  bytes: number
}

export interface OwnerImageUsage extends ImageUsage {
  // Who added them (null for images from before owners were kept).
  ownerId: string | null
}

export interface BookUsage {
  // Books uploaded to read: an EPUB or a PDF each.
  books: number
  // Their files, with the text the reader opens.
  bytes: number
}

export interface OwnerBookUsage extends BookUsage {
  ownerId: string | null
}

export interface WritingUsage {
  ownerId: string
  // How many projects they have, the trash included.
  projects: number
  // Everything below added up.
  bytes: number
  parts: {
    // Each project's own record: its binder, settings and notes, everything but its pages.
    projects: number
    // The pages themselves.
    pages: number
    // Each page's history.
    snapshots: number
    // Books on the circle's shelf, and ones taken off it but kept a while.
    books: number
    // Series and the story bibles they share.
    series: number
  }
}

export interface StorageUsage {
  // The whole database on disk: everything below, plus indexes, sign-ins and Postgres's own bookkeeping.
  databaseBytes: number
  // Every record (writing, the circle's board, settings) with its indexes.
  recordsBytes: number
  // Images: how many, the pictures' own bytes, and what their table takes on disk.
  images: ImageUsage & { tableBytes: number }
  books: BookUsage
  // Images' and books' bytes kept in the circle's bucket rather than the database.
  bucketBytes: number
  // What writing rooms keep between sessions, or null on a server that doesn't keep them in Postgres.
  roomBytes: number | null
  // Each kind of record, largest first.
  collections: CollectionUsage[]
}

// Where writing rooms keep their edits (server/rooms), counted when they're there.
export const ROOM_TABLES = ["ascrivia_private.collab_rooms", "ascrivia_private.collab_room_updates"] as const

const prefixOf = (options: UsageOptions = {}) => options.collectionPrefix ?? ""

/** The whole database on disk, in bytes. */
export async function databaseBytes(sql: Sql): Promise<number> {
  const [row] = await sql<{ bytes: number }[]>`select pg_database_size(current_database())::float8 as bytes`
  return row.bytes
}

/** How many records each collection holds, and the bytes their data takes, largest first. */
export async function collectionUsage(sql: Sql, options?: UsageOptions): Promise<CollectionUsage[]> {
  const prefix = prefixOf(options)
  const rows = await sql<CollectionUsage[]>`
    select
      substr(collection, ${prefix.length + 1}) as collection,
      count(*)::integer as records,
      coalesce(sum(pg_column_size(data) + coalesce(pg_column_size(listing), 0)), 0)::float8 as bytes
    from public.records
    where starts_with(collection, ${prefix})
    group by collection
    order by bytes desc, collection
  `
  return rows.map((row) => ({ collection: row.collection, records: row.records, bytes: row.bytes }))
}

// Rows that are pictures; the rest are books' files (lib/server/own-books.ts).
const IMAGES_SQL = "mime like 'image/%'"
// Each book is one EPUB or PDF, and the text the reader opens beside an EPUB.
const BOOK_FILES_SQL = "mime in ('application/epub+zip', 'application/pdf')"

/** Every image in the circle: how many, and their bytes. */
export async function imageUsage(sql: Sql, options?: UsageOptions): Promise<ImageUsage> {
  const [row] = await sql<ImageUsage[]>`
    select count(*)::integer as images, coalesce(sum(size), 0)::float8 as bytes
    from public.media_blobs
    where starts_with(id, ${prefixOf(options)}) and ${sql.unsafe(IMAGES_SQL)}
  `
  return { images: row.images, bytes: row.bytes }
}

/** Images by who added them, most bytes first. */
export async function imageUsageByOwner(sql: Sql, options?: UsageOptions): Promise<OwnerImageUsage[]> {
  const rows = await sql<{ owner_id: string | null; images: number; bytes: number }[]>`
    select owner_id, count(*)::integer as images, sum(size)::float8 as bytes
    from public.media_blobs
    where starts_with(id, ${prefixOf(options)}) and ${sql.unsafe(IMAGES_SQL)}
    group by owner_id
    order by bytes desc, owner_id
  `
  return rows.map((row) => ({ ownerId: row.owner_id, images: row.images, bytes: row.bytes }))
}

/** One writer's images. */
export async function imageUsageOf(sql: Sql, ownerId: string, options?: UsageOptions): Promise<ImageUsage> {
  const [row] = await sql<ImageUsage[]>`
    select count(*)::integer as images, coalesce(sum(size), 0)::float8 as bytes
    from public.media_blobs
    where owner_id = ${ownerId} and starts_with(id, ${prefixOf(options)}) and ${sql.unsafe(IMAGES_SQL)}
  `
  return { images: row.images, bytes: row.bytes }
}

/** Every book writers uploaded to read: how many, and their files' bytes. */
export async function bookUsage(sql: Sql, options?: UsageOptions): Promise<BookUsage> {
  const [row] = await sql<BookUsage[]>`
    select (count(*) filter (where ${sql.unsafe(BOOK_FILES_SQL)}))::integer as books, coalesce(sum(size), 0)::float8 as bytes
    from public.media_blobs
    where starts_with(id, ${prefixOf(options)}) and not ${sql.unsafe(IMAGES_SQL)}
  `
  return { books: row.books, bytes: row.bytes }
}

/** Books by who uploaded them, most bytes first. */
export async function bookUsageByOwner(sql: Sql, options?: UsageOptions): Promise<OwnerBookUsage[]> {
  const rows = await sql<{ owner_id: string | null; books: number; bytes: number }[]>`
    select owner_id, (count(*) filter (where ${sql.unsafe(BOOK_FILES_SQL)}))::integer as books, sum(size)::float8 as bytes
    from public.media_blobs
    where starts_with(id, ${prefixOf(options)}) and not ${sql.unsafe(IMAGES_SQL)}
    group by owner_id
    order by bytes desc, owner_id
  `
  return rows.map((row) => ({ ownerId: row.owner_id, books: row.books, bytes: row.bytes }))
}

// The writing collections, and where each one says whose it is: projects, books and series name their
// owner; pages and snapshots (lib/cloud/project-storage.ts) name only their project.
async function writingRows(sql: Sql, options: UsageOptions | undefined, ownerId: string | null): Promise<WritingUsage[]> {
  const name = (collection: CloudCollection) => `${prefixOf(options)}${collection}`
  const owned = () => (ownerId === null ? sql`data ->> 'ownerId' is not null` : sql`data ->> 'ownerId' = ${ownerId}`)
  const rows = await sql<
    { owner_id: string; projects: number; project_bytes: number; page_bytes: number; snapshot_bytes: number; book_bytes: number; series_bytes: number }[]
  >`
    with projects as (
      select id, data ->> 'ownerId' as owner_id, pg_column_size(data) + coalesce(pg_column_size(listing), 0) as bytes
      from public.records
      where collection = ${name("projects")} and ${owned()}
    ),
    pieces as (
      select projects.owner_id, records.collection, pg_column_size(records.data) + coalesce(pg_column_size(records.listing), 0) as bytes
      from public.records
      join projects on projects.id = records.data ->> 'projectId'
      where records.collection in (${name("projectDocs")}, ${name("snapshots")})
    ),
    shelved as (
      select data ->> 'ownerId' as owner_id, collection, pg_column_size(data) + coalesce(pg_column_size(listing), 0) as bytes
      from public.records
      where collection in (${name("published")}, ${name("unpublished")}, ${name("series")}) and ${owned()}
    ),
    parts as (
      select owner_id, 'projects' as part, bytes from projects
      union all
      select owner_id, case when collection = ${name("projectDocs")} then 'pages' else 'snapshots' end, bytes from pieces
      union all
      select owner_id, case when collection = ${name("series")} then 'series' else 'books' end, bytes from shelved
    )
    select
      owner_id,
      (count(*) filter (where part = 'projects'))::integer as projects,
      coalesce(sum(bytes) filter (where part = 'projects'), 0)::float8 as project_bytes,
      coalesce(sum(bytes) filter (where part = 'pages'), 0)::float8 as page_bytes,
      coalesce(sum(bytes) filter (where part = 'snapshots'), 0)::float8 as snapshot_bytes,
      coalesce(sum(bytes) filter (where part = 'books'), 0)::float8 as book_bytes,
      coalesce(sum(bytes) filter (where part = 'series'), 0)::float8 as series_bytes
    from parts
    group by owner_id
  `
  return rows
    .map((row) => {
      const parts = { projects: row.project_bytes, pages: row.page_bytes, snapshots: row.snapshot_bytes, books: row.book_bytes, series: row.series_bytes }
      return { ownerId: row.owner_id, projects: row.projects, bytes: Object.values(parts).reduce((sum, bytes) => sum + bytes, 0), parts }
    })
    .sort((left, right) => right.bytes - left.bytes || (left.ownerId < right.ownerId ? -1 : 1))
}

/** One writer's writing: their projects with every page and snapshot, their books and series. */
export async function writingUsageOf(sql: Sql, ownerId: string, options?: UsageOptions): Promise<WritingUsage> {
  const [row] = await writingRows(sql, options, ownerId)
  return row ?? { ownerId, projects: 0, bytes: 0, parts: { projects: 0, pages: 0, snapshots: 0, books: 0, series: 0 } }
}

/** Every writer's writing, most bytes first (writers with none aren't listed). */
export function writingUsageByOwner(sql: Sql, options?: UsageOptions): Promise<WritingUsage[]> {
  return writingRows(sql, options, null)
}

/** What writing rooms keep in the database, tables and indexes, or null where there are no room tables. */
export async function writingRoomBytes(sql: Sql): Promise<number | null> {
  const [row] = await sql<{ tables: number; bytes: number }[]>`
    select count(*)::integer as tables, coalesce(sum(pg_total_relation_size(found.relation)), 0)::float8 as bytes
    from (select to_regclass(name) as relation from unnest(${sql.array([...ROOM_TABLES])}::text[]) as name) as found
    where found.relation is not null
  `
  return row.tables > 0 ? row.bytes : null
}

/** Everything the Usage screen's storage section shows about the circle as a whole, in one go. */
export async function storageUsage(sql: Sql, options?: UsageOptions): Promise<StorageUsage> {
  const [database, tables, images, books, bucket, roomBytes, collections] = await Promise.all([
    databaseBytes(sql),
    sql<{ records: number; images: number }[]>`
      select
        coalesce(pg_total_relation_size(to_regclass('public.records')), 0)::float8 as records,
        coalesce(pg_total_relation_size(to_regclass('public.media_blobs')), 0)::float8 as images
    `,
    imageUsage(sql, options),
    bookUsage(sql, options),
    sql<{ bytes: number }[]>`select coalesce(sum(size), 0)::float8 as bytes from public.media_blobs where bytes is null and starts_with(id, ${prefixOf(options)})`,
    writingRoomBytes(sql),
    collectionUsage(sql, options),
  ])
  return {
    databaseBytes: database,
    recordsBytes: tables[0].records,
    images: { ...images, tableBytes: tables[0].images },
    books,
    bucketBytes: bucket[0].bytes,
    roomBytes,
    collections,
  }
}
