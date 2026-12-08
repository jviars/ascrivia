// The same CloudDb the tests keep in memory, stored in the circle's Postgres: one row per record in
// public.records (supabase/migrations/0001_records.sql), and each file's bytes (images, and the books
// writers upload) in public.media_blobs (0008_media_blobs.sql) beside its record, or in the circle's
// bucket when it has one (lib/server/files.ts, 0010_files_in_buckets.sql), with only the row's size and
// owner kept here. Server only: it reads and writes every writer's records, so it must only ever run
// after the server has checked who is asking.
//
// It answers as createMemoryDb in lib/cloud/local-db.ts does (scripts/postgres-db-check.ts compares
// the two), with the database doing the work: commits and revision checks run in one statement each
// (commit_records and put_record_if_revision), and filters are ->> comparisons, so the expression
// indexes in the migrations answer equality and lists. Ranges and sorting go by character code as the
// memory store's do, which the database's own language rules wouldn't, so it sorts those pages itself
// rather than reading an index in order: quick at a circle's size. Where the memory store has no order
// to keep (getAll, find, and records that tie in a sort) the database goes by id, and an image's bytes
// come back only from get.

import type postgres from "postgres"
import type { MediaRecord } from "../community/types"
import {
  CLOUD_COLLECTIONS,
  committedCollections,
  dedupeWrites,
  QUERY_LIMIT,
  type CloudCollection,
  type CloudCommit,
  type CloudCondition,
  type CloudDb,
  type CloudMatch,
  type CloudQuery,
  type CloudRecord,
  type CloudWhere,
  type CloudWrite,
} from "./local-db"

type Sql = postgres.Sql
type Fragment = postgres.Fragment

// Rows written in one statement; a longer putMany takes several, in one transaction.
const WRITE_BATCH = 500

/** Somewhere outside the database to keep files' bytes: the circle's bucket (lib/server/files.ts). */
export interface BlobStore {
  put(key: string, bytes: Buffer, mime: string): Promise<void>
  // Null when the bucket doesn't have it.
  get(key: string, maxBytes: number): Promise<Buffer | null>
  delete(key: string): Promise<void>
}

/** Where a file's bytes are kept in a bucket, by the id its row has in media_blobs. */
export const blobKey = (storedId: string) => `media/${storedId}`

export interface PostgresCloudDbOptions {
  // Stored in front of every collection name and image id. Tests use one so they never touch real
  // records, and so clearAll can find theirs.
  collectionPrefix?: string
  // The circle's bucket, or null while it has none: new files go there rather than into media_blobs.
  files?: () => Promise<BlobStore | null>
  // A file the bucket should have and doesn't (a circle restored from a backup into a new bucket): its
  // bytes from the Backups app's copy (lib/server/backups/files.ts), or null.
  recover?: (storedId: string, size: number) => Promise<Buffer | null>
}

export interface PostgresCloudDb extends CloudDb {
  // Collections written through this instance, so a response can tell open pages what to reload.
  readonly changed: ReadonlySet<CloudCollection>
}

// Plain JSON, the way it will come back: undefined fields drop out.
const toJson = (value: unknown) => JSON.parse(JSON.stringify(value)) as postgres.JSONValue

// Field names are written into the query itself (as data ->> 'ownerId', which is what the expression
// indexes are built on), so only plain names are allowed. Values always go in as parameters.
const FIELD = /^[A-Za-z][A-Za-z0-9_]*$/

const checkedField = (field: string) => {
  if (!FIELD.test(field)) throw new Error(`Ascrivia's database can't filter on "${field}".`)
  return field
}

// The text a field has: the row's own id column, or the field's value after ->>, which for a string
// is the string, for a number or true/false its JSON text, and for a missing field or null, null.
const fieldOf = (sql: Sql, field: string): Fragment => (checkedField(field) === "id" ? sql`id` : sql.unsafe(`(data ->> '${field}')`))

type Kind = "string" | "number" | "boolean"

// Whether the field holds this kind of value (the id is always a string).
const holds = (sql: Sql, field: string, kind: Kind): Fragment =>
  checkedField(field) === "id" ? (kind === "string" ? sql`true` : sql`false`) : sql.unsafe(`jsonb_typeof(data -> '${field}') = '${kind}'`)

// Searches match text literally: LIKE's own wildcards (and its escape character) are escaped.
const likePattern = (text: string) => `%${text.replace(/[\\%_]/g, (character) => `\\${character}`)}%`

const joined = (sql: Sql, parts: Fragment[], separator: Fragment): Fragment =>
  parts.reduce((all, part, index) => (index === 0 ? part : sql`${all} ${separator} ${part}`), sql`true`)

// Equal to one of these values the way === is: the same text and the same kind of value, so the
// string "true" never equals true. The ->> comparison is the part an index answers.
const equalsOneOf = (sql: Sql, field: string, values: (string | number | boolean)[]): Fragment => {
  const column = fieldOf(sql, field)
  const kinds = (["string", "number", "boolean"] as const)
    .map((kind) => ({ kind, texts: values.filter((value) => typeof value === kind).map(String) }))
    .filter(({ texts }) => texts.length > 0)
  if (kinds.length === 0) return sql`false`
  const each = kinds.map(({ kind, texts }) => {
    const equal = texts.length === 1 ? sql`${column} = ${texts[0]}` : sql`${column} = any(${sql.array(texts)}::text[])`
    return sql`(${equal} and ${holds(sql, field, kind)})`
  })
  return sql`(${joined(sql, each, sql`or`)})`
}

// Ranges compare strings by character code, as the memory store does (and as sort keys and ISO dates
// are built for), whatever the database's own language rules would say about case or punctuation.
const conditionOf = (sql: Sql, field: string, condition: CloudCondition): Fragment => {
  const column = fieldOf(sql, field)
  // A field a record doesn't have counts as null.
  if (condition === null) return sql`${column} is null`
  if (typeof condition !== "object") return equalsOneOf(sql, field, [condition])
  // Only stored values match: as in the memory store, a missing field never equals null in a list.
  if ("in" in condition) return equalsOneOf(sql, field, condition.in.filter((value): value is string | number | boolean => value !== null))
  if ("search" in condition) return sql`(${column} ilike ${likePattern(condition.search)} and ${holds(sql, field, "string")})`
  // Containment on the whole record, which the GIN index in 0001_records.sql answers: the list holds
  // the value, or an entry with these fields.
  if ("has" in condition) return sql`data @> ${sql.json({ [field]: [condition.has] } as postgres.JSONValue)}::jsonb`
  // Ranges only hold strings: the memory store passes over anything else, even with no bounds.
  const bounds: Fragment[] = [holds(sql, field, "string")]
  if (condition.gt !== undefined) bounds.push(sql`${column} collate "C" > ${condition.gt}`)
  if (condition.gte !== undefined) bounds.push(sql`${column} collate "C" >= ${condition.gte}`)
  if (condition.lt !== undefined) bounds.push(sql`${column} collate "C" < ${condition.lt}`)
  if (condition.lte !== undefined) bounds.push(sql`${column} collate "C" <= ${condition.lte}`)
  return sql`(${joined(sql, bounds, sql`and`)})`
}

const whereOf = (sql: Sql, where: CloudWhere = {}): Fragment =>
  joined(
    sql,
    Object.entries(where).map(([field, condition]) => conditionOf(sql, field, condition)),
    sql`and`,
  )

// Whether a condition already leaves out records without the field, so where they'd sort doesn't matter.
const excludesMissing = (condition: CloudCondition | undefined) => condition !== undefined && condition !== null

// As the memory store sorts: by character code, records without the field first going up and last
// going down, and records that tie in the order they were made (ids start with the time).
const orderOf = (sql: Sql, query: CloudQuery): Fragment => {
  const order = query.orderBy
  if (!order) return sql`order by id`
  const column = fieldOf(sql, order.field)
  const descending = order.direction === "desc"
  const direction = descending ? sql`desc` : sql`asc`
  if (order.field === "id") return sql`order by id collate "C" ${direction}`
  const missing = excludesMissing(query.where?.[order.field]) ? sql`` : descending ? sql`nulls last` : sql`nulls first`
  return sql`order by ${column} collate "C" ${direction} ${missing}, id collate "C"`
}

export function createPostgresDb(sql: Sql, options: PostgresCloudDbOptions = {}): PostgresCloudDb {
  const prefix = options.collectionPrefix ?? ""
  const changed = new Set<CloudCollection>()
  const stored = (collection: CloudCollection) => `${prefix}${collection}`
  // An image's bytes are kept under its id (with the test prefix, so a test's are cleared with it).
  const blobId = (id: string) => `${prefix}${id}`

  // Errors say which step failed, for the server's log; writers see the route's own message.
  const attempt = async <T>(action: string, run: () => Promise<T>): Promise<T> => {
    try {
      return await run()
    } catch (error) {
      throw new Error(`Ascrivia's database couldn't ${action}: ${error instanceof Error ? error.message : String(error)}`, { cause: error })
    }
  }

  const upsertRows = async (target: postgres.ISql, collection: CloudCollection, values: object[]) => {
    for (let start = 0; start < values.length; start += WRITE_BATCH) {
      const rows = values.slice(start, start + WRITE_BATCH).map((value) => toJson(value))
      await target`
        insert into public.records (collection, id, data, updated_at)
        select ${stored(collection)}, entry ->> 'id', entry, now()
        from jsonb_array_elements(${sql.json(rows)}::jsonb) as entry
        on conflict (collection, id) do update set data = excluded.data, updated_at = excluded.updated_at
      `
    }
  }

  // The last value for each id, as writing them one after another would leave (one statement can't
  // write the same row twice).
  const lastOfEach = <T extends CloudRecord>(values: T[]): T[] => Array.from(new Map(values.map((value) => [value.id, value])).values())

  // Files: the bytes go to the bucket when there is one (first, so a row never points at nothing) or
  // into media_blobs, and the record, without them, to records, together with the row.
  const putMedia = async (media: MediaRecord) => {
    const bytes = Buffer.from(await media.blob.arrayBuffer())
    const mime = media.mime || media.blob.type || "application/octet-stream"
    const { blob: _blob, ...rest } = media
    const bucket = (await options.files?.()) ?? null
    let inBucket = false
    if (bucket) {
      try {
        await bucket.put(blobKey(blobId(media.id)), bytes, mime)
        inBucket = true
      } catch (error) {
        // Kept here instead, and moved to the bucket once it works again (lib/server/files.ts).
        console.error(`The bucket didn't take ${media.id}, so it's kept in the database for now:`, error instanceof Error ? error.message : error)
      }
    }
    const kept = inBucket ? null : bytes
    await sql.begin(async (tx) => {
      await tx`
        insert into public.media_blobs (id, owner_id, mime, bytes, size)
        values (${blobId(media.id)}, ${media.ownerId ?? null}, ${mime}, ${kept}, ${bytes.length})
        on conflict (id) do update set owner_id = excluded.owner_id, mime = excluded.mime, bytes = excluded.bytes, size = excluded.size
      `
      await upsertRows(tx, "media", [rest])
    })
  }

  // The bytes of a file whose row says they're in the bucket: from there, or, when the bucket doesn't have
  // them, from a backup, kept again where new files go.
  const bucketBytes = async (storedId: string, size: number, mime: string): Promise<Buffer | null> => {
    const bucket = (await options.files?.()) ?? null
    const found = bucket ? await bucket.get(blobKey(storedId), size + 1) : null
    if (found || !options.recover) return found
    const recovered = await options.recover(storedId, size)
    if (!recovered) return null
    if (bucket) await bucket.put(blobKey(storedId), recovered, mime).catch(() => undefined)
    else await sql`update public.media_blobs set bytes = ${recovered} where id = ${storedId} and bytes is null`
    return recovered
  }

  const getMedia = async (id: string): Promise<MediaRecord | null> => {
    const [row] = await sql<{ data: Omit<MediaRecord, "blob">; mime: string | null; bytes: Buffer | null; size: number | null }[]>`
      select r.data, b.mime, b.bytes, b.size
      from public.records as r
      left join public.media_blobs as b on b.id = ${blobId(id)}
      where r.collection = ${stored("media")} and r.id = ${id}
    `
    // A record whose file is gone reads as no file at all.
    if (!row || row.size === null) return null
    const mime = row.mime ?? row.data.mime
    const bytes = row.bytes ?? (await bucketBytes(blobId(id), row.size, mime))
    if (!bytes) return null
    return { ...row.data, blob: new Blob([new Uint8Array(bytes)], { type: mime }) }
  }

  const readData = async <T>(rows: Promise<{ data: T }[]>) => (await rows).map((row) => row.data)

  return {
    changed,

    get<T extends CloudRecord>(collection: CloudCollection, id: string) {
      return attempt(`read ${collection}`, async () => {
        if (collection === "media") return (await getMedia(id)) as T | null
        const [row] = await sql<{ data: T }[]>`select data from public.records where collection = ${stored(collection)} and id = ${id}`
        return row ? row.data : null
      })
    },

    // Listings come from a view that leaves out chapter text, manuscripts and snapshots' text (see
    // toListing); record_listing in the migrations works them out as each record is saved.
    getAll<T extends CloudRecord>(collection: CloudCollection) {
      return attempt(`read ${collection}`, () =>
        readData(sql<{ data: T }[]>`select data from public.record_listings where collection = ${stored(collection)} order by id`),
      )
    },

    find<T extends CloudRecord>(collection: CloudCollection, match: CloudMatch) {
      return attempt(`read ${collection}`, () =>
        readData(
          sql<{ data: T }[]>`
            select data from public.records
            where collection = ${stored(collection)} and data @> ${sql.json(match as postgres.JSONValue)}::jsonb
            order by id
          `,
        ),
      )
    },

    async query<T extends CloudRecord>(collection: CloudCollection, query: CloudQuery) {
      if (!(query.limit > 0) || query.limit > QUERY_LIMIT) throw new Error(`Queries return between 1 and ${QUERY_LIMIT} records.`)
      // Built before the attempt, so a field that can't be filtered on says so plainly.
      const source = query.listing ? sql`public.record_listings` : sql`public.records`
      const where = whereOf(sql, query.where)
      const order = orderOf(sql, query)
      return attempt(`read ${collection}`, () =>
        readData(
          sql<{ data: T }[]>`
            select data from ${source}
            where collection = ${stored(collection)} and ${where}
            ${order}
            limit ${Math.floor(query.limit)}
          `,
        ),
      )
    },

    async count(collection: CloudCollection, where?: CloudWhere) {
      const conditions = whereOf(sql, where)
      return attempt(`count ${collection}`, async () => {
        const [row] = await sql<{ count: number }[]>`
          select count(*)::integer as count from public.records where collection = ${stored(collection)} and ${conditions}
        `
        return row?.count ?? 0
      })
    },

    async put<T extends CloudRecord>(collection: CloudCollection, value: T) {
      if (collection === "media") await attempt("store that file", () => putMedia(value as unknown as MediaRecord))
      else await attempt(`save ${collection}`, () => upsertRows(sql, collection, [value]))
      changed.add(collection)
    },

    async putMany<T extends CloudRecord>(collection: CloudCollection, values: T[]) {
      if (values.length === 0) return
      if (collection === "media") {
        for (const value of values) await attempt("store that file", () => putMedia(value as unknown as MediaRecord))
      } else {
        const rows = lastOfEach(values)
        await attempt(`save ${collection}`, () =>
          rows.length > WRITE_BATCH ? sql.begin((tx) => upsertRows(tx, collection, rows)) : upsertRows(sql, collection, rows),
        )
      }
      changed.add(collection)
    },

    async putIfRevision<T extends CloudRecord>(collection: CloudCollection, value: T, expectedRevision: number) {
      const wrote = await attempt(`save ${collection}`, async () => {
        const [row] = await sql<{ ok: boolean }[]>`
          select public.put_record_if_revision(${stored(collection)}, ${value.id}, ${sql.json(toJson(value))}::jsonb, ${expectedRevision}::integer) as ok
        `
        return row?.ok === true
      })
      if (wrote) changed.add(collection)
      return wrote
    },

    // One call to commit_records (supabase/migrations/0005_project_storage.sql), which runs in one
    // transaction. Images aren't committed this way; they go through put.
    async commit(change: CloudCommit, writes: CloudWrite[] = []) {
      const kept = dedupeWrites(writes)
      if (change.collection === "media" || kept.some((write) => write.collection === "media")) throw new Error("Images can't be committed with other records.")
      const others = kept.map((write) =>
        "put" in write
          ? { op: "put", collection: stored(write.collection), id: write.put.id, data: toJson(write.put) }
          : { op: "delete", collection: stored(write.collection), id: write.delete },
      )
      const patch = change.create ? null : sql.json(toJson(change.patch ?? {}))
      const create = change.create ? sql.json(toJson(change.create)) : null
      const ifRevision = change.create || change.ifRevision === undefined ? null : change.ifRevision
      const wrote = await attempt(`save ${change.collection}`, async () => {
        const [row] = await sql<{ ok: boolean }[]>`
          select public.commit_records(
            ${stored(change.collection)}, ${change.id}, ${patch}::jsonb, ${create}::jsonb, ${ifRevision}::integer, ${sql.json(others)}::jsonb
          ) as ok
        `
        return row?.ok === true
      })
      if (wrote) for (const collection of committedCollections(change, kept)) changed.add(collection)
      return wrote
    },

    async delete(collection: CloudCollection, id: string) {
      if (collection === "media") {
        const gone = await attempt("delete that image", () =>
          sql.begin(async (tx) => {
            const [row] = await tx<{ in_bucket: boolean }[]>`delete from public.media_blobs where id = ${blobId(id)} returning bytes is null as in_bucket`
            await tx`delete from public.records where collection = ${stored(collection)} and id = ${id}`
            return row?.in_bucket === true
          }),
        )
        // After the rows, so nothing points at a file that's gone. One that can't be removed just now stays in the bucket unused.
        if (gone) {
          const bucket = (await options.files?.().catch(() => null)) ?? null
          await bucket?.delete(blobKey(blobId(id))).catch((error: unknown) => console.warn(`Couldn't remove ${id} from the bucket:`, error instanceof Error ? error.message : error))
        }
      } else {
        await attempt(`delete from ${collection}`, () => sql`delete from public.records where collection = ${stored(collection)} and id = ${id}`)
      }
      changed.add(collection)
    },

    // Only for tests, which keep their records under a prefix. Real data is never wiped this way.
    async clearAll() {
      if (!prefix) throw new Error("clearAll is only allowed on a prefixed test database.")
      await attempt("clear the test records", () =>
        sql.begin(async (tx) => {
          await tx`delete from public.records where collection = any(${sql.array(CLOUD_COLLECTIONS.map((collection) => stored(collection)))}::text[])`
          await tx`delete from public.media_blobs where starts_with(id, ${prefix})`
        }),
      )
      for (const collection of CLOUD_COLLECTIONS) changed.add(collection)
    },
  }
}
