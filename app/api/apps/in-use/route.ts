// Which apps the circle uses and what each sends, for /about and Settings → About: GET /api/apps/in-use. Open to
// anyone with the circle's address, like /about itself, so that everyone, a friend about to join included, can
// see where the circle's writing goes. It lists names and plain "what it sends" lines only, never a setting.

import { notReady, refuse, reply, STARTING, TOO_MANY } from "@/lib/server/access-routes"
import { appsDeps } from "@/lib/server/apps-routes"
import { appsInUse } from "@/lib/server/apps-service"
import { slidingWindow, visitorAddress } from "@/lib/server/rate-limit"

export const dynamic = "force-dynamic"

const perVisitor = slidingWindow(60, 60 * 1000)

export async function GET(request: Request) {
  const waiting = notReady()
  if (waiting) return waiting
  try {
    if (perVisitor(`apps-in-use:${visitorAddress(request)}`)) return refuse(429, TOO_MANY)
    return reply({ apps: await appsInUse(appsDeps()) })
  } catch (error) {
    console.error("Reading the apps in use failed:", error)
    return refuse(503, STARTING)
  }
}
