"use client"

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { CalendarRange } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { NumberField } from "@/components/settings/settings-primitives"
import type { DocumentData, TargetsSettings, TreeNode } from "@/lib/project-types"
import { localDayKey } from "@/lib/appearance/writing-streak"
import { computePacing, formatDay, RECENT_DAYS } from "@/lib/pacing"
import { WEEKDAY_NAMES } from "@/lib/year-review"
import { cn } from "@/lib/utils"

interface TargetsDashboardProps {
  treeData: TreeNode[]
  documents: Record<string, DocumentData>
  selectedDocumentId: string | null
  targetsSettings: TargetsSettings
  sessionStartedAt: string
  sessionStartWordCount: number
  onTargetsSettingsChange: (patch: Partial<TargetsSettings>) => void
  onDocumentTargetChange: (documentId: string, target: number) => void
  onResetSession: () => void
}

interface OrderedDocument {
  id: string
  title: string
  words: number
  target: number
}

const getTodayKey = (): string => localDayKey(new Date())

const formatDuration = (minutes: number): string => {
  if (minutes < 1) return "<1m"
  if (minutes < 60) return `${Math.round(minutes)}m`
  const hours = Math.floor(minutes / 60)
  const remainingMinutes = Math.round(minutes % 60)
  return `${hours}h ${remainingMinutes}m`
}

const buildOrderedDocuments = (treeData: TreeNode[], documents: Record<string, DocumentData>): OrderedDocument[] => {
  const ordered: OrderedDocument[] = []
  const walk = (nodes: TreeNode[]) => {
    for (const node of nodes) {
      if (node.type === "document") {
        const doc = documents[node.id]
        ordered.push({
          id: node.id,
          title: node.label || "Untitled Document",
          words: doc?.wordCount || 0,
          target: doc?.wordTarget || 1500,
        })
      }
      if (node.children?.length) {
        walk(node.children)
      }
    }
  }

  walk(treeData)
  return ordered
}

const calculateStreak = (history: Record<string, number>): number => {
  let streak = 0
  const cursor = new Date()

  while (true) {
    const dateKey = localDayKey(cursor)
    const words = history[dateKey] ?? 0
    if (words <= 0) break
    streak += 1
    cursor.setDate(cursor.getDate() - 1)
  }

  return streak
}

const progressPercentage = (value: number, target: number): number => {
  if (target <= 0) return 0
  return Math.max(0, Math.min(100, (value / target) * 100))
}

export function TargetsDashboard({
  treeData,
  documents,
  selectedDocumentId,
  targetsSettings,
  sessionStartedAt,
  sessionStartWordCount,
  onTargetsSettingsChange,
  onDocumentTargetChange,
  onResetSession,
}: TargetsDashboardProps) {
  const [now, setNow] = useState(Date.now())

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30000)
    return () => window.clearInterval(timer)
  }, [])

  const orderedDocuments = useMemo(() => buildOrderedDocuments(treeData, documents), [treeData, documents])
  const totalProjectWords = useMemo(() => orderedDocuments.reduce((sum, doc) => sum + doc.words, 0), [orderedDocuments])

  const selectedDocument =
    (selectedDocumentId ? orderedDocuments.find((doc) => doc.id === selectedDocumentId) : null) ??
    orderedDocuments[0] ??
    null

  const elapsedMinutes = useMemo(() => {
    const startedAt = new Date(sessionStartedAt).getTime()
    if (!Number.isFinite(startedAt)) return 0
    return Math.max(0, (now - startedAt) / (1000 * 60))
  }, [sessionStartedAt, now])

  const sessionWords = Math.max(0, totalProjectWords - sessionStartWordCount)
  const sessionPace = elapsedMinutes > 0 ? sessionWords / elapsedMinutes : 0
  const sessionRemaining = Math.max(0, targetsSettings.sessionWordTarget - sessionWords)
  const sessionEta = sessionPace > 0 ? sessionRemaining / sessionPace : null

  const projectRemaining = Math.max(0, targetsSettings.projectWordTarget - totalProjectWords)
  const todayKey = getTodayKey()
  const todayWords = targetsSettings.dailyWordHistory[todayKey] ?? 0
  const streak = calculateStreak(targetsSettings.dailyWordHistory)
  const bestDay = Math.max(0, ...Object.values(targetsSettings.dailyWordHistory))

  return (
    <div className="flex h-full min-h-0 flex-col bg-transparent">
      <div className="z-10 flex items-center justify-between border-b border-overlay/10 bg-transparent px-4 py-3">
        <h2 className="text-[11px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">Targets Dashboard</h2>
        <Button type="button" variant="outline" size="sm" onClick={onResetSession}>
          Reset Session
        </Button>
      </div>

      <div className="flex-1 min-h-0 overflow-auto p-4">
        <div className="grid gap-4 lg:grid-cols-3">
          <section className="rounded-2xl border border-overlay/10 bg-overlay/5 p-4">
            <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">Session</p>
            <p className="mt-2 text-2xl font-semibold">{sessionWords.toLocaleString()}</p>
            <p className="text-xs text-muted-foreground">words written this session</p>
            <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-overlay/10">
              <div
                className="h-full rounded-full bg-primary/75 transition-[width] duration-500 ease-out"
                style={{ width: `${progressPercentage(sessionWords, targetsSettings.sessionWordTarget)}%` }}
              />
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              Target {targetsSettings.sessionWordTarget.toLocaleString()} • Remaining {sessionRemaining.toLocaleString()}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Pace {sessionPace.toFixed(1)} wpm • ETA {sessionEta !== null ? formatDuration(sessionEta) : "n/a"}
            </p>
          </section>

          <section className="rounded-2xl border border-overlay/10 bg-overlay/5 p-4">
            <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">Document</p>
            {selectedDocument ? (
              <>
                <p className="mt-2 text-sm font-semibold truncate">{selectedDocument.title}</p>
                <p className="mt-1 text-2xl font-semibold">{selectedDocument.words.toLocaleString()}</p>
                <p className="text-xs text-muted-foreground">words in selected document</p>
                <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-overlay/10">
                  <div
                    className="h-full rounded-full bg-primary/75 transition-[width] duration-500 ease-out"
                    style={{ width: `${progressPercentage(selectedDocument.words, selectedDocument.target)}%` }}
                  />
                </div>
                <p className="mt-2 text-xs text-muted-foreground">Target {selectedDocument.target.toLocaleString()}</p>
              </>
            ) : (
              <p className="mt-3 text-xs text-muted-foreground">No document selected.</p>
            )}
          </section>

          <section className="rounded-2xl border border-overlay/10 bg-overlay/5 p-4">
            <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">Project</p>
            <p className="mt-2 text-2xl font-semibold">{totalProjectWords.toLocaleString()}</p>
            <p className="text-xs text-muted-foreground">total manuscript words</p>
            <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-overlay/10">
              <div
                className="h-full rounded-full bg-primary/75 transition-[width] duration-500 ease-out"
                style={{ width: `${progressPercentage(totalProjectWords, targetsSettings.projectWordTarget)}%` }}
              />
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              Target {targetsSettings.projectWordTarget.toLocaleString()} • Remaining {projectRemaining.toLocaleString()}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Today {todayWords.toLocaleString()} • Streak {streak} {streak === 1 ? "day" : "days"} • Best day {bestDay.toLocaleString()}
            </p>
          </section>
        </div>

        <PacingSection targetsSettings={targetsSettings} totalWords={totalProjectWords} today={todayKey} onTargetsSettingsChange={onTargetsSettingsChange} />

        <section className="mt-4 rounded-2xl border border-overlay/10 bg-overlay/5 p-4">
          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">Target Settings</p>
          <div className="mt-3 grid gap-3 md:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-1">
              <label htmlFor="target-session" className="text-xs text-muted-foreground">Session Target</label>
              <NumberField
                id="target-session"
                fullWidth
                unit="words"
                min={100}
                max={500000}
                value={targetsSettings.sessionWordTarget}
                onCommit={(sessionWordTarget) => onTargetsSettingsChange({ sessionWordTarget })}
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="target-project" className="text-xs text-muted-foreground">Project Target</label>
              <NumberField
                id="target-project"
                fullWidth
                unit="words"
                min={1000}
                max={2000000}
                value={targetsSettings.projectWordTarget}
                onCommit={(projectWordTarget) => onTargetsSettingsChange({ projectWordTarget })}
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="target-default-document" className="text-xs text-muted-foreground">Default Document Target</label>
              <NumberField
                id="target-default-document"
                fullWidth
                unit="words"
                min={100}
                max={500000}
                value={targetsSettings.defaultDocumentWordTarget}
                onCommit={(defaultDocumentWordTarget) => onTargetsSettingsChange({ defaultDocumentWordTarget })}
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="target-selected-document" className="text-xs text-muted-foreground">Selected Document Target</label>
              <NumberField
                id="target-selected-document"
                fullWidth
                unit="words"
                min={100}
                max={500000}
                value={selectedDocument?.target ?? targetsSettings.defaultDocumentWordTarget}
                disabled={!selectedDocument}
                onCommit={(target) => {
                  if (!selectedDocument) return
                  onDocumentTargetChange(selectedDocument.id, target)
                }}
              />
            </div>
          </div>
        </section>

        <section className="mt-4 rounded-2xl border border-overlay/10 bg-overlay/5 p-4">
          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">Documents</p>
          <div className="mt-3 space-y-2">
            {orderedDocuments.length === 0 && (
              <p className="text-xs text-muted-foreground">No documents available.</p>
            )}
            {orderedDocuments.map((document) => (
              <div key={document.id} className="rounded-lg border border-overlay/10 bg-overlay/5 p-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="truncate text-sm">{document.title}</p>
                  <p className="text-xs text-muted-foreground">
                    {document.words.toLocaleString()} / {document.target.toLocaleString()}
                  </p>
                </div>
                <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-overlay/10">
                  <div
                    className="h-full rounded-full bg-primary/75 transition-[width] duration-500 ease-out"
                    style={{ width: `${progressPercentage(document.words, document.target)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  )
}

// Pacing (lib/pacing.ts): when the project reaches its target at the rate you've been writing,
// and what a deadline asks of each day.
function PacingSection({
  targetsSettings,
  totalWords,
  today,
  onTargetsSettingsChange,
}: {
  targetsSettings: TargetsSettings
  totalWords: number
  today: string
  onTargetsSettingsChange: (patch: Partial<TargetsSettings>) => void
}) {
  const pacing = useMemo(
    () => computePacing({ history: targetsSettings.dailyWordHistory, total: totalWords, target: targetsSettings.projectWordTarget, deadline: targetsSettings.deadline, today }),
    [targetsSettings.dailyWordHistory, targetsSettings.projectWordTarget, targetsSettings.deadline, totalWords, today],
  )
  const perDay = Math.round(pacing.perDay)
  const maxBar = Math.max(1, ...pacing.last30.map((entry) => entry.words), pacing.deadline?.perDayNeeded ?? 0)
  const maxWeekday = Math.max(1, ...pacing.weekdays)

  return (
    <section className="mt-4 rounded-2xl border border-overlay/10 bg-overlay/5 p-4" aria-labelledby="pacing-title">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p id="pacing-title" className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
          Pacing
        </p>
        <Link href="/year" className="inline-flex items-center gap-1 text-xs font-semibold text-foreground underline-offset-2 hover:underline">
          <CalendarRange className="h-3.5 w-3.5" />
          Your year in writing
        </Link>
      </div>
      <div className="mt-3 grid gap-4 md:grid-cols-3">
        <div>
          <p className="font-serif text-[1.7rem] font-medium leading-none tabular-nums">{perDay.toLocaleString()}</p>
          <p className="mt-1.5 text-xs text-muted-foreground">
            words a day over the last {RECENT_DAYS} days, writing on {pacing.recentWritingDays} of them
          </p>
        </div>
        <div>
          <p className="font-serif text-[1.7rem] font-medium leading-none">
            {pacing.reached ? "Reached" : pacing.projectedFinish ? formatDay(pacing.projectedFinish, { month: "short", day: "numeric", year: "numeric" }) : "—"}
          </p>
          <p className="mt-1.5 text-xs text-muted-foreground">
            {pacing.reached
              ? `You've passed your ${targetsSettings.projectWordTarget.toLocaleString()}-word target.`
              : pacing.projectedFinish
                ? `when you'd reach ${targetsSettings.projectWordTarget.toLocaleString()} words at this pace, ${pacing.remaining.toLocaleString()} from now`
                : "Write a little this fortnight to see when you'd finish."}
          </p>
        </div>
        <div>
          <label htmlFor="pacing-deadline" className="text-xs text-muted-foreground">
            Finish by
          </label>
          <div className="mt-1 flex items-center gap-2">
            <Input
              id="pacing-deadline"
              type="date"
              className="h-9 w-[170px]"
              value={targetsSettings.deadline ?? ""}
              min={today}
              onChange={(event) => onTargetsSettingsChange({ deadline: event.target.value || undefined })}
            />
            {targetsSettings.deadline ? (
              <Button variant="ghost" size="sm" className="h-9 px-2 text-xs" onClick={() => onTargetsSettingsChange({ deadline: undefined })}>
                Clear
              </Button>
            ) : null}
          </div>
          {pacing.deadline ? (
            <p className={cn("mt-1.5 text-xs", pacing.deadline.onTrack ? "text-success-text" : "text-muted-foreground")}>
              {pacing.reached
                ? "Done before the day. Well written."
                : pacing.deadline.passed
                  ? `That day has passed, with ${pacing.remaining.toLocaleString()} words to go.`
                  : `${pacing.deadline.perDayNeeded.toLocaleString()} words a day for ${pacing.deadline.daysLeft} ${pacing.deadline.daysLeft === 1 ? "day" : "days"}${pacing.deadline.onTrack ? ": you're on track." : `: about ${Math.max(0, pacing.deadline.perDayNeeded - perDay).toLocaleString()} more a day than lately.`}`}
            </p>
          ) : (
            <p className="mt-1.5 text-xs text-muted-foreground">A date shows the words a day it asks for.</p>
          )}
        </div>
      </div>

      <div className="mt-4 grid gap-4 md:grid-cols-[1fr_200px]">
        <div>
          <p className="mb-1.5 text-[11px] text-muted-foreground">The last 30 days</p>
          <div className="relative flex h-20 items-end gap-[2px]" role="img" aria-label={`Words each day for the last 30 days; ${pacing.last30.filter((entry) => entry.words > 0).length} days with writing.`}>
            {pacing.deadline && !pacing.deadline.passed && !pacing.reached ? (
              <div
                className="pointer-events-none absolute inset-x-0 border-t border-dashed border-primary/60"
                style={{ bottom: `${(pacing.deadline.perDayNeeded / maxBar) * 100}%` }}
                title={`${pacing.deadline.perDayNeeded.toLocaleString()} a day for the deadline`}
              />
            ) : null}
            {pacing.last30.map((entry) => (
              <div
                key={entry.day}
                className={cn("flex-1 rounded-t-[2px]", entry.words > 0 ? "bg-primary/70" : "bg-overlay/10", entry.day === today && "bg-primary")}
                style={{ height: `${Math.max(entry.words > 0 ? 4 : 2, (entry.words / maxBar) * 100)}%` }}
                title={`${formatDay(entry.day, { month: "short", day: "numeric" })}: ${entry.words.toLocaleString()} words`}
              />
            ))}
          </div>
        </div>
        <div>
          <p className="mb-1.5 text-[11px] text-muted-foreground">Your days, on average</p>
          <ul className="m-0 flex list-none flex-col gap-1 p-0">
            {pacing.weekdays.map((value, index) => (
              <li key={index} className="flex items-center gap-2 text-[11px]">
                <span className="w-7 text-muted-foreground">{WEEKDAY_NAMES[index].slice(0, 3)}</span>
                <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-overlay/10">
                  <span className="block h-full rounded-full bg-primary/70" style={{ width: `${(value / maxWeekday) * 100}%` }} />
                </span>
                <span className="w-10 text-right tabular-nums text-muted-foreground">{value.toLocaleString()}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
      {pacing.bestDay ? (
        <p className="mt-3 text-xs text-muted-foreground">
          Your best day on this project: {pacing.bestDay.words.toLocaleString()} words on {formatDay(pacing.bestDay.day)}.
        </p>
      ) : null}
    </section>
  )
}
