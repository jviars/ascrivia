// A writer's own switch for a personal app: GET /api/apps/<id>/me says whether it is on for them and what they
// chose, PUT saves { enabled?, values? }. Any member, for themselves only. Turning it on is refused unless the owner
// turned the app on, so an app is never on for a writer who didn't turn it on; turning it off always works.

import { BAD_REQUEST, notReady, readBody, refuse, reply, requireMember, STARTING, TOO_MANY } from "@/lib/server/access-routes"
import { appFrom, appsDeps } from "@/lib/server/apps-routes"
import { readMine, saveMine } from "@/lib/server/apps-service"
import { slidingWindow } from "@/lib/server/rate-limit"

export const dynamic = "force-dynamic"

const perAccount = slidingWindow(120, 60 * 60 * 1000)

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const waiting = notReady()
  if (waiting) return waiting
  try {
    const who = await requireMember(request)
    if (who instanceof Response) return who
    const id = await appFrom(params)
    if (id instanceof Response) return id
    const mine = await readMine(appsDeps(), who.userId, id)
    if (!mine.ok) return refuse(mine.status, mine.message)
    return reply({ me: mine.me })
  } catch (error) {
    console.error("Reading an app's switch failed:", error)
    return refuse(503, STARTING)
  }
}

export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const waiting = notReady()
  if (waiting) return waiting
  try {
    const who = await requireMember(request)
    if (who instanceof Response) return who
    const id = await appFrom(params)
    if (id instanceof Response) return id
    const body = await readBody(request)
    if (!body) return refuse(400, BAD_REQUEST)
    if (perAccount(`apps-me:${who.userId}`)) return refuse(429, TOO_MANY)
    const saved = await saveMine(appsDeps(), who.userId, id, body)
    if (!saved.ok) return refuse(saved.status, saved.message)
    return reply({ me: saved.me })
  } catch (error) {
    console.error("Saving an app's switch failed:", error)
    return refuse(503, STARTING)
  }
}
