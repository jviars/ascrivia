// Turns a Standard Ebooks source (content.opf, toc.xhtml and the XHTML files in src/epub/text) into a
// book the e-reader opens: plain chapters of the HTML the reader allows (lib/reader-book.ts).
//
// Chapters follow the book's table of contents, so a collection kept in one file (Keats's poems)
// still reads a poem at a time. The title pages, imprint, colophon and copyright page are left out;
// Ascrivia's own page for the book credits the edition instead. Pictures are left out too: the reader
// shows text only, and an illustrator may have died more recently than the author.

import { Window, type Document, type Element as El, type Node as DomNode } from "happy-dom"
import { htmlToPlainText } from "../../lib/snapshot-utils"

const window = new Window()

const parseXhtml = (xhtml: string): Document => new window.DOMParser().parseFromString(xhtml, "application/xhtml+xml")

export interface SourceBook {
  opf: string
  toc: string
  // File name in src/epub/text → its XHTML.
  files: Map<string, string>
}

export interface ConvertedChapter {
  id: string
  title: string
  html: string
  wordCount: number
  // How deep its table-of-contents entry sits: 0 for a part or a chapter on its own, 1 for a chapter in a part.
  depth: number
}

export interface ConvertedBook {
  title: string
  authors: string[]
  translators: string[]
  // One sentence, for cards and link previews.
  blurb: string
  // The edition's longer description, a paragraph per entry.
  description: string[]
  language: string
  // When it first came out: "1813", or "1835–1849" for a collection.
  published: string
  // Where Standard Ebooks keeps it.
  sourceUrl: string
  // The edition's own word count, to check the conversion against.
  sourceWordCount: number
  // "The cover page is adapted from …", from the colophon.
  coverCredit: string
  chapters: ConvertedChapter[]
}

/* ---------- small text helpers ---------------------------------------------------------------- */

const NAMED_ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " }

export const decodeEntities = (text: string): string =>
  text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, code: string) => {
    if (code[0] === "#") {
      const value = code[1] === "x" || code[1] === "X" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10)
      return Number.isFinite(value) ? String.fromCodePoint(value) : match
    }
    return NAMED_ENTITIES[code.toLowerCase()] ?? match
  })

const escapeText = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")

// Only ASCII whitespace: Standard Ebooks sets hair spaces and word joiners around dashes and ellipses
// on purpose.
const collapse = (text: string) => text.replace(/[ \t\n\r\f]+/g, " ").trim()

export const countWords = (html: string) => htmlToPlainText(html).split(/\s+/).filter(Boolean).length

/* ---------- content.opf ---------------------------------------------------------------------- */

const opfValues = (opf: string, pattern: RegExp) => [...opf.matchAll(pattern)].map((match) => decodeEntities(match[1]).trim())

const opfMeta = (opf: string, property: string) =>
  opfValues(opf, new RegExp(`<meta[^>]*property="${property}"[^>]*>([\\s\\S]*?)</meta>`, "g"))[0] ?? ""

// People named in the metadata, with their MARC roles: "aut" for authors, "trl" for translators.
const opfPeople = (opf: string) => {
  const roles = new Map<string, string[]>()
  for (const match of opf.matchAll(/<meta[^>]*property="role"[^>]*refines="#([^"]+)"[^>]*>([^<]+)<\/meta>/g)) {
    roles.set(match[1], [...(roles.get(match[1]) ?? []), match[2].trim()])
  }
  return [...opf.matchAll(/<dc:(creator|contributor) id="([^"]+)"[^>]*>([^<]+)<\/dc:\1>/g)].map((match) => ({
    creator: match[1] === "creator",
    name: decodeEntities(match[3]).trim(),
    roles: roles.get(match[2]) ?? [],
  }))
}

// HTML (already unescaped from the OPF) to plain paragraphs.
const paragraphsOf = (html: string) =>
  html
    .split(/<\/p>/i)
    .map((part) => collapse(decodeEntities(part.replace(/<[^>]*>/g, " "))).replace(/ ([,.;:!?’”)])/g, "$1"))
    .filter(Boolean)

const readOpf = (opf: string) => {
  const people = opfPeople(opf)
  const authors = people.filter((person) => person.creator && (person.roles.length === 0 || person.roles.includes("aut"))).map((person) => person.name)
  const translators = people.filter((person) => person.roles.includes("trl")).map((person) => person.name)
  // Newer editions give a one-line abstract and keep the long description, as escaped HTML, in
  // dc:description; older ones keep the short one in dc:description and the long one in se:long-description.
  const description = opfValues(opf, /<dc:description[^>]*>([\s\S]*?)<\/dc:description>/g)[0] ?? ""
  const longHtml = opfMeta(opf, "se:long-description") || (/<p[\s>]/i.test(description) ? description : "")
  const shortText = opfMeta(opf, "schema:abstract") || (/<p[\s>]/i.test(description) ? "" : description)
  const manifest = new Map(
    [...opf.matchAll(/<item [^>]*href="([^"]+)"[^>]*id="([^"]+)"[^>]*\/>/g)].map((match) => [match[2], match[1]] as const),
  )
  const spine = [...opf.matchAll(/<itemref [^>]*idref="([^"]+)"/g)]
    .map((match) => manifest.get(match[1]) ?? "")
    .filter((href) => href.startsWith("text/"))
    .map((href) => href.slice("text/".length))
  return {
    title: opfValues(opf, /<dc:title id="title"[^>]*>([^<]+)<\/dc:title>/g)[0] ?? opfValues(opf, /<dc:title[^>]*>([^<]+)<\/dc:title>/g)[0] ?? "",
    authors,
    translators,
    blurb: collapse(shortText.replace(/<[^>]*>/g, " ")),
    description: longHtml ? paragraphsOf(longHtml) : [],
    language: opfValues(opf, /<dc:language>([^<]+)<\/dc:language>/g)[0] ?? "en",
    sourceUrl: opfValues(opf, /<dc:identifier[^>]*>([^<]+)<\/dc:identifier>/g)[0] ?? "",
    sourceWordCount: Number(opfMeta(opf, "schema:wordCount") || opfMeta(opf, "se:word-count")) || 0,
    spine,
  }
}

/* ---------- toc.xhtml ------------------------------------------------------------------------ */

export interface TocEntry {
  file: string
  fragment: string | null
  label: string
  depth: number
}

const typesOf = (element: El) => (element.getAttribute("epub:type") ?? "").split(/\s+/).filter(Boolean)

const readToc = (toc: string): TocEntry[] => {
  const doc = parseXhtml(toc)
  const nav = [...doc.getElementsByTagName("nav")].find((element) => typesOf(element as El).includes("toc"))
  if (!nav) return []
  const entries: TocEntry[] = []
  for (const link of nav.getElementsByTagName("a")) {
    const href = link.getAttribute("href") ?? ""
    const [path, fragment] = href.split("#")
    if (!path.startsWith("text/")) continue
    let depth = -1
    for (let parent = link.parentNode; parent && parent !== nav; parent = parent.parentNode) {
      if (parent.nodeType === 1 && (parent as unknown as El).localName === "ol") depth += 1
    }
    entries.push({ file: path.slice("text/".length), fragment: fragment || null, label: collapse(link.textContent ?? ""), depth: Math.max(0, depth) })
  }
  return entries
}

/* ---------- the text ------------------------------------------------------------------------- */

// Pages a reader doesn't need: the edition's own front and back matter.
const SKIPPED_TYPES = new Set(["titlepage", "halftitlepage", "imprint", "colophon", "copyright-page", "toc", "loi", "lot", "frontispiece"])
const SKIPPED_FILES = new Set(["titlepage", "halftitlepage", "imprint", "colophon", "uncopyright", "toc", "loi", "frontispiece"])
const VERSE = /^z3998:(poem|verse|song|hymn|lyrics)$/
const DROPPED = new Set(["figure", "img", "svg", "nav", "script", "style", "math", "head", "title", "link", "meta", "figcaption"])
const UNWRAPPED_BLOCKS = new Set(["section", "article", "div", "header", "footer", "main", "aside", "body", "html", "dl"])
const SAME = new Set(["sup", "sub", "s", "u", "ol", "ul", "li"])
const BLOCK_TAGS = "(?:p|h[1-6]|blockquote|ol|ul|li|table|tr|td|th|hr|br)"

interface Chunk {
  entry: TocEntry | null
  anchor: string | null
  parts: string[]
}

class FileRenderer {
  chunks: Chunk[]
  private verse = 0
  // Inside a tag the output keeps open, where the text can't be cut into another chapter.
  private open = 0
  private hgroup = false

  constructor(
    private targets: Map<string, TocEntry>,
    fileEntry: TocEntry | null,
  ) {
    this.chunks = [{ entry: fileEntry, anchor: null, parts: [] }]
  }

  private emit(html: string) {
    this.chunks[this.chunks.length - 1].parts.push(html)
  }

  private children(element: El) {
    for (const child of element.childNodes) this.node(child)
  }

  private wrap(tag: string, element: El, attributes = "") {
    this.emit(`<${tag}${attributes}>`)
    this.open += 1
    this.children(element)
    this.open -= 1
    this.emit(`</${tag}>`)
  }

  // A cell's or heading's contents on their own, rendered with the same rules.
  private inner(element: El): string {
    const saved = this.chunks
    this.chunks = [{ entry: null, anchor: null, parts: [] }]
    this.open += 1
    this.children(element)
    this.open -= 1
    const html = this.chunks.map((chunk) => chunk.parts.join("")).join("")
    this.chunks = saved
    return html
  }

  node(node: DomNode) {
    if (node.nodeType === 3) {
      this.emit(escapeText(node.textContent ?? ""))
      return
    }
    if (node.nodeType !== 1) return
    const element = node as unknown as El
    const name = element.localName.toLowerCase()
    if (DROPPED.has(name)) return

    const id = element.getAttribute("id")
    const target = id ? this.targets.get(id) : undefined
    if (target && this.open === 0) {
      const current = this.chunks[this.chunks.length - 1]
      // The file's own entry can point at its first section; that's the chunk already open.
      if (current.parts.join("").trim() || (current.entry && current.entry !== target)) this.chunks.push({ entry: target, anchor: id, parts: [] })
      else Object.assign(current, { entry: target, anchor: id })
    }

    const types = typesOf(element)
    const verse = types.some((type) => VERSE.test(type))
    if (verse) this.verse += 1
    try {
      this.element(name, element, types)
    } finally {
      if (verse) this.verse -= 1
    }
  }

  private element(name: string, element: El, types: string[]) {
    if (name === "hgroup") {
      this.hgroup = true
      this.children(element)
      this.hgroup = false
      return
    }
    if (UNWRAPPED_BLOCKS.has(name)) return this.children(element)
    if (/^h[1-6]$/.test(name)) return this.wrap(name, element)
    if (name === "p") return this.hgroup ? this.wrap("h3", element) : this.wrap("p", element, this.verse > 0 ? ' class="reader-verse"' : "")
    if (name === "blockquote") return this.wrap("blockquote", element)
    if (SAME.has(name)) return this.wrap(name, element)
    if (name === "i" || name === "em") return this.wrap("em", element)
    if (name === "b" || name === "strong") return this.wrap("strong", element)
    if (name === "br") return this.emit("<br>")
    if (name === "hr") return this.emit("<hr>")
    if (name === "dt") return this.emit(`<p><strong>${this.inner(element)}</strong></p>`)
    if (name === "dd") return this.wrap("p", element)
    if (name === "pre") return this.wrap("p", element)
    if (name === "span") {
      const indent = /(?:^|\s)i(\d)(?:\s|$)/.exec(element.getAttribute("class") ?? "")
      return indent ? this.wrap("span", element, ` class="reader-indent-${Math.min(4, Number(indent[1]))}"`) : this.children(element)
    }
    if (name === "a") {
      // Endnote markers stay as numbers (the notes are the book's last chapter); their links home don't.
      if (types.includes("noteref")) return this.emit(`<sup>${escapeText(collapse(element.textContent ?? ""))}</sup>`)
      if (types.includes("backlink")) return
      return this.children(element)
    }
    if (name === "cite") {
      const parent = element.parentNode as El | null
      const block = parent && parent.nodeType === 1 && /^(?:blockquote|div|section|article|header|footer)$/i.test(parent.localName)
      return block ? this.wrap("p", element, ' class="reader-attribution"') : this.children(element)
    }
    if (name === "table") return this.table(element)
    this.children(element)
  }

  private rows(table: El): El[] {
    return [...table.getElementsByTagName("tr")] as unknown as El[]
  }

  private cells(row: El): El[] {
    return [...row.childNodes].filter((child) => child.nodeType === 1 && /^(?:td|th)$/i.test((child as unknown as El).localName)) as unknown as El[]
  }

  // Plays set their lines as a table of speaker and speech; the reader shows them as paragraphs led by
  // the speaker's name, which reads far better on a phone. Other tables (Thoreau's accounts) stay tables.
  private table(table: El) {
    const rows = this.rows(table)
    const drama = rows.some((row) => this.cells(row).some((cell) => typesOf(cell).includes("z3998:persona")))
    if (!drama) {
      const body = rows
        .map((row) => `<tr>${this.cells(row).map((cell) => `<${cell.localName}>${this.inner(cell)}</${cell.localName}>`).join("")}</tr>`)
        .join("")
      this.emit(`<table>${body}</table>`)
      return
    }
    for (const row of rows) {
      const cells = this.cells(row)
      const speaker = cells.find((cell) => typesOf(cell).includes("z3998:persona"))
      const name = speaker ? collapse(this.inner(speaker)) : ""
      const speech = cells
        .filter((cell) => cell !== speaker)
        .map((cell) => {
          const verse = typesOf(cell).some((type) => VERSE.test(type))
          if (verse) this.verse += 1
          const html = this.inner(cell)
          if (verse) this.verse -= 1
          return html
        })
        .join(" ")
      const lead = name ? `<span class="reader-persona">${name}</span> ` : ""
      const trimmed = speech.trim()
      if (!lead && !collapse(trimmed.replace(/<[^>]*>/g, ""))) continue
      if (/^<(?:p|blockquote)[\s>]/.test(trimmed)) {
        // A long speech in paragraphs: the name leads the first one.
        const withLead = lead ? trimmed.replace(/^<p( class="[^"]*")?>/, (_open, classes = "") => `<p${classes ? classes.replace(/"$/, ' reader-speech"') : ' class="reader-speech"'}>${lead}`) : trimmed
        this.emit(withLead === trimmed && lead ? `<p class="reader-speech">${lead}</p>${trimmed}` : withLead)
      } else {
        this.emit(`<p class="reader-speech">${lead}${trimmed}</p>`)
      }
    }
  }
}

// Spaces only matter between words: one between words, none beside a block tag or a line break.
const tidy = (html: string) =>
  html
    .replace(/[ \t\n\r\f]+/g, " ")
    .replace(new RegExp(` (?=</?${BLOCK_TAGS}\\b)`, "g"), "")
    .replace(new RegExp(`(</?${BLOCK_TAGS}\\b[^>]*>) `, "g"), "$1")
    .replace(/<p( class="[^"]*")?><\/p>/g, "")
    .trim()

const LEADING_HEADINGS = /^(?:<h([1-6])\b[^>]*>[\s\S]*?<\/h\1>)+/

const headingTitle = (html: string) => {
  const match = /^<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]>/.exec(html)
  return match ? collapse(decodeEntities(match[1].replace(/<[^>]*>/g, " "))) : ""
}

const TYPE_TITLES: Record<string, string> = {
  dedication: "Dedication",
  epigraph: "Epigraph",
  preface: "Preface",
  foreword: "Foreword",
  introduction: "Introduction",
  prologue: "Prologue",
  epilogue: "Epilogue",
  afterword: "Afterword",
  appendix: "Appendix",
  endnotes: "Endnotes",
  glossary: "Glossary",
}

const slug = (value: string) =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "part"

// A file's text, cut into the chapters its table-of-contents entries mark.
export const convertFile = (file: string, xhtml: string, entries: TocEntry[]): ConvertedChapter[] => {
  const doc = parseXhtml(xhtml)
  const body = doc.getElementsByTagName("body")[0] as unknown as El | undefined
  if (!body) return []
  const first = [...body.childNodes].find((child) => child.nodeType === 1) as unknown as El | undefined
  const rootTypes = [...typesOf(body), ...(first ? typesOf(first) : [])]
  if (rootTypes.some((type) => SKIPPED_TYPES.has(type))) return []

  const fileEntry = entries.find((entry) => !entry.fragment) ?? null
  const targets = new Map(entries.filter((entry) => entry.fragment).map((entry) => [entry.fragment as string, entry]))
  const renderer = new FileRenderer(targets, fileEntry)
  renderer.node(body as unknown as DomNode)

  const stem = file.replace(/\.xhtml$/, "")
  const fallbackTitle = TYPE_TITLES[rootTypes.find((type) => TYPE_TITLES[type]) ?? ""] ?? ""
  const chapters: ConvertedChapter[] = []
  for (const chunk of renderer.chunks) {
    const html = tidy(chunk.parts.join(""))
    const title = chunk.entry?.label || headingTitle(html) || fallbackTitle
    // The reader sets each chapter's title in its own style, so the book's heading goes.
    const text = html.replace(LEADING_HEADINGS, "")
    const wordCount = countWords(text)
    if (!title && wordCount === 0) continue
    if (!title) {
      // Text before the first entry in a file: it belongs with what came before it.
      const previous = chapters[chapters.length - 1]
      if (previous) {
        previous.html += text
        previous.wordCount += wordCount
        continue
      }
    }
    chapters.push({ id: slug(chunk.anchor ?? stem), title: title || "Untitled", html: text, wordCount, depth: chunk.entry?.depth ?? 0 })
  }
  return chapters
}

// An element's text with its line breaks as spaces.
const textOf = (node: DomNode): string =>
  node.nodeType === 3
    ? (node.textContent ?? "")
    : node.nodeType === 1 && (node as unknown as El).localName === "br"
      ? " "
      : [...node.childNodes].map(textOf).join("")

const colophonDetails = (xhtml: string | undefined) => {
  if (!xhtml) return { published: "", coverCredit: "" }
  const doc = parseXhtml(xhtml)
  const paragraphs = [...doc.getElementsByTagName("p")]
  const years = paragraphs[0] ? [...paragraphs[0].getElementsByTagName("time")].map((time) => collapse(time.textContent ?? "")).filter((year) => /^\d{3,4}$/.test(year)) : []
  const firstText = paragraphs[0] ? collapse(textOf(paragraphs[0] as unknown as DomNode)) : ""
  const published = years.length === 0 ? "" : /\bbetween\b/.test(firstText) && years.length > 1 ? `${years[0]}–${years[1]}` : years[0]
  const coverParagraph = paragraphs.map((paragraph) => collapse(textOf(paragraph as unknown as DomNode))).find((text) => text.startsWith("The cover page is adapted from"))
  const coverCredit = coverParagraph ? coverParagraph.split(/(?<=\.) The cover and title pages/)[0].trim() : ""
  return { published, coverCredit }
}

export const convertBook = (source: SourceBook): ConvertedBook => {
  const opf = readOpf(source.opf)
  const toc = readToc(source.toc)
  const chapters: ConvertedChapter[] = []
  for (const file of opf.spine) {
    if (SKIPPED_FILES.has(file.replace(/\.xhtml$/, ""))) continue
    const xhtml = source.files.get(file)
    if (xhtml === undefined) throw new Error(`The spine lists ${file}, which isn't in src/epub/text.`)
    chapters.push(...convertFile(file, xhtml, toc.filter((entry) => entry.file === file)))
  }
  // A half-title page (the book's title, alone) adds nothing once the reader shows its own cover.
  const halfTitle = opf.title.toLowerCase()
  const kept = chapters.filter((chapter) => chapter.wordCount > 0 || chapter.title.toLowerCase() !== halfTitle)
  // Chapter ids keep a reader's place, so each is unique within the book.
  const seen = new Map<string, number>()
  for (const chapter of kept) {
    const count = (seen.get(chapter.id) ?? 0) + 1
    seen.set(chapter.id, count)
    if (count > 1) chapter.id = `${chapter.id}-${count}`
  }
  const { published, coverCredit } = colophonDetails(source.files.get("colophon.xhtml"))
  return {
    title: opf.title,
    authors: opf.authors,
    translators: opf.translators,
    blurb: opf.blurb,
    description: opf.description,
    language: opf.language,
    published,
    sourceUrl: opf.sourceUrl,
    sourceWordCount: opf.sourceWordCount,
    coverCredit,
    chapters: kept,
  }
}
