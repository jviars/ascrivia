// Changing the email you sign in with: POST /api/account/email takes the new address and the current
// password, and moves the account over at once, since a circle can't rely on a confirmation email
// (lib/server/account-changes.ts). For the signed-in account only.

import { changeEmail } from "@/lib/server/account-changes"
import { accountDeps, BAD_REQUEST, notReady, readBody, refuse, reply, STARTING, TOO_MANY } from "@/lib/server/access-routes"
import { slidingWindow } from "@/lib/server/rate-limit"
import { identify } from "@/lib/server/supabase-admin"

// The password is asked for each time, so guessing it is slowed down per account.
const perAccount = slidingWindow(5, 15 * 60 * 1000)

export async function POST(request: Request) {
  const waiting = notReady()
  if (waiting) return waiting
  try {
    const identity = await identify(request.headers.get("authorization"))
    if (!identity) return refuse(401, "Your sign-in has ended. Sign in again.")
    const body = await readBody(request)
    if (!body) return refuse(400, BAD_REQUEST)
    if (perAccount(`email-change:${identity.userId}`)) return refuse(429, TOO_MANY)
    const changed = await changeEmail(accountDeps(), identity.userId, body)
    if (!changed.ok) return refuse(changed.status, changed.message)
    return reply({ email: changed.email })
  } catch (error) {
    console.error("Changing an email address failed:", error)
    return refuse(503, STARTING)
  }
}
