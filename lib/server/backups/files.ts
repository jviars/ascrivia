// The files in the circle's bucket (lib/server/files.ts), in its backups. The nightly dump holds what's in the
// database, files still kept there included. Files kept in the bucket are copied beside the dumps, one file
// each, at ascrivia/<circle>/files/<id>.enc, locked with the same passphrase in the same format as a dump
// (format.ts), so scripts/backup-tool.mjs opens them too. A file never changes once it's kept (a new picture is
// a new id), so each backup copies only what's new. A file deleted from the circle stays in the backups until
// it has been gone longer than the backups that are kept, so restoring any of them still finds it.
//
// Restoring: a circle restored from a dump has every file's row and an empty bucket. When it reads a file the
// bucket doesn't have, recoverFile gets it from here and the circle keeps it again (lib/cloud/postgres-db.ts).
//
// No "server-only" here, so the tests can reach it.

import { encryptBackup, type EncryptOptions } from "./format"
import { folderOf } from "./run"
import type { S3Client } from "./s3"

const DAY_MS = 24 * 60 * 60_000

/** The files a backup copies: those whose bytes are in the bucket. */
export interface BackupFileSource {
  list(): Promise<{ id: string; size: number }[]>
  // Null when the bucket doesn't have it after all.
  read(id: string, size: number): Promise<Buffer | null>
}

export const filesFolderOf = (name: string): string => `${folderOf(name)}files/`

export const fileBackupKey = (name: string, id: string): string => `${filesFolderOf(name)}${encodeURIComponent(id)}.enc`

export interface FileBackupInput {
  name: string
  passphrase: string
  // How many backups are kept, so how many days a deleted file's copy stays.
  keep: number
  source: BackupFileSource
  // Copies whose file has left the circle, and when that was first seen (from the last backup).
  gone: Record<string, string>
  now: Date
  // Copying stops here and goes on at the next backup: each file takes about half a second to lock.
  deadline: number
  encrypt?: EncryptOptions
}

export interface FileBackupResult {
  copied: number
  removed: number
  // New files not copied this time, because time ran out.
  left: number
  gone: Record<string, string>
}

async function* once(bytes: Buffer): AsyncGenerator<Buffer> {
  yield bytes
}

export async function backUpFiles(client: S3Client, input: FileBackupInput): Promise<FileBackupResult> {
  const stored = new Set((await client.list(filesFolderOf(input.name), Number.MAX_SAFE_INTEGER)).map((entry) => entry.key))
  const files = await input.source.list()
  const wanted = new Set(files.map((file) => fileBackupKey(input.name, file.id)))
  let copied = 0
  let left = 0
  for (const file of files) {
    const key = fileBackupKey(input.name, file.id)
    if (stored.has(key)) continue
    if (Date.now() > input.deadline) {
      left += 1
      continue
    }
    const bytes = await input.source.read(file.id, file.size)
    if (!bytes) {
      console.warn(`A file the circle keeps in its bucket isn't there, so it can't be backed up: ${file.id}`)
      continue
    }
    await client.upload(key, encryptBackup(once(bytes), input.passphrase, input.encrypt))
    copied += 1
  }

  let removed = 0
  const gone: Record<string, string> = {}
  const now = input.now.getTime()
  for (const key of stored) {
    if (wanted.has(key)) continue
    const since = input.gone[key] ?? input.now.toISOString()
    if (now - Date.parse(since) > Math.max(1, input.keep) * DAY_MS) {
      await client.deleteObject(key)
      removed += 1
    } else {
      gone[key] = since
    }
  }
  return { copied, removed, left, gone }
}

/** A file's bytes from its copy in the backups, or null when there's none (or it doesn't open). */
export async function recoverFile(client: S3Client, name: string, passphrase: string, id: string, size: number): Promise<Buffer | null> {
  // The locked file: a 48-byte header, then a 16-byte check for every MiB.
  const sealed = await client.getObjectIfThere(fileBackupKey(name, id), size + 48 + 16 * (Math.ceil(size / (1024 * 1024)) + 1) + 1024)
  if (!sealed) return null
  // The reference reader, loaded only when a file is actually being recovered.
  const { decryptBackup } = await import("../../../scripts/backup-tool.mjs")
  const parts: Buffer[] = []
  try {
    for await (const piece of decryptBackup(once(sealed), passphrase)) parts.push(piece as Buffer)
  } catch (error) {
    console.warn(`The backup's copy of ${id} didn't open:`, error instanceof Error ? error.message : error)
    return null
  }
  const bytes = Buffer.concat(parts)
  return bytes.length === size ? bytes : null
}
