// Settings → Usage → "Can't log in with Railway?": POST /api/railway/token keeps a project token the owner
// pasted, after Railway says it is for this project and environment. The token is sealed in the database
// and never sent back. For the circle's owner only, and only on Railway.

import { BAD_REQUEST, notReady, readBody, refuse, reply, requireCapability, STARTING, TOO_MANY } from "@/lib/server/access-routes"
import { tendFileStorage } from "@/lib/server/file-storage"
import { forgetHosting } from "@/lib/server/hosting"
import { slidingWindow } from "@/lib/server/rate-limit"
import { RailwayError } from "@/lib/server/railway"
import { saveRailwayAccess } from "@/lib/server/railway-access"
import { onRailway, railwayDeps } from "@/lib/server/usage-routes"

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
    const body = await readBody(request)
    if (!body) return refuse(400, BAD_REQUEST)
    const token = typeof body.token === "string" ? body.token.trim() : ""
    if (token.length < 10 || token.length > 400 || /\s/.test(token)) return refuse(400, "Paste the whole token, with no spaces.")
    if (perAccount(`railway-token:${who.userId}`)) return refuse(429, TOO_MANY)
    try {
      await saveRailwayAccess(railwayDeps(), who.userId, { method: "token", token })
    } catch (error) {
      if (error instanceof RailwayError) return refuse(400, error.message)
      throw error
    }
    forgetHosting()
    // Connecting is what lets the circle make its bucket: start now rather than at the next housekeeping.
    void tendFileStorage({ force: true }).catch(() => undefined)
    return reply({})
  } catch (error) {
    console.error("Saving the Railway token failed:", error)
    return refuse(503, STARTING)
  }
}
