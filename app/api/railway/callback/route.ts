// Settings → Usage → Connect Railway, step 2: Railway sends the browser back here with a code. There is no
// sign-in header on this trip, so who asked comes from the signed state, and the PKCE verifier from the
// cookie only that browser holds (lib/server/railway-connect.ts). The code is exchanged for tokens, which
// are kept sealed in the database; the browser is sent back to Usage with how it went in the address
// (never why: Railway's reason is kept on the server, for the screen to show).

import { accountDeps, notReady } from "@/lib/server/access-routes"
import { siteRoleOf } from "@/lib/server/account-changes"
import { tendFileStorage } from "@/lib/server/file-storage"
import { forgetHosting } from "@/lib/server/hosting"
import { exchangeCode, RailwayError } from "@/lib/server/railway"
import { noteRailwayError, railwayClient, saveRailwayAccess } from "@/lib/server/railway-access"
import { callbackUrl, clearConnectCookie, readState, returnUrl, verifierFor } from "@/lib/server/railway-connect"
import { serverSigningSecret } from "@/lib/server/stack"
import { circleNameOf, onRailway, railwayDeps } from "@/lib/server/usage-routes"
import { requestOrigin, siteUrl } from "@/lib/site-address"
import { siteCan } from "@/lib/community/site"

export const dynamic = "force-dynamic"

export async function GET(request: Request) {
  const origin = requestOrigin(request) ?? siteUrl(request)
  const done = (result: "connected" | "expired" | "cancelled" | "error") =>
    new Response(null, {
      status: 302,
      headers: { location: returnUrl(origin, result), "set-cookie": clearConnectCookie(origin.startsWith("https:")), "cache-control": "no-store" },
    })

  if (notReady() || onRailway()) return done("error")
  const url = new URL(request.url)
  const state = await readState(serverSigningSecret(), url.searchParams.get("state"))
  const verifier = state ? verifierFor(request.headers.get("cookie"), state) : null
  if (!state || !verifier) return done("expired")
  const code = url.searchParams.get("code")
  if (url.searchParams.has("error") || !code) return done("cancelled")

  const deps = railwayDeps()
  try {
    // Still the owner, now that they're back.
    if (!siteCan(await siteRoleOf(accountDeps(), state.user), "owners")) return done("error")
    const client = await railwayClient(deps, callbackUrl(origin), `Ascrivia for ${await circleNameOf()}`)
    const access = await exchangeCode(client, code, verifier)
    await saveRailwayAccess(deps, state.user, access)
    forgetHosting()
    // Connecting is what lets the circle make its bucket: start now rather than at the next housekeeping.
    void tendFileStorage({ force: true }).catch(() => undefined)
    return done("connected")
  } catch (error) {
    if (!(error instanceof RailwayError)) console.error("Connecting Railway failed:", error)
    await noteRailwayError(deps, error instanceof RailwayError ? error.message : "Connecting to Railway didn’t work. Try again.").catch(() => undefined)
    return done("error")
  }
}
