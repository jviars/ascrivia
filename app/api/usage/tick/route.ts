// The server's own checks on what the circle costs (server/scheduler.ts calls this, signed): twice a day
// it reads Railway and brings the owner and co-owners any new warning through Lucy and the bell, and once
// a day it refreshes the Railway sign-in if it hasn't been used for a month. Only the server's own
// scheduler can call it: the call is signed with a key derived from the server's secret.

import { parseAdminIds } from "@/lib/server/cloud-dispatch"
import { checkHosting } from "@/lib/server/hosting"
import { keepRailwayAlive } from "@/lib/server/railway-access"
import { serverSigningSecret } from "@/lib/server/stack"
import { railwayDeps } from "@/lib/server/usage-routes"
import { CRON_HEADER, HOSTING_TASK, RAILWAY_TASK, readSigned, SIGNING_LABELS } from "@/lib/signing"

export const dynamic = "force-dynamic"

export async function POST(request: Request) {
  const task = await readSigned(serverSigningSecret(), SIGNING_LABELS.cron, request.headers.get(CRON_HEADER))
  if (task !== HOSTING_TASK && task !== RAILWAY_TASK) return new Response("Not found", { status: 404 })
  const deps = railwayDeps()
  const result =
    task === HOSTING_TASK ? await checkHosting({ ...deps, adminIds: parseAdminIds(process.env.ASCRIVIA_ADMIN_IDS) }) : await keepRailwayAlive(deps)
  return Response.json(result, { headers: { "cache-control": "no-store" } })
}
