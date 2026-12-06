// "Check this scene": POST /api/apps/languagetool/check with { text }. Only for a writer who turned Grammar and
// spelling on for themselves, in a circle whose owner has; and only when the writer presses the button, never in
// the background. The text goes to the LanguageTool server the owner chose and nowhere else (lib/server/grammar-check.ts).

import { BAD_REQUEST, notReady, refuse, reply, requireMember, STARTING, TOO_MANY } from "@/lib/server/access-routes"
import { AppProblem } from "@/lib/server/apps"
import { appsDeps } from "@/lib/server/apps-routes"
import { checkScene, MAX_CHARS } from "@/lib/server/grammar-check"
import { slidingWindow } from "@/lib/server/rate-limit"

export const dynamic = "force-dynamic"

// A scene is up to MAX_CHARS characters, a few bytes each; more than this isn't a scene.
const BODY_LIMIT = MAX_CHARS * 4 + 1_000

const perWriter = slidingWindow(20, 10 * 60 * 1000)

async function readText(request: Request): Promise<unknown> {
  if (Number(request.headers.get("content-length")) > BODY_LIMIT) return null
  try {
    const raw = await request.text()
    if (raw.length > BODY_LIMIT) return null
    const parsed: unknown = JSON.parse(raw)
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as { text?: unknown }).text : null
  } catch {
    return null
  }
}

export async function POST(request: Request) {
  const waiting = notReady()
  if (waiting) return waiting
  try {
    const who = await requireMember(request)
    if (who instanceof Response) return who
    const text = await readText(request)
    if (typeof text !== "string") return refuse(400, BAD_REQUEST)
    if (perWriter(`languagetool:${who.userId}`)) return refuse(429, TOO_MANY)
    return reply({ ...(await checkScene(appsDeps(), who.userId, text)) })
  } catch (error) {
    if (error instanceof AppProblem) return refuse(error.status, error.message)
    console.error("Checking a scene failed:", error)
    return refuse(503, STARTING)
  }
}
