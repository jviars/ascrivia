import { PDFDocument, rgb } from "pdf-lib"
import type { BookDesign } from "./book-design"
import { buildBookPdfBytes } from "./compile-book-pdf"
import type { CompileBundle } from "./compile-pipeline"
import {
  embedPdfFonts,
  layoutPdf,
  leftMarginOf,
  LETTER_SPEC,
  missingCharactersMessage,
  pdfBlocksFromHtml,
  type PdfLayoutSource,
  type PdfPageSpec,
} from "./pdf-layout"

export const manuscriptTextForPdf = (html: string): string => {
  return pdfBlocksFromHtml(html || "")
    .filter((block) => block.kind !== "page-break")
    .map((block) => block.text)
    .join("\n\n")
}

export const pdfLayoutSource = (bundle: Pick<CompileBundle, "title" | "preset" | "segments">): PdfLayoutSource => ({
  title: bundle.title,
  includeSynopsis: bundle.preset.includeSynopsis,
  segments: bundle.segments,
})

/* ---------- page sizes ---------------------------------------------------------- */

// US Letter is the manuscript, for agents and editors. The rest are print-ready interiors in common book
// trim sizes: the PDF's pages are the trim size, as KDP and IngramSpark expect without bleed.
export type PdfTrimId = "letter" | "5x8" | "5.25x8" | "5.5x8.5" | "6x9"

const INCH = 72

export const PDF_TRIMS: { id: PdfTrimId; label: string; width: number; height: number; print: boolean }[] = [
  { id: "letter", label: "Manuscript, US Letter (8.5 × 11 in)", width: 8.5 * INCH, height: 11 * INCH, print: false },
  { id: "5x8", label: "Book, 5 × 8 in", width: 5 * INCH, height: 8 * INCH, print: true },
  { id: "5.25x8", label: "Book, 5.25 × 8 in", width: 5.25 * INCH, height: 8 * INCH, print: true },
  { id: "5.5x8.5", label: "Book, 5.5 × 8.5 in", width: 5.5 * INCH, height: 8.5 * INCH, print: true },
  { id: "6x9", label: "Book, 6 × 9 in (most common)", width: 6 * INCH, height: 9 * INCH, print: true },
]

export const pdfTrimOf = (id: PdfTrimId | undefined) => PDF_TRIMS.find((trim) => trim.id === id) ?? PDF_TRIMS[0]

// The inside margin grows with the page count, because a thicker book curls more into its spine. These
// are KDP's minimum gutters plus a quarter inch, which also meets IngramSpark's.
export const insideMarginFor = (pageCount: number) => {
  const gutter = pageCount <= 150 ? 0.375 : pageCount <= 300 ? 0.5 : pageCount <= 500 ? 0.625 : pageCount <= 700 ? 0.75 : 0.875
  return (gutter + 0.25) * INCH
}

export const bookPageSpec = (trim: { width: number; height: number }, pageCount: number): PdfPageSpec => ({
  width: trim.width,
  height: trim.height,
  top: 0.75 * INCH,
  bottom: 0.75 * INCH,
  inside: insideMarginFor(pageCount),
  outside: 0.5 * INCH,
  mirrored: true,
  bodySize: 11,
  lineHeight: 15,
  paragraphGap: 4,
  headingSize: 15,
  titleSize: 22,
  book: true,
})

// A book size with a book design that's on is typeset as a designed book (lib/book-typeset.ts); the
// manuscript, and books without a design, are laid out as before.
export const buildPdfBytes = async (
  bundle: CompileBundle,
  options: { trim?: PdfTrimId; design?: BookDesign | null; author?: string } = {},
): Promise<Uint8Array> => {
  const trim = pdfTrimOf(options.trim)
  if (trim.print && options.design?.enabled) {
    return buildBookPdfBytes(bundle, { design: options.design, author: options.author ?? "", specFor: (pageCount) => bookPageSpec(trim, pageCount) })
  }
  const pdf = await PDFDocument.create()
  const fonts = await embedPdfFonts(pdf)
  const source = pdfLayoutSource(bundle)

  let spec: PdfPageSpec = trim.print ? bookPageSpec(trim, 0) : LETTER_SPEC
  let layout = layoutPdf(source, fonts, { keepLines: true, checkGlyphs: true, page: spec })
  // The page count sets the inside margin, which can change the page count: settle it in a few passes.
  for (let pass = 0; trim.print && pass < 3; pass += 1) {
    const next = bookPageSpec(trim, layout.pageCount)
    if (next.inside === spec.inside) break
    spec = next
    layout = layoutPdf(source, fonts, { keepLines: true, checkGlyphs: true, page: spec })
  }
  if (layout.missingCharacters.length > 0) {
    throw new Error(missingCharactersMessage(layout.missingCharacters))
  }

  const ink = rgb(0.07, 0.07, 0.07)
  layout.pages.forEach((laidOut, index) => {
    const page = pdf.addPage([spec.width, spec.height])
    for (const line of laidOut.lines) {
      page.drawText(line.text, {
        x: line.x,
        y: line.y,
        size: line.size,
        font: line.weight === "bold" ? fonts.bold : fonts.regular,
        color: ink,
      })
    }
    // A book numbers its pages, at the foot, leaving the title page and blank pages unnumbered.
    const number = index + 1
    if (spec.book && number > 1 && laidOut.lines.length > 0) {
      const label = String(number)
      const size = 9
      const width = fonts.regular.widthOfTextAtSize(label, size)
      const left = leftMarginOf(spec, number)
      const textWidth = spec.width - spec.inside - spec.outside
      page.drawText(label, { x: left + (textWidth - width) / 2, y: spec.bottom / 2, size, font: fonts.regular, color: ink })
    }
  })

  pdf.setTitle(bundle.title)
  pdf.setCreator("Ascrivia")
  return pdf.save()
}
