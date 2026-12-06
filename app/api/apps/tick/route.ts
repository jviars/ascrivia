// The apps' background work (server/scheduler.ts calls this, signed): every minute the outbox hands what's new
// to the apps that tell people about it (lib/server/app-outbox.ts), and an app with a schedule (the nightly
// backup, the Sunday recap) is run at its time while it's on. Only the server's own scheduler can call it: the
// call is signed with a key derived from the server's secret, and the signature says which task it is and in
// which minute it was made (a call from a minute much earlier or later is refused, lib/server/app-tasks.ts).

import { isAppId } from "@/lib/apps/registry"
import { runAppTask, tickTask } from "@/lib/server/app-tasks"
import { runOutbox } from "@/lib/server/app-outbox"
import { appsDeps } from "@/lib/server/apps-routes"
import { serverSigningSecret } from "@/lib/server/stack"
import { noteVersionOnce } from "@/lib/server/version-note"
import { APP_TASK_PREFIX, CRON_HEADER, OUTBOX_TASK, readSigned, SIGNING_LABELS } from "@/lib/signing"

export const dynamic = "force-dynamic"

export async function POST(request: Request) {
  const task = tickTask(await readSigned(serverSigningSecret(), SIGNING_LABELS.cron, request.headers.get(CRON_HEADER)), Date.now())
  const noStore = { "cache-control": "no-store" }
  if (task === OUTBOX_TASK) {
    // The first turn after the server starts: if it started on a newer version, everyone gets a note about it.
    await noteVersionOnce(appsDeps(), process.env.ASCRIVIA_VERSION)
    return Response.json({ ...(await runOutbox(appsDeps())) }, { headers: noStore })
  }
  const id = task?.startsWith(APP_TASK_PREFIX) ? task.slice(APP_TASK_PREFIX.length) : null
  if (id && isAppId(id)) return Response.json(await runAppTask(appsDeps(), id), { headers: noStore })
  return new Response("Not found", { status: 404 })
}
