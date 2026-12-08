// The browser's side of what each reader keeps about the Library's books: whether they want to read one,
// are reading it or have finished, how far they got and where (so another device opens at the same
// place), and the shelves they sort books onto. Only theirs. The server keeps them (lib/server/library.ts,
// app/api/library). Errors come back as AuthError with the server's words.

import { send } from "./auth/circle-access"
import { getAuth } from "./cloud/client"

export const READING_STATUSES = ["want", "reading", "finished"] as const
export type ReadingStatus = (typeof READING_STATUSES)[number]

// A book in the Library, whichever shelf it came from: a published book ("work:<id>"), a classic
// ("classic:<id>") or an uploaded EPUB or PDF ("own:<id>").
export type BookKind = "work" | "classic" | "own"
export const bookKey = (kind: BookKind, id: string) => `${kind}:${id}`

export interface LibraryEntryView {
  book: string
  status: ReadingStatus | null
  shelfIds: string[]
  // How far through the book, 0 to 1.
  fraction: number
  // Where the reader was, as the reader that opened it wrote it down (a chapter and page, a PDF's page).
  place: string | null
  readAt: string | null
}

export interface ShelfView {
  id: string
  name: string
  createdAt: string
}

export const SHELF_NAME_MAX = 60

export const getLibrary = () => send<{ entries: LibraryEntryView[]; shelves: ShelfView[] }>("/api/library", { method: "GET", signedIn: true })

export const getLibraryEntry = (book: string) =>
  send<{ entry: LibraryEntryView | null }>(`/api/library?book=${encodeURIComponent(book)}`, { method: "GET", signedIn: true }).then((reply) => reply.entry)

/** Sets a book's status, its shelves, or both. */
export const setLibraryEntry = (book: string, change: { status?: ReadingStatus | null; shelfIds?: string[] }) =>
  send<{ entry: LibraryEntryView }>("/api/library", { method: "POST", signedIn: true, body: { op: "entry", book, ...change } }).then((reply) => reply.entry)

export const addShelf = (name: string) => send<{ shelf: ShelfView }>("/api/library", { method: "POST", signedIn: true, body: { op: "add-shelf", name } }).then((reply) => reply.shelf)

export const renameShelf = (id: string, name: string) =>
  send<{ shelf: ShelfView }>("/api/library", { method: "POST", signedIn: true, body: { op: "rename-shelf", id, name } }).then((reply) => reply.shelf)

export const deleteShelf = (id: string) => send<Record<string, never>>("/api/library", { method: "POST", signedIn: true, body: { op: "delete-shelf", id } })

/**
 * Keeps how far the reader is in a book. `keepalive` lets the last save finish as the page closes.
 * Failing quietly is fine: the place is still kept on this device, and the next page turn tries again.
 */
export async function saveLibraryPlace(book: string, place: { fraction: number; place: string }, keepalive = false): Promise<void> {
  const token = await getAuth().getAccessToken()
  if (!token) return
  await fetch("/api/library", {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ op: "place", book, ...place }),
    cache: "no-store",
    keepalive,
  }).catch(() => undefined)
}
