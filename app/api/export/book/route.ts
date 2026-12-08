// A book made into a file on the circle's server, for the phone app: the print-ready PDF and the EPUB
// (lib/server/book-export.ts). Signed in with the same access token as /api/cloud. Answers with the
// file, or with { ok: false, error } like /api/cloud when it can't.

import type { CloudResponse } from "@/lib/cloud/remote-protocol"
import { BookExportError, exportBook } from "@/lib/server/book-export"
import { getServerDb } from "@/lib/server/db"
import { slidingWindow } from "@/lib/server/rate-limit"
import { readUpTo } from "@/lib/server/read-body"
import { identify } from "@/lib/server/supabase-admin"

const NO_STORE = { "cache-control": "no-store" }

const failure = (status: number, code: string, message: string, kind: "Error" | "AuthError" = "Error") =>
  Response.json({ ok: false, error: { kind, code, message }, changed: [] } satisfies CloudResponse, { status, headers: NO_STORE })

// Each book is a few seconds of the server's time, so a few a minute for each writer. The PDF fonts are
// read from public/fonts on disk (lib/pdf-layout.ts).
const tooManyBooks = slidingWindow(6, 60_000)

// "The Salt Orchard.pdf", with a plain ASCII fallback for clients that want one.
const disposition = (fileName: string) =>
  `attachment; filename="${fileName.replace(/[^\x20-\x7e]+/g, "_").replace(/["\\]/g, "")}"; filename*=UTF-8''${encodeURIComponent(fileName)}`

export async function POST(request: Request) {
  let identity: Awaited<ReturnType<typeof identify>>
  try {
    identity = await identify(request.headers.get("authorization"))
  } catch (error) {
    console.error("Ascrivia server setup failed:", error)
    return failure(503, "server", "The circle’s server isn’t available right now. Try again in a moment.")
  }
  if (!identity) return failure(401, "signed-out", "Your sign-in has ended. Sign in again.", "AuthError")

  if (tooManyBooks(identity.userId)) return failure(429, "busy", "That's a lot of books in a minute. Wait a moment, then try again.")

  let input: unknown
  try {
    // A book's id, the format and the trim: never more than a few hundred bytes.
    const text = await readUpTo(request, 16 * 1024)
    if (text === null) return failure(413, "invalid", "The circle’s server didn’t understand that request. Reload the page and try again.")
    input = JSON.parse(text)
  } catch {
    return failure(400, "invalid", "The circle’s server didn’t understand that request. Reload the page and try again.")
  }

  try {
    const file = await exportBook(getServerDb(), identity.userId, input)
    return new Response(Uint8Array.from(file.bytes), {
      headers: { ...NO_STORE, "content-type": file.contentType, "content-disposition": disposition(file.fileName) },
    })
  } catch (error) {
    if (error instanceof BookExportError) return failure(error.status, error.code, error.message)
    console.error("Ascrivia couldn't make a book:", error)
    return failure(500, "server", "The circle’s server couldn’t make that file. Try again in a moment.")
  }
}
