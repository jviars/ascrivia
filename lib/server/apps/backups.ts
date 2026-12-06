// Backups, on the server: the nightly backup of the whole circle, locked with the owner's passphrase, to storage
// the owner owns. The pieces are in lib/server/backups: format.ts (the encrypted file), s3.ts (the storage),
// dump.ts (pg_dump) and run.ts (a backup, start to finish, and keeping only the newest). This file plugs them
// into the Apps framework:
//
//   prepare   checks the storage address the owner typed (lib/server/outbound.ts) and the other details
//   beforeOn  this server has pg_dump and a database to dump
//   test      adds a small file to the bucket, reads it back and removes it, and finds pg_dump
//   run       the nightly backup, at the registry's schedule (03:30 UTC)
//   describe  what the page shows besides the form: the last backup and what's stored
//
// and `startBackupNow` is Back up now (app/api/apps/backups/run), which does the same backup in the background.
//
// The passphrase is part of the owner's settings, so it is sealed in the database like the other secrets
// (AES-256-GCM, under a key made from JWT_SECRET): the server has to be able to use it at 03:30 while the
// owner is asleep. Anyone who held both the circle's JWT_SECRET and its database could open it; the backup
// files in the bucket, with neither, can't be opened.

import { randomBytes } from "node:crypto"
import { appDef } from "../../apps/registry"
import { NIGHTLY } from "../../apps/backups"
import { AppProblem, appFailed, appWorked, isAppOn, loadAppConfig, type AppsDeps } from "../apps"
import { words, type AppsServiceDeps } from "../apps-service"
import { PG_DUMP_MISSING, pgDumpVersion } from "../backups/dump"
import { circleFolderName, describeBackups, folderOf, isBackupRunning, readSettings, refreshStored, runBackup, type BackupRuntime } from "../backups/run"
import { S3Client, type S3Config } from "../backups/s3"
import { checkOutboundAddress } from "../outbound"
import type { ServerApp } from "./types"

const REGION = /^[A-Za-z0-9._-]{2,40}$/
const BUCKET = /^[A-Za-z0-9][A-Za-z0-9._-]{1,62}$/
const KEY_ID = /^[A-Za-z0-9._/+=@:-]{3,128}$/

export interface BackupsOptions {
  // Tests: their own storage, their own dump and their own idea of whether pg_dump is here.
  client?: (config: S3Config) => S3Client
  dump?: () => AsyncIterable<Buffer>
  encrypt?: BackupRuntime["encrypt"]
  pgDump?: () => Promise<string | null>
}

/** The storage address as it will be used: https, a public place, no path tricks, no trailing slash. */
async function endpointOf(typed: string): Promise<string> {
  const target = await checkOutboundAddress(typed)
  const url = target.url
  if (url.search || url.hash) throw new AppProblem("The storage address can’t have anything after a ? or # in it. Use just the address your storage service shows for the bucket.")
  return `${url.origin}${url.pathname.replace(/\/+$/, "")}`
}

export function makeBackupsApp(options: BackupsOptions = {}): ServerApp {
  const pgDump = options.pgDump ?? (() => pgDumpVersion())
  const clientFor = options.client ?? ((config: S3Config) => new S3Client(config))
  return {
    ready: true,

    async prepare({ values }) {
      const next = { ...values }
      if (typeof next.endpoint === "string") next.endpoint = await endpointOf(next.endpoint)
      if (typeof next.region === "string" && !REGION.test(next.region)) throw new AppProblem("The region should be a short name like us-west-004, eu-central-1 or auto: letters, numbers and dashes.")
      if (typeof next.bucket === "string" && !BUCKET.test(next.bucket)) throw new AppProblem("The bucket’s name looks wrong. Bucket names are 3 to 63 letters, numbers, dots and dashes, with no slashes.")
      if (typeof next.accessKeyId === "string" && !KEY_ID.test(next.accessKeyId)) throw new AppProblem("The key ID looks wrong. Copy it again exactly as the storage service shows it, with no spaces.")
      return next
    },

    async beforeOn(context) {
      if (!context.env.DATABASE_URL?.trim()) throw new AppProblem("This server has no database address (DATABASE_URL), so there is nothing to back up.", 409)
      if (!(await pgDump())) throw new AppProblem(PG_DUMP_MISSING, 409)
    },

    describe: (context) => describeBackups(context),

    async test(context) {
      const settings = readSettings(context.config)
      const version = await pgDump()
      if (!version) throw new AppProblem(PG_DUMP_MISSING, 409)
      if (!context.env.DATABASE_URL?.trim()) throw new AppProblem("This server has no database address (DATABASE_URL), so there is nothing to back up.", 409)
      const client = clientFor(settings.s3)
      const key = `${folderOf(circleFolderName(context.keyHex))}test-${randomBytes(6).toString("hex")}.txt`
      const sample = Buffer.from("Ascrivia backup test. This file is safe to delete.\n", "utf8")
      await client.putObject(key, sample, "text/plain")
      if (!(await client.getObject(key)).equals(sample)) throw new AppProblem("The storage gave back something different from what was put there, so it can’t be trusted for backups.")
      try {
        await client.deleteObject(key)
      } catch (error) {
        throw new AppProblem(`The key can add files but not remove them, and keeping only the newest backups needs that. ${error instanceof AppProblem ? error.message : ""}`.trim())
      }
      // Also proves it can list, and fills in the page's list.
      await refreshStored(context, client)
      const at = `${String(NIGHTLY.hour).padStart(2, "0")}:${String(NIGHTLY.minute).padStart(2, "0")}`
      return `It worked. Ascrivia added a small file to “${settings.s3.bucket}”, read it back and removed it, and pg_dump ${version} is ready on this server. Backups run every night at ${at} UTC; press Back up now to make the first one.`
    },

    async run(context) {
      const result = await runBackup(context, { client: options.client?.(readSettings(context.config).s3), dump: options.dump, encrypt: options.encrypt })
      if (!result) return { skipped: "already running" }
      return { backedUp: 1, bytes: result.bytes, removed: result.removed }
    },
  }
}

const app = makeBackupsApp()

export default app

export type BackupNow = { ok: true; started: boolean } | { ok: false; status: number; message: string }

/**
 * Back up now: starts the same backup the nightly run makes, in the background (it can take minutes), and answers
 * at once. The page then asks how it is going (app/api/apps/backups/status). Doing it marks the app as working;
 * failing marks it as needing attention and tells the owner, as the nightly run does (lib/server/apps.ts).
 */
export async function startBackupNow(deps: AppsServiceDeps, runtime: BackupRuntime = {}): Promise<BackupNow> {
  const name = appDef("backups").name
  if (!(await isAppOn(deps, "backups"))) return { ok: false, status: 409, message: `Turn on ${name} first.` }
  const stored = await loadAppConfig(deps, "backups")
  if (stored.kind === "unreadable") return { ok: false, status: 409, message: "The settings saved here can’t be read any more, because the circle’s secret (JWT_SECRET) changed. Enter them again." }
  if (stored.kind !== "saved") return { ok: false, status: 409, message: "Save its settings first." }
  if (isBackupRunning()) return { ok: true, started: false }
  const context = { ...deps, appId: "backups" as const, config: stored.config }
  void runBackup(context, runtime)
    .then(async (result) => {
      if (result) await appWorked(deps as AppsDeps, "backups")
    })
    .catch(async (error: unknown) => {
      try {
        await appFailed(deps as AppsDeps, "backups", words(error, "The backup didn’t finish. Ascrivia will try again tonight."))
      } catch (recording) {
        console.error("Couldn’t record a failed backup:", recording)
      }
    })
  return { ok: true, started: true }
}
