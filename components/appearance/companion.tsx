"use client"

// Draws the active companion from its sprite sheet and plays the animations its pack maps to app signals.
// It grows with the writer's streak, can say a short line when something happens, sits in the corner the
// writer picked, ignores the pointer, and stays out of the editor's DOM, so it never slows typing.

import { useEffect, useRef, useState } from "react"
import { useAppearance } from "@/components/appearance/appearance-provider"
import { usePageVisible, usePrefersReducedMotion } from "@/components/appearance/use-environment"
import { subscribeCompanionSignals } from "@/lib/appearance/companion-signals"
import { companionStage, type CompanionReaction, type CompanionState } from "@/lib/appearance/package-format"
import type { CompanionSize } from "@/lib/user-preferences"
import { cn } from "@/lib/utils"

const TYPING_SETTLE_MS = 2500
const SLEEP_AFTER_MS = 5 * 60 * 1000
const REACTION_COOLDOWN_MS = 1500
const LOOPING_REACTION_MS = 2400
const BUBBLE_MS = 3800
// Everyday reactions speak at most this often; rare moments always do.
const CHATTY_BUBBLE_GAP_MS = 90 * 1000
const RARE_REACTIONS: CompanionReaction[] = ["goalReached", "streakKept", "firstWordsToday", "lateNight"]
const DEFAULT_DISPLAY_HEIGHT = 96
const MAX_DISPLAY_SIZE = 160
const SIZE_FACTORS: Record<CompanionSize, number> = { small: 0.75, medium: 1, large: 1.35 }

export function Companion({ className }: { className?: string }) {
  const { activeCompanion, companionSounds, companionPersonality, streak, getStreakDays } = useAppearance()
  const reducedMotion = usePrefersReducedMotion()
  const pageVisible = usePageVisible()
  const [state, setState] = useState<CompanionState>("idle")
  const [reaction, setReaction] = useState<{ animation: string; key: number } | null>(null)
  const [bubble, setBubble] = useState<{ text: string; key: number } | null>(null)
  const [frame, setFrame] = useState(0)
  const stateRef = useRef<CompanionState>("idle")
  const lastReactionRef = useRef(new Map<CompanionReaction, number>())
  const lastChattyBubbleRef = useRef(0)
  const soundsRef = useRef(companionSounds)
  soundsRef.current = companionSounds
  const voiceRef = useRef({ name: "", bubbles: true })

  const spec = activeCompanion?.spec ?? null
  const companionName = activeCompanion
    ? companionPersonality.names[activeCompanion.id] ?? activeCompanion.spec.name
    : ""
  voiceRef.current = { name: companionName, bubbles: companionPersonality.bubbles }

  // Signals become a resting state (idle, typing, sleeping) or a one-off reaction.
  useEffect(() => {
    if (!activeCompanion) return
    const { spec: companion, soundUrls } = activeCompanion
    let typingTimer: number | undefined
    let sleepTimer: number | undefined
    let bubbleTimer: number | undefined
    let reactionKey = 0

    const settle = (next: CompanionState) => {
      if (stateRef.current === next) return
      stateRef.current = next
      setState(next)
    }
    const scheduleSleep = () => {
      window.clearTimeout(sleepTimer)
      sleepTimer = window.setTimeout(() => settle("sleeping"), SLEEP_AFTER_MS)
    }
    scheduleSleep()

    const unsubscribe = subscribeCompanionSignals((signal) => {
      if (signal === "typing") {
        settle("typing")
        window.clearTimeout(typingTimer)
        typingTimer = window.setTimeout(() => settle("idle"), TYPING_SETTLE_MS)
        scheduleSleep()
        return
      }
      const mapped = companion.reactions[signal]
      if (!mapped) return
      const now = Date.now()
      if (now - (lastReactionRef.current.get(signal) ?? 0) < REACTION_COOLDOWN_MS) return
      lastReactionRef.current.set(signal, now)
      if (stateRef.current === "sleeping") settle("idle")
      scheduleSleep()
      reactionKey += 1
      setReaction({ animation: mapped.animation, key: reactionKey })

      const soundUrl = mapped.sound ? soundUrls.get(mapped.sound) : undefined
      if (soundUrl && soundsRef.current) {
        const audio = new Audio(soundUrl)
        audio.volume = 0.6
        void audio.play().catch(() => {})
      }

      const voice = voiceRef.current
      const rare = RARE_REACTIONS.includes(signal)
      if (mapped.lines && voice.bubbles && (rare || now - lastChattyBubbleRef.current > CHATTY_BUBBLE_GAP_MS)) {
        if (!rare) lastChattyBubbleRef.current = now
        const line = mapped.lines[Math.floor(Math.random() * mapped.lines.length)]
        // Only these two placeholders are filled in; the rest of the line is shown as written.
        const text = line.replaceAll("{name}", voice.name).replaceAll("{streak}", String(getStreakDays()))
        setBubble({ text, key: reactionKey })
        window.clearTimeout(bubbleTimer)
        bubbleTimer = window.setTimeout(() => setBubble(null), BUBBLE_MS)
      }
    })

    return () => {
      unsubscribe()
      window.clearTimeout(typingTimer)
      window.clearTimeout(sleepTimer)
      window.clearTimeout(bubbleTimer)
      stateRef.current = "idle"
      setState("idle")
      setReaction(null)
      setBubble(null)
    }
  }, [activeCompanion, getStreakDays])

  const stage = spec ? companionStage(spec, streak.days) : null
  const restingAnimation = spec ? stage?.states?.[state] ?? spec.states[state] ?? stage?.states?.idle ?? spec.states.idle : null
  const animationName = reaction?.animation ?? restingAnimation
  const animation = spec && animationName ? spec.animations[animationName] ?? spec.animations[spec.states.idle] : null

  // Steps through frames. A reaction ends after one pass (or a short while, if it loops).
  useEffect(() => {
    setFrame(0)
    if (!animation) return
    if (reducedMotion || !pageVisible) {
      if (reaction) {
        const timer = window.setTimeout(() => setReaction(null), 1200)
        return () => window.clearTimeout(timer)
      }
      return
    }
    const startedAt = performance.now()
    const interval = window.setInterval(() => {
      const elapsed = performance.now() - startedAt
      const step = Math.floor((elapsed / 1000) * animation.fps)
      if (reaction && (animation.loop ? elapsed >= LOOPING_REACTION_MS : step >= animation.frames)) {
        setReaction(null)
        return
      }
      setFrame(animation.loop ? step % animation.frames : Math.min(step, animation.frames - 1))
    }, 1000 / animation.fps)
    return () => window.clearInterval(interval)
  }, [animation, reaction, reducedMotion, pageVisible])

  if (!activeCompanion || !spec || !animation) return null

  const { frameWidth, frameHeight, pixelated } = spec.sprite
  const sizeFactor = SIZE_FACTORS[companionPersonality.size]
  const fitScale = (DEFAULT_DISPLAY_HEIGHT * sizeFactor) / frameHeight
  const baseScale = spec.sprite.scale !== undefined ? spec.sprite.scale * sizeFactor : fitScale
  const requestedScale = pixelated ? Math.max(1, Math.round(baseScale)) : baseScale
  const maxSize = MAX_DISPLAY_SIZE * sizeFactor
  const scale = Math.min(requestedScale, maxSize / frameWidth, maxSize / frameHeight)
  const shownFrame = reducedMotion ? 0 : frame

  return (
    <div
      aria-hidden="true"
      data-companion={activeCompanion.id}
      data-companion-state={reaction ? "reacting" : state}
      data-companion-stage={stage?.name}
      data-corner={companionPersonality.corner}
      className={cn("companion", className)}
      style={{ width: Math.round(frameWidth * scale), height: Math.round(frameHeight * scale) }}
    >
      <div
        className="companion-sprite"
        style={{
          backgroundImage: `url("${activeCompanion.spriteUrl}")`,
          backgroundSize: `${Math.round(activeCompanion.spriteWidth * scale)}px ${Math.round(activeCompanion.spriteHeight * scale)}px`,
          backgroundPosition: `${-Math.round(shownFrame * frameWidth * scale)}px ${-Math.round(animation.row * frameHeight * scale)}px`,
          imageRendering: pixelated ? "pixelated" : "auto",
        }}
      />
      {bubble ? (
        <div key={bubble.key} className="companion-bubble" data-companion-bubble="true">
          {bubble.text}
        </div>
      ) : null}
    </div>
  )
}
