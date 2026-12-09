// Highlights and bookmarks in the reader (components/e-reader.tsx): finding a mark's words on the page as a
// Range, whatever tags and paragraphs they run across, lighting the highlights with the browser's highlight
// registry (as Listen lights its sentence, so the page itself never changes), and the first words of a page,
// which is what a bookmark finds its page again by, at any text size.

import { pageOf, pageSentences } from "./listen"

const HIGHLIGHT = "reader-marks"
// As in listen.ts: words in different blocks are a space apart.
const BLOCKS = "p, h1, h2, h3, h4, h5, h6, li, blockquote, figcaption, dd, dt, td, th, pre, div, section"
// A bookmark keeps this much of its page's first sentence.
const OPENING = 120

/** Finds quotes on the page: the page's text read once, each run of spaces as one. */
export function quoteFinder(flow: HTMLElement): (quote: string) => Range | null {
  const points: { node: Text; offset: number }[] = []
  let text = ""
  let space = true
  let block: Element | null = null
  const walker = document.createTreeWalker(flow, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    const owner = node.parentElement?.closest(BLOCKS) ?? null
    if (owner !== block && !space) {
      text += " "
      points.push({ node, offset: 0 })
      space = true
    }
    block = owner
    for (let index = 0; index < node.data.length; index += 1) {
      const blank = /\s/.test(node.data[index])
      if (blank && space) continue
      text += blank ? " " : node.data[index]
      space = blank
      points.push({ node, offset: index })
    }
  }
  return (quote) => {
    const needle = quote.replace(/\s+/g, " ").trim()
    const at = needle ? text.indexOf(needle) : -1
    if (at < 0) return null
    const start = points[at]
    const end = points[at + needle.length - 1]
    const range = document.createRange()
    range.setStart(start.node, start.offset)
    range.setEnd(end.node, end.offset + 1)
    return range
  }
}

/** Lights the highlights on the page, or none. Browsers without the highlight registry show them in the list only. */
export function lightMarks(ranges: Range[]) {
  if (typeof CSS === "undefined" || !("highlights" in CSS)) return
  if (ranges.length > 0) CSS.highlights.set(HIGHLIGHT, new Highlight(...ranges))
  else CSS.highlights.delete(HIGHLIGHT)
}

/** The first words of a page: the start of the first sentence that starts on it. */
export function pageOpening(flow: HTMLElement, page: number): string | null {
  const first = pageSentences(flow).find((sentence) => pageOf(sentence.range, flow) >= page)
  return first ? first.text.slice(0, OPENING).trim() : null
}
