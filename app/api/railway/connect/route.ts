// Settings → Usage → Connect Railway, step 1, for the circle's owner: POST /api/railway/connect makes the
// circle's own sign-in client at Railway, then answers with Railway's consent page for the browser to
// open. The signed state names who asked, and the cookie keeps the PKCE verifier for the way back
// (lib/server/railway-connect.ts). Only on Railway, and only the owner: it's their Railway account.

import { notReady, refuse, requireCapability, STARTING, TOO_MANY } from "@/lib/server/access-routes"
import { slidingWindow } from "@/lib/server/rate-limit"
import { authorizationUrl, pkce, RailwayError } from "@/lib/server/railway"
import { railwayClient, railwayConnection } from "@/lib/server/railway-access"
import { callbackUrl, connectCookie, makeState } from "@/lib/server/railway-connect"
import { serverSigningSecret } from "@/lib/server/stack"
import { circleNameOf, onRailway, railwayDeps } from "@/lib/server/usage-routes"
import { requestOrigin, siteUrl } from "@/lib/site-address"

export const dynamic = "force-dynamic"

// Railway limits how often a client can be registered, so this is kept low.
const perAccount = slidingWindow(8, 60 * 60 * 1000)

export async function POST(request: Request) {
  const waiting = notReady()
  if (waiting) return waiting
  try {
    const who = await requireCapability(request, "owners")
    if (who instanceof Response) return who
    const elsewhere = onRailway()
    if (elsewhere) return elsewhere
    const secret = serverSigningSecret()
    if (!secret) return refuse(503, "The circle’s secret (JWT_SECRET) is missing, so a sign-in can’t be kept safely.")
    if (perAccount(`railway-connect:${who.userId}`)) return refuse(429, TOO_MANY)

    // The address the owner is on now, so the cookie set here comes back with Railway's redirect.
    const origin = requestOrigin(request) ?? siteUrl(request)
    const deps = railwayDeps()
    const connection = await railwayConnection(deps)
    let client
    try {
      // After a connection was lost the old client may be what Railway forgot, so it gets a new one.
      client = await railwayClient(deps, callbackUrl(origin), `Ascrivia for ${await circleNameOf()}`, { renew: connection.state === "lost" })
    } catch (error) {
      if (error instanceof RailwayError) return refuse(400, error.message)
      throw error
    }
    const { verifier, challenge } = await pkce()
    const { state, nonce } = await makeState(secret, who.userId)
    return Response.json(
      { ok: true, authorizationUrl: authorizationUrl(client, state, challenge) },
      { headers: { "cache-control": "no-store", "set-cookie": connectCookie(nonce, verifier, origin.startsWith("https:")) } },
    )
  } catch (error) {
    console.error("Starting the Railway connection failed:", error)
    return refuse(503, STARTING)
  }
}
