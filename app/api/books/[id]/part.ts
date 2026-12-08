// What /api/books/[id]/file and /text share: a book the signed-in writer may read (theirs, or one shared
// with the circle), or a 404.

import { notReady, refuse, requireMember, STARTING } from "@/lib/server/access-routes"
import { getServerDb } from "@/lib/server/db"
import { bookPicturesUrl, ownBookFile } from "@/lib/server/own-books"
import { serverSigningSecret } from "@/lib/server/stack"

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
    const headers: Record<string, string> = {
      "content-type": part === "text" ? "application/json" : found.blob.type || "application/octet-stream",
      "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    }
    // Where the reader shows the book's pictures from (app/api/books/[id]/pictures).
    if (part === "text" && found.pictures > 0) headers["x-book-pictures"] = await bookPicturesUrl(serverSigningSecret(), id, who.userId, Date.now())
    // Its owner's text made before Ascrivia kept pictures: their browser reads the file again (POST /text).
    if (found.stale) headers["x-book-stale"] = "1"
    return new Response(found.blob, { headers })
  } catch (error) {
    console.error("Reading someone's book failed:", error)
    return refuse(503, STARTING)
  }
}
