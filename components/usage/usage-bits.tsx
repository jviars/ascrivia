"use client"

// The small pieces Settings → Usage is drawn from: a warning that comes with the button that fixes it, a
// link out to one of Railway's pages, a bar, and a little chart. Each says in words what it shows, so
// color and shape are never the only way to read it.

import type { ReactNode } from "react"
import { ExternalLink, TriangleAlert } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

/** A link to a page on Railway, opened in a new tab. */
export function RailwayLink({ href, children, variant = "outline", size = "default", className }: { href: string; children: ReactNode; variant?: "default" | "outline" | "ghost"; size?: "default" | "sm"; className?: string }) {
  return (
    <Button variant={variant} size={size} className={cn("min-h-11", className)} asChild>
      <a href={href} target="_blank" rel="noopener noreferrer">
        {children}
        <ExternalLink aria-hidden="true" />
      </a>
    </Button>
  )
}

/**
 * Something that needs the owner, with the button that fixes it underneath. Urgent ones are announced to
 * screen readers at once; the rest wait to be read. Amber for "soon", red for "now", and the same icon and
 * a title that says so either way.
 */
export function Callout({ tone, title, children, actions }: { tone: "urgent" | "warning"; title: string; children?: ReactNode; actions?: ReactNode }) {
  return (
    <section
      role={tone === "urgent" ? "alert" : undefined}
      className={cn(
        "rounded-[20px] p-4 sm:p-5",
        tone === "urgent" ? "bg-destructive/10" : "bg-ribbon-draft/15 shadow-[0_0_0_1px_hsl(var(--ribbon-draft)/0.35)]",
      )}
    >
      <div className="flex items-start gap-3">
        <TriangleAlert className={cn("mt-0.5 h-5 w-5 shrink-0", tone === "urgent" ? "text-destructive-text" : "text-warning-text")} aria-hidden="true" />
        <div className="min-w-0 flex-1 space-y-1.5">
          <h3 className={cn("text-[15px] font-semibold", tone === "urgent" ? "text-destructive-text" : "text-foreground")}>
            {tone === "urgent" ? <span className="sr-only">Needs attention soon: </span> : null}
            {title}
          </h3>
          {children ? <div className="text-sm text-muted-foreground">{children}</div> : null}
          {actions ? <div className="flex flex-wrap items-center gap-2 pt-2">{actions}</div> : null}
        </div>
      </div>
    </section>
  )
}

/** A thin bar for how much of something there is: the width says it, and the text beside it says the same. */
export function Bar({ fraction, tone = "calm", className }: { fraction: number; tone?: "calm" | "warning" | "urgent"; className?: string }) {
  const width = `${Math.max(0, Math.min(100, fraction * 100))}%`
  return (
    <span aria-hidden="true" className={cn("block h-2 overflow-hidden rounded-full bg-overlay/10", className)}>
      <span
        className={cn(
          "block h-full rounded-full transition-[width] duration-500 ease-out",
          tone === "urgent" ? "bg-destructive" : tone === "warning" ? "bg-warning" : "bg-spine dark:bg-ribbon-revised",
        )}
        style={{ width }}
      />
    </span>
  )
}

/** A line chart small enough to sit in a card: the shape of the last week, with a sentence for anyone who can't see it. */
export function Sparkline({ values, label, className }: { values: number[]; label: string; className?: string }) {
  if (values.length < 2) return null
  const low = Math.min(...values)
  const high = Math.max(...values)
  const span = high - low || 1
  const width = 100
  const height = 32
  const points = values.map((value, index) => [(index / (values.length - 1)) * width, height - 3 - ((value - low) / span) * (height - 6)] as const)
  const line = points.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(" ")
  const area = `0,${height} ${line} ${width},${height}`
  return (
    <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role="img" aria-label={label} className={cn("block h-12 w-full text-spine dark:text-ribbon-revised", className)}>
      <polygon points={area} fill="currentColor" opacity={0.12} />
      <polyline points={line} fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}

/** A number with what it is, for a row of figures. */
export function Figure({ label, value, hint }: { label: string; value: ReactNode; hint?: ReactNode }) {
  return (
    <div className="min-w-0 rounded-[18px] bg-card p-4 shadow-[0_0_0_1px_hsl(var(--border))]">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className="mt-0.5 break-words font-serif text-3xl tabular-nums leading-tight">{value}</p>
      {hint ? <p className="mt-1 text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  )
}
