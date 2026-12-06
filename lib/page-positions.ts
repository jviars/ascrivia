import type { Node as ProseMirrorNode } from "@tiptap/pm/model"
import { normalizePdfText, type PdfBlockKind, type PdfDocumentPages } from "./pdf-layout"

// A block of the editor's document. `pos` is where its text starts, or the node itself for a page break.
export interface EditorBlock {
  kind: PdfBlockKind
  text: string
  pos: number
}

export const readEditorBlocks = (doc: ProseMirrorNode): EditorBlock[] => {
  const blocks: EditorBlock[] = []
  doc.descendants((node, pos) => {
    if (node.type.name === "pageBreak") {
      blocks.push({ kind: "page-break", text: "", pos })
      return false
    }
    if (node.isTextblock) {
      blocks.push({ kind: node.type.name === "heading" ? "heading" : "paragraph", text: node.textContent, pos: pos + 1 })
      return false
    }
    return true
  })
  return blocks
}

// Where a PDF page begins in the editor's document.
export interface EditorPageStart {
  page: number
  pos: number
  // The page starts at the top of a block; `previousEnd` is where the text before it ends.
  blockStart: boolean
  previousEnd: number | null
  // A manual page break sits just above and already draws a rule.
  afterBreak: boolean
}

// Translates the PDF layout's page starts into editor positions. Returns null when the editor's text no
// longer matches the text that was laid out, so callers keep what they had until a fresh layout arrives.
export const pageStartsForEditor = (blocks: EditorBlock[], pages: PdfDocumentPages): EditorPageStart[] | null => {
  const printed: Array<{ kind: PdfBlockKind; text: string; rawIndex: number[]; pos: number; rawLength: number }> = []
  for (const block of blocks) {
    if (block.kind === "page-break") {
      printed.push({ kind: block.kind, text: "", rawIndex: [], pos: block.pos, rawLength: 0 })
      continue
    }
    const normalized = normalizePdfText(block.text, true)
    if (!normalized.text) continue
    printed.push({ kind: block.kind, ...normalized, pos: block.pos, rawLength: block.text.length })
  }

  if (printed.length !== pages.blocks.length) return null
  for (let index = 0; index < printed.length; index += 1) {
    if (printed[index].kind !== pages.blocks[index].kind || printed[index].text !== pages.blocks[index].text) return null
  }

  const starts: EditorPageStart[] = []
  for (const start of pages.pageStarts) {
    const block = printed[start.block]
    if (!block || block.kind === "page-break") return null
    const rawOffset = block.rawIndex[start.offset] ?? block.rawLength
    const blockStart = start.offset === 0

    let previousEnd: number | null = null
    let afterBreak = false
    for (let index = start.block - 1; index >= 0; index -= 1) {
      const previous = printed[index]
      if (previous.kind === "page-break") {
        afterBreak = blockStart
        continue
      }
      previousEnd = previous.pos + previous.rawLength
      break
    }

    starts.push({
      page: start.page,
      pos: block.pos + rawOffset,
      blockStart,
      previousEnd: blockStart ? previousEnd : null,
      afterBreak,
    })
  }
  return starts
}

export const pageAtPosition = (starts: EditorPageStart[], firstPage: number, pos: number): number => {
  let page = firstPage
  for (const start of starts) {
    if (start.pos > pos) break
    page = start.page
  }
  return page
}

// Where page `page` begins, or null when the document's text starts partway down that page.
export const positionForPage = (starts: EditorPageStart[], page: number): number | null => {
  return starts.find((start) => start.page === page)?.pos ?? null
}
