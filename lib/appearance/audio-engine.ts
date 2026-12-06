"use client"

// One shared Web Audio graph for typing sounds, which plays short sounds with low enough latency to keep
// up with typing.

let context: AudioContext | null = null
const decoded = new Map<string, Promise<AudioBuffer | null>>()
let activeVoices = 0
const MAX_VOICES = 12

function audioContext(): AudioContext | null {
  if (typeof window === "undefined") return null
  if (context) return context
  const AudioContextClass = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!AudioContextClass) return null
  context = new AudioContextClass({ latencyHint: "interactive" })
  // Browsers keep audio suspended until the page is interacted with.
  const resume = () => {
    if (context?.state === "suspended") void context.resume().catch(() => {})
  }
  window.addEventListener("pointerdown", resume, true)
  window.addEventListener("keydown", resume, true)
  return context
}

// Decodes a sound once per key. Bytes that are not decodable audio resolve to null.
export function decodeSound(key: string, bytes: Uint8Array): Promise<AudioBuffer | null> {
  const existing = decoded.get(key)
  if (existing) return existing
  const ctx = audioContext()
  const pending = ctx ? ctx.decodeAudioData(bytes.slice().buffer as ArrayBuffer).catch(() => null) : Promise.resolve(null)
  decoded.set(key, pending)
  return pending
}

// A short sound with a little variation in pitch and level, so repeats don't sound identical.
export function playOneShot(buffer: AudioBuffer, volume: number, variation = 0.04) {
  const ctx = audioContext()
  if (!ctx || ctx.state !== "running" || activeVoices >= MAX_VOICES || volume <= 0) return
  const source = ctx.createBufferSource()
  source.buffer = buffer
  source.playbackRate.value = 1 + (Math.random() * 2 - 1) * variation
  const gain = ctx.createGain()
  gain.gain.value = Math.min(1, volume * (0.85 + Math.random() * 0.15))
  source.connect(gain)
  gain.connect(ctx.destination)
  activeVoices += 1
  source.onended = () => {
    activeVoices -= 1
    source.disconnect()
    gain.disconnect()
  }
  source.start()
}

// Called from a click, so a preview can play even before anything else has unlocked audio.
export async function unlockAudio() {
  const ctx = audioContext()
  if (ctx?.state === "suspended") await ctx.resume().catch(() => {})
}
