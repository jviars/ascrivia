// The Paradee voice's files (lib/read-aloud/voice-files.ts), kept gzipped and named by their hash in
// voice-files/. The image carries them: the Dockerfile downloads them as it builds (scripts/fetch-voice.ts),
// so a circle never fetches anything to read aloud. Anywhere else (npm run dev), a file that isn't there
// yet is downloaded the first time someone listens and kept. Each one is checked against its SHA-256
// before it is kept, so a changed or broken download is refused, not served.
//
// The addresses are fixed in code, never typed by anyone, so this is plain fetch (redirects followed:
// Hugging Face answers with one to its file store), not lib/server/outbound.ts.

import { createHash } from "node:crypto"
import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { promisify } from "node:util"
import { gunzip, gzip } from "node:zlib"
import { VOICE_FILES, type VoiceFileName } from "@/lib/read-aloud/voice-files"

// Beside the app: /app/voice-files in the image, the checkout's own folder in development (git ignores it).
const FOLDER = join(process.cwd(), "voice-files")
const TIMEOUT_MS = 120_000
const packed = promisify(gzip)
const unpacked = promisify(gunzip)

const exists = (path: string) =>
  stat(path).then(
    () => true,
    () => false,
  )

/** Downloads one file and checks it is the one named, by its size and SHA-256. */
export async function fetchVoiceFile(name: VoiceFileName, get: typeof fetch = fetch): Promise<Buffer> {
  const file = VOICE_FILES[name]
  const response = await get(file.url, { redirect: "follow", signal: AbortSignal.timeout(TIMEOUT_MS) })
  if (!response.ok || !response.body) throw new Error(`${name}: the download answered ${response.status}`)
  const parts: Uint8Array[] = []
  let size = 0
  const reader = response.body.getReader()
  for (let read = await reader.read(); !read.done; read = await reader.read()) {
    size += read.value.byteLength
    if (size > file.bytes) {
      await reader.cancel()
      throw new Error(`${name}: the download is bigger than it should be`)
    }
    parts.push(read.value)
  }
  const bytes = Buffer.concat(parts)
  const hash = createHash("sha256").update(bytes).digest("hex")
  if (hash !== file.sha256) throw new Error(`${name}: the download isn't the file it should be (sha256 ${hash})`)
  return bytes
}

const kept = (name: VoiceFileName) => join(FOLDER, `${VOICE_FILES[name].sha256}.gz`)

async function download(name: VoiceFileName): Promise<void> {
  const bytes = await fetchVoiceFile(name)
  await mkdir(FOLDER, { recursive: true })
  // Written beside, then renamed, so a half-written file is never taken for a whole one.
  await writeFile(`${kept(name)}.part`, await packed(bytes, { level: 9 }))
  await rename(`${kept(name)}.part`, kept(name))
}

// One download per file at a time, however many readers ask for it at once.
const downloading = new Map<VoiceFileName, Promise<void>>()

/** The file's bytes, gzipped when the browser accepts that (every browser does), downloading it first if it isn't kept yet. */
export async function voiceFile(name: VoiceFileName, gzipped: boolean): Promise<Buffer> {
  if (!(await exists(kept(name)))) {
    let pending = downloading.get(name)
    if (!pending) {
      pending = download(name).finally(() => downloading.delete(name))
      downloading.set(name, pending)
    }
    await pending
  }
  const bytes = await readFile(kept(name))
  return gzipped ? bytes : unpacked(bytes)
}
