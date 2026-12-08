// An EPUB on the signed-in writer's shelf, as the e-reader opens it: GET reads it (theirs, or one shared with
// the circle); POST makes one of theirs again from its file, as their browser read it now, for a book added
// before Ascrivia kept pictures (rereadOwnBook in lib/server/own-books.ts).

import { CommunityError } from "@/lib/community/api"
import { notReady, refuse, reply, requireMember, STARTING } from "@/lib/server/access-routes"
import { getServerDb } from "@/lib/server/db"
import { serverFileStore } from "@/lib/server/file-storage"
import { MAX_TEXT_BYTES, rereadOwnBook } from "@/lib/server/own-books"
import { readUpTo } from "@/lib/server/read-body"
import { bookPart } from "../part"

export const dynamic = "force-dynamic"

export const GET = (request: Request, context: { params: Promise<{ id: string }> }) => bookPart(request, context, "text")

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const waiting = notReady()
  if (waiting) return waiting
  try {
    const who = await requireMember(request)
    if (who instanceof Response) return who
    const { id } = await params
    const body = await readUpTo(request, MAX_TEXT_BYTES)
    if (body === null) return refuse(413, "That EPUB has more text than Ascrivia’s reader opens.")
    let text: unknown
    try {
      text = JSON.parse(body)
    } catch {
      return refuse(400, "That EPUB’s text didn’t arrive whole. Try again.")
    }
    const hasBucket = !!(await serverFileStore().catch(() => null))
    if (!(await rereadOwnBook({ db: getServerDb(), userId: who.userId, hasBucket }, id, text))) return refuse(404, "That book isn’t in the Library any more.")
    return reply({})
  } catch (error) {
    if (error instanceof CommunityError) return refuse(400, error.message)
    console.error("Reading someone's book again failed:", error)
    return refuse(503, STARTING)
  }
}
