// Settings → Usage → Storage: POST /api/files is "Make the bucket now". The housekeeping makes the circle's
// bucket by itself once Railway is connected (lib/server/files.ts); this is for an owner who doesn't want to
// wait, or who fixed what stopped it. For the circle's owner only, and only on Railway.

import { notReady, refuse, reply, requireCapability, STARTING, TOO_MANY } from "@/lib/server/access-routes"
import { fileDeps, tendFileStorage } from "@/lib/server/file-storage"
import { fileStorageView } from "@/lib/server/files"
import { slidingWindow } from "@/lib/server/rate-limit"
import { onRailway } from "@/lib/server/usage-routes"

export const dynamic = "force-dynamic"

const perAccount = slidingWindow(10, 60 * 60 * 1000)

export async function POST(request: Request) {
  const waiting = notReady()
  if (waiting) return waiting
  try {
    const who = await requireCapability(request, "owners")
    if (who instanceof Response) return who
    const elsewhere = onRailway()
    if (elsewhere) return elsewhere
    if (perAccount(`files-bucket:${who.userId}`)) return refuse(429, TOO_MANY)
    const { outcome } = await tendFileStorage({ force: true })
    if (outcome === "not-connected") return refuse(409, "Connect Railway first, above. Ascrivia makes its bucket with that access.")
    return reply({ files: await fileStorageView(fileDeps()) })
  } catch (error) {
    console.error("Making the circle's bucket failed:", error)
    return refuse(503, STARTING)
  }
}
