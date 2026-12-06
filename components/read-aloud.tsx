"use client"

// Read aloud: the page read in the device's own voices, a sentence at a time from the cursor,
// with the sentence being read lit on the page. Hearing a page is the surest way to catch a missing
// word or a sentence that trips. It uses the browser's speech synthesis, so nothing is sent anywhere.

import { useCallback, useEffect, useRef, useState } from "react"
import { Extension, type Editor } from "@tiptap/core"
import type { Node as ProseMirrorNode } from "@tiptap/pm/model"
import { Plugin, PluginKey } from "@tiptap/pm/state"
import { Decoration, DecorationSet } from "@tiptap/pm/view"
import { ChevronLeft, ChevronRight, Headphones, Pause, Play, Square } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { readLocalStorage } from "@/lib/brand"
import { sentenceSpans } from "@/lib/revision-pass"
import { cn } from "@/lib/utils"

export const readAloudKey = new PluginKey<{ from: number; to: number } | null>("readAloud")

// The sentence being read, kept in step with any edits while it's read.
export const ReadAloudHighlight = Extension.create({
  name: "readAloudHighlight",
  addProseMirrorPlugins() {
    return [
      new Plugin<{ from: number; to: number } | null>({
        key: readAloudKey,
        state: {
          init: () => null,
          apply(tr, range) {
            const meta = tr.getMeta(readAloudKey) as { from: number; to: number } | null | undefined
            if (meta !== undefined) return meta
            if (!range || !tr.docChanged) return range
            const from = tr.mapping.map(range.from, 1)
            const to = tr.mapping.map(range.to, -1)
            return to > from ? { from, to } : null
          },
        },
        props: {
          decorations(state) {
            const range = readAloudKey.getState(state)
            if (!range || range.to > state.doc.content.size) return null
            return DecorationSet.create(state.doc, [Decoration.inline(range.from, range.to, { class: "read-aloud-sentence" })])
          },
        },
      }),
    ]
  },
})

interface Sentence {
  from: number
  to: number
  text: string
}

const LEAF = "\ufffc"
// Words someone suggested taking out stay on the page, struck through, but aren't read.
const STRUCK = "\u2060"

// A paragraph's text with one character per position: leaves as LEAF, struck words as STRUCK.
const readableText = (node: ProseMirrorNode) => {
  let text = ""
  node.forEach((child) => {
    if (child.isText) text += child.marks.some((mark) => mark.type.name === "suggestionDelete") ? STRUCK.repeat(child.text?.length ?? 0) : (child.text ?? "")
    else text += LEAF.repeat(child.nodeSize)
  })
  return text
}

// The page's sentences, in order, as document positions.
const sentencesOf = (doc: ProseMirrorNode): Sentence[] => {
  const sentences: Sentence[] = []
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true
    const text = readableText(node)
    for (const span of sentenceSpans(text)) {
      const spoken = text.slice(span.from, span.to).replace(/[\ufffc\u2060]/g, " ").replace(/\s+/g, " ").trim()
      if (spoken) sentences.push({ from: pos + 1 + span.from, to: pos + 1 + span.to, text: spoken })
    }
    return false
  })
  return sentences
}

const RATES = ["0.8", "0.9", "1", "1.15", "1.3", "1.5"]
const VOICE_KEY = "ascrivia.read-aloud.voice"
const RATE_KEY = "ascrivia.read-aloud.rate"

const remember = (key: string, value: string) => {
  try {
    window.localStorage.setItem(key, value)
  } catch {
    // Not remembered in a private window.
  }
}

const speechAvailable = () => typeof window !== "undefined" && "speechSynthesis" in window && typeof SpeechSynthesisUtterance !== "undefined"

export function ReadAloudControl({ editor, className }: { editor: Editor | null; className?: string }) {
  const [supported, setSupported] = useState(false)
  const [open, setOpen] = useState(false)
  const [state, setState] = useState<"idle" | "playing" | "paused">("idle")
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([])
  const [voiceUri, setVoiceUri] = useState("")
  const [rate, setRate] = useState("1")
  const [position, setPosition] = useState<{ index: number; count: number } | null>(null)
  // Bumped whenever reading stops or jumps, so a sentence that finishes late doesn't move on.
  const runRef = useRef(0)
  const settingsRef = useRef({ voiceUri: "", rate: "1" })
  settingsRef.current = { voiceUri, rate }

  useEffect(() => {
    if (!speechAvailable()) return
    setSupported(true)
    setVoiceUri(readLocalStorage(VOICE_KEY) ?? "")
    setRate(readLocalStorage(RATE_KEY) ?? "1")
    const load = () => {
      const list = window.speechSynthesis.getVoices()
      const language = (document.documentElement.lang || navigator.language || "en").slice(0, 2).toLowerCase()
      // The page's language first, then the rest; the device's own voices before network ones.
      const sorted = [...list].sort((left, right) => {
        const leftMatch = left.lang.toLowerCase().startsWith(language) ? 0 : 1
        const rightMatch = right.lang.toLowerCase().startsWith(language) ? 0 : 1
        return leftMatch - rightMatch || Number(right.localService) - Number(left.localService) || left.name.localeCompare(right.name)
      })
      setVoices(sorted)
    }
    load()
    window.speechSynthesis.addEventListener("voiceschanged", load)
    return () => window.speechSynthesis.removeEventListener("voiceschanged", load)
  }, [])

  const setHighlight = useCallback(
    (range: { from: number; to: number } | null) => {
      if (!editor || editor.isDestroyed) return
      editor.view.dispatch(editor.state.tr.setMeta(readAloudKey, range))
    },
    [editor],
  )

  const stop = useCallback(() => {
    runRef.current += 1
    if (speechAvailable()) window.speechSynthesis.cancel()
    setState("idle")
    setPosition(null)
    setHighlight(null)
  }, [setHighlight])

  // Reads the sentence that starts at or after `from`, then the next, to the end of the page.
  const readFrom = useCallback(
    (from: number) => {
      if (!editor || editor.isDestroyed || !speechAvailable()) return
      runRef.current += 1
      const run = runRef.current
      window.speechSynthesis.cancel()

      const speakNext = (at: number) => {
        if (run !== runRef.current || editor.isDestroyed) return
        const sentences = sentencesOf(editor.state.doc)
        const index = sentences.findIndex((sentence) => sentence.to > at)
        if (index < 0) {
          stop()
          return
        }
        const sentence = sentences[index]
        setPosition({ index: index + 1, count: sentences.length })
        setHighlight({ from: sentence.from, to: sentence.to })
        // Keep the sentence in view.
        try {
          const dom = editor.view.domAtPos(sentence.from).node
          const element = dom instanceof HTMLElement ? dom : dom.parentElement
          element?.scrollIntoView({ block: "nearest", behavior: "smooth" })
        } catch {
          // Positions can shift while reading; the next sentence scrolls instead.
        }
        const utterance = new SpeechSynthesisUtterance(sentence.text)
        const voice = window.speechSynthesis.getVoices().find((entry) => entry.voiceURI === settingsRef.current.voiceUri)
        if (voice) {
          utterance.voice = voice
          utterance.lang = voice.lang
        }
        utterance.rate = Number(settingsRef.current.rate) || 1
        utterance.onend = () => {
          // The sentence may have moved while it was read: carry on after where it is now.
          const range = readAloudKey.getState(editor.state)
          speakNext(range ? range.to : sentence.to)
        }
        utterance.onerror = (event) => {
          if (event.error === "interrupted" || event.error === "canceled") return
          stop()
        }
        window.speechSynthesis.speak(utterance)
        setState("playing")
      }
      speakNext(from)
    },
    [editor, setHighlight, stop],
  )

  const play = () => {
    if (!editor) return
    if (state === "paused") {
      window.speechSynthesis.resume()
      setState("playing")
      return
    }
    // From the cursor, or from the top when the cursor is at the very end.
    const { from } = editor.state.selection
    const start = from >= editor.state.doc.content.size - 1 ? 0 : Math.max(0, from - 1)
    readFrom(start)
  }

  const pause = () => {
    window.speechSynthesis.pause()
    setState("paused")
  }

  const skip = (direction: 1 | -1) => {
    if (!editor) return
    const range = readAloudKey.getState(editor.state)
    const sentences = sentencesOf(editor.state.doc)
    const current = range ? sentences.findIndex((sentence) => sentence.to >= range.to) : -1
    const target = sentences[Math.max(0, Math.min(sentences.length - 1, current + direction))]
    if (target) readFrom(target.from)
  }

  // Leaving the page, or the editor going away, stops reading.
  useEffect(() => () => stop(), [stop])
  useEffect(() => {
    if (state === "idle") return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") stop()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [state, stop])

  if (!supported) return null
  const active = state !== "idle"

  return (
    <Popover open={open || active} onOpenChange={(next) => (active ? undefined : setOpen(next))}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className={cn("h-8 gap-1.5 rounded-lg px-2 text-xs", active && "bg-secondary", className)}
          aria-label="Read aloud"
          // Radix opens and closes the panel; while reading, the button stops instead.
          onClick={() => {
            if (active) stop()
          }}
          data-read-aloud="true"
        >
          <Headphones className="h-4 w-4" />
          <span className="hidden xl:inline">Listen</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[300px] p-3" onOpenAutoFocus={(event) => event.preventDefault()} onInteractOutside={(event) => active && event.preventDefault()}>
        <p className="text-sm font-semibold">Read aloud</p>
        <p className="text-[12px] text-muted-foreground">From the cursor, in your device&rsquo;s voices. Escape stops.</p>
        <div className="mt-3 flex items-center justify-center gap-1.5">
          <Button variant="ghost" size="icon" className="h-9 w-9" aria-label="Previous sentence" disabled={!active} onClick={() => skip(-1)}>
            <ChevronLeft />
          </Button>
          {state === "playing" ? (
            <Button size="icon" className="h-11 w-11 rounded-full" aria-label="Pause" onClick={pause}>
              <Pause />
            </Button>
          ) : (
            <Button size="icon" className="h-11 w-11 rounded-full" aria-label={state === "paused" ? "Resume" : "Read from the cursor"} onClick={play} disabled={!editor}>
              <Play />
            </Button>
          )}
          <Button variant="ghost" size="icon" className="h-9 w-9" aria-label="Next sentence" disabled={!active} onClick={() => skip(1)}>
            <ChevronRight />
          </Button>
          <Button variant="ghost" size="icon" className="h-9 w-9" aria-label="Stop" disabled={!active} onClick={stop}>
            <Square />
          </Button>
        </div>
        <p className="mt-1 text-center text-[11.5px] tabular-nums text-muted-foreground" aria-live="polite">
          {position ? `Sentence ${position.index} of ${position.count}` : " "}
        </p>
        <div className="mt-2 grid grid-cols-[1fr_auto] gap-2">
          <Select
            value={voiceUri || "default"}
            onValueChange={(value) => {
              const next = value === "default" ? "" : value
              setVoiceUri(next)
              remember(VOICE_KEY, next)
            }}
          >
            <SelectTrigger className="h-9 text-xs" aria-label="Voice">
              <SelectValue placeholder="Voice" />
            </SelectTrigger>
            <SelectContent className="max-h-72">
              <SelectItem value="default">Device default</SelectItem>
              {voices.map((voice) => (
                <SelectItem key={voice.voiceURI} value={voice.voiceURI}>
                  {voice.name} <span className="text-muted-foreground">({voice.lang})</span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select
            value={rate}
            onValueChange={(value) => {
              setRate(value)
              remember(RATE_KEY, value)
            }}
          >
            <SelectTrigger className="h-9 w-[76px] text-xs" aria-label="Speed">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {RATES.map((value) => (
                <SelectItem key={value} value={value}>
                  {value}×
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <p className="mt-2 text-[11px] text-muted-foreground">A new speed or voice starts with the next sentence.</p>
      </PopoverContent>
    </Popover>
  )
}
