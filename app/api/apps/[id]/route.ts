// The owner's change to one app: PUT /api/apps/<id> with { enabled?, config? } turns it on or off and saves its
// settings. Only the owner: a co-owner must not be able to send the circle's mail or data somewhere they can read.
// The settings are checked against the app's fields (lib/apps/registry.ts) and kept sealed; the answer is the
// app as the owner sees it, with secrets as "saved, ending 1a2b".

import { BAD_REQUEST, notReady, readBody, refuse, reply, requireCapability, STARTING, TOO_MANY } from "@/lib/server/access-routes"
import { appFrom, appsDeps } from "@/lib/server/apps-routes"
import { saveApp } from "@/lib/server/apps-service"
import { slidingWindow } from "@/lib/server/rate-limit"

export const dynamic = "force-dynamic"

const perAccount = slidingWindow(60, 60 * 60 * 1000)

export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const waiting = notReady()
  if (waiting) return waiting
  try {
    const who = await requireCapability(request, "owners")
    if (who instanceof Response) return who
    const id = await appFrom(params)
    if (id instanceof Response) return id
    const body = await readBody(request)
    if (!body) return refuse(400, BAD_REQUEST)
    if (perAccount(`apps-save:${who.userId}`)) return refuse(429, TOO_MANY)
    const saved = await saveApp(appsDeps(), who.userId, id, body)
    if (!saved.ok) return refuse(saved.status, saved.message)
    return reply({ app: saved.app })
  } catch (error) {
    console.error("Saving an app failed:", error)
    return refuse(503, STARTING)
  }
}
