// "Email it" on an invite link: POST /api/email/invite sends one of the circle's invite links to an
// address, from the circle's own email, for the owner and co-owners (lib/server/invite-email.ts). The
// link carries the address the sender is visiting, so a circle on its own domain emails that.

import { accessDeps, BAD_REQUEST, notReady, readBody, refuse, reply, requireCapability, STARTING, TOO_MANY } from "@/lib/server/access-routes"
import { emailInvite } from "@/lib/server/invite-email"
import { emailAvailable } from "@/lib/server/mailer"
import { slidingWindow } from "@/lib/server/rate-limit"
import { requestOrigin, siteUrl } from "@/lib/site-address"

export const dynamic = "force-dynamic"

const perAccount = slidingWindow(30, 60 * 60 * 1000)

export async function POST(request: Request) {
  const waiting = notReady()
  if (waiting) return waiting
  try {
    const who = await requireCapability(request, "manage")
    if (who instanceof Response) return who
    const body = await readBody(request)
    if (!body) return refuse(400, BAD_REQUEST)
    if (perAccount(`email-invite:${who.userId}`)) return refuse(429, TOO_MANY)
    const sent = await emailInvite({ db: accessDeps().db, base: requestOrigin(request) ?? siteUrl(request), emailAvailable }, who.userId, body)
    if (!sent.ok) return refuse(sent.status, sent.message)
    return reply({})
  } catch (error) {
    console.error("Emailing an invite failed:", error)
    return refuse(503, STARTING)
  }
}
