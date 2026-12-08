// Where the circle keeps files: the images writers add and the books they upload to read. On Railway they go
// in a bucket of the circle's own (Railway's Storage Buckets: $0.015 a GB a month, a tenth of what a volume
// costs, and the Free plan's one bucket holds 10 GB), so they don't fill the database's disk. Anywhere else,
// and until the bucket is ready, they stay in the database (public.media_blobs).
//
// Where the bucket comes from, the first that's there:
//   1. FILES_BUCKET, FILES_ENDPOINT, FILES_ACCESS_KEY_ID and FILES_SECRET_ACCESS_KEY (with FILES_REGION and
//      FILES_URL_STYLE), which the Railway template sets from its own bucket (deploy/README.md). A circle run
//      some other way can point them at any S3-compatible storage.
//   2. A bucket the circle made itself. Once the owner has connected Railway (Settings → Usage), the
//      five-minute housekeeping finds the project's bucket named "files" or makes one, puts it in the
//      circle's environment, and sets the app's FILES_ variables to reference it (${{files.BUCKET}} and
//      so on), as the template does. Railway redeploys the app with them, and from then on they are (1).
//      0.1.2 and 0.1.3 kept a bucket's keys sealed in the database instead; a bucket kept that way is
//      still used, for this Railway project and environment only.
//
// Files already in the database move to the bucket a few at a time (moveFilesToBucket), and each one is
// read back from the bucket before its copy in the database is let go.
//
// No "server-only" here, so the tests can reach it.

import type postgres from "postgres"
import type { CloudDb, CloudRecord } from "../cloud/local-db"
import type { FileStorageView } from "../usage"
import { blobKey, type BlobStore } from "../cloud/postgres-db"
import { AppProblem } from "./apps"
import type { BackupFileSource } from "./backups/files"
import { S3Client, type S3Config, type S3Options } from "./backups/s3"
import { openJson } from "./crypto"
import { OutboundError } from "./outbound"
import { sharedSql } from "./postgres"
import { findOrCreateBucket, FILES_BUCKET_NAME, railwayIds, RailwayError, pointAppAtBucket } from "./railway"
import { railwayAccess, type RailwayDeps } from "./railway-access"

type Env = Record<string, string | undefined>

export const FILE_STORAGE_ID = "file-storage"
// Tied into the seal, so what's saved can only be opened as the bucket's details.
const SEAL_CONTEXT = "ascrivia:file-storage:v1"
// After a try that didn't work, the housekeeping waits this long before trying again by itself.
export const RETRY_MS = 15 * 60_000

export interface FilesDeps {
  db: CloudDb
  // The key the bucket's details are sealed with (deriveSecret("file-storage")); empty without JWT_SECRET.
  keyHex: string
  env: Env
  now?: () => number
}

// In "accountSecrets", which only the server reads.
interface FileStorageRecord extends CloudRecord {
  // The bucket's S3 details, sealed; null until one is ready.
  sealed: string | null
  projectId: string | null
  environmentId: string | null
  // The bucket's name, for the screen.
  bucket: string | null
  // Why there isn't one yet, in words for the owner.
  problem: string | null
  // When the app's FILES_ variables were pointed at the bucket, for Railway's redeploy to bring them.
  pointedAt?: string | null
  triedAt: string | null
}

/* ---------- which bucket --------------------------------------------------------------------------- */

/** The bucket the server's variables name, or null. */
export function environmentBucket(env: Env): S3Config | null {
  const read = (name: string) => env[name]?.trim() ?? ""
  const [bucket, endpoint, accessKeyId, secretAccessKey] = ["FILES_BUCKET", "FILES_ENDPOINT", "FILES_ACCESS_KEY_ID", "FILES_SECRET_ACCESS_KEY"].map(read)
  if (!bucket || !endpoint || !accessKeyId || !secretAccessKey) return null
  return { endpoint: endpoint.replace(/\/+$/, ""), region: read("FILES_REGION") || "auto", bucket, accessKeyId, secretAccessKey, urlStyle: read("FILES_URL_STYLE") === "path" ? "path" : "virtual" }
}

const loadRecord = (db: CloudDb) => db.get<FileStorageRecord>("accountSecrets", FILE_STORAGE_ID)

/** The bucket this circle made on Railway, when it was made for this project and environment and its details still open. */
async function savedBucket(deps: FilesDeps, record?: FileStorageRecord | null): Promise<S3Config | null> {
  const found = record === undefined ? await loadRecord(deps.db) : record
  const here = railwayIds(deps.env)
  if (!found?.sealed || !deps.keyHex || !here || found.projectId !== here.projectId || found.environmentId !== here.environmentId) return null
  try {
    return openJson<S3Config>(deps.keyHex, found.sealed, SEAL_CONTEXT)
  } catch {
    return null
  }
}

/** The circle's bucket and where its details come from, or null while it has none. */
export async function bucketConfig(deps: FilesDeps): Promise<{ config: S3Config; source: "environment" | "railway" } | null> {
  const fromEnvironment = environmentBucket(deps.env)
  if (fromEnvironment) return { config: fromEnvironment, source: "environment" }
  const saved = await savedBucket(deps)
  return saved ? { config: saved, source: "railway" } : null
}

/** A bucket as somewhere to keep files. */
export function bucketStore(config: S3Config, options?: S3Options): BlobStore {
  const client = new S3Client(config, options)
  return {
    put: (key, bytes, mime) => client.putObject(key, bytes, mime),
    get: (key, maxBytes) => client.getObjectIfThere(key, maxBytes),
    delete: (key) => client.deleteObject(key),
  }
}

/** What a backup copies from the bucket (lib/server/backups/files.ts): every file whose bytes are there. Null without a bucket. */
export async function bucketFileSource(deps: FilesDeps): Promise<BackupFileSource | null> {
  if (!deps.env.DATABASE_URL?.trim()) return null
  const bucket = await bucketConfig(deps)
  if (!bucket) return null
  const store = bucketStore(bucket.config)
  const sql = sharedSql()
  return {
    list: async () => (await sql<{ id: string; size: number }[]>`select id, size from public.media_blobs where bytes is null order by id`).map((row) => ({ id: row.id, size: row.size })),
    read: (id, size) => store.get(blobKey(id), size + 1),
  }
}

/* ---------- making the bucket on Railway ------------------------------------------------------------ */

export interface SetUpDeps extends FilesDeps {
  railway: RailwayDeps
  // Tests: their own storage instead of the bucket's real address.
  s3?: S3Options
}

const words = (error: unknown, fallback: string) =>
  error instanceof AppProblem || error instanceof RailwayError || error instanceof OutboundError ? error.message : fallback

/** Puts a small file in the bucket, reads it back and removes it: the bucket works before anything is kept in it. */
async function checkBucket(config: S3Config, options?: S3Options): Promise<void> {
  const store = bucketStore(config, options)
  const key = `ascrivia-check-${Date.now().toString(36)}.txt`
  const sample = Buffer.from("Ascrivia checked this bucket. This file is safe to delete.\n", "utf8")
  await store.put(key, sample, "text/plain")
  const back = await store.get(key, 1024)
  if (!back?.equals(sample)) throw new AppProblem("The bucket gave back something different from what was put there, so Ascrivia won’t keep files in it.")
  await store.delete(key)
}

export type SetUpOutcome = "ready" | "made" | "waiting" | "not-connected" | "not-railway" | "failed"

// Shown in Settings → Usage → Storage between pointing the app at the bucket and Railway's redeploy.
export const RESTARTING = `Ascrivia has set itself up to use the bucket “${FILES_BUCKET_NAME}”, and Railway is restarting the app to start using it. That takes a minute or two. If this is still here after that, press Try again.`

/**
 * Makes sure the circle has its bucket: on Railway, with Railway connected, it finds or makes the project's
 * bucket named "files", puts it in the circle's environment, and points the app's FILES_ variables at it, so
 * Railway redeploys the app with the bucket (environmentBucket). It does that once, as a redeploy brings the
 * variables; `force` (the owner's button) does it again. After a try that didn't work it waits RETRY_MS before
 * trying again by itself. A bucket whose keys an older version kept is still used, and checked again with
 * `force` or `recheck` (files wouldn't go in); if it stopped working, the app is pointed at the bucket instead.
 */
export async function setUpFileStorage(deps: SetUpDeps, options: { force?: boolean; recheck?: boolean } = {}): Promise<SetUpOutcome> {
  if (environmentBucket(deps.env)) return "ready"
  const here = railwayIds(deps.env)
  if (!here) return "not-railway"
  const record = await loadRecord(deps.db)
  const saved = await savedBucket(deps, record)
  if (saved && !options.force && !options.recheck) return "ready"
  if (saved && (await checkBucket(saved, deps.s3).then(() => true, () => false))) return "ready"
  const now = (deps.now ?? Date.now)()
  const pointed = record?.pointedAt && record.projectId === here.projectId && record.environmentId === here.environmentId
  if (!options.force && pointed) return "waiting"
  if (!options.force && record?.triedAt && now - Date.parse(record.triedAt) < RETRY_MS) return "waiting"
  const access = await railwayAccess(deps.railway).catch(() => null)
  if (!access) return "not-connected"

  const keep = (change: Partial<FileStorageRecord>) =>
    deps.db.put<FileStorageRecord>("accountSecrets", {
      id: FILE_STORAGE_ID,
      // A bucket already in use keeps its details until new ones work: its files are only there.
      sealed: saved ? (record?.sealed ?? null) : null,
      projectId: here.projectId,
      environmentId: here.environmentId,
      bucket: saved ? saved.bucket : null,
      problem: null,
      pointedAt: null,
      triedAt: new Date(now).toISOString(),
      ...change,
    })
  try {
    const bucket = await findOrCreateBucket(deps.env, access)
    if (!bucket.placed) {
      throw new AppProblem(
        "Railway made the bucket, and it’s waiting with the other changes on the project’s canvas. Press Deploy there, and Ascrivia starts using it the next time it tries.",
      )
    }
    await pointAppAtBucket(deps.env, access)
    await keep({ bucket: FILES_BUCKET_NAME, problem: RESTARTING, pointedAt: new Date(now).toISOString() })
    return "made"
  } catch (error) {
    const refused = error instanceof RailwayError && error.denied
    if (!refused && !(error instanceof AppProblem) && !(error instanceof RailwayError) && !(error instanceof OutboundError)) console.error("Making the circle's bucket failed:", error)
    await keep({
      problem: refused
        ? `Railway didn’t let Ascrivia set up its bucket with the access it has. On the project’s canvas, choose Create → Bucket and name it “${FILES_BUCKET_NAME}”, then give the ascrivia service the FILES_ variables the deploying guide lists under Images and books.`
        : words(error, "Ascrivia couldn’t make its bucket just now. It tries again in a few minutes."),
    })
    return "failed"
  }
}

/* ---------- what Settings → Usage shows --------------------------------------------------------------- */

export async function fileStorageView(deps: FilesDeps): Promise<FileStorageView> {
  const fromEnvironment = environmentBucket(deps.env)
  if (fromEnvironment) return { where: "bucket", source: "environment", bucket: fromEnvironment.bucket, problem: null }
  const record = await loadRecord(deps.db)
  const saved = await savedBucket(deps, record)
  const here = railwayIds(deps.env)
  // A problem from another project (a circle restored somewhere new) isn't this one's.
  const problem = record && here && record.projectId === here.projectId ? record.problem : null
  if (saved) return { where: "bucket", source: "railway", bucket: saved.bucket, problem }
  return { where: "database", source: null, bucket: null, problem }
}

/* ---------- moving what's in the database ----------------------------------------------------------- */

export interface MoveOptions {
  // At most this many files, and about this many bytes, at a time: the housekeeping runs every five minutes.
  files?: number
  bytes?: number
  // Tests keep their rows under a prefix.
  prefix?: string
}

/**
 * Moves files whose bytes are in the database to the bucket, oldest first: each is put in the bucket, read
 * back and compared before the database lets its copy go. One that the bucket gives back differently
 * stops the move, and stays where it was.
 */
export async function moveFilesToBucket(sql: postgres.Sql, store: BlobStore, options: MoveOptions = {}): Promise<{ moved: number; left: number }> {
  const prefix = options.prefix ?? ""
  const budget = options.bytes ?? 64 * 1024 * 1024
  // Sizes first, and the bytes one file at a time, so a few big books in the database don't all sit in memory at once.
  const waiting = await sql<{ id: string; size: number }[]>`
    select id, size from public.media_blobs where bytes is not null and starts_with(id, ${prefix}) order by id limit ${options.files ?? 25}
  `
  let moved = 0
  let sent = 0
  for (const entry of waiting) {
    if (moved > 0 && sent + entry.size > budget) break
    const [row] = await sql<{ mime: string; bytes: Buffer | null }[]>`select mime, bytes from public.media_blobs where id = ${entry.id}`
    if (!row?.bytes) continue
    const key = blobKey(entry.id)
    await store.put(key, row.bytes, row.mime)
    const back = await store.get(key, row.bytes.length + 1)
    if (!back?.equals(row.bytes)) throw new Error(`The bucket gave back something different for ${entry.id}, so it stays in the database.`)
    const done = await sql`update public.media_blobs set bytes = null where id = ${entry.id} and bytes is not null`
    if (done.count === 0) {
      // Deleted while it was on its way, so the bucket's copy has nothing pointing at it; or another move
      // (a second server during a redeploy) got there first, and the bucket's copy is the only one.
      const [still] = await sql`select 1 as there from public.media_blobs where id = ${entry.id}`
      if (!still) await store.delete(key).catch(() => undefined)
    } else {
      moved += 1
      sent += row.bytes.length
    }
  }
  const [{ left }] = await sql<{ left: number }[]>`select count(*)::integer as left from public.media_blobs where bytes is not null and starts_with(id, ${prefix})`
  return { moved, left }
}
