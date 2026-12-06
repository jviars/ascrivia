// Settings → Usage → "Remove access": DELETE /api/railway forgets the Railway sign-in and removes the
// circle's own client at Railway, which ends its access there too. Usage keeps working from what the app
// measures itself; the owner can connect again any time. For the circle's owner only.

import { notReady, refuse, reply, requireCapability, STARTING } from "@/lib/server/access-routes"
import { forgetHosting } from "@/lib/server/hosting"
import { forgetRailway } from "@/lib/server/railway-access"
import { railwayDeps } from "@/lib/server/usage-routes"

export const dynamic = "force-dynamic"

export async function DELETE(request: Request) {
  const waiting = notReady()
  if (waiting) return waiting
  try {
    const who = await requireCapability(request, "owners")
    if (who instanceof Response) return who
    await forgetRailway(railwayDeps())
    forgetHosting()
    return reply({})
  } catch (error) {
    console.error("Removing the Railway access failed:", error)
    return refuse(503, STARTING)
  }
}
