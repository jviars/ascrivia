// The Paradee voice for Listen, on the page's side: one worker (lib/read-aloud/paradee.worker.ts) that
// makes each sentence's sound on this device, started the first time a sentence is asked for.

export const PARADEE_VOICES = [
  { id: "paradee:af_heart", voice: "af_heart", label: "Paradee, female" },
  { id: "paradee:am_puck", voice: "am_puck", label: "Paradee, male" },
] as const

export type ParadeeVoiceId = (typeof PARADEE_VOICES)[number]["id"]

/** The first time, the voice's files come down from the circle: about this much, gzipped. */
export const PARADEE_DOWNLOAD = "about 14 MB"

/** Whether this browser can run it: a module worker and WebAssembly. */
export const canRunParadee = () => typeof window !== "undefined" && typeof Worker === "function" && typeof WebAssembly === "object"

type Waiting = { resolve: (wav: Blob | null) => void; reject: (error: Error) => void }

let worker: Worker | null = null
const waiting = new Map<number, Waiting>()
let nextId = 0

const failAll = (error: Error) => {
  for (const entry of waiting.values()) entry.reject(error)
  waiting.clear()
}

function start(): Worker {
  const started = new Worker(new URL("./paradee.worker.ts", import.meta.url), { type: "module" })
  started.onmessage = (event: MessageEvent<{ id: number; wav?: ArrayBuffer | null; error?: string }>) => {
    const { id, wav, error } = event.data
    const entry = waiting.get(id)
    waiting.delete(id)
    if (!entry) return
    if (error) entry.reject(new Error(error))
    else entry.resolve(wav ? new Blob([wav], { type: "audio/wav" }) : null)
  }
  started.onerror = (event) => {
    // A worker that couldn't start: the next sentence starts a new one.
    event.preventDefault()
    failAll(new Error(event.message || "The voice couldn't start"))
    started.terminate()
    if (worker === started) worker = null
  }
  return started
}

/** One sentence in a Paradee voice, as a WAV; null when it has nothing to say (only punctuation, say). */
export function paradeeSpeak(text: string, voice: string): Promise<Blob | null> {
  worker ??= start()
  const id = nextId++
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject })
    worker?.postMessage({ id, text, voice })
  })
}
