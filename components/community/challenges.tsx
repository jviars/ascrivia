"use client"

import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useBadgeCelebration } from "@/components/community/badge-celebration"
import { GoalBar } from "@/components/lamplight"
import { localDayKey } from "@/lib/appearance/writing-streak"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { useCircleName } from "@/hooks/use-circle"
import { getCommunity } from "@/lib/cloud/client"
import type { ChallengeStatus, ChallengeView } from "@/lib/community/api"
import type { Challenge } from "@/lib/community/types"
import { notifyFailure } from "@/lib/notify"
import { cn } from "@/lib/utils"

// Day keys match the editor's daily word history: the writer's own calendar days.
export const todayKey = () => localDayKey(new Date())

// Whether a challenge is under way on the writer's own calendar. The server's answer can be a few
// hours off around midnight, since it doesn't know the writer's time zone.
export const localStatus = (challenge: Challenge): ChallengeStatus => {
  const today = todayKey()
  return today < challenge.startsOn ? "upcoming" : today > challenge.endsOn ? "ended" : "running"
}
export const addDays = (dayKey: string, days: number) => new Date(Date.parse(`${dayKey}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)

const formatDay = (dayKey: string, withYear = false) =>
  new Date(`${dayKey}T12:00:00Z`).toLocaleDateString(undefined, { month: "short", day: "numeric", year: withYear ? "numeric" : undefined, timeZone: "UTC" })

export const formatChallengeDates = (challenge: Challenge) => {
  const sameYear = challenge.startsOn.slice(0, 4) === challenge.endsOn.slice(0, 4)
  return `${formatDay(challenge.startsOn, !sameYear)} – ${formatDay(challenge.endsOn, true)}`
}

export const challengeTiming = (challenge: Challenge, status: ChallengeStatus) => {
  const today = todayKey()
  if (status === "upcoming") {
    const days = daysBetween(today, challenge.startsOn)
    return days === 1 ? "Starts tomorrow" : `Starts in ${days} days`
  }
  if (status === "running") {
    const days = daysBetween(today, challenge.endsOn)
    return days === 0 ? "Last day" : days === 1 ? "1 day left" : `${days} days left`
  }
  return `Ended ${formatDay(challenge.endsOn)}`
}

const STATUS_STYLES: Record<ChallengeStatus, string> = {
  running: "bg-primary/10 text-primary",
  upcoming: "bg-ribbon-draft/15 text-[#6b4a12] dark:text-[#ecc98b]",
  ended: "bg-overlay/[0.07] text-muted-foreground",
}

const STATUS_LABELS: Record<ChallengeStatus, string> = { running: "Under way", upcoming: "Coming up", ended: "Over" }

export function StatusPill({ status, className }: { status: ChallengeStatus; className?: string }) {
  return (
    <span className={cn("inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-[0.08em]", STATUS_STYLES[status], className)}>
      {STATUS_LABELS[status]}
    </span>
  )
}

export function ChallengeCard({ view }: { view: ChallengeView }) {
  const { challenge, mine } = view
  const status = localStatus(challenge)
  return (
    <Link
      href={`/challenges/${challenge.id}`}
      className="group flex flex-col gap-3 rounded-[20px] bg-card p-5 shadow-[0_0_0_1px_hsl(var(--border))] transition-transform duration-200 hover:-translate-y-0.5 motion-reduce:transform-none"
    >
      <div className="flex items-center justify-between gap-2">
        <StatusPill status={status} />
        <span className="text-xs text-muted-foreground">{challengeTiming(challenge, status)}</span>
      </div>
      <div>
        <h3 className="font-serif text-[22px] font-medium leading-tight">{challenge.title}</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          {challenge.goal.target.toLocaleString()} words · {formatChallengeDates(challenge)}
        </p>
      </div>
      {mine ? (
        <div className="space-y-1.5">
          <GoalBar value={mine.words} goal={challenge.goal.target} tone={mine.finishedAt ? "sage" : "accent"} />
          <p className="text-xs text-muted-foreground">
            {mine.finishedAt ? "You reached the goal. " : ""}
            {mine.words.toLocaleString()} of {challenge.goal.target.toLocaleString()} words
          </p>
        </div>
      ) : null}
      <p className="mt-auto text-xs text-muted-foreground">
        {view.participantCount} {view.participantCount === 1 ? "writer" : "writers"} · {view.totalWords.toLocaleString()} words together
      </p>
    </Link>
  )
}

const TARGETS = [5_000, 10_000, 25_000, 50_000]
const LENGTHS = [
  { label: "A week", days: 7 },
  { label: "Two weeks", days: 14 },
  { label: "A month", days: 30 },
  { label: "Three months", days: 90 },
]

export function CreateChallengeDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const router = useRouter()
  const circleName = useCircleName()
  const celebrate = useBadgeCelebration()
  const [title, setTitle] = useState("")
  const [description, setDescription] = useState("")
  const [target, setTarget] = useState(10_000)
  const [startsOn, setStartsOn] = useState(todayKey())
  const [endsOn, setEndsOn] = useState(addDays(todayKey(), 29))
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open) return
    setStartsOn(todayKey())
    setEndsOn(addDays(todayKey(), 29))
  }, [open])

  const submit = async () => {
    setBusy(true)
    try {
      const challenge = await getCommunity().createChallenge({ title, description, target, startsOn, endsOn })
      celebrate()
      onOpenChange(false)
      setTitle("")
      setDescription("")
      router.push(`/challenges/${challenge.id}`)
    } catch (error) {
      notifyFailure(error, "Could not start the challenge.")
    } finally {
      setBusy(false)
    }
  }

  const length = startsOn && endsOn && endsOn >= startsOn ? daysBetween(startsOn, endsOn) + 1 : 0
  const perDay = length > 0 ? Math.ceil(target / length) : 0
  // Why the challenge can't start yet, once there's something to say. The server checks the same.
  const problem =
    title.trim().length > 0 && title.trim().length < 3
      ? "Give it a name of at least 3 characters."
      : target < 100 || target > 1_000_000
        ? "Set a goal between 100 and 1,000,000 words."
        : !startsOn || !endsOn
          ? "Choose a start and an end date."
          : endsOn < startsOn
            ? "The challenge has to end after it starts."
            : length > 367
              ? "Challenges can run for up to a year."
              : endsOn < todayKey()
                ? "That challenge would already be over."
                : null

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[calc(100%-1.5rem)] max-w-lg">
        <DialogHeader>
          <DialogTitle>Start a challenge</DialogTitle>
          <DialogDescription>
            For everyone in {circleName}. 
            Words typed in the editor between the dates you pick count themselves (pasted or imported words don’t), and cutting words never costs anyone progress.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="challenge-title">Name</Label>
            <Input id="challenge-title" value={title} maxLength={80} placeholder="Spring revision push" onChange={(event) => setTitle(event.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="challenge-description">What it’s about</Label>
            <Textarea
              id="challenge-description"
              value={description}
              maxLength={600}
              rows={2}
              placeholder="Optional: who it’s for, house rules, how to cheer each other on."
              onChange={(event) => setDescription(event.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="challenge-target">Goal in words</Label>
            <Input
              id="challenge-target"
              type="number"
              min={100}
              max={1_000_000}
              step={100}
              value={target}
              onChange={(event) => setTarget(Math.round(Number(event.target.value) || 0))}
            />
            <div className="flex flex-wrap gap-1.5">
              {TARGETS.map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={target === value}
                  onClick={() => setTarget(value)}
                  className={cn(
                    "min-h-9 rounded-full px-3 text-xs font-semibold transition-colors",
                    target === value ? "bg-foreground text-background" : "bg-overlay/[0.06] hover:bg-overlay/10",
                  )}
                >
                  {value.toLocaleString()}
                </button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="challenge-start">Starts</Label>
              <Input id="challenge-start" type="date" value={startsOn} onChange={(event) => setStartsOn(event.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="challenge-end">Ends</Label>
              <Input id="challenge-end" type="date" value={endsOn} min={startsOn} onChange={(event) => setEndsOn(event.target.value)} />
            </div>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {LENGTHS.map(({ label, days }) => (
              <button
                key={days}
                type="button"
                onClick={() => setEndsOn(addDays(startsOn, days - 1))}
                className={cn(
                  "min-h-9 rounded-full px-3 text-xs font-semibold transition-colors",
                  length === days ? "bg-foreground text-background" : "bg-overlay/[0.06] hover:bg-overlay/10",
                )}
              >
                {label}
              </button>
            ))}
          </div>
          {problem ? (
            <p className="text-sm text-destructive-text" role="status">
              {problem}
            </p>
          ) : length > 0 && target > 0 ? (
            <p className="text-sm text-muted-foreground">
              {length} {length === 1 ? "day" : "days"}, about {perDay.toLocaleString()} words a day.
            </p>
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button disabled={busy || Boolean(problem) || title.trim().length < 3 || length < 1} onClick={() => void submit()}>
            Start the challenge
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// Recounts the writer's challenge words, at most this often, and celebrates goals just reached.
const SYNC_EVERY_MS = 5 * 60_000
let lastSync = 0

export function useChallengeSync() {
  const celebrate = useBadgeCelebration()
  const celebrateRef = useRef(celebrate)
  celebrateRef.current = celebrate
  useEffect(() => {
    void syncChallenges(() => celebrateRef.current(), true)
  }, [])
}

// Counts again unless that happened within the last few minutes; `force` skips the wait.
export async function syncChallenges(onFinished?: () => void, force = false) {
  if (!force && Date.now() - lastSync < SYNC_EVERY_MS) return
  lastSync = Date.now()
  try {
    const finished = await getCommunity().syncChallengeProgress()
    if (finished.length > 0) onFinished?.()
  } catch {
    // Signed out or offline: the next sync catches up.
  }
}
