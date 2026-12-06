// Keystrokes in the editor, classified for typing sounds. Only the kind of key is shared, never which key.

export type KeystrokeKind = "key" | "space" | "enter" | "backspace"

type Listener = (kind: KeystrokeKind) => void
const listeners = new Set<Listener>()

export function classifyKeystroke(event: KeyboardEvent): KeystrokeKind | null {
  if (event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return null
  if (event.key === "Enter") return event.repeat ? null : "enter"
  if (event.key === "Backspace" || event.key === "Delete") return "backspace"
  if (event.repeat) return null
  if (event.key === " ") return "space"
  return event.key.length === 1 ? "key" : null
}

export function reportKeystroke(event: KeyboardEvent) {
  if (listeners.size === 0) return
  const kind = classifyKeystroke(event)
  if (!kind) return
  for (const listener of listeners) listener(kind)
}

export function subscribeKeystrokes(listener: Listener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
