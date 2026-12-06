// Taking a backup: the dump, locked with the owner's passphrase, sent to their storage, checked, and the oldest
// ones removed. The nightly run and Back up now are the same thing (lib/server/apps/backups.ts), and only one
// runs at a time.
//
//   pg_dump  →  lock with the passphrase (format.ts)  →  upload in parts (s3.ts)  →  check it's listed
//   with the size that was sent  →  remove all but the newest `keep`
//
// It never keeps anything it hasn't checked: a dump that fails half way, an upload that fails half way or a
// file the storage doesn't list afterwards is an error in plain words, and nothing is removed after one.
// Only files this module named itself (ascrivia/<this circle>/<time>.dump.enc) are ever removed, so a bucket
// that is shared with other files, or other circles, loses nothing it shouldn't.
//
// No "server-only" here, so the tests can reach it.

import { createHmac } from "node:crypto"
import { formatSize, type BackupPhase, type BackupsExtra, type StoredBackupView } from "../../apps/backups"
import type { FieldValues } from "../../apps/fields"
import type { CloudDb, CloudRecord } from "../../cloud/local-db"
import { AppProblem } from "../apps"
import type { AppContext } from "../apps/types"
import { OutboundError } from "../outbound"
import { dumpDatabase } from "./dump"
import { encryptBackup, type EncryptOptions } from "./format"
import { S3Client, type S3Config, type StoredObject } from "./s3"

export const DEFAULT_KEEP = 14

/* ---------- names ---------------------------------------------------------------------------------- */

/** A short name for this circle's folder in the bucket, made from its secret, so two circles can share a bucket without ever pruning each other's backups. */
export const circleFolderName = (keyHex: string): string => createHmac("sha256", Buffer.from(keyHex, "hex")).update("ascrivia:backups:folder").digest("hex").slice(0, 10)

export const folderOf = (name: string): string => `ascrivia/${name}/`

/** "20261030T033000Z" */
export const stampOf = (date: Date): string => date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "")

export const keyFor = (name: string, date: Date): string => `${folderOf(name)}${stampOf(date)}.dump.enc`

/** When a backup's file name says it was made, or null if the name isn't one this module gives. */
export function madeAt(key: string, name: string): Date | null {
  const found = new RegExp(`^${folderOf(name)}(\\d{4})(\\d{2})(\\d{2})T(\\d{2})(\\d{2})(\\d{2})Z\\.dump\\.enc$`).exec(key)
  if (!found) return null
  const date = new Date(Date.UTC(Number(found[1]), Number(found[2]) - 1, Number(found[3]), Number(found[4]), Number(found[5]), Number(found[6])))
  // A name with a date that doesn't exist (month 13) isn't one of ours.
  return Number.isNaN(date.getTime()) || stampOf(date) !== key.slice(folderOf(name).length, -".dump.enc".length) ? null : date
}

/** The backups among what a listing found, newest first. Anything else in the folder is left alone. */
export function backupsAmong(objects: StoredObject[], name: string): StoredBackupView[] {
  const found: StoredBackupView[] = []
  for (const object of objects) {
    const at = madeAt(object.key, name)
    if (at) found.push({ key: object.key, at: at.toISOString(), bytes: object.size })
  }
  return found.sort((a, b) => (a.key < b.key ? 1 : a.key > b.key ? -1 : 0))
}

/** Which of the backups to remove so that `keep` remain: all but the newest, and never `except` (the one just made). */
export function toRemove(backups: StoredBackupView[], keep: number, except?: string): StoredBackupView[] {
  return backups.slice(Math.max(1, keep)).filter((backup) => backup.key !== except)
}

/* ---------- the settings --------------------------------------------------------------------------- */

export interface BackupSettings {
  s3: S3Config
  passphrase: string
  keep: number
}

const text = (values: FieldValues, key: string): string => (typeof values[key] === "string" ? (values[key] as string) : "")

/** The owner's saved settings as the backup needs them; an AppProblem if any are missing. */
export function readSettings(values: FieldValues): BackupSettings {
  const s3: S3Config = {
    endpoint: text(values, "endpoint"),
    region: text(values, "region"),
    bucket: text(values, "bucket"),
    accessKeyId: text(values, "accessKeyId"),
    secretAccessKey: text(values, "secretAccessKey"),
  }
  const passphrase = text(values, "passphrase")
  if (Object.values(s3).some((value) => !value) || !passphrase) throw new AppProblem("Backups aren’t set up yet: the storage details and the passphrase are all needed.")
  return { s3, passphrase, keep: typeof values.keep === "number" ? values.keep : DEFAULT_KEEP }
}

/* ---------- what the circle remembers --------------------------------------------------------------- */

const STATE_ID = "app-backups"

// Server-only, like the other records in this collection (lib/cloud/local-db.ts): the last backup and the
// last list of what's in the bucket, so the page opens without asking the storage anything.
interface StateRecord extends CloudRecord {
  stored: StoredBackupView[]
  listedAt: string | null
  last: { at: string; bytes: number } | null
  warning: string | null
}

async function loadState(db: CloudDb): Promise<StateRecord> {
  return (await db.get<StateRecord>("accountSecrets", STATE_ID)) ?? { id: STATE_ID, stored: [], listedAt: null, last: null, warning: null }
}

/* ---------- one at a time, and what the page can see of it ------------------------------------------ */

interface Shared {
  running: { phase: BackupPhase; startedAt: number } | null
  outcome: { at: string; ok: boolean; message: string } | null
}

// On globalThis because Next may load this file once for each route that imports it, and there is only one backup at a time.
const shared = (): Shared => {
  const holder = globalThis as { __ascriviaBackups?: Shared }
  holder.__ascriviaBackups ??= { running: null, outcome: null }
  return holder.__ascriviaBackups
}

/** What the page shows besides the form: the last backup, the list, and how a running one is going. */
export async function describeBackups(context: Pick<AppContext, "db" | "keyHex" | "config">): Promise<BackupsExtra> {
  const state = await loadState(context.db)
  const { running, outcome } = shared()
  const newest = state.stored[0]
  return {
    last: state.last ?? (newest ? { at: newest.at, bytes: newest.bytes } : null),
    stored: state.stored,
    listedAt: state.listedAt,
    keep: typeof context.config.keep === "number" ? context.config.keep : DEFAULT_KEEP,
    folder: context.keyHex ? folderOf(circleFolderName(context.keyHex)) : "",
    running: running ? { phase: running.phase, startedAt: new Date(running.startedAt).toISOString() } : null,
    outcome,
    warning: state.warning ?? null,
  }
}

/** Asks the storage what's in this circle's folder and remembers it. */
export async function refreshStored(context: Pick<AppContext, "db" | "keyHex" | "config" | "now">, client?: S3Client): Promise<void> {
  const settings = readSettings(context.config)
  const found = backupsAmong(await (client ?? new S3Client(settings.s3)).list(folderOf(circleFolderName(context.keyHex))), circleFolderName(context.keyHex))
  const state = await loadState(context.db)
  await context.db.put<StateRecord>("accountSecrets", { ...state, stored: found, listedAt: new Date((context.now ?? Date.now)()).toISOString() })
}

/* ---------- the backup ------------------------------------------------------------------------------ */

export interface BackupRuntime {
  // Tests: their own storage, their own dump (instead of pg_dump) and their own cost for the passphrase.
  client?: S3Client
  dump?: () => AsyncIterable<Buffer>
  encrypt?: EncryptOptions
  now?: () => Date
}

export interface BackupResult {
  key: string
  // The size of the file in the bucket.
  bytes: number
  seconds: number
  removed: number
  // Something went wrong after the backup was safe, like not being able to remove an old one.
  warning: string | null
}

async function perform(context: AppContext, runtime: BackupRuntime, phase: (next: BackupPhase) => void): Promise<BackupResult> {
  const settings = readSettings(context.config)
  const databaseUrl = context.env.DATABASE_URL?.trim()
  if (!databaseUrl && !runtime.dump) throw new AppProblem("This server has no database address (DATABASE_URL), so there is nothing to back up.")
  const client = runtime.client ?? new S3Client(settings.s3)
  const name = circleFolderName(context.keyHex)
  const folder = folderOf(name)
  const clock = runtime.now ?? (() => new Date((context.now ?? Date.now)()))
  const started = clock()

  // First, can the storage be reached and the key used? Better to know before the dump is made.
  phase("starting")
  await client.list(folder)

  phase("working")
  const key = keyFor(name, started)
  const sealed = encryptBackup(runtime.dump ? runtime.dump() : dumpDatabase(databaseUrl!), settings.passphrase, runtime.encrypt)
  const sent = await client.upload(key, sealed)

  // The storage has to list the file at the size that was sent before anything old is removed.
  phase("checking")
  const listed = backupsAmong(await client.list(folder), name)
  const here = listed.find((backup) => backup.key === key)
  if (!here || here.bytes !== sent.bytes) {
    throw new AppProblem(
      here
        ? `The storage has the backup at ${here.bytes} bytes, but ${sent.bytes} were sent, so it may be incomplete. Nothing was removed. It will try again at the next backup.`
        : "The storage took the backup but doesn’t list it. Nothing was removed. Check that the key can list files in the bucket.",
    )
  }

  // The oldest go first, so if the storage stops letting us remove files it is the oldest that stay.
  phase("tidying")
  const gone = new Set<string>()
  let warning: string | null = null
  for (const backup of toRemove(listed, settings.keep, key).reverse()) {
    try {
      await client.deleteObject(backup.key)
      gone.add(backup.key)
    } catch (error) {
      warning = `The newest backup is safe, but an old one couldn’t be removed: ${error instanceof AppProblem ? error.message : "the storage refused."}`
      break
    }
  }

  const finished = clock()
  const state = await loadState(context.db)
  await context.db.put<StateRecord>("accountSecrets", {
    ...state,
    stored: listed.filter((backup) => !gone.has(backup.key)),
    listedAt: finished.toISOString(),
    last: { at: started.toISOString(), bytes: sent.bytes },
    warning,
  })
  return { key, bytes: sent.bytes, seconds: Math.max(0, Math.round((finished.getTime() - started.getTime()) / 1000)), removed: gone.size, warning }
}

/**
 * Takes a backup now, unless one is already running (then it returns null). Throws an AppProblem, with words for
 * the owner, when it can't; the caller records that against the app (appFailed) and the page reads it from
 * `describeBackups`.
 */
export async function runBackup(context: AppContext, runtime: BackupRuntime = {}): Promise<BackupResult | null> {
  const now = shared()
  if (now.running) return null
  now.running = { phase: "starting", startedAt: (context.now ?? Date.now)() }
  try {
    const result = await perform(context, runtime, (phase) => {
      if (now.running) now.running.phase = phase
    })
    now.outcome = { at: new Date().toISOString(), ok: true, message: `Backed up (${formatSize(result.bytes)}).${result.warning ? ` ${result.warning}` : ""}` }
    return result
  } catch (error) {
    // The same words appFailed records (lib/server/apps-service.ts): an AppProblem or an OutboundError is written for the owner.
    const known = error instanceof AppProblem || error instanceof OutboundError
    now.outcome = { at: new Date().toISOString(), ok: false, message: known ? error.message : "The backup didn’t finish. Ascrivia will try again at the next one." }
    throw error
  } finally {
    now.running = null
  }
}

export const isBackupRunning = (): boolean => shared().running !== null

/** Tests: forget what the last backup said. */
export function forgetBackupState(): void {
  const now = shared()
  now.running = null
  now.outcome = null
}
