// One of the Paradee voice's files (lib/read-aloud/voice-files.ts), from the circle's own address. They
// are open-source models, dictionaries and the runtime that reads them, the same for every circle, so
// this asks for no sign-in: the reader of a shared book listens too. Each address carries the file's
// hash, so the browser keeps it for good and asks again only for a new one.

import { isVoiceFileName, VOICE_FILES } from "@/lib/read-aloud/voice-files"
import { voiceFile } from "@/lib/server/voice-files"

export const dynamic = "force-dynamic"

export async function GET(request: Request, { params }: { params: Promise<{ file: string }> }) {
  const { file } = await params
  if (!isVoiceFileName(file)) return new Response("Not found", { status: 404 })
  const gzipped = /\bgzip\b/.test(request.headers.get("accept-encoding") ?? "")
  try {
    const body = await voiceFile(file, gzipped)
    return new Response(new Uint8Array(body), {
      headers: {
        "content-type": VOICE_FILES[file].type,
        ...(gzipped ? { "content-encoding": "gzip" } : {}),
        vary: "accept-encoding",
        "cache-control": "public, max-age=31536000, immutable",
        "x-content-type-options": "nosniff",
      },
    })
  } catch (error) {
    console.error("The Paradee voice's files couldn't be fetched:", error)
    return new Response("The voice isn't available right now.", { status: 503 })
  }
}
