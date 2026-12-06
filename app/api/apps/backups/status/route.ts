// How Backups is doing, for the owner's page: GET /api/apps/backups/status answers with the last backup, what's stored
// and, while one is being made, which stage it is at. With ?refresh=1 it first asks the storage what is in the
// circle's folder (once a minute at most, since each ask is a request to the owner's storage).

import { notReady, refuse, reply, requireCapability, STARTING, TOO_MANY } from "@/lib/server/access-routes"
import { appsDeps } from "@/lib/server/apps-routes"
import { AppProblem, appConfig } from "@/lib/server/apps"
import { words } from "@/lib/server/apps-service"
import { describeBackups, refreshStored } from "@/lib/server/backups/run"
import { slidingWindow } from "@/lib/server/rate-limit"

export const dynamic = "force-dynamic"

const refreshes = slidingWindow(6, 60 * 1000)

export async function GET(request: Request) {
  const waiting = notReady()
  if (waiting) return waiting
  try {
    const who = await requireCapability(request, "owners")
    if (who instanceof Response) return who
    const deps = appsDeps()
    const config = (await appConfig(deps, "backups")) ?? {}
    if (new URL(request.url).searchParams.get("refresh") === "1") {
      if (refreshes(`backups-list:${who.userId}`)) return refuse(429, TOO_MANY)
      try {
        await refreshStored({ ...deps, config })
      } catch (error) {
        if (error instanceof AppProblem) return refuse(error.status, error.message)
        return refuse(502, words(error, "Couldn’t read the list from your storage just now."))
      }
    }
    return reply({ extra: await describeBackups({ ...deps, config }) })
  } catch (error) {
    console.error("Reading how backups are going failed:", error)
    return refuse(503, STARTING)
  }
}
