// Back in with a spare key: POST /api/recovery/spare-key takes the owner's email and one of their
// spare keys (or, as the last resort, the server's recovery code) and answers with a one-time token
// that /reset-password turns into a new password (lib/server/recovery.ts). Every failure gets the same
// answer, and tries are limited by visitor, by email from each visitor, by email and overall. The
// per-email count is high, so a stranger can't use it up to keep the owner out.

import { accessDeps, BAD_REQUEST, HOUR, notReady, readBody, refuse, reply, STARTING, TOO_MANY } from "@/lib/server/access-routes"
import { normalizeEmail } from "@/lib/server/auth-users"
import { slidingWindow, visitorAddress } from "@/lib/server/rate-limit"
import { recoverAccount } from "@/lib/server/recovery"

const perVisitor = slidingWindow(10, 15 * 60 * 1000)
const perEmail = slidingWindow(5, HOUR)
const perAccount = slidingWindow(30, HOUR)
const overall = slidingWindow(100, HOUR)

export async function POST(request: Request) {
  const body = await readBody(request)
  if (!body) return refuse(400, BAD_REQUEST)
  const email = typeof body.email === "string" ? normalizeEmail(body.email) : ""
  if (email.length > 254) return refuse(400, BAD_REQUEST)
  // Per visitor, per account and overall, so a key can't be guessed even from many addresses.
  const visitor = visitorAddress(request)
  if (perVisitor(`recover:ip:${visitor}`) || perEmail(`recover:email:${email}\n${visitor}`) || perAccount(`recover:email:${email}`) || overall("recover:all")) {
    return refuse(429, "Too many tries. Wait an hour, then try again.")
  }
  const waiting = notReady()
  if (waiting) return waiting
  try {
    const made = await recoverAccount(accessDeps(), { email, key: body.key })
    if (!made.ok) return refuse(made.status, made.message)
    return reply({ tokenHash: made.tokenHash, left: made.left })
  } catch (error) {
    console.error("Account recovery failed:", error)
    return refuse(503, STARTING)
  }
}
