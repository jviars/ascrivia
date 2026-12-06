// The first person to open a new circle sets it up: POST /api/setup/owner makes the owner's account,
// names the circle and answers with the owner's eight spare keys, shown once (lib/server/circle-access.ts).
// Only works while nobody has an account, and only with the circle's setup code (lib/server/setup-code.ts),
// so a stranger who finds a new circle's address first can't claim it. Public, so it's limited by visitor:
// tries with a wrong code count, so the code can't be guessed.

import { createOwner } from "@/lib/server/circle-access"
import { accessDeps, BAD_REQUEST, HOUR, notReady, readBody, refuse, reply, STARTING, TOO_MANY } from "@/lib/server/access-routes"
import { slidingWindow, visitorAddress } from "@/lib/server/rate-limit"
import { setupCode } from "@/lib/server/setup-code"
import { forgetSetupCheck } from "@/lib/server/startup"

const perVisitor = slidingWindow(10, HOUR)

export async function POST(request: Request) {
  const body = await readBody(request)
  if (!body) return refuse(400, BAD_REQUEST)
  if (perVisitor(`setup-owner:${visitorAddress(request)}`)) return refuse(429, TOO_MANY)
  const waiting = notReady()
  if (waiting) return waiting
  try {
    const made = await createOwner({ ...accessDeps(), setupCode: setupCode()?.code ?? "" }, body)
    if (!made.ok) return refuse(made.status, made.message)
    // The circle has an owner now, so the setup page's next look shouldn't say it needs one.
    forgetSetupCheck()
    return reply({ spareKeys: made.spareKeys }, 201)
  } catch (error) {
    console.error("Setting up the circle failed:", error)
    return refuse(503, STARTING)
  }
}
