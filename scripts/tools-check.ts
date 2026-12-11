// Checks the writing tools that run in the browser: book design (the print typesetter, the PDF and the
// EPUB), the revision pass, comparing drafts, suggesting, pacing and the year in writing.
// Run with `npm run test:tools`. happy-dom stands in for the DOM the page schema needs.

import { checkSeriesContinuity, type ContinuityBook } from "../lib/series-continuity"
import assert from "node:assert/strict"
import { Window } from "happy-dom"
import JSZip from "jszip"
import { PDFDocument } from "pdf-lib"

const installDom = () => {
  const window = new Window({ url: "http://tools-check.test/" })
  const globals = globalThis as unknown as Record<string, unknown>
  globals.window = window
  globals.document = window.document
  globals.DOMParser = window.DOMParser
  globals.Node = window.Node
  globals.HTMLElement = window.HTMLElement
}

const results: { name: string; error?: string }[] = []

async function test(name: string, run: () => void | Promise<void>) {
  try {
    await run()
    results.push({ name })
  } catch (error) {
    results.push({ name, error: error instanceof Error ? error.stack ?? error.message : String(error) })
  }
}

async function main() {
  installDom()
  const { EditorState, Plugin, TextSelection } = await import("@tiptap/pm/state")
  const { getHTMLFromFragment } = await import("@tiptap/core")
  const { cloneBookDesign, DEFAULT_BOOK_DESIGN, isBareChapterTitle, normalizeBookDesign, numberInWords } = await import("../lib/book-design")
  const { bookBlocksFromHtml, smartenText } = await import("../lib/book-html")
  const { settleBook } = await import("../lib/book-typeset")
  const { bookFonts, bookTypesetInput } = await import("../lib/compile-book-pdf")
  const { bookPageSpec, buildPdfBytes, pdfTrimOf } = await import("../lib/compile-pdf")
  const { buildEpubBytes } = await import("../lib/compile-epub")
  const { buildCompileBundle } = await import("../lib/compile-pipeline")
  const { comparePages } = await import("../lib/draft-compare")
  const { computePacing } = await import("../lib/pacing")
  const { createEmptyProject, normalizeProject } = await import("../lib/project-types")
  const { analyzeRevision, sentenceSpans } = await import("../lib/revision-pass")
  const { collectSuggestions, reviewSuggestions, trackSuggestions } = await import("../lib/suggestion-tracking")
  const { resolveSuggestions } = await import("../lib/suggestions")
  const { buildYearInReview } = await import("../lib/year-review")
  const { yearCardSvg } = await import("../lib/year-card")
  const { loadBookLayoutFonts } = await import("../lib/pdf-layout")
  const { htmlToNode, manuscriptSchema } = await import("../lib/collab/schema")
  type AscriviaProject = ReturnType<typeof createEmptyProject>

  // A small novel: three chapters of two scenes, the second chapter named only by its number.
  const sentence = (seed: number) => {
    const words = "the light fell across the kitchen floor and she watched it move toward the door as if it were looking for someone".split(" ")
    return Array.from({ length: 30 }, (_, index) => words[(index * 7 + seed) % words.length]).join(" ")
  }
  const novel = (): AscriviaProject => {
    const project = createEmptyProject("The Long Way Home")
    const base = Object.values(project.documents)[0]
    const documents: AscriviaProject["documents"] = {}
    const chapters = ["The Kitchen", "Chapter 2", "Into the Dark Woods"].map((label, chapterIndex) => ({
      id: `ch${chapterIndex}`,
      label,
      type: "folder" as const,
      sectionType: "chapter" as const,
      children: [0, 1].map((sceneIndex) => {
        const id = `d${chapterIndex}${sceneIndex}`
        documents[id] = {
          ...base,
          content: Array.from({ length: 6 }, (_, index) => `<p>${sentence(index + chapterIndex)}. "Is that you?" she asked -- <em>maybe</em>...</p>`).join("") + (sceneIndex === 0 ? "<p>* * *</p><p>After the break.</p>" : ""),
        }
        return { id, label: `Scene ${sceneIndex}`, type: "document" as const, sectionType: "scene" as const }
      }),
    }))
    return normalizeProject({ ...project, treeStructure: [{ id: "manuscript", label: "Manuscript", type: "folder", children: chapters }], documents })
  }
  const design = () => {
    const value = cloneBookDesign(DEFAULT_BOOK_DESIGN)
    value.subtitle = "A Novel"
    value.front.dedication = "For my mother."
    value.front.isbnPrint = "978-1-23456-789-0"
    value.back.aboutAuthor = "Jo lives by the sea."
    value.back.alsoBy = "The Quiet House\nSalt and Ash"
    return value
  }

  /* ---------- book design ---------------------------------------------- */

  await test("book design: a design survives a round trip, and junk falls back to the default", () => {
    assert.equal(normalizeBookDesign(undefined), undefined)
    const normalized = normalizeBookDesign({ chapterStyle: "baroque", ornament: "space", front: { dedication: 42, contents: false } })
    assert.equal(normalized?.chapterStyle, "classic")
    assert.equal(normalized?.ornament, "space")
    assert.equal(normalized?.front.dedication, "")
    assert.equal(normalized?.front.contents, false)
    assert.deepEqual(normalizeBookDesign(design()), design())
    assert.equal(numberInWords(21), "Twenty-One")
    assert.equal(numberInWords(112), "One Hundred Twelve")
    assert.ok(isBareChapterTitle("Chapter 12") && isBareChapterTitle("XII") && isBareChapterTitle("chapter twelve"))
    assert.ok(!isBareChapterTitle("The Kitchen") && !isBareChapterTitle("Chapter of Accidents"))
  })

  await test("book design: pages read italics, scene breaks typed as asterisks, and curly quotes", () => {
    const blocks = bookBlocksFromHtml('<p>She <em>ran</em>.</p><p>* * *</p><hr class="page-break"><p style="text-align: center">The end</p>')
    assert.deepEqual(
      blocks.map((block) => block.kind),
      ["paragraph", "scene-break", "page-break", "paragraph"],
    )
    const first = blocks[0]
    assert.ok("runs" in first && first.runs.some((run) => run.italic && run.text === "ran"))
    assert.equal(smartenText(`"It's -- well..." 'yes'`), "“It’s — well…” ‘yes’")
  })

  await test("book design: the typesetter lays out front matter, chapters on right-hand pages and a contents that agrees", async () => {
    const fonts = await loadBookLayoutFonts()
    const bundle = buildCompileBundle(novel(), "preset-manuscript-pdf", "pdf")
    const trim = pdfTrimOf("6x9")
    const { layout } = settleBook(bookTypesetInput(bundle, design(), "Jo Writer"), bookFonts(fonts), (count) => bookPageSpec(trim, count))
    assert.deepEqual(layout.missingCharacters, [])
    assert.equal(layout.contents.length, 5, "three chapters, About the Author and Also by")
    for (const entry of layout.contents.slice(0, 3)) {
      assert.equal(entry.page % 2, 1, `${entry.title} opens on a right-hand page`)
      assert.equal(layout.pages[entry.page - 1].role, "opening")
    }
    // Chapter 2 is named only by its number, so its opening says "Chapter Two" once.
    assert.equal(layout.contents[1].title, "Chapter Two")
    // The contents page lists the page each chapter starts on.
    const contentsPage = layout.pages[(layout.contentsPage ?? 0) - 1]
    const printed = contentsPage.ops.filter((op) => op.kind === "text").map((op) => (op.kind === "text" ? op.text : ""))
    assert.ok(printed.includes(String(layout.contents[0].page)))
    // Scene breaks draw the ornament; blank pages carry nothing, not even a number.
    assert.ok(layout.pages.some((page) => page.ops.some((op) => op.kind === "ornament")))
    assert.ok(layout.pages.filter((page) => page.role === "blank").every((page) => page.ops.length === 0))
  })

  await test("book design: a designed PDF and EPUB come out whole", async () => {
    const project = novel()
    const pdf = await buildPdfBytes(buildCompileBundle(project, "preset-manuscript-pdf", "pdf"), { trim: "6x9", design: design(), author: "Jo Writer" })
    const document = await PDFDocument.load(pdf)
    assert.ok(document.getPageCount() > 10)
    assert.equal(document.getAuthor(), "Jo Writer")
    // The manuscript stays plain whatever the design.
    const manuscript = await PDFDocument.load(await buildPdfBytes(buildCompileBundle(project, "preset-manuscript-pdf", "pdf"), { trim: "letter", design: design(), author: "Jo Writer" }))
    assert.ok(manuscript.getPageCount() < document.getPageCount())

    const epub = await JSZip.loadAsync(await buildEpubBytes(buildCompileBundle(project, "preset-ebook-epub", "epub"), { design: design(), author: "Jo Writer" }))
    const opf = await epub.file("OEBPS/content.opf")!.async("string")
    assert.ok(opf.includes("<dc:creator id=\"author\">Jo Writer</dc:creator>"))
    assert.ok(opf.includes('href="images/ornament.svg"'))
    const chapter = await epub.file(Object.keys(epub.files).find((name) => name.includes("chapter-"))!)!.async("string")
    assert.ok(chapter.includes('<p class="chapter-label">Chapter One</p>'))
    assert.ok(chapter.includes('<span class="dropcap">'))
    assert.ok(chapter.includes("“Is that you?”"))
    assert.ok(chapter.includes('class="scene-break"'))
    const files = Object.keys(epub.files)
    assert.ok(files.some((name) => name.startsWith("OEBPS/front-")) && files.some((name) => name.startsWith("OEBPS/back-")))
  })

  await test("book design: pending suggestions never print", () => {
    const html = '<p>The <span data-suggestion="delete" data-suggestion-id="a">cat</span><span data-suggestion="insert" data-suggestion-id="a">dog</span> sat.</p>'
    assert.equal(resolveSuggestions(html, "original"), "<p>The cat sat.</p>")
    assert.equal(resolveSuggestions(html, "accepted"), "<p>The dog sat.</p>")
    const project = novel()
    project.documents.d00.content = html
    const bundle = buildCompileBundle(project, "preset-manuscript-pdf", "pdf")
    assert.ok(bundle.text.includes("The cat sat.") && !bundle.text.includes("dog"))
  })

  /* ---------- the revision pass ------------------------------------------ */

  await test("revision pass: echoes, filter words, adverbs, phrases, rhythm and tags, sparing story names", () => {
    const blocks = [
      `She saw the door open. The door swung slowly, and she could see the light. "Get out," he hissed. "Now," she said softly.`,
      "He turned to face her. He turned to face the window. She turned to face him again.",
      "Marguerite walked. Marguerite stopped. Marguerite smiled at the window.",
    ]
    const report = analyzeRevision(blocks, { ignore: ["Marguerite Dubois"] })
    const marked = (category: string) => report.hits.filter((hit) => hit.category === category).map((hit) => blocks[hit.block].slice(hit.from, hit.to))
    assert.ok(report.top.echoes.some((entry) => entry.label === "door"))
    assert.ok(!report.top.echoes.some((entry) => entry.label === "marguerite"))
    assert.ok(marked("filter").includes("could see"))
    assert.ok(!marked("filter").includes("see"), "see inside could see isn't marked twice")
    assert.ok(marked("adverbs").includes("slowly"))
    assert.ok(report.top.phrases.some((entry) => entry.label === "turned to face"))
    assert.ok(marked("dialogue").includes("hissed") && marked("dialogue").includes("said softly"))
    // A quotation ending in ? or ! carries on into its tag.
    assert.deepEqual(
      sentenceSpans("One. Two! “Three?” he said. Four").map((span) => span.words),
      [1, 1, 3, 1],
    )
  })

  /* ---------- comparing drafts ---------------------------------------------- */

  await test("compare: unchanged paragraphs line up, changed ones show their words, and the rest are new or gone", () => {
    const result = comparePages(
      "<p>The ferry left at seven.</p><p>She wrote a letter every morning and never sent it.</p><p>It rained.</p>",
      "<p>The ferry left at seven.</p><p>She wrote a letter every single morning, and never sent it.</p><p>A gull landed.</p>",
    )
    assert.deepEqual(
      result.rows.map((row) => row.kind),
      ["same", "changed", "removed", "added"],
    )
    assert.ok(result.rows[1].right?.some((segment) => segment.type === "insert" && segment.text.includes("single")))
    assert.equal(result.wordsRemoved, 2)
    assert.ok(comparePages("<p>Same.</p>", "<p>Same.</p>").identical)
  })

  /* ---------- suggesting ------------------------------------------------------ */

  await test("suggesting: typing, deleting and replacing wait as suggestions, and accept or reject settles them", () => {
    const schema = manuscriptSchema()
    const me = { id: "u_ed", name: "Ed", color: "#336699" }
    let suggesting = true
    const plugin = new Plugin({ appendTransaction: (trs, before, after) => (suggesting ? trackSuggestions(trs, before, after, me) : null) })
    const make = (html: string) => EditorState.create({ schema, doc: htmlToNode(html, schema), plugins: [plugin] })
    const html = (state: InstanceType<typeof EditorState>) => getHTMLFromFragment(state.doc.content, schema)
    const plain = (state: InstanceType<typeof EditorState>, mode: "original" | "accepted") => resolveSuggestions(html(state), mode).replace(/<[^>]+>/g, "")

    let state = make("<p>Hello world</p>")
    state = state.applyTransaction(state.tr.insertText("X", 6)).state
    state = state.applyTransaction(state.tr.insertText("Y", 7)).state
    assert.equal(collectSuggestions(state.doc).length, 1, "typing on grows one suggestion")
    assert.equal(plain(state, "original"), "Hello world")

    state = make("<p>Hello world</p>")
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 12)))
    state = state.applyTransaction(state.tr.delete(11, 12)).state
    assert.equal(state.selection.head, 11, "backspace leaves the caret before what it struck")
    state = state.applyTransaction(state.tr.delete(10, 11)).state
    assert.equal(collectSuggestions(state.doc).length, 1)
    assert.equal(plain(state, "original"), "Hello world")
    assert.equal(plain(state, "accepted"), "Hello wor")

    state = make("<p>The cat sat.</p>")
    state = state.applyTransaction(state.tr.insertText("dog", 5, 8)).state
    const [replaced] = collectSuggestions(state.doc)
    assert.equal(`${replaced.deleted}|${replaced.inserted}`, "cat|dog")
    assert.equal(html(state.applyTransaction(reviewSuggestions(state, "all", "accept")!).state), "<p>The dog sat.</p>")
    assert.equal(html(state.applyTransaction(reviewSuggestions(state, new Set([replaced.id]), "reject")!).state), "<p>The cat sat.</p>")

    state = make("<p>Hello world</p>")
    state = state.applyTransaction(state.tr.insertText("big ", 7)).state
    state = state.applyTransaction(state.tr.delete(7, 11)).state
    assert.equal(html(state), "<p>Hello world</p>", "deleting your own suggestion takes it away")

    state = make("<p>One</p><p>Two</p><p>Three</p>")
    state = state.applyTransaction(state.tr.delete(6, 9)).state
    assert.equal(html(state.applyTransaction(reviewSuggestions(state, "all", "accept")!).state), "<p>One</p><p>Three</p>", "an emptied paragraph goes")

    suggesting = false
    state = make("<p>Plain</p>")
    state = state.applyTransaction(state.tr.insertText("!", 6)).state
    assert.equal(html(state), "<p>Plain!</p>")
  })

  /* ---------- pacing and the year ------------------------------------------- */

  await test("pacing: a finish date at the recent rate, and what a deadline asks", () => {
    const history: Record<string, number> = { "2026-10-01": 700, "2026-10-05": 700, "2026-10-09": 700, "2026-09-01": 5000 }
    const pacing = computePacing({ history, total: 10_000, target: 12_100, deadline: "2026-10-30", today: "2026-10-10" })
    assert.equal(pacing.recentWords, 2100)
    assert.equal(pacing.recentWritingDays, 3)
    assert.equal(pacing.perDay, 150)
    assert.equal(pacing.projectedFinish, "2026-10-24")
    assert.equal(pacing.deadline?.daysLeft, 21)
    assert.equal(pacing.deadline?.perDayNeeded, 100)
    assert.equal(pacing.deadline?.onTrack, true)
    assert.equal(pacing.last30.length, 30)
    assert.equal(pacing.bestDay?.words, 5000)
    assert.equal(computePacing({ history: {}, total: 0, target: 1000, today: "2026-10-10" }).projectedFinish, null)
  })

  await test("year in writing: runs of days, the best month, and a card that names only what it should", () => {
    const review = buildYearInReview({
      year: 2026,
      projects: [
        { id: "a", title: "A", history: { "2026-01-01": 100, "2026-01-02": 100, "2026-01-03": 100, "2026-05-01": 900, "2025-12-31": 50 }, typed: { "2026-01-01": 80 } },
        { id: "b", title: "B", history: { "2026-01-02": 50 }, typed: {} },
      ],
      keepsakes: [{ badgeId: "k", name: "First", earnedAt: "2026-02-01T00:00:00Z" }],
      published: [],
      sprints: [],
      challengesFinished: [],
      draftsCompleted: [],
    })
    assert.equal(review.words, 1250)
    assert.equal(review.days, 4)
    assert.deepEqual(review.longestStreak, { days: 3, from: "2026-01-01", to: "2026-01-03" })
    assert.equal(review.bestMonth?.month, 4)
    assert.deepEqual(review.years, [2026, 2025])
    assert.deepEqual(review.projects.map((project) => project.id), ["a", "b"])
    const svg = yearCardSvg(review, { name: "Jo <Writer>", handle: "jo" })
    assert.ok(svg.includes("1,250") && svg.includes("Jo &lt;Writer&gt;") && svg.includes("May"))
    assert.ok(!yearCardSvg(review, null).includes("@"))
  })

  await test("series continuity: facts that agree, sentences to read again, sheets kept twice, and where each appears", () => {
    const at = "2026-10-11T00:00:00.000Z"
    const mara = { id: "entity-mara", type: "character" as const, name: "Mara Venn", aliases: ["Mara"], summary: "A lamplighter.", notes: "", facts: [{ label: "Eyes", value: "green" }, { label: "Born", value: "1842" }], createdAt: at, updatedAt: at }
    const books: ContinuityBook[] = [
      {
        id: "b1",
        name: "The Lamplighter",
        entities: {},
        chapters: [{ id: "c1", title: "One", text: "Mara's green eyes caught the flame. Mara was born in 1842, the year of the fog. Nobody else came." }],
      },
      {
        id: "b2",
        name: "The Fog Year",
        entities: { "entity-other": { ...mara, id: "entity-other", facts: [{ label: "Eyes", value: "grey" }] } },
        chapters: [{ id: "c2", title: "Two", text: "Mara narrowed her grey eyes.\nThe eyes of the city were on her. Mara Venn laughed." }],
      },
    ]
    const report = checkSeriesContinuity({ [mara.id]: mara }, books)
    const eyes = report.facts.find((fact) => fact.label === "Eyes")
    assert.ok(eyes)
    assert.equal(eyes.agreeing, 1)
    assert.deepEqual(eyes.toCheck.map((entry) => [entry.bookName, entry.sentence]), [["The Fog Year", "Mara narrowed her grey eyes."]])
    const born = report.facts.find((fact) => fact.label === "Born")
    assert.equal(born?.agreeing, 1)
    assert.equal(born?.toCheck.length, 0)
    assert.deepEqual(report.appearances[0].books.map((book) => book.mentions), [2, 2])
    assert.equal(report.duplicates.length, 1)
    assert.equal(report.duplicates[0].bookName, "The Fog Year")
    assert.ok(report.duplicates[0].differences.some((difference) => difference.includes("Eyes: green in the series, grey here")))
    // Facts on a sheet survive a project's round trip.
    const project = normalizeProject({ ...createEmptyProject("Book"), entities: { [mara.id]: mara } })
    assert.deepEqual(project.entities[mara.id].facts, mara.facts)
    assert.equal(normalizeProject({ ...createEmptyProject("Book"), entities: { [mara.id]: { ...mara, facts: undefined } } }).entities[mara.id].facts, undefined)
  })

  const failed = results.filter((result) => result.error)
  for (const result of results) console.log(`${result.error ? "FAIL" : "pass"}  ${result.name}${result.error ? `\n      ${result.error}` : ""}`)
  console.log(`\n${results.length - failed.length}/${results.length} passed`)
  if (failed.length > 0) process.exit(1)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
