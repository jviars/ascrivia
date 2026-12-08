// What /api/books/[id]/file and /text share: a book the signed-in writer may read (theirs, or one shared
// with the circle), or a 404.

import { notReady, refuse, requireMember, STARTING } from "@/lib/server/access-routes"
import { getServerDb } from "@/lib/server/db"
import { ownBookFile } from "@/lib/server/own-books"

export async function bookPart(request: Request, { params }: { params: Promise<{ id: string }> }, part: "file" | "text"): Promise<Response> {
  const waiting = notReady()
  if (waiting) return waiting
  try {
    const who = await requireMember(request)
    if (who instanceof Response) return who
    const { id } = await params
    const found = await ownBookFile({ db: getServerDb(), userId: who.userId }, id, part)
    if (!found) return refuse(404, "That book isn’t in the Library any more.")
    const name = `${found.book.title.replace(/[^\p{L}\p{N} .,'()-]+/gu, "").trim() || "book"}.${found.book.format}`
    return new Response(found.blob, {
      headers: {
        "content-type": part === "text" ? "application/json" : found.blob.type || "application/octet-stream",
        "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
      },
    })
  } catch (error) {
    console.error("Reading someone's book failed:", error)
    return refuse(503, STARTING)
  }
}
