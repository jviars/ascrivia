// The circle's book clubs (lib/server/book-clubs.ts). GET lists them (?work= for one book's), or with
// ?club= shows one, and with &chapter= its thread for a member who's read that far. POST changes them,
// by `op`: "start", "join", "leave", "end", "read-through" (how far they've read), "post" and "remove-post".

import { CommunityError } from "@/lib/community/api"
import { notReady, refuse, reply, requireMember, STARTING, TOO_MANY } from "@/lib/server/access-routes"
import { addClubPost, bookClub, clubThread, endBookClub, joinBookClub, leaveBookClub, listBookClubs, removeClubPost, setClubReadThrough, startBookClub } from "@/lib/server/book-clubs"
import { getServerDb } from "@/lib/server/db"
import { slidingWindow } from "@/lib/server/rate-limit"

export const dynamic = "force-dynamic"

const perAccount = slidingWindow(300, 60 * 60 * 1000)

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
    const params = new URL(request.url).searchParams
    const club = params.get("club")
    if (club !== null) {
      const chapter = params.get("chapter")
      if (chapter !== null) return reply({ posts: await clubThread(deps, club, Number(chapter)) })
      return reply({ club: await bookClub(deps, club) })
    }
    return reply({ clubs: await listBookClubs(deps, params.get("work")) })
  } catch (error) {
    return failed(error, "Showing a book club")
  }
}

export async function POST(request: Request) {
  const waiting = notReady()
  if (waiting) return waiting
  try {
    const who = await requireMember(request)
    if (who instanceof Response) return who
    if (perAccount(`book-clubs:${who.userId}`)) return refuse(429, TOO_MANY)
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    if (!body || typeof body !== "object") return refuse(400, "That change didn’t arrive whole. Try again.")
    const deps = { db: getServerDb(), userId: who.userId }
    switch (body.op) {
      case "start":
        return reply({ club: await startBookClub(deps, body) })
      case "join":
        return reply({ club: await joinBookClub(deps, body.id) })
      case "leave":
        await leaveBookClub(deps, body.id)
        return reply({})
      case "end":
        await endBookClub(deps, body.id)
        return reply({})
      case "read-through":
        return reply({ club: await setClubReadThrough(deps, body) })
      case "post":
        return reply({ post: await addClubPost(deps, body) })
      case "remove-post":
        await removeClubPost(deps, body)
        return reply({})
      default:
        return refuse(400, "Ascrivia's server didn't understand that request.")
    }
  } catch (error) {
    return failed(error, "Changing a book club")
  }
}
