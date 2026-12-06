// npm run classics:import [-- --only id,id] [-- --refresh]
//
// Builds the classics on the Library's shelf from scripts/classics/titles.ts. For each book it reads the text from
// Standard Ebooks' repository on GitHub (a shallow, text-only clone, cached in
// node_modules/.cache/ascrivia-classics), and the cover from its page on standardebooks.org, then writes:
//   public/classics/<id>/book.json      the book as the e-reader opens it
//   public/classics/<id>/cover.jpg      242 × 363, and cover@2x.jpg at 484 × 726, unless the cover
//                                       art isn't free everywhere (then Ascrivia typesets one)
//   lib/classics/catalog.json           every book's card, for the Library's shelf (sent to browsers)
//   lib/classics/details.json           descriptions, contents and credits, for the books' own pages
// The circle's own server hands the files out as they are (see docs/classics.md); nothing goes in the database.
// Standard Ebooks asks automated tools not to fetch its download and text pages, which is why the text
// comes from GitHub.

import { execFile } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync } from "node:fs"
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { promisify } from "node:util"
import { gzipSync } from "node:zlib"
import { READER_COVER_ID, sanitizeReaderHtml } from "../../lib/reader-book"
import type { ClassicDetails, ClassicSummary } from "../../lib/classics/catalog"
import { convertBook, countWords, type ConvertedBook } from "./convert"
import { CLASSIC_TITLES, type ClassicTitle } from "./titles"

const run = promisify(execFile)
const ROOT = path.resolve(import.meta.dirname, "../..")
const CACHE = path.join(ROOT, "node_modules/.cache/ascrivia-classics")
const PUBLIC_DIR = path.join(ROOT, "public/classics")
const LIB_DIR = path.join(ROOT, "lib/classics")
const USER_AGENT = "Ascrivia classics import (https://ascrivia.com)"
const CONCURRENCY = 4

const args = process.argv.slice(2)
const only = (() => {
  const index = args.indexOf("--only")
  return index >= 0 ? new Set((args[index + 1] ?? "").split(",").filter(Boolean)) : null
})()
const refresh = args.includes("--refresh")

const repoOf = (title: ClassicTitle) => title.source.replaceAll("/", "_")

// The book's text and metadata, and nothing else from the repository (its images run to megabytes).
async function checkout(title: ClassicTitle): Promise<string> {
  const dir = path.join(CACHE, repoOf(title))
  if (existsSync(path.join(dir, "src/epub/content.opf")) && !refresh) return dir
  await rm(dir, { recursive: true, force: true })
  await mkdir(CACHE, { recursive: true })
  await run("git", ["clone", "--quiet", "--depth", "1", "--filter=blob:none", "--sparse", `https://github.com/standardebooks/${repoOf(title)}`, dir])
  await run("git", ["-C", dir, "sparse-checkout", "set", "--no-cone", "/src/epub/text/", "/src/epub/content.opf", "/src/epub/toc.xhtml"])
  return dir
}

async function readSource(dir: string) {
  const textDir = path.join(dir, "src/epub/text")
  const files = new Map<string, string>()
  for (const name of await readdir(textDir)) {
    if (name.endsWith(".xhtml")) files.set(name, await readFile(path.join(textDir, name), "utf8"))
  }
  return {
    opf: await readFile(path.join(dir, "src/epub/content.opf"), "utf8"),
    toc: await readFile(path.join(dir, "src/epub/toc.xhtml"), "utf8"),
    files,
  }
}

async function fetchOk(url: string): Promise<Response> {
  const response = await fetch(url, { headers: { "User-Agent": USER_AGENT } })
  if (!response.ok) throw new Error(`${url} answered ${response.status}`)
  return response
}

// The covers Standard Ebooks makes from public-domain paintings, at the sizes its own pages use.
async function covers(title: ClassicTitle): Promise<{ standard: Buffer; double: Buffer }> {
  const dir = path.join(CACHE, "covers", title.id)
  const standardPath = path.join(dir, "cover.jpg")
  const doublePath = path.join(dir, "cover@2x.jpg")
  if (!refresh && existsSync(standardPath) && existsSync(doublePath)) {
    return { standard: await readFile(standardPath), double: await readFile(doublePath) }
  }
  const page = await (await fetchOk(`https://standardebooks.org/ebooks/${title.source}`)).text()
  // The page also shows other books' covers, so look for this book's own.
  const match = new RegExp(`/images/covers/${repoOf(title)}/[0-9a-f]+/cover\\.jpg`).exec(page)
  if (!match) throw new Error(`No cover found on the Standard Ebooks page for ${title.id}.`)
  const standard = Buffer.from(await (await fetchOk(`https://standardebooks.org${match[0]}`)).arrayBuffer())
  const double = Buffer.from(await (await fetchOk(`https://standardebooks.org${match[0].replace(/cover\.jpg$/, "cover@2x.jpg")}`)).arrayBuffer())
  await mkdir(dir, { recursive: true })
  await writeFile(standardPath, standard)
  await writeFile(doublePath, double)
  return { standard, double }
}

const version = (...parts: (string | Buffer)[]) => {
  const hash = createHash("sha256")
  for (const part of parts) hash.update(part)
  return hash.digest("hex").slice(0, 10)
}

const listNames = (names: string[]) => (names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`)

interface Imported {
  title: ClassicTitle
  book: ConvertedBook
  summary: ClassicSummary
  details: ClassicDetails
  bytes: number
  gzipped: number
}

async function importOne(title: ClassicTitle): Promise<Imported> {
  const dir = await checkout(title)
  const book = convertBook(await readSource(dir))
  // Stored the way the reader's sanitizer writes it, so showing a page changes nothing.
  for (const chapter of book.chapters) {
    const clean = sanitizeReaderHtml(chapter.html)
    if (countWords(clean) !== chapter.wordCount) throw new Error(`The reader's sanitizer drops text from ${title.id}, ${chapter.title}.`)
    chapter.html = clean
  }
  const author = listNames(book.authors)
  const json = JSON.stringify({
    title: book.title,
    author,
    chapters: [
      { id: READER_COVER_ID, title: book.title, html: "", wordCount: 0, kind: "cover" },
      ...book.chapters.map(({ id, title: chapterTitle, html, wordCount }) => ({ id, title: chapterTitle, html, wordCount, kind: "chapter" })),
    ],
  })
  const cover = title.coverArt === false ? null : await covers(title)
  const out = path.join(PUBLIC_DIR, title.id)
  await rm(out, { recursive: true, force: true })
  await mkdir(out, { recursive: true })
  await writeFile(path.join(out, "book.json"), json)
  if (cover) {
    await writeFile(path.join(out, "cover.jpg"), cover.standard)
    await writeFile(path.join(out, "cover@2x.jpg"), cover.double)
  }

  const wordCount = book.chapters.reduce((sum, chapter) => sum + chapter.wordCount, 0)
  return {
    title,
    book,
    summary: {
      id: title.id,
      title: book.title,
      author,
      blurb: book.blurb,
      genres: title.genres,
      published: book.published,
      wordCount,
      chapterCount: book.chapters.length,
      text: version(json),
      cover: cover ? version(cover.standard, cover.double) : "",
    },
    details: {
      translator: listNames(book.translators),
      language: book.language,
      description: book.description,
      contents: book.chapters.map((chapter) => ({ id: chapter.id, title: chapter.title, wordCount: chapter.wordCount, depth: chapter.depth })),
      source: book.sourceUrl,
      coverCredit: book.coverCredit,
    },
    bytes: Buffer.byteLength(json),
    gzipped: gzipSync(json).length,
  }
}

async function main() {
  const titles = CLASSIC_TITLES.filter((title) => !only || only.has(title.id))
  if (only && titles.length !== only.size) throw new Error(`Unknown ids in --only: ${[...only].filter((id) => !titles.some((title) => title.id === id)).join(", ")}`)

  const results: Imported[] = []
  const queue = [...titles]
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      for (let title = queue.shift(); title; title = queue.shift()) {
        const result = await importOne(title)
        results.push(result)
        console.log(`  ${title.id}: ${result.summary.chapterCount} chapters, ${result.summary.wordCount.toLocaleString()} words`)
      }
    }),
  )

  // A partial run updates its books and keeps the rest of the catalog as it was.
  const read = async <T,>(file: string, fallback: T): Promise<T> => (existsSync(file) ? (JSON.parse(await readFile(file, "utf8")) as T) : fallback)
  const catalogFile = path.join(LIB_DIR, "catalog.json")
  const detailsFile = path.join(LIB_DIR, "details.json")
  const previous = new Map((await read<ClassicSummary[]>(catalogFile, [])).map((entry) => [entry.id, entry]))
  const previousDetails = await read<Record<string, ClassicDetails>>(detailsFile, {})
  const fresh = new Map(results.map((result) => [result.title.id, result]))
  const catalog: ClassicSummary[] = []
  const details: Record<string, ClassicDetails> = {}
  for (const title of CLASSIC_TITLES) {
    const summary = fresh.get(title.id)?.summary ?? previous.get(title.id)
    const detail = fresh.get(title.id)?.details ?? previousDetails[title.id]
    if (!summary || !detail) continue
    catalog.push({ ...summary, genres: title.genres })
    details[title.id] = detail
  }
  await mkdir(LIB_DIR, { recursive: true })
  await writeFile(catalogFile, `${JSON.stringify(catalog, null, 1)}\n`)
  await writeFile(detailsFile, `${JSON.stringify(details)}\n`)

  // Books taken off the list leave with their files.
  if (!only) {
    const keep = new Set(CLASSIC_TITLES.map((title) => title.id))
    for (const entry of existsSync(PUBLIC_DIR) ? await readdir(PUBLIC_DIR) : []) {
      if (!keep.has(entry)) await rm(path.join(PUBLIC_DIR, entry), { recursive: true, force: true })
    }
  }

  const sorted = [...results].sort((left, right) => CLASSIC_TITLES.indexOf(left.title) - CLASSIC_TITLES.indexOf(right.title))
  console.log("\nid | words (edition's count) | chapters | book.json | gzipped | cover")
  for (const result of sorted) {
    const { summary, book, title } = result
    const drift = book.sourceWordCount ? Math.round(((summary.wordCount - book.sourceWordCount) / book.sourceWordCount) * 100) : 0
    console.log(
      `${summary.id} | ${summary.wordCount.toLocaleString()} (${book.sourceWordCount.toLocaleString()}, ${drift >= 0 ? "+" : ""}${drift}%) | ${summary.chapterCount} | ${(result.bytes / 1000).toFixed(0)} KB | ${(result.gzipped / 1000).toFixed(0)} KB | ${title.coverArt === false ? "typeset cover" : book.coverCredit.replace(/^The cover page is adapted from /, "")}`,
    )
  }
  const total = results.reduce((sum, result) => sum + result.bytes, 0)
  const totalGzipped = results.reduce((sum, result) => sum + result.gzipped, 0)
  console.log(`\n${results.length} books, ${(total / 1e6).toFixed(1)} MB of text, ${(totalGzipped / 1e6).toFixed(1)} MB gzipped.`)
}

main().catch((error: unknown) => {
  console.error(error)
  process.exit(1)
})
