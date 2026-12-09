"use client"

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react"
import Link from "next/link"
import { AnimatePresence, motion } from "framer-motion"
import { toast } from "sonner"
import { useAppearance } from "@/components/appearance/appearance-provider"
import { usePageVisible, usePrefersReducedMotion } from "@/components/appearance/use-environment"
import { BadgeToast } from "@/components/community/badge-celebration"
import { Lucy, LucyItemSprite } from "@/components/lucy/lucy"
import { getCommunity } from "@/lib/cloud/client"
import { getBadge } from "@/lib/community/badges"
import { formatRelativeTime } from "@/lib/community/text"
import { registerLucyCourier, type LucyDelivery } from "@/lib/lucy/courier"
import { drawLucy, type LucyItem } from "@/lib/lucy/sprite"
import { cn } from "@/lib/utils"

const SCALE = 3
// Screen pixels a second while she trots.
const WALK_SPEED = 170
const TURN_MS = 420
const THANKS_MS = 900
const FADE_MS = 250
// How long she waits with it before taking it back to the bell or the keepsakes page.
const WAIT_MS = 15_000
const CARD_WIDTH = 320

interface Contents {
  item: LucyItem
  eyebrow: string
  title?: string
  body?: ReactNode
  href: string
  action: string
  // The whole thing in words, for screen readers.
  spoken: string
}

function contentsOf(delivery: LucyDelivery): Contents | null {
  if (delivery.kind === "keepsake") {
    const badge = getBadge(delivery.badgeId)
    if (!badge) return null
    return {
      item: "keepsake",
      eyebrow: "Lucy brought you a keepsake",
      title: badge.name,
      body: badge.description,
      href: "/badges",
      action: "See your keepsakes",
      spoken: `Lucy brought you a keepsake: ${badge.name}.`,
    }
  }
  const { notification, actor } = delivery.view
  const eyebrow =
    notification.kind === "new-chapter"
      ? "Lucy brought you a new chapter"
      : notification.kind === "new-book"
        ? "Lucy brought you a new book"
        : notification.kind === "hosting" || notification.kind === "apps" || notification.kind === "updated"
          ? "Lucy brought you a heads-up"
          : "Lucy brought you a note"
  return {
    item: "letter",
    eyebrow,
    body: (
      <>
        <span className="font-semibold text-foreground">{actor.displayName}</span> {notification.label}
        <span className="mt-0.5 block text-xs">{formatRelativeTime(notification.createdAt)}</span>
      </>
    ),
    href: delivery.href,
    action: notification.kind === "new-chapter" || notification.kind === "new-book" ? "Read it" : notification.kind === "hosting" ? "See Usage" : notification.kind === "apps" ? "See the app" : notification.kind === "updated" ? "See what’s new" : "Open",
    spoken: `${eyebrow}: ${actor.displayName} ${notification.label}`,
  }
}

type Phase = "enter" | "turn" | "present" | "thanks" | "exit"

// Where she walks, in screen pixels from the left: her face's middle. She stops two thirds of the way
// across, enough room for the note above her.
function placesFor(width: number) {
  const walkWidth = drawLucy("walk").width * SCALE
  const stop = Math.round(Math.min(Math.max(width * 0.66, CARD_WIDTH * 0.6), width - 90))
  return { start: width + walkWidth, stop, leave: width + walkWidth }
}

function LucyVisit({ contents, onTaken, onFinished }: { contents: Contents; onTaken: () => void; onFinished: () => void }) {
  const reducedMotion = usePrefersReducedMotion()
  const visible = usePageVisible()
  const [places] = useState(() => placesFor(window.innerWidth))
  const [phase, setPhase] = useState<Phase>(reducedMotion ? "present" : "enter")
  const [x, setX] = useState(reducedMotion ? places.stop : places.start)
  const [walkMs, setWalkMs] = useState(0)
  const [taken, setTaken] = useState(false)
  const [held, setHeld] = useState(false)
  const finishedRef = useRef(onFinished)
  finishedRef.current = onFinished

  // In from the right edge, carrying it. She's drawn off screen first, then sets off.
  useEffect(() => {
    if (phase !== "enter") return
    const ms = Math.round(((places.start - places.stop) / WALK_SPEED) * 1000)
    const setOff = window.setTimeout(() => {
      setWalkMs(ms)
      setX(places.stop)
    }, 50)
    const arrived = window.setTimeout(() => setPhase("turn"), ms + 90)
    return () => {
      window.clearTimeout(setOff)
      window.clearTimeout(arrived)
    }
  }, [phase, places])

  useEffect(() => {
    if (phase !== "turn") return
    const timer = window.setTimeout(() => setPhase("present"), TURN_MS)
    return () => window.clearTimeout(timer)
  }, [phase])

  // She waits while the writer looks, and not while the tab is in the background.
  useEffect(() => {
    if (phase !== "present" || held || !visible) return
    const timer = window.setTimeout(() => setPhase("exit"), WAIT_MS)
    return () => window.clearTimeout(timer)
  }, [phase, held, visible])

  useEffect(() => {
    if (phase !== "thanks") return
    const timer = window.setTimeout(() => setPhase("exit"), reducedMotion ? 400 : THANKS_MS)
    return () => window.clearTimeout(timer)
  }, [phase, reducedMotion])

  // Back out the way she came, with it if nobody took it.
  useEffect(() => {
    if (phase !== "exit") return
    const ms = reducedMotion ? FADE_MS : Math.round(((places.leave - places.stop) / WALK_SPEED) * 1000)
    if (!reducedMotion) {
      setWalkMs(ms)
      setX(places.leave)
    }
    const gone = window.setTimeout(() => finishedRef.current(), ms + 40)
    return () => window.clearTimeout(gone)
  }, [phase, places, reducedMotion])

  const takenRef = useRef(onTaken)
  takenRef.current = onTaken
  const take = useCallback(() => {
    setTaken(true)
    setPhase("thanks")
    takenRef.current()
  }, [])

  const walking = phase === "enter" || (phase === "exit" && !reducedMotion)
  const pose = walking ? "walk" : phase === "turn" ? "carry" : phase === "thanks" ? "happy" : "sit"
  const drawing = drawLucy(pose)
  const anchor = pose === "walk" && phase === "exit" ? drawing.width - drawing.anchor : drawing.anchor
  const cardLeft = Math.round(Math.min(Math.max(16, places.stop + 52 - CARD_WIDTH), window.innerWidth - 16 - CARD_WIDTH))
  const showItem = !taken && (phase === "present" || (phase === "exit" && reducedMotion))

  return (
    <div
      className={cn(
        "pointer-events-none fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+4.75rem)] z-40 h-0 transition-opacity md:bottom-1.5",
        phase === "exit" && reducedMotion && "opacity-0",
      )}
      style={{ transitionDuration: `${FADE_MS}ms` }}
    >
      <div
        className="absolute bottom-0 left-0"
        style={{ transform: `translate3d(${x}px, 0, 0)`, transition: walkMs ? `transform ${walkMs}ms linear` : undefined }}
      >
        <motion.div
          key={pose === "carry" ? "turn" : "steady"}
          initial={pose === "carry" && !reducedMotion ? { y: 0 } : false}
          animate={pose === "carry" && !reducedMotion ? { y: [0, -9, 0] } : { y: 0 }}
          transition={{ duration: TURN_MS / 1000, ease: "easeOut" }}
          style={{ marginLeft: -anchor * SCALE }}
        >
          <Lucy
            pose={pose}
            item={walking ? (phase === "enter" || !taken ? contents.item : null) : contents.item}
            facing={phase === "exit" ? "right" : "left"}
            scale={SCALE}
          />
        </motion.div>
      </div>

      <AnimatePresence>
        {showItem ? (
          <motion.div
            key="item"
            className="absolute bottom-0"
            style={{ left: places.stop - 14 * SCALE }}
            initial={reducedMotion ? { opacity: 0 } : { y: -34, opacity: 0 }}
            animate={{ y: [reducedMotion ? 0 : -34, 0, reducedMotion ? 0 : -6, 0], opacity: 1 }}
            exit={{ opacity: 0, transition: { duration: 0.2 } }}
            transition={{ duration: reducedMotion ? 0.2 : 0.5, times: [0, 0.55, 0.78, 1], ease: "easeOut" }}
          >
            <div className="-translate-x-full" style={{ marginBottom: SCALE }}>
              <LucyItemSprite item={contents.item} scale={SCALE} />
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>

      <AnimatePresence>
        {phase === "present" ? (
          <motion.div
            key="note"
            role="group"
            aria-label="What Lucy brought"
            className="pointer-events-auto absolute rounded-2xl border border-border bg-card p-3.5 text-card-foreground shadow-[0_20px_40px_-20px_rgb(20_12_4/0.45)]"
            style={{ left: cardLeft, bottom: 32 * SCALE + 14, width: `min(${CARD_WIDTH}px, calc(100vw - 2rem))` }}
            initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 10, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: reducedMotion ? 0 : 6, transition: { duration: 0.18 } }}
            transition={{ duration: 0.22, ease: "easeOut", delay: reducedMotion ? 0 : 0.35 }}
            onMouseEnter={() => setHeld(true)}
            onMouseLeave={() => setHeld(false)}
            onFocus={() => setHeld(true)}
            onBlur={() => setHeld(false)}
          >
            <span
              aria-hidden="true"
              className="absolute -bottom-[7px] h-3 w-3 rotate-45 border-b border-r border-border bg-card"
              style={{ left: Math.min(Math.max(places.stop - cardLeft - 6, 18), CARD_WIDTH - 30) }}
            />
            <p className="text-xs font-semibold text-primary">{contents.eyebrow}</p>
            {contents.title ? <p className="mt-0.5 font-serif text-xl font-medium leading-tight">{contents.title}</p> : null}
            {contents.body ? (
              <p className={contents.title ? "mt-1 text-sm text-muted-foreground" : "mt-1 text-sm leading-snug text-muted-foreground"}>{contents.body}</p>
            ) : null}
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              <Link
                href={contents.href}
                onClick={take}
                className="inline-flex min-h-11 items-center rounded-full bg-primary px-3.5 text-sm font-semibold text-primary-foreground hover:bg-primary/90"
              >
                {contents.action}
              </Link>
              <button
                type="button"
                onClick={take}
                className="inline-flex min-h-11 items-center rounded-full px-3.5 text-sm font-semibold shadow-[inset_0_0_0_1px_hsl(var(--input))] hover:bg-secondary"
              >
                Thanks, Lucy
              </button>
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>

      <span role="status" className="sr-only">
        {phase === "present" ? contents.spoken : ""}
      </span>
    </div>
  )
}

interface Visit {
  key: string
  contents: Contents
  // Notifications to mark read when the writer takes it.
  readIds: string[]
  done: () => void
}

// Mounted once with the app. Lucy walks each delivery over, one at a time. With her visits turned off
// in Settings, keepsakes get the plain notice they had before her and the rest stays in the bell.
export function LucyCourier() {
  const { lucyVisits } = useAppearance()
  const visitsRef = useRef(lucyVisits)
  visitsRef.current = lucyVisits
  const visible = usePageVisible()
  const [waiting, setWaiting] = useState<Visit | null>(null)
  const [visit, setVisit] = useState<Visit | null>(null)

  useEffect(
    () =>
      registerLucyCourier((delivery, done) => {
        if (!visitsRef.current) {
          if (delivery.kind === "keepsake") {
            toast.custom((id) => <BadgeToast badgeId={delivery.badgeId} onDismiss={() => toast.dismiss(id)} />, { duration: 6000 })
          }
          done()
          return
        }
        const contents = contentsOf(delivery)
        if (!contents) {
          done()
          return
        }
        setWaiting({ key: delivery.key, contents, readIds: delivery.kind === "notification" ? delivery.readIds : [], done })
      }),
    [],
  )

  // She sets off once the writer can see her.
  useEffect(() => {
    if (!waiting || !visible) return
    setVisit(waiting)
    setWaiting(null)
  }, [waiting, visible])

  // Lucy on the desk steps away while she's out (components/lucy/desk-lucy.tsx).
  useEffect(() => {
    document.documentElement.toggleAttribute("data-lucy-visiting", Boolean(visit))
    return () => document.documentElement.removeAttribute("data-lucy-visiting")
  }, [visit])

  if (!visit) return null
  return (
    <LucyVisit
      key={visit.key}
      contents={visit.contents}
      onTaken={() => {
        if (visit.readIds.length === 0) return
        getCommunity()
          .markNotificationsRead(visit.readIds)
          .catch((error: unknown) => console.error("Couldn't mark Lucy's note read:", error))
      }}
      onFinished={() => {
        setVisit(null)
        visit.done()
      }}
    />
  )
}
