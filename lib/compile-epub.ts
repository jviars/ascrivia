import JSZip from "jszip"
import type { BookDesign } from "./book-design"
import { buildDesignedEpubBlob } from "./compile-epub-designed"
import { segmentText, type CompileBundle } from "./compile-pipeline"

const escapeXml = (value: string): string => {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;")
}

// Tags the editor writes that carry no attributes worth keeping.
const BARE_TAGS = /^(?:p|div|h[1-6]|strong|em|u|ul|ol|li|blockquote)$/

const htmlToXhtml = (html: string): string => {
  if (!html) return "<p></p>"

  const converted = html
    .replace(/&nbsp;/gi, "&#160;")
    .replace(/<(\/?)([a-z][a-z0-9]*)\b([^>]*)>/gi, (_tag, closing: string, rawName: string, attributes: string) => {
      const name = rawName.toLowerCase()
      if (name === "br") return "<br/>"
      if (name === "hr") return /\bpage-break\b/.test(attributes) ? '<div class="page-break"></div>' : "<hr/>"
      if (name === "img" || name === "span") return ""
      const element = name === "div" ? "p" : name
      if (closing) return `</${element}>`
      const align = /^(?:p|div|h[1-6])$/.test(name) ? /text-align:\s*(left|right|center|justify)/i.exec(attributes)?.[1] : undefined
      if (align) return `<${element} class="align-${align.toLowerCase()}">`
      if (BARE_TAGS.test(name)) return `<${element}>`
      return `<${element}${attributes.replace(/\s(?:data|class|style|id|contenteditable)-?[a-z-]*="[^"]*"/gi, "")}>`
    })

  const withoutEmpty = converted.replace(/<p>\s*<\/p>/gi, "")
  return withoutEmpty.trim() || "<p></p>"
}

const chapterFileName = (index: number): string => `chapter-${String(index + 1).padStart(3, "0")}.xhtml`

interface EpubChapter {
  title: string
  body: string[]
  hasText: boolean
}

// Each file opens on a new page in an e-reader. A titled section starts a file once the one before has
// text, so a chapter's title never sits alone on a page above what it introduces.
const buildChapters = (bundle: CompileBundle): EpubChapter[] => {
  const chapters: EpubChapter[] = []
  let current: EpubChapter | null = null

  for (const segment of bundle.segments) {
    const parts: string[] = []
    if (segment.kind === "document") {
      if (bundle.preset.includeSynopsis && segment.synopsis) {
        parts.push(`<p><em>${escapeXml(segment.synopsis)}</em></p>`)
      }
      const text = segment.includeText ? segmentText(segment) : ""
      if (text) parts.push(htmlToXhtml(text))
    }

    if (!current || (current.hasText && (segment.displayTitle || segment.breakBefore === "page-break"))) {
      current = { title: segment.displayTitle || segment.title, body: [], hasText: false }
      chapters.push(current)
    } else if (segment.breakBefore === "line") {
      current.body.push("<hr/>")
    }

    if (segment.displayTitle) {
      const level = current.body.some((part) => /^<h[1-6]>/.test(part)) ? 2 : 1
      current.body.push(`<h${level}>${escapeXml(segment.displayTitle)}</h${level}>`)
    }
    current.body.push(...parts)
    if (parts.some((part) => part !== "<p></p>")) current.hasText = true
  }

  if (chapters.length === 0) {
    chapters.push({ title: bundle.title, body: [`<h1>${escapeXml(bundle.title)}</h1>`, "<p></p>"], hasText: false })
  }
  return chapters
}

const buildChapterXhtml = (title: string, body: string[]): string => {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="en" lang="en">
  <head>
    <meta charset="utf-8" />
    <title>${escapeXml(title)}</title>
    <link rel="stylesheet" type="text/css" href="styles.css" />
  </head>
  <body>
    ${body.join("\n    ") || "<p></p>"}
  </body>
</html>`
}

const buildNavXhtml = (title: string, chapters: EpubChapter[]): string => {
  const items = chapters
    .map((chapter, index) => `<li><a href="${chapterFileName(index)}">${escapeXml(chapter.title || `Section ${index + 1}`)}</a></li>`)
    .join("\n        ")

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="en" lang="en">
  <head>
    <meta charset="utf-8" />
    <title>${escapeXml(title)} Contents</title>
  </head>
  <body>
    <nav epub:type="toc" id="toc">
      <h1>Contents</h1>
      <ol>
        ${items}
      </ol>
    </nav>
  </body>
</html>`
}

const buildPackageOpf = (title: string, chapters: EpubChapter[], identifier: string, modified: string): string => {
  const manifestItems = [
    `<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>`,
    `<item id="css" href="styles.css" media-type="text/css"/>`,
    ...chapters.map(
      (_chapter, index) =>
        `<item id="chap${index + 1}" href="${chapterFileName(index)}" media-type="application/xhtml+xml"/>`,
    ),
  ].join("\n    ")

  const spineItems = chapters.map((_chapter, index) => `<itemref idref="chap${index + 1}"/>`).join("\n    ")

  return `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" unique-identifier="bookid" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="bookid">${escapeXml(identifier)}</dc:identifier>
    <dc:title>${escapeXml(title)}</dc:title>
    <dc:language>en</dc:language>
    <meta property="dcterms:modified">${modified}</meta>
  </metadata>
  <manifest>
    ${manifestItems}
  </manifest>
  <spine>
    ${spineItems}
  </spine>
</package>`
}

// With a book design that's on (Plus), the EPUB is designed (lib/compile-epub-designed.ts).
export const buildEpubBlob = async (bundle: CompileBundle, options: { design?: BookDesign | null; author?: string } = {}): Promise<Blob> => {
  if (options.design?.enabled) return buildDesignedEpubBlob(bundle, options.design, options.author ?? "")
  const zip = new JSZip()
  const identifier = `urn:uuid:ascrivia-${bundle.fileNameBase.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`
  const modified = new Date().toISOString().replace(/\.\d{3}Z$/, "Z")
  const chapters = buildChapters(bundle)

  zip.file("mimetype", "application/epub+zip", { compression: "STORE" })
  zip.file(
    "META-INF/container.xml",
    `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`,
  )
  zip.file(
    "OEBPS/styles.css",
    [
      "body { font-family: Georgia, serif; line-height: 1.5; }",
      "h1 { font-size: 1.6em; }",
      "h2 { font-size: 1.25em; }",
      "p { margin: 0 0 1em; }",
      "hr { margin: 1.5em auto; width: 30%; }",
      ".page-break { page-break-after: always; break-after: page; }",
      ".align-left { text-align: left; } .align-center { text-align: center; } .align-right { text-align: right; } .align-justify { text-align: justify; }",
    ].join("\n"),
  )
  zip.file("OEBPS/nav.xhtml", buildNavXhtml(bundle.title, chapters))
  zip.file("OEBPS/content.opf", buildPackageOpf(bundle.title, chapters, identifier, modified))

  chapters.forEach((chapter, index) => {
    zip.file(`OEBPS/${chapterFileName(index)}`, buildChapterXhtml(chapter.title || `Section ${index + 1}`, chapter.body))
  })

  return zip.generateAsync({ type: "blob", mimeType: "application/epub+zip" })
}

export const buildEpubBytes = async (bundle: CompileBundle, options: { design?: BookDesign | null; author?: string } = {}): Promise<Uint8Array> => {
  const blob = await buildEpubBlob(bundle, options)
  const buffer = await blob.arrayBuffer()
  return new Uint8Array(buffer)
}
