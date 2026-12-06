// Typesets a designed book for print: the pages a print-ready PDF draws and the design preview shows,
// from the compiled sections and the project's book design (lib/book-design.ts).
//
// A book here is laid out the way a printed novel is: a title page with the copyright on its back, a
// dedication and epigraph on right-hand pages, contents, then each chapter opening a third of the way
// down a fresh page under its chapter line, with a drop cap and the first words in small capitals.
// Paragraphs are indented (or spaced) and justified, scenes are parted by an ornament, a paragraph
// never leaves a single line alone at the foot or head of a page, and running heads carry the author
// over left-hand pages and the title over right-hand ones. Acknowledgments, About the author and Also
// by follow the story.
//
// The output is a list of drawing operations per page, in PDF points with y measured up from the foot
// of the page, which lib/compile-book-pdf.ts draws with pdf-lib and the preview draws as SVG, in
// DejaVu Serif's four faces: regular, bold, italic and bold italic.

import type { PDFFont } from "pdf-lib"
import {
  alsoByTitles,
  chapterLabel,
  copyrightLines,
  isBareChapterTitle,
  type BookDesign,
  type OrnamentId,
} from "./book-design"
import { bookBlocksFromHtml, runsText, smartenRuns, smartenText, type BookAlign, type BookBlock, type BookRun } from "./book-html"
import { segmentText, type CompileSegment } from "./compile-pipeline"
import type { PdfPageSpec } from "./pdf-layout"

export type BookFontId = "regular" | "bold" | "italic" | "boldItalic"

export const faceOf = (bold: boolean, italic: boolean): BookFontId => (bold ? (italic ? "boldItalic" : "bold") : italic ? "italic" : "regular")
export const isItalicFace = (font: BookFontId) => font === "italic" || font === "boldItalic"
export const isBoldFace = (font: BookFontId) => font === "bold" || font === "boldItalic"

export type BookOp =
  | { kind: "text"; text: string; x: number; y: number; size: number; font: BookFontId }
  | { kind: "ornament"; ornament: Exclude<OrnamentId, "space">; cx: number; cy: number; height: number }
  | { kind: "rule"; x1: number; x2: number; y: number; thickness: number }

export type BookPageRole = "front" | "opening" | "body" | "blank"

export interface BookPage {
  number: number
  role: BookPageRole
  ops: BookOp[]
  // Running head over the page, and its number at the foot.
  head: boolean
  folio: boolean
}

export interface BookContentsEntry {
  id: string
  title: string
  page: number
  depth: number
}

export interface BookLayout {
  pages: BookPage[]
  contents: BookContentsEntry[]
  // Where the contents page is, if the book has one.
  contentsPage: number | null
  missingCharacters: string[]
}

export interface BookTypesetInput {
  title: string
  author: string
  design: BookDesign
  segments: CompileSegment[]
  includeSynopsis: boolean
}

export interface BookTypesetFonts {
  regular: PDFFont
  bold: PDFFont
  italic: PDFFont
  boldItalic: PDFFont
  // Whether a face can draw a character. Without it nothing is checked.
  covers?: Record<BookFontId, (char: string) => boolean>
}

// DejaVu Serif's capital height, as a share of the type size, for sizing drop caps.
const CAP_HEIGHT = 0.729
const DROP_LINES = 3
const SMALL_CAPS = 0.8
const LEAD_IN_WORDS = 3

/* ---------- measuring ------------------------------------------------------ */

const widthCache = new Map<string, number>()

const measurer = (fonts: BookTypesetFonts) => (text: string, font: BookFontId, size: number): number => {
  const key = `${font}\u0000${size}\u0000${text}`
  let width = widthCache.get(key)
  if (width === undefined) {
    width = fonts[font].widthOfTextAtSize(text, size)
    if (widthCache.size > 80_000) widthCache.clear()
    widthCache.set(key, width)
  }
  return width
}

interface Frag {
  text: string
  font: BookFontId
  size: number
}

interface Word {
  frags: Frag[]
  width: number
  // A hard line break comes after this word.
  breakAfter: boolean
}

interface Line {
  words: Word[]
  width: number
  // The paragraph's last line, or one ended by a hard break: not stretched when justifying.
  last: boolean
}

/* ---------- the book's structure ------------------------------------------ */

type StoryItem =
  | { kind: "part"; id: string; title: string }
  | { kind: "chapter"; id: string; number: number; label: string; title: string }
  | { kind: "matter"; id: string; title: string; blocks: BookBlock[]; contents: boolean }
  | { kind: "text"; id: string; title: string; blocks: BookBlock[]; synopsis: string }

const textBlocks = (segment: CompileSegment): BookBlock[] => (segment.includeText ? bookBlocksFromHtml(segmentText(segment)) : [])

const paragraphOf = (text: string, italic = false): BookBlock => ({ kind: "paragraph", runs: [{ text, bold: false, italic }], align: null })

// Front matter from the binder, the story, and back matter from the binder, in reading order.
const structure = (input: BookTypesetInput) => {
  const front: StoryItem[] = []
  const story: StoryItem[] = []
  const back: StoryItem[] = []
  const { segments, design } = input
  let chapterNumber = 0

  // A chapter whose own chapters follow it, deeper in the binder, is a part.
  const isPart = (index: number) => {
    const level = segments[index].level
    for (let next = index + 1; next < segments.length; next += 1) {
      const segment = segments[next]
      if (segment.sectionType !== "chapter") continue
      return segment.level > level
    }
    return false
  }

  segments.forEach((segment, index) => {
    const type = segment.sectionType
    const blocks = segment.kind === "document" ? textBlocks(segment) : []
    const synopsis = input.includeSynopsis && segment.kind === "document" ? segment.synopsis?.trim() ?? "" : ""
    if (type === "front-matter" || type === "back-matter") {
      // A folder of front or back matter only gathers its pages.
      if (segment.kind === "folder") return
      const target = type === "front-matter" ? front : back
      target.push({ kind: "matter", id: segment.id, title: segment.includeTitle ? segment.title : "", blocks, contents: type === "back-matter" })
      return
    }
    if (type === "chapter") {
      if (segment.kind === "folder" && isPart(index)) {
        story.push({ kind: "part", id: segment.id, title: segment.title })
        return
      }
      chapterNumber += 1
      const label = chapterLabel(design.chapterNumbering, chapterNumber)
      const title = segment.includeTitle && !(label && isBareChapterTitle(segment.title)) ? segment.title : ""
      story.push({ kind: "chapter", id: segment.id, number: chapterNumber, label, title })
      if (segment.kind === "document" && (blocks.length > 0 || synopsis)) story.push({ kind: "text", id: segment.id, title: "", blocks, synopsis })
      return
    }
    if (segment.kind === "folder") return
    if (blocks.length === 0 && !synopsis) return
    // displayTitle is empty when the heading above already says it.
    story.push({ kind: "text", id: segment.id, title: design.sceneTitles ? segment.displayTitle : "", blocks, synopsis })
  })

  return { front, story, back }
}

/* ---------- typesetting ---------------------------------------------------- */

export function typesetBook(
  input: BookTypesetInput,
  fonts: BookTypesetFonts,
  spec: PdfPageSpec,
  // Each contents entry's page from an earlier pass, so the contents can say where things start.
  knownPages: Map<string, number> = new Map(),
): BookLayout {
  const { design } = input
  const measure = measurer(fonts)
  const size = spec.bodySize
  const leading = spec.lineHeight
  const indent = Math.round(size * 1.5)
  const textWidth = spec.width - spec.inside - spec.outside
  const textTop = spec.height - spec.top
  const firstBaseline = textTop - size * 0.8
  const lowestBaseline = spec.bottom + size * 0.25
  const smart = (runs: BookRun[]) => (design.smartPunctuation ? smartenRuns(runs) : runs)
  const smartText = (text: string) => (design.smartPunctuation ? smartenText(text) : text)
  const author = input.author.trim()
  const missing = new Set<string>()
  const contents: BookContentsEntry[] = []

  const pages: BookPage[] = []
  let page: BookPage = { number: 0, role: "blank", ops: [], head: false, folio: false }
  let cursor = firstBaseline
  let linesOnPage = 0

  const leftOf = (pageNumber: number) => (spec.mirrored && pageNumber % 2 === 0 ? spec.outside : spec.inside)
  const left = () => leftOf(page.number)

  const newPage = (role: BookPageRole) => {
    page = { number: pages.length + 1, role, ops: [], head: role === "body", folio: role === "body" || role === "opening" }
    pages.push(page)
    cursor = firstBaseline
    linesOnPage = 0
  }

  // The next page is a right-hand (odd) one, with a blank page before it if needed.
  const newRectoPage = (role: BookPageRole) => {
    if (pages.length % 2 === 1) newPage("blank")
    newPage(role)
  }

  const check = (text: string, font: BookFontId) => {
    if (!fonts.covers) return
    const covered = fonts.covers[font]
    for (const char of text) if (char.trim() && !covered(char)) missing.add(char)
  }

  const drawText = (text: string, x: number, y: number, fontSize: number, font: BookFontId) => {
    if (!text) return
    check(text, font)
    page.ops.push({ kind: "text", text, x, y, size: fontSize, font })
  }

  // Letter-spaced capitals and the like: drawn a letter at a time.
  const spacedWidth = (text: string, fontSize: number, font: BookFontId, tracking: number) =>
    Array.from(text).reduce((total, char) => total + measure(char, font, fontSize), 0) + tracking * Math.max(0, Array.from(text).length - 1)

  const drawSpaced = (text: string, y: number, fontSize: number, font: BookFontId, tracking: number, align: "center" | "left" = "center") => {
    const width = spacedWidth(text, fontSize, font, tracking)
    let x = align === "center" ? left() + (textWidth - width) / 2 : left()
    for (const char of text) {
      if (char !== " ") drawText(char, x, y, fontSize, font)
      x += measure(char, font, fontSize) + tracking
    }
  }

  // Words of plain text wrapped to a width, for titles and other display lines.
  const wrapPlain = (text: string, fontSize: number, font: BookFontId, width: number): string[] => {
    const lines: string[] = []
    let current = ""
    for (const word of text.split(/\s+/).filter(Boolean)) {
      const candidate = current ? `${current} ${word}` : word
      if (current && measure(candidate, font, fontSize) > width) {
        lines.push(current)
        current = word
      } else {
        current = candidate
      }
    }
    if (current) lines.push(current)
    return lines
  }

  const drawCenteredLines = (text: string, y: number, fontSize: number, font: BookFontId, lineGap: number, width = textWidth * 0.85) => {
    let baseline = y
    for (const line of wrapPlain(text, fontSize, font, width)) {
      drawText(line, left() + (textWidth - measure(line, font, fontSize)) / 2, baseline, fontSize, font)
      baseline -= lineGap
    }
    return baseline
  }

  const ornamentAt = (cy: number, height: number) => {
    if (design.ornament === "space") return
    page.ops.push({ kind: "ornament", ornament: design.ornament, cx: left() + textWidth / 2, cy, height })
  }

  /* ---- paragraphs ---- */

  const toWords = (runs: BookRun[], fontSize: number, options: { leadIn: boolean; bold?: boolean }): Word[] => {
    const words: Word[] = []
    let current: Word = { frags: [], width: 0, breakAfter: false }
    const push = () => {
      if (current.frags.length > 0) {
        // Italic correction: italic letters lean into the space after them, so it opens a little.
        if (isItalicFace(current.frags[current.frags.length - 1].font)) current.width += fontSize * 0.04
        words.push(current)
      }
      current = { frags: [], width: 0, breakAfter: false }
    }
    for (const run of runs) {
      const font = faceOf(Boolean(run.bold || options.bold), run.italic)
      const pieces = run.text.split(/( |\n)/)
      for (const piece of pieces) {
        if (piece === " ") {
          push()
          continue
        }
        if (piece === "\n") {
          if (current.frags.length === 0 && words.length > 0) words[words.length - 1].breakAfter = true
          else {
            current.breakAfter = true
            push()
          }
          continue
        }
        if (!piece) continue
        const smallCaps = options.leadIn && words.length < LEAD_IN_WORDS
        const text = smallCaps ? piece.toUpperCase() : piece
        const fragSize = smallCaps ? fontSize * SMALL_CAPS : fontSize
        const width = measure(text, font, fragSize)
        current.frags.push({ text, font, size: fragSize })
        current.width += width
      }
    }
    push()
    return words
  }

  const breakLines = (words: Word[], widthFor: (line: number) => number, spaceWidth: number): Line[] => {
    const lines: Line[] = []
    let current: Word[] = []
    let width = 0
    const finish = (last: boolean) => {
      lines.push({ words: current, width, last })
      current = []
      width = 0
    }
    for (const word of words) {
      const available = widthFor(lines.length)
      const added = current.length > 0 ? width + spaceWidth + word.width : word.width
      if (current.length > 0 && added > available) finish(false)
      // A word wider than any line is let run on; it's rare enough not to cut.
      width = current.length > 0 ? width + spaceWidth + word.width : word.width
      current.push(word)
      if (word.breakAfter) finish(true)
    }
    if (current.length > 0) finish(true)
    else if (lines.length > 0) lines[lines.length - 1].last = true
    return lines
  }

  interface ParagraphOptions {
    fontSize?: number
    lineHeight?: number
    firstIndent?: number
    inset?: number
    align?: BookAlign | null
    dropCap?: boolean
    leadIn?: boolean
    bold?: boolean
    italic?: boolean
    spaceAfter?: number
    // Lines that must share a page with this paragraph's first lines (a heading keeps with its text).
    keepLines?: number
  }

  const roomLines = () => Math.max(0, Math.floor((cursor - lowestBaseline) / leading) + 1)

  const setParagraph = (rawRuns: BookRun[], options: ParagraphOptions = {}) => {
    const fontSize = options.fontSize ?? size
    const lineHeight = options.lineHeight ?? leading
    const inset = options.inset ?? 0
    const align: BookAlign = options.align ?? (design.justify ? "justify" : "left")
    let runs = smart(rawRuns.map((run) => (options.italic ? { ...run, italic: true } : run)))

    // The drop cap: the first letter, with any opening quote before it.
    let drop: { text: string; size: number; width: number; font: BookFontId } | null = null
    if (options.dropCap && runs.length > 0) {
      const first = runs[0]
      const match = /^([“‘"'(]*)([\p{L}\p{N}])/u.exec(first.text)
      if (match) {
        const dropSize = (DROP_LINES - 1) * lineHeight / CAP_HEIGHT + fontSize
        const text = match[0]
        const font = first.italic ? "italic" : "regular"
        drop = { text, size: dropSize, width: measure(text, font, dropSize) + fontSize * 0.3, font }
        runs = [{ ...first, text: first.text.slice(text.length) }, ...runs.slice(1)].filter((run) => run.text)
      }
    }

    const words = toWords(runs, fontSize, { leadIn: Boolean(options.leadIn), bold: options.bold })
    if (words.length === 0 && !drop) return
    const spaceWidth = measure(" ", "regular", fontSize)
    const firstIndent = drop ? 0 : options.firstIndent ?? 0
    const widthFor = (line: number) => textWidth - inset * 2 - (line === 0 ? firstIndent : 0) - (drop && line < DROP_LINES ? drop.width : 0)
    const lines = breakLines(words, widthFor, spaceWidth)

    // Keep the drop cap's lines together; never leave one line of a paragraph alone at a page's foot
    // or carry one line alone to the next page.
    const need = Math.max(drop ? DROP_LINES : Math.min(2, lines.length), options.keepLines ?? 0)
    if (linesOnPage > 0 && roomLines() < need) newPage("body")

    let index = 0
    let firstLineBaseline = cursor
    while (index < lines.length) {
      let room = roomLines()
      if (room <= 0) {
        newPage("body")
        room = roomLines()
      }
      const remaining = lines.length - index
      // A widow: one line would carry over. Carry two instead, when that leaves two behind.
      let take = Math.min(room, remaining)
      if (remaining - take === 1 && take >= 3) take -= 1
      for (let at = 0; at < take; at += 1) {
        const lineIndex = index + at
        const line = lines[lineIndex]
        if (lineIndex === 0) firstLineBaseline = cursor
        const offset = inset + (lineIndex === 0 ? firstIndent : 0) + (drop && lineIndex < DROP_LINES ? drop.width : 0)
        const available = widthFor(lineIndex)
        const x0 = left() + offset
        const natural = line.width
        let gap = spaceWidth
        let x = x0
        if (align === "center") x = x0 + Math.max(0, (available - natural) / 2)
        else if (align === "right") x = x0 + Math.max(0, available - natural)
        else if (align === "justify" && !line.last && line.words.length > 1) gap = spaceWidth + Math.max(0, available - natural) / (line.words.length - 1)
        for (const word of line.words) {
          let fragX = x
          for (const frag of word.frags) {
            drawText(frag.text, fragX, cursor, frag.size, frag.font)
            fragX += measure(frag.text, frag.font, frag.size)
          }
          x += word.width + gap
        }
        cursor -= lineHeight
        linesOnPage += 1
      }
      index += take
      if (index < lines.length) newPage("body")
    }

    if (drop) {
      drawText(drop.text, left() + inset, firstLineBaseline - (DROP_LINES - 1) * lineHeight, drop.size, drop.font)
      // A short first paragraph still leaves room for the whole drop cap.
      const below = firstLineBaseline - DROP_LINES * lineHeight
      if (cursor > below) cursor = below
    }
    cursor -= options.spaceAfter ?? 0
  }

  // A run of blocks: paragraphs, headings, quotes, scene breaks and page breaks, as body text.
  const setBlocks = (blocks: BookBlock[], opening: { dropCap: boolean; leadIn: boolean }) => {
    let afterBreak = true
    let firstText = true
    const gap = design.paragraphs === "spaced" ? Math.round(leading * 0.5) : 0
    blocks.forEach((block) => {
      if (block.kind === "page-break") {
        if (linesOnPage > 0) newPage("body")
        afterBreak = true
        return
      }
      if (block.kind === "scene-break") {
        sceneBreak()
        afterBreak = true
        return
      }
      if (block.kind === "heading") {
        if (linesOnPage > 0) cursor -= leading * 0.6
        setParagraph(block.runs, { bold: true, align: block.align ?? "left", fontSize: size + 1.5, keepLines: 3, spaceAfter: leading * 0.3 })
        afterBreak = true
        return
      }
      const centered = block.align === "center" || block.align === "right"
      if (block.kind === "quote") {
        cursor -= leading * 0.4
        setParagraph(block.runs, { inset: indent, align: block.align ?? (design.justify ? "justify" : "left"), spaceAfter: leading * 0.4 })
        afterBreak = true
        return
      }
      if (block.kind === "list-item") {
        const runs: BookRun[] = [{ text: `${block.marker} `, bold: false, italic: false }, ...block.runs]
        setParagraph(runs, { inset: indent * block.depth * 0.5, align: "left", spaceAfter: gap })
        afterBreak = false
        return
      }
      const isOpening = firstText && (opening.dropCap || opening.leadIn) && !centered
      setParagraph(block.runs, {
        align: block.align,
        firstIndent: design.paragraphs === "indented" && !afterBreak && !centered ? indent : 0,
        dropCap: isOpening && opening.dropCap,
        leadIn: isOpening && opening.leadIn,
        spaceAfter: gap,
      })
      firstText = false
      afterBreak = centered
    })
  }

  const sceneBreak = () => {
    // Three lines: space, the ornament, space. At a page's foot it moves to the next page's head.
    if (roomLines() < 4) {
      newPage("body")
      if (design.ornament === "space") return
    }
    if (design.ornament === "space") {
      cursor -= leading
      return
    }
    const cy = cursor - leading * 0.65
    ornamentAt(cy + size * 0.35, size * 1.15)
    cursor -= leading * 2
    linesOnPage += 2
  }

  /* ---- display pages ---- */

  // A heading for front and back matter: small letter-spaced capitals a third of the way down.
  const matterHeading = (title: string) => {
    cursor = textTop - (textTop - spec.bottom) * 0.16
    drawSpaced(smartText(title).toUpperCase(), cursor, size, "regular", size * 0.18)
    cursor -= leading * 3
  }

  const chapterOpening = (number: number, label: string, title: string) => {
    const sink = textTop - (textTop - spec.bottom) * 0.2
    cursor = sink
    const displayTitle = smartText(title)
    if (design.chapterStyle === "modern") {
      if (label) {
        drawText(String(number), left(), cursor, size * 3.4, "bold")
        cursor -= size * 2.6
      }
      if (displayTitle) {
        for (const line of wrapPlain(displayTitle, size * 1.35, "regular", textWidth)) {
          drawText(line, left(), cursor, size * 1.35, "regular")
          cursor -= size * 1.8
        }
      }
      page.ops.push({ kind: "rule", x1: left(), x2: left() + size * 3.5, y: cursor + size * 0.6, thickness: 0.7 })
      cursor -= leading * 2.2
    } else if (design.chapterStyle === "ornate") {
      if (design.ornament !== "space") ornamentAt(cursor + size * 0.4, size * 1.1)
      cursor -= leading * 1.6
      if (label) {
        drawSpaced(label.toUpperCase(), cursor, size * 0.82, "regular", size * 0.16)
        cursor -= leading * 1.4
      }
      if (displayTitle) cursor = drawCenteredLines(displayTitle.toUpperCase(), cursor, size * 1.2, "regular", size * 1.7) - size * 0.2
      if (design.ornament !== "space") ornamentAt(cursor + size * 0.2, size * 1.1)
      cursor -= leading * 2.4
    } else if (design.chapterStyle === "simple") {
      if (label) {
        drawSpaced(label.toUpperCase(), cursor, size * 0.82, "regular", size * 0.12)
        cursor -= leading * 1.5
      }
      if (displayTitle) cursor = drawCenteredLines(displayTitle, cursor, size * 1.4, "bold", size * 1.9)
      cursor -= leading * 1.6
    } else {
      if (label) {
        drawSpaced(label.toUpperCase(), cursor, size * 0.85, "regular", size * 0.2)
        cursor -= leading * 1.8
      }
      if (displayTitle) cursor = drawCenteredLines(displayTitle, cursor, size * 1.55, "regular", size * 2)
      cursor -= leading * 1.8
    }
    linesOnPage = 1
  }

  /* ---- the book ---- */

  const { front, story, back } = structure(input)

  // Title page, and the copyright on its back.
  if (design.front.titlePage) {
    newPage("front")
    const below = drawCenteredLines(smartText(input.title), spec.height * 0.68, spec.titleSize + 4, "regular", (spec.titleSize + 4) * 1.25)
    if (design.subtitle.trim()) drawCenteredLines(smartText(design.subtitle.trim()), below - size * 0.6, size * 1.2, "italic", size * 1.6)
    if (author) drawSpaced(author.toUpperCase(), spec.height * 0.42, size * 1.05, "regular", size * 0.18)
    if (design.front.publisher.trim()) drawSpaced(smartText(design.front.publisher.trim()), spec.bottom + size * 1.5, size * 0.85, "regular", size * 0.08)
  }
  if (design.front.copyright) {
    newPage("front")
    const lines = copyrightLines(design, author, "print")
    const small = size * 0.78
    const gapLine = small * 1.4
    const wrapped = lines.flatMap((line) => (line ? wrapPlain(smartText(line), small, "regular", textWidth) : [""]))
    let y = spec.bottom + (wrapped.length - 1) * gapLine
    for (const line of wrapped) {
      if (line) drawText(line, left(), y, small, "regular")
      y -= gapLine
    }
  }
  if (design.front.dedication.trim()) {
    newRectoPage("front")
    let y = textTop - (textTop - spec.bottom) * 0.25
    for (const paragraph of design.front.dedication.trim().split(/\r?\n/)) {
      y = paragraph.trim() ? drawCenteredLines(smartText(paragraph.trim()), y, size, "italic", leading, textWidth * 0.75) : y - leading
    }
  }
  if (design.front.epigraph.trim()) {
    newRectoPage("front")
    let y = textTop - (textTop - spec.bottom) * 0.25
    for (const paragraph of design.front.epigraph.trim().split(/\r?\n/)) {
      y = paragraph.trim() ? drawCenteredLines(smartText(paragraph.trim()), y, size, "italic", leading, textWidth * 0.75) : y - leading
    }
    const source = design.front.epigraphSource.trim()
    if (source) {
      const text = `— ${smartText(source)}`
      drawText(text, left() + textWidth * 0.875 - measure(text, "regular", size * 0.92), y - leading * 0.4, size * 0.92, "regular")
    }
  }
  for (const item of front) {
    if (item.kind !== "matter") continue
    newRectoPage("front")
    if (item.title) matterHeading(item.title)
    else cursor = textTop - (textTop - spec.bottom) * 0.16
    setBlocks(item.blocks, { dropCap: false, leadIn: false })
  }

  // Contents, from the pages an earlier pass found.
  const contentsEntries: { id: string; title: string; depth: number }[] = []
  for (const item of story) {
    if (item.kind === "part") contentsEntries.push({ id: item.id, title: item.title, depth: 0 })
    else if (item.kind === "chapter") contentsEntries.push({ id: item.id, title: item.title || item.label || "Chapter", depth: 0 })
  }
  const generatedBack: { id: string; title: string; blocks: BookBlock[]; centered?: boolean }[] = []
  if (design.back.acknowledgments.trim()) {
    generatedBack.push({ id: "back:acknowledgments", title: "Acknowledgments", blocks: design.back.acknowledgments.trim().split(/\r?\n+/).map((text) => paragraphOf(text)) })
  }
  if (design.back.aboutAuthor.trim()) {
    generatedBack.push({ id: "back:about", title: "About the Author", blocks: design.back.aboutAuthor.trim().split(/\r?\n+/).map((text) => paragraphOf(text)) })
  }
  const alsoBy = alsoByTitles(design)
  if (alsoBy.length > 0) {
    generatedBack.push({
      id: "back:also-by",
      title: author ? `Also by ${author}` : "Also by the Author",
      blocks: alsoBy.map((title) => ({ kind: "paragraph", runs: [{ text: title, bold: false, italic: true }], align: "center" }) satisfies BookBlock),
      centered: true,
    })
  }
  for (const item of back) if (item.kind === "matter" && item.contents && item.title) contentsEntries.push({ id: item.id, title: item.title, depth: 0 })
  for (const item of generatedBack) contentsEntries.push({ id: item.id, title: item.title, depth: 0 })

  // A table of contents only helps a book with chapters to find.
  let contentsPage: number | null = null
  if (design.front.contents && contentsEntries.length > 1) {
    newRectoPage("front")
    contentsPage = page.number
    matterHeading("Contents")
    for (const entry of contentsEntries) {
      const known = knownPages.get(entry.id)
      const number = known ? String(known) : "000"
      const numberWidth = measure(number, "regular", size)
      const lines = wrapPlain(smartText(entry.title), size, "regular", textWidth - numberWidth - size * 2)
      const needed = lines.length
      if (roomLines() < needed + 1) {
        newPage("front")
        cursor = firstBaseline
      }
      lines.forEach((line, lineIndex) => {
        drawText(line, left(), cursor, size, "regular")
        if (lineIndex === lines.length - 1 && known) drawText(number, left() + textWidth - numberWidth, cursor, size, "regular")
        cursor -= leading
      })
      cursor -= leading * 0.35
    }
  }

  // The story.
  let inChapter = false
  let chapterHasText = false
  let afterOpening = false
  const record = (id: string, title: string) => contents.push({ id, title, page: page.number, depth: 0 })
  for (const item of story) {
    if (item.kind === "part") {
      newRectoPage("opening")
      page.folio = false
      record(item.id, item.title)
      cursor = textTop - (textTop - spec.bottom) * 0.3
      drawSpaced(smartText(item.title).toUpperCase(), cursor, size * 1.3, "regular", size * 0.22)
      if (design.ornament !== "space") ornamentAt(cursor - leading * 1.6, size * 1.1)
      inChapter = false
      chapterHasText = false
      continue
    }
    if (item.kind === "chapter") {
      if (design.chaptersOnRight) newRectoPage("opening")
      else newPage("opening")
      record(item.id, item.title || item.label || "Chapter")
      chapterOpening(item.number, item.label, item.title)
      inChapter = true
      chapterHasText = false
      afterOpening = true
      continue
    }
    if (item.kind !== "text") continue
    // Text that isn't under a chapter (a prologue, or what follows a part's title) starts a page of its own.
    if (!inChapter) {
      if (pages.length === 0) newPage("body")
      else if (design.chaptersOnRight) newRectoPage("body")
      else newPage("body")
      inChapter = true
    } else if (chapterHasText) {
      sceneBreak()
    }
    if (item.title) {
      setParagraph([{ text: item.title, bold: true, italic: false }], { align: "center", keepLines: 3, spaceAfter: leading * 0.5 })
    }
    if (item.synopsis) setParagraph([{ text: item.synopsis, bold: false, italic: true }], { spaceAfter: leading * 0.5 })
    setBlocks(item.blocks, { dropCap: afterOpening && design.dropCaps, leadIn: afterOpening && design.leadIn })
    afterOpening = false
    chapterHasText = true
  }

  // Back matter from the binder, then the pages the design adds.
  for (const item of back) {
    if (item.kind !== "matter") continue
    if (design.chaptersOnRight) newRectoPage("opening")
    else newPage("opening")
    if (item.contents && item.title) record(item.id, item.title)
    if (item.title) matterHeading(item.title)
    else cursor = textTop - (textTop - spec.bottom) * 0.16
    linesOnPage = 1
    setBlocks(item.blocks, { dropCap: false, leadIn: false })
  }
  for (const item of generatedBack) {
    if (design.chaptersOnRight) newRectoPage("opening")
    else newPage("opening")
    record(item.id, item.title)
    matterHeading(item.title)
    linesOnPage = 1
    if (item.centered) {
      for (const block of item.blocks) if (block.kind === "paragraph") setParagraph(block.runs, { align: "center", spaceAfter: leading * 0.3 })
    } else {
      setBlocks(item.blocks, { dropCap: false, leadIn: false })
    }
  }

  if (pages.length === 0) newPage("front")

  // Running heads and page numbers, now that every page is known.
  const headSize = size * 0.72
  for (const laid of pages) {
    if (laid.role === "blank" || laid.ops.length === 0) {
      laid.head = false
      laid.folio = false
      continue
    }
    const pageLeft = leftOf(laid.number)
    if (laid.folio) {
      const label = String(laid.number)
      const width = measure(label, "regular", headSize + 1)
      laid.ops.push({ kind: "text", text: label, x: pageLeft + (textWidth - width) / 2, y: spec.bottom / 2, size: headSize + 1, font: "regular" })
    }
    if (laid.head && design.runningHeads) {
      const text = (laid.number % 2 === 0 ? author || input.title : input.title).toUpperCase()
      const tracking = headSize * 0.16
      const width = spacedWidth(text, headSize, "regular", tracking)
      let x = pageLeft + (textWidth - width) / 2
      const y = textTop + size * 1.6
      for (const char of text) {
        if (char !== " ") laid.ops.push({ kind: "text", text: char, x, y, size: headSize, font: "regular" })
        x += measure(char, "regular", headSize) + tracking
      }
    }
  }

  return { pages, contents, contentsPage, missingCharacters: Array.from(missing) }
}

// Lays the book out until its contents agree with where things fall: the contents' own length can
// move every page after it. `specFor` gives the page for a page count (the gutter widens with it).
export function settleBook(
  input: BookTypesetInput,
  fonts: BookTypesetFonts,
  specFor: (pageCount: number) => PdfPageSpec,
): { layout: BookLayout; spec: PdfPageSpec } {
  let spec = specFor(0)
  let known = new Map<string, number>()
  let layout: BookLayout | null = typesetBook(input, fonts, spec, known)
  for (let pass = 0; pass < 4; pass += 1) {
    const nextSpec = specFor(layout.pages.length)
    const nextKnown = new Map(layout.contents.map((entry) => [entry.id, entry.page]))
    const samePages = layout.contents.every((entry) => known.get(entry.id) === entry.page) && known.size === nextKnown.size
    if (nextSpec.inside === spec.inside && samePages) break
    spec = nextSpec
    known = nextKnown
    // The pass before is let go first, so a long book is held once, not twice (lib/server/book-export.ts).
    layout = null
    layout = typesetBook(input, fonts, spec, known)
  }
  return { layout, spec }
}

export const plainTextOf = (block: BookBlock) => ("runs" in block ? runsText(block.runs) : "")
