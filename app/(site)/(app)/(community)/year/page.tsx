"use client"

// Your year in writing: a card to keep or share, and the whole year, month by month, from every project
// you write in (lib/year-review.ts).

import { useMemo, useState } from "react"
import { Download, Share2 } from "lucide-react"
import { saveAs } from "file-saver"
import { PageHeader, Panel } from "@/components/community/community-shell"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { useCircleName } from "@/hooks/use-circle"
import { useCloudQuery } from "@/hooks/use-cloud-query"
import { getCommunity } from "@/lib/cloud/client"
import { notifyError } from "@/lib/notify"
import { formatDay } from "@/lib/pacing"
import { svgDataUrl, yearCardPng, yearCardSvg } from "@/lib/year-card"
import { MONTH_NAMES, WEEKDAY_NAMES } from "@/lib/year-review"
import { formatHours } from "@/lib/writing-record"
import { cn } from "@/lib/utils"

const COLLECTIONS = ["projects", "badgeAwards", "published", "sprints", "challengeEntries", "users"] as const

function Figure({ value, label }: { value: string; label: string }) {
  return (
    <div className="min-w-0">
      <div className="font-serif text-[1.8rem] font-medium leading-none tabular-nums">{value}</div>
      <div className="mt-1.5 text-[13px] text-muted-foreground">{label}</div>
    </div>
  )
}

function Bars({ values, labels, highlight }: { values: number[]; labels: string[]; highlight?: number }) {
  const max = Math.max(1, ...values)
  return (
    <div className="flex h-40 items-end gap-1.5" role="img" aria-label={values.map((value, index) => `${labels[index]}: ${value.toLocaleString()} words`).join(", ")}>
      {values.map((value, index) => (
        <div key={index} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1.5">
          <span className="text-[10.5px] tabular-nums text-muted-foreground">{value > 0 ? (value >= 10_000 ? `${Math.round(value / 1000)}k` : value.toLocaleString()) : ""}</span>
          <div
            className={cn("w-full rounded-t-[4px]", value > 0 ? (index === highlight ? "bg-primary" : "bg-spine/80 dark:bg-ribbon-final/70") : "bg-muted")}
            style={{ height: `${Math.max(value > 0 ? 4 : 2, (value / max) * 100)}%` }}
          />
          <span className="text-[11px] text-muted-foreground">{labels[index]}</span>
        </div>
      ))}
    </div>
  )
}

export default function YearPage() {
  const [year, setYear] = useState(() => new Date().getFullYear())
  const [showName, setShowName] = useState(true)
  const [busy, setBusy] = useState(false)
  const { data: review, loading, error } = useCloudQuery(() => getCommunity().getYearInReview(year), [year], { collections: [...COLLECTIONS] })
  const { data: me } = useCloudQuery(() => getCommunity().getMe(), [], { collections: ["users"] })
  const circleName = useCircleName()

  const svg = useMemo(
    () => (review ? yearCardSvg(review, showName && me ? { name: me.displayName, handle: me.handle } : null, circleName) : ""),
    [review, showName, me, circleName],
  )
  const years = useMemo(() => Array.from(new Set([new Date().getFullYear(), ...(review?.years ?? [])])).sort((left, right) => right - left), [review])
  const canShareFiles = typeof navigator !== "undefined" && typeof navigator.canShare === "function"

  const download = async () => {
    setBusy(true)
    try {
      saveAs(await yearCardPng(svg), `ascrivia-${year}-in-writing.png`)
    } catch (caught) {
      notifyError(caught instanceof Error ? caught.message : "The card couldn't be saved.")
    } finally {
      setBusy(false)
    }
  }

  const share = async () => {
    setBusy(true)
    try {
      const file = new File([await yearCardPng(svg)], `ascrivia-${year}-in-writing.png`, { type: "image/png" })
      if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title: `My ${year} in writing` })
      else saveAs(file)
    } catch (caught) {
      // Closing the share sheet isn't a failure.
      if (!(caught instanceof DOMException && caught.name === "AbortError")) notifyError(caught instanceof Error ? caught.message : "The card couldn't be shared.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mx-auto w-full max-w-[1040px] px-4 pb-16 pt-8 sm:px-6">
      <PageHeader
        eyebrow="Every project you write in"
        title="Your year in writing"
        description="Words, days and the long runs of them, counted from your writing record. Nothing here reads your writing itself."
        actions={
          <Select value={String(year)} onValueChange={(value) => setYear(Number(value))}>
            <SelectTrigger className="h-10 w-[110px]" aria-label="Year">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {years.map((option) => (
                <SelectItem key={option} value={String(option)}>
                  {option}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
      />

      {error ? <p className="rounded-xl bg-destructive/10 px-4 py-3 text-sm text-destructive-text">{error.message}</p> : null}
      {loading && !review ? <p className="text-sm text-muted-foreground">Counting the year…</p> : null}

      {review ? (
        <div className="grid items-start gap-8 lg:grid-cols-[420px_1fr]">
          <div className="flex flex-col gap-3">
            {review.words > 0 ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={svgDataUrl(svg)} alt={`${review.year} in writing: ${review.words.toLocaleString()} words over ${review.days} days.`} className="w-full rounded-[18px] shadow-[0_18px_40px_-24px_rgb(40_25_10/0.6)]" />
            ) : (
              <Panel>
                <p className="font-serif text-[1.4rem]">Nothing written in {review.year} yet.</p>
                <p className="mt-1 text-sm text-muted-foreground">Your card fills in as you write, in any of your projects.</p>
              </Panel>
            )}
            {review.words > 0 ? (
              <>
                <div className="flex flex-wrap gap-2">
                  <Button variant="bookcloth" onClick={() => void download()} disabled={busy}>
                    <Download />
                    Download the card
                  </Button>
                  {canShareFiles ? (
                    <Button variant="outline" onClick={() => void share()} disabled={busy}>
                      <Share2 />
                      Share
                    </Button>
                  ) : null}
                </div>
                <label className="flex items-center justify-between gap-3 text-[13.5px]">
                  <span>Your name on the card</span>
                  <Switch checked={showName} onCheckedChange={setShowName} />
                </label>
              </>
            ) : null}
          </div>

          <div className="flex min-w-0 flex-col gap-5">
            <Panel>
              <div className="grid grid-cols-2 gap-5 sm:grid-cols-4">
                <Figure value={review.words.toLocaleString()} label="words written" />
                <Figure value={review.days.toLocaleString()} label={review.days === 1 ? "day of writing" : "days of writing"} />
                <Figure value={review.longestStreak.days.toLocaleString()} label={review.longestStreak.days === 1 ? "day in your longest run" : "days in your longest run"} />
                <Figure value={review.bestDay ? review.bestDay.words.toLocaleString() : "—"} label={review.bestDay ? `your best day, ${formatDay(review.bestDay.day, { month: "short", day: "numeric" })}` : "best day"} />
              </div>
              {review.longestStreak.from && review.longestStreak.to && review.longestStreak.days > 1 ? (
                <p className="mt-4 text-[13.5px] text-muted-foreground">
                  Your longest run of days ran from {formatDay(review.longestStreak.from, { month: "long", day: "numeric" })} to {formatDay(review.longestStreak.to, { month: "long", day: "numeric" })}.
                </p>
              ) : null}
            </Panel>

            <Panel>
              <h2 className="mb-4 font-serif text-[1.35rem] font-medium">Month by month</h2>
              <Bars values={review.months} labels={MONTH_NAMES.map((name) => name.slice(0, 3))} highlight={review.bestMonth?.month} />
              {review.bestMonth ? (
                <p className="mt-3 text-[13.5px] text-muted-foreground">
                  {MONTH_NAMES[review.bestMonth.month]} was your biggest month, with {review.bestMonth.words.toLocaleString()} words. On the days you wrote, you wrote {review.averagePerWritingDay.toLocaleString()} on average.
                </p>
              ) : null}
            </Panel>

            <div className="grid gap-5 md:grid-cols-2">
              <Panel>
                <h2 className="mb-4 font-serif text-[1.35rem] font-medium">Your days</h2>
                <Bars values={review.weekdays} labels={WEEKDAY_NAMES.map((name) => name.slice(0, 2))} highlight={review.weekdays.indexOf(Math.max(...review.weekdays))} />
                {review.words > 0 ? <p className="mt-3 text-[13.5px] text-muted-foreground">{WEEKDAY_NAMES[review.weekdays.indexOf(Math.max(...review.weekdays))]}s were your most written days.</p> : null}
              </Panel>
              <Panel>
                <h2 className="mb-3 font-serif text-[1.35rem] font-medium">At the desk</h2>
                <div className="grid grid-cols-2 gap-4">
                  <Figure value={review.sessions.toLocaleString()} label={review.sessions === 1 ? "sitting" : "sittings"} />
                  <Figure value={formatHours(review.minutes).split(" ")[0]} label={`${formatHours(review.minutes).split(" ")[1] ?? "hours"} writing`} />
                  <Figure value={review.typedWords.toLocaleString()} label="words typed in Ascrivia" />
                  <Figure value={review.sprints.count.toLocaleString()} label={review.sprints.count === 1 ? "sprint" : "sprints"} />
                </div>
              </Panel>
            </div>

            {review.projects.length > 0 ? (
              <Panel>
                <h2 className="mb-3 font-serif text-[1.35rem] font-medium">Where the words went</h2>
                <ul className="m-0 flex list-none flex-col gap-2.5 p-0">
                  {review.projects.map((project) => (
                    <li key={project.id}>
                      <div className="flex items-baseline justify-between gap-3 text-[14px]">
                        <span className="min-w-0 truncate font-medium">{project.title}</span>
                        <span className="shrink-0 tabular-nums text-muted-foreground">
                          {project.words.toLocaleString()} words · {project.days} {project.days === 1 ? "day" : "days"}
                        </span>
                      </div>
                      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted">
                        <div className="h-full rounded-full bg-primary/75" style={{ width: `${(project.words / Math.max(1, review.projects[0].words)) * 100}%` }} />
                      </div>
                    </li>
                  ))}
                </ul>
              </Panel>
            ) : null}

            {review.keepsakes.length + review.published.length + review.draftsCompleted.length + review.challengesFinished > 0 ? (
              <Panel>
                <h2 className="mb-3 font-serif text-[1.35rem] font-medium">Milestones</h2>
                <ul className="m-0 flex list-none flex-col gap-2 p-0 text-[14px]">
                  {review.draftsCompleted.map((entry) => (
                    <li key={`draft-${entry.title}-${entry.at}`}>
                      Finished a draft of <span className="font-medium">{entry.title}</span> <span className="text-muted-foreground">· {formatDay(entry.at.slice(0, 10), { month: "short", day: "numeric" })}</span>
                    </li>
                  ))}
                  {review.published.map((entry) => (
                    <li key={entry.id}>
                      Published <span className="font-medium">{entry.title}</span> <span className="text-muted-foreground">· {formatDay(entry.publishedAt.slice(0, 10), { month: "short", day: "numeric" })}</span>
                    </li>
                  ))}
                  {review.challengesFinished > 0 ? (
                    <li>
                      Finished {review.challengesFinished} {review.challengesFinished === 1 ? "challenge" : "challenges"}
                    </li>
                  ) : null}
                  {review.keepsakes.length > 0 ? (
                    <li>
                      Earned {review.keepsakes.length} {review.keepsakes.length === 1 ? "keepsake" : "keepsakes"}: <span className="text-muted-foreground">{review.keepsakes.map((entry) => entry.name).join(", ")}</span>
                    </li>
                  ) : null}
                </ul>
              </Panel>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  )
}
