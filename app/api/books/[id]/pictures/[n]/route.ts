// One picture of a book in the Library: an EPUB's illustration or a comic's page, at the signed link the
// reader was given with the book's text (lib/server/own-books.ts), for as long as they may read it.

import { notReady, refuse, STARTING } from "@/lib/server/access-routes"
import { getServerDb } from "@/lib/server/db"
import { ownBookPicture } from "@/lib/server/own-books"
import { serverSigningSecret } from "@/lib/server/stack"

export const dynamic = "force-dynamic"

export async function GET(request: Request, { params }: { params: Promise<{ id: string; n: string }> }) {
  const waiting = notReady()
  if (waiting) return waiting
  try {
    const { id, n } = await params
    const now = Date.now()
    const found = /^\d{1,5}$/.test(n) ? await ownBookPicture(getServerDb(), serverSigningSecret(), id, Number(n), new URL(request.url).searchParams.get("t"), now) : null
    if (!found) return refuse(404, "That picture isn’t there any more.")
    return new Response(found.blob, {
      headers: {
        "content-type": found.mime,
        // Kept by their browser until the link runs out, and by nobody else.
        "cache-control": `private, max-age=${Math.max(0, Math.floor(found.until - now / 1000))}, immutable`,
        "x-content-type-options": "nosniff",
      },
    })
  } catch (error) {
    console.error("Showing a book's picture failed:", error)
    return refuse(503, STARTING)
  }
}
