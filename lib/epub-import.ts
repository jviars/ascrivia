// Reads an EPUB or a comic (CBZ) in the writer's browser into what Ascrivia's reader opens: its title, author
// and chapters in reading order, each with its name from the book's contents. The server cleans every
// chapter's HTML again before keeping it (cleanReaderBook in lib/server/own-books.ts), so this only has to
// find the text, and where its pictures are in the file ("zip:<path>"): the server takes those out of the
// file itself. The book's cover comes too, for the Library.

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

/** Where a picture is shown from, for the server to find it in the file. */
const zipPicture = (path: string) => `zip:${encodeURIComponent(path)}`

/**
 * A chapter's body as HTML, links within the book taken off (they'd lead nowhere in the reader), and each
 * picture pointing at where it is in the file: an <img>, or an SVG's <image> (as fixed-layout books and
 * manga wrap a page's picture) made one.
 */
function chapterHtml(text: string, path: string): { html: string; heading: string; words: boolean } {
  let doc = parseXml(text, "application/xhtml+xml")
  if (doc.getElementsByTagName("parsererror").length > 0) doc = parseXml(text, "text/html")
  const body = doc.body ?? named(doc, "body")[0]
  if (!body) return { html: "", heading: "", words: false }
  for (const link of named(body, "a")) {
    if (!/^(https?:|mailto:)/i.test(link.getAttribute("href") ?? "")) link.removeAttribute("href")
  }
  let pictures = 0
  const picture = (href: string | null, alt: string): Element | null => {
    if (!href || /^[a-z][a-z0-9+.-]*:/i.test(href)) return null
    const img = doc.createElementNS("http://www.w3.org/1999/xhtml", "img")
    img.setAttribute("src", zipPicture(resolve(path, href)))
    if (alt) img.setAttribute("alt", alt)
    pictures += 1
    return img
  }
  for (const image of named(body, "img")) {
    const img = picture(image.getAttribute("src"), image.getAttribute("alt") ?? "")
    if (img) image.replaceWith(img)
    else image.remove()
  }
  for (const svg of named(body, "svg")) {
    const image = named(svg, "image")[0]
    const img = image ? picture(image.getAttribute("href") ?? image.getAttributeNS("http://www.w3.org/1999/xlink", "href") ?? image.getAttribute("xlink:href"), "") : null
    if (img) svg.replaceWith(img)
    else svg.remove()
  }
  const heading = textOf(named(body, "h1")[0] ?? named(body, "h2")[0] ?? named(body, "h3")[0])
  const words = textOf(body) !== ""
  return { html: words || pictures > 0 ? body.innerHTML : "", heading, words }
}

/** The manifest's cover picture: the one EPUB 3 marks, else the one EPUB 2's metadata names. */
function coverItem(opf: Document, manifest: Map<string, { href: string; type: string; properties: string }>) {
  const named2 = named(opf, "meta").find((meta) => meta.getAttribute("name") === "cover")?.getAttribute("content") ?? ""
  return [...manifest.values()].find((entry) => entry.properties.split(/\s+/).includes("cover-image")) ?? manifest.get(named2) ?? null
}

/** The book's cover picture, for the Library. */
async function coverOf(zip: JSZip, opfPath: string, opf: Document, manifest: Map<string, { href: string; type: string; properties: string }>): Promise<Blob | null> {
  const item = coverItem(opf, manifest)
  if (!item || !IMAGE.test(item.type)) return null
  const entry = zip.file(resolve(opfPath, item.href))
  const bytes = entry ? await entry.async("uint8array").catch(() => null) : null
  return bytes && bytes.length > 0 && bytes.length <= MAX_COVER_BYTES ? new Blob([bytes as BlobPart], { type: item.type }) : null
}

// "2", "2.0", "2.5", "Vol. 3" → a book's number in its series.
const seriesNumber = (value: string | null | undefined): number | undefined => {
  const number = Number.parseFloat(/\d+(\.\d+)?/.exec(value ?? "")?.[0] ?? "")
  return Number.isFinite(number) ? number : undefined
}

/** The series an EPUB says it's in, and its number: EPUB 3's belongs-to-collection, else calibre's metadata. */
function epubSeries(opf: Document): Pick<OwnBookText, "series" | "seriesIndex"> {
  const metas = named(opf, "meta")
  const refined = (id: string, property: string) => metas.find((meta) => meta.getAttribute("refines") === `#${id}` && meta.getAttribute("property") === property)
  const collections = metas.filter((meta) => meta.getAttribute("property") === "belongs-to-collection" && textOf(meta))
  const collection = collections.find((meta) => textOf(refined(meta.getAttribute("id") ?? "", "collection-type")) === "series") ?? collections[0]
  if (collection) {
    const id = collection.getAttribute("id") ?? ""
    return { series: textOf(collection), seriesIndex: seriesNumber(textOf(refined(id, "group-position"))) }
  }
  const calibre = (name: string) => metas.find((meta) => meta.getAttribute("name") === name)?.getAttribute("content")?.trim() ?? ""
  return calibre("calibre:series") ? { series: calibre("calibre:series"), seriesIndex: seriesNumber(calibre("calibre:series_index")) } : {}
}

/** The book in an EPUB file, or an Error saying why it can't be read. */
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
  let pictureOnly = 0
  const coverPath = coverItem(opf, manifest)
  let coverPage: OwnBookText["chapters"][number] | null = null
  for (const ref of named(opf, "itemref")) {
    const item = manifest.get(ref.getAttribute("idref") ?? "")
    if (!item || !XHTML.test(item.type) || item.properties.split(/\s+/).includes("nav")) continue
    const path = resolve(opfHref, item.href)
    if (locked.has(path)) throw new Error(DRM)
    const text = await read(zip, path)
    if (!text || text.length > MAX_CHAPTER_CHARS) continue
    const { html, heading, words } = chapterHtml(text, path)
    if (!html.trim()) continue
    // The cover's own page: the Library and the e-reader show the cover already (a book of pictures shows it first).
    if (!words && chapters.length === 0 && !coverPage && coverPath && html.includes(encodeURIComponent(resolve(opfHref, coverPath.href)))) {
      coverPage = { title: titles.get(path) || heading, html }
      continue
    }
    if (!words) pictureOnly += 1
    chapters.push({ title: titles.get(path) || heading, html })
  }
  if (chapters.length === 0) throw new Error("Ascrivia couldn’t find any text in that EPUB.")
  const spine = named(opf, "spine")[0]
  // A book of pages that are each a picture (a manga, a comic, a picture book), or one laid out as fixed pages.
  const fixed = named(opf, "meta").some((meta) => meta.getAttribute("property") === "rendition:layout" && textOf(meta) === "pre-paginated")
  const pictures = pictureOnly === chapters.length || (fixed && pictureOnly * 2 > chapters.length)
  return {
    title: textOf(named(opf, "title")[0]) || fallbackTitle,
    author: named(opf, "creator").map(textOf).filter(Boolean).join(", "),
    ...epubSeries(opf),
    chapters: pictures && coverPage ? [coverPage, ...chapters] : chapters,
    ...(pictures ? { layout: "pictures" as const } : {}),
    ...(spine?.getAttribute("page-progression-direction") === "rtl" ? { direction: "rtl" as const } : {}),
    cover: await coverOf(zip, opfHref, opf, manifest),
  }
}

// Pictures a comic's pages may be, by name: what's in them is checked on the server.
const PAGE = /\.(jpe?g|png|webp|gif)$/i
const naturally = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" })

/**
 * The pages of a comic (a CBZ: a zip of pictures, in the order of their names, "page 2" before "page 10"),
 * with its title, writer and reading direction from ComicInfo.xml when it has one, and its first page as the cover.
 */
export async function readCbz(file: Blob, fallbackTitle: string): Promise<OwnBookText & { cover: Blob | null }> {
  let zip: JSZip
  try {
    zip = await JSZip.loadAsync(await file.arrayBuffer())
  } catch {
    throw new Error("That comic couldn’t be opened. It may be damaged.")
  }
  const pages = Object.values(zip.files)
    .filter((entry) => !entry.dir && PAGE.test(entry.name) && !entry.name.split("/").some((part) => part.startsWith(".") || part === "__MACOSX"))
    .map((entry) => entry.name)
    .sort(naturally.compare)
  if (pages.length === 0) throw new Error("Ascrivia couldn’t find any pages in that comic.")
  const infoEntry = Object.values(zip.files).find((entry) => /(^|\/)ComicInfo\.xml$/i.test(entry.name))
  const info = infoEntry ? parseXml(await infoEntry.async("string")) : null
  const field = (name: string) => (info ? textOf(named(info, name)[0]) : "")
  const series = [field("Series"), field("Number") && `#${field("Number")}`].filter(Boolean).join(" ")
  const first = await zip.file(pages[0])?.async("uint8array").catch(() => null)
  const type = /\.png$/i.test(pages[0]) ? "image/png" : /\.webp$/i.test(pages[0]) ? "image/webp" : /\.gif$/i.test(pages[0]) ? "image/gif" : "image/jpeg"
  return {
    title: field("Title") || series || fallbackTitle,
    author: [field("Writer"), field("Penciller")].filter(Boolean).join(", "),
    ...(field("Series") ? { series: field("Series"), seriesIndex: seriesNumber(field("Number") || field("Volume")) } : {}),
    chapters: [{ title: "", html: pages.map((page) => `<img src="${zipPicture(page)}" alt="">`).join("") }],
    layout: "pictures",
    ...(/^yes.*right.*left$/i.test(field("Manga").replace(/\s+/g, "")) ? { direction: "rtl" as const } : {}),
    cover: first && first.length > 0 && first.length <= MAX_COVER_BYTES ? new Blob([first as BlobPart], { type }) : null,
  }
}
