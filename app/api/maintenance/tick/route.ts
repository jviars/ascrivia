// The server's housekeeping, every five minutes (server/scheduler.ts): lets go, for good, of books
// unpublished and accounts deleted longer ago than they're kept (lib/grace-periods.ts), makes the
// circle's bucket and moves files into it (lib/server/files.ts), and once an hour deletes pictures
// nothing uses (lib/server/picture-sweep.ts). Only the server's own scheduler can call
// it: the call is signed with a key derived from the server's secret.

import { deleteScheduledAccounts, purgeUnpublished } from "@/lib/community/removal"
import { forgetRooms, syncRoomAccess } from "@/lib/server/collab-rooms"
import { getServerDb } from "@/lib/server/db"
import { tendFileStorage } from "@/lib/server/file-storage"
import { sweepUnusedPictures } from "@/lib/server/picture-sweep"
import { getAuthAdmin, serverSigningSecret } from "@/lib/server/stack"
import { CRON_HEADER, MAINTENANCE_TASK, readSigned, SIGNING_LABELS } from "@/lib/signing"

const HOUR = 60 * 60 * 1000
// shortcut: kept in this process, so a restart sweeps again sooner; harmless, as each picture is looked at once.
let picturesSweptAt = 0

export async function POST(request: Request) {
  const secret = serverSigningSecret()
  if ((await readSigned(secret, SIGNING_LABELS.cron, request.headers.get(CRON_HEADER))) !== MAINTENANCE_TASK) {
    return new Response("Not found", { status: 404 })
  }
  const db = getServerDb()
  const booksGone = await purgeUnpublished(db)
  const accountsGone = await deleteScheduledAccounts(db, {
    forgetRooms,
    syncRooms: (projectIds) => syncRoomAccess(db, projectIds),
    deleteSignIn: async (userId) => {
      const { error } = await getAuthAdmin().auth.admin.deleteUser(userId)
      if (error && error.status !== 404) throw new Error(`Couldn't close the sign-in of a deleted account: ${error.message}`)
    },
  })
  // Its own trouble never stops the rest: it tries again in five minutes.
  const files = await tendFileStorage().catch((error: unknown) => {
    console.error("Looking after the circle's bucket failed:", error)
    return null
  })
  let pictures: { checked: number; deleted: number } | null = null
  if (Date.now() - picturesSweptAt >= HOUR) {
    picturesSweptAt = Date.now()
    pictures = await sweepUnusedPictures(db)
      .then((swept) => ({ checked: swept.checked, deleted: swept.deleted.length }))
      .catch((error: unknown) => {
        console.error("Sweeping away unused pictures failed:", error)
        return null
      })
  }
  return Response.json({ booksGone, accountsGone, files, pictures }, { headers: { "cache-control": "no-store" } })
}
