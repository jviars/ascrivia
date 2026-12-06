import HTMLToDOCX from "html-to-docx"
import { APP_NAME } from "./brand"
import { SECTION_BREAK, type CompileBundle } from "./compile-pipeline"

export const DOCX_MIME_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"

const PAGE_BREAK = '<div class="page-break" style="page-break-after: always;"></div>'
const QUOTE_INDENT_PX = 48

const FORMATTING_TAGS: Record<string, string> = { strong: "b", b: "b", em: "i", i: "i", u: "u" }

// Rewrites compiled HTML into what the Word converter reads correctly. It ignores <em>, keeps only the
// innermost of nested bold and italic unless each sits in a span, drops rules and the editor's page
// breaks, and runs a quote's paragraphs together while carrying its italics onto plain words.
export const docxHtml = (html: string): string => {
  // The document's <head> would become an empty first paragraph.
  const body = /<body[^>]*>([\s\S]*)<\/body>/i.exec(html)?.[1] ?? html
  let quotes = 0

  return body.trim().replace(/<(\/?)([a-z][a-z0-9]*)\b([^>]*)>/gi, (tag, closing: string, rawName: string, attributes: string) => {
    const name = rawName.toLowerCase()
    const formatting = FORMATTING_TAGS[name]
    if (formatting) return closing ? `</span></${formatting}>` : `<${formatting}><span>`
    if (name === "hr") return /\bpage-break\b/.test(attributes) ? PAGE_BREAK : `<p style="text-align:center">${SECTION_BREAK}</p>`
    if (name === "blockquote") {
      quotes = Math.max(0, quotes + (closing ? -1 : 1))
      return ""
    }
    if (name === "p" && !closing && quotes > 0) {
      const style = /\sstyle="([^"]*)"/i.exec(attributes)?.[1]?.trim().replace(/;?$/, "; ") ?? ""
      return `<p style="${style}margin-left: ${QUOTE_INDENT_PX * quotes}px">`
    }
    return tag
  })
}

export const buildDocxBlob = async (bundle: Pick<CompileBundle, "html" | "title">): Promise<Blob> => {
  const docx = await HTMLToDOCX(docxHtml(bundle.html), null, { title: bundle.title, creator: APP_NAME })
  return new Blob([docx], { type: DOCX_MIME_TYPE })
}
