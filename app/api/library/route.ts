// What the signed-in reader keeps about the Library's books (lib/server/library.ts). GET lists their books
// and shelves, or with ?book= what they keep about one. POST changes them, by `op`: "entry" (a book's
// status and shelves), "place" (how far they've read), "add-mark", "edit-mark" and "remove-mark" (their
// highlights and bookmarks), "add-shelf", "rename-shelf" and "delete-shelf".

import { CommunityError } from "@/lib/community/api"
import { notReady, refuse, reply, requireMember, STARTING, TOO_MANY } from "@/lib/server/access-routes"
import { getServerDb } from "@/lib/server/db"
import { addMark, addShelf, deleteShelf, editMark, libraryEntry, listLibrary, removeMark, renameShelf, saveLibraryPlace, setLibraryEntry } from "@/lib/server/library"
import { slidingWindow } from "@/lib/server/rate-limit"

export const dynamic = "force-dynamic"

// Page turns save a place every few seconds; this is far past anyone reading.
const perAccount = slidingWindow(1200, 60 * 60 * 1000)

export async function GET(request: Request) {
  const waiting = notReady()
  if (waiting) return waiting
  try {
    const who = await requireMember(request)
    if (who instanceof Response) return who
    const deps = { db: getServerDb(), userId: who.userId }
    const book = new URL(request.url).searchParams.get("book")
    if (book !== null) return reply({ entry: await libraryEntry(deps, book) })
    return reply(await listLibrary(deps))
  } catch (error) {
    console.error("Listing someone's Library failed:", error)
    return refuse(503, STARTING)
  }
}

export async function POST(request: Request) {
  const waiting = notReady()
  if (waiting) return waiting
  try {
    const who = await requireMember(request)
    if (who instanceof Response) return who
    if (perAccount(`library:${who.userId}`)) return refuse(429, TOO_MANY)
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    if (!body || typeof body !== "object") return refuse(400, "That change didn’t arrive whole. Try again.")
    const deps = { db: getServerDb(), userId: who.userId }
    switch (body.op) {
      case "entry":
        return reply({ entry: await setLibraryEntry(deps, body) })
      case "place":
        return reply({ entry: await saveLibraryPlace(deps, body) })
      case "add-mark":
        return reply({ entry: await addMark(deps, body) })
      case "edit-mark":
        return reply({ entry: await editMark(deps, body) })
      case "remove-mark":
        return reply({ entry: await removeMark(deps, body) })
      case "add-shelf":
        return reply({ shelf: await addShelf(deps, body) })
      case "rename-shelf":
        return reply({ shelf: await renameShelf(deps, body) })
      case "delete-shelf":
        await deleteShelf(deps, body)
        return reply({})
      default:
        return refuse(400, "Ascrivia's server didn't understand that request.")
    }
  } catch (error) {
    if (error instanceof CommunityError) return refuse(error.code === "not-found" ? 404 : error.code === "slow-down" ? 429 : 400, error.message)
    console.error("Changing someone's Library failed:", error)
    return refuse(503, STARTING)
  }
}
