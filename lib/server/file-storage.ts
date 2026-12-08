import "server-only"

// The circle's bucket as the server's routes use it (lib/server/files.ts has the logic): where new files
// go, remembered for a few minutes rather than read for every image, the five-minute housekeeping that makes
// the bucket and moves files into it, and getting a file back from a backup when the bucket doesn't have it.

import { createPostgresDb, type BlobStore } from "@/lib/cloud/postgres-db"
import { bucketConfig, bucketStore, moveFilesToBucket, setUpFileStorage, type FilesDeps, type SetUpOutcome } from "./files"
import { sharedSql } from "./postgres"
import { deriveSecret } from "./stack"

// Records only: the bucket's own details are records, and their reads never need a file.
export const fileDeps = (): FilesDeps => ({ db: createPostgresDb(sharedSql()), keyHex: deriveSecret("file-storage"), env: process.env })

interface Held {
  store?: { at: number; value: BlobStore | null }
  // Recovering locks and unlocks with scrypt (128 MiB each), so one at a time.
  recovering?: Promise<unknown>
  // The housekeeping, the owner's button and connecting Railway each tend the bucket: one at a time.
  tending?: Promise<unknown>
  // Files no backup had, so a missing picture doesn't ask the backup storage every time it's shown.
  notInBackups?: Map<string, number>
}

// On globalThis because Next may load this file once for each route that imports it.
const held = (): Held => {
  const holder = globalThis as { __ascriviaFiles?: Held }
  holder.__ascriviaFiles ??= {}
  return holder.__ascriviaFiles
}

const FOUND_MS = 10 * 60_000
const NOT_FOUND_MS = 60_000

/** The circle's bucket, or null while it has none. */
export async function serverFileStore(): Promise<BlobStore | null> {
  const known = held().store
  if (known && Date.now() - known.at < (known.value ? FOUND_MS : NOT_FOUND_MS)) return known.value
  const found = await bucketConfig(fileDeps())
  const value = found ? bucketStore(found.config) : null
  held().store = { at: Date.now(), value }
  return value
}

export const forgetFileStore = () => {
  held().store = undefined
}

/** The housekeeping's part: make the bucket if it's time to, then move a few files into it. One at a time. */
export function tendFileStorage(options: { force?: boolean } = {}): Promise<{ outcome: SetUpOutcome; moved: number; left: number }> {
  const state = held()
  const run = () => tend(options)
  const next = (state.tending ?? Promise.resolve()).then(run, run)
  state.tending = next.catch(() => undefined)
  return next
}

async function tend(options: { force?: boolean }): Promise<{ outcome: SetUpOutcome; moved: number; left: number }> {
  const deps = fileDeps()
  const setUp = async (how: { force?: boolean; recheck?: boolean }) => {
    const outcome = await setUpFileStorage({ ...deps, railway: { db: deps.db, keyHex: deriveSecret("railway-access"), env: process.env } }, how)
    if (outcome === "made") forgetFileStore()
    return outcome
  }
  const outcome = await setUp(options)
  const store = await serverFileStore()
  if (!store) return { outcome, moved: 0, left: 0 }
  try {
    const { moved, left } = await moveFilesToBucket(sharedSql(), store)
    return { outcome, moved, left }
  } catch (error) {
    // Files that wouldn't go in: the bucket's keys may have changed, so they're checked and asked for again.
    await setUp({ recheck: true }).catch(() => undefined)
    throw error
  }
}

/** A file's bytes from the Backups app's copy, when the app is set up; null otherwise. */
export function recoverFromBackup(storedId: string, size: number): Promise<Buffer | null> {
  const state = held()
  state.notInBackups ??= new Map()
  const missedAt = state.notInBackups.get(storedId)
  if (missedAt && Date.now() - missedAt < FOUND_MS) return Promise.resolve(null)
  const run = async (): Promise<Buffer | null> => {
    // Loaded here, so routes that never recover a file don't carry the backup code.
    const [{ isAppOn, loadAppConfig }, { circleFolderName, readSettings }, { recoverFile }, { S3Client }] = await Promise.all([
      import("./apps"),
      import("./backups/run"),
      import("./backups/files"),
      import("./backups/s3"),
    ])
    const deps = { db: createPostgresDb(sharedSql()), keyHex: deriveSecret("apps"), emailKeyHex: deriveSecret("email-config"), env: process.env }
    if (!deps.keyHex || !(await isAppOn(deps, "backups"))) return null
    const stored = await loadAppConfig(deps, "backups")
    if (stored.kind !== "saved") return null
    const settings = readSettings(stored.config)
    return recoverFile(new S3Client(settings.s3), circleFolderName(deps.keyHex), settings.passphrase, storedId, size)
  }
  const next = (state.recovering ?? Promise.resolve())
    .then(run, run)
    .catch((error: unknown) => {
      console.warn(`Couldn't get ${storedId} back from the backups:`, error instanceof Error ? error.message : error)
      return null
    })
    .then((bytes) => {
      if (!bytes) state.notInBackups?.set(storedId, Date.now())
      return bytes
    })
  state.recovering = next
  return next
}
