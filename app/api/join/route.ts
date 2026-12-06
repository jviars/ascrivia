// Making an account from an invite link: POST /api/join checks the link, makes the account and counts
// the link's use (lib/server/circle-access.ts). The browser signs in afterwards. Public, so it's
// limited by visitor.

import { joinCircle } from "@/lib/server/circle-access"
import { accessDeps, BAD_REQUEST, HOUR, notReady, readBody, refuse, reply, STARTING, TOO_MANY } from "@/lib/server/access-routes"
import { slidingWindow, visitorAddress } from "@/lib/server/rate-limit"

// A few friends joining from one home is normal; dozens of tries in an hour is someone guessing links.
const perVisitor = slidingWindow(20, HOUR)

export async function POST(request: Request) {
  const body = await readBody(request)
  if (!body) return refuse(400, BAD_REQUEST)
  if (perVisitor(`join:${visitorAddress(request)}`)) return refuse(429, TOO_MANY)
  const waiting = notReady()
  if (waiting) return waiting
  try {
    const made = await joinCircle(accessDeps(), body)
    if (!made.ok) return refuse(made.status, made.message)
    return reply({}, 201)
  } catch (error) {
    console.error("Joining the circle failed:", error)
    return refuse(503, STARTING)
  }
}
