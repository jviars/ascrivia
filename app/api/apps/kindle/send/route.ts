// Emails a book to the signed-in writer's own Kindle: POST /api/apps/kindle/send with { projectId }. The book is the
// EPUB of what is saved (lib/server/kindle.ts). Only for a writer who turned Send to Kindle on and saved an address.

import { BAD_REQUEST, notReady, readBody, refuse, reply, requireMember, STARTING, TOO_MANY } from "@/lib/server/access-routes"
import { AppProblem } from "@/lib/server/apps"
import { appsDeps } from "@/lib/server/apps-routes"
import { sendToKindle } from "@/lib/server/kindle"
import { slidingWindow } from "@/lib/server/rate-limit"

export const dynamic = "force-dynamic"

// A book is a few seconds of the server's time and an email of Resend's; a handful an hour is plenty.
const perWriter = slidingWindow(10, 60 * 60 * 1000)

export async function POST(request: Request) {
  const waiting = notReady()
  if (waiting) return waiting
  try {
    const who = await requireMember(request)
    if (who instanceof Response) return who
    const body = await readBody(request)
    if (!body) return refuse(400, BAD_REQUEST)
    if (perWriter(`kindle:${who.userId}`)) return refuse(429, TOO_MANY)
    const sent = await sendToKindle(appsDeps(), who.userId, body.projectId)
    return reply({ ...sent })
  } catch (error) {
    if (error instanceof AppProblem) return refuse(error.status, error.message)
    console.error("Sending a book to a Kindle failed:", error)
    return refuse(503, STARTING)
  }
}
