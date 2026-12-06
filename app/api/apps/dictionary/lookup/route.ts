// Looks up one word for the editor: POST /api/apps/dictionary/lookup with { word }. Any member, once the owner has
// turned Word lookup on. The word is the only thing sent to the two services (lib/server/word-lookup.ts), and it
// comes in the body, not the address, so it isn't left in anyone's request logs.

import { cleanWord } from "@/lib/apps/word-lookup"
import { BAD_REQUEST, notReady, readBody, refuse, reply, requireMember, STARTING, TOO_MANY } from "@/lib/server/access-routes"
import { AppProblem, isAppOn } from "@/lib/server/apps"
import { appsDeps } from "@/lib/server/apps-routes"
import { slidingWindow } from "@/lib/server/rate-limit"
import { lookUpWord } from "@/lib/server/word-lookup"

export const dynamic = "force-dynamic"

const perWriter = slidingWindow(60, 10 * 60 * 1000)

export async function POST(request: Request) {
  const waiting = notReady()
  if (waiting) return waiting
  try {
    const who = await requireMember(request)
    if (who instanceof Response) return who
    const body = await readBody(request)
    if (!body) return refuse(400, BAD_REQUEST)
    const word = cleanWord(body.word)
    if (!word) return refuse(400, "Select a single word to look up.")
    const deps = appsDeps()
    if (!(await isAppOn(deps, "dictionary"))) return refuse(409, "The circle’s owner hasn’t turned on Word lookup.")
    if (perWriter(`dictionary:${who.userId}`)) return refuse(429, TOO_MANY)
    return reply({ lookup: await lookUpWord(word) })
  } catch (error) {
    if (error instanceof AppProblem) return refuse(error.status, error.message)
    console.error("Looking up a word failed:", error)
    return refuse(503, STARTING)
  }
}
