// The browser's side of the Backups app's own routes (app/api/apps/backups). Saving its settings, testing the
// storage and turning it on or off go through the same calls every app uses (lib/auth/circle-settings.ts).

import { send } from "../auth/circle-access"
import type { BackupStatusReply } from "./backups"

/** Back up now (the owner): starts a backup in the background. `started` is false when one was already running. */
export const startBackup = () => send<{ started: boolean }>("/api/apps/backups/run", { method: "POST", body: {}, signedIn: true })

/** How backups are going: the last one, what's stored and the stage a running one is at. `refresh` asks the storage for its list first. */
export const getBackupStatus = (refresh = false) =>
  send<BackupStatusReply & { ok: true }>(`/api/apps/backups/status${refresh ? "?refresh=1" : ""}`, { method: "GET", signedIn: true })
