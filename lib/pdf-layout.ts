import fontkit from "@pdf-lib/fontkit"
import { PDFDocument, type PDFFont } from "pdf-lib"
import { SECTION_BREAK, type CompileSegment } from "./compile-pipeline"
import { decodeHtmlEntities } from "./snapshot-utils"

// One page layout serves the PDF export, its preview, and the page lines in the editor,
// so all three always agree on where a page ends.

// US Letter in PDF points (72 per inch), with one-inch margins.
export const PDF_PAGE = {
  width: 612,
  height: 792,
  margin: 72,
} as const

export const PDF_PAGE_DESCRIPTION = "US Letter, 1-inch margins"

// A page's geometry and type. The manuscript layout above is LETTER_SPEC; print-ready books (Plus,
// lib/compile-pdf.ts) use a trim size with margins that mirror on facing pages, so the wider inside
// margin is always at the spine.
export interface PdfPageSpec {
  width: number
  height: number
  top: number
  bottom: number
  // On a right-hand (odd) page the inside margin is on the left; mirrored, it moves right on even pages.
  inside: number
  outside: number
  mirrored: boolean
  bodySize: number
  lineHeight: number
  paragraphGap: number
  headingSize: number
  titleSize: number
  // A book: the title on its own right-hand page, and each section that starts a page opens on a
  // right-hand page, leaving the page before it blank when needed.
  book: boolean
}

export const LETTER_SPEC: PdfPageSpec = {
  width: PDF_PAGE.width,
  height: PDF_PAGE.height,
  top: PDF_PAGE.margin,
  bottom: PDF_PAGE.margin,
  inside: PDF_PAGE.margin,
  outside: PDF_PAGE.margin,
  mirrored: false,
  bodySize: 12,
  lineHeight: 16,
  paragraphGap: 8,
  headingSize: 16,
  titleSize: 22,
  book: false,
}

const TITLE_GAP = 18
export const HEADING_GAP = 10
const TEXT_WIDTH = PDF_PAGE.width - PDF_PAGE.margin * 2

export const REGULAR_FONT_FILE = "DejaVuSerif.ttf"
export const BOLD_FONT_FILE = "DejaVuSerif-Bold.ttf"
// Designed books (lib/book-typeset.ts) set italics in DejaVu's own italic faces.
export const ITALIC_FONT_FILE = "DejaVuSerif-Italic.ttf"
export const BOLD_ITALIC_FONT_FILE = "DejaVuSerif-BoldItalic.ttf"

export type PdfFontWeight = "regular" | "bold"

// Blocks the export reads from a document: one per editor paragraph, heading, or page break.
export type PdfBlockKind = "paragraph" | "heading" | "page-break"

export interface PdfBlock {
  kind: PdfBlockKind
  text: string
}

export interface PdfLine {
  text: string
  x: number
  // Baseline, measured up from the bottom of the page as PDF does.
  y: number
  size: number
  weight: PdfFontWeight
}

export interface PdfPage {
  lines: PdfLine[]
}

// A page that begins inside a document's text: its first line starts at `offset` in block `block`.
export interface PdfPageStart {
  page: number
  block: number
  offset: number
}

export interface PdfDocumentPages {
  id: string
  // False when the compile keeps the title but leaves the text out.
  textIncluded: boolean
  // Pages are numbered from 1 across the whole compiled manuscript.
  firstPage: number
  lastPage: number
  blocks: PdfBlock[]
  pageStarts: PdfPageStart[]
  // For Page view in the editor (components/page-view.tsx): where the document's own text begins on
  // its first page and ends on its last, in points down from the top of the page's first line, and what
  // else prints on those two pages, above it and below it. A document that opens with the title printed
  // above it starts where that title is, since its opening line stands in for it.
  startPage: number
  startOffset: number
  endOffset: number
  leadIn: PdfLine[]
  leadOut: PdfLine[]
  // The document's opening line is printed as its title, in the title's place and alignment.
  opensWithTitle: boolean
  titleAlign: "left" | "center"
}

export interface PdfLayout {
  pageCount: number
  // Empty unless the layout was asked to keep its lines.
  pages: PdfPage[]
  documents: Record<string, PdfDocumentPages>
  // Characters the PDF font cannot draw. Export refuses to run while any remain.
  missingCharacters: string[]
}

export interface PdfLayoutSource {
  title: string
  includeSynopsis: boolean
  segments: CompileSegment[]
}

export interface PdfLayoutFonts {
  regular: PDFFont
  bold: PDFFont
  regularBytes: Uint8Array
  boldBytes: Uint8Array
}

const fontBytesCache = new Map<string, Promise<Uint8Array>>()

const readFontFromDisk = async (filename: string): Promise<Uint8Array | null> => {
  try {
    const fs = await import("fs")
    const path = await import("path")
    if (typeof fs.readFileSync !== "function" || typeof fs.existsSync !== "function") return null
    const filePath = path.resolve(process.cwd(), "public/fonts", filename)
    if (!fs.existsSync(filePath)) return null
    return new Uint8Array(fs.readFileSync(filePath))
  } catch {
    return null
  }
}

const readFontFromNetwork = async (filename: string): Promise<Uint8Array> => {
  if (typeof fetch !== "function") {
    throw new Error(`Could not load the PDF font ${filename}.`)
  }
  const response = await fetch(`/fonts/${filename}`)
  if (!response.ok) {
    throw new Error(`Could not load the PDF font ${filename}.`)
  }
  return new Uint8Array(await response.arrayBuffer())
}

// Where the fonts come from: the server reads them from public/fonts on disk (app/api/export/book),
// and the browser fetches them from /fonts/.
export const readPdfFont = (filename: string): Promise<Uint8Array> => {
  const cached = fontBytesCache.get(filename)
  if (cached) return cached

  const loading = (async () =>
    (await readFontFromDisk(filename)) ?? (await readFontFromNetwork(filename)))()
  fontBytesCache.set(filename, loading)
  // A failed download should not stick; the next attempt tries again.
  loading.catch(() => fontBytesCache.delete(filename))
  return loading
}

// The manuscript sets its type without ligatures, as the editor does (ProseMirror turns them off to
// keep the caret where it belongs), so its lines break where the editor's do in Print layout.
const NO_LIGATURES = { liga: false, clig: false, calt: false }

export const embedPdfFonts = async (pdf: PDFDocument, options: { ligatures?: boolean } = {}): Promise<PdfLayoutFonts> => {
  pdf.registerFontkit(fontkit)
  const [regularBytes, boldBytes] = await Promise.all([readPdfFont(REGULAR_FONT_FILE), readPdfFont(BOLD_FONT_FILE)])
  const features = options.ligatures ? undefined : NO_LIGATURES
  const regular = await pdf.embedFont(regularBytes, { subset: true, features })
  const bold = await pdf.embedFont(boldBytes, { subset: true, features })
  return { regular, bold, regularBytes, boldBytes }
}

// The four faces a designed book uses: the manuscript's two, and italic and bold italic.
export interface BookPdfFonts extends PdfLayoutFonts {
  italic: PDFFont
  boldItalic: PDFFont
  italicBytes: Uint8Array
  boldItalicBytes: Uint8Array
}

export const embedBookPdfFonts = async (pdf: PDFDocument): Promise<BookPdfFonts> => {
  // A designed book keeps its ligatures; its pages are typeset on their own (lib/book-typeset.ts).
  const [base, italicBytes, boldItalicBytes] = await Promise.all([
    embedPdfFonts(pdf, { ligatures: true }),
    readPdfFont(ITALIC_FONT_FILE),
    readPdfFont(BOLD_ITALIC_FONT_FILE),
  ])
  const italic = await pdf.embedFont(italicBytes, { subset: true })
  const boldItalic = await pdf.embedFont(boldItalicBytes, { subset: true })
  return { ...base, italic, boldItalic, italicBytes, boldItalicBytes }
}

let measuringBookFonts: Promise<BookPdfFonts> | null = null

// A designed book's fonts for measuring only (the design preview), in a scratch document never saved.
export const loadBookLayoutFonts = (): Promise<BookPdfFonts> => {
  if (!measuringBookFonts) {
    measuringBookFonts = PDFDocument.create().then(embedBookPdfFonts)
    measuringBookFonts.catch(() => {
      measuringBookFonts = null
    })
  }
  return measuringBookFonts
}

let measuringFonts: Promise<PdfLayoutFonts> | null = null

// Fonts for measuring only. They live in a scratch document that is never saved.
export const loadPdfLayoutFonts = (): Promise<PdfLayoutFonts> => {
  if (!measuringFonts) {
    measuringFonts = PDFDocument.create().then(embedPdfFonts)
    measuringFonts.catch(() => {
      measuringFonts = null
    })
  }
  return measuringFonts
}

const BLOCK_MARK = ""
const HEADING_MARK = ""
const PAGE_BREAK_MARK = ""
const LINE_BREAK_MARK = ""

const isLayoutMark = (char: string) => char >= BLOCK_MARK && char <= LINE_BREAK_MARK

const isCollapsibleSpace = (char: string) =>
  char === " " || char === "\t" || char === "\n" || char === "\r" || char === "\f" || char === " "

export interface NormalizedPdfText {
  text: string
  // rawIndex[i] is where normalized character i came from in the raw text.
  rawIndex: number[]
}

// Reads text the way HTML displays it: runs of whitespace become one space, ends are trimmed.
// The editor maps page starts back onto its own text with the same rules.
export function normalizePdfText(raw: string, keepIndex: true): NormalizedPdfText
export function normalizePdfText(raw: string, keepIndex?: false): string
export function normalizePdfText(raw: string, keepIndex = false): string | NormalizedPdfText {
  let text = ""
  const rawIndex: number[] = []
  let spaceAt = -1

  for (let index = 0; index < raw.length; index += 1) {
    const char = raw[index]
    if (isLayoutMark(char)) continue
    if (isCollapsibleSpace(char)) {
      if (text.length > 0 && spaceAt < 0) spaceAt = index
      continue
    }
    if (spaceAt >= 0) {
      text += " "
      if (keepIndex) rawIndex.push(spaceAt)
      spaceAt = -1
    }
    text += char
    if (keepIndex) rawIndex.push(index)
  }

  return keepIndex ? { text, rawIndex } : text
}

const pushBlock = (blocks: PdfBlock[], raw: string, kind: "paragraph" | "heading") => {
  const lines = raw.split(LINE_BREAK_MARK).map((line) => normalizePdfText(line))
  while (lines.length > 0 && !lines[0]) lines.shift()
  while (lines.length > 0 && !lines[lines.length - 1]) lines.pop()
  if (lines.length === 0) return
  blocks.push({ kind, text: lines.join("\n") })
}

// Splits stored document HTML into the blocks the PDF prints. Inline tags vanish without adding
// spaces, so a bookmark or comment that starts mid-word leaves the word whole.
export const pdfBlocksFromHtml = (html: string): PdfBlock[] => {
  if (!html) return []

  const marked = html
    .replace(/[-]/g, "")
    .replace(/<hr\b[^>]*\bpage-break\b[^>]*>/gi, PAGE_BREAK_MARK)
    .replace(/<hr\b[^>]*>/gi, BLOCK_MARK)
    .replace(/<br\b[^>]*>/gi, LINE_BREAK_MARK)
    .replace(/<\/h[1-6]\s*>/gi, HEADING_MARK)
    .replace(/<\/?(?:p|div|li|ul|ol|blockquote|pre|h[1-6]|table|tr|td|th)\b[^>]*>/gi, BLOCK_MARK)
    .replace(/<[^>]*>/g, "")
  const decoded = decodeHtmlEntities(marked)

  const blocks: PdfBlock[] = []
  let chunkStart = 0
  for (let index = 0; index < decoded.length; index += 1) {
    const char = decoded[index]
    if (char !== BLOCK_MARK && char !== HEADING_MARK && char !== PAGE_BREAK_MARK) continue
    pushBlock(blocks, decoded.slice(chunkStart, index), char === HEADING_MARK ? "heading" : "paragraph")
    if (char === PAGE_BREAK_MARK) blocks.push({ kind: "page-break", text: "" })
    chunkStart = index + 1
  }
  pushBlock(blocks, decoded.slice(chunkStart), "paragraph")
  return blocks
}

// Lines carry the offset where they start in their block's text, so a page start can be found again.
export interface WrappedLine {
  text: string
  start: number
}

const CACHE_LIMIT = 50_000
const wordWidths = new Map<string, Map<string, number>>()
const wrappedBlocks = new Map<string, WrappedLine[]>()

const widthCacheFor = (weight: PdfFontWeight, size: number) => {
  const key = `${weight}:${size}`
  let cache = wordWidths.get(key)
  if (!cache) {
    cache = new Map()
    wordWidths.set(key, cache)
  }
  if (cache.size > CACHE_LIMIT) cache.clear()
  return cache
}

// Widths come from the same font program the PDF embeds. PDF places glyphs by their advance
// widths, so a line is exactly as wide as its words plus its spaces.
const measureFor = (fonts: PdfLayoutFonts, weight: PdfFontWeight, size: number) => {
  const font = weight === "bold" ? fonts.bold : fonts.regular
  const cache = widthCacheFor(weight, size)
  return (text: string): number => {
    let width = cache.get(text)
    if (width === undefined) {
      width = font.widthOfTextAtSize(text, size)
      cache.set(text, width)
    }
    return width
  }
}

// Where a line may break inside a word, as browsers decide it (Unicode's line breaking rules), so the
// editor's Page view and the PDF end their lines on the same words.
const QUOTE_MARKS = new Set(['"', "'", "“", "”", "‘", "’", "«", "»", "‹", "›"])
const NO_BREAK_BEFORE = new Set(["-", "‐", "–", "?", "!", "…", ",", ".", ";", ":", ")", "]", "}"])
const BREAK_AFTER = new Set(["-", "‐", "–", "—", "…", "?", "!"])
const EM_DASH = "—"

const canBreakBetween = (before: string, after: string) => {
  // Quote marks hold on to what's on either side of them.
  if (QUOTE_MARKS.has(before) || QUOTE_MARKS.has(after)) return false
  if (before === EM_DASH && after === EM_DASH) return false
  if (NO_BREAK_BEFORE.has(after)) return false
  if (BREAK_AFTER.has(before)) return true
  // An em dash may also start a line.
  return after === EM_DASH && before !== "(" && before !== "["
}

// A word (no spaces) in the pieces a line may end between: after a hyphen or dash, an ellipsis, or a ? or !
// that runs into the next word, and before an em dash.
export const wordPieces = (word: string): string[] => {
  const pieces: string[] = []
  let from = 0
  for (let index = 1; index < word.length; index += 1) {
    if (!canBreakBetween(word[index - 1], word[index])) continue
    pieces.push(word.slice(from, index))
    from = index
  }
  pieces.push(word.slice(from))
  return pieces
}

const wrapLine = (
  text: string,
  base: number,
  measure: (text: string) => number,
  maxWidth: number,
  lines: WrappedLine[],
) => {
  if (!text) {
    lines.push({ text: "", start: base })
    return
  }

  const spaceWidth = measure(" ")
  let current = ""
  let currentWidth = 0
  let currentStart = base
  let wordStart = base

  for (const word of text.split(" ")) {
    const start = wordStart
    wordStart += word.length + 1
    let pieceStart = start

    wordPieces(word).forEach((piece, index) => {
      const at = pieceStart
      pieceStart += piece.length
      const pieceWidth = measure(piece)

      if (current) {
        // The first piece of a word follows a space; the rest join the piece before them.
        const nextWidth = currentWidth + (index === 0 ? spaceWidth : 0) + pieceWidth
        if (nextWidth <= maxWidth) {
          current = index === 0 ? `${current} ${piece}` : `${current}${piece}`
          currentWidth = nextWidth
          return
        }
        lines.push({ text: current, start: currentStart })
        current = ""
      }

      if (pieceWidth <= maxWidth) {
        current = piece
        currentWidth = pieceWidth
        currentStart = at
        return
      }

      // A word wider than the line is cut wherever it runs out of room, and what's left of it
      // starts the next line, which the following words may share.
      let remaining = piece
      let cutStart = at
      while (remaining.length > 0) {
        let cut = remaining.length
        while (cut > 1 && measure(remaining.slice(0, cut)) > maxWidth) {
          cut -= 1
        }
        if (cut === remaining.length) {
          current = remaining
          currentWidth = measure(remaining)
          currentStart = cutStart
          break
        }
        lines.push({ text: remaining.slice(0, cut), start: cutStart })
        remaining = remaining.slice(cut)
        cutStart += cut
      }
    })
  }

  if (current) lines.push({ text: current, start: currentStart })
}

export const wrapPdfText = (
  fonts: PdfLayoutFonts,
  text: string,
  weight: PdfFontWeight,
  size: number,
  maxWidth = TEXT_WIDTH,
): WrappedLine[] => {
  if (!text) return []
  const key = `${weight}|${size}|${maxWidth}|${text}`
  const cached = wrappedBlocks.get(key)
  if (cached) return cached

  const measure = measureFor(fonts, weight, size)
  const lines: WrappedLine[] = []
  let base = 0
  for (const line of text.split("\n")) {
    wrapLine(line, base, measure, maxWidth, lines)
    base += line.length + 1
  }

  if (wrappedBlocks.size > CACHE_LIMIT) wrappedBlocks.clear()
  wrappedBlocks.set(key, lines)
  return lines
}

const parsedFonts = new Map<string, ReturnType<typeof fontkit.create>>()

const coverageFor = (filename: string, bytes: Uint8Array) => {
  let font = parsedFonts.get(filename)
  if (!font) {
    font = fontkit.create(bytes)
    parsedFonts.set(filename, font)
  }
  const parsed = font
  const known = new Map<string, boolean>()
  return (char: string): boolean => {
    let covered = known.get(char)
    if (covered === undefined) {
      const codePoint = char.codePointAt(0)
      const glyph = codePoint === undefined ? null : parsed.glyphForCodePoint(codePoint)
      covered = Boolean(glyph && glyph.id !== 0)
      known.set(char, covered)
    }
    return covered
  }
}

// Which characters each of a designed book's faces can draw, checked before export.
export const bookFontCoverage = (fonts: BookPdfFonts) => ({
  regular: coverageFor(REGULAR_FONT_FILE, fonts.regularBytes),
  bold: coverageFor(BOLD_FONT_FILE, fonts.boldBytes),
  italic: coverageFor(ITALIC_FONT_FILE, fonts.italicBytes),
  boldItalic: coverageFor(BOLD_ITALIC_FONT_FILE, fonts.boldItalicBytes),
})

// Documents parsed from HTML stay cached until their HTML changes.
const documentBlocks = new Map<string, { html: string; blocks: PdfBlock[] }>()

const blocksForSegment = (segment: CompileSegment): PdfBlock[] => {
  const html = segment.html || ""
  const cached = documentBlocks.get(segment.id)
  if (cached && cached.html === html) return cached.blocks
  const blocks = pdfBlocksFromHtml(html)
  documentBlocks.set(segment.id, { html, blocks })
  return blocks
}

interface LayoutOptions {
  keepLines?: boolean
  checkGlyphs?: boolean
  // LETTER_SPEC unless given.
  page?: PdfPageSpec
}

// Where the text starts on a page, from the left edge: mirrored books keep the inside margin at the spine.
export const leftMarginOf = (spec: PdfPageSpec, pageNumber: number) => (spec.mirrored && pageNumber % 2 === 0 ? spec.outside : spec.inside)

export const layoutPdf = (source: PdfLayoutSource, fonts: PdfLayoutFonts, options: LayoutOptions = {}): PdfLayout => {
  const spec = options.page ?? LETTER_SPEC
  const textWidth = spec.width - spec.inside - spec.outside
  const topBaseline = spec.height - spec.top
  const keepLines = options.keepLines === true
  const pages: PdfPage[] = []
  const documents: Record<string, PdfDocumentPages> = {}
  const missing = new Set<string>()
  const covers = options.checkGlyphs
    ? {
        regular: coverageFor(REGULAR_FONT_FILE, fonts.regularBytes),
        bold: coverageFor(BOLD_FONT_FILE, fonts.boldBytes),
      }
    : null

  let pageCount = 0
  let page: PdfPage = { lines: [] }
  let cursorY = topBaseline
  let linesOnPage = 0
  let pendingBreak = false
  let current: PdfDocumentPages | null = null
  // The lines on the page being filled, for a document's lead-in and lead-out in Page view.
  let pageLines: PdfLine[] = []
  // Runs once, for the next line placed, after that line has moved to a new page if it had to.
  let onNextLine: ((page: number, offset: number) => void) | null = null
  // The last title printed since any text: a document whose opening line repeats it starts there.
  const titleStart: { current: { page: number; offset: number; leadIn: PdfLine[] } | null } = { current: null }
  // The document whose last page is being filled; what follows it on that page is its lead-out.
  let leadOutOf: PdfDocumentPages | null = null

  const newPage = () => {
    page = { lines: [] }
    if (keepLines) pages.push(page)
    pageCount += 1
    cursorY = topBaseline
    linesOnPage = 0
    pageLines = []
  }

  // A book's sections open on a right-hand page.
  const toRightHandPage = () => {
    if (spec.book && pageCount % 2 === 0) newPage()
  }

  const placeLine = (
    line: WrappedLine,
    weight: PdfFontWeight,
    size: number,
    align: "left" | "center",
    block?: number,
  ) => {
    if (pendingBreak) {
      pendingBreak = false
      if (linesOnPage > 0) newPage()
    }
    if (cursorY - spec.lineHeight < spec.bottom) newPage()

    if (onNextLine) {
      const run = onNextLine
      onNextLine = null
      run(pageCount, topBaseline - cursorY)
    }

    if (current && block !== undefined) {
      if (current.firstPage === 0) current.firstPage = pageCount
      if (linesOnPage === 0) current.pageStarts.push({ page: pageCount, block, offset: line.start })
      current.lastPage = pageCount
    }

    if (covers) {
      const covered = covers[weight]
      for (const char of line.text) {
        if (char.trim() && !covered(char)) missing.add(char)
      }
    }

    if (line.text) {
      const left = leftMarginOf(spec, pageCount)
      const x = align === "center" ? Math.max(left, left + (textWidth - measureFor(fonts, weight, size)(line.text)) / 2) : left
      const placed: PdfLine = { text: line.text, x, y: cursorY, size, weight }
      pageLines.push(placed)
      if (keepLines) page.lines.push(placed)
      if (leadOutOf) {
        if (leadOutOf.lastPage === pageCount) leadOutOf.leadOut.push(placed)
        else leadOutOf = null
      }
    }

    linesOnPage += 1
    cursorY -= spec.lineHeight
  }

  const placeText = (
    text: string,
    weight: PdfFontWeight,
    size: number,
    gapAfter: number,
    align: "left" | "center" = "left",
    block?: number,
  ) => {
    for (const line of wrapPdfText(fonts, text, weight, size, textWidth)) {
      placeLine(line, weight, size, align, block)
    }
    cursorY -= gapAfter
  }

  newPage()
  if (spec.book) {
    // The title alone on the first right-hand page, a third of the way down, then a blank left-hand page.
    cursorY = spec.height * 0.66
    placeText(normalizePdfText(source.title), "bold", spec.titleSize, TITLE_GAP, "center")
    newPage()
    newPage()
  } else {
    placeText(normalizePdfText(source.title), "bold", spec.titleSize, TITLE_GAP)
  }

  for (const segment of source.segments) {
    // A section that starts on a new page absorbs a page break left at the end of the one before.
    if (segment.breakBefore === "page-break") {
      pendingBreak = false
      if (!spec.book || linesOnPage > 0) newPage()
      toRightHandPage()
    }

    // A line between sections prints as a scene break, unless a page break already separates them.
    if (segment.breakBefore === "line" && !pendingBreak) {
      placeText(SECTION_BREAK, "regular", spec.bodySize, spec.paragraphGap, "center")
    }

    if (segment.displayTitle) {
      onNextLine = (page, offset) => {
        titleStart.current = { page, offset, leadIn: pageLines.slice() }
      }
      placeText(normalizePdfText(segment.displayTitle), "bold", spec.headingSize, HEADING_GAP, segment.titleAlign)
    }

    if (segment.kind !== "document") continue

    if (source.includeSynopsis && segment.synopsis) {
      placeText(normalizePdfText(segment.synopsis), "regular", spec.bodySize, HEADING_GAP)
    }

    const blocks = segment.includeText ? blocksForSegment(segment) : []
    const entry: PdfDocumentPages = {
      id: segment.id,
      textIncluded: segment.includeText,
      firstPage: 0,
      lastPage: 0,
      blocks,
      pageStarts: [],
      startPage: 0,
      startOffset: 0,
      endOffset: 0,
      leadIn: [],
      leadOut: [],
      opensWithTitle: false,
      titleAlign: segment.titleAlign === "center" ? "center" : "left",
    }
    documents[segment.id] = entry
    current = entry

    const markStart = (page: number, offset: number, leadIn: PdfLine[]) => {
      entry.startPage = page
      entry.startOffset = offset
      entry.leadIn = leadIn
    }
    const title = titleStart.current
    if (segment.opensWithTitle && title) {
      entry.opensWithTitle = true
      markStart(title.page, title.offset, title.leadIn)
    } else {
      onNextLine = (page, offset) => markStart(page, offset, pageLines.slice())
    }

    // An opening line that repeats the heading above it stays in `blocks`, so page starts still line up
    // with the editor's text, but it isn't printed.
    const skipped = segment.opensWithTitle && blocks[0]?.kind !== "page-break" ? 0 : -1
    let placedText = false
    blocks.forEach((block, index) => {
      if (index === skipped) return
      if (block.kind === "page-break") {
        // A break ends the page it is on. It waits for the next line, so it never leaves a blank page.
        if (linesOnPage > 0) pendingBreak = true
        return
      }
      placedText = true
      if (block.kind === "heading") {
        placeText(block.text, "bold", spec.headingSize, HEADING_GAP, "left", index)
      } else {
        placeText(block.text, "regular", spec.bodySize, spec.paragraphGap, "left", index)
      }
    })

    current = null
    if (onNextLine) {
      // Nothing printed: the document starts where its first line would have gone.
      onNextLine = null
      const fits = cursorY - spec.lineHeight >= spec.bottom && !(pendingBreak && linesOnPage > 0)
      markStart(fits ? pageCount : pageCount + 1, fits ? topBaseline - cursorY : 0, fits ? pageLines.slice() : [])
    }
    if (entry.firstPage === 0) {
      entry.firstPage = pageCount
      entry.lastPage = pageCount
    }
    if (segment.includeText && !placedText) cursorY -= spec.paragraphGap
    entry.endOffset = entry.startPage > pageCount ? entry.startOffset : Math.max(entry.startOffset, topBaseline - cursorY)
    leadOutOf = entry
    if (placedText) titleStart.current = null
  }

  return {
    pageCount,
    pages,
    documents,
    missingCharacters: Array.from(missing),
  }
}

export const missingCharactersMessage = (characters: string[]): string =>
  `PDF export cannot preserve these characters: ${characters.slice(0, 12).join(" ")}`
