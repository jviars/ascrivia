"use client"

// "Getting started" on the desk: a short checklist for a writer new to the circle, shown until every step is
// done or they hide it. Each step shows done from real state where there is some, one line on why, and one
// button. The owner's list teaches how paying for the circle works (on Railway) before anything else is
// undone; a member's starts with writing and saying hello. Hiding it is kept on the server per writer
// (lib/server/getting-started.ts), so it stays hidden on every device; Settings → About brings it back.

import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import { Check, X } from "lucide-react"
import { CostsDialog } from "@/components/guide/railway-costs"
import { GoalBar } from "@/components/lamplight"
import { Button } from "@/components/ui/button"
import { useGuide } from "@/hooks/use-guide"
import { elsewhereLine, guideProgress, guideShows, guideSteps, isOwnerGuide, MARK_ON_OPEN, memberPaysLine, type GuideStep } from "@/lib/getting-started"
import { notifyFailure } from "@/lib/notify"
import { cn } from "@/lib/utils"

interface GettingStartedProps {
  name: string
  circleName: string
  /** Whether the writer has a project; null while the desk is still finding out. */
  hasProject: boolean | null
  /** They just arrived, from setting the circle up or joining it. */
  welcome: boolean
  /** They asked for the guide back (/home?guide=1): show it even if it is hidden or finished. */
  bringBack: boolean
}

function StepRow({ step, next, onPress, onOpen }: { step: GuideStep; next: boolean; onPress: () => void; onOpen: () => void }) {
  const button = step.href ? (
    <Button variant={next ? "bookcloth" : step.done ? "ghost" : "outline"} className="min-h-11 shrink-0 rounded-xl" asChild>
      <Link href={step.href} onClick={onOpen}>
        {step.button}
      </Link>
    </Button>
  ) : (
    <Button variant={next ? "bookcloth" : step.done ? "ghost" : "outline"} className="min-h-11 shrink-0 rounded-xl" onClick={onPress}>
      {step.button}
    </Button>
  )
  return (
    <li
      className={cn(
        "flex flex-col gap-3 rounded-2xl p-4 sm:flex-row sm:items-center sm:gap-4",
        next ? "bg-card shadow-[0_0_0_1.5px_hsl(var(--primary)/0.45)]" : "bg-card/70 shadow-[0_0_0_1px_hsl(var(--border))]",
      )}
    >
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <span
          aria-hidden="true"
          className={cn(
            "mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full",
            step.done ? "bg-ribbon-revised text-background" : "bg-transparent shadow-[inset_0_0_0_1.5px_hsl(var(--input))]",
          )}
        >
          {step.done ? <Check className="h-3.5 w-3.5" strokeWidth={3} /> : null}
        </span>
        <div className="min-w-0 space-y-0.5">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className={cn("font-semibold", step.done && "text-muted-foreground")}>
              <span className="sr-only">{step.done ? "Done: " : "To do: "}</span>
              {step.title}
            </span>
            {step.optional ? <span className="rounded-full bg-overlay/10 px-2 py-0.5 text-[11px] font-medium text-muted-foreground">Optional</span> : null}
            {next && step.id === "costs" ? <span className="rounded-full bg-ribbon-draft/25 px-2 py-0.5 text-[11px] font-semibold text-foreground">Worth reading first</span> : null}
          </p>
          <p className="text-sm text-muted-foreground">{step.why}</p>
        </div>
      </div>
      {button}
    </li>
  )
}

export function GettingStarted({ name, circleName, hasProject, welcome, bringBack }: GettingStartedProps) {
  const guide = useGuide()
  const [costsOpen, setCostsOpen] = useState(false)
  const [justHid, setJustHid] = useState(false)
  // A circle opened on this computer says so; the browser is the only one who can tell.
  const [onThisComputer, setOnThisComputer] = useState(false)
  // Asked to come back (/home?guide=1): it shows even when finished, until they hide it again.
  const [forced, setForced] = useState(false)
  const top = useRef<HTMLElement>(null)
  const { reply, hide, mark } = guide

  useEffect(() => {
    setOnThisComputer(["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname))
  }, [])

  useEffect(() => {
    if (bringBack) setForced(true)
  }, [bringBack])

  // Asked to come back: unhide it for good, then bring it into view.
  useEffect(() => {
    if (!forced || !reply?.hidden) return
    hide(false).catch((error) => notifyFailure(error, "Couldn’t bring the guide back just now. Try again in a moment."))
  }, [forced, reply?.hidden, hide])
  useEffect(() => {
    if (forced && reply) top.current?.scrollIntoView({ block: "start", behavior: "smooth" })
  }, [forced, reply])

  // Nothing until the circle and the desk have answered, so the list never shows steps undone and then ticked.
  if (!reply || hasProject === null) return null

  const steps = guideSteps({ reply, circleName, hasProject })
  const { done, total, next, complete } = guideProgress(steps)
  const owner = isOwnerGuide(reply.role)

  if (!guideShows(reply, steps, forced)) {
    if (!justHid) return null
    return (
      <p role="status" className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
        The guide is hidden.
        <Button
          variant="ghost"
          size="sm"
          className="min-h-11 px-2 underline-offset-2 hover:underline"
          onClick={() => {
            setJustHid(false)
            // Asked for again, it shows even when every step is done.
            setForced(true)
            hide(false).catch((error) => notifyFailure(error, "Couldn’t bring the guide back just now. Try again in a moment."))
          }}
        >
          Bring it back
        </Button>
        <span>You can also find it in Settings → About.</span>
      </p>
    )
  }

  const elsewhere = owner ? elsewhereLine(reply.platform, onThisComputer) : null

  return (
    <section
      ref={top}
      aria-labelledby="getting-started-title"
      className="scroll-mt-6 rounded-[20px] border border-primary/25 bg-brand-soft/40 p-5 shadow-[0_1px_0_rgb(60_40_20/0.04)] dark:bg-primary/10 sm:p-6"
    >
      <div>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 id="getting-started-title" className="font-serif text-2xl font-medium">
              {welcome ? `Welcome to ${circleName}, ${name}.` : "Getting started"}
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              {complete
                ? "Everything here is done. Hide this whenever you like."
                : owner
                  ? `Here’s what’s left to do so ${circleName} is ready for your friends.`
                  : "Here’s a good way to begin."}
            </p>
            {!owner ? <p className="mt-1 text-sm text-muted-foreground">{memberPaysLine(circleName, reply.owner)}</p> : null}
            {elsewhere ? <p className="mt-1 text-sm text-muted-foreground">{elsewhere}</p> : null}
          </div>
          <Button
            variant="ghost"
            size="sm"
            className="min-h-11 shrink-0 gap-1.5 text-muted-foreground"
            aria-label="Hide the getting started guide"
            onClick={() => {
              setJustHid(true)
              setForced(false)
              hide(true).catch((error) => {
                setJustHid(false)
                notifyFailure(error, "Couldn’t hide the guide just now. Try again in a moment.")
              })
            }}
          >
            <X aria-hidden="true" />
            Hide
          </Button>
        </div>

        <div className="mt-4 flex items-center gap-3">
          <GoalBar value={done} goal={total} tone="sage" className="flex-1" />
          <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
            {done} of {total} done
          </span>
        </div>

        <ol className="m-0 mt-4 flex list-none flex-col gap-3 p-0">
          {steps.map((step) => (
            <StepRow
              key={step.id}
              step={step}
              next={next?.id === step.id}
              onPress={() => setCostsOpen(true)}
              onOpen={() => {
                if (MARK_ON_OPEN.includes(step.id)) void mark([step.id])
              }}
            />
          ))}
        </ol>
      </div>

      {owner && reply.platform === "railway" ? (
        <CostsDialog open={costsOpen} onOpenChange={setCostsOpen} circleName={circleName} onGotIt={() => void mark(["costs"])} />
      ) : null}
    </section>
  )
}
