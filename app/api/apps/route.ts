// Settings → Apps: GET /api/apps lists every app with whether it is on, how it's doing and this person's own
// switch for the personal ones. Everyone in the circle may ask; only the owner is also told the apps' settings
// (secrets as "saved, ending 1a2b", never the secret) and what went wrong last (lib/server/apps-service.ts).

import { notReady, refuse, reply, requireMember, STARTING } from "@/lib/server/access-routes"
import { appsDeps } from "@/lib/server/apps-routes"
import { listApps } from "@/lib/server/apps-service"

export const dynamic = "force-dynamic"

export async function GET(request: Request) {
  const waiting = notReady()
  if (waiting) return waiting
  try {
    const who = await requireMember(request)
    if (who instanceof Response) return who
    return reply({ ...(await listApps(appsDeps(), who)) })
  } catch (error) {
    console.error("Reading the apps failed:", error)
    return refuse(503, STARTING)
  }
}
