"use client"

// Two versions of a page, side by side: paragraphs lined up, the words that changed inside a paragraph
// marked, and long unchanged stretches folded away. On a phone the two columns become one, with what
// went struck through and what came in highlighted.

import { Fragment, useState } from "react"
import type { CompareResult, CompareRow } from "@/lib/draft-compare"
import type { DiffSegment } from "@/lib/snapshot-utils"
import { cn } from "@/lib/utils"

// Unchanged paragraphs around a change stay in view; longer runs fold.
const CONTEXT = 1
const FOLD_AT = 4

function Segments({ segments, side }: { segments: DiffSegment[] | null; side: "left" | "right" | "both" }) {
  if (!segments) return null
  return (
    <>
      {segments.map((segment, index) => (
        <span
          key={index}
          className={cn(
            segment.type === "delete" && (side === "right" ? "hidden" : "rounded-[3px] bg-destructive/15 text-destructive-text line-through decoration-destructive/50"),
            segment.type === "insert" && (side === "left" ? "hidden" : "rounded-[3px] bg-success/20 text-success-text"),
          )}
        >
          {segment.text}
        </span>
      ))}
    </>
  )
}

const unified = (row: CompareRow): DiffSegment[] => {
  if (row.kind === "same") return row.left ?? []
  if (row.kind === "removed") return row.left ?? []
  if (row.kind === "added") return row.right ?? []
  // A changed paragraph: the earlier words with the later ones woven in, in reading order.
  const out: DiffSegment[] = []
  const left = [...(row.left ?? [])]
  const right = [...(row.right ?? [])]
  while (left.length > 0 || right.length > 0) {
    const nextLeft = left[0]
    const nextRight = right[0]
    if (nextLeft?.type === "delete") out.push(left.shift()!)
    else if (nextRight?.type === "insert") out.push(right.shift()!)
    else if (nextLeft && nextRight) {
      out.push(nextLeft)
      left.shift()
      right.shift()
    } else {
      out.push((left.shift() ?? right.shift())!)
    }
  }
  return out
}

export function CompareColumns({ result, leftLabel, rightLabel }: { result: CompareResult; leftLabel: string; rightLabel: string }) {
  const [unfolded, setUnfolded] = useState<Set<number>>(() => new Set())
  const rows = result.rows

  // Which unchanged rows to fold: those more than CONTEXT away from any change, in runs of FOLD_AT+.
  const near = rows.map((row, index) => row.kind !== "same" || rows.slice(Math.max(0, index - CONTEXT), index + CONTEXT + 1).some((other) => other.kind !== "same"))
  const groups: { start: number; end: number; folded: boolean }[] = []
  for (let index = 0; index < rows.length; ) {
    if (near[index] || result.identical) {
      groups.push({ start: index, end: index + 1, folded: false })
      index += 1
      continue
    }
    let end = index
    while (end < rows.length && !near[end]) end += 1
    groups.push({ start: index, end, folded: end - index >= FOLD_AT && !unfolded.has(index) })
    index = end
  }

  if (rows.length === 0) return <p className="py-10 text-center text-sm text-muted-foreground">Both versions of this page are empty.</p>

  return (
    <div className="font-serif text-[15px] leading-relaxed">
      <div className="sticky top-0 z-10 mb-2 hidden grid-cols-2 gap-6 bg-card/95 pb-2 pt-1 font-sans text-[11.5px] font-semibold uppercase tracking-[0.08em] text-muted-foreground backdrop-blur sm:grid">
        <span>{leftLabel}</span>
        <span>{rightLabel}</span>
      </div>
      {groups.map((group) =>
        group.folded ? (
          <button
            key={`fold-${group.start}`}
            type="button"
            onClick={() => setUnfolded((current) => new Set(current).add(group.start))}
            className="my-2 w-full rounded-lg bg-secondary/60 py-1.5 font-sans text-[12px] text-muted-foreground hover:bg-secondary"
          >
            {group.end - group.start} unchanged paragraphs
          </button>
        ) : (
          <Fragment key={`rows-${group.start}`}>
            {rows.slice(group.start, group.end).map((row, offset) => {
              const index = group.start + offset
              return (
                <div key={index} className={cn("py-1.5", row.kind === "same" && "text-foreground/70")}>
                  <div className="hidden grid-cols-2 gap-6 sm:grid">
                    <p className={cn("m-0 rounded-md px-2 py-1", row.kind === "removed" && "bg-destructive/[0.07]", row.kind === "changed" && "bg-secondary/50", !row.left && "opacity-0")}>
                      <Segments segments={row.left} side="left" />
                    </p>
                    <p className={cn("m-0 rounded-md px-2 py-1", row.kind === "added" && "bg-success/[0.08]", row.kind === "changed" && "bg-secondary/50", !row.right && "opacity-0")}>
                      <Segments segments={row.right} side="right" />
                    </p>
                  </div>
                  <p className={cn("m-0 rounded-md px-2 py-1 sm:hidden", row.kind !== "same" && "bg-secondary/50")}>
                    <Segments segments={unified(row)} side="both" />
                  </p>
                </div>
              )
            })}
          </Fragment>
        ),
      )}
    </div>
  )
}
