// The first-run guide on the desk: GET /api/guide says what it should show this writer (whether they hid it,
// the steps they did, and what's true of the circle), and PUT saves { hidden?, mark? }. Any member, for
// themselves only (lib/server/getting-started.ts). Nothing in it is secret.

import { BAD_REQUEST, notReady, readBody, refuse, reply, requireMember, STARTING, TOO_MANY } from "@/lib/server/access-routes"
import { appsDeps } from "@/lib/server/apps-routes"
import { readGuide, saveGuide, type GuideDeps } from "@/lib/server/getting-started"
import { slidingWindow } from "@/lib/server/rate-limit"
import { deriveSecret } from "@/lib/server/stack"

export const dynamic = "force-dynamic"

const perAccount = slidingWindow(120, 60 * 60 * 1000)

const guideDeps = (): GuideDeps => ({ ...appsDeps(), railwayKeyHex: deriveSecret("railway-access") })

export async function GET(request: Request) {
  const waiting = notReady()
  if (waiting) return waiting
  try {
    const who = await requireMember(request)
    if (who instanceof Response) return who
    return reply({ guide: await readGuide(guideDeps(), who) })
  } catch (error) {
    console.error("Reading the getting-started guide failed:", error)
    return refuse(503, STARTING)
  }
}

export async function PUT(request: Request) {
  const waiting = notReady()
  if (waiting) return waiting
  try {
    const who = await requireMember(request)
    if (who instanceof Response) return who
    const body = await readBody(request)
    if (!body) return refuse(400, BAD_REQUEST)
    if (perAccount(`guide:${who.userId}`)) return refuse(429, TOO_MANY)
    const saved = await saveGuide(guideDeps(), who.userId, body)
    if (!saved.ok) return refuse(saved.status, saved.message)
    return reply({ hidden: saved.hidden, marks: saved.marks })
  } catch (error) {
    console.error("Saving the getting-started guide failed:", error)
    return refuse(503, STARTING)
  }
}
