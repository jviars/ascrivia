// Library → Your books: DELETE takes one of the signed-in writer's books off their shelf, files and all.

import { notReady, refuse, reply, requireMember, STARTING } from "@/lib/server/access-routes"
import { getServerDb } from "@/lib/server/db"
import { deleteOwnBook } from "@/lib/server/own-books"

export const dynamic = "force-dynamic"

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const waiting = notReady()
  if (waiting) return waiting
  try {
    const who = await requireMember(request)
    if (who instanceof Response) return who
    const { id } = await params
    if (!(await deleteOwnBook({ db: getServerDb(), userId: who.userId }, id))) return refuse(404, "That book isn’t on your shelf any more.")
    return reply({})
  } catch (error) {
    console.error("Removing someone's book failed:", error)
    return refuse(503, STARTING)
  }
}
