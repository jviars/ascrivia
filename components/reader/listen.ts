// Listen in the reader (components/e-reader.tsx): the chapter on the page as sentences to read aloud,
// each a Range over the page's own text, the page each starts on, and the one being read lit with the
// browser's highlight registry, which colors text without changing the page (its search mark and
// comments stay as they are).

import { sentenceSpans } from "@/lib/revision-pass"

export interface PageSentence {
  range: Range
  text: string
}

// Whatever holds a run of text: a sentence never runs from one of these into the next.
const BLOCKS = "p, h1, h2, h3, h4, h5, h6, li, blockquote, figcaption, dd, dt, td, th, pre, div, section"
const HIGHLIGHT = "read-aloud"

/** The chapter's sentences, in order. */
export function pageSentences(flow: HTMLElement): PageSentence[] {
  const sentences: PageSentence[] = []
  let block: Element | null = null
  let nodes: { node: Text; start: number }[] = []
  let text = ""

  // The text node and offset of a character of `text`. An end falls at the end of the node before.
  const point = (offset: number, end: boolean) => {
    const index = nodes.findLastIndex((entry) => (end ? entry.start < offset : entry.start <= offset))
    const entry = nodes[Math.max(0, index)]
    return { node: entry.node, offset: Math.min(entry.node.length, Math.max(0, offset - entry.start)) }
  }

  const finish = () => {
    for (const span of sentenceSpans(text)) {
      const spoken = text.slice(span.from, span.to).replace(/\s+/g, " ").trim()
      if (!spoken) continue
      const start = point(span.from, false)
      const end = point(span.to, true)
      const range = document.createRange()
      range.setStart(start.node, start.offset)
      range.setEnd(end.node, end.offset)
      sentences.push({ range, text: spoken })
    }
    nodes = []
    text = ""
  }

  const walker = document.createTreeWalker(flow, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    const owner = node.parentElement?.closest(BLOCKS) ?? null
    if (owner !== block) {
      finish()
      block = owner
    }
    nodes.push({ node, start: text.length })
    text += node.data
  }
  finish()
  return sentences
}

/** The page a sentence starts on: the flow is one column a page wide per page, as its search mark finds. */
export function pageOf(range: Range, flow: HTMLElement): number {
  const width = Math.max(1, flow.clientWidth)
  const box = range.getClientRects()[0] ?? range.getBoundingClientRect()
  return Math.max(0, Math.floor((box.left - flow.getBoundingClientRect().left) / width))
}

/** Lights the sentence being read, or nothing. Browsers without the highlight registry read it unlit. */
export function lightSentence(range: Range | null) {
  if (typeof CSS === "undefined" || !("highlights" in CSS)) return
  if (range) CSS.highlights.set(HIGHLIGHT, new Highlight(range))
  else CSS.highlights.delete(HIGHLIGHT)
}

/** Where Listen starts on a page: the sentence it stopped at, when that's on this page, or else the page's first. */
export function resumeAt(
  sentences: PageSentence[],
  flow: HTMLElement,
  page: number,
  chapterId: string | undefined,
  spot: { chapterId: string; sentence: number } | null,
): number {
  const stopped = spot && spot.chapterId === chapterId ? sentences[spot.sentence] : undefined
  if (spot && stopped && pageOf(stopped.range, flow) === page) return spot.sentence
  const first = sentences.findIndex((sentence) => pageOf(sentence.range, flow) >= page)
  return first < 0 ? sentences.length : first
}
