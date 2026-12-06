// Draws a designed book (lib/book-typeset.ts) into a print-ready PDF in a book trim size: the pages
// KDP and IngramSpark take as an interior.

import { PDFDocument, rgb, type PDFPage } from "pdf-lib"
import type { BookDesign } from "./book-design"
import { ORNAMENT_BOX, ORNAMENT_SHAPES } from "./book-ornaments"
import { settleBook, type BookFontId, type BookLayout, type BookOp, type BookTypesetFonts, type BookTypesetInput } from "./book-typeset"
import type { CompileBundle } from "./compile-pipeline"
import { bookFontCoverage, embedBookPdfFonts, missingCharactersMessage, type BookPdfFonts, type PdfPageSpec } from "./pdf-layout"

const INK = rgb(0.07, 0.07, 0.07)

export const bookTypesetInput = (bundle: Pick<CompileBundle, "title" | "preset" | "segments">, design: BookDesign, author: string): BookTypesetInput => ({
  title: bundle.title,
  author,
  design,
  segments: bundle.segments,
  includeSynopsis: bundle.preset.includeSynopsis,
})

export const bookFonts = (fonts: BookPdfFonts, check = true): BookTypesetFonts => ({
  regular: fonts.regular,
  bold: fonts.bold,
  italic: fonts.italic,
  boldItalic: fonts.boldItalic,
  covers: check ? bookFontCoverage(fonts) : undefined,
})

// The ink, as PDF operators for filling (text) and stroking (rules).
const INK_OPERATORS = "0.07 0.07 0.07 rg 0.07 0.07 0.07 RG"

// Positions to a thousandth of a point, without exponents.
const num = (value: number) => {
  const rounded = Math.round(value * 1000) / 1000
  return Object.is(rounded, -0) ? "0" : rounded.toFixed(3).replace(/\.?0+$/, "")
}

// A page's words and rules, written straight into one compressed content stream. pdf-lib's drawText
// keeps several objects for every word until the file is saved, which for a novel set word by word
// comes to a couple of hundred megabytes, more than a small server can spare (lib/server/book-export.ts).
// One stream a page is a few kilobytes.
const writeTextAndRules = (pdf: PDFDocument, page: PDFPage, ops: BookOp[], fonts: BookPdfFonts) => {
  const keys = new Map<BookFontId, string>()
  const keyOf = (id: BookFontId) => {
    let key = keys.get(id)
    if (!key) {
      key = page.node.newFontDictionary(fonts[id].name, fonts[id].ref).toString()
      keys.set(id, key)
    }
    return key
  }
  const lines: string[] = []
  let inText = false
  let fontState = ""
  for (const op of ops) {
    if (op.kind === "text") {
      if (!op.text) continue
      if (!inText) {
        lines.push("BT")
        inText = true
      }
      const font = `${keyOf(op.font)} ${num(op.size)} Tf`
      if (font !== fontState) {
        lines.push(font)
        fontState = font
      }
      lines.push(`1 0 0 1 ${num(op.x)} ${num(op.y)} Tm ${fonts[op.font].encodeText(op.text).toString()} Tj`)
    } else if (op.kind === "rule") {
      if (inText) {
        lines.push("ET")
        inText = false
      }
      lines.push(`${num(op.thickness)} w ${num(op.x1)} ${num(op.y)} m ${num(op.x2)} ${num(op.y)} l S`)
    }
  }
  if (inText) lines.push("ET")
  if (lines.length === 0) return
  const stream = pdf.context.flateStream(`q ${INK_OPERATORS}\n${lines.join("\n")}\nQ`)
  page.node.addContentStream(pdf.context.register(stream))
}

// Ornaments are few, so pdf-lib draws their paths.
const drawOrnament = (page: PDFPage, op: Extract<BookOp, { kind: "ornament" }>) => {
  const scale = op.height / ORNAMENT_BOX.height
  // drawSvgPath puts the path's top-left corner at (x, y), with the path's y running down the page.
  const x = op.cx - (ORNAMENT_BOX.width * scale) / 2
  const y = op.cy + (ORNAMENT_BOX.height * scale) / 2
  for (const shape of ORNAMENT_SHAPES[op.ornament]) {
    if (shape.fill) page.drawSvgPath(shape.d, { x, y, scale, color: INK, borderWidth: 0 })
    else page.drawSvgPath(shape.d, { x, y, scale, borderColor: INK, borderWidth: (shape.stroke ?? 1) * scale, borderLineCap: 1 })
  }
}

export const drawBookLayout = (pdf: PDFDocument, layout: BookLayout, spec: PdfPageSpec, fonts: BookPdfFonts) => {
  for (const laid of layout.pages) {
    const page = pdf.addPage([spec.width, spec.height])
    writeTextAndRules(pdf, page, laid.ops, fonts)
    for (const op of laid.ops) if (op.kind === "ornament") drawOrnament(page, op)
  }
}

export async function buildBookPdfBytes(
  bundle: Pick<CompileBundle, "title" | "preset" | "segments">,
  options: { design: BookDesign; author: string; specFor: (pageCount: number) => PdfPageSpec },
): Promise<Uint8Array> {
  const pdf = await PDFDocument.create()
  const fonts = await embedBookPdfFonts(pdf)
  const { layout, spec } = settleBook(bookTypesetInput(bundle, options.design, options.author), bookFonts(fonts), options.specFor)
  if (layout.missingCharacters.length > 0) throw new Error(missingCharactersMessage(layout.missingCharacters))
  drawBookLayout(pdf, layout, spec, fonts)
  pdf.setTitle(bundle.title)
  if (options.author.trim()) pdf.setAuthor(options.author.trim())
  pdf.setCreator("Ascrivia")
  return pdf.save()
}
