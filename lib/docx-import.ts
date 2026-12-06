import JSZip from "jszip"

export type DocxSplitMode = "auto" | "h1" | "h2"

export interface ImportSection {
  title: string
  html: string
  children?: ImportSection[]
}

export interface DocxImportResult {
  title: string
  sections: ImportSection[]
  paragraphCount: number
  headingCount: number
}

interface DocxParagraph {
  text: string
  html: string
  headingLevel: number | null
}

const W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"

const decodeXmlEntities = (value: string): string => {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
}

const escapeHtml = (value: string): string => {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

const stripTags = (value: string): string => value.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()

const extractAttribute = (tag: string, name: string): string | null => {
  const match = tag.match(new RegExp(`${name}="([^"]*)"`))
  return match ? match[1] : null
}

const collectParagraphXml = (documentXml: string): string[] => {
  const paragraphs: string[] = []
  const pattern = /<w:p[\s>][\s\S]*?<\/w:p>/g
  let match: RegExpExecArray | null
  while ((match = pattern.exec(documentXml))) {
    paragraphs.push(match[0])
  }
  return paragraphs
}

const headingLevelFromStyle = (styleId: string | null, outlineLevel: string | null): number | null => {
  if (outlineLevel !== null) {
    const parsed = Number.parseInt(outlineLevel, 10)
    if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 5) {
      return parsed + 1
    }
  }

  if (!styleId) return null
  const compact = styleId.replace(/\s+/g, "").toLowerCase()
  if (compact === "title" || compact === "heading1" || compact === "h1" || compact.endsWith("heading1")) return 1
  if (compact === "heading2" || compact === "h2" || compact.endsWith("heading2")) return 2
  if (compact === "heading3" || compact === "h3" || compact.endsWith("heading3")) return 3
  const numbered = compact.match(/heading([1-6])/)
  if (numbered) return Number.parseInt(numbered[1], 10)
  return null
}

const paragraphToHtml = (paragraphXml: string): { text: string; html: string } => {
  const runs: string[] = []
  const runPattern = /<w:r[\s>][\s\S]*?<\/w:r>/g
  let runMatch: RegExpExecArray | null

  while ((runMatch = runPattern.exec(paragraphXml))) {
    const runXml = runMatch[0]
    const runProps = runXml.match(/<w:rPr[\s>][\s\S]*?<\/w:rPr>/)?.[0] ?? ""
    const isBold = /<w:b(?:\s[^/]*?)?(?:\s*\/>|>)/.test(runProps) && !/<w:b\s[^>]*w:val="(?:0|false)"/i.test(runProps)
    const isItalic = /<w:i(?:\s[^/]*?)?(?:\s*\/>|>)/.test(runProps) && !/<w:i\s[^>]*w:val="(?:0|false)"/i.test(runProps)
    const isUnderline = /<w:u(?:\s[^/]*?)?(?:\s*\/>|>)/.test(runProps) && !/<w:u\s[^>]*w:val="(?:none|0)"/i.test(runProps)

    const texts: string[] = []
    const textPattern = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g
    let textMatch: RegExpExecArray | null
    while ((textMatch = textPattern.exec(runXml))) {
      texts.push(decodeXmlEntities(textMatch[1]))
    }
    if (/<w:tab(?:\s[^/]*?)?(?:\s*\/>|>)/.test(runXml)) {
      texts.unshift("\t")
    }
    if (/<w:br(?:\s[^/]*?)?(?:\s*\/>|>)/.test(runXml)) {
      texts.push("\n")
    }

    let content = escapeHtml(texts.join(""))
    if (!content) continue
    if (isBold) content = `<strong>${content}</strong>`
    if (isItalic) content = `<em>${content}</em>`
    if (isUnderline) content = `<u>${content}</u>`
    runs.push(content)
  }

  const htmlInner = runs.join("").replace(/\n/g, "<br/>")
  const text = stripTags(htmlInner)
  return { text, html: htmlInner ? `<p>${htmlInner}</p>` : "" }
}

export const parseDocxParagraphs = (documentXml: string): DocxParagraph[] => {
  return collectParagraphXml(documentXml).map((paragraphXml) => {
    const styleTag = paragraphXml.match(/<w:pStyle\b[^>]*\/>/)?.[0] ?? paragraphXml.match(/<w:pStyle\b[^>]*>[\s\S]*?<\/w:pStyle>/)?.[0]
    const outlineTag = paragraphXml.match(/<w:outlineLvl\b[^>]*\/>/)?.[0]
    const styleId = styleTag ? extractAttribute(styleTag, "w:val") : null
    const outlineLevel = outlineTag ? extractAttribute(outlineTag, "w:val") : null
    const { text, html } = paragraphToHtml(paragraphXml)
    return {
      text,
      html,
      headingLevel: headingLevelFromStyle(styleId, outlineLevel),
    }
  }).filter((paragraph) => paragraph.text.length > 0 || paragraph.headingLevel !== null)
}

const joinHtml = (paragraphs: DocxParagraph[]): string => {
  return paragraphs.map((paragraph) => paragraph.html).filter(Boolean).join("")
}

const makeSection = (title: string, body: DocxParagraph[], children?: ImportSection[]): ImportSection => {
  return {
    title: title.trim() || "Untitled Section",
    html: joinHtml(body),
    children: children && children.length > 0 ? children : undefined,
  }
}

export const splitParagraphsIntoSections = (paragraphs: DocxParagraph[], mode: DocxSplitMode): ImportSection[] => {
  const hasH1 = paragraphs.some((paragraph) => paragraph.headingLevel === 1)
  const hasH2 = paragraphs.some((paragraph) => paragraph.headingLevel === 2)
  const resolvedMode: "h1-nested" | "h1" | "h2" | "single" =
    mode === "h1"
      ? "h1"
      : mode === "h2"
        ? "h2"
        : hasH1 && hasH2
          ? "h1-nested"
          : hasH1
            ? "h1"
            : hasH2
              ? "h2"
              : "single"

  if (resolvedMode === "single") {
    const title = paragraphs.find((paragraph) => paragraph.text)?.text.slice(0, 80) || "Imported Document"
    return [makeSection(title, paragraphs.filter((paragraph) => paragraph.headingLevel === null))]
  }

  if (resolvedMode === "h1" || resolvedMode === "h2") {
    const targetLevel = resolvedMode === "h1" ? 1 : 2
    const sections: ImportSection[] = []
    let currentTitle = "Imported Document"
    let currentBody: DocxParagraph[] = []
    let started = false

    const flush = () => {
      if (!started && currentBody.length === 0) return
      sections.push(makeSection(currentTitle, currentBody))
      currentBody = []
    }

    for (const paragraph of paragraphs) {
      if (paragraph.headingLevel === targetLevel) {
        if (started || currentBody.length > 0) flush()
        currentTitle = paragraph.text || currentTitle
        started = true
        continue
      }
      currentBody.push(paragraph)
    }
    flush()
    return sections.length > 0 ? sections : [makeSection("Imported Document", paragraphs)]
  }

  const chapters: ImportSection[] = []
  let chapterTitle = "Chapter 1"
  let chapterIntro: DocxParagraph[] = []
  let scenes: ImportSection[] = []
  let sceneTitle = ""
  let sceneBody: DocxParagraph[] = []
  let inChapter = false

  const flushScene = () => {
    if (!sceneTitle && sceneBody.length === 0) return
    scenes.push(makeSection(sceneTitle || "Scene", sceneBody))
    sceneTitle = ""
    sceneBody = []
  }

  const flushChapter = () => {
    flushScene()
    if (!inChapter && chapterIntro.length === 0 && scenes.length === 0) return

    if (scenes.length === 0) {
      chapters.push(makeSection(chapterTitle, chapterIntro))
    } else {
      const children = [...scenes]
      if (chapterIntro.length > 0) {
        children.unshift(makeSection(`${chapterTitle} intro`, chapterIntro))
      }
      chapters.push({
        title: chapterTitle,
        html: "",
        children,
      })
    }

    chapterIntro = []
    scenes = []
  }

  for (const paragraph of paragraphs) {
    if (paragraph.headingLevel === 1) {
      if (inChapter || chapterIntro.length > 0 || scenes.length > 0) flushChapter()
      chapterTitle = paragraph.text || "Untitled Chapter"
      inChapter = true
      continue
    }
    if (paragraph.headingLevel === 2) {
      if (sceneTitle || sceneBody.length > 0) flushScene()
      sceneTitle = paragraph.text || "Untitled Scene"
      continue
    }
    if (sceneTitle) {
      sceneBody.push(paragraph)
    } else {
      chapterIntro.push(paragraph)
    }
  }
  flushChapter()

  if (chapters.length === 0) {
    return [makeSection("Imported Document", paragraphs)]
  }

  return chapters
}

export const importDocxFromArrayBuffer = async (
  buffer: ArrayBuffer,
  options?: { splitMode?: DocxSplitMode; fileName?: string },
): Promise<DocxImportResult> => {
  const zip = await JSZip.loadAsync(buffer)
  const documentFile = zip.file("word/document.xml")
  if (!documentFile) {
    throw new Error("This file does not look like a Word document (missing word/document.xml).")
  }

  const documentXml = await documentFile.async("string")
  const paragraphs = parseDocxParagraphs(documentXml)
  const sections = splitParagraphsIntoSections(paragraphs, options?.splitMode ?? "auto")
  const fallbackTitle = (options?.fileName || "Imported Document").replace(/\.docx$/i, "")

  if (sections.length === 1 && !sections[0].title) {
    sections[0].title = fallbackTitle
  }

  return {
    title: sections[0]?.title || fallbackTitle,
    sections,
    paragraphCount: paragraphs.length,
    headingCount: paragraphs.filter((paragraph) => paragraph.headingLevel !== null).length,
  }
}

export const buildMinimalDocx = async (paragraphs: Array<{ text: string; style?: "Heading1" | "Heading2" | "Normal" }>): Promise<ArrayBuffer> => {
  const zip = new JSZip()
  const body = paragraphs
    .map((paragraph) => {
      const styleXml = paragraph.style && paragraph.style !== "Normal" ? `<w:pPr><w:pStyle w:val="${paragraph.style}"/></w:pPr>` : ""
      return `<w:p>${styleXml}<w:r><w:t xml:space="preserve">${escapeHtml(paragraph.text)}</w:t></w:r></w:p>`
    })
    .join("")

  zip.file(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`,
  )
  zip.file(
    "_rels/.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`,
  )
  zip.file(
    "word/document.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="${W_NS}"><w:body>${body}<w:sectPr/></w:body></w:document>`,
  )

  return zip.generateAsync({ type: "arraybuffer" })
}
