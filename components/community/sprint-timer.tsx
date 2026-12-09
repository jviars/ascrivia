"use client"

import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import { Timer, Users } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { useCircleName } from "@/hooks/use-circle"
import { useCloudQuery } from "@/hooks/use-cloud-query"
import { getCommunity } from "@/lib/cloud/client"
import { eventHref } from "@/lib/community/groups"
import { notifyError, notifySuccess } from "@/lib/notify"
import { cn } from "@/lib/utils"

const DURATIONS = [10, 15, 25, 45, 60]

interface SprintTimerProps {
  projectId: string
  projectName: string
  // Words typed in the editor so far this visit (pasted and imported words left out); the sprint
  // counts what it gains, so only typing counts toward keepsakes.
  typedWords: number
  onFinished?: () => void
  // Hears whether a sprint is running, for Lucy to watch over it (components/lucy/desk-lucy.tsx).
  onRunningChange?: (running: boolean) => void
  // Opens the picker each time it changes, for "start a sprint" links and commands.
  openSignal?: number
  // One of the circle's sprints to run with: the timer starts when it does, ends when it ends, and the
  // words count on its board.
  groupSprintId?: string | null
  className?: string
}

interface RunningSprint {
  startedAt: number
  durationMs: number
  startWords: number
  eventId?: string | null
}

interface SprintResult {
  minutes: number
  words: number
}

const formatClock = (ms: number) => {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000))
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${minutes}:${String(seconds).padStart(2, "0")}`
}

// A writing sprint: solo, or with the circle at its planned time. Results can be shared as a thread on
// the circle's board; a circle sprint's words also go on that sprint's board.
export function SprintTimer({ projectId, projectName, typedWords, onFinished, onRunningChange, openSignal = 0, groupSprintId = null, className }: SprintTimerProps) {
  const circleName = useCircleName()
  const [open, setOpen] = useState(false)
  const [running, setRunning] = useState<RunningSprint | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [result, setResult] = useState<(SprintResult & { eventId?: string | null }) | null>(null)
  const { data: groupSprint } = useCloudQuery(() => getCommunity().getGroupEvent(groupSprintId ?? ""), [groupSprintId], { collections: ["groupEvents"], enabled: Boolean(groupSprintId) })
  const joinedRef = useRef<string | null>(null)
  const runningChangeRef = useRef(onRunningChange)
  runningChangeRef.current = onRunningChange
  const isRunning = Boolean(running)
  useEffect(() => {
    runningChangeRef.current?.(isRunning)
  }, [isRunning])
  const [posting, setPosting] = useState(false)
  const wordCountRef = useRef(typedWords)
  wordCountRef.current = typedWords

  const finish = async (sprint: RunningSprint) => {
    const endedAt = Date.now()
    const elapsed = Math.min(sprint.durationMs, endedAt - sprint.startedAt)
    const minutes = Math.max(1, Math.round(elapsed / 60000))
    const words = Math.max(0, wordCountRef.current - sprint.startWords)
    setRunning(null)
    setResult({ minutes, words, eventId: sprint.eventId ?? null })
    setOpen(true)
    try {
      await getCommunity().recordSprint({
        projectId,
        projectName,
        minutes,
        words,
        startedAt: new Date(sprint.startedAt).toISOString(),
        endedAt: new Date(endedAt).toISOString(),
        endedLocalHour: new Date(endedAt).getHours(),
        eventId: sprint.eventId ?? null,
      })
      onFinished?.()
    } catch (error) {
      console.error("Could not record the sprint:", error)
    }
  }

  useEffect(() => {
    if (openSignal > 0) setOpen(true)
  }, [openSignal])

  // A circle sprint starts the timer when it starts (or right away if it's already going), and it ends
  // with the sprint.
  const sprintStart = groupSprint ? Date.parse(groupSprint.event.startsAt) : 0
  const sprintEnd = groupSprint ? Date.parse(groupSprint.endsAt) : 0
  const waitingForGroup = Boolean(groupSprint && !groupSprint.event.cancelledAt && !running && joinedRef.current !== groupSprint.event.id && now < sprintStart)
  useEffect(() => {
    if (!groupSprint || groupSprint.event.cancelledAt || running || joinedRef.current === groupSprint.event.id) return
    const tick = () => {
      const current = Date.now()
      if (current >= sprintStart && current < sprintEnd) {
        joinedRef.current = groupSprint.event.id
        setResult(null)
        setRunning({ startedAt: current, durationMs: sprintEnd - current, startWords: wordCountRef.current, eventId: groupSprint.event.id })
      }
    }
    tick()
    const timer = window.setInterval(tick, 1000)
    return () => window.clearInterval(timer)
  }, [groupSprint, running, sprintStart, sprintEnd])
  useEffect(() => {
    if (!waitingForGroup) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [waitingForGroup])

  const finishRef = useRef(finish)
  finishRef.current = finish

  useEffect(() => {
    if (!running) return
    const timer = window.setInterval(() => {
      const current = Date.now()
      setNow(current)
      if (current - running.startedAt >= running.durationMs) void finishRef.current(running)
    }, 1000)
    return () => window.clearInterval(timer)
  }, [running])

  const start = (minutes: number) => {
    setResult(null)
    setNow(Date.now())
    setRunning({ startedAt: Date.now(), durationMs: minutes * 60_000, startWords: wordCountRef.current })
    setOpen(false)
  }

  const postResult = async () => {
    if (!result) return
    setPosting(true)
    try {
      await getCommunity().createThread({
        title: `Sprint: ${result.minutes} ${result.minutes === 1 ? "minute" : "minutes"}, ${result.words.toLocaleString()} ${result.words === 1 ? "word" : "words"} on ${projectName}`,
        body: "",
      })
      notifySuccess(`Shared with ${circleName}.`)
      setOpen(false)
      setResult(null)
      onFinished?.()
    } catch (error) {
      notifyError(error instanceof Error ? error.message : "Couldn’t share that. Try again in a moment.")
    } finally {
      setPosting(false)
    }
  }

  const remaining = running ? running.durationMs - (now - running.startedAt) : 0
  const sprintWords = running ? Math.max(0, typedWords - running.startWords) : 0

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            "inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-[13px] font-medium tabular-nums transition-colors",
            running
              ? "bg-brand-soft text-primary hover:bg-brand-soft/80 dark:bg-primary/20"
              : "text-muted-foreground hover:bg-overlay/5 hover:text-foreground data-[state=open]:bg-overlay/5 data-[state=open]:text-foreground",
            className,
          )}
          aria-label={running ? `Sprint running, ${formatClock(remaining)} left` : waitingForGroup ? `Sprint with the circle starts in ${formatClock(sprintStart - now)}` : "Writing sprint"}
        >
          {running?.eventId || waitingForGroup ? <Users className="h-4 w-4" /> : <Timer className="h-4 w-4" />}
          {running ? <span>{formatClock(remaining)} left</span> : waitingForGroup ? <span>Starts in {formatClock(sprintStart - now)}</span> : <span className="hidden xl:inline">Sprint</span>}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72">
        {waitingForGroup && groupSprint ? (
          <div className="space-y-2">
            <p className="text-sm font-semibold">{groupSprint.event.title}</p>
            <p className="font-serif text-4xl tabular-nums">{formatClock(sprintStart - now)}</p>
            <p className="text-sm text-muted-foreground">The timer starts with {circleName}. Warm up if you like; words count once it starts.</p>
          </div>
        ) : running ? (
          <div className="space-y-3">
            <p className="text-sm font-semibold">{running.eventId && groupSprint ? `Sprinting with ${circleName}` : "Sprinting"}</p>
            <p className="font-serif text-4xl tabular-nums">{formatClock(remaining)}</p>
            <p className="text-sm text-muted-foreground">{sprintWords.toLocaleString()} words typed so far. Keep going; fix it later.</p>
            <Button variant="outline" size="sm" onClick={() => void finish(running)}>
              End sprint now
            </Button>
          </div>
        ) : result ? (
          <div className="space-y-3">
            <p className="font-serif text-xl font-medium">Sprint done</p>
            <p className="text-sm">
              {result.words.toLocaleString()} {result.words === 1 ? "word" : "words"} typed in {result.minutes} {result.minutes === 1 ? "minute" : "minutes"}.
              {result.words > 0 ? " Nicely done." : " Thinking time counts too, though only sprints with typing count toward keepsakes."}
            </p>
            {result.eventId && groupSprint ? (
              <p className="text-sm">
                It's on the board.{" "}
                <Link href={eventHref(result.eventId)} className="font-semibold underline-offset-2 hover:underline">
                  See how everyone did
                </Link>
              </p>
            ) : null}
            <div className="flex gap-2">
              <Button size="sm" disabled={posting} onClick={() => void postResult()}>
                Share with {circleName}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setResult(null)}>
                Another sprint
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div>
              <p className="font-serif text-xl font-medium">Writing sprint</p>
              <p className="text-xs text-muted-foreground">Write without stopping until the timer ends. Fix it later. Sprints with words typed in them count toward keepsakes.</p>
            </div>
            <div className="grid grid-cols-5 gap-1.5">
              {DURATIONS.map((minutes) => (
                <Button key={minutes} variant="outline" size="sm" className="rounded-xl px-0" onClick={() => start(minutes)}>
                  {minutes}m
                </Button>
              ))}
            </div>
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}
