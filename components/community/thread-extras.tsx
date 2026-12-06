"use client"

// Parts of a thread page beyond the post and its replies: pages attached to it, where readers select
// words to quote.

import { useEffect, useMemo, useRef, useState } from "react"
import { BookOpenText, MessageSquareQuote } from "lucide-react"
import { Button } from "@/components/ui/button"
import { QUOTE_MAX } from "@/lib/community/groups"
import type { ThreadExcerpt } from "@/lib/community/types"
import { sanitizeReaderHtml } from "@/lib/reader-book"

type HighlightRegistry = { set: (name: string, highlight: unknown) => void; delete: (name: string) => void }
type HighlightConstructor = new (...ranges: Range[]) => unknown

// Marks the words replies quoted, with the CSS Custom Highlight API where the browser has it. The
// text's whitespace is read the way quotes were saved: any run of it as one space.
const HIGHLIGHT_STYLE_ID = "excerpt-quotes-style"

const markQuotes = (root: HTMLElement, quotes: string[]) => {
  const registry = (globalThis.CSS as unknown as { highlights?: HighlightRegistry } | undefined)?.highlights
  const HighlightClass = (globalThis as unknown as { Highlight?: HighlightConstructor }).Highlight
  if (!registry || !HighlightClass) return () => {}
  // Added here rather than in globals.css, whose build step doesn't know ::highlight yet.
  if (!document.getElementById(HIGHLIGHT_STYLE_ID)) {
    const style = document.createElement("style")
    style.id = HIGHLIGHT_STYLE_ID
    style.textContent = "::highlight(excerpt-quotes) { background-color: color-mix(in srgb, hsl(var(--primary)) 18%, transparent); }"
    document.head.appendChild(style)
  }
  const positions: { node: Text; offset: number }[] = []
  let text = ""
  let lastSpace = true
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    const value = node.data
    for (let offset = 0; offset < value.length; offset += 1) {
      const space = /\s/.test(value[offset])
      if (space && lastSpace) continue
      text += space ? " " : value[offset]
      positions.push({ node, offset })
      lastSpace = space
    }
  }
  const ranges: Range[] = []
  for (const quote of new Set(quotes)) {
    const start = text.indexOf(quote)
    if (start < 0 || !quote) continue
    const from = positions[start]
    const to = positions[start + quote.length - 1]
    const range = document.createRange()
    range.setStart(from.node, from.offset)
    range.setEnd(to.node, to.offset + 1)
    ranges.push(range)
  }
  registry.set("excerpt-quotes", new HighlightClass(...ranges))
  return () => registry.delete("excerpt-quotes")
}

export function ExcerptReader({ excerpt, quotes, canQuote, onQuote }: { excerpt: ThreadExcerpt; quotes: string[]; canQuote: boolean; onQuote: (quote: string) => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const frameRef = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(excerpt.wordCount < 1500)
  const [selection, setSelection] = useState<{ text: string; top: number; left: number } | null>(null)
  const html = useMemo(() => sanitizeReaderHtml(excerpt.html), [excerpt.html])
  const quotesKey = quotes.join("\u0000")

  useEffect(() => {
    if (!ref.current || !open) return
    return markQuotes(ref.current, quotes)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- quotesKey stands for the quotes
  }, [html, quotesKey, open])

  const readSelection = () => {
    if (!canQuote) return
    const current = window.getSelection()
    const container = ref.current
    const frame = frameRef.current
    if (!current || current.isCollapsed || !container || !frame || !container.contains(current.anchorNode) || !container.contains(current.focusNode)) {
      setSelection(null)
      return
    }
    const text = current.toString().replace(/\s+/g, " ").trim()
    if (text.length < 3) {
      setSelection(null)
      return
    }
    const rect = current.getRangeAt(0).getBoundingClientRect()
    const box = frame.getBoundingClientRect()
    setSelection({ text: text.slice(0, QUOTE_MAX), top: rect.top - box.top - 44, left: Math.min(Math.max(8, rect.left - box.left + rect.width / 2 - 70), box.width - 150) })
  }

  return (
    <section aria-label="Pages attached to this thread" className="mt-4 overflow-hidden rounded-2xl bg-paper text-paper-foreground shadow-[0_0_0_1px_hsl(var(--border))]">
      <div className="flex flex-wrap items-center gap-2 border-b border-border/70 px-4 py-2.5 text-sm">
        <BookOpenText className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate">
          <span className="font-semibold">{excerpt.projectTitle}</span>
          <span className="text-muted-foreground"> · {excerpt.title} · {excerpt.wordCount.toLocaleString()} words</span>
        </span>
        <Button size="sm" variant="ghost" onClick={() => setOpen((value) => !value)} aria-expanded={open}>
          {open ? "Fold away" : "Read the pages"}
        </Button>
      </div>
      {open ? (
        <div ref={frameRef} className="relative">
          {canQuote ? <p className="px-5 pt-3 text-xs text-muted-foreground sm:px-8">Select words to quote them in a reply.</p> : null}
          <div
            ref={ref}
            className="thread-excerpt max-h-[70vh] overflow-y-auto px-5 py-4 sm:px-8"
            onMouseUp={readSelection}
            onKeyUp={readSelection}
            onTouchEnd={() => window.setTimeout(readSelection, 50)}
            // Sanitized by the reader's own rules (lib/reader-book.ts), when attached and again here.
            dangerouslySetInnerHTML={{ __html: html }}
          />
          {selection ? (
            <button
              type="button"
              className="absolute z-10 inline-flex items-center gap-1.5 rounded-full bg-foreground px-3 py-1.5 text-xs font-semibold text-background shadow-lg"
              style={{ top: Math.max(4, selection.top), left: selection.left }}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                onQuote(selection.text)
                setSelection(null)
                window.getSelection()?.removeAllRanges()
              }}
            >
              <MessageSquareQuote className="h-3.5 w-3.5" aria-hidden="true" />
              Quote in a reply
            </button>
          ) : null}
        </div>
      ) : null}
    </section>
  )
}
