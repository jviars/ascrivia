// Back up now: POST /api/apps/backups/run starts a backup of the whole circle in the background and answers at
// once, because a backup can take minutes. The page then asks /api/apps/backups/status how it is going.
// Only the owner (a co-owner must not be able to send the circle's data anywhere), and the same settings
// and checks as the nightly run (lib/server/apps/backups.ts).

import { notReady, refuse, reply, requireCapability, STARTING, TOO_MANY } from "@/lib/server/access-routes"
import { appsDeps } from "@/lib/server/apps-routes"
import { startBackupNow } from "@/lib/server/apps/backups"
import { slidingWindow } from "@/lib/server/rate-limit"

export const dynamic = "force-dynamic"

const perAccount = slidingWindow(10, 60 * 60 * 1000)

export async function POST(request: Request) {
  const waiting = notReady()
  if (waiting) return waiting
  try {
    const who = await requireCapability(request, "owners")
    if (who instanceof Response) return who
    if (perAccount(`backups-run:${who.userId}`)) return refuse(429, TOO_MANY)
    const started = await startBackupNow(appsDeps())
    if (!started.ok) return refuse(started.status, started.message)
    return reply({ started: started.started })
  } catch (error) {
    console.error("Starting a backup failed:", error)
    return refuse(503, STARTING)
  }
}
