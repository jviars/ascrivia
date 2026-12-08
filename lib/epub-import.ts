// Reads an EPUB in the writer's browser into what Ascrivia's e-reader opens: its title, author and chapters
// in reading order, each with its name from the book's contents. The server cleans every chapter's HTML
// again before keeping it (cleanReaderBook in lib/server/own-books.ts), so this only has to find the text.
// Pictures in the text aren't kept (the reader shows words), but the book's cover is, for the Library.

import JSZip from "jszip"
import type { OwnBookText } from "./own-books"

const DRM = "That EPUB is locked to the shop or app it came from (DRM), so Ascrivia can’t open it."
const XHTML = /^(application\/xhtml\+xml|text\/html)$/
const IMAGE = /^image\/(jpeg|png|gif|webp)$/
// A cover bigger than this isn't one worth showing on a shelf.
const MAX_COVER_BYTES = 10 * 1024 * 1024
// A chapter bigger than this is someone's whole book in one file, or not a book: plenty either way.
const MAX_CHAPTER_CHARS = 8_000_000

const parseXml = (text: string, type: DOMParserSupportedType = "application/xml"): Document => new DOMParser().parseFromString(text, type)

/** The elements under `root` with this local name, whatever namespace prefix the book used. */
const named = (root: ParentNode, name: string): Element[] => {
  const wanted = name.toLowerCase()
  return Array.from((root as Element | Document).getElementsByTagName("*")).filter((element) => (element.localName || element.tagName).split(":").pop()?.toLowerCase() === wanted)
}

/** A path inside the zip, from a link relative to the file `from` is in. */
function resolve(from: string, href: string): string {
  const parts = from.split("/").slice(0, -1)
  for (const part of decodeURIComponent(href.split("#")[0] ?? "").split("/")) {
    if (part === "..") parts.pop()
    else if (part && part !== ".") parts.push(part)
  }
  return parts.join("/")
}

const textOf = (element: Element | null | undefined) => (element?.textContent ?? "").replace(/\s+/g, " ").trim()

async function read(zip: JSZip, path: string): Promise<string | null> {
  const entry = zip.file(path) ?? zip.file(new RegExp(`^${path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i"))[0]
  return entry ? entry.async("string") : null
}

/** Chapter names from the book's contents (EPUB 3's nav page, or EPUB 2's NCX), by the file each starts. */
async function contentsTitles(zip: JSZip, opfPath: string, opf: Document, manifest: Map<string, { href: string; type: string; properties: string }>): Promise<Map<string, string>> {
  const titles = new Map<string, string>()
  const add = (from: string, href: string | null, title: string) => {
    if (!href || !title) return
    const path = resolve(from, href)
    if (!titles.has(path)) titles.set(path, title)
  }
  const nav = Array.from(manifest.values()).find((item) => item.properties.split(/\s+/).includes("nav"))
  if (nav) {
    const path = resolve(opfPath, nav.href)
    const text = await read(zip, path)
    if (text) {
      const doc = parseXml(text, "application/xhtml+xml")
      const navs = named(doc, "nav")
      const toc = navs.find((element) => /\btoc\b/.test(element.getAttributeNS("http://www.idpf.org/2007/ops", "type") ?? element.getAttribute("epub:type") ?? "")) ?? navs[0]
      for (const link of toc ? named(toc, "a") : []) add(path, link.getAttribute("href"), textOf(link))
    }
  }
  const ncxId = named(opf, "spine")[0]?.getAttribute("toc")
  const ncx = (ncxId && manifest.get(ncxId)) || Array.from(manifest.values()).find((item) => item.type === "application/x-dtbncx+xml")
  if (ncx) {
    const path = resolve(opfPath, ncx.href)
    const text = await read(zip, path)
    if (text) {
      for (const point of named(parseXml(text), "navPoint")) {
        add(path, named(point, "content")[0]?.getAttribute("src") ?? null, textOf(named(point, "text")[0]))
      }
    }
  }
  return titles
}

/** A chapter's body as HTML, links within the book taken off (they'd lead nowhere in the reader). */
function chapterHtml(text: string): { html: string; heading: string } {
  let doc = parseXml(text, "application/xhtml+xml")
  if (doc.getElementsByTagName("parsererror").length > 0) doc = parseXml(text, "text/html")
  const body = doc.body ?? named(doc, "body")[0]
  if (!body) return { html: "", heading: "" }
  for (const link of named(body, "a")) {
    if (!/^(https?:|mailto:)/i.test(link.getAttribute("href") ?? "")) link.removeAttribute("href")
  }
  const heading = textOf(named(body, "h1")[0] ?? named(body, "h2")[0] ?? named(body, "h3")[0])
  // A page with only a picture (a cover, a map) has nothing for the reader to show.
  return { html: textOf(body) ? body.innerHTML : "", heading }
}

/** The book in an EPUB file, or an Error saying why it can't be read. */
/** The book's cover picture: the one EPUB 3 marks, else the one EPUB 2's metadata names. */
async function coverOf(zip: JSZip, opfPath: string, opf: Document, manifest: Map<string, { href: string; type: string; properties: string }>): Promise<Blob | null> {
  const named2 = named(opf, "meta").find((meta) => meta.getAttribute("name") === "cover")?.getAttribute("content") ?? ""
  const item = [...manifest.values()].find((entry) => entry.properties.split(/\s+/).includes("cover-image")) ?? manifest.get(named2)
  if (!item || !IMAGE.test(item.type)) return null
  const entry = zip.file(resolve(opfPath, item.href))
  const bytes = entry ? await entry.async("uint8array").catch(() => null) : null
  return bytes && bytes.length > 0 && bytes.length <= MAX_COVER_BYTES ? new Blob([bytes as BlobPart], { type: item.type }) : null
}

export async function readEpub(file: Blob, fallbackTitle: string): Promise<OwnBookText & { cover: Blob | null }> {
  let zip: JSZip
  try {
    zip = await JSZip.loadAsync(await file.arrayBuffer())
  } catch {
    throw new Error("That EPUB couldn’t be opened. It may be damaged.")
  }
  // Fonts are often "encrypted" only to tie them to the book; locked chapters mean DRM.
  const encryption = await read(zip, "META-INF/encryption.xml")
  const locked = new Set(encryption ? named(parseXml(encryption), "CipherReference").map((reference) => resolve("", reference.getAttribute("URI") ?? "")) : [])
  const container = await read(zip, "META-INF/container.xml")
  const opfHref = container ? named(parseXml(container), "rootfile")[0]?.getAttribute("full-path") : null
  const opfText = opfHref ? await read(zip, opfHref) : null
  if (!opfHref || !opfText) throw new Error("That file doesn’t look like an EPUB.")
  const opf = parseXml(opfText)

  const manifest = new Map<string, { href: string; type: string; properties: string }>()
  for (const item of named(opf, "item")) {
    const id = item.getAttribute("id")
    const href = item.getAttribute("href")
    if (id && href) manifest.set(id, { href, type: item.getAttribute("media-type") ?? "", properties: item.getAttribute("properties") ?? "" })
  }
  const titles = await contentsTitles(zip, opfHref, opf, manifest)

  const chapters: OwnBookText["chapters"] = []
  for (const ref of named(opf, "itemref")) {
    const item = manifest.get(ref.getAttribute("idref") ?? "")
    if (!item || !XHTML.test(item.type) || item.properties.split(/\s+/).includes("nav")) continue
    const path = resolve(opfHref, item.href)
    if (locked.has(path)) throw new Error(DRM)
    const text = await read(zip, path)
    if (!text || text.length > MAX_CHAPTER_CHARS) continue
    const { html, heading } = chapterHtml(text)
    if (html.trim()) chapters.push({ title: titles.get(path) || heading, html })
  }
  if (chapters.length === 0) throw new Error("Ascrivia couldn’t find any text in that EPUB.")
  return {
    title: textOf(named(opf, "title")[0]) || fallbackTitle,
    author: named(opf, "creator").map(textOf).filter(Boolean).join(", "),
    chapters,
    cover: await coverOf(zip, opfHref, opf, manifest),
  }
}
