// Comparing two versions of a page side by side: paragraphs lined up across the two columns, with the
// words that changed inside a paragraph marked, the way a writer reads a revision. Paragraphs that
// stayed the same line up; ones that changed are paired with the paragraph they grew from when enough
// of their words survive; the rest are new or gone.

import { bookBlocksFromHtml, runsText } from "./book-html"
import { buildInlineDiff, type DiffSegment } from "./snapshot-utils"
import { withoutPendingSuggestions } from "./suggestions"

export type CompareRowKind = "same" | "changed" | "added" | "removed"

export interface CompareRow {
  kind: CompareRowKind
  // What the earlier version said (same, changed, removed) and what the later says (same, changed, added).
  left: DiffSegment[] | null
  right: DiffSegment[] | null
}

export interface CompareResult {
  rows: CompareRow[]
  wordsAdded: number
  wordsRemoved: number
  paragraphsChanged: number
  identical: boolean
}

// A page as paragraphs of plain text, as it reads before any pending suggestions. Scene breaks read as
// one line of their own.
export const paragraphsOf = (html: string): string[] =>
  bookBlocksFromHtml(withoutPendingSuggestions(html || ""))
    .map((block) => (block.kind === "scene-break" ? "* * *" : block.kind === "page-break" ? "" : runsText(block.runs).replace(/\n/g, " ")))
    .filter((text) => text.trim().length > 0)

const WORD = /[\p{L}\p{N}]+(?:['’][\p{L}]+)?/gu
const wordsIn = (text: string) => (text.match(WORD) ?? []).length
const wordSet = (text: string) => new Set((text.toLowerCase().match(WORD) ?? []))

// How much of two paragraphs is the same words, 0 to 1.
const likeness = (left: string, right: string) => {
  const a = wordSet(left)
  const b = wordSet(right)
  if (a.size === 0 || b.size === 0) return 0
  let shared = 0
  for (const word of a) if (b.has(word)) shared += 1
  return (2 * shared) / (a.size + b.size)
}

// Longest common run of identical paragraphs, as pairs of indexes.
const matchParagraphs = (left: string[], right: string[]): [number, number][] => {
  const rows = left.length + 1
  const cols = right.length + 1
  // Very long pages fall back to matching in order, which still finds unchanged stretches.
  if (rows * cols > 4_000_000) {
    const pairs: [number, number][] = []
    const used = new Set<number>()
    let from = 0
    left.forEach((text, index) => {
      for (let at = from; at < right.length; at += 1) {
        if (!used.has(at) && right[at] === text) {
          pairs.push([index, at])
          used.add(at)
          from = at + 1
          break
        }
      }
    })
    return pairs
  }
  const table = Array.from({ length: rows }, () => new Uint32Array(cols))
  for (let i = left.length - 1; i >= 0; i -= 1) {
    for (let j = right.length - 1; j >= 0; j -= 1) {
      table[i][j] = left[i] === right[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1])
    }
  }
  const pairs: [number, number][] = []
  let i = 0
  let j = 0
  while (i < left.length && j < right.length) {
    if (left[i] === right[j]) {
      pairs.push([i, j])
      i += 1
      j += 1
    } else if (table[i + 1][j] >= table[i][j + 1]) {
      i += 1
    } else {
      j += 1
    }
  }
  return pairs
}

const SIMILAR = 0.45

export function comparePages(beforeHtml: string, afterHtml: string): CompareResult {
  const left = paragraphsOf(beforeHtml)
  const right = paragraphsOf(afterHtml)
  const anchors = matchParagraphs(left, right)
  const rows: CompareRow[] = []
  let wordsAdded = 0
  let wordsRemoved = 0

  // Between two unchanged paragraphs: pair what changed, in order, when it's still recognisably the
  // same paragraph; otherwise it was taken out or written new.
  const settleGap = (leftGap: string[], rightGap: string[]) => {
    let rightAt = 0
    for (const before of leftGap) {
      let match = -1
      for (let at = rightAt; at < rightGap.length; at += 1) {
        if (likeness(before, rightGap[at]) >= SIMILAR) {
          match = at
          break
        }
      }
      if (match < 0) {
        rows.push({ kind: "removed", left: [{ type: "delete", text: before }], right: null })
        wordsRemoved += wordsIn(before)
        continue
      }
      for (const added of rightGap.slice(rightAt, match)) {
        rows.push({ kind: "added", left: null, right: [{ type: "insert", text: added }] })
        wordsAdded += wordsIn(added)
      }
      const after = rightGap[match]
      const segments = buildInlineDiff(before, after)
      rows.push({
        kind: "changed",
        left: segments.filter((segment) => segment.type !== "insert"),
        right: segments.filter((segment) => segment.type !== "delete"),
      })
      for (const segment of segments) {
        if (segment.type === "insert") wordsAdded += wordsIn(segment.text)
        if (segment.type === "delete") wordsRemoved += wordsIn(segment.text)
      }
      rightAt = match + 1
    }
    for (const added of rightGap.slice(rightAt)) {
      rows.push({ kind: "added", left: null, right: [{ type: "insert", text: added }] })
      wordsAdded += wordsIn(added)
    }
  }

  let lastLeft = 0
  let lastRight = 0
  for (const [leftIndex, rightIndex] of anchors) {
    settleGap(left.slice(lastLeft, leftIndex), right.slice(lastRight, rightIndex))
    rows.push({ kind: "same", left: [{ type: "equal", text: left[leftIndex] }], right: [{ type: "equal", text: right[rightIndex] }] })
    lastLeft = leftIndex + 1
    lastRight = rightIndex + 1
  }
  settleGap(left.slice(lastLeft), right.slice(lastRight))

  const changedRows = rows.filter((row) => row.kind !== "same").length
  return { rows, wordsAdded, wordsRemoved, paragraphsChanged: changedRows, identical: changedRows === 0 }
}
