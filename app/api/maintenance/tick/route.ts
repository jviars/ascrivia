// The server's housekeeping, every five minutes (server/scheduler.ts): lets go, for good, of books
// unpublished and accounts deleted longer ago than they're kept (lib/grace-periods.ts), and makes the
// circle's bucket and moves files into it (lib/server/files.ts). Only the server's own scheduler can call
// it: the call is signed with a key derived from the server's secret.

import { deleteScheduledAccounts, purgeUnpublished } from "@/lib/community/removal"
import { forgetRooms, syncRoomAccess } from "@/lib/server/collab-rooms"
import { getServerDb } from "@/lib/server/db"
import { tendFileStorage } from "@/lib/server/file-storage"
import { getAuthAdmin, serverSigningSecret } from "@/lib/server/stack"
import { CRON_HEADER, MAINTENANCE_TASK, readSigned, SIGNING_LABELS } from "@/lib/signing"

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
  return Response.json({ booksGone, accountsGone, files }, { headers: { "cache-control": "no-store" } })
}
