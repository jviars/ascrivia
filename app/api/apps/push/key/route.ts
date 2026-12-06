// The circle's public notification key: GET /api/apps/push/key. A browser needs it to ask its maker's push service for
// a subscription that only this circle can send to. Any member, and only while the owner has the app on. The half that
// signs the circle's messages stays in the database and is never sent anywhere.

import { notReady, refuse, reply, requireMember, STARTING } from "@/lib/server/access-routes"
import { isAppOn } from "@/lib/server/apps"
import { appsDeps } from "@/lib/server/apps-routes"
import { publicKey } from "@/lib/server/push-service"

export const dynamic = "force-dynamic"

export async function GET(request: Request) {
  const waiting = notReady()
  if (waiting) return waiting
  try {
    const who = await requireMember(request)
    if (who instanceof Response) return who
    const deps = appsDeps()
    if (!(await isAppOn(deps, "push"))) return refuse(409, "The circle’s owner hasn’t turned on phone and browser notifications.")
    return reply({ publicKey: await publicKey(deps) })
  } catch (error) {
    console.error("Reading the notification key failed:", error)
    return refuse(503, STARTING)
  }
}
