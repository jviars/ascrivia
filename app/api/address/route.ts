// Settings → Web address, for the circle's owner: GET /api/address says where the circle says it lives
// (APP_URL, else Railway's own address), where it runs, and Railway's page for adding a domain. It only
// links; changing the address happens on Railway.

import { notReady, refuse, reply, requireCapability, STARTING } from "@/lib/server/access-routes"
import { railwayLinks } from "@/lib/server/railway-links"
import { platformOf } from "@/lib/server/stack"
import { siteUrl } from "@/lib/site-address"

export const dynamic = "force-dynamic"

export async function GET(request: Request) {
  const waiting = notReady()
  if (waiting) return waiting
  try {
    const who = await requireCapability(request, "owners")
    if (who instanceof Response) return who
    const links = railwayLinks()
    return reply({
      platform: platformOf(),
      // What the server writes into the links it sends (a password reset): APP_URL, else Railway's own address.
      configured: siteUrl() || null,
      railway: links ? { settingsUrl: links.settingsUrl } : null,
    })
  } catch (error) {
    console.error("Reading the web address failed:", error)
    return refuse(503, STARTING)
  }
}
