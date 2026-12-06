// Whether this server is ready for writers, for Railway's health check (it sends writers to a new
// deployment only once this answers 200) and for an uptime monitor. While the database is being
// updated it answers 503. An update that failed answers 503 too, so Railway keeps the previous
// deployment serving; a brand-new circle whose setup failed answers 200, so the setup page can come up
// and explain what to do (lib/server/startup.ts). Nothing about anyone, and no settings.

import { startup } from "@/lib/server/startup"

export const dynamic = "force-dynamic"

const NO_STORE = { "cache-control": "no-store" }

export async function GET() {
  const version = process.env.ASCRIVIA_VERSION ?? "dev"
  const state = startup()
  if (state?.state === "migrating") return Response.json({ ok: false, version, starting: true }, { status: 503, headers: NO_STORE })
  if (state?.state === "failed" && state.firstInstall === false) {
    return Response.json({ ok: false, version, problem: state.problem ?? "migration_failed" }, { status: 503, headers: NO_STORE })
  }
  return Response.json({ ok: true, version }, { headers: NO_STORE })
}
