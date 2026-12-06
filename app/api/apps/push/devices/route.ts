// A writer's own devices for phone and browser notifications: GET lists them, POST turns notifications on for the
// device that sent its subscription (which also turns the app on for this writer: it is their own act), and DELETE
// turns them off for one device. Any member, for themselves only, and only while the owner has the app on. Nothing
// here ever shows a device's address or keys, only its name and when it was added.

import { BAD_REQUEST, notReady, readBody, refuse, reply, requireMember, STARTING, TOO_MANY } from "@/lib/server/access-routes"
import { AppProblem, isAppOn, savePersonalPrefs } from "@/lib/server/apps"
import { appsDeps } from "@/lib/server/apps-routes"
import { OutboundError } from "@/lib/server/outbound"
import { addDevice, listDevices, removeDevice } from "@/lib/server/push-service"
import { slidingWindow } from "@/lib/server/rate-limit"

export const dynamic = "force-dynamic"

const perAccount = slidingWindow(60, 60 * 60 * 1000)

const OFF = "The circle’s owner hasn’t turned on phone and browser notifications."

export async function GET(request: Request) {
  const waiting = notReady()
  if (waiting) return waiting
  try {
    const who = await requireMember(request)
    if (who instanceof Response) return who
    const deps = appsDeps()
    const available = await isAppOn(deps, "push")
    return reply({ available, devices: available ? await listDevices(deps, who.userId) : [] })
  } catch (error) {
    console.error("Listing notification devices failed:", error)
    return refuse(503, STARTING)
  }
}

export async function POST(request: Request) {
  const waiting = notReady()
  if (waiting) return waiting
  try {
    const who = await requireMember(request)
    if (who instanceof Response) return who
    const body = await readBody(request)
    if (!body) return refuse(400, BAD_REQUEST)
    if (perAccount(`push-devices:${who.userId}`)) return refuse(429, TOO_MANY)
    const deps = appsDeps()
    if (!(await isAppOn(deps, "push"))) return refuse(409, OFF)
    const device = await addDevice(deps, who.userId, { subscription: body.subscription, label: body.label })
    return reply({ device, devices: await listDevices(deps, who.userId) })
  } catch (error) {
    if (error instanceof AppProblem) return refuse(error.status, error.message)
    if (error instanceof OutboundError) return refuse(400, error.message)
    console.error("Adding a notification device failed:", error)
    return refuse(503, STARTING)
  }
}

export async function DELETE(request: Request) {
  const waiting = notReady()
  if (waiting) return waiting
  try {
    const who = await requireMember(request)
    if (who instanceof Response) return who
    const body = await readBody(request)
    if (!body || typeof body.id !== "string") return refuse(400, BAD_REQUEST)
    if (perAccount(`push-devices:${who.userId}`)) return refuse(429, TOO_MANY)
    const deps = appsDeps()
    await removeDevice(deps, who.userId, body.id)
    const devices = await listDevices(deps, who.userId)
    // No device left means it's off for this writer, so the card says Off for them and nothing is kept running for nobody.
    if (devices.length === 0) await savePersonalPrefs(deps, "push", who.userId, { enabled: false })
    return reply({ devices })
  } catch (error) {
    console.error("Removing a notification device failed:", error)
    return refuse(503, STARTING)
  }
}
