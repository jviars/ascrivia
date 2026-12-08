// What the Backups app tells a browser, shared by the server that builds it and the page that draws it
// (components/settings/apps/backups-panel.tsx). Nothing secret is in any of it.
//
// No "server-only", so the tests and the browser can reach it.

export type BackupPhase = "starting" | "working" | "checking" | "files" | "tidying"

/** The words for each stage of a backup that is running. */
export const PHASE_WORDS: Record<BackupPhase, string> = {
  starting: "Getting ready…",
  working: "Making the backup and sending it…",
  checking: "Checking it arrived…",
  files: "Copying new images and books…",
  tidying: "Removing the oldest ones…",
}

export interface StoredBackupView {
  // The file's name in the bucket.
  key: string
  // When it was made (from its name), as an ISO date.
  at: string
  bytes: number
}

/** What the owner's page shows besides the form (ServerApp.describe for Backups). A type, not an interface, so it fits describe's plain object. */
export type BackupsExtra = {
  // The newest backup there is, or null if there is none yet.
  last: { at: string; bytes: number } | null
  stored: StoredBackupView[]
  // When the list was last read from the bucket, or null before the first time.
  listedAt: string | null
  // How many are kept.
  keep: number
  // The folder in the bucket, which belongs to this circle alone.
  folder: string
  // Set while a backup is being made.
  running: { phase: BackupPhase; startedAt: string } | null
  // How the last one went since this server started, whether the clock or the button started it.
  outcome: { at: string; ok: boolean; message: string } | null
  // Something that went wrong after the last backup was safe, like not being able to remove an old one.
  warning: string | null
}

/** What GET /api/apps/backups/status answers while the page waits for a backup to finish. */
export interface BackupStatusReply {
  extra: BackupsExtra
}

/** The hour of the night the circle backs itself up, in UTC (the registry's schedule says the same). */
export const NIGHTLY = { hour: 3, minute: 30 }

/** 4096 → "4 KB", 38_000_000 → "36 MB": one decimal under ten, none above. */
export function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 bytes"
  if (bytes < 1024) return `${Math.round(bytes)} bytes`
  const units = ["KB", "MB", "GB", "TB"]
  let value = bytes / 1024
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  return `${value < 10 ? String(Math.round(value * 10) / 10) : String(Math.round(value))} ${units[unit]}`
}
