"use client"

// The moment a draft is finished: marking it complete fills the screen with "The End.", written out a
// letter at a time, with how long the draft is and how long it's been, and Lucy, delighted. The keepsake
// comes after (Lucy brings it once this closes). Escape or either button closes it.

import { useEffect, useRef } from "react"
import { Lucy } from "@/components/lucy/lucy"
import { Button } from "@/components/ui/button"

const WORDS = "The End."

export function TheEndMoment({
  projectName,
  words,
  startedAt,
  onRead,
  onClose,
}: {
  projectName: string
  words: number
  startedAt: string
  onRead: () => void
  onClose: () => void
}) {
  const closeRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    closeRef.current?.focus()
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [onClose])

  const started = Date.parse(startedAt)
  const days = Number.isFinite(started) ? Math.max(0, Math.floor((Date.now() - started) / 86_400_000)) : null
  const begun = Number.isFinite(started) ? new Date(started).toLocaleDateString([], { day: "numeric", month: "long", year: "numeric" }) : null

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="the-end-title" className="the-end fixed inset-0 z-50 flex flex-col items-center justify-center px-6 text-center">
      <p className="the-end-kicker text-[11px] font-semibold uppercase tracking-[0.22em] text-muted-foreground">A finished draft</p>
      <h2 id="the-end-title" className="mt-3 font-serif text-[clamp(3.25rem,12vw,7rem)] font-medium italic leading-none" aria-label={WORDS}>
        {[...WORDS].map((letter, index) => (
          <span key={index} aria-hidden="true" className="the-end-letter" style={{ animationDelay: `${0.35 + index * 0.11}s` }}>
            {letter === " " ? " " : letter}
          </span>
        ))}
      </h2>
      <div className="the-end-rest mt-6 grid justify-items-center gap-1.5">
        <p className="font-serif text-xl">{projectName}</p>
        <p className="text-sm text-muted-foreground">
          {words.toLocaleString()} {words === 1 ? "word" : "words"}
          {begun ? ` · begun ${begun}${days && days > 1 ? `, ${days.toLocaleString()} days ago` : ""}` : ""}
        </p>
        <Lucy pose="happy" scale={5} className="mt-6" label="Lucy, delighted" />
        <div className="mt-8 flex flex-wrap justify-center gap-2">
          <Button variant="outline" onClick={onRead}>
            Read it like a book
          </Button>
          <Button ref={closeRef} onClick={onClose}>
            Back to the page
          </Button>
        </div>
      </div>
    </div>
  )
}
