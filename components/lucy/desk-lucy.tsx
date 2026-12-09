"use client"

// Lucy on the desk: she keeps the writer company in the writing room's corner, and the reader's at night.
// In the writing room she sits and blinks while they write, peeks over the page during a sprint, beams
// when a goal is met or a sprint ends, curls up on a book once they've stopped for a while (sooner late at
// night), and wakes when they type again; a tap pets her. In the reader she sleeps in the corner at night
// and while Listen reads. She steps away while she's out bringing something (lucy-courier.tsx marks the
// page), stays still for anyone who asks for less motion, and Settings → Companion turns her off. She only
// hears the companion signals (lib/appearance/companion-signals.ts), never the words.

import { useEffect, useRef, useState } from "react"
import { useAppearance } from "@/components/appearance/appearance-provider"
import { Lucy } from "@/components/lucy/lucy"
import { subscribeCompanionSignals, type CompanionSignal } from "@/lib/appearance/companion-signals"
import { cn } from "@/lib/utils"

const NAP_AFTER_MS = 3 * 60 * 1000
const NAP_AFTER_LATE_MS = 60 * 1000
const BEAM_MS = 4000
const CHEERS = new Set<CompanionSignal>(["goalReached", "wordMilestone", "streakKept", "firstWordsToday"])

export function DeskLucy({ sprinting = false }: { sprinting?: boolean }) {
  const { lucyOnDesk, activeCompanion, companionPersonality } = useAppearance()
  const [asleep, setAsleep] = useState(false)
  const [beaming, setBeaming] = useState(false)
  const cheerRef = useRef(() => {})

  useEffect(() => {
    if (!lucyOnDesk) return
    let late = false
    let nap: number | undefined
    let beam: number | undefined
    const wake = () => {
      setAsleep(false)
      window.clearTimeout(nap)
      nap = window.setTimeout(() => setAsleep(true), late ? NAP_AFTER_LATE_MS : NAP_AFTER_MS)
    }
    const cheer = () => {
      wake()
      setBeaming(true)
      window.clearTimeout(beam)
      beam = window.setTimeout(() => setBeaming(false), BEAM_MS)
    }
    cheerRef.current = cheer
    wake()
    const unsubscribe = subscribeCompanionSignals((signal) => {
      if (signal === "lateNight") late = true
      if (CHEERS.has(signal)) cheer()
      else if (signal === "typing" || signal === "projectOpened") wake()
    })
    return () => {
      unsubscribe()
      window.clearTimeout(nap)
      window.clearTimeout(beam)
      cheerRef.current = () => {}
    }
  }, [lucyOnDesk])

  // A sprint ending is worth beaming about.
  const wasSprinting = useRef(sprinting)
  useEffect(() => {
    if (wasSprinting.current && !sprinting) cheerRef.current()
    wasSprinting.current = sprinting
  }, [sprinting])

  if (!lucyOnDesk) return null
  const pose = beaming ? "happy" : sprinting ? "peek" : asleep ? "sleep" : "sit"
  // A companion in the same corner keeps it; Lucy sits beside it.
  const beside = Boolean(activeCompanion) && companionPersonality.corner === "right"
  return (
    <button
      type="button"
      tabIndex={-1}
      aria-hidden="true"
      className={cn("desk-lucy", beside && "is-beside-companion")}
      data-pose={pose}
      onClick={() => cheerRef.current()}
      title="Lucy"
    >
      <Lucy pose={pose} scale={2} />
    </button>
  )
}

/** Lucy asleep in the reader's corner, at night (a night page, or late) and while Listen reads. */
export function ReaderLucy({ night, listening }: { night: boolean; listening: boolean }) {
  const { lucyOnDesk } = useAppearance()
  const [late] = useState(() => {
    const hour = new Date().getHours()
    return hour >= 22 || hour < 5
  })
  if (!lucyOnDesk || !(night || late || listening)) return null
  return (
    <span className="reader-lucy" aria-hidden="true">
      <Lucy pose="sleep" scale={1} />
    </span>
  )
}
