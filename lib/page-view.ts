import { HEADING_GAP, LETTER_SPEC, type PdfLine } from "./pdf-layout"

// Print layout (Page view in the code) sets a document on the PDF manuscript's own sheets (LETTER_SPEC in lib/pdf-layout.ts): the
// same paper, margins, type and spacing, so its pages end where the PDF's do. The editor still decides
// where its own lines fall; this file decides where its pages end, from the editor's measured lines.
// Sizes here are in points, the PDF's unit. On screen a point is `pt` pixels, which scales the sheets.

// DejaVu Serif's ascent and descent, as fractions of its size: where a line's baseline sits in its box.
const ASCENT = 0.928
const DESCENT = 0.236

export const PAGE_VIEW = {
  width: LETTER_SPEC.width,
  height: LETTER_SPEC.height,
  marginLeft: LETTER_SPEC.inside,
  // The PDF's text column. Set in the PDF's type with kerning and ligatures off, as pdf-lib sets the
  // manuscript, the browser breaks 1,306 of 1,307 sample lines where the PDF does, at every scale from
  // 0.6 to 1.25 (scripts/phase7-release-check.ts keeps a check on the rules both follow).
  column: LETTER_SPEC.width - LETTER_SPEC.inside - LETTER_SPEC.outside,
  // The PDF puts the first baseline on the top margin, so the first line's box starts a little above it.
  firstLineTop: LETTER_SPEC.top - ((LETTER_SPEC.lineHeight - (ASCENT + DESCENT) * LETTER_SPEC.bodySize) / 2 + ASCENT * LETTER_SPEC.bodySize),
  // A line fits on the page while its box ends within this distance of the first line's top.
  textHeight: LETTER_SPEC.height - LETTER_SPEC.top - LETTER_SPEC.bottom,
  bodySize: LETTER_SPEC.bodySize,
  headingSize: LETTER_SPEC.headingSize,
  lineHeight: LETTER_SPEC.lineHeight,
  paragraphGap: LETTER_SPEC.paragraphGap,
  headingGap: HEADING_GAP,
  // Desk between sheets.
  gap: 18,
} as const

// Pixels per point at a scale (1 = actual size: 96 pixels to the inch).
export const pointsToPixels = (scale: number) => (96 / 72) * scale

// Sheets are shown at actual size where they fit, and shrink to fit a narrower pane down to this scale.
export const MIN_PAGE_VIEW_SCALE = 0.6

export const pageViewScaleFor = (availableWidthPx: number) => {
  const fit = availableWidthPx / (PAGE_VIEW.width * pointsToPixels(1))
  return Math.min(1, Math.max(MIN_PAGE_VIEW_SCALE, Math.floor(fit * 100) / 100))
}

// Whether a sheet fits at all: a pane narrower than a sheet at the smallest scale, such as a phone's,
// shows the document as it is without sheets.
export const pageViewFits = (availableWidthPx: number) => availableWidthPx >= PAGE_VIEW.width * pointsToPixels(MIN_PAGE_VIEW_SCALE)

// What the editor measured, top to bottom, in flow coordinates: pixels down from the top of the
// document's text as if no page gaps were drawn.
export interface FlowUnit {
  // text: a paragraph or heading, which can end a page between its lines. block: anything else, kept
  // whole. page-break: a manual page break, which ends its page.
  kind: "text" | "block" | "page-break"
  top: number
  bottom: number
  // Every line of a text unit is this tall.
  lineHeight: number
  // Where the page begins if this unit starts it: its own top, or the top of a list it opens.
  breakTop: number
}

// A page begins at unit `unit`: before it (line 0), or before its line `line`. `flowStart` is where the
// page's content begins in flow coordinates.
export interface FlowBreak {
  unit: number
  line: number
  flowStart: number
}

// Half a pixel of rounding is forgiven when deciding whether a line fits.
const EPSILON = 0.5

// Ends pages the way the PDF does: a line fits while its box ends within the page's text height, the
// gap after a paragraph never carries over, a manual page break ends its page unless the page is still
// empty, and nothing else (no keeping a heading with what follows), since the PDF doesn't either.
export const paginateFlow = (units: FlowUnit[], firstCapacity: number, capacity: number): FlowBreak[] => {
  const breaks: FlowBreak[] = []
  let pageStart = 0
  let pageEnd = firstCapacity
  let hasContent = false
  let breakPending = false

  const startPage = (unit: number, line: number, flowStart: number) => {
    breaks.push({ unit, line, flowStart })
    pageStart = flowStart
    pageEnd = flowStart + capacity
    hasContent = false
  }

  // A page that can't take even one more line moves on, unless it is already empty and full size:
  // something taller than a page stays where it is rather than leaving blank pages behind it.
  const canMoveOn = () => hasContent || pageEnd - pageStart < capacity - EPSILON

  units.forEach((unit, index) => {
    if (unit.kind === "page-break") {
      if (hasContent) breakPending = true
      return
    }
    if (breakPending) {
      breakPending = false
      startPage(index, 0, unit.breakTop)
    }

    if (unit.kind === "block") {
      if (unit.bottom > pageEnd + EPSILON && canMoveOn()) startPage(index, 0, unit.breakTop)
      hasContent = true
      return
    }

    const lineHeight = Math.max(1, unit.lineHeight)
    const lines = Math.max(1, Math.round((unit.bottom - unit.top) / lineHeight))
    let next = 0
    for (let guard = 0; guard <= lines; guard += 1) {
      // How many of the unit's lines end on this page.
      const fitting = Math.floor((pageEnd + EPSILON - unit.top) / lineHeight)
      if (fitting >= lines) break
      if (fitting <= next) {
        if (next === 0 && canMoveOn()) {
          startPage(index, 0, unit.breakTop)
          continue
        }
        // A line taller than the page: it stays, and the page ends after it.
        const after = next + 1
        if (after >= lines) break
        startPage(index, after, unit.top + after * lineHeight)
        next = after
        hasContent = true
        continue
      }
      startPage(index, fitting, unit.top + fitting * lineHeight)
      next = fitting
      hasContent = true
    }
    hasContent = true
  })

  return breaks
}

// How tall each gap between pages is, in pixels, so every page's text starts at the top of its sheet.
// `lead` is how far down the first sheet the document begins (pixels), and pages are `sheet` pixels
// tall with `gap` pixels of desk between them.
// Heights are whole 64ths of a pixel, the browser's own unit of layout, and rounded as running totals:
// rounded one by one, hundreds of gaps would add up to text that drifts down its later sheets.
export const gapHeights = (breaks: FlowBreak[], sheet: number, gap: number, lead: number): number[] => {
  const pageOffset = (page: number) => (page === 0 ? 0 : page * (sheet + gap) - lead)
  const snap = (value: number) => Math.round(value * 64) / 64
  let wanted = 0
  let given = 0
  return breaks.map((current, index) => {
    const previousStart = index === 0 ? 0 : breaks[index - 1].flowStart
    wanted += pageOffset(index + 1) - pageOffset(index) - (current.flowStart - previousStart)
    const height = Math.max(0, snap(wanted) - given)
    given += height
    return height
  })
}

// The lines the PDF prints above the document on its first page, or below it on its last, placed on
// the sheet: `baseline` is in points down from the top of the sheet.
export interface SheetLine {
  text: string
  x: number
  baseline: number
  size: number
  bold: boolean
}

// A PDF line's box top, in points down from the top of the page's first line.
const offsetOf = (line: PdfLine) => LETTER_SPEC.height - LETTER_SPEC.top - line.y

const toSheetLine = (line: PdfLine, shift: number): SheetLine => ({
  text: line.text,
  x: line.x,
  baseline: LETTER_SPEC.height - line.y + shift,
  size: line.size,
  bold: line.weight === "bold",
})

export const leadInLines = (lines: PdfLine[]): SheetLine[] => lines.filter((line) => line.text).map((line) => toSheetLine(line, 0))

// What follows the document on its last page, moved by however far the document's end on screen
// (`contentEnd`, points down the page's text) is from its end in the PDF (`pdfEnd`). Lines that would
// run past the page's text are left off.
export const leadOutLines = (lines: PdfLine[], pdfEnd: number, contentEnd: number): SheetLine[] => {
  const shift = contentEnd - pdfEnd
  return lines
    .filter((line) => {
      const offset = offsetOf(line) + shift
      return line.text && offset >= 0 && offset + LETTER_SPEC.lineHeight <= PAGE_VIEW.textHeight + EPSILON
    })
    .map((line) => toSheetLine(line, shift))
}
