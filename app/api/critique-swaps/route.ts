// The circle's critique swaps (lib/server/critique-swaps.ts). GET lists the open ones and the writer's own.
// POST changes them, by `op`: "post", "withdraw", "offer", "withdraw-offer", "accept" and "sent".

import { CommunityError } from "@/lib/community/api"
import { notReady, refuse, reply, requireMember, STARTING, TOO_MANY } from "@/lib/server/access-routes"
import { acceptSwapOffer, listCritiqueSwaps, markSwapNotesSent, offerCritiqueSwap, postCritiqueSwap, withdrawCritiqueSwap, withdrawSwapOffer } from "@/lib/server/critique-swaps"
import { getServerDb } from "@/lib/server/db"
import { slidingWindow } from "@/lib/server/rate-limit"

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
    return reply({ ...(await listCritiqueSwaps({ db: getServerDb(), userId: who.userId })) })
  } catch (error) {
    return failed(error, "Listing critique swaps")
  }
}

export async function POST(request: Request) {
  const waiting = notReady()
  if (waiting) return waiting
  try {
    const who = await requireMember(request)
    if (who instanceof Response) return who
    if (perAccount(`critique-swaps:${who.userId}`)) return refuse(429, TOO_MANY)
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    if (!body || typeof body !== "object") return refuse(400, "That change didn’t arrive whole. Try again.")
    const deps = { db: getServerDb(), userId: who.userId }
    switch (body.op) {
      case "post":
        return reply({ swap: await postCritiqueSwap(deps, body) })
      case "withdraw":
        await withdrawCritiqueSwap(deps, body.id)
        return reply({})
      case "offer":
        return reply({ swap: await offerCritiqueSwap(deps, body) })
      case "withdraw-offer":
        return reply({ swap: await withdrawSwapOffer(deps, body.id) })
      case "accept":
        return reply({ swap: await acceptSwapOffer(deps, body) })
      case "sent":
        return reply({ swap: await markSwapNotesSent(deps, body.id) })
      default:
        return refuse(400, "Ascrivia's server didn't understand that request.")
    }
  } catch (error) {
    return failed(error, "Changing a critique swap")
  }
}
