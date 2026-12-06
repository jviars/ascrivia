// Checks the classics on the Library's shelf: that every book is free everywhere, that its files match the
// catalog, that the reader shows its text unchanged, and how the import reads Standard Ebooks' markup.
// Run with `npm run test:classics`.

import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { existsSync, readFileSync, statSync } from "node:fs"
import { resolve } from "node:path"
import { CLASSICS, CLASSICS_GENRE, rankClassics, type ClassicDetails } from "../lib/classics/catalog"
import { genreKey, mergeGenreCounts, SUGGESTED_GENRES } from "../lib/community/genres"
import { READER_COVER_ID, sanitizeReaderHtml, type ReaderBook } from "../lib/reader-book"
import { convertBook, convertFile } from "./classics/convert"
import { CLASSIC_TITLES } from "./classics/titles"

const ROOT = resolve(import.meta.dirname, "..")
const MAX_FILE_BYTES = 25 * 1024 * 1024

const results: { name: string; error?: string }[] = []

async function test(name: string, run: () => void | Promise<void>) {
  try {
    await run()
    results.push({ name })
  } catch (error) {
    results.push({ name, error: error instanceof Error ? error.message : String(error) })
  }
}

const version = (...parts: Buffer[]) => {
  const hash = createHash("sha256")
  for (const part of parts) hash.update(part)
  return hash.digest("hex").slice(0, 10)
}

const publicFile = (...parts: string[]) => resolve(ROOT, "public/classics", ...parts)

const details = JSON.parse(readFileSync(resolve(ROOT, "lib/classics/details.json"), "utf8")) as Record<string, ClassicDetails>

// A minimal Standard Ebooks source: a play, a book of poems in one file, and the pages left out.
const opf = (spine: string[]) => `<package><metadata>
  <dc:title id="title">A Small Book</dc:title>
  <dc:creator id="author">Ann Writer</dc:creator>
  <meta property="role" refines="#author" scheme="marc:relators">aut</meta>
  <dc:contributor id="translator">Tom Turner</dc:contributor>
  <meta property="role" refines="#translator" scheme="marc:relators">trl</meta>
  <meta property="schema:abstract">A small book &amp; its poems.</meta>
  <dc:description>&lt;p&gt;The &lt;i&gt;first&lt;/i&gt; paragraph.&lt;/p&gt; &lt;p&gt;The second.&lt;/p&gt;</dc:description>
  <dc:language>en-GB</dc:language>
  <dc:identifier id="uid">https://standardebooks.org/ebooks/ann-writer/a-small-book</dc:identifier>
  <meta property="schema:wordCount">40</meta>
</metadata><manifest>${spine.map((file) => `<item href="text/${file}" id="${file}" media-type="application/xhtml+xml"/>`).join("")}</manifest>
<spine>${spine.map((file) => `<itemref idref="${file}"/>`).join("")}</spine></package>`

const page = (body: string) =>
  `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>x</title></head>${body}</html>`

const SAMPLE = {
  opf: opf(["titlepage.xhtml", "act-1.xhtml", "poems.xhtml", "endnotes.xhtml", "colophon.xhtml"]),
  toc: page(`<body><nav epub:type="toc"><ol>
    <li><a href="text/titlepage.xhtml">Titlepage</a></li>
    <li><a href="text/act-1.xhtml">Act I</a></li>
    <li><a href="text/poems.xhtml#songs">Songs</a><ol>
      <li><a href="text/poems.xhtml#song-1">To a Lark</a></li>
      <li><a href="text/poems.xhtml#song-2">To a Wren</a></li>
    </ol></li>
    <li><a href="text/endnotes.xhtml">Endnotes</a></li>
  </ol></nav></body>`),
  files: new Map([
    ["titlepage.xhtml", page(`<body epub:type="frontmatter"><section epub:type="titlepage"><h1>A Small Book</h1></section></body>`)],
    [
      "act-1.xhtml",
      page(`<body epub:type="bodymatter z3998:drama"><section id="act-1" epub:type="chapter">
        <h2><span epub:type="se:label">Act</span> <span>I</span></h2>
        <figure><img src="../images/a.svg" alt="A stage."/><figcaption>The stage.</figcaption></figure>
        <table><tbody>
          <tr><td/><td><i epub:type="z3998:stage-direction">Enter <b>Jack</b>.</i></td></tr>
          <tr><td epub:type="z3998:persona">Jack</td><td>Good morning<a href="endnotes.xhtml#note-1" id="noteref-1" epub:type="noteref">1</a>.</td></tr>
        </tbody></table>
      </section></body>`),
    ],
    [
      "poems.xhtml",
      page(`<body epub:type="bodymatter"><section id="songs"><h2>Songs</h2>
        <article id="song-1" epub:type="z3998:poem"><h3>To a Lark</h3>
          <p><span>Hail to thee,</span>
          <br/><span class="i1">blithe spirit!</span></p>
        </article>
        <article id="song-2" epub:type="z3998:poem"><hgroup><h3>To a Wren</h3><p epub:type="se:subtitle">A Fragment</p></hgroup>
          <p><span>Small and brown.</span></p>
        </article>
      </section></body>`),
    ],
    [
      "endnotes.xhtml",
      page(`<body epub:type="backmatter"><section id="endnotes" epub:type="endnotes"><h2>Endnotes</h2><ol>
        <li id="note-1" epub:type="endnote"><p>A greeting. <a href="act-1.xhtml#noteref-1" epub:type="backlink">↩</a></p></li>
      </ol></section></body>`),
    ],
    [
      "colophon.xhtml",
      page(`<body><section epub:type="colophon"><p><i>A Small Book</i><br/>was published in <time>1890</time> by Ann Writer.</p>
        <p>The cover page is adapted from<br/><i>Larks</i>,<br/>a painting completed in <time>1880</time> by<br/>Pat Painter.<br/>The cover and title pages feature the League Spartan typeface.</p></section></body>`),
    ],
  ]),
}

async function main() {
  await test("Every book on the list is free everywhere and matches readers' genres", () => {
    // Copyright that lasts 70 years after death runs to the end of that year.
    const lastFreeDeath = new Date().getFullYear() - 71
    const known = new Set(SUGGESTED_GENRES.map(genreKey))
    const ids = new Set<string>()
    const sources = new Set<string>()
    for (const title of CLASSIC_TITLES) {
      assert.ok(title.died <= lastFreeDeath, `${title.id}: its author or translator died in ${title.died}, less than 70 years ago`)
      assert.match(title.id, /^[a-z0-9]+(?:-[a-z0-9]+)*$/, `${title.id}: ids are lowercase words joined by hyphens`)
      assert.ok(!ids.has(title.id), `${title.id} is listed twice`)
      assert.ok(!sources.has(title.source), `${title.source} is listed twice`)
      ids.add(title.id)
      sources.add(title.source)
      assert.ok(title.genres.length > 0, `${title.id} has no genres`)
      for (const genre of title.genres) assert.ok(known.has(genreKey(genre)), `${title.id}: "${genre}" isn't one of the genres readers choose from`)
    }
  })

  await test("The catalog holds every book on the list, in order", () => {
    assert.deepEqual(
      CLASSICS.map((classic) => classic.id),
      CLASSIC_TITLES.map((title) => title.id),
      "run `npm run classics:import` after changing scripts/classics/titles.ts",
    )
    for (const classic of CLASSICS) {
      assert.deepEqual(classic.genres, CLASSIC_TITLES.find((title) => title.id === classic.id)?.genres)
      assert.ok(classic.title && classic.author && classic.blurb, `${classic.id} is missing its title, author or blurb`)
      assert.ok(details[classic.id], `${classic.id} has no details`)
    }
  })

  await test("Each book's files match the catalog", () => {
    for (const classic of CLASSICS) {
      const bookFile = publicFile(classic.id, "book.json")
      assert.ok(existsSync(bookFile), `${classic.id}: book.json is missing`)
      assert.ok(statSync(bookFile).size < MAX_FILE_BYTES, `${classic.id}: book.json is over 25 MiB`)
      const raw = readFileSync(bookFile)
      assert.equal(version(raw), classic.text, `${classic.id}: book.json changed without a new version in the catalog`)
      const book = JSON.parse(raw.toString("utf8")) as ReaderBook
      assert.equal(book.title, classic.title)
      assert.equal(book.author, classic.author)
      assert.equal(book.chapters[0]?.id, READER_COVER_ID, `${classic.id} doesn't open on its cover`)
      const chapters = book.chapters.slice(1)
      assert.equal(chapters.length, classic.chapterCount, `${classic.id}: chapter count`)
      assert.equal(new Set(chapters.map((chapter) => chapter.id)).size, chapters.length, `${classic.id}: chapter ids repeat`)
      assert.ok(chapters.every((chapter) => chapter.kind === "chapter" && chapter.title))
      assert.equal(
        chapters.reduce((sum, chapter) => sum + chapter.wordCount, 0),
        classic.wordCount,
        `${classic.id}: word count`,
      )
      assert.deepEqual(
        details[classic.id].contents.map((entry) => [entry.id, entry.title, entry.wordCount]),
        chapters.map((chapter) => [chapter.id, chapter.title, chapter.wordCount]),
        `${classic.id}: contents`,
      )

      const title = CLASSIC_TITLES.find((entry) => entry.id === classic.id)
      const covers = [publicFile(classic.id, "cover.jpg"), publicFile(classic.id, "cover@2x.jpg")]
      if (title?.coverArt === false) {
        assert.equal(classic.cover, "", `${classic.id}: its cover art isn't free everywhere, so it gets a typeset cover`)
        assert.ok(covers.every((file) => !existsSync(file)), `${classic.id}: a cover file is left over`)
      } else {
        assert.ok(covers.every((file) => existsSync(file)), `${classic.id}: a cover is missing`)
        assert.equal(version(...covers.map((file) => readFileSync(file))), classic.cover, `${classic.id}: covers changed without a new version`)
        assert.ok(details[classic.id].coverCredit.startsWith("The cover page is adapted from"), `${classic.id}: no credit for the cover's painting`)
      }
    }
  })

  await test("The reader shows every chapter exactly as stored", () => {
    for (const classic of CLASSICS) {
      const book = JSON.parse(readFileSync(publicFile(classic.id, "book.json"), "utf8")) as ReaderBook
      for (const chapter of book.chapters) {
        assert.equal(sanitizeReaderHtml(chapter.html), chapter.html, `${classic.id}, ${chapter.title}: the reader's sanitizer would change it`)
      }
    }
  })

  await test("The import reads a book's metadata and leaves out the edition's own pages", () => {
    const book = convertBook(SAMPLE)
    assert.equal(book.title, "A Small Book")
    assert.deepEqual(book.authors, ["Ann Writer"])
    assert.deepEqual(book.translators, ["Tom Turner"])
    assert.equal(book.blurb, "A small book & its poems.")
    assert.deepEqual(book.description, ["The first paragraph.", "The second."])
    assert.equal(book.language, "en-GB")
    assert.equal(book.published, "1890")
    assert.equal(book.coverCredit, "The cover page is adapted from Larks, a painting completed in 1880 by Pat Painter.")
    assert.deepEqual(
      book.chapters.map((chapter) => [chapter.id, chapter.title, chapter.depth]),
      [
        ["act-1", "Act I", 0],
        ["songs", "Songs", 0],
        ["song-1", "To a Lark", 1],
        ["song-2", "To a Wren", 1],
        ["endnotes", "Endnotes", 0],
      ],
    )
  })

  await test("A play reads as speeches, without its pictures, keeping its note markers", () => {
    const [act] = convertFile("act-1.xhtml", SAMPLE.files.get("act-1.xhtml") as string, [{ file: "act-1.xhtml", fragment: null, label: "Act I", depth: 0 }])
    assert.equal(
      act.html,
      '<p class="reader-speech"><em>Enter <strong>Jack</strong>.</em></p><p class="reader-speech"><span class="reader-persona">Jack</span> Good morning<sup>1</sup>.</p>',
    )
    assert.equal(sanitizeReaderHtml(act.html).replace(/<br \/>/g, "<br>"), act.html, "the reader keeps the play's classes")
  })

  await test("Poems keep their lines and indents; a book's own headings give way to the reader's", () => {
    const book = convertBook(SAMPLE)
    const lark = book.chapters.find((chapter) => chapter.id === "song-1")
    const wren = book.chapters.find((chapter) => chapter.id === "song-2")
    const songs = book.chapters.find((chapter) => chapter.id === "songs")
    assert.equal(lark?.html, '<p class="reader-verse">Hail to thee,<br><span class="reader-indent-1">blithe spirit!</span></p>')
    assert.equal(wren?.html, '<p class="reader-verse">Small and brown.</p>', "a heading and its subtitle both give way")
    assert.equal(songs?.html, "", "a part's page is just its title")
    assert.equal(sanitizeReaderHtml(lark?.html ?? ""), '<p class="reader-verse">Hail to thee,<br /><span class="reader-indent-1">blithe spirit!</span></p>')
    const notes = book.chapters.find((chapter) => chapter.id === "endnotes")
    assert.equal(notes?.html, "<ol><li><p>A greeting.</p></li></ol>", "endnotes lose their links back")
  })

  await test("the shelf puts the classics matching the genres asked for first", () => {
    const none = rankClassics([])
    assert.equal(none.picks.length, 0)
    assert.equal(none.rest.length, CLASSICS.length)
    const firstGenres = none.rest.slice(0, 6).map((classic) => classic.genres[0])
    assert.equal(new Set(firstGenres).size, 6, "with no genre asked for, the shelf starts with a book from each genre")

    const horror = rankClassics(["horror"])
    assert.ok(horror.picks.some(({ classic, matched }) => classic.id === "dracula" && matched.join() === "Horror"))
    assert.ok(horror.picks.every(({ classic }) => classic.genres.includes("Horror")))
    assert.equal(horror.picks.length + horror.rest.length, CLASSICS.length)
    // More genres matched ranks higher.
    const both = rankClassics(["Horror", "Mystery"])
    assert.deepEqual(both.picks[0].matched.sort(), ["Horror", "Mystery"])

    const everything = rankClassics([CLASSICS_GENRE])
    assert.equal(everything.picks.length, CLASSICS.length, "the shelf can be asked for classics as a genre")
  })

  await test("Genre counts from writers' books and classics add up under one spelling", () => {
    assert.deepEqual(
      mergeGenreCounts(
        [
          { name: "Sci-Fi", count: 2 },
          { name: "Cozy", count: 1 },
        ],
        [
          { name: "Science Fiction", count: 3 },
          { name: "Classics", count: 58 },
        ],
      ),
      [
        { name: "Classics", count: 58 },
        { name: "Sci-Fi", count: 5 },
        { name: "Cozy", count: 1 },
      ],
    )
  })

  const failed = results.filter((result) => result.error)
  for (const result of results) {
    console.log(`${result.error ? "FAIL" : "pass"}  ${result.name}${result.error ? `\n      ${result.error}` : ""}`)
  }
  console.log(`\n${results.length - failed.length}/${results.length} passed`)
  if (failed.length > 0) process.exit(1)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
