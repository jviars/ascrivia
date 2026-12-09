// The Paradee voice, away from the page: a sentence's text to phonemes the way misaki writes them
// (lib/read-aloud/vendor), the phonemes to sound with the Paradee model, and the sound as a WAV file.
// It all runs on this device, on ONNX Runtime's WebAssembly with one thread, so nothing is sent anywhere
// and no WebGPU is needed. The files load the first time a sentence is asked for (lib/read-aloud/voice-files.ts).
//
// A message is { id, text, voice } (voice: "af_heart" or "am_puck"); the answer is { id, wav } with the
// WAV's bytes, or null when the sentence has nothing to say, or { id, error }.

import { englishFallback, MisakiEnglish } from "./vendor/misaki-en.js"
import { ParadeeG2P } from "./vendor/paradee-g2p.js"
import { voiceFileUrl, type VoiceFileName } from "./voice-files"

// What's used of onnxruntime-web, which is loaded from the circle's address rather than bundled.
interface OrtTensor {
  data: unknown
  dims: readonly number[]
}
interface OrtSession {
  run(feeds: Record<string, OrtTensor>): Promise<Record<string, OrtTensor>>
}
interface Ort {
  env: { wasm: { wasmPaths?: { wasm: string }; numThreads?: number } }
  InferenceSession: { create(model: Uint8Array, options: { executionProviders: string[] }): Promise<OrtSession> }
  Tensor: new (type: string, data: unknown, dims: number[]) => OrtTensor
}

const SAMPLE_RATE = 24_000
// The model reads at most 512 ids, a pad at each end included.
const MAX_IDS = 510

const address = (name: VoiceFileName) => new URL(voiceFileUrl(name), self.location.origin).href
const fetched = async (name: VoiceFileName) => {
  const response = await fetch(address(name))
  if (!response.ok) throw new Error(`The voice's ${name} didn't load (${response.status})`)
  return response
}
const bytesOf = async (name: VoiceFileName) => new Uint8Array(await (await fetched(name)).arrayBuffer())
const jsonOf = async (name: VoiceFileName) => (await fetched(name)).json()

interface Voice {
  ort: Ort
  session: OrtSession
  vocab: Map<string, number>
  voices: string[]
  english: MisakiEnglish
}

let loading: Promise<Voice> | null = null

const load = () =>
  (loading ??= (async () => {
    const ort = (await import(/* turbopackIgnore: true */ /* webpackIgnore: true */ address("ort.mjs"))) as Ort
    ort.env.wasm.wasmPaths = { wasm: address("ort.wasm") }
    // Threads need a cross-origin isolated page, which this isn't.
    ort.env.wasm.numThreads = 1
    const [model, config, gold, silver, tags, g2pModel, g2pData] = await Promise.all([
      bytesOf("paradee.onnx"),
      jsonOf("paradee.json"),
      jsonOf("us_gold.json"),
      jsonOf("us_silver.json"),
      jsonOf("en-tags.json"),
      bytesOf("g2p.onnx"),
      jsonOf("g2p.json"),
    ])
    const session = await ort.InferenceSession.create(model, { executionProviders: ["wasm"] })
    const g2p = await ParadeeG2P.create(ort, g2pModel, g2pData)
    const data = { gold, silver }
    // Words misaki's dictionaries don't have (names, mostly) go to Paradee's own G2P.
    const english = new MisakiEnglish(false, data, tags, englishFallback(g2p, false, new MisakiEnglish(false, data, tags)))
    return { ort, session, vocab: new Map(Object.entries(config.vocab as Record<string, number>)), voices: config.voices as string[], english }
  })().catch((error) => {
    // A failed load is tried again with the next sentence.
    loading = null
    throw error
  }))

// Phoneme ids in pieces the model can read, each cut after a space where it can be.
function pieces(phonemes: string, vocab: Map<string, number>): number[][] {
  const chars = [...phonemes].filter((char) => vocab.has(char))
  const out: number[][] = []
  while (chars.length > 0) {
    let cut = chars.length
    if (cut > MAX_IDS) {
      const space = chars.lastIndexOf(" ", MAX_IDS)
      cut = space > MAX_IDS / 2 ? space + 1 : MAX_IDS
    }
    out.push(chars.splice(0, cut).map((char) => vocab.get(char) ?? 0))
  }
  return out
}

// 16-bit mono PCM: the WAV every browser plays.
function wav(samples: Float32Array): ArrayBuffer {
  const buffer = new ArrayBuffer(44 + samples.length * 2)
  const view = new DataView(buffer)
  const ascii = (at: number, text: string) => [...text].forEach((char, index) => view.setUint8(at + index, char.charCodeAt(0)))
  ascii(0, "RIFF")
  view.setUint32(4, 36 + samples.length * 2, true)
  ascii(8, "WAVE")
  ascii(12, "fmt ")
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, SAMPLE_RATE, true)
  view.setUint32(28, SAMPLE_RATE * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  ascii(36, "data")
  view.setUint32(40, samples.length * 2, true)
  samples.forEach((sample, index) => view.setInt16(44 + index * 2, Math.max(-1, Math.min(1, sample)) * 0x7fff, true))
  return buffer
}

async function speak(text: string, voiceName: string): Promise<ArrayBuffer | null> {
  const { ort, session, vocab, voices, english } = await load()
  const voice = Math.max(0, voices.indexOf(voiceName))
  const parts: Float32Array[] = []
  for (const ids of pieces(await english.phonemize(text), vocab)) {
    const out = await session.run({
      input_ids: new ort.Tensor("int64", BigInt64Array.from([0, ...ids, 0], BigInt), [1, ids.length + 2]),
      speed: new ort.Tensor("float32", new Float32Array([1]), [1]),
      voice: new ort.Tensor("int64", BigInt64Array.from([BigInt(voice)]), [1]),
    })
    parts.push(out.waveform.data as Float32Array)
  }
  const length = parts.reduce((sum, part) => sum + part.length, 0)
  if (length === 0) return null
  const samples = new Float32Array(length)
  parts.reduce((at, part) => (samples.set(part, at), at + part.length), 0)
  return wav(samples)
}

// One sentence at a time: ONNX Runtime refuses a run while another is going.
let queue: Promise<unknown> = Promise.resolve()

self.onmessage = (event: MessageEvent<{ id: number; text: string; voice: string }>) => {
  const { id, text, voice } = event.data
  const job = queue.then(() => speak(text, voice))
  queue = job.catch(() => undefined)
  job.then(
    (bytes) => self.postMessage({ id, wav: bytes }, { transfer: bytes ? [bytes] : [] }),
    (error) => self.postMessage({ id, error: error instanceof Error ? error.message : String(error) }),
  )
}
