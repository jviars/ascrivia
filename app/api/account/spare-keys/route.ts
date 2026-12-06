// The owner's spare keys, after the ones from setup: GET /api/account/spare-keys says how many are
// left, and POST makes a new set (the old ones stop working) once the current password is given. For
// the circle's owner only (lib/server/account-changes.ts).

import { isOwner, makeSpareKeys } from "@/lib/server/account-changes"
import { accountDeps, BAD_REQUEST, HOUR, notReady, readBody, refuse, reply, STARTING, TOO_MANY } from "@/lib/server/access-routes"
import { slidingWindow } from "@/lib/server/rate-limit"
import { spareKeysLeft } from "@/lib/server/spare-keys"
import { identify } from "@/lib/server/supabase-admin"

const perAccount = slidingWindow(5, HOUR)

export async function GET(request: Request) {
  const waiting = notReady()
  if (waiting) return waiting
  try {
    const identity = await identify(request.headers.get("authorization"))
    if (!identity) return refuse(401, "Your sign-in has ended. Sign in again.")
    const deps = accountDeps()
    // Only the owner has any; everyone else is told none, whoever they are.
    return reply({ left: (await isOwner(deps, identity.userId)) ? await spareKeysLeft(deps.db, identity.userId) : 0 })
  } catch (error) {
    console.error("Counting spare keys failed:", error)
    return refuse(503, STARTING)
  }
}

export async function POST(request: Request) {
  const waiting = notReady()
  if (waiting) return waiting
  try {
    const identity = await identify(request.headers.get("authorization"))
    if (!identity) return refuse(401, "Your sign-in has ended. Sign in again.")
    const body = await readBody(request)
    if (!body) return refuse(400, BAD_REQUEST)
    if (perAccount(`spare-keys:${identity.userId}`)) return refuse(429, TOO_MANY)
    const made = await makeSpareKeys(accountDeps(), identity.userId, body)
    if (!made.ok) return refuse(made.status, made.message)
    return reply({ keys: made.keys })
  } catch (error) {
    console.error("Making spare keys failed:", error)
    return refuse(503, STARTING)
  }
}
