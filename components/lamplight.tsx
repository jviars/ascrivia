// Small pieces of the Lamplight look that several screens share: draft status ribbons, the daily
// goal, the week of writing, and book covers drawn from a title and a color.

import type { CSSProperties } from "react"
import { cn } from "@/lib/utils"

// --- Status ribbons ---------------------------------------------------------------------------------

const RIBBON_CLASS: Record<string, string> = {
  "to-do": "text-ribbon-sketch",
  draft: "text-ribbon-draft",
  revised: "text-ribbon-revised",
  final: "text-ribbon-final",
}

const STATUS_LABELS: Record<string, string> = {
  "to-do": "To do",
  draft: "First draft",
  revised: "Revised",
  final: "Final",
}

export const statusLabel = (status: string | undefined | null): string => {
  if (!status) return STATUS_LABELS["to-do"]
  return STATUS_LABELS[status] ?? status.replace(/[-_]/g, " ").replace(/^\w/, (letter) => letter.toUpperCase())
}

// A bookmark ribbon. "To do" (and any status the app doesn't know) is an outline; the rest fill in from
// light to dark, so the stages read without color.
export function StatusRibbon({ status, className, title }: { status: string | undefined | null; className?: string; title?: string }) {
  const known = status ? RIBBON_CLASS[status] : undefined
  const filled = Boolean(known) && status !== "to-do"
  return (
    <svg
      viewBox="0 0 10 14"
      className={cn("h-3.5 w-2.5 shrink-0", known ?? "text-ribbon-sketch", className)}
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      focusable="false"
    >
      <path
        d="M.75.75h8.5v12.1L5 10.2.75 12.85z"
        fill={filled ? "currentColor" : "none"}
        stroke="currentColor"
        strokeWidth={1.2}
        strokeLinejoin="round"
      />
    </svg>
  )
}

// --- Goals and the week -------------------------------------------------------------------------------

export function GoalBar({ value, goal, className, tone = "accent" }: { value: number; goal: number; className?: string; tone?: "accent" | "spine" | "sage" }) {
  const pct = goal > 0 ? Math.min(100, Math.round((value / goal) * 100)) : 0
  return (
    <div
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={goal}
      aria-valuenow={Math.min(value, goal)}
      className={cn("h-1.5 overflow-hidden rounded-full bg-overlay/10", className)}
    >
      <div
        className={cn(
          "h-full rounded-full transition-[width] duration-500 ease-out",
          tone === "accent" ? "bg-primary" : tone === "spine" ? "bg-spine" : "bg-ribbon-revised",
        )}
        style={{ width: `${pct}%` }}
      />
    </div>
  )
}

// What a month costs: dollars spent so far as a solid bar, the forecast for the month behind it (hatched,
// so it differs by pattern as well as by color; amber with more hatching when it runs past what the plan
// includes), and a thin vertical mark for what the plan includes. A legend and a sentence in `label` say
// the same in words, so color is never the only signal. Used by Settings → Usage.
export function UsageMeter({
  used,
  forecast = null,
  included = null,
  label,
  className,
}: {
  used: number
  forecast?: number | null
  included?: number | null
  label: string
  className?: string
}) {
  const top = Math.max(used, forecast ?? 0, included ?? 0) * 1.08 || 1
  const at = (amount: number) => `${Math.min(100, (amount / top) * 100)}%`
  const over = included !== null && (forecast ?? used) > included
  return (
    <div role="img" aria-label={label} className={cn("relative h-3 rounded-full bg-overlay/10", className)}>
      {forecast !== null ? (
        <span
          className={cn(
            "absolute inset-y-0 left-0 rounded-full",
            over
              ? "bg-warning/40 bg-[repeating-linear-gradient(135deg,transparent_0_3px,hsl(var(--warning)/0.55)_3px_5px)]"
              : "bg-spine/20 bg-[repeating-linear-gradient(135deg,transparent_0_3px,hsl(var(--spine)/0.3)_3px_5px)] dark:bg-ribbon-revised/20 dark:bg-[repeating-linear-gradient(135deg,transparent_0_3px,hsl(var(--ribbon-revised)/0.45)_3px_5px)]",
          )}
          style={{ width: at(forecast) }}
        />
      ) : null}
      <span className="absolute inset-y-0 left-0 rounded-full bg-spine transition-[width] duration-500 ease-out dark:bg-ribbon-revised" style={{ width: at(used) }} />
      {included !== null ? <i aria-hidden="true" className="absolute -inset-y-1 -ml-px w-0.5 rounded-full bg-foreground" style={{ left: at(included) }} /> : null}
    </div>
  )
}

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]

export const weekDayLabels = (now = new Date()): string[] =>
  Array.from({ length: 7 }, (_, index) => {
    if (index === 6) return "Today"
    const day = new Date(now)
    day.setDate(now.getDate() - (6 - index))
    return DAY_NAMES[day.getDay()]
  })

// Seven dots: filled for days that counted toward the streak, a ring for today while it's still open.
export function WeekDots({ week, threshold, className }: { week: number[]; threshold: number; className?: string }) {
  return (
    <span aria-hidden="true" className={cn("inline-flex gap-1", className)}>
      {week.map((words, index) => {
        const today = index === week.length - 1
        const counted = words >= threshold
        return (
          <span
            key={index}
            className={cn(
              "h-2 w-2 rounded-full",
              counted ? "bg-spine dark:bg-ribbon-final" : today ? "ring-[1.5px] ring-inset ring-primary" : "bg-overlay/15",
            )}
          />
        )
      })}
    </span>
  )
}

// Words per day for the last week: one series, thin bars on a baseline, the goal as a dashed line.
export function WeekChart({ week, goal, className }: { week: number[]; goal: number; className?: string }) {
  const labels = weekDayLabels()
  const max = Math.max(goal * 1.3, ...week, 1)
  const total = week.reduce((sum, words) => sum + words, 0)
  const summary = `Words written each day, last seven days: ${week
    .map((words, index) => `${labels[index]} ${words.toLocaleString()}`)
    .join(", ")}.${goal > 0 ? ` Daily goal ${goal.toLocaleString()}.` : ""}`

  return (
    <figure className={cn("m-0", className)} aria-label={summary}>
      <figcaption className="mb-2 flex justify-between text-[12.5px] text-muted-foreground">
        <span>Last 7 days</span>
        <span className="tabular-nums">{total.toLocaleString()} words</span>
      </figcaption>
      <div aria-hidden="true" className="relative flex h-24 items-end gap-0.5 border-b border-overlay/20">
        {goal > 0 ? (
          <>
            <div className="absolute inset-x-0 border-t-[1.5px] border-dashed border-overlay/35" style={{ bottom: `${(goal / max) * 100}%` }} />
            <span
              className="absolute right-0 pl-1 text-[11px] text-muted-foreground"
              style={{ bottom: `calc(${(goal / max) * 100}% + 2px)` }}
            >
              goal
            </span>
          </>
        ) : null}
        {week.map((words, index) => (
          <div
            key={index}
            className="group relative flex h-full flex-1 items-end justify-center"
            title={`${labels[index]}: ${words.toLocaleString()} words${index === 6 ? " so far" : ""}`}
          >
            <div
              className={cn(
                "w-3/5 max-w-[26px] rounded-t transition-[filter] group-hover:brightness-110",
                index === 6 ? "bg-primary" : "bg-spine dark:bg-ribbon-revised",
              )}
              style={{ height: `${Math.max(words > 0 ? 4 : 0, (words / max) * 100)}%` }}
            />
          </div>
        ))}
      </div>
      <div aria-hidden="true" className="mt-1.5 flex gap-0.5">
        {labels.map((label, index) => (
          <span key={index} className={cn("flex-1 text-center text-[11.5px] text-muted-foreground", index === 6 && "font-bold text-foreground")}>
            {label}
          </span>
        ))}
      </div>
    </figure>
  )
}

// --- Book covers -----------------------------------------------------------------------------------

export const COVER_COLORS = ["#1f3b35", "#2a2d45", "#9a6b1e", "#5a3550", "#7a3b2e", "#2f5e6b", "#4b5a2a", "#7c6e5e"]

// Projects don't pick a cover color, so one is chosen from the id and stays put.
export const coverColorFor = (seed: string): string => {
  let hash = 0
  for (let index = 0; index < seed.length; index += 1) hash = (hash * 31 + seed.charCodeAt(index)) >>> 0
  return COVER_COLORS[hash % COVER_COLORS.length]
}

const COVER_SIZES = {
  xs: "h-[38px] w-[26px] rounded-[2px_4px_4px_2px] shadow-[inset_2px_0_0_rgb(0_0_0/0.2)]",
  sm: "h-[84px] w-[58px] rounded-[2px_5px_5px_2px] shadow-[inset_3px_0_0_rgb(0_0_0/0.2),0_10px_18px_-12px_rgb(40_25_10/0.6)]",
  md: "h-[194px] w-[132px] rounded-[3px_8px_8px_3px] shadow-[inset_5px_0_0_rgb(0_0_0/0.2),0_16px_28px_-14px_rgb(30_20_10/0.55)]",
  lg: "h-[300px] w-full rounded-[3px_10px_10px_3px] shadow-[inset_7px_0_0_rgb(0_0_0/0.18),0_24px_36px_-22px_rgb(40_25_10/0.6)]",
} as const

export function BookCover({
  title,
  author,
  kicker,
  color,
  imageUrl,
  size = "md",
  className,
  style,
}: {
  title?: string
  author?: string
  kicker?: string
  color: string
  // A picture the writer chose, shown in place of the typeset title.
  imageUrl?: string | null
  size?: keyof typeof COVER_SIZES
  className?: string
  style?: CSSProperties
}) {
  if (imageUrl) {
    return (
      <span aria-hidden="true" className={cn("relative block shrink-0 overflow-hidden", COVER_SIZES[size], className)} style={{ backgroundColor: color, ...style }}>
        {/* eslint-disable-next-line @next/next/no-img-element -- the writer's own uploaded cover */}
        <img src={imageUrl} alt="" className="h-full w-full object-cover" />
        <span className="pointer-events-none absolute inset-y-0 left-0 w-[4%] min-w-[2px] max-w-[7px] bg-black/20" />
      </span>
    )
  }
  const showText = size === "md" || size === "lg"
  // A long word ("Frankenstein") is set smaller rather than broken at the cover's edge.
  const longWord = (title ?? "").split(/\s+/).some((word) => word.length > 10)
  return (
    <span
      aria-hidden="true"
      className={cn("flex shrink-0 flex-col justify-between text-[#f4efe6]", COVER_SIZES[size], showText && (size === "lg" ? "px-[22px] pb-5 pl-7 pt-6" : "p-[18px_14px_14px_18px]"), className)}
      style={{ backgroundColor: color, ...style }}
    >
      {showText ? (
        <>
          <span>
            {kicker ? <span className="mb-3 block text-[11px] uppercase tracking-[0.22em] opacity-80">{kicker}</span> : null}
            <span className={cn("block font-serif leading-[1.05]", size === "lg" ? "text-[32px]" : longWord ? "text-[17px]" : "text-[21px]")}>{title}</span>
          </span>
          {author ? <span className="font-serif text-[12.5px] italic opacity-85">{author}</span> : null}
        </>
      ) : null}
    </span>
  )
}
