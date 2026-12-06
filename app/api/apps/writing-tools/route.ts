// Which writing tools to offer the signed-in writer (Word lookup, Grammar and spelling, Send to Kindle): GET
// /api/apps/writing-tools. The writing room and the Publish page ask once and show only what is on for them.

import { notReady, refuse, reply, requireMember, STARTING } from "@/lib/server/access-routes"
import { appsDeps } from "@/lib/server/apps-routes"
import { writingToolsFor } from "@/lib/server/writing-tools"

export const dynamic = "force-dynamic"

export async function GET(request: Request) {
  const waiting = notReady()
  if (waiting) return waiting
  try {
    const who = await requireMember(request)
    if (who instanceof Response) return who
    return reply({ tools: await writingToolsFor(appsDeps(), who.userId) })
  } catch (error) {
    console.error("Reading the writing tools failed:", error)
    return refuse(503, STARTING)
  }
}
