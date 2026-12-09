// The circle's round-robin stories (lib/server/round-robin.ts). GET lists them, or with ?story= shows one:
// its last passage while it's open, all of it once finished. POST changes them, by `op`: "start", "add"
// (the next passage), "finish" and "delete".

import { CommunityError } from "@/lib/community/api"
import { notReady, refuse, reply, requireMember, STARTING, TOO_MANY } from "@/lib/server/access-routes"
import { getServerDb } from "@/lib/server/db"
import { slidingWindow } from "@/lib/server/rate-limit"
import { addPassage, deleteRoundRobin, finishRoundRobin, listRoundRobins, roundRobin, startRoundRobin } from "@/lib/server/round-robin"

export const dynamic = "force-dynamic"

const perAccount = slidingWindow(120, 60 * 60 * 1000)

const failed = (error: unknown, what: string) => {
  if (error instanceof CommunityError) return refuse(error.code === "not-found" ? 404 : error.code === "slow-down" ? 429 : 400, error.message)
  console.error(`${what} failed:`, error)
  return refuse(503, STARTING)
}

export async function GET(request: Request) {
  const waiting = notReady()
  if (waiting) return waiting
  try {
    const who = await requireMember(request)
    if (who instanceof Response) return who
    const deps = { db: getServerDb(), userId: who.userId }
    const story = new URL(request.url).searchParams.get("story")
    if (story !== null) return reply({ story: await roundRobin(deps, story) })
    return reply({ stories: await listRoundRobins(deps) })
  } catch (error) {
    return failed(error, "Showing a round-robin story")
  }
}

export async function POST(request: Request) {
  const waiting = notReady()
  if (waiting) return waiting
  try {
    const who = await requireMember(request)
    if (who instanceof Response) return who
    if (perAccount(`round-robin:${who.userId}`)) return refuse(429, TOO_MANY)
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    if (!body || typeof body !== "object") return refuse(400, "That change didn’t arrive whole. Try again.")
    const deps = { db: getServerDb(), userId: who.userId }
    switch (body.op) {
      case "start":
        return reply({ story: await startRoundRobin(deps, body) })
      case "add":
        return reply({ story: await addPassage(deps, body) })
      case "finish":
        return reply({ story: await finishRoundRobin(deps, body.id) })
      case "delete":
        await deleteRoundRobin(deps, body.id)
        return reply({})
      default:
        return refuse(400, "Ascrivia's server didn't understand that request.")
    }
  } catch (error) {
    return failed(error, "Changing a round-robin story")
  }
}
