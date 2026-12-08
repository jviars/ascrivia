// One uploaded book: PUT changes one of the signed-in writer's own (its name, author, genres, cover, and
// whether the circle can read it), or lets the circle's owner or a co-owner stop sharing someone's; DELETE
// takes one of theirs out of the Library, files and all (lib/server/own-books.ts).

import { CommunityError } from "@/lib/community/api"
import type { OwnBookChange } from "@/lib/own-books"
import { notReady, refuse, reply, requireMember, STARTING } from "@/lib/server/access-routes"
import { getServerDb } from "@/lib/server/db"
import { deleteOwnBook, updateOwnBook } from "@/lib/server/own-books"

export const dynamic = "force-dynamic"

const GONE = "That book isn’t in the Library any more."

export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const waiting = notReady()
  if (waiting) return waiting
  try {
    const who = await requireMember(request)
    if (who instanceof Response) return who
    const { id } = await params
    const body = (await request.json().catch(() => null)) as OwnBookChange | null
    if (!body || typeof body !== "object") return refuse(400, "That change didn’t arrive whole. Try again.")
    const book = await updateOwnBook({ db: getServerDb(), userId: who.userId, canTakeDown: who.role !== null }, id, body)
    if (!book) return refuse(404, GONE)
    return reply({ book })
  } catch (error) {
    if (error instanceof CommunityError) return refuse(400, error.message)
    console.error("Changing someone's book failed:", error)
    return refuse(503, STARTING)
  }
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const waiting = notReady()
  if (waiting) return waiting
  try {
    const who = await requireMember(request)
    if (who instanceof Response) return who
    const { id } = await params
    if (!(await deleteOwnBook({ db: getServerDb(), userId: who.userId }, id))) return refuse(404, GONE)
    return reply({})
  } catch (error) {
    console.error("Removing someone's book failed:", error)
    return refuse(503, STARTING)
  }
}
