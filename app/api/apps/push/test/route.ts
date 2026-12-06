// "Send me a test": POST /api/apps/push/test sends one short message to the signed-in writer's own devices, so they
// can see notifications work where they turned them on. Any member, for themselves only. The message says nothing
// but that it's a test.

import { notReady, refuse, reply, requireMember, STARTING, TOO_MANY } from "@/lib/server/access-routes"
import { isAppOn } from "@/lib/server/apps"
import { vapidSubject } from "@/lib/server/apps/push"
import { appsDeps } from "@/lib/server/apps-routes"
import { listDevices, pushToUser } from "@/lib/server/push-service"
import { slidingWindow } from "@/lib/server/rate-limit"

export const dynamic = "force-dynamic"

const perAccount = slidingWindow(10, 60 * 60 * 1000)

export async function POST(request: Request) {
  const waiting = notReady()
  if (waiting) return waiting
  try {
    const who = await requireMember(request)
    if (who instanceof Response) return who
    if (perAccount(`push-test:${who.userId}`)) return refuse(429, TOO_MANY)
    const deps = appsDeps()
    if (!(await isAppOn(deps, "push"))) return refuse(409, "The circle’s owner hasn’t turned on phone and browser notifications.")
    const devices = await listDevices(deps, who.userId)
    if (devices.length === 0) return refuse(409, "Turn notifications on for this device first.")
    const circle = (await deps.circleName?.()) ?? "Your circle"
    const outcome = await pushToUser(deps, who.userId, { title: circle, body: "This is a test. If you can read it, notifications work on this device.", url: "/settings?tab=apps&app=push", tag: "test" }, { subject: vapidSubject(process.env) })
    return reply({ delivered: outcome.delivered, devices: devices.length })
  } catch (error) {
    console.error("Sending a test notification failed:", error)
    return refuse(503, STARTING)
  }
}
