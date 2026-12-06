"use client"

// How each kind of item shows in the Stationer when there's no room for a whole desk (app-preview.tsx):
// a theme's colors, a companion at rest, an atmosphere drawn for real on a scrap of desk, a button that
// types a line with a set of typing sounds. Sounds load their pack file only when played.

import { useSyncExternalStore } from "react"
import { Keyboard, Square } from "lucide-react"
import { useAppearance } from "@/components/appearance/appearance-provider"
import { AtmosphereCanvas } from "@/components/appearance/atmosphere"
import { decodeTypingSounds, playKeystroke } from "@/components/appearance/sound-runtime"
import { unlockAudio } from "@/lib/appearance/audio-engine"
import type { ThemeTone } from "@/lib/appearance/package-format"
import type { StationerItem, StationerItemOf, ThemeSwatch } from "@/lib/appearance/stationer"
import { notifyError } from "@/lib/notify"
import { cn } from "@/lib/utils"

// A small seeded generator, so previews look the same on every visit.
const seeded = (seed: number) => {
  let state = (seed * 7919 + 13) % 233280
  return () => {
    state = (state * 9301 + 49297) % 233280
    return state / 233280
  }
}

export const seedOf = (text: string) => Array.from(text).reduce((total, character) => (total * 31 + character.charCodeAt(0)) % 100_003, 7)

/* ---------- themes ----------------------------------------------------------------- */

export function ThemeSwatchPreview({ swatch, className }: { swatch: ThemeSwatch; className?: string }) {
  return (
    <div aria-hidden="true" className={cn("flex items-end gap-2.5 px-5 pt-4", className)} style={{ background: swatch.background }}>
      <div className="h-[118px] w-3.5 shrink-0 rounded-t-md" style={{ background: swatch.chrome }} />
      <div className="flex h-[118px] flex-1 flex-col gap-2 rounded-t-md px-4 pt-4 shadow-[0_10px_24px_-14px_rgb(0_0_0/0.35)]" style={{ background: swatch.paper }}>
        <div className="h-[7px] w-[54%] rounded" style={{ background: swatch.text, opacity: 0.6 }} />
        {[100, 88, 94].map((width, index) => (
          <div key={index} className="h-[5px] rounded" style={{ width: `${width}%`, background: swatch.text, opacity: 0.22 }} />
        ))}
        <div className="mt-1 h-4 w-11 self-end rounded-[5px]" style={{ background: swatch.accent }} />
      </div>
    </div>
  )
}

// The side that suits the writer's light or dark setting, if the theme has it.
export const swatchFor = (item: StationerItemOf<"theme">, tone: ThemeTone): ThemeSwatch => item.swatch[tone] ?? item.swatch.light ?? item.swatch.dark!

/* ---------- companions ------------------------------------------------------------- */

export function CompanionImage({ src, size = 88, className }: { src: string; size?: number; className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element -- tiny pixel art, drawn at its own size
    <img src={src} alt="" width={size} height={size} className={cn("[image-rendering:pixelated]", className)} style={{ width: size, height: size }} />
  )
}

/* ---------- atmospheres ------------------------------------------------------------ */

// The real effect, drawn small on the color of the desk. still holds one frame, for lists.
export function AtmospherePreview({ item, tone, className, still = false }: { item: StationerItemOf<"atmosphere">; tone: ThemeTone; className?: string; still?: boolean }) {
  return (
    <div aria-hidden="true" className={cn("relative overflow-hidden", className)} style={{ background: "var(--editor-backdrop)" }}>
      <AtmosphereCanvas layers={item.layers} tone={tone} scale={0.6} seed={seedOf(item.source + item.name)} still={still} className="absolute inset-0 h-full w-full" />
    </div>
  )
}

/* ---------- sounds ----------------------------------------------------------------- */

// One set of typing sounds plays at a time, anywhere on the page, typing out a line (the words appear in
// whichever preview asked for them).
let playing: { key: string; stop: () => void } | null = null
let typedSoFar: string | null = null
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((listener) => listener())
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
const playingKey = () => playing?.key ?? null
const readTyped = () => typedSoFar

export const soundKey = (item: StationerItem) => `${item.source}/typing`

export function stopSoundPreview() {
  playing?.stop()
  playing = null
  typedSoFar = null
  emit()
}

const TYPING_LINE = "She wrote the last line twice, then once more for luck."
// How long after each character the next one comes: quicker inside a word, a beat at each space.
const keyGap = (character: string, random: () => number) => (character === " " ? 150 : 70) + random() * 90

export function useSoundPreview() {
  const { loadPackFile, typingVolume } = useAppearance()
  const current = useSyncExternalStore(subscribe, playingKey, () => null)
  const typed = useSyncExternalStore(subscribe, readTyped, () => null)

  const toggle = async (item: StationerItem) => {
    const key = soundKey(item)
    if (playing?.key === key) {
      stopSoundPreview()
      return
    }
    stopSoundPreview()
    if (item.kind !== "typing") return
    try {
      await unlockAudio()
      const entry = await loadPackFile(item.source)
      const spec = entry?.manifest.typing
      if (!entry?.assets || !spec) throw new Error(`${item.source} has no typing sounds`)
      const buffers = await decodeTypingSounds(entry.manifest.id, spec, entry.assets)
      const timers: number[] = []
      const random = seeded(seedOf(key))
      playing = { key, stop: () => timers.forEach((timer) => window.clearTimeout(timer)) }
      typedSoFar = ""
      emit()
      const volume = spec.volume * Math.max(0.5, typingVolume || 0.7)
      let at = 250
      Array.from(TYPING_LINE).forEach((character, index) => {
        timers.push(
          window.setTimeout(() => {
            if (playing?.key !== key) return
            playKeystroke(buffers, character === " " ? "space" : "key", volume)
            typedSoFar = TYPING_LINE.slice(0, index + 1)
            emit()
          }, at),
        )
        at += keyGap(character, random)
      })
      // Return at the end of the line, then the line stays a moment before it clears.
      timers.push(window.setTimeout(() => playing?.key === key && playKeystroke(buffers, "enter", volume), at + 250))
      timers.push(window.setTimeout(() => playing?.key === key && stopSoundPreview(), at + 2600))
    } catch (error) {
      console.error("Sound preview failed:", error)
      if (playing?.key === key) stopSoundPreview()
      notifyError("That sound could not be played.")
    }
  }

  // The words a typing preview has typed so far, for the preview of that item.
  const typedFor = (item: StationerItem) => (current === soundKey(item) ? typed : null)
  return { current, toggle, typedFor }
}

// A button that types a line with a set of typing sounds.
export function SoundButton({ item, className, size = "default" }: { item: StationerItem; className?: string; size?: "default" | "sm" }) {
  const { current, toggle } = useSoundPreview()
  const on = current === soundKey(item)
  return (
    <button
      type="button"
      onClick={() => void toggle(item)}
      aria-pressed={on}
      className={cn(
        "inline-flex items-center gap-2 rounded-full border font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
        size === "sm" ? "min-h-10 px-3.5 text-[13px]" : "min-h-11 px-[18px] text-sm",
        on ? "border-spine bg-spine text-spine-foreground dark:border-ribbon-final dark:bg-ribbon-final dark:text-background" : "border-border bg-card hover:bg-desk/60",
        className,
      )}
    >
      {on ? <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" /> : <Keyboard className="h-4 w-4" aria-hidden="true" />}
      {on ? "Stop" : `Hear ${item.name} type`}
    </button>
  )
}
