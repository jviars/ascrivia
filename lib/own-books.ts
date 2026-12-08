// The browser's side of Library → Your books: the books a writer uploaded to read (an EPUB or a PDF), only
// theirs. The server keeps them (lib/server/own-books.ts, app/api/books). Errors come back as AuthError with
// the server's words.

import { AuthError } from "./auth/types"
import { send } from "./auth/circle-access"
import { getAuth } from "./cloud/client"
import type { ReaderBook } from "./reader-book"

export interface OwnBookView {
  id: string
  title: string
  author: string
  format: "epub" | "pdf"
  bytes: number
  // An EPUB's; a PDF's aren't counted.
  words: number
  createdAt: string
}

// An EPUB's text as the browser read it (lib/epub-import.ts). The server cleans it into what the reader opens.
export interface OwnBookText {
  title: string
  author: string
  chapters: { title: string; html: string }[]
}

export const OWN_BOOK_ACCEPT = ".epub,.pdf,application/epub+zip,application/pdf"

export const listOwnBooks = () => send<{ books: OwnBookView[]; maxBytes: number }>("/api/books", { method: "GET", signedIn: true })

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

/** Puts a book on the writer's shelf: the file, with an EPUB's text or a PDF's title and author as the browser read them. */
export async function addOwnBook(file: File, made: { text: OwnBookText } | { title: string; author: string }): Promise<OwnBookView> {
  const form = new FormData()
  form.set("file", file, file.name)
  if ("text" in made) form.set("text", new Blob([JSON.stringify(made.text)], { type: "application/json" }), "text.json")
  else {
    form.set("title", made.title)
    form.set("author", made.author)
  }
  const response = await signedInFetch("/api/books", { method: "POST", body: form })
  if (!response.ok) throw await failure(response)
  const payload = (await response.json()) as { ok: boolean; book?: OwnBookView; message?: string }
  if (!payload.ok || !payload.book) throw new AuthError(payload.message || "Something went wrong. Try again.")
  return payload.book
}

/** An EPUB's text, as the e-reader opens it. */
export async function ownBookText(id: string): Promise<ReaderBook> {
  const response = await signedInFetch(`/api/books/${encodeURIComponent(id)}/text`)
  if (!response.ok) throw await failure(response)
  return (await response.json()) as ReaderBook
}

/** A book's file as it was uploaded: a PDF to show, or either to download. */
export async function ownBookFile(id: string): Promise<ArrayBuffer> {
  const response = await signedInFetch(`/api/books/${encodeURIComponent(id)}/file`)
  if (!response.ok) throw await failure(response)
  return response.arrayBuffer()
}
