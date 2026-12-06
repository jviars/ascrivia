// What the app tells a companion. This list is the companion API: packs map these to animations and
// sounds, and nothing else about the writer or their work is ever exposed. Add signals, never rename them.

import type { CompanionReaction } from "./package-format"

export type CompanionSignal = "typing" | CompanionReaction

type Listener = (signal: CompanionSignal) => void

const listeners = new Set<Listener>()

export function emitCompanionSignal(signal: CompanionSignal) {
  for (const listener of listeners) {
    try {
      listener(signal)
    } catch (error) {
      console.error("Companion listener failed:", error)
    }
  }
}

export function subscribeCompanionSignals(listener: Listener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
