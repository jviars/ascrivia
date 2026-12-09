"use client"

// The voice that Listen reads with, in the writing room (components/read-aloud.tsx) and the reader
// (components/e-reader.tsx). Each reads a sentence at a time: say() speaks one and answers true once it's
// done, or false if it was stopped or couldn't be spoken.
//
// Two kinds of voice, both on this device, so nothing is sent anywhere:
// - Paradee, a female and a male voice made on this device (lib/read-aloud/paradee.ts). The first
//   time, its files come down from the circle, and the next sentences are made while one plays.
// - The device's own voices. Only those it says are on the device: a browser can also offer voices
//   that send the text to a company's server to be read (some of Chrome's and Edge's), and those aren't
//   listed.
//
// The voice and speed are kept on the device. Paradee's female voice is the first choice when the
// browser can run it.

import { useCallback, useEffect, useRef, useState } from "react"
import { readLocalStorage } from "@/lib/brand"
import { canRunParadee, PARADEE_DOWNLOAD, PARADEE_VOICES, paradeeSpeak } from "@/lib/read-aloud/paradee"

export const RATES = ["0.8", "0.9", "1", "1.15", "1.3", "1.5"]
const VOICE_KEY = "ascrivia.read-aloud.voice"
const RATE_KEY = "ascrivia.read-aloud.rate"
// The device's default voice, as a choice.
const DEVICE_DEFAULT = ""
// Sentences kept made: the one playing and those just ahead of it.
const KEEP = 6
// A millisecond of silence, played on the tap that starts reading, so the browser lets the voice play later.
const SILENCE = "data:audio/wav;base64,UklGRlQAAABXQVZFZm10IBAAAAABAAEAwF0AAIC7AAACABAAZGF0YTAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="

export interface VoiceOption {
  id: string
  label: string
}

const remember = (key: string, value: string) => {
  try {
    window.localStorage.setItem(key, value)
  } catch {
    // Not remembered in a private window.
  }
}

const speechAvailable = () => typeof window !== "undefined" && "speechSynthesis" in window && typeof SpeechSynthesisUtterance !== "undefined"

// The device's own voices: the page's language first, then the rest.
const deviceVoices = (): SpeechSynthesisVoice[] => {
  if (!speechAvailable()) return []
  const language = (document.documentElement.lang || navigator.language || "en").slice(0, 2).toLowerCase()
  const first = (voice: SpeechSynthesisVoice) => (voice.lang.toLowerCase().startsWith(language) ? 0 : 1)
  return window.speechSynthesis
    .getVoices()
    .filter((voice) => voice.localService)
    .sort((left, right) => first(left) - first(right) || left.name.localeCompare(right.name))
}

export function useSpeech() {
  const [paradee, setParadee] = useState(false)
  const [devices, setDevices] = useState<SpeechSynthesisVoice[]>([])
  const [voiceId, setVoiceIdState] = useState(DEVICE_DEFAULT)
  const [rate, setRateState] = useState("1")
  // What the listener should know: the voice getting ready, or that it couldn't.
  const [note, setNote] = useState<string | null>(null)
  const settingsRef = useRef({ voiceId, rate })
  settingsRef.current = { voiceId, rate }
  const audioRef = useRef<HTMLAudioElement | null>(null)
  // Which of the two is speaking now, so pause and resume reach it.
  const speakingRef = useRef<"paradee" | "device" | null>(null)
  // Paused while the next sentence was still being made: it waits to be resumed.
  const pausedRef = useRef(false)
  // Answers the sentence being said, when it's stopped.
  const finishRef = useRef<((done: boolean) => void) | null>(null)
  const clipsRef = useRef(new Map<string, Promise<string | null>>())
  const paradeeReadyRef = useRef(false)
  const paradeeBrokenRef = useRef(false)

  useEffect(() => {
    const runs = canRunParadee()
    setParadee(runs)
    setVoiceIdState(readLocalStorage(VOICE_KEY) ?? (runs ? PARADEE_VOICES[0].id : DEVICE_DEFAULT))
    setRateState(readLocalStorage(RATE_KEY) ?? "1")
    if (!speechAvailable()) return
    const load = () => setDevices(deviceVoices())
    load()
    window.speechSynthesis.addEventListener("voiceschanged", load)
    return () => window.speechSynthesis.removeEventListener("voiceschanged", load)
  }, [])

  const voices: VoiceOption[] = [
    ...(paradee ? PARADEE_VOICES.map(({ id, label }) => ({ id, label })) : []),
    ...(devices.length > 0 ? [{ id: DEVICE_DEFAULT, label: "Device default" }] : []),
    ...devices.map((voice) => ({ id: voice.voiceURI, label: `${voice.name} (${voice.lang})` })),
  ]

  const setVoiceId = (next: string) => {
    setVoiceIdState(next)
    remember(VOICE_KEY, next)
  }
  const setRate = (next: string) => {
    setRateState(next)
    remember(RATE_KEY, next)
    // Paradee's sentence is a recording, so a new speed takes at once.
    // A new clip starts at the default rate, so both are set.
    if (audioRef.current) audioRef.current.defaultPlaybackRate = audioRef.current.playbackRate = Number(next) || 1
  }

  // A sentence in a Paradee voice, made once and kept for the next few sentences.
  const clip = useCallback((text: string, voice: string) => {
    const key = `${voice}\n${text}`
    const clips = clipsRef.current
    let made = clips.get(key)
    if (!made) {
      made = paradeeSpeak(text, voice).then((wav) => (wav ? URL.createObjectURL(wav) : null))
      made.catch(() => clips.delete(key))
      clips.set(key, made)
      for (const [old, url] of [...clips.entries()].slice(0, Math.max(0, clips.size - KEEP))) {
        clips.delete(old)
        void url.then((done) => done && URL.revokeObjectURL(done), () => undefined)
      }
    }
    return made
  }, [])

  /** Call from the tap that starts reading: a browser lets a page play sound only after a tap on it. */
  const prime = useCallback(() => {
    const element = (audioRef.current ??= new Audio())
    if (!element.src || element.src === SILENCE) {
      element.src = SILENCE
      void element.play().catch(() => undefined)
    }
  }, [])

  /** Speaks one sentence; `upcoming` are the next ones, made ahead while this one plays. */
  const say = useCallback(
    async (text: string, upcoming: string[] = []): Promise<boolean> => {
      const chosen = PARADEE_VOICES.find((entry) => entry.id === settingsRef.current.voiceId)
      if (chosen && !paradeeBrokenRef.current && canRunParadee()) {
        let stopped = false
        finishRef.current = () => {
          stopped = true
        }
        if (!paradeeReadyRef.current) setNote(`Getting the voice ready. The first time, it downloads ${PARADEE_DOWNLOAD}.`)
        try {
          const url = await clip(text, chosen.voice)
          paradeeReadyRef.current = true
          setNote(null)
          for (const next of upcoming.slice(0, 2)) void clip(next, chosen.voice).catch(() => undefined)
          if (stopped) return false
          if (!url) return true
          const element = (audioRef.current ??= new Audio())
          speakingRef.current = "paradee"
          return await new Promise<boolean>((resolve) => {
            finishRef.current = resolve
            element.onended = () => resolve(true)
            element.onerror = () => resolve(false)
            element.src = url
            element.defaultPlaybackRate = element.playbackRate = Number(settingsRef.current.rate) || 1
            if (!pausedRef.current) element.play().catch(() => resolve(false))
          })
        } catch (error) {
          console.error("The Paradee voice couldn't read:", error)
          paradeeBrokenRef.current = true
          if (stopped) return false
          setNote(deviceVoices().length > 0 ? "The Paradee voice couldn't start here, so the device’s voice is reading." : "The Paradee voice couldn't start here.")
        }
      }
      // The device's voice: the one chosen, or its default, never one that would send the text away.
      const list = deviceVoices()
      const voice = list.find((entry) => entry.voiceURI === settingsRef.current.voiceId) ?? list.find((entry) => entry.default) ?? list[0]
      if (!voice) return false
      speakingRef.current = "device"
      return new Promise<boolean>((resolve) => {
        const utterance = new SpeechSynthesisUtterance(text)
        utterance.voice = voice
        utterance.lang = voice.lang
        utterance.rate = Number(settingsRef.current.rate) || 1
        finishRef.current = resolve
        utterance.onend = () => resolve(true)
        utterance.onerror = () => resolve(false)
        window.speechSynthesis.speak(utterance)
      })
    },
    [clip],
  )

  const pause = useCallback(() => {
    pausedRef.current = true
    if (speakingRef.current === "paradee") audioRef.current?.pause()
    else if (speakingRef.current === "device") window.speechSynthesis.pause()
  }, [])

  const resume = useCallback(() => {
    pausedRef.current = false
    // A sentence that already finished isn't played again: the next one plays once it's made.
    const element = audioRef.current
    if (speakingRef.current === "paradee" && element && !element.ended) void element.play().catch(() => undefined)
    else if (speakingRef.current === "device") window.speechSynthesis.resume()
  }, [])

  const stop = useCallback(() => {
    const finish = finishRef.current
    finishRef.current = null
    speakingRef.current = null
    pausedRef.current = false
    if (speechAvailable()) window.speechSynthesis.cancel()
    const element = audioRef.current
    if (element) {
      element.onended = null
      element.onerror = null
      element.pause()
    }
    finish?.(false)
  }, [])

  // Leaving the page stops the voice and lets go of what was made.
  useEffect(() => {
    const clips = clipsRef.current
    return () => {
      stop()
      for (const made of clips.values()) void made.then((url) => url && URL.revokeObjectURL(url), () => undefined)
      clips.clear()
    }
  }, [stop])

  return { supported: voices.length > 0, voices, voiceId, setVoiceId, rate, setRate, note, say, pause, resume, stop, prime }
}
