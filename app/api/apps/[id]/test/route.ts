// The Test button: POST /api/apps/<id>/test runs the app's own check against the settings it has saved, for the
// owner, and answers in plain words (what worked, or what to fix). Some tests are real sends (an email, a line in a
// chat), so they are limited.

import { notReady, refuse, reply, requireCapability, STARTING, TOO_MANY } from "@/lib/server/access-routes"
import { appFrom, appsDeps } from "@/lib/server/apps-routes"
import { testApp } from "@/lib/server/apps-service"
import { slidingWindow } from "@/lib/server/rate-limit"

export const dynamic = "force-dynamic"

const perAccount = slidingWindow(20, 60 * 60 * 1000)

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const waiting = notReady()
  if (waiting) return waiting
  try {
    const who = await requireCapability(request, "owners")
    if (who instanceof Response) return who
    const id = await appFrom(params)
    if (id instanceof Response) return id
    if (perAccount(`apps-test:${who.userId}`)) return refuse(429, TOO_MANY)
    const tested = await testApp(appsDeps(), who.userId, id)
    if (!tested.ok) return refuse(tested.status, tested.message)
    return reply({ message: tested.message })
  } catch (error) {
    console.error("Testing an app failed:", error)
    return refuse(503, STARTING)
  }
}
