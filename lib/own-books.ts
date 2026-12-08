// The browser's side of the books writers upload to read (an EPUB, a PDF or a comic): only theirs, unless they
// share one with the circle. The server keeps them (lib/server/own-books.ts, app/api/books). Errors come
// back as AuthError with the server's words.

import { AuthError } from "./auth/types"
import { send } from "./auth/circle-access"
import { getAuth } from "./cloud/client"
import type { ReaderBook } from "./reader-book"

export interface OwnBookView {
  id: string
  title: string
  author: string
  format: "epub" | "pdf" | "cbz"
  bytes: number
  // An EPUB's; a PDF's aren't counted.
  words: number
  genres: string[]
  // The series it's in ("Spice and Wolf") and its number there, as the file said or the reader set; the Library bundles a series.
  series: string | null
  seriesIndex: number | null
  // An image ("img_…", shown from /api/media), or null for a typeset cover.
  coverId: string | null
  // Whether everyone in the circle can find and read it, and since when.
  shared: boolean
  sharedAt: string | null
  createdAt: string
  // Whether the one asking added it; if not, who did.
  mine: boolean
  ownerName: string | null
}

export const OWN_BOOK_GENRES_MAX = 6

// An EPUB's or a comic's text as the browser read it (lib/epub-import.ts). The server cleans it into what the
// reader opens, and takes out the pictures it shows ("zip:<path in the file>").
export interface OwnBookText {
  title: string
  author: string
  series?: string
  seriesIndex?: number
  chapters: { title: string; html: string }[]
  // All pictures, a page or two at a time; pages turned right to left (manga).
  layout?: "pictures"
  direction?: "rtl"
}

export const OWN_BOOK_ACCEPT = ".epub,.pdf,.cbz,application/epub+zip,application/pdf,application/vnd.comicbook+zip,application/x-cbz"

/** What kind of book a file is, by its name or type, or null for one the Library doesn't take. */
export const ownBookKind = (file: { name: string; type: string }): "epub" | "pdf" | "cbz" | null =>
  /\.pdf$/i.test(file.name) || file.type === "application/pdf"
    ? "pdf"
    : /\.epub$/i.test(file.name) || file.type === "application/epub+zip"
      ? "epub"
      : /\.cbz$/i.test(file.name) || /^application\/(vnd\.comicbook\+zip|x-cbz)$/.test(file.type)
        ? "cbz"
        : null

// Theirs, and the ones others in the circle shared.
export const listOwnBooks = () => send<{ books: OwnBookView[]; shared: OwnBookView[]; maxBytes: number; canTakeDown: boolean }>("/api/books", { method: "GET", signedIn: true })

export interface OwnBookChange {
  title?: string
  author?: string
  genres?: string[]
  series?: string | null
  seriesIndex?: number | null
  coverId?: string | null
  shared?: boolean
  // Sharing asks them to say they may: they wrote it, it's in the public domain, or they have leave.
  rights?: boolean
}

/** Changes one of their books, or (for the circle's owner) stops sharing someone else's. */
export const updateOwnBook = (id: string, change: OwnBookChange) =>
  send<{ book: OwnBookView }>(`/api/books/${encodeURIComponent(id)}`, { method: "PUT", signedIn: true, body: change }).then((reply) => reply.book)

export const deleteOwnBook = (id: string) => send<Record<string, never>>(`/api/books/${encodeURIComponent(id)}`, { method: "DELETE", signedIn: true })

const OFFLINE = "Couldn't reach Ascrivia. Check your connection and try again."

async function signedInFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const token = await getAuth().getAccessToken()
  try {
    return await fetch(path, { ...init, headers: token ? { authorization: `Bearer ${token}` } : {}, cache: "no-store" })
  } catch {
    throw new AuthError(OFFLINE)
  }
}

async function failure(response: Response): Promise<AuthError> {
  const payload = (await response.json().catch(() => null)) as { message?: string } | null
  return new AuthError(payload?.message || (response.status === 404 ? "That book isn’t on your shelf any more." : "Ascrivia's server isn't available right now. Try again in a moment."))
}

/** A signed-in POST that says how much of the upload has gone (0 to 1): fetch can't tell a page that. */
async function postWithProgress(path: string, body: FormData, onProgress: (sent: number) => void): Promise<Response> {
  const token = await getAuth().getAccessToken()
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest()
    request.open("POST", path)
    if (token) request.setRequestHeader("authorization", `Bearer ${token}`)
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(event.loaded / event.total)
    }
    request.onload = () => resolve(new Response(request.responseText, { status: request.status, headers: { "content-type": request.getResponseHeader("content-type") ?? "application/json" } }))
    request.onerror = () => reject(new AuthError(OFFLINE))
    request.send(body)
  })
}

/**
 * Puts a book on the writer's shelf: the file, with an EPUB's text or a PDF's title and author as the browser
 * read them. `onProgress` hears how much of it has been sent, from 0 to 1.
 */
export async function addOwnBook(file: File, made: { text: OwnBookText } | { title: string; author: string }, onProgress?: (sent: number) => void): Promise<OwnBookView> {
  const form = new FormData()
  form.set("file", file, file.name)
  // A comic is a zip as an EPUB is; only its name says which.
  if (ownBookKind(file) === "cbz") form.set("format", "cbz")
  if ("text" in made) form.set("text", new Blob([JSON.stringify(made.text)], { type: "application/json" }), "text.json")
  else {
    form.set("title", made.title)
    form.set("author", made.author)
  }
  const response = onProgress ? await postWithProgress("/api/books", form, onProgress) : await signedInFetch("/api/books", { method: "POST", body: form })
  if (!response.ok) throw await failure(response)
  const payload = (await response.json()) as { ok: boolean; book?: OwnBookView; message?: string }
  if (!payload.ok || !payload.book) throw new AuthError(payload.message || "Something went wrong. Try again.")
  return payload.book
}

/**
 * An EPUB's or a comic's text, as the reader opens it, with the link its pictures are shown from, and whether
 * it's one of theirs made before Ascrivia kept pictures (`stale`: read it again with rereadOwnBook).
 */
export async function ownBookText(id: string): Promise<{ book: ReaderBook; stale: boolean }> {
  const response = await signedInFetch(`/api/books/${encodeURIComponent(id)}/text`)
  if (!response.ok) throw await failure(response)
  const book = (await response.json()) as ReaderBook
  const pictures = response.headers.get("x-book-pictures")
  return { book: pictures?.startsWith("/api/books/") ? { ...book, pictureUrl: pictures } : book, stale: response.headers.get("x-book-stale") === "1" }
}

/** Makes one of their books' text again from its file, as `text` their browser read it now, so its pictures show. */
export const rereadOwnBook = (id: string, text: OwnBookText) =>
  send<Record<string, never>>(`/api/books/${encodeURIComponent(id)}/text`, { method: "POST", signedIn: true, body: text })

/** A book's file as it was uploaded: a PDF to show, or either to download. */
export async function ownBookFile(id: string): Promise<ArrayBuffer> {
  const response = await signedInFetch(`/api/books/${encodeURIComponent(id)}/file`)
  if (!response.ok) throw await failure(response)
  return response.arrayBuffer()
}
