"use client"

import { useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore, type CSSProperties } from "react"
import { Extension } from "@tiptap/core"
import type { Node as ProseMirrorNode } from "@tiptap/pm/model"
import { Plugin, PluginKey, type EditorState, type Transaction } from "@tiptap/pm/state"
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view"
import { PageStartStore } from "@/components/page-lines"
import type { EditorPageStart } from "@/lib/page-positions"
import type { PdfDocumentPages } from "@/lib/pdf-layout"
import {
  PAGE_VIEW,
  gapHeights,
  leadInLines,
  leadOutLines,
  pageViewFits,
  pageViewScaleFor,
  paginateFlow,
  pointsToPixels,
  type FlowUnit,
  type SheetLine,
} from "@/lib/page-view"

// Print layout (Page view in the code): the document on sheets of paper, the PDF manuscript's own (lib/page-view.ts). The editor
// stays one continuous document. After each change the page ends are measured from the editor's own
// lines, and a gap (a widget decoration, never part of the document) is put where each page ends, tall
// enough that the next page's text starts at the top of its sheet. The sheets themselves are drawn
// behind the text at fixed places, so nothing a writer types can make a sheet taller or shorter.

// Where a page begins: before a block (`inline` false), or at a line inside a paragraph. A page that
// begins partway through a paragraph has its gap just after the last word of the page before (`pos`):
// the gap floats below that word's line, so it never decides where a line breaks, and typing at the end
// of a page carries on its last line. The spaces after that word hang at the line's end, as any line's
// do. `caretPos` is where a caret goes to be at the top of the page.
interface PageBreakMark {
  pos: number
  inline: boolean
  caretPos: number
}

interface PageViewPluginState {
  marks: PageBreakMark[]
  decorations: DecorationSet
}

const pageViewKey = new PluginKey<PageViewPluginState>("pageView")

// The spaces the PDF collapses (lib/pdf-layout.ts normalizePdfText), drawn with no width while Print
// layout is on: a paragraph's leading spaces, such as a Tab indent, and each space after the first in a
// run. A blank paragraph, which the PDF leaves out, is marked too, and isn't drawn unless the caret is in
// it. Null while Print layout is off.
const spacesKey = new PluginKey<DecorationSet | null>("pageViewSpaces")

const isCollapsibleSpace = (char: string) =>
  char === " " || char === "\t" || char === "\n" || char === "\r" || char === "\f" || char === "\u00a0"

const collapsedSpacesIn = (textblock: ProseMirrorNode, pos: number): Decoration[] => {
  const decorations: Decoration[] = []
  let leading = true
  let afterSpace = false
  let runStart = -1
  const close = (end: number) => {
    if (runStart >= 0 && end > runStart) decorations.push(Decoration.inline(runStart, end, { class: "page-view-collapsed-space" }))
    runStart = -1
  }
  textblock.forEach((child, offset) => {
    const start = pos + 1 + offset
    if (!child.isText || !child.text) {
      close(start)
      leading = false
      afterSpace = false
      return
    }
    const text = child.text
    for (let index = 0; index < text.length; index += 1) {
      const at = start + index
      if (!isCollapsibleSpace(text[index])) {
        close(at)
        leading = false
        afterSpace = false
        continue
      }
      if (leading || afterSpace) {
        if (runStart < 0) runStart = at
      } else {
        close(at)
      }
      afterSpace = true
    }
    close(start + text.length)
  })
  if (leading) decorations.push(Decoration.node(pos, pos + textblock.nodeSize, { class: "page-view-blank" }, { blank: true }))
  return decorations
}

// The decorations of the textblock at `pos` and nothing else, though find also gives its neighbours'.
const decorationsOf = (set: DecorationSet, pos: number, end: number) =>
  set.find(pos, end).filter((decoration) => decoration.from >= pos && decoration.to <= end)

// A blank paragraph the caret is in stays, so there is a line to type on, and so does a document's only one.
const drawnSpaces = (state: EditorState): DecorationSet => {
  const set = spacesKey.getState(state)
  if (!set) return DecorationSet.empty
  if (state.doc.childCount <= 1) return set.remove(set.find(undefined, undefined, (spec) => spec.blank === true))
  const { $head } = state.selection
  if (!$head.parent.isTextblock || $head.depth === 0) return set
  const start = $head.before()
  return set.remove(decorationsOf(set, start, start + $head.parent.nodeSize).filter((decoration) => decoration.spec.blank === true))
}

const collapsedSpaces = (doc: ProseMirrorNode, from: number, to: number): Decoration[] => {
  const decorations: Decoration[] = []
  doc.nodesBetween(from, to, (node, pos) => {
    if (!node.isTextblock) return true
    decorations.push(...collapsedSpacesIn(node, pos))
    return false
  })
  return decorations
}

// Where a transaction changed the document, in the document it produced.
const changedRanges = (transaction: Transaction): Array<[number, number]> => {
  const ranges: Array<[number, number]> = []
  transaction.mapping.maps.forEach((map, index) => {
    const rest = transaction.mapping.slice(index + 1)
    map.forEach((_oldStart, _oldEnd, newStart, newEnd) => {
      ranges.push([rest.map(newStart, -1), rest.map(newEnd, 1)])
    })
  })
  return ranges
}

const gapKey = (index: number, mark: PageBreakMark) => `page-gap-${index}-${mark.inline ? "line" : "block"}`

const sameMarks = (left: PageBreakMark[], right: PageBreakMark[]) =>
  left.length === right.length &&
  left.every((mark, index) => mark.pos === right[index].pos && mark.inline === right[index].inline && mark.caretPos === right[index].caretPos)

export interface PageViewSettings {
  enabled: boolean
  // Pixels per point is 96/72 times this.
  scale: number
  // Where the document falls in the PDF: its first page, how far down that page it begins, and what
  // prints around it. Null while pages are counted, or for a document the compile leaves out.
  pages: PdfDocumentPages | null
}

export interface PageViewSnapshot {
  sheets: number
  // The first sheet's page number, or null when the document has no pages in the PDF.
  firstPage: number | null
  // Points down the last sheet's text where the document's text ends.
  contentEnd: number
}

// The first sheet's text begins this far down, in points: where the PDF begins the document's text.
const leadOf = (pages: PdfDocumentPages | null) =>
  pages && pages.textIncluded ? Math.min(Math.max(pages.startOffset, 0), PAGE_VIEW.textHeight - PAGE_VIEW.lineHeight) : 0

// Measuring is given up after this many rounds in a row that each moved the page ends again without
// the writer changing anything, so a layout that can't settle never loops.
const MAX_SETTLE_ROUNDS = 6

export class PageViewController {
  settings: PageViewSettings = { enabled: false, scale: 1, pages: null }
  readonly starts = new PageStartStore()
  private snapshot: PageViewSnapshot = { sheets: 1, firstPage: null, contentEnd: 0 }
  private listeners = new Set<() => void>()
  private view: EditorView | null = null
  private heights = new Map<string, number>()
  private frame = 0
  private rounds = 0
  private followCaret = false
  private cleanup: (() => void) | null = null
  // Where each measured paragraph's lines begin, by paragraph: a paragraph's lines break the same way
  // wherever it is, until the page's size or type changes.
  private lineStarts = new WeakMap<ProseMirrorNode, Map<number, number>>()

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  getSnapshot = () => this.snapshot

  configure(settings: PageViewSettings) {
    const previous = this.settings
    if (previous.enabled === settings.enabled && previous.scale === settings.scale && previous.pages === settings.pages) return
    this.settings = settings
    this.rounds = 0
    if (previous.scale !== settings.scale || !previous.enabled) this.lineStarts = new WeakMap()
    if (settings.enabled && !previous.enabled && typeof document !== "undefined" && document.fonts?.load) {
      // The page's type must be loaded before lines are measured; measuring again once it is.
      Promise.all([
        document.fonts.load(`400 16px "Ascrivia PDF Text"`),
        document.fonts.load(`700 16px "Ascrivia PDF Heading"`),
        document.fonts.load(`400 16px "Ascrivia PDF Serif"`),
      ])
        .then(() => this.schedule())
        .catch(() => undefined)
    }
    this.schedule()
  }

  attach(view: EditorView) {
    this.cleanup?.()
    this.view = view
    const schedule = () => this.schedule()
    const resize = () => {
      this.rounds = 0
      this.lineStarts = new WeakMap()
      this.schedule()
    }
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(resize)
    observer?.observe(view.dom)
    view.dom.addEventListener("compositionend", schedule)
    document.fonts?.addEventListener?.("loadingdone", resize)
    this.cleanup = () => {
      observer?.disconnect()
      view.dom.removeEventListener("compositionend", schedule)
      document.fonts?.removeEventListener?.("loadingdone", resize)
    }
    this.schedule()
  }

  detach(view: EditorView) {
    if (this.view !== view) return
    this.cleanup?.()
    this.cleanup = null
    this.view = null
    if (this.frame) window.cancelAnimationFrame(this.frame)
    this.frame = 0
  }

  // Each change to the document or its decorations is measured once, just before the next paint.
  update(view: EditorView, previous: EditorState) {
    if (view.state.doc !== previous.doc) this.rounds = 0
    this.schedule()
  }

  // A change the writer made keeps the caret in sight once the page ends move; one from someone else in
  // the room (which doesn't ask to be scrolled to) leaves the view where it is.
  noteChange(transaction: Transaction) {
    if (transaction.docChanged && transaction.scrolledIntoView) this.followCaret = true
  }

  schedule() {
    if (this.frame || typeof window === "undefined") return
    this.frame = window.requestAnimationFrame(() => {
      this.frame = 0
      this.measure()
    })
  }

  gapElement(key: string): HTMLElement {
    const gap = document.createElement("span")
    gap.className = key.endsWith("-line") ? "page-gap page-gap-line" : "page-gap"
    gap.dataset.pageGap = key
    gap.contentEditable = "false"
    gap.setAttribute("aria-hidden", "true")
    gap.style.height = `${this.heights.get(key) ?? 0}px`
    return gap
  }

  private publish(next: PageViewSnapshot) {
    const current = this.snapshot
    if (current.sheets === next.sheets && current.firstPage === next.firstPage && Math.abs(current.contentEnd - next.contentEnd) < 0.25) return
    this.snapshot = next
    this.listeners.forEach((listener) => listener())
  }

  private measure() {
    const view = this.view
    if (!view || (view as EditorView & { isDestroyed?: boolean }).isDestroyed) return
    const state = pageViewKey.getState(view.state)
    if (!state) return

    // The collapsed spaces are drawn first: they change where lines break.
    const spacesOn = spacesKey.getState(view.state) != null
    if (spacesOn !== this.settings.enabled) {
      view.dispatch(view.state.tr.setMeta(spacesKey, this.settings.enabled).setMeta("addToHistory", false))
    }

    if (!this.settings.enabled) {
      if (state.marks.length > 0) view.dispatch(view.state.tr.setMeta(pageViewKey, []).setMeta("addToHistory", false))
      if (this.starts.starts.length > 0) this.starts.replace([])
      this.publish({ sheets: 1, firstPage: null, contentEnd: 0 })
      return
    }

    // Moving gaps under an input method's unfinished text would break it; compositionend measures again.
    if (view.composing) return
    const dom = view.dom as HTMLElement
    // A pane that isn't shown has nothing to measure; showing it resizes the editor, which measures.
    if (!dom.isConnected || dom.getClientRects().length === 0) return

    const result = measurePages(view, this.settings, this.lineStarts)
    if (!result) return
    const { marks, heights, sheets, contentEnd } = result

    const keys = marks.map((mark, index) => gapKey(index, mark))
    this.heights = new Map(keys.map((key, index) => [key, heights[index]]))

    if (!sameMarks(marks, state.marks)) {
      this.rounds += 1
      if (this.rounds > MAX_SETTLE_ROUNDS) {
        console.warn("Page view stopped moving page ends: they would not settle.")
        return
      }
      const transaction = view.state.tr.setMeta(pageViewKey, marks).setMeta("addToHistory", false)
      if (this.followCaret && view.hasFocus()) transaction.scrollIntoView()
      view.dispatch(transaction)
    } else {
      this.rounds = 0
    }
    this.followCaret = false

    // Gaps whose page end stayed put only change height, which needs no new decorations.
    dom.querySelectorAll<HTMLElement>("[data-page-gap]").forEach((gap) => {
      const height = this.heights.get(gap.dataset.pageGap ?? "")
      if (height === undefined) return
      const value = `${height}px`
      if (gap.style.height !== value) gap.style.height = value
    })

    const pages = this.settings.pages
    const firstPage = pages && pages.textIncluded ? pages.startPage : null
    this.publish({ sheets, firstPage, contentEnd })
    if (firstPage === null) {
      if (this.starts.starts.length > 0) this.starts.replace([])
    } else {
      const starts: EditorPageStart[] = marks.map((mark, index) => ({
        page: firstPage + index + 1,
        pos: mark.caretPos,
        blockStart: !mark.inline,
        previousEnd: null,
        afterBreak: false,
      }))
      const current = this.starts.starts
      const same = current.length === starts.length && current.every((start, index) => start.page === starts[index].page && start.pos === starts[index].pos)
      if (!same) this.starts.replace(starts)
    }
  }
}

interface UnitTarget {
  // Where a page that begins with this unit begins: before it, or before the list it opens.
  breakPos: number
  textblock: { pos: number; node: ProseMirrorNode } | null
}

interface MeasuredPages {
  marks: PageBreakMark[]
  heights: number[]
  sheets: number
  contentEnd: number
}

// Measures the editor as it is drawn and works out where its pages end. No gap changes where a line
// breaks (a gap inside a paragraph floats below its line, one between blocks only adds space, and no
// block has a top margin to fold into it), so the document as it would flow with no gaps is the one
// drawn, less the gaps above each point.
const measurePages = (
  view: EditorView,
  settings: PageViewSettings,
  lineStarts: WeakMap<ProseMirrorNode, Map<number, number>>,
): MeasuredPages | null => {
  const dom = view.dom as HTMLElement
  const doc = view.state.doc
  const pt = pointsToPixels(settings.scale)
  const sheet = PAGE_VIEW.height * pt
  const gap = PAGE_VIEW.gap * pt
  const capacity = PAGE_VIEW.textHeight * pt
  const leadPoints = leadOf(settings.pages)
  const lead = leadPoints * pt
  const originTop = dom.getBoundingClientRect().top

  // The gaps drawn now, top to bottom, and where each sits in the flow.
  const gaps = Array.from(dom.querySelectorAll<HTMLElement>("[data-page-gap]"))
    .map((element) => {
      const rect = element.getBoundingClientRect()
      return { top: rect.top - originTop, height: rect.height, flowTop: 0 }
    })
    .sort((left, right) => left.top - right.top)
  // above[i]: the height of the gaps before gap i.
  const above: number[] = [0]
  for (const entry of gaps) {
    const removed = above[above.length - 1]
    entry.flowTop = entry.top - removed
    above.push(removed + entry.height)
  }
  // How many gaps (in order) pass the test, which holds for a first run of them and no others.
  const countWhile = (test: (entry: (typeof gaps)[number]) => boolean) => {
    let low = 0
    let high = gaps.length
    while (low < high) {
      const middle = (low + high) >> 1
      if (test(gaps[middle])) low = middle + 1
      else high = middle
    }
    return low
  }
  const toFlow = (y: number) => y - above[countWhile((entry) => entry.top + entry.height <= y + 0.5)]
  const toDrawn = (flowY: number) => flowY + above[countWhile((entry) => entry.flowTop <= flowY + 0.5)]

  const lineHeights = new Map<string, number>()
  const lineHeightOf = (element: HTMLElement) => {
    const key = element.tagName
    let value = lineHeights.get(key)
    if (value === undefined) {
      value = Number.parseFloat(getComputedStyle(element).lineHeight)
      if (!Number.isFinite(value) || value <= 0) value = PAGE_VIEW.lineHeight * pt
      lineHeights.set(key, value)
    }
    return value
  }

  const units: FlowUnit[] = []
  const targets: UnitTarget[] = []
  let contentBottom = 0
  let lastElement: HTMLElement | null = null

  const visit = (parent: ProseMirrorNode, contentStart: number, inherited: { pos: number; dom: HTMLElement } | null) => {
    parent.forEach((node, offset, index) => {
      const pos = contentStart + offset
      const element = view.nodeDOM(pos)
      // A blank paragraph that isn't drawn takes no room, as in the PDF.
      if (!(element instanceof HTMLElement) || element.getClientRects().length === 0) return
      const breakAt = index === 0 && inherited ? inherited : { pos, dom: element }

      if (!node.isTextblock && !node.isLeaf && node.childCount > 0) {
        visit(node, pos + 1, breakAt)
        return
      }

      const rect = element.getBoundingClientRect()
      const top = toFlow(rect.top - originTop)
      const bottom = toFlow(rect.bottom - originTop)
      const breakTop = breakAt.dom === element ? top : toFlow(breakAt.dom.getBoundingClientRect().top - originTop)

      if (node.type.name === "pageBreak") {
        units.push({ kind: "page-break", top, bottom: top, lineHeight: 0, breakTop })
        targets.push({ breakPos: breakAt.pos, textblock: null })
        return
      }

      units.push({
        kind: node.isTextblock ? "text" : "block",
        top,
        bottom,
        lineHeight: node.isTextblock ? lineHeightOf(element) : 0,
        breakTop,
      })
      targets.push({ breakPos: breakAt.pos, textblock: node.isTextblock ? { pos, node } : null })
      if (bottom >= contentBottom) {
        contentBottom = bottom
        lastElement = element
      }
    })
  }
  visit(doc, 0, null)

  // Where a page that begins partway through a paragraph begins: the first position drawn on that line.
  // coordsAtPos works wherever the line is, on screen or not.
  const lineStart = (target: UnitTarget, unit: FlowUnit, line: number): number | null => {
    const block = target.textblock
    if (!block) return null
    let known = lineStarts.get(block.node)
    const offset = known?.get(line)
    if (offset !== undefined) return block.pos + offset
    const found = findLineStart(block, unit, line)
    if (found === null) return null
    if (!known) {
      known = new Map()
      lineStarts.set(block.node, known)
    }
    known.set(line, found - block.pos)
    return found
  }
  const findLineStart = (block: { pos: number; node: ProseMirrorNode }, unit: FlowUnit, line: number): number | null => {
    const start = block.pos + 1
    const end = block.pos + block.node.nodeSize - 1
    const lineTop = originTop + toDrawn(unit.top + line * unit.lineHeight)
    // Whether the character at `pos` is drawn on that line or after it, measured by the character's own
    // end: a gap drawn at `pos` would otherwise stand in for it.
    const onOrAfter = (pos: number) => {
      const coords = view.coordsAtPos(Math.min(pos + 1, end), -1)
      return (coords.top + coords.bottom) / 2 >= lineTop
    }
    try {
      if (!onOrAfter(end)) return null
      let low = start
      let high = end
      while (low < high) {
        const middle = (low + high) >> 1
        if (onOrAfter(middle)) high = middle
        else low = middle + 1
      }
      return low > start ? low : null
    } catch {
      return null
    }
  }

  // Back from a line's start over the spaces that end the line before it, to its last word.
  const lastWordEnd = (lineStartPos: number, blockStart: number) => {
    let pos = lineStartPos
    while (pos > blockStart && isCollapsibleSpace(doc.textBetween(pos - 1, pos))) pos -= 1
    return pos > blockStart ? pos : lineStartPos
  }

  // A paragraph whose line starts can't be found is kept whole, and the pages are worked out again.
  let breaks = paginateFlow(units, capacity - lead, capacity)
  let marks: PageBreakMark[] = []
  for (let attempt = 0; ; attempt += 1) {
    marks = []
    let unsplittable = -1
    for (const entry of breaks) {
      const target = targets[entry.unit]
      if (entry.line > 0 && target.textblock) {
        const pos = lineStart(target, units[entry.unit], entry.line)
        if (pos !== null) {
          marks.push({ pos: lastWordEnd(pos, target.textblock.pos + 1), inline: true, caretPos: pos })
          continue
        }
        if (attempt < 3) {
          unsplittable = entry.unit
          break
        }
      }
      const caretPos = target.textblock ? target.textblock.pos + 1 : target.breakPos
      marks.push({ pos: target.breakPos, inline: false, caretPos })
    }
    if (unsplittable < 0) break
    units[unsplittable] = { ...units[unsplittable], kind: "block" }
    breaks = paginateFlow(units, capacity - lead, capacity)
  }
  const resolved = breaks.map((entry, index) => (marks[index].inline ? entry : { ...entry, line: 0, flowStart: units[entry.unit].breakTop }))

  const heights = gapHeights(resolved, sheet, gap, lead)
  const sheets = resolved.length + 1

  // Where the text ends on the last sheet, with the space the PDF leaves after a paragraph.
  let trailing = 0
  if (lastElement) {
    const margin = Number.parseFloat(getComputedStyle(lastElement).marginBottom)
    if (Number.isFinite(margin)) trailing = margin
  }
  const lastStart = resolved.length > 0 ? resolved[resolved.length - 1].flowStart : 0
  const endOnSheet = (contentBottom + trailing - lastStart) / pt + (resolved.length === 0 ? leadPoints : 0)

  return { marks, heights, sheets, contentEnd: Math.max(0, endOnSheet) }
}

export const PageView = Extension.create<{ controller: PageViewController | null }>({
  name: "pageView",

  addOptions() {
    return { controller: null }
  },

  addProseMirrorPlugins() {
    const controller = this.options.controller
    if (!controller) return []

    // A gap before a block goes in front of it. A gap inside a paragraph follows the last word of its
    // page, and what is typed there goes in front of the gap, onto that page.
    const build = (doc: ProseMirrorNode, marks: PageBreakMark[]) =>
      DecorationSet.create(
        doc,
        marks.map((mark, index) => {
          const key = gapKey(index, mark)
          return Decoration.widget(mark.pos, () => controller.gapElement(key), { side: mark.inline ? 1 : -1, key, ignoreSelection: true })
        }),
      )

    return [
      new Plugin<PageViewPluginState>({
        key: pageViewKey,
        state: {
          init: () => ({ marks: [], decorations: DecorationSet.empty }),
          apply(transaction, value, _previous, next) {
            controller.noteChange(transaction)
            const marks = transaction.getMeta(pageViewKey) as PageBreakMark[] | undefined
            if (marks) return { marks, decorations: build(next.doc, marks) }
            if (!transaction.docChanged) return value
            // Between measurements the gaps ride along with the text, as the decorations do.
            const mapped: PageBreakMark[] = []
            for (const mark of value.marks) {
              const result = transaction.mapping.mapResult(mark.pos, mark.inline ? 1 : -1)
              if (result.deleted) continue
              const caretPos = Math.max(result.pos, transaction.mapping.map(mark.caretPos, 1))
              mapped.push({ pos: result.pos, inline: mark.inline, caretPos })
            }
            return { marks: mapped, decorations: value.decorations.map(transaction.mapping, transaction.doc) }
          },
        },
        props: {
          decorations: (state) => pageViewKey.getState(state)?.decorations ?? DecorationSet.empty,
        },
        view: (view) => {
          controller.attach(view)
          return {
            update: (updated, previous) => controller.update(updated, previous),
            destroy: () => controller.detach(view),
          }
        },
      }),
      new Plugin<DecorationSet | null>({
        key: spacesKey,
        state: {
          init: () => null,
          apply(transaction, set, _previous, next) {
            const toggle = transaction.getMeta(spacesKey) as boolean | undefined
            if (toggle !== undefined) {
              return toggle ? DecorationSet.create(next.doc, collapsedSpaces(next.doc, 0, next.doc.content.size)) : null
            }
            if (!set || !transaction.docChanged) return set
            // Only the paragraphs the change touched are looked at again.
            let updated = set.map(transaction.mapping, next.doc)
            const size = next.doc.content.size
            for (const [from, to] of changedRanges(transaction)) {
              next.doc.nodesBetween(Math.max(0, Math.min(from, to) - 1), Math.min(size, Math.max(from, to) + 1), (node, pos) => {
                if (!node.isTextblock) return true
                updated = updated.remove(decorationsOf(updated, pos, pos + node.nodeSize)).add(next.doc, collapsedSpacesIn(node, pos))
                return false
              })
            }
            return updated
          },
        },
        props: {
          decorations: drawnSpaces,
        },
      }),
    ]
  },
})

// The scale that fits a sheet in the pane, kept up to date as the pane is resized, and whether a sheet
// fits at all. `container` is the element itself, not a ref: the pane can appear after the editor first
// draws. It is measured before the page is painted, so a pane too narrow for sheets never shows them.
export function usePageViewScale(container: HTMLElement | null, wanted: boolean) {
  const [fit, setFit] = useState({ scale: 1, fits: true })
  useLayoutEffect(() => {
    if (!wanted || !container) return
    const measure = () => {
      const style = getComputedStyle(container)
      const padding = Number.parseFloat(style.paddingLeft) + Number.parseFloat(style.paddingRight)
      // Room for the sheet's shadow on both sides.
      const available = container.clientWidth - (Number.isFinite(padding) ? padding : 0) - 48
      const next = { scale: pageViewScaleFor(available), fits: pageViewFits(available) }
      setFit((current) => (current.scale === next.scale && current.fits === next.fits ? current : next))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(container)
    return () => observer.disconnect()
  }, [container, wanted])
  return fit
}

// The paper's size and the document's place on its first sheet, for the wrapper around the editor.
export function pageViewStyle(scale: number, pages: PdfDocumentPages | null, sheets: number): CSSProperties {
  const pt = pointsToPixels(scale)
  const px = (points: number) => `${points * pt}px`
  return {
    "--pv-pt": `${pt}px`,
    "--pv-lead": px(leadOf(pages)),
    "--pv-sheet-width": px(PAGE_VIEW.width),
    "--pv-sheet-height": px(PAGE_VIEW.height),
    "--pv-first-line": px(PAGE_VIEW.firstLineTop),
    "--pv-margin": px(PAGE_VIEW.marginLeft),
    "--pv-column": px(PAGE_VIEW.column),
    "--pv-body": px(PAGE_VIEW.bodySize),
    "--pv-heading": px(PAGE_VIEW.headingSize),
    "--pv-line": px(PAGE_VIEW.lineHeight),
    "--pv-paragraph-gap": px(PAGE_VIEW.paragraphGap),
    "--pv-heading-gap": px(PAGE_VIEW.headingGap),
    minHeight: px(sheets * (PAGE_VIEW.height + PAGE_VIEW.gap) - PAGE_VIEW.gap),
  } as CSSProperties
}

export function usePageViewSnapshot(controller: PageViewController) {
  return useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot)
}

function SheetText({ lines }: { lines: SheetLine[] }) {
  return (
    <svg className="page-sheet-text" viewBox={`0 0 ${PAGE_VIEW.width} ${PAGE_VIEW.height}`} preserveAspectRatio="none">
      {lines.map((line, index) => (
        <text key={index} x={line.x} y={line.baseline} fontSize={line.size} fontWeight={line.bold ? 700 : 400}>
          {line.text}
        </text>
      ))}
    </svg>
  )
}

// The sheets behind the text, each at its fixed place, with its page number, and on the first and last
// sheets, faintly, what else the PDF prints on them (a chapter's title, the end of the scene before).
export function PageSheets({ snapshot, pages }: { snapshot: PageViewSnapshot; pages: PdfDocumentPages | null }) {
  const included = pages && pages.textIncluded ? pages : null
  const leadIn = useMemo(() => (included ? leadInLines(included.leadIn) : []), [included])
  const leadOut = useMemo(
    () => (included ? leadOutLines(included.leadOut, included.endOffset, snapshot.contentEnd) : []),
    [included, snapshot.contentEnd],
  )

  return (
    <div className="page-sheets" aria-hidden="true" data-page-sheets={snapshot.sheets}>
      {Array.from({ length: snapshot.sheets }, (_, index) => (
        <div
          key={index}
          className="page-sheet"
          style={{ top: `calc(${index * (PAGE_VIEW.height + PAGE_VIEW.gap)} * var(--pv-pt))` }}
          data-page-sheet={snapshot.firstPage === null ? undefined : snapshot.firstPage + index}
        >
          {index === 0 && leadIn.length > 0 ? <SheetText lines={leadIn} /> : null}
          {index === snapshot.sheets - 1 && leadOut.length > 0 ? <SheetText lines={leadOut} /> : null}
          {snapshot.firstPage === null ? null : <span className="page-sheet-number">{snapshot.firstPage + index}</span>}
        </div>
      ))}
    </div>
  )
}
