// Settings → Usage: GET /api/usage says what the circle costs and how much room it takes. Everyone in the
// circle may ask; the owner and co-owners also get every writer's share (lib/server/usage-report.ts).
// ?fresh=1 is "Check again": it asks Railway now instead of using what it said a few minutes ago, and
// is limited, because Railway only allows a free or trial account about a hundred requests an hour.

import { notReady, refuse, reply, requireMember, STARTING } from "@/lib/server/access-routes"
import { slidingWindow } from "@/lib/server/rate-limit"
import { usageDeps } from "@/lib/server/usage-routes"
import { buildUsageReport } from "@/lib/server/usage-report"

export const dynamic = "force-dynamic"

const checksPerAccount = slidingWindow(10, 10 * 60 * 1000)

export async function GET(request: Request) {
  const waiting = notReady()
  if (waiting) return waiting
  try {
    const who = await requireMember(request)
    if (who instanceof Response) return who
    const fresh = new URL(request.url).searchParams.get("fresh") === "1"
    if (fresh && checksPerAccount(`usage-check:${who.userId}`)) return refuse(429, "Railway only lets Ascrivia check so often. Try again in a few minutes.")
    return reply({ report: await buildUsageReport(usageDeps(), { userId: who.userId, role: who.role }, { fresh }) })
  } catch (error) {
    console.error("Reading the usage failed:", error)
    return refuse(503, STARTING)
  }
}
