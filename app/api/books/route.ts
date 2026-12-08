// The books writers upload to read: GET lists the signed-in writer's own and the ones others shared with the
// circle, POST adds one of theirs (an EPUB or a comic with the text their browser made from it, or a PDF)
// (lib/server/own-books.ts).

import { CommunityError } from "@/lib/community/api"
import { notReady, refuse, reply, requireMember, STARTING, TOO_MANY } from "@/lib/server/access-routes"
import { getServerDb } from "@/lib/server/db"
import { serverFileStore } from "@/lib/server/file-storage"
import { addOwnBook, listOwnBooks, listSharedBooks, MAX_BOOK_BYTES, MAX_TEXT_BYTES } from "@/lib/server/own-books"
import { slidingWindow } from "@/lib/server/rate-limit"
import { readFormUpTo } from "@/lib/server/read-body"

export const dynamic = "force-dynamic"

const perAccount = slidingWindow(30, 60 * 60 * 1000)

const maxBytes = async () => ((await serverFileStore().catch(() => null)) ? MAX_BOOK_BYTES.bucket : MAX_BOOK_BYTES.database)

export async function GET(request: Request) {
  const waiting = notReady()
  if (waiting) return waiting
  try {
    const who = await requireMember(request)
    if (who instanceof Response) return who
    const deps = { db: getServerDb(), userId: who.userId }
    const [books, shared, limit] = await Promise.all([listOwnBooks(deps), listSharedBooks(deps), maxBytes()])
    // canTakeDown: an owner or co-owner, who may take someone's shared book off the circle's shelf.
    return reply({ books, shared, maxBytes: limit, canTakeDown: who.role !== null })
  } catch (error) {
    console.error("Listing someone's books failed:", error)
    return refuse(503, STARTING)
  }
}

export async function POST(request: Request) {
  const waiting = notReady()
  if (waiting) return waiting
  try {
    const who = await requireMember(request)
    if (who instanceof Response) return who
    if (perAccount(`own-books:${who.userId}`)) return refuse(429, TOO_MANY)
    const limit = await maxBytes()
    const tooBig = () => refuse(413, `That book is bigger than the ${Math.round(limit / (1024 * 1024))} MB this circle takes.`)
    let form: FormData | null
    try {
      // The file, an EPUB's text, and the form around them; anything far past that isn't a book this circle takes.
      form = await readFormUpTo(request, limit + MAX_TEXT_BYTES + 1024 * 1024)
    } catch {
      return refuse(400, "That book didn’t arrive whole. Try again.")
    }
    if (!form) return tooBig()
    const file = form.get("file")
    if (!(file instanceof Blob)) return refuse(400, "Choose an EPUB, a PDF or a comic (CBZ).")
    const textPart = form.get("text")
    let text: unknown
    if (textPart instanceof Blob) {
      if (textPart.size > MAX_TEXT_BYTES) return refuse(413, "That EPUB has more text than Ascrivia’s reader opens.")
      try {
        text = JSON.parse(await textPart.text())
      } catch {
        return refuse(400, "That EPUB’s text didn’t arrive whole. Try adding it again.")
      }
    }
    const book = await addOwnBook(
      { db: getServerDb(), userId: who.userId, hasBucket: limit === MAX_BOOK_BYTES.bucket },
      { file, fileName: file instanceof File ? file.name : "", format: form.get("format"), text, title: form.get("title"), author: form.get("author") },
    )
    return reply({ book })
  } catch (error) {
    if (error instanceof CommunityError) return refuse(error.code === "slow-down" ? 429 : 400, error.message)
    console.error("Adding someone's book failed:", error)
    return refuse(503, "Ascrivia couldn’t keep that book just now. Try again in a moment.")
  }
}
