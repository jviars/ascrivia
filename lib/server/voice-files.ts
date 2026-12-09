// The Paradee voice's files (lib/read-aloud/voice-files.ts), fetched by the server the first time
// someone listens and kept on its disk after that. Each one is checked against its SHA-256 before it is
// kept, so a changed or broken download is refused, not served. They are kept by hash, and a gzipped
// copy beside each, in the system's temporary folder: a new deploy starts without them and fetches them
// again on first use.
//
// The addresses are fixed in code, never typed by anyone, so this is plain fetch (redirects followed:
// Hugging Face answers with one to its file store), not lib/server/outbound.ts.

import { createHash } from "node:crypto"
import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { promisify } from "node:util"
import { gzip } from "node:zlib"
import { VOICE_FILES, type VoiceFileName } from "@/lib/read-aloud/voice-files"

const FOLDER = join(tmpdir(), "ascrivia-voice")
const TIMEOUT_MS = 120_000
const packed = promisify(gzip)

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

async function download(name: VoiceFileName): Promise<void> {
  const file = VOICE_FILES[name]
  const bytes = await fetchVoiceFile(name)
  await mkdir(FOLDER, { recursive: true })
  // Written beside, then renamed, so a half-written file is never taken for a whole one.
  const base = join(FOLDER, file.sha256)
  await writeFile(`${base}.gz.part`, await packed(bytes, { level: 9 }))
  await rename(`${base}.gz.part`, `${base}.gz`)
  await writeFile(`${base}.part`, bytes)
  await rename(`${base}.part`, base)
}

// One download per file at a time, however many readers ask for it at once.
const downloading = new Map<VoiceFileName, Promise<void>>()

/** The file's bytes, gzipped when the browser accepts that, downloading it first if this server hasn't yet. */
export async function voiceFile(name: VoiceFileName, gzipped: boolean): Promise<Buffer> {
  const base = join(FOLDER, VOICE_FILES[name].sha256)
  if (!(await exists(base))) {
    let pending = downloading.get(name)
    if (!pending) {
      pending = download(name).finally(() => downloading.delete(name))
      downloading.set(name, pending)
    }
    await pending
  }
  return readFile(gzipped ? `${base}.gz` : base)
}
