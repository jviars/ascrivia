// A designed EPUB: the same book design as the print-ready PDF, for e-readers.
// Chapter openings, scene-break ornaments, a drop cap and small capitals, indented or spaced
// paragraphs, a title page, copyright page, dedication, epigraph and contents before the story, and
// acknowledgments, About the author and Also by after it. E-readers set the type themselves, so the
// design is CSS and markup; the ornament travels as an SVG file so it looks the same everywhere.

import JSZip from "jszip"
import { alsoByTitles, chapterLabel, copyrightLines, isBareChapterTitle, type BookDesign } from "./book-design"
import { bookBlocksFromHtml, smartenRuns, smartenText, type BookBlock, type BookRun } from "./book-html"
import { ornamentSvg } from "./book-ornaments"
import { segmentText, type CompileBundle } from "./compile-pipeline"

const escapeXml = (value: string): string =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;")

interface EpubPage {
  id: string
  file: string
  title: string
  body: string
  // Listed in the contents, and how deep.
  contents: boolean
  role: "front" | "body" | "back"
}

const LEAD_IN_WORDS = 3

export function buildDesignedEpubFiles(bundle: CompileBundle, design: BookDesign, author: string, now = new Date()) {
  const smart = (runs: BookRun[]) => (design.smartPunctuation ? smartenRuns(runs) : runs)
  const smartText = (text: string) => (design.smartPunctuation ? smartenText(text) : text)
  const hasOrnament = design.ornament !== "space"
  const ornamentHtml = hasOrnament
    ? '<div class="scene-break" role="separator"><img src="images/ornament.svg" alt="* * *" /></div>'
    : '<div class="scene-break scene-space" role="separator"></div>'

  const runsHtml = (runs: BookRun[]) =>
    runs
      .map((run) => {
        let html = run.text
          .split("\n")
          .map((part) => escapeXml(part))
          .join("<br/>")
        if (run.italic) html = `<em>${html}</em>`
        if (run.bold) html = `<strong>${html}</strong>`
        return html
      })
      .join("")

  // The opening paragraph: a drop cap, then the first words in small capitals.
  const openingHtml = (runs: BookRun[]) => {
    const [first, ...rest] = runs
    if (!first) return ""
    let text = first.text
    let drop = ""
    if (design.dropCaps) {
      const match = /^([“‘"'(]*)([\p{L}\p{N}])/u.exec(text)
      if (match) {
        drop = `<span class="dropcap">${escapeXml(match[0])}</span>`
        text = text.slice(match[0].length)
      }
    }
    let lead = ""
    if (design.leadIn) {
      const words = text.match(/^\S*(?:\s+\S+){0,2}/u)?.[0] ?? ""
      const count = words.split(/\s+/).filter(Boolean).length
      if (words && count <= LEAD_IN_WORDS) {
        lead = `<span class="lead-in">${escapeXml(words)}</span>`
        text = text.slice(words.length)
      }
    }
    const firstHtml = drop + lead + runsHtml([{ ...first, text }]).replace(/^<em><\/em>|^<strong><\/strong>/, "")
    const wrapped = first.italic ? `<em>${firstHtml}</em>` : firstHtml
    return wrapped + runsHtml(rest)
  }

  const alignClass = (align: string | null) => (align && align !== "left" ? ` align-${align}` : "")

  const blocksHtml = (blocks: BookBlock[], opening: boolean): string => {
    const parts: string[] = []
    let afterBreak = true
    let firstText = opening
    for (const block of blocks) {
      if (block.kind === "page-break") {
        parts.push('<div class="page-break"></div>')
        afterBreak = true
        continue
      }
      if (block.kind === "scene-break") {
        parts.push(ornamentHtml)
        afterBreak = true
        continue
      }
      const runs = smart(block.runs)
      if (block.kind === "heading") {
        parts.push(`<h3 class="subhead${alignClass(block.align)}">${runsHtml(runs)}</h3>`)
        afterBreak = true
        continue
      }
      if (block.kind === "quote") {
        parts.push(`<blockquote><p class="${alignClass(block.align).trim()}">${runsHtml(runs)}</p></blockquote>`)
        afterBreak = true
        continue
      }
      if (block.kind === "list-item") {
        parts.push(`<p class="list-item">${escapeXml(block.marker)} ${runsHtml(runs)}</p>`)
        afterBreak = false
        continue
      }
      const classes = [afterBreak ? "first" : "", alignClass(block.align).trim()].filter(Boolean)
      if (firstText && block.align !== "center" && block.align !== "right") {
        parts.push(`<p class="${[...classes, "opening"].join(" ")}">${openingHtml(runs)}</p>`)
        firstText = false
      } else {
        parts.push(classes.length > 0 ? `<p class="${classes.join(" ")}">${runsHtml(runs)}</p>` : `<p>${runsHtml(runs)}</p>`)
      }
      afterBreak = block.align === "center" || block.align === "right"
    }
    return parts.join("\n")
  }

  const plainParagraphs = (text: string, className = "") =>
    text
      .trim()
      .split(/\r?\n/)
      .map((line) => (line.trim() ? `<p${className ? ` class="${className}"` : ""}>${escapeXml(smartText(line.trim()))}</p>` : ""))
      .filter(Boolean)
      .join("\n")

  const front: EpubPage[] = []
  const story: EpubPage[] = []
  const back: EpubPage[] = []
  let fileNumber = 0
  const page = (title: string, body: string, role: EpubPage["role"], contents: boolean, id?: string): EpubPage => {
    fileNumber += 1
    const file = `${role === "body" ? "chapter" : role}-${String(fileNumber).padStart(3, "0")}.xhtml`
    return { id: id ?? `p${fileNumber}`, file, title, body, contents, role }
  }

  if (design.front.titlePage) {
    const lines = [
      `<h1 class="book-title">${escapeXml(smartText(bundle.title))}</h1>`,
      design.subtitle.trim() ? `<p class="book-subtitle">${escapeXml(smartText(design.subtitle.trim()))}</p>` : "",
      author ? `<p class="book-author">${escapeXml(author)}</p>` : "",
      design.front.publisher.trim() ? `<p class="book-publisher">${escapeXml(smartText(design.front.publisher.trim()))}</p>` : "",
    ].filter(Boolean)
    front.push(page("Title Page", `<section class="title-page" epub:type="titlepage">\n${lines.join("\n")}\n</section>`, "front", false))
  }
  if (design.front.copyright) {
    const paragraphs = copyrightLines(design, author, "ebook", now)
      .join("\n")
      .split(/\n\n/)
      .map((chunk) => `<p>${chunk.split("\n").map((line) => escapeXml(smartText(line))).join("<br/>")}</p>`)
      .join("\n")
    front.push(page("Copyright", `<section class="copyright-page" epub:type="copyright-page">\n${paragraphs}\n</section>`, "front", false))
  }
  if (design.front.dedication.trim()) {
    front.push(page("Dedication", `<section class="dedication" epub:type="dedication">\n${plainParagraphs(design.front.dedication)}\n</section>`, "front", false))
  }
  if (design.front.epigraph.trim()) {
    const source = design.front.epigraphSource.trim()
    front.push(
      page(
        "Epigraph",
        `<section class="epigraph" epub:type="epigraph">\n${plainParagraphs(design.front.epigraph)}${source ? `\n<p class="epigraph-source">— ${escapeXml(smartText(source))}</p>` : ""}\n</section>`,
        "front",
        false,
      ),
    )
  }

  // The story: a file for each part and chapter, scenes joined by the ornament.
  const segments = bundle.segments
  const isPart = (index: number) => {
    const level = segments[index].level
    for (let next = index + 1; next < segments.length; next += 1) {
      if (segments[next].sectionType === "chapter") return segments[next].level > level
    }
    return false
  }
  let chapterNumber = 0
  let current: { page: EpubPage; parts: string[]; hasText: boolean; opening: boolean } | null = null
  const finishChapter = () => {
    if (!current) return
    current.page.body = current.parts.join("\n")
    current = null
  }
  const matterPage = (title: string, blocks: BookBlock[], role: "front" | "back") => {
    const heading = title ? `<h1 class="matter-title">${escapeXml(smartText(title))}</h1>\n` : ""
    const made = page(title || (role === "front" ? "Front matter" : "Back matter"), `<section class="matter">\n${heading}${blocksHtml(blocks, false)}\n</section>`, role, role === "back" && Boolean(title))
    ;(role === "front" ? front : back).push(made)
  }

  segments.forEach((segment, index) => {
    const blocks = segment.kind === "document" && segment.includeText ? bookBlocksFromHtml(segmentText(segment)) : []
    const synopsis = bundle.preset.includeSynopsis && segment.kind === "document" ? segment.synopsis?.trim() ?? "" : ""
    if (segment.sectionType === "front-matter" || segment.sectionType === "back-matter") {
      if (segment.kind === "folder") return
      finishChapter()
      matterPage(segment.includeTitle ? segment.title : "", blocks, segment.sectionType === "front-matter" ? "front" : "back")
      return
    }
    if (segment.sectionType === "chapter") {
      if (segment.kind === "folder" && isPart(index)) {
        finishChapter()
        const ornament = hasOrnament ? '<p class="part-ornament"><img src="images/ornament.svg" alt="" /></p>' : ""
        story.push(page(segment.title, `<section class="part" epub:type="part">\n<h1 class="part-title">${escapeXml(smartText(segment.title))}</h1>\n${ornament}\n</section>`, "body", true, segment.id))
        return
      }
      finishChapter()
      chapterNumber += 1
      const label = chapterLabel(design.chapterNumbering, chapterNumber)
      const title = segment.includeTitle && !(label && isBareChapterTitle(segment.title)) ? smartText(segment.title) : ""
      const ornament = hasOrnament ? '<p class="chapter-ornament"><img src="images/ornament.svg" alt="" /></p>' : ""
      const head =
        design.chapterStyle === "modern"
          ? [label ? `<p class="chapter-number">${chapterNumber}</p>` : "", title ? `<h1 class="chapter-title">${escapeXml(title)}</h1>` : "", '<hr class="chapter-rule" />']
          : design.chapterStyle === "ornate"
            ? [ornament, label ? `<p class="chapter-label">${escapeXml(label)}</p>` : "", title ? `<h1 class="chapter-title">${escapeXml(title)}</h1>` : "", ornament]
            : [label ? `<p class="chapter-label">${escapeXml(label)}</p>` : "", title ? `<h1 class="chapter-title">${escapeXml(title)}</h1>` : ""]
      // A chapter needs a heading element for e-readers' navigation, even one with no title.
      const heading = title ? head : [...head.filter((part) => !part.startsWith("<h1")), `<h1 class="chapter-title visually-hidden">${escapeXml(label || segment.title)}</h1>`]
      const made = page(title || label || segment.title, "", "body", true, segment.id)
      story.push(made)
      current = { page: made, parts: [`<header class="chapter-head ${design.chapterStyle}">\n${heading.filter(Boolean).join("\n")}\n</header>`], hasText: false, opening: true }
      if (segment.kind !== "document") return
    } else if (segment.kind === "folder") {
      return
    }
    if (blocks.length === 0 && !synopsis) return
    if (!current) {
      const made = page(segment.displayTitle || segment.title || bundle.title, "", "body", Boolean(segment.displayTitle), segment.id)
      story.push(made)
      current = { page: made, parts: [], hasText: false, opening: false }
    } else if (current.hasText) {
      current.parts.push(ornamentHtml)
    }
    const sceneTitle = segment.sectionType !== "chapter" && design.sceneTitles && segment.displayTitle ? `<h2 class="scene-title">${escapeXml(smartText(segment.displayTitle))}</h2>` : ""
    if (sceneTitle) current.parts.push(sceneTitle)
    if (synopsis) current.parts.push(`<p class="synopsis"><em>${escapeXml(smartText(synopsis))}</em></p>`)
    current.parts.push(blocksHtml(blocks, current.opening && (design.dropCaps || design.leadIn)))
    current.opening = false
    current.hasText = true
  })
  finishChapter()

  if (design.back.acknowledgments.trim()) {
    back.push(page("Acknowledgments", `<section class="matter">\n<h1 class="matter-title">Acknowledgments</h1>\n${plainParagraphs(design.back.acknowledgments)}\n</section>`, "back", true))
  }
  if (design.back.aboutAuthor.trim()) {
    back.push(page("About the Author", `<section class="matter">\n<h1 class="matter-title">About the Author</h1>\n${plainParagraphs(design.back.aboutAuthor)}\n</section>`, "back", true))
  }
  const alsoBy = alsoByTitles(design)
  if (alsoBy.length > 0) {
    const title = author ? `Also by ${author}` : "Also by the Author"
    const list = alsoBy.map((line) => `<p class="also-by-title">${escapeXml(smartText(line))}</p>`).join("\n")
    back.push(page(title, `<section class="matter also-by">\n<h1 class="matter-title">${escapeXml(title)}</h1>\n${list}\n</section>`, "back", true))
  }

  if (story.length === 0) story.push(page(bundle.title, `<h1 class="chapter-title">${escapeXml(bundle.title)}</h1>`, "body", true))

  return { front, story, back, css: designedCss(design), ornament: ornamentSvg(design.ornament) }
}

const designedCss = (design: BookDesign) =>
  [
    "body { font-family: Georgia, 'Times New Roman', serif; line-height: 1.5; margin: 0 5%; }",
    design.paragraphs === "indented" ? "p { margin: 0; text-indent: 1.5em; }" : "p { margin: 0 0 0.9em; text-indent: 0; }",
    design.justify ? "p { text-align: justify; -webkit-hyphens: auto; hyphens: auto; }" : "p { text-align: left; }",
    "p.first, p.opening, .matter p, .title-page p, .copyright-page p, .dedication p, .epigraph p, p.list-item, blockquote p { text-indent: 0; }",
    ".align-center { text-align: center; text-indent: 0; } .align-right { text-align: right; text-indent: 0; } .align-justify { text-align: justify; }",
    "blockquote { margin: 1em 1.5em; }",
    "h3.subhead { font-size: 1em; font-weight: bold; margin: 1.4em 0 0.6em; }",
    ".chapter-head { margin: 3em 0 2.2em; page-break-before: always; break-before: page; }",
    ".chapter-head.classic, .chapter-head.ornate, .chapter-head.simple { text-align: center; }",
    ".chapter-label { text-indent: 0; text-align: center; text-transform: uppercase; letter-spacing: 0.2em; font-size: 0.82em; margin: 0 0 1em; }",
    ".chapter-title { font-weight: normal; font-size: 1.55em; margin: 0; line-height: 1.25; }",
    ".chapter-head.ornate .chapter-title { text-transform: uppercase; letter-spacing: 0.08em; font-size: 1.2em; }",
    ".chapter-head.simple .chapter-title { font-weight: bold; font-size: 1.4em; }",
    ".chapter-head.modern { text-align: left; }",
    ".chapter-number { text-indent: 0; text-align: left; font-size: 3.2em; font-weight: bold; line-height: 1; margin: 0 0 0.3em; }",
    ".chapter-head.modern .chapter-title { font-size: 1.35em; }",
    "hr.chapter-rule { width: 3.5em; margin: 0.8em 0 0; border: 0; border-top: 1px solid currentColor; text-align: left; }",
    ".chapter-ornament, .part-ornament { text-align: center; text-indent: 0; margin: 0.8em 0; }",
    ".chapter-ornament img, .part-ornament img { height: 0.9em; width: auto; }",
    ".scene-break { text-align: center; margin: 1em 0; }",
    ".scene-break img { height: 0.8em; width: auto; }",
    ".scene-space { height: 1.5em; }",
    ".scene-title { text-align: center; font-size: 1em; font-weight: bold; margin: 0 0 1em; }",
    ".dropcap { float: left; font-size: 3.4em; line-height: 0.82; margin: 0.06em 0.08em 0 0; }",
    ".lead-in { font-variant: small-caps; letter-spacing: 0.04em; }",
    ".page-break { page-break-after: always; break-after: page; }",
    ".title-page { text-align: center; margin-top: 30%; }",
    ".book-title { font-weight: normal; font-size: 2em; margin: 0 0 0.4em; }",
    ".book-subtitle { font-style: italic; text-align: center; margin: 0 0 3em; }",
    ".book-author { text-transform: uppercase; letter-spacing: 0.18em; text-align: center; margin: 0 0 4em; }",
    ".book-publisher { font-size: 0.85em; letter-spacing: 0.06em; text-align: center; }",
    ".copyright-page { font-size: 0.8em; margin-top: 50%; }",
    ".copyright-page p { margin: 0 0 1em; text-align: left; }",
    ".dedication, .epigraph { margin: 30% 10% 0; text-align: center; font-style: italic; }",
    ".dedication p, .epigraph p { text-align: center; }",
    ".epigraph-source { font-style: normal; text-align: right !important; margin-top: 0.8em !important; }",
    ".matter-title { font-weight: normal; font-size: 1em; text-transform: uppercase; letter-spacing: 0.18em; text-align: center; margin: 3em 0 2em; }",
    ".matter p { margin: 0 0 0.9em; }",
    ".also-by-title { text-align: center; font-style: italic; }",
    ".part { text-align: center; margin-top: 35%; }",
    ".part-title { font-weight: normal; font-size: 1.3em; text-transform: uppercase; letter-spacing: 0.2em; }",
    ".synopsis { text-indent: 0; margin-bottom: 1em; }",
    ".visually-hidden { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }",
    "nav#toc ol { list-style: none; padding: 0; } nav#toc li { margin: 0.4em 0; } nav#toc h1 { font-weight: normal; font-size: 1em; text-transform: uppercase; letter-spacing: 0.18em; text-align: center; margin: 3em 0 2em; }",
    "nav#landmarks { display: none; }",
  ].join("\n")

export type DesignedEpub = ReturnType<typeof buildDesignedEpubFiles>

const xhtml = (title: string, body: string) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="en" lang="en">
  <head>
    <meta charset="utf-8" />
    <title>${escapeXml(title)}</title>
    <link rel="stylesheet" type="text/css" href="styles.css" />
  </head>
  <body>
${body}
  </body>
</html>`

export async function buildDesignedEpubBlob(bundle: CompileBundle, design: BookDesign, author: string): Promise<Blob> {
  const built = buildDesignedEpubFiles(bundle, design, author)
  const zip = new JSZip()
  const isbn = design.front.isbnEbook.replace(/[^0-9xX]/g, "")
  const identifier = isbn ? `urn:isbn:${isbn}` : `urn:uuid:ascrivia-${bundle.fileNameBase.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`
  const modified = new Date().toISOString().replace(/\.\d{3}Z$/, "Z")
  const pages = [...built.front, ...built.story, ...built.back]
  const listed = pages.filter((entry) => entry.contents)
  const firstStory = built.story[0]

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
  zip.file("OEBPS/styles.css", built.css)
  if (built.ornament) zip.file("OEBPS/images/ornament.svg", built.ornament)
  for (const entry of pages) zip.file(`OEBPS/${entry.file}`, xhtml(entry.title, entry.body))

  const navItems = listed.map((entry) => `<li><a href="${entry.file}">${escapeXml(entry.title)}</a></li>`).join("\n        ")
  zip.file(
    "OEBPS/nav.xhtml",
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="en" lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Contents</title>
    <link rel="stylesheet" type="text/css" href="styles.css" />
  </head>
  <body>
    <nav epub:type="toc" id="toc">
      <h1>Contents</h1>
      <ol>
        ${navItems || `<li><a href="${pages[0].file}">${escapeXml(bundle.title)}</a></li>`}
      </ol>
    </nav>
    <nav epub:type="landmarks" id="landmarks" hidden="hidden">
      <ol>
        <li><a epub:type="toc" href="nav.xhtml">Contents</a></li>
        ${firstStory ? `<li><a epub:type="bodymatter" href="${firstStory.file}">Start reading</a></li>` : ""}
      </ol>
    </nav>
  </body>
</html>`,
  )

  const manifest = [
    `<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>`,
    `<item id="css" href="styles.css" media-type="text/css"/>`,
    ...(built.ornament ? [`<item id="ornament" href="images/ornament.svg" media-type="image/svg+xml"/>`] : []),
    ...pages.map((entry, index) => `<item id="page${index + 1}" href="${entry.file}" media-type="application/xhtml+xml"/>`),
  ].join("\n    ")
  // The contents page sits after the front matter, where a printed book has it.
  const spine = [
    ...built.front.map((entry) => `<itemref idref="page${pages.indexOf(entry) + 1}"/>`),
    ...(design.front.contents && listed.length > 1 ? [`<itemref idref="nav"/>`] : []),
    ...[...built.story, ...built.back].map((entry) => `<itemref idref="page${pages.indexOf(entry) + 1}"/>`),
  ].join("\n    ")
  const holder = design.front.copyrightHolder.trim() || author
  const metadata = [
    `<dc:identifier id="bookid">${escapeXml(identifier)}</dc:identifier>`,
    `<dc:title>${escapeXml(bundle.title)}</dc:title>`,
    `<dc:language>en</dc:language>`,
    author ? `<dc:creator id="author">${escapeXml(author)}</dc:creator>` : "",
    design.front.publisher.trim() ? `<dc:publisher>${escapeXml(design.front.publisher.trim())}</dc:publisher>` : "",
    holder ? `<dc:rights>Copyright © ${escapeXml(design.front.copyrightYear.trim() || String(new Date().getFullYear()))} ${escapeXml(holder)}</dc:rights>` : "",
    `<meta property="dcterms:modified">${modified}</meta>`,
  ]
    .filter(Boolean)
    .join("\n    ")

  zip.file(
    "OEBPS/content.opf",
    `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" unique-identifier="bookid" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    ${metadata}
  </metadata>
  <manifest>
    ${manifest}
  </manifest>
  <spine>
    ${spine}
  </spine>
</package>`,
  )

  return zip.generateAsync({ type: "blob", mimeType: "application/epub+zip" })
}
