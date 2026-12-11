// The manuscript agents, editors and magazines ask for: "standard manuscript format". Free for everyone,
// as Word and as PDF, from the book's own text (never its notes, research, front or back matter).
//
// The first page carries the writer's contact details at the top left and a rounded word count at the
// top right. A novel's title and byline sit halfway down a page of their own, and each chapter starts on
// a fresh page a third of the way down; a short story's title sits a third of the way down its first
// page, with the story starting below it. Everything after is double-spaced, 12-point, with one-inch
// margins, every paragraph indented half an inch, scene breaks marked "#", italics kept, and "END" after
// the last line. Every page but the first carries "Surname / TITLE / page" at the top right.
//
// The contact details stay on the writer's own device (loadSubmissionContact): they're needed only here,
// where the file is made.

import JSZip from "jszip"
import { PDFDocument, StandardFonts, type PDFFont } from "pdf-lib"
import { bookBlocksFromHtml, type BookBlock, type BookRun } from "./book-html"
import { buildCompileSegments, segmentText, type CompileSegment } from "./compile-pipeline"
import { embedBookPdfFonts } from "./pdf-layout"
import { getDefaultCompilePresets, type AscriviaProject } from "./project-types"

export interface SubmissionContact {
  // The writer's own name, for the contact block and the page headers.
  name: string
  // The name the work goes out under, if it isn't their own.
  byline: string
  email: string
  phone: string
  address: string
}

export type ManuscriptPaper = "letter" | "a4"

export const MANUSCRIPT_PAPERS: { id: ManuscriptPaper; label: string }[] = [
  { id: "letter", label: "US Letter (agents and magazines in North America)" },
  { id: "a4", label: "A4 (the UK, Europe and most of the world)" },
]

export const EMPTY_CONTACT: SubmissionContact = { name: "", byline: "", email: "", phone: "", address: "" }

/* ---------- the contact details, kept on this device ---------------------------------- */

const CONTACT_KEY = "ascrivia:submission-contact"

export const loadSubmissionContact = (): SubmissionContact => {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(CONTACT_KEY) || "{}")
    const source = parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {}
    const text = (value: unknown) => (typeof value === "string" ? value.slice(0, 500) : "")
    return { name: text(source.name), byline: text(source.byline), email: text(source.email), phone: text(source.phone), address: text(source.address) }
  } catch {
    return { ...EMPTY_CONTACT }
  }
}

export const saveSubmissionContact = (contact: SubmissionContact) => {
  try {
    window.localStorage.setItem(CONTACT_KEY, JSON.stringify(contact))
  } catch {
    // Private browsing can block storage; the details still go into this file.
  }
}

/* ---------- what the manuscript says ---------------------------------------------------- */

export interface ManuscriptSection {
  // A chapter's heading lines ("Chapter One", "The Lamplighter"), or none for the story's own text.
  heading: string[]
  blocks: BookBlock[]
}

export interface ManuscriptModel {
  // A book in chapters: its title page stands alone and each chapter starts a fresh page.
  novel: boolean
  title: string
  byline: string
  contactLines: string[]
  wordCountLabel: string
  // "Surname / TITLE /", followed by the page number.
  header: string
  sections: ManuscriptSection[]
}

// Manuscripts give an approximate count: short work to the nearest hundred, books to the nearest thousand.
export const roundedWordCount = (words: number): string => {
  const rounded = words < 20_000 ? Math.max(100, Math.round(words / 100) * 100) : Math.round(words / 1000) * 1000
  return `About ${rounded.toLocaleString("en-US")} words`
}

const SUBMISSION_PRESET_ID = "submission-manuscript"

// The book's text through the compile pipeline, without front matter, back matter, notes or research.
export const submissionSegments = (project: AscriviaProject): CompileSegment[] => {
  const base = project.settings.compilePresets.find((preset) => preset.id === "preset-manuscript-docx") ?? getDefaultCompilePresets()[0]
  const preset = {
    ...base,
    id: SUBMISSION_PRESET_ID,
    includeFrontMatter: false,
    includeBackMatter: false,
    includeResearch: false,
    includeNotes: false,
    includeSynopsis: false,
  }
  return buildCompileSegments({ ...project, settings: { ...project.settings, compilePresets: [preset] } }, SUBMISSION_PRESET_ID).segments
}

const wordsIn = (blocks: BookBlock[]) =>
  blocks.reduce((total, block) => total + ("runs" in block ? block.runs.map((run) => run.text).join("").split(/\s+/).filter(Boolean).length : 0), 0)

// The words the manuscript's first page counts, from the same text the file prints.
export const manuscriptWordCount = (segments: CompileSegment[]): number =>
  segments.reduce(
    (total, segment) =>
      total +
      (segment.kind === "document" && segment.includeText && segment.sectionType !== "front-matter" && segment.sectionType !== "back-matter"
        ? wordsIn(bookBlocksFromHtml(segmentText(segment)))
        : 0),
    0,
  )

export function buildManuscriptModel(input: { title: string; segments: CompileSegment[]; contact: SubmissionContact; headerTitle: string }): ManuscriptModel {
  const novel = input.segments.some((segment) => segment.sectionType === "chapter")
  const sections: ManuscriptSection[] = []
  let current: ManuscriptSection | null = null
  const ensure = () => {
    if (!current) {
      current = { heading: [], blocks: [] }
      sections.push(current)
    }
    return current
  }

  for (const segment of input.segments) {
    if (segment.sectionType === "front-matter" || segment.sectionType === "back-matter") continue
    if (segment.sectionType === "chapter") {
      // The folder that holds the whole book, named for it, isn't a heading of its own.
      const folderTitle = segment.title.trim().toLowerCase()
      if (segment.kind === "folder" && (folderTitle === input.title.trim().toLowerCase() || /^(manuscript|draft)$/.test(folderTitle))) continue
      // A chapter folder or page opens a new section; a folder holding further chapters is a part.
      current = { heading: segment.includeTitle && segment.title.trim() ? [segment.title.trim()] : [], blocks: [] }
      sections.push(current)
      if (segment.kind === "folder") continue
    } else if (segment.kind === "folder") {
      continue
    }
    const blocks = segment.includeText ? bookBlocksFromHtml(segmentText(segment)).filter((block) => block.kind !== "page-break") : []
    if (blocks.length === 0) continue
    const target = ensure()
    // Scenes after the first in a chapter are parted by "#".
    if (target.blocks.length > 0 && target.blocks[target.blocks.length - 1].kind !== "scene-break" && blocks[0].kind !== "scene-break") {
      target.blocks.push({ kind: "scene-break" })
    }
    target.blocks.push(...blocks)
  }
  // Empty chapter headings with nothing under them, and a trailing scene break, aren't printed.
  const kept: ManuscriptSection[] = sections
    .map((section) => {
      const blocks = [...section.blocks]
      while (blocks.length > 0 && blocks[blocks.length - 1].kind === "scene-break") blocks.pop()
      return { heading: section.heading, blocks }
    })
    .filter((section) => section.blocks.length > 0 || section.heading.length > 0)

  const name = input.contact.name.trim()
  const byline = input.contact.byline.trim() || name
  const surname = (name || byline).split(/\s+/).filter(Boolean).pop() ?? ""
  const headerTitle = (input.headerTitle.trim() || input.title.trim().split(/\s+/).slice(0, 3).join(" ")).toUpperCase()
  const contactLines = [name, ...input.contact.address.split(/\n+/), input.contact.phone, input.contact.email].map((line) => line.trim()).filter(Boolean)
  const words = kept.reduce((total, section) => total + wordsIn(section.blocks), 0)

  return {
    novel,
    title: input.title.trim() || "Untitled",
    byline,
    contactLines,
    wordCountLabel: roundedWordCount(words),
    header: [surname, headerTitle].filter(Boolean).join(" / "),
    sections: kept,
  }
}

/* ---------- Word ---------------------------------------------------------------------------- */

const DOCX_MIME_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"

const TWIP = 20
const PAPER_TWIPS: Record<ManuscriptPaper, { width: number; height: number }> = {
  letter: { width: 12240, height: 15840 },
  a4: { width: 11906, height: 16838 },
}
const MARGIN_TWIPS = 1440

const escapeXml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")

const runXml = (run: Pick<BookRun, "text" | "bold" | "italic">) => {
  const props = `${run.bold ? "<w:b/>" : ""}${run.italic ? "<w:i/>" : ""}`
  return run.text
    .split("\n")
    .map((part, index) => `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ""}${index > 0 ? "<w:br/>" : ""}<w:t xml:space="preserve">${escapeXml(part)}</w:t></w:r>`)
    .join("")
}

const paragraphXml = (runs: Pick<BookRun, "text" | "bold" | "italic">[], props: string) => `<w:p><w:pPr>${props}</w:pPr>${runs.map(runXml).join("")}</w:p>`
const plain = (text: string) => [{ text, bold: false, italic: false }]

const CENTER = '<w:ind w:firstLine="0"/><w:jc w:val="center"/>'
const SINGLE = '<w:spacing w:line="240" w:lineRule="auto"/>'

const blockXml = (block: BookBlock): string => {
  switch (block.kind) {
    case "scene-break":
      return paragraphXml(plain("#"), CENTER)
    case "heading":
      return paragraphXml(block.runs, CENTER)
    case "quote":
      return paragraphXml(block.runs, `<w:ind w:left="${720 * Math.max(1, block.depth)}" w:firstLine="0"/>`)
    case "list-item":
      return paragraphXml([{ text: `${block.marker} `, bold: false, italic: false }, ...block.runs], `<w:ind w:left="${720 * Math.max(1, block.depth)}" w:firstLine="0"/>`)
    case "paragraph":
      return paragraphXml(block.runs, block.align === "center" ? CENTER : '<w:ind w:firstLine="720"/>')
    default:
      return ""
  }
}

export async function buildSubmissionDocx(model: ManuscriptModel, paper: ManuscriptPaper): Promise<Blob> {
  const page = PAPER_TWIPS[paper]
  const textWidth = page.width - 2 * MARGIN_TWIPS
  const body: string[] = []

  // The first page: contact details at the top left, single-spaced, with the word count at the right.
  const lines = model.contactLines.length > 0 ? model.contactLines : [""]
  lines.forEach((line, index) => {
    const tab = `<w:tabs><w:tab w:val="right" w:pos="${textWidth}"/></w:tabs>`
    const runs = index === 0 ? `${runXml({ text: line, bold: false, italic: false })}<w:r><w:tab/></w:r>${runXml({ text: model.wordCountLabel, bold: false, italic: false })}` : runXml({ text: line, bold: false, italic: false })
    body.push(`<w:p><w:pPr>${SINGLE}<w:ind w:firstLine="0"/>${index === 0 ? tab : ""}</w:pPr>${runs}</w:p>`)
  })
  // The title halfway down a novel's page, a third of the way down a story's.
  const titleBefore = model.novel ? Math.round(page.height / 2 - MARGIN_TWIPS - 240 * (lines.length + 4)) : Math.round(page.height / 3 - MARGIN_TWIPS - 240 * (lines.length + 2))
  body.push(paragraphXml(plain(model.title), `<w:spacing w:before="${Math.max(480, titleBefore)}"/>${CENTER}`))
  if (model.byline) body.push(paragraphXml(plain(`by ${model.byline}`), CENTER))

  model.sections.forEach((section, index) => {
    if (model.novel || section.heading.length > 0) {
      // A chapter starts a fresh page, a third of the way down.
      const opening = `<w:pageBreakBefore/><w:spacing w:before="${Math.round(page.height / 3 - MARGIN_TWIPS)}"/>`
      const heading = section.heading.length > 0 ? section.heading : [""]
      heading.forEach((line, at) => body.push(paragraphXml(plain(line), `${at === 0 && (model.novel || index > 0) ? opening : ""}${CENTER}`)))
      if (!model.novel && index === 0) body.push(paragraphXml(plain(""), CENTER))
    } else if (index === 0) {
      body.push(paragraphXml(plain(""), CENTER))
    }
    for (const block of section.blocks) body.push(blockXml(block))
  })
  body.push(paragraphXml(plain("END"), CENTER))

  const ns =
    'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'
  const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document ${ns}><w:body>${body.join("")}<w:sectPr><w:headerReference w:type="default" r:id="rIdHeader"/><w:headerReference w:type="first" r:id="rIdFirst"/><w:pgSz w:w="${page.width}" w:h="${page.height}"/><w:pgMar w:top="${MARGIN_TWIPS}" w:right="${MARGIN_TWIPS}" w:bottom="${MARGIN_TWIPS}" w:left="${MARGIN_TWIPS}" w:header="720" w:footer="720" w:gutter="0"/><w:titlePg/></w:sectPr></w:body></w:document>`
  const header = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:hdr ${ns}><w:p><w:pPr><w:jc w:val="right"/><w:spacing w:line="240" w:lineRule="auto"/></w:pPr>${model.header ? runXml({ text: `${model.header} / `, bold: false, italic: false }) : ""}<w:fldSimple w:instr=" PAGE "><w:r><w:t>2</w:t></w:r></w:fldSimple></w:p></w:hdr>`
  const firstHeader = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:hdr ${ns}><w:p/></w:hdr>`
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman" w:eastAsia="Times New Roman"/><w:sz w:val="24"/><w:szCs w:val="24"/><w:lang w:val="en-US"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:before="0" w:after="0" w:line="480" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style></w:styles>`
  const zip = new JSZip()
  zip.file(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/><Override PartName="/word/header2.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`,
  )
  zip.file(
    "_rels/.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`,
  )
  zip.file(
    "word/_rels/document.xml.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rIdHeader" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/><Relationship Id="rIdFirst" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header2.xml"/></Relationships>`,
  )
  zip.file(
    "docProps/core.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${escapeXml(model.title)}</dc:title><dc:creator>${escapeXml(model.byline)}</dc:creator></cp:coreProperties>`,
  )
  zip.file("word/document.xml", document)
  zip.file("word/styles.xml", styles)
  zip.file("word/header1.xml", header)
  zip.file("word/header2.xml", firstHeader)
  const bytes = await zip.generateAsync({ type: "uint8array" })
  return new Blob([Uint8Array.from(bytes)], { type: DOCX_MIME_TYPE })
}

/* ---------- PDF ------------------------------------------------------------------------------- */

const POINT = 1 / TWIP
const PAPER_POINTS: Record<ManuscriptPaper, { width: number; height: number }> = {
  letter: { width: PAPER_TWIPS.letter.width * POINT, height: PAPER_TWIPS.letter.height * POINT },
  a4: { width: PAPER_TWIPS.a4.width * POINT, height: PAPER_TWIPS.a4.height * POINT },
}
const MARGIN = 72
const SIZE = 12
const DOUBLE = 24
const SINGLE_LEADING = 14
const INDENT = 36

type Face = "regular" | "bold" | "italic" | "boldItalic"
type Fonts = Record<Face, PDFFont>
const faceOf = (bold: boolean, italic: boolean): Face => (bold ? (italic ? "boldItalic" : "bold") : italic ? "italic" : "regular")

interface Piece {
  text: string
  face: Face
}

// Times, which manuscripts are expected in, when every character is one it has; otherwise DejaVu Serif,
// which covers most of the world's scripts.
async function manuscriptFonts(pdf: PDFDocument, model: ManuscriptModel): Promise<Fonts> {
  const times: Fonts = {
    regular: await pdf.embedFont(StandardFonts.TimesRoman),
    bold: await pdf.embedFont(StandardFonts.TimesRomanBold),
    italic: await pdf.embedFont(StandardFonts.TimesRomanItalic),
    boldItalic: await pdf.embedFont(StandardFonts.TimesRomanBoldItalic),
  }
  const characters = new Set<string>()
  const add = (text: string) => {
    for (const char of text) if (char !== "\n") characters.add(char)
  }
  ;[model.title, model.byline, model.header, model.wordCountLabel, ...model.contactLines].forEach(add)
  for (const section of model.sections) {
    section.heading.forEach(add)
    for (const block of section.blocks) if ("runs" in block) block.runs.forEach((run) => add(run.text))
  }
  try {
    for (const char of characters) times.regular.encodeText(char)
    return times
  } catch {
    const dejavu = await embedBookPdfFonts(pdf)
    return { regular: dejavu.regular, bold: dejavu.bold, italic: dejavu.italic, boldItalic: dejavu.boldItalic }
  }
}

export async function buildSubmissionPdf(model: ManuscriptModel, paper: ManuscriptPaper): Promise<Uint8Array> {
  const pdf = await PDFDocument.create()
  const fonts = await manuscriptFonts(pdf, model)
  const size = PAPER_POINTS[paper]
  const textWidth = size.width - 2 * MARGIN
  const width = (piece: Piece) => fonts[piece.face].widthOfTextAtSize(piece.text, SIZE)
  const spaceWidth = fonts.regular.widthOfTextAtSize(" ", SIZE)

  let page = pdf.addPage([size.width, size.height])
  let pageNumber = 1
  let y = size.height - MARGIN - SIZE

  const newPage = () => {
    page = pdf.addPage([size.width, size.height])
    pageNumber += 1
    const label = `${model.header ? `${model.header} / ` : ""}${pageNumber}`
    page.drawText(label, { x: size.width - MARGIN - fonts.regular.widthOfTextAtSize(label, SIZE), y: size.height - 36 - SIZE, size: SIZE, font: fonts.regular })
    y = size.height - MARGIN - SIZE
  }
  const ensureRoom = () => {
    if (y < MARGIN) newPage()
  }
  const drawPieces = (pieces: Piece[], x: number) => {
    let at = x
    for (const piece of pieces) {
      page.drawText(piece.text, { x: at, y, size: SIZE, font: fonts[piece.face] })
      at += width(piece)
    }
  }
  const centered = (text: string, face: Face = "regular") => {
    ensureRoom()
    const piece = { text, face }
    drawPieces([piece], MARGIN + (textWidth - width(piece)) / 2)
    y -= DOUBLE
  }

  // Words made of pieces in their faces, broken into lines that fit.
  const wrap = (runs: BookRun[], firstIndent: number, left: number) => {
    const lines: { pieces: Piece[][]; indent: number }[] = []
    const words: { pieces: Piece[]; breakAfter: boolean }[] = []
    let currentWord: Piece[] = []
    const endWord = (breakAfter = false) => {
      if (currentWord.length > 0) words.push({ pieces: currentWord, breakAfter })
      else if (breakAfter && words.length > 0) words[words.length - 1].breakAfter = true
      currentWord = []
    }
    for (const run of runs) {
      const face = faceOf(run.bold, run.italic)
      for (const part of run.text.split(/(\s)/)) {
        if (part === "\n") endWord(true)
        else if (/^\s$/.test(part)) endWord()
        else if (part) currentWord.push({ text: part, face })
      }
    }
    endWord()
    let line: Piece[][] = []
    let lineWidth = 0
    let indent = firstIndent
    for (const word of words) {
      const wordWidth = word.pieces.reduce((total, piece) => total + width(piece), 0)
      const available = textWidth - left - indent
      if (line.length > 0 && lineWidth + spaceWidth + wordWidth > available) {
        lines.push({ pieces: line, indent })
        line = []
        lineWidth = 0
        indent = 0
      }
      lineWidth += (line.length > 0 ? spaceWidth : 0) + wordWidth
      line.push(word.pieces)
      if (word.breakAfter) {
        lines.push({ pieces: line, indent })
        line = []
        lineWidth = 0
        indent = 0
      }
    }
    if (line.length > 0) lines.push({ pieces: line, indent })
    return lines
  }

  const paragraph = (runs: BookRun[], options: { indent: number; left?: number; center?: boolean }) => {
    for (const line of wrap(runs, options.indent, options.left ?? 0)) {
      ensureRoom()
      const lineWidth = line.pieces.reduce((total, word) => total + word.reduce((sum, piece) => sum + width(piece), 0), 0) + spaceWidth * Math.max(0, line.pieces.length - 1)
      let x = options.center ? MARGIN + (textWidth - lineWidth) / 2 : MARGIN + (options.left ?? 0) + line.indent
      for (const word of line.pieces) {
        drawPieces(word, x)
        x += word.reduce((sum, piece) => sum + width(piece), 0) + spaceWidth
      }
      y -= DOUBLE
    }
  }

  // The first page's top: contact details, single-spaced, and the word count at the right.
  const contact = model.contactLines.length > 0 ? model.contactLines : [""]
  contact.forEach((line, index) => {
    if (line) page.drawText(line, { x: MARGIN, y, size: SIZE, font: fonts.regular })
    if (index === 0) page.drawText(model.wordCountLabel, { x: size.width - MARGIN - fonts.regular.widthOfTextAtSize(model.wordCountLabel, SIZE), y, size: SIZE, font: fonts.regular })
    y -= SINGLE_LEADING
  })
  y = Math.min(y - DOUBLE, model.novel ? size.height / 2 : size.height * (2 / 3))
  centered(model.title)
  if (model.byline) centered(`by ${model.byline}`)

  model.sections.forEach((section, index) => {
    if (model.novel || section.heading.length > 0) {
      if (model.novel || index > 0) {
        newPage()
        y = size.height * (2 / 3)
      }
      for (const line of section.heading) centered(line)
      y -= DOUBLE
    } else if (index === 0) {
      y -= DOUBLE
    }
    for (const block of section.blocks) {
      if (block.kind === "scene-break") centered("#")
      else if (block.kind === "heading") paragraph(block.runs, { indent: 0, center: true })
      else if (block.kind === "quote") paragraph(block.runs, { indent: 0, left: INDENT * Math.max(1, block.depth) })
      else if (block.kind === "list-item") paragraph([{ text: `${block.marker} `, bold: false, italic: false }, ...block.runs], { indent: 0, left: INDENT * Math.max(1, block.depth) })
      else if (block.kind === "paragraph") paragraph(block.runs, block.align === "center" ? { indent: 0, center: true } : { indent: INDENT })
    }
  })
  centered("END")

  pdf.setTitle(model.title)
  pdf.setAuthor(model.byline)
  pdf.setCreator("Ascrivia")
  return pdf.save()
}

// A file name like "Surname_TITLE_manuscript".
export const manuscriptFileName = (model: ManuscriptModel) =>
  (model.header.replace(/\s*\/\s*/g, "_") || model.title).replace(/[^\p{L}\p{N}_-]+/gu, "_").replace(/_+/g, "_").replace(/^_|_$/g, "") + "_manuscript"
