import assert from "node:assert/strict"
import JSZip from "jszip"
import { PDFDocument } from "pdf-lib"
import { SHARED_SETTINGS } from "../lib/collab/project-doc"
import { buildManuscriptModel, buildSubmissionDocx, buildSubmissionPdf, manuscriptWordCount, roundedWordCount, submissionSegments } from "../lib/submission-manuscript"
import { readFileSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { performance } from "node:perf_hooks"
import {
  createEmptyProject,
  extractCurrentProject,
  normalizeProject,
  type DocumentData,
  type AscriviaProject,
  type TreeNode,
} from "../lib/project-types"
import { buildCompileBundle, type CompileSegment } from "../lib/compile-pipeline"
import {
  buildInlineDiff,
  computeWordCountFromHtml,
  createSnapshotRecord,
  htmlToPlainText,
} from "../lib/snapshot-utils"

type TestResult = {
  name: string
  status: "pass" | "fail"
  durationMs: number
  error?: string
}

interface SectionSummary {
  title: string
  results: TestResult[]
}

const runTest = async (name: string, testFn: () => void | Promise<void>): Promise<TestResult> => {
  const started = performance.now()
  try {
    await testFn()
    return {
      name,
      status: "pass",
      durationMs: performance.now() - started,
    }
  } catch (error) {
    return {
      name,
      status: "fail",
      durationMs: performance.now() - started,
      error: error instanceof Error ? error.message : String(error),
    }
  }
}

const moduleExports = <T extends object>(importedModule: any): T => {
  return (importedModule?.default ?? importedModule) as T
}

const summarizeSection = (title: string, results: TestResult[]): SectionSummary => ({ title, results })

const passCount = (results: TestResult[]): number => results.filter((result) => result.status === "pass").length
const failCount = (results: TestResult[]): number => results.filter((result) => result.status === "fail").length

const createDocument = (
  content: string,
  sectionLabel: string,
  overrides?: Partial<DocumentData>,
): DocumentData => {
  const now = new Date().toISOString()
  const words = content
    .replace(/<[^>]+>/g, " ")
    .split(/\s+/)
    .filter(Boolean).length

  return {
    content,
    synopsis: `${sectionLabel} synopsis`,
    notes: "",
    wordTarget: 1500,
    comments: [],
    bookmarks: [],
    status: "draft",
    label: "none",
    keywords: "",
    metadata: {
      status: "draft",
      label: "none",
      keywords: "",
    },
    wordCount: words,
    createdAt: now,
    lastModified: now,
    ...overrides,
  }
}

const createCompileFixture = (): AscriviaProject => {
  const project = createEmptyProject("Compile Regression")

  const tree: TreeNode[] = [
    {
      id: "root",
      label: "Compile Regression",
      type: "folder",
      sectionType: "chapter",
      includeInCompile: true,
      children: [
        {
          id: "front-1",
          label: "Title Page",
          type: "document",
          sectionType: "front-matter",
          includeInCompile: true,
          metadataTemplateId: null,
        },
        {
          id: "chapter-1",
          label: "Chapter 1",
          type: "folder",
          sectionType: "chapter",
          includeInCompile: true,
          children: [
            {
              id: "scene-1",
              label: "Scene 1",
              type: "document",
              sectionType: "scene",
              includeInCompile: true,
              metadataTemplateId: null,
            },
            {
              id: "scene-hidden",
              label: "Hidden Scene",
              type: "document",
              sectionType: "scene",
              includeInCompile: false,
              metadataTemplateId: null,
            },
          ],
        },
        {
          id: "research-1",
          label: "Reference PDF",
          type: "document",
          sectionType: "research",
          includeInCompile: true,
          metadataTemplateId: null,
        },
        {
          id: "notes-1",
          label: "Author Notes",
          type: "document",
          sectionType: "notes",
          includeInCompile: true,
          metadataTemplateId: null,
        },
        {
          id: "back-1",
          label: "Appendix",
          type: "document",
          sectionType: "back-matter",
          includeInCompile: true,
          metadataTemplateId: null,
        },
      ],
    },
  ]

  project.treeStructure = tree
  project.documents = {
    "front-1": createDocument("<p>Front matter text</p>", "Front Matter", { synopsis: "Front synopsis" }),
    "scene-1": createDocument("<p>The main manuscript scene.</p>", "Scene 1", { synopsis: "Scene synopsis" }),
    "scene-hidden": createDocument("<p>This should not compile.</p>", "Hidden Scene"),
    "research-1": createDocument("<p>Research reference body.</p>", "Research", {
      research: {
        type: "pdf",
        sourceName: "reference.pdf",
        sourcePath: "/tmp/reference.pdf",
        indexedText: "Research reference body.",
        importedAt: new Date().toISOString(),
      },
      synopsis: "Research synopsis",
    }),
    "notes-1": createDocument("<p>Internal notes should be optional.</p>", "Notes"),
    "back-1": createDocument("<p>Back matter section.</p>", "Back Matter", { synopsis: "Back synopsis" }),
  }

  return project
}

// Chapters whose only document is named after the chapter, with text that opens on the title too.
const createChapterTitleFixture = (): AscriviaProject => {
  const project = createEmptyProject("Lucy")
  const chapter = (id: string, label: string, children: TreeNode[]): TreeNode => ({
    id,
    label,
    type: "folder",
    sectionType: "chapter",
    includeInCompile: true,
    children,
  })
  const scene = (id: string, label: string): TreeNode => ({
    id,
    label,
    type: "document",
    sectionType: "scene",
    includeInCompile: true,
    metadataTemplateId: null,
  })

  project.treeStructure = [
    {
      id: "root",
      label: "Lucy",
      type: "folder",
      sectionType: "chapter",
      includeInCompile: true,
      children: [
        chapter("manuscript", "Manuscript", [
          chapter("chapter-2", "Chapter 2", [scene("doc-2", "Chapter 2")]),
          chapter("chapter-3", "Chapter 3", [scene("doc-3", "Chapter 3"), scene("doc-3b", "The River")]),
        ]),
      ],
    },
  ]
  project.documents = {
    "doc-2": createDocument("<p>Chapter 2</p><p>What was that sinister feeling?</p>", "Chapter 2"),
    "doc-3": createDocument('<p></p><p style="text-align: center">CHAPTER 3</p><p>A few days <em>passed</em>.</p>', "Chapter 3"),
    "doc-3b": createDocument("<p>She walked to the river.</p>", "The River"),
  }
  return project
}

const runMigrationTests = async (): Promise<SectionSummary> => {
  const results: TestResult[] = []

  results.push(
    await runTest("normalizes legacy projects with missing settings and document fields", () => {
      const legacy = {
        metadata: {
          name: "Legacy Project",
          version: "1.0.0",
          createdAt: "2024-01-01T00:00:00.000Z",
          lastModified: "2024-01-01T00:00:00.000Z",
        },
        settings: {
          theme: "dark",
          fontSize: "18",
        },
        treeStructure: [
          {
            id: "root",
            label: "Legacy Project",
            type: "folder",
            children: [
              {
                id: "doc-1",
                label: "Scene 1",
                type: "document",
                sectionType: "scene",
              },
            ],
          },
        ],
        documents: {
          "doc-1": {
            content: "<p>Hello legacy world</p>",
            synopsis: "",
            notes: "",
            status: "draft",
            label: "none",
            keywords: "legacy",
          },
        },
      }

      const normalized = normalizeProject(legacy)
      const migratedDoc = normalized.documents["doc-1"]

      assert.equal(normalized.settings.theme, "dark")
      assert.equal(normalized.settings.snapshotSettings.enabled, true)
      assert.equal(normalized.settings.targetsSettings.defaultDocumentWordTarget, 1500)
      // Snapshots are kept apart from the project now (lib/cloud/project-storage.ts), so a page leaves them out.
      assert.equal("snapshots" in migratedDoc, false)
      assert.equal(Array.isArray(migratedDoc.comments), true)
      assert.equal(Array.isArray(migratedDoc.bookmarks), true)
      assert.equal(migratedDoc.bookmarks.length, 0)
      assert.equal(migratedDoc.wordTarget, 1500)
      assert.equal(migratedDoc.metadata.status, "draft")
      assert.equal(migratedDoc.metadata.keywords, "legacy")
      assert.equal(migratedDoc.wordCount > 0, true)
      assert.equal(Array.isArray(normalized.collections), true)
      assert.equal(normalized.collections.length, 0)
      assert.equal(normalized.settings.compilePresets.some((preset) => preset.outputFormat === "pdf"), true)
      assert.equal(normalized.settings.compilePresets.some((preset) => preset.outputFormat === "epub"), true)
      assert.equal(normalized.settings.compilePresets.every((preset) => Array.isArray(preset.sectionLayouts) && preset.sectionLayouts.length === 6), true)
    }),
  )

  results.push(
    await runTest("fills in missing documents referenced in tree structure", () => {
      const partial = {
        metadata: {
          name: "Tree First",
          version: "0.9.0",
          createdAt: "2024-01-01T00:00:00.000Z",
          lastModified: "2024-01-01T00:00:00.000Z",
        },
        settings: {},
        treeStructure: [
          {
            id: "root",
            label: "Tree First",
            type: "folder",
            children: [{ id: "doc-missing", label: "Recovered Doc", type: "document" }],
          },
        ],
        documents: {},
      }

      const normalized = normalizeProject(partial)
      const recoveredDoc = normalized.documents["doc-missing"]
      assert.ok(recoveredDoc)
      assert.equal(recoveredDoc.content, "")
      assert.equal(recoveredDoc.wordTarget, normalized.settings.targetsSettings.defaultDocumentWordTarget)
    }),
  )

  results.push(
    await runTest("infers research item type from legacy source path during migration", () => {
      const legacyResearch = {
        metadata: {
          name: "Research Legacy",
          version: "1.0.0",
          createdAt: "2024-01-01T00:00:00.000Z",
          lastModified: "2024-01-01T00:00:00.000Z",
        },
        settings: {},
        treeStructure: [
          {
            id: "root",
            label: "Research Legacy",
            type: "folder",
            children: [{ id: "research-doc", label: "Paper", type: "document", sectionType: "research" }],
          },
        ],
        documents: {
          "research-doc": {
            content: "",
            synopsis: "",
            notes: "",
            research: {
              sourcePath: "/Users/test/Paper.pdf",
              sourceName: "Paper.pdf",
            },
          },
        },
      }

      const normalized = normalizeProject(legacyResearch)
      assert.equal(normalized.documents["research-doc"].research?.type, "pdf")
      assert.equal(normalized.documents["research-doc"].research?.sourceName, "Paper.pdf")
    }),
  )

  return summarizeSection("Data Migration Tests", results)
}

const runCompileRegressionTests = async (): Promise<SectionSummary> => {
  const results: TestResult[] = []

  results.push(
    await runTest("manuscript preset excludes research and notes while keeping front/back matter", () => {
      const project = createCompileFixture()
      const bundle = buildCompileBundle(project, "preset-manuscript-docx", "docx")

      const sectionTypes = bundle.segments.map((segment) => segment.sectionType)
      assert.equal(sectionTypes.includes("front-matter"), true)
      assert.equal(sectionTypes.includes("back-matter"), true)
      assert.equal(sectionTypes.includes("research"), false)
      assert.equal(sectionTypes.includes("notes"), false)
      assert.equal(bundle.html.includes("<hr />"), true)
      assert.equal(bundle.segments.some((segment) => segment.id === "scene-hidden"), false)
    }),
  )

  results.push(
    await runTest("section layouts format titles, hide scene headings, and skip omitted text", () => {
      const project = createCompileFixture()
      const preset = project.settings.compilePresets.find((entry) => entry.id === "preset-manuscript-docx")
      assert.ok(preset)
      preset!.sectionLayouts = preset!.sectionLayouts.map((layout) => {
        if (layout.sectionType === "chapter") {
          return {
            ...layout,
            includeTitle: true,
            includeText: false,
            titleFormat: "Chapter <$n>: <$title>",
            titleAlign: "center",
            titleUppercase: true,
            breakBefore: "page-break",
          }
        }
        if (layout.sectionType === "scene") {
          return {
            ...layout,
            includeTitle: false,
            includeText: true,
            breakBefore: "none",
          }
        }
        return layout
      })

      const bundle = buildCompileBundle(project, "preset-manuscript-docx", "html")
      assert.equal(bundle.html.includes("CHAPTER 1: CHAPTER 1"), true)
      assert.equal(bundle.html.includes('style="text-align:center"'), true)
      assert.equal(bundle.html.includes("<h"), true)
      assert.equal(bundle.html.includes("Scene 1"), false)
      assert.equal(bundle.html.includes("The main manuscript scene."), true)
      assert.equal(bundle.html.includes("page-break-after"), true)
      const scene = bundle.segments.find((segment) => segment.id === "scene-1")
      assert.equal(scene?.displayTitle, "")
      assert.equal(scene?.includeTitle, false)
      const chapter = bundle.segments.find((segment) => segment.id === "chapter-1")
      assert.equal(chapter?.includeText, false)
      assert.equal(chapter?.breakBefore, "page-break")
    }),
  )

  results.push(
    await runTest("full html preset includes research/notes and synopsis text", () => {
      const project = createCompileFixture()
      const bundle = buildCompileBundle(project, "preset-full-html", "html")

      const sectionTypes = bundle.segments.map((segment) => segment.sectionType)
      assert.equal(sectionTypes.includes("research"), true)
      assert.equal(sectionTypes.includes("notes"), true)
      assert.equal(bundle.html.includes("Research synopsis"), true)
      assert.equal(bundle.markdown.includes("Research reference body."), true)
    }),
  )

  results.push(
    await runTest("markdown and plain text decode entities and keep block breaks", () => {
      const project = createCompileFixture()
      project.documents["scene-1"] = createDocument(
        "<h2>Storm</h2><p>Salt &amp; rain fell.</p><ul><li><p>Typed &lt;tag&gt;</p></li><li><p>Kept &amp;lt; as text</p></li></ul>",
        "Scene 1",
      )
      const bundle = buildCompileBundle(project, "preset-submission-markdown", "markdown")

      for (const output of [bundle.markdown, bundle.text]) {
        assert.equal(output.includes("&amp;"), false)
        assert.equal(output.includes("Storm\n\nSalt & rain fell."), true)
      }
      assert.equal(bundle.text.includes("Typed <tag>\n\nKept &lt; as text"), true)
      assert.equal(bundle.markdown.includes("- Typed <tag>\n\n- Kept &lt; as text"), true)
    }),
  )

  results.push(
    await runTest("compile bundle remains fast for medium-large projects", () => {
      const project = createEmptyProject("Perf Compile")
      const root = project.treeStructure[0]
      if (!root.children) root.children = []
      project.documents = {}

      const generatedNodes: TreeNode[] = []
      for (let index = 0; index < 240; index += 1) {
        const docId = `perf-doc-${index}`
        generatedNodes.push({
          id: docId,
          label: `Scene ${index + 1}`,
          type: "document",
          sectionType: "scene",
          includeInCompile: true,
          metadataTemplateId: null,
        })
        project.documents[docId] = createDocument(
          `<p>${"word ".repeat(120)}${index}</p>`,
          `Scene ${index + 1}`,
          { synopsis: `Synopsis ${index + 1}` },
        )
      }

      root.children = generatedNodes
      const started = performance.now()
      const bundle = buildCompileBundle(project, "preset-submission-markdown", "markdown")
      const elapsed = performance.now() - started

      assert.equal(bundle.segments.length, 240)
      assert.ok(elapsed < 8000, `Compile regression budget exceeded: ${elapsed.toFixed(2)}ms`)
    }),
  )

  results.push(
    await runTest("a chapter title prints once in every format when its document and first line repeat it", async () => {
      const project = createChapterTitleFixture()
      const { segments } = buildCompileBundle(project, "preset-manuscript-docx", "html")
      assert.deepEqual(
        segments.map((segment) => [segment.id, segment.displayTitle, segment.opensWithTitle, segment.breakBefore]),
        [
          ["chapter-2", "Chapter 2", false, "none"],
          ["doc-2", "", true, "none"],
          ["chapter-3", "Chapter 3", false, "line"],
          ["doc-3", "", true, "none"],
          ["doc-3b", "The River", false, "line"],
        ],
      )

      const count = (output: string, pattern: RegExp) => output.match(pattern)?.length ?? 0
      for (const format of ["html", "markdown", "txt"] as const) {
        const bundle = buildCompileBundle(project, "preset-manuscript-docx", format)
        const output = format === "html" ? bundle.html : format === "markdown" ? bundle.markdown : bundle.text
        assert.equal(count(output, /chapter 3/gi), 1, `${format} prints Chapter 3 once`)
        assert.equal(count(output, /manuscript/gi), 0, `${format} leaves out the Manuscript folder`)
        assert.equal(output.includes("A few days"), true)
      }
      // Lines only come between text and the next section, never under a title.
      assert.equal(/<\/h\d>\s*<hr/.test(buildCompileBundle(project, "preset-manuscript-docx", "html").html), false)

      const { layoutPdf, loadPdfLayoutFonts } = await import("../lib/pdf-layout")
      const { pdfLayoutSource } = await import("../lib/compile-pdf")
      const fonts = await loadPdfLayoutFonts()
      for (const presetId of ["preset-manuscript-docx", "preset-manuscript-pdf"]) {
        const layout = layoutPdf(pdfLayoutSource(buildCompileBundle(project, presetId, "pdf")), fonts, { keepLines: true })
        const lines = layout.pages.flatMap((page) => page.lines.map((line) => line.text))
        assert.equal(lines.filter((line) => /^chapter 3$/i.test(line)).length, 1, `${presetId} pdf prints Chapter 3 once`)
        assert.equal(lines.includes("Manuscript"), false)
        // The skipped line stays in the document's blocks, so page lines in the editor still match its text.
        assert.equal(layout.documents["doc-3"].blocks[0].text, "CHAPTER 3")
        assert.equal(lines.includes("* * *"), presetId === "preset-manuscript-docx")
      }

      const { buildEpubBytes } = await import("../lib/compile-epub")
      const JSZip = (await import("jszip")).default
      const zip = await JSZip.loadAsync(await buildEpubBytes(buildCompileBundle(project, "preset-ebook-epub", "epub")))
      const chapterFiles = Object.keys(zip.files).filter((name) => /chapter-\d+\.xhtml$/.test(name)).sort()
      assert.equal(chapterFiles.length, 3, "no chapter title sits alone in its own file")
      const third = await zip.file(chapterFiles[1])!.async("string")
      assert.equal(count(third, /chapter 3/gi), 2, "the file title and one heading")
      assert.equal(third.includes('<p class="align-center">'), false)
      const nav = await zip.file("OEBPS/nav.xhtml")!.async("string")
      assert.deepEqual([...nav.matchAll(/xhtml">([^<]+)</g)].map((match) => match[1]), ["Chapter 2", "Chapter 3", "The River"])
    }),
  )

  results.push(
    await runTest("print-ready PDFs are the trim size, mirror their margins, number pages and open chapters on the right", async () => {
      const { PDFDocument } = await import("pdf-lib")
      const { buildPdfBytes, bookPageSpec, insideMarginFor, pdfLayoutSource } = await import("../lib/compile-pdf")
      const { layoutPdf, loadPdfLayoutFonts, leftMarginOf, LETTER_SPEC } = await import("../lib/pdf-layout")
      const project = createChapterTitleFixture()
      const bundle = buildCompileBundle(project, "preset-manuscript-pdf", "pdf")

      // The manuscript stays US Letter, and the default layout is unchanged.
      const letter = await PDFDocument.load(await buildPdfBytes(bundle))
      assert.deepEqual(letter.getPage(0).getSize(), { width: 612, height: 792 })
      const sixByNine = await PDFDocument.load(await buildPdfBytes(bundle, { trim: "6x9" }))
      for (const page of sixByNine.getPages()) assert.deepEqual(page.getSize(), { width: 432, height: 648 })
      assert.equal(sixByNine.getTitle(), bundle.title)

      // The gutter grows with the page count, and stays at the spine on both sides of a spread.
      assert.ok(insideMarginFor(100) < insideMarginFor(400) && insideMarginFor(400) < insideMarginFor(800))
      const spec = bookPageSpec({ width: 432, height: 648 }, 100)
      assert.equal(leftMarginOf(spec, 1), spec.inside)
      assert.equal(leftMarginOf(spec, 2), spec.outside)
      assert.equal(leftMarginOf(LETTER_SPEC, 2), LETTER_SPEC.inside)

      const fonts = await loadPdfLayoutFonts()
      const layout = layoutPdf(pdfLayoutSource(bundle), fonts, { keepLines: true, page: spec })
      // The title alone on page 1, page 2 blank, and the text from page 3, a right-hand page.
      assert.deepEqual(layout.pages[0].lines.map((line) => line.text), [bundle.title])
      assert.equal(layout.pages[1].lines.length, 0)
      assert.ok(layout.pages[2].lines.length > 0)
      // Every line sits inside its page's margins.
      layout.pages.forEach((page, index) => {
        for (const line of page.lines) assert.ok(line.x >= leftMarginOf(spec, index + 1) - 0.01, `page ${index + 1} line inside its margin`)
      })
    }),
  )

  results.push(
    await runTest("word exports keep italics, nested emphasis, quotes, page breaks, and scene breaks", async () => {
      const { buildDocxBlob } = await import("../lib/compile-docx")
      const JSZip = (await import("jszip")).default
      const project = createCompileFixture()
      project.documents["scene-1"].content =
        '<p>She <em>ran</em> and <strong><em>hid</em></strong> there.</p><hr class="page-break"><p>Next page.</p>' +
        "<blockquote><p>A <em>quoted</em> line.</p><p>Second line.</p></blockquote>"
      const bundle = buildCompileBundle(project, "preset-manuscript-docx", "docx")
      const zip = await JSZip.loadAsync(await (await buildDocxBlob(bundle)).arrayBuffer())
      const xml = await zip.file("word/document.xml")!.async("string")
      const paragraphs = [...xml.matchAll(/<w:p>[\s\S]*?<\/w:p>/g)].map((match) => match[0])
      const runs = paragraphs.flatMap((paragraph) => [...paragraph.matchAll(/<w:r>[\s\S]*?<\/w:r>/g)].map((match) => match[0]))
      const run = (text: string) => runs.find((entry) => entry.includes(`>${text}</w:t>`)) ?? ""

      assert.equal(paragraphs[0].includes("Compile Regression"), true, "no blank paragraph before the title")
      assert.equal(run("ran").includes("<w:i/>"), true)
      assert.equal(run("hid").includes("<w:i/>") && run("hid").includes("<w:b/>"), true)
      assert.equal(run(" there.").includes("<w:i/>"), false)
      assert.equal(xml.includes('w:type="page"'), true)
      assert.equal(paragraphs.some((paragraph) => paragraph.includes(">* * *</w:t>") && paragraph.includes('w:jc w:val="center"')), true)
      assert.equal(run("quoted").includes("<w:i/>"), true)
      assert.equal(run(" line.").includes("<w:i/>"), false, "a quote's italics stop where they end")
      const second = paragraphs.find((paragraph) => paragraph.includes(">Second line.</w:t>")) ?? ""
      assert.equal(second.includes("w:ind"), true, "each quoted paragraph is its own indented paragraph")
    }),
  )

  results.push(
    await runTest("markdown keeps bold, italics, lists, quotes, and literal symbols", () => {
      const project = createCompileFixture()
      project.documents["scene-1"].content =
        "<p>She <em>ran </em>and <strong><em>hid</em></strong>.</p><ol><li><p>one</p></li><li><p>two</p></li></ol>" +
        "<blockquote><p>Quoted<br>on two lines</p></blockquote><p>5 * 3 = snake_case</p><p>- a dash</p>"
      const { markdown, text } = buildCompileBundle(project, "preset-submission-markdown", "markdown")
      assert.equal(markdown.includes("She *ran* and ***hid***."), true)
      assert.equal(markdown.includes("1. one\n\n2. two"), true)
      assert.equal(markdown.includes("> Quoted  \n> on two lines"), true)
      assert.equal(markdown.includes("5 \\* 3 = snake\\_case"), true)
      assert.equal(markdown.includes("\\- a dash"), true)
      assert.equal(text.includes("She ran and hid."), true)
    }),
  )

  results.push(
    await runTest("submission manuscripts follow standard manuscript format, in Word and PDF, with the contact details and a rounded word count", async () => {
      const project = createCompileFixture()
      project.documents["scene-1"].content = "<p>Mara lit the <em>first</em> lamp &amp; waited.</p><p>* * *</p><p>The fog came in.</p>"
      const contact = { name: "Jo Q. Writer", byline: "J. Pen", email: "jo@example.com", phone: "", address: "1 Lamp Lane\nHarbour" }
      const segments = submissionSegments(project)
      const model = buildManuscriptModel({ title: project.metadata.name, segments, contact, headerTitle: "Lantern" })
      assert.equal(model.novel, true)
      assert.deepEqual(model.sections.map((section) => section.heading), [["Chapter 1"]], "the book's own folder isn't a heading; front and back matter stay out")
      assert.deepEqual(model.sections[0].blocks.map((block) => block.kind), ["paragraph", "scene-break", "paragraph"])
      assert.equal(model.header, "Writer / LANTERN")
      assert.deepEqual(model.contactLines, ["Jo Q. Writer", "1 Lamp Lane", "Harbour", "jo@example.com"])
      assert.equal(model.byline, "J. Pen")
      assert.equal(manuscriptWordCount(segments), 11, "\"&\" counts as a word, as it does in Word")
      assert.equal(roundedWordCount(10), "About 100 words")
      assert.equal(roundedWordCount(84_620), "About 85,000 words")
      assert.equal(roundedWordCount(4_349), "About 4,300 words")

      const docx = await JSZip.loadAsync(await (await buildSubmissionDocx(model, "a4")).arrayBuffer())
      const xml = (await docx.file("word/document.xml")?.async("string")) ?? ""
      const header = (await docx.file("word/header1.xml")?.async("string")) ?? ""
      assert.ok(xml.includes("<w:titlePg/>"), "the first page has no header")
      assert.ok(xml.includes('w:w="11906"'), "A4")
      assert.ok(xml.includes(">About 100 words</w:t>") && xml.includes(">jo@example.com</w:t>"))
      assert.ok(xml.includes(">by J. Pen</w:t>"))
      assert.ok(xml.includes("<w:i/></w:rPr><w:t xml:space=\"preserve\">first</w:t>"), "italics are kept")
      assert.ok(xml.includes("lamp &amp; waited"), "text is escaped")
      assert.equal((xml.match(/<w:pageBreakBefore\/>/g) ?? []).length, 1, "each chapter starts a fresh page")
      assert.ok(xml.includes('>#</w:t>') && xml.includes(">END</w:t>"))
      assert.ok(header.includes(">Writer / LANTERN / </w:t>") && header.includes('w:fldSimple w:instr=" PAGE "'), "Surname / TITLE / page on later pages")
      assert.ok(!xml.includes("Front matter text") && !xml.includes("Appendix"), "no front or back matter")

      const pdf = await PDFDocument.load(await buildSubmissionPdf(model, "letter"))
      assert.equal(pdf.getPageCount(), 2, "a title page, then the chapter")
      assert.equal(Math.round(pdf.getPage(0).getWidth()), 612)
      // Text Times can't draw falls back to a font that can, rather than failing.
      project.documents["scene-1"].content = "<p>Мара зажгла лампу.</p>"
      const cyrillic = buildManuscriptModel({ title: "Фонарщица", segments: submissionSegments(project), contact, headerTitle: "" })
      assert.ok((await buildSubmissionPdf(cyrillic, "a4")).length > 1000)
    }),
  )

  results.push(
    await runTest("where a book is going and its submission package are kept with it, and shared in writing rooms", () => {
      const project = createCompileFixture()
      const kept = normalizeProject({
        ...project,
        settings: { ...project.settings, publishPath: "submit", submissionPackage: { headerTitle: "Lantern", query: "Dear Agent", synopsisShort: "", synopsisLong: "", bio: "", comps: "", updatedAt: "2026-10-11T00:00:00.000Z" } },
      })
      assert.equal(kept.settings.publishPath, "submit")
      assert.equal(kept.settings.submissionPackage?.query, "Dear Agent")
      assert.equal(normalizeProject({ ...project, settings: { ...project.settings, publishPath: "nowhere" as never } }).settings.publishPath, undefined)
      assert.ok((SHARED_SETTINGS as readonly string[]).includes("publishPath") && (SHARED_SETTINGS as readonly string[]).includes("submissionPackage"))
    }),
  )

  return summarizeSection("Compile Regression Suite", results)
}

const runSnapshotRecoveryTests = async (): Promise<SectionSummary> => {
  const results: TestResult[] = []

  results.push(
    await runTest("snapshot records preserve their trigger, and identical text hashes the same", () => {
      const baseDoc = createDocument("<p>Hello world</p>", "Base Scene")
      const snapA = createSnapshotRecord(baseDoc, { trigger: "manual", note: "initial" })
      const snapB = createSnapshotRecord(baseDoc, { trigger: "manual-save" })
      const changed = createSnapshotRecord(createDocument("<p>Hello there</p>", "Base Scene"), { trigger: "manual" })

      // Keeping a page's newest snapshots and skipping repeats happens in the account now
      // (planSnapshots in lib/cloud/project-storage.ts, checked by npm run test:projects).
      assert.equal(snapA.trigger, "manual")
      assert.equal(snapA.note, "initial")
      assert.equal(typeof snapA.contentHash, "string")
      assert.equal(snapA.contentHash, snapB.contentHash)
      assert.notEqual(snapA.contentHash, changed.contentHash)
    }),
  )

  results.push(
    await runTest("inline diff + plain text conversion support safe restore comparisons", () => {
      const before = htmlToPlainText("<p>Hello&nbsp;world</p><p>Old text</p>")
      const after = htmlToPlainText("<p>Hello world</p><p>New text appears</p>")
      const diff = buildInlineDiff(before, after)
      const inserts = diff.filter((segment) => segment.type === "insert").map((segment) => segment.text).join("")

      assert.equal(computeWordCountFromHtml("<p>Hello world from snapshot</p>"), 4)
      assert.equal(inserts.toLowerCase().includes("new"), true)
    }),
  )

  return summarizeSection("Snapshot Recovery Tests", results)
}

const createMemoryStorage = () => {
  const data = new Map<string, string>()
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value)
    },
    removeItem: (key: string) => {
      data.delete(key)
    },
    key: (index: number) => Array.from(data.keys())[index] ?? null,
    get length() {
      return data.size
    },
  }
}

const runSaveReliabilityChecklist = async (): Promise<SectionSummary> => {
  const results: TestResult[] = []

  results.push(
    await runTest("preferences load defaults and save in browser storage", async () => {
      const memory = createMemoryStorage()
      ;(globalThis as any).window = { localStorage: memory }
      ;(globalThis as any).localStorage = memory

      const unique = Date.now()
      const preferencesModule = moduleExports<{
        loadPreferences: () => Promise<{ theme: string }>
        updatePreference: (key: "theme", value: "dark") => Promise<void>
      }>(await import(`../lib/user-preferences.ts?stability=${unique}`))
      const preferences = await preferencesModule.loadPreferences()
      assert.equal(preferences.theme, "system")
      await preferencesModule.updatePreference("theme", "dark")
      assert.equal((await preferencesModule.loadPreferences()).theme, "dark")
      assert.equal(Array.from(memory.data.keys()).some((key) => key.includes("preferences")), true)
    }),
  )

  results.push(
    await runTest(".ascrivia files download and load back the same project", async () => {
      const projectIOModule = moduleExports<typeof import("../lib/project-io")>(await import(`../lib/project-io.ts?stability=${Date.now()}`))

      const project = createEmptyProject("Reliability Project")
      const [pageId] = Object.keys(project.documents)
      const snapshot = { id: "snapshot-1", createdAt: "2026-10-01T09:00:00.000Z", contentHash: "h1", content: "<p>Before</p>", wordCount: 1, trigger: "manual" as const }
      const zip = await projectIOModule.buildProjectFile({ project, snapshots: [{ documentId: pageId, snapshot }], draftCompleteAt: null, importedWords: 0, cover: null, series: null })
      const loaded = await projectIOModule.loadProjectFile(new Uint8Array(await zip.arrayBuffer()))
      assert.equal(loaded.project.metadata.name, "Reliability Project")
      assert.equal(loaded.project.metadata.createdAt, project.metadata.createdAt)
      // Snapshots travel inside their pages in the file and come back out apart from the project.
      assert.equal("snapshots" in loaded.project.documents[pageId], false)
      assert.deepEqual(loaded.snapshots, [{ documentId: pageId, snapshot }])
      await assert.rejects(() => projectIOModule.loadProjectFile(new Uint8Array([1, 2, 3])))
      // Projects are .ascrivia files, and the import pickers take nothing else.
      assert.equal(projectIOModule.PROJECT_FILE_EXTENSION, ".ascrivia")
      assert.equal(projectIOModule.projectFileName("A/B: C"), "A B C.ascrivia")
      for (const file of ["components/writing-app.tsx", "app/(site)/(app)/(community)/projects/page.tsx"]) {
        const source = readFileSync(resolve(process.cwd(), file), "utf8")
        assert.equal(source.includes("accept={PROJECT_FILE_EXTENSION}"), true, `${file} takes files by PROJECT_FILE_EXTENSION`)
      }
    }),
  )

  results.push(
    await runTest("account saves are verified and failed saves keep a copy on this device", () => {
      const pageSource = readFileSync(resolve(process.cwd(), "components/writing-app.tsx"), "utf8")

      assert.equal(pageSource.includes("store.saveChanges(projectId"), true)
      assert.equal(pageSource.includes("projectRevisionRef.current)"), true)
      assert.equal(pageSource.includes("Your account's copy doesn't match what you wrote."), true)
      assert.equal(pageSource.includes("writeUnsyncedCopy"), true)
      assert.equal(pageSource.includes("readUnsyncedCopy"), true)
      assert.equal(pageSource.includes("Recovered changes that hadn't reached your account yet"), true)
      assert.equal(pageSource.includes("requestProjectReplacement"), true)
      assert.equal(pageSource.includes("projectSettings, currentProject, mounted"), false)
      assert.equal(pageSource.includes("Autosave follows content changes"), true)
      assert.equal(pageSource.includes("beforeunload"), true)
      assert.equal(/isTauri|__TAURI__/.test(pageSource), false)
    }),
  )

  results.push(
    await runTest("unsynced copies are kept per account project", async () => {
      const memory = createMemoryStorage()
      ;(globalThis as any).window = { localStorage: memory }
      const draftModule = await import(`../lib/draft-backup.ts?unsynced=${Date.now()}`)
      const { writeUnsyncedCopy, readUnsyncedCopy, clearUnsyncedCopy } = draftModule as typeof import("../lib/draft-backup")
      const project = createEmptyProject("Unsynced")
      const [pageId] = Object.keys(project.documents)
      const snapshot = { id: "snapshot-2", createdAt: "2026-10-01T09:00:00.000Z", contentHash: "h2", content: "<p>Kept</p>", wordCount: 1, trigger: "manual-save" as const }
      assert.equal(writeUnsyncedCopy("prj_a", project, [{ documentId: pageId, snapshot }]).ok, true)
      assert.equal(readUnsyncedCopy("prj_a")?.project.metadata.name, "Unsynced")
      // Snapshots that hadn't been sent come back with the copy.
      assert.deepEqual(readUnsyncedCopy("prj_a")?.snapshots, [{ documentId: pageId, snapshot }])
      assert.equal(readUnsyncedCopy("prj_b"), null)
      clearUnsyncedCopy("prj_a")
      assert.equal(readUnsyncedCopy("prj_a"), null)
    }),
  )

  results.push(
    await runTest("research quick-reference path remains wired for side-by-side context", () => {
      const pageSource = readFileSync(resolve(process.cwd(), "components/writing-app.tsx"), "utf8")
      const quickRefSource = readFileSync(resolve(process.cwd(), "components/quick-reference-pane.tsx"), "utf8")

      assert.equal(pageSource.includes("QuickReferencePane"), true)
      assert.equal(pageSource.includes("handleImportResearchFiles"), true)
      assert.equal(quickRefSource.includes("Quick Reference"), true)
    }),
  )

  return summarizeSection("Save Reliability Checklist", results)
}

const runPlanningImportCompileTests = async (): Promise<SectionSummary> => {
  const results: TestResult[] = []

  results.push(
    await runTest("corkboard reorder updates binder sibling order", async () => {
      const { reorderSiblingNodes, getCorkboardContext } = await import("../lib/binder-utils")
      const tree: TreeNode[] = [
        {
          id: "root",
          label: "Project",
          type: "folder",
          children: [
            { id: "a", label: "Scene A", type: "document" },
            { id: "b", label: "Scene B", type: "document" },
            { id: "c", label: "Scene C", type: "document" },
          ],
        },
      ]

      const reordered = reorderSiblingNodes(tree, "root", "c", "a")
      assert.deepEqual(
        (reordered[0].children ?? []).map((node) => node.id),
        ["c", "a", "b"],
      )

      const context = getCorkboardContext(reordered, "b")
      assert.equal(context?.parentId, "root")
      assert.deepEqual(
        (context?.cards ?? []).map((node) => node.id),
        ["c", "a", "b"],
      )
    }),
  )

  results.push(
    await runTest("docx import splits heading 1 chapters into binder sections", async () => {
      const { buildMinimalDocx, importDocxFromArrayBuffer } = await import("../lib/docx-import")
      const buffer = await buildMinimalDocx([
        { text: "Chapter One", style: "Heading1" },
        { text: "Once upon a time." },
        { text: "Chapter Two", style: "Heading1" },
        { text: "The sequel begins." },
      ])
      const imported = await importDocxFromArrayBuffer(buffer, { splitMode: "auto", fileName: "draft.docx" })
      assert.equal(imported.sections.length, 2)
      assert.equal(imported.sections[0].title, "Chapter One")
      assert.equal(imported.sections[1].title, "Chapter Two")
      assert.equal(imported.sections[0].html.includes("Once upon a time."), true)
    }),
  )

  results.push(
    await runTest("pdf and epub compile produce downloadable book files", async () => {
      const project = createCompileFixture()
      const bundle = buildCompileBundle(project, "preset-manuscript-pdf", "pdf")
      const { buildPdfBytes } = await import("../lib/compile-pdf")
      const { buildEpubBytes } = await import("../lib/compile-epub")
      const pdfBytes = await buildPdfBytes(bundle)
      const header = String.fromCharCode(...pdfBytes.slice(0, 4))
      assert.equal(header, "%PDF")

      const { manuscriptTextForPdf } = await import("../lib/compile-pdf")
      const unicode = "José said “hello”—café … naïve"
      assert.equal(manuscriptTextForPdf(`<p>${unicode}</p>`), unicode)
      project.documents["scene-1"].content = `<p>${unicode}</p><p>Встреча с Анна</p>`
      const unicodeBundle = buildCompileBundle(project, "preset-manuscript-pdf", "pdf")
      const unicodePdf = Buffer.from(await buildPdfBytes(unicodeBundle))
      const { inflateSync } = await import("node:zlib")
      const latin = unicodePdf.toString("latin1")
      const streams = [...latin.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)]
      let inflated = ""
      for (const match of streams) {
        try {
          inflated += inflateSync(Buffer.from(match[1], "latin1")).toString("latin1")
        } catch {
          inflated += match[1]
        }
      }
      assert.equal(inflated.includes("DejaVuSerif"), true)
      assert.equal(inflated.includes("00E9") || inflated.includes("José"), true)

      const epubBundle = buildCompileBundle(project, "preset-ebook-epub", "epub")
      const epubBytes = await buildEpubBytes(epubBundle)
      const JSZip = (await import("jszip")).default
      const zip = await JSZip.loadAsync(epubBytes)
      assert.equal(await zip.file("mimetype")?.async("string"), "application/epub+zip")
      assert.ok(zip.file("OEBPS/content.opf"))
      assert.ok(zip.file("OEBPS/nav.xhtml"))
    }),
  )

  results.push(
    await runTest("story bible entities survive project normalization and mention matching", async () => {
      const { createStoryEntity, matchStoryEntities } = await import("../lib/story-bible")
      const entity = createStoryEntity("character", "Elara Voss", { aliases: ["Elara"], summary: "The cartographer" })
      const normalized = normalizeProject({
        metadata: { name: "Bible Project" },
        documents: {},
        treeStructure: [
          {
            id: "root",
            label: "Bible Project",
            type: "folder",
            children: [{ id: "doc-1", label: "Scene", type: "document" }],
          },
        ],
        entities: { [entity.id]: entity },
      })

      assert.equal(normalized.entities[entity.id]?.name, "Elara Voss")
      const matches = matchStoryEntities(normalized.entities, "ela")
      assert.equal(matches[0]?.id, entity.id)
    }),
  )

  results.push(
    await runTest("workspace wires corkboard reorder, word import, and story bible mentions", () => {
      const pageSource = readFileSync(resolve(process.cwd(), "components/writing-app.tsx"), "utf8")
      const outlinerSource = readFileSync(resolve(process.cwd(), "components/outliner.tsx"), "utf8")
      assert.equal(pageSource.includes("handleCorkboardReorder"), true)
      assert.equal(pageSource.includes("Import a Word document"), true)
      assert.equal(pageSource.includes("onCreateEntityFromMention"), true)
      const typesSource = readFileSync(resolve(process.cwd(), "lib/project-types.ts"), "utf8")
      assert.equal(pageSource.includes("COMPILE_FORMAT_LABELS[format]"), true)
      assert.equal(typesSource.includes('epub: "EPUB ebook"'), true)
      assert.equal(outlinerSource.includes("data-corkboard-handle"), true)
      assert.equal(outlinerSource.includes('event.dataTransfer.setData("text/plain"'), true)
      assert.equal(outlinerSource.includes("Move ${node.label} left"), true)
    }),
  )

  return summarizeSection("Planning, Import and Compile", results)
}

const runMobileLayoutTests = async (): Promise<SectionSummary> => {
  const results: TestResult[] = []

  results.push(
    await runTest("compact workspace chrome is wired for phones and tablets", () => {
      const pageSource = readFileSync(resolve(process.cwd(), "components/writing-app.tsx"), "utf8")
      const mobileSource = readFileSync(resolve(process.cwd(), "components/mobile-workspace.tsx"), "utf8")
      const layoutSource = readFileSync(resolve(process.cwd(), "app/layout.tsx"), "utf8")
      const hookSource = readFileSync(resolve(process.cwd(), "hooks/use-compact-layout.ts"), "utf8")
      assert.equal(pageSource.includes("useCompactLayout"), true)
      assert.equal(pageSource.includes("CompactWorkspace"), true)
      assert.equal(pageSource.includes("data-compact-layout"), true)
      assert.equal(pageSource.includes("openMobileBible"), true)
      assert.equal(mobileSource.includes('label="Binder"'), true)
      assert.equal(mobileSource.includes('label="Plan"'), true)
      assert.equal(mobileSource.includes("Open binder"), true)
      assert.equal(layoutSource.includes("viewportFit"), true)
      assert.equal(hookSource.includes("1024"), true)
    }),
  )

  return summarizeSection("Mobile Layout", results)
}

const runEReaderTests = async (): Promise<SectionSummary> => {
  const results: TestResult[] = []
  const { buildReaderBook, sanitizeReaderHtml, sanitizeImportedHtml, readerPageHtml, readerLocation, nextReaderCounter, getReaderPreset, getChapterPageCounts, toGlobalPage, fromGlobalPage, READER_COVER_ID } =
    await import("../lib/reader-book")

  results.push(
    await runTest("reader book groups scenes under chapters and skips research", () => {
      const project = createCompileFixture()
      const book = buildReaderBook(project)
      const titles = book.chapters.map((chapter) => chapter.title)
      assert.equal(book.chapters[0]?.id, READER_COVER_ID)
      assert.equal(titles.includes("Title Page"), true)
      assert.equal(titles.includes("Chapter 1"), true)
      assert.equal(titles.includes("Appendix"), true)
      assert.equal(titles.includes("Manuscript"), false)
      assert.equal(book.chapters.some((chapter) => /main manuscript scene/i.test(chapter.html)), true)
      assert.equal(book.chapters.some((chapter) => /should not compile/i.test(chapter.html)), false)
      assert.equal(book.chapters.some((chapter) => /Research reference/i.test(chapter.html)), false)
      assert.equal(book.chapters.some((chapter) => /Internal notes/i.test(chapter.html)), false)
      assert.equal(getReaderPreset(project).outputFormat, "epub")
    }),
  )

  results.push(
    await runTest("reader html sanitizes scripts and page map locates chapters", () => {
      const cleaned = sanitizeReaderHtml(`<p>Safe</p><script>alert(1)</script><p onclick="evil()">Still</p>`)
      assert.equal(cleaned.includes("<script"), false)
      assert.equal(cleaned.includes("onclick"), false)
      assert.equal(cleaned.includes("Safe"), true)
      const encoded = sanitizeReaderHtml(`<a href="javascript&#58;alert(1)">x</a>`)
      const entityEncoded = sanitizeReaderHtml(`<a href="&#106;avascript:alert(1)">x</a>`)
      assert.equal(/javascript/i.test(encoded), false)
      assert.equal(/javascript/i.test(entityEncoded), false)
      assert.equal(sanitizeReaderHtml(`<a href="https://example.com">ok</a>`).includes("https://example.com"), true)
      // Only the editor's own classes survive, so a book can't borrow layout classes to cover the reader.
      const overlay = sanitizeReaderHtml(`<div class="fixed inset-0 z-50 page-break">Sign in again</div><span class="inline-comment-mark bg-black">x</span>`)
      assert.equal(/fixed|inset-0|z-50|bg-black/.test(overlay), false)
      assert.equal(overlay.includes("page-break") && overlay.includes("inline-comment-mark"), true)

      const counts = [1, 4, 3]
      assert.equal(toGlobalPage(counts, 1, 2), 3)
      assert.deepEqual(fromGlobalPage(counts, 6), { chapterIndex: 2, pageIndex: 1 })
      const mapped = getChapterPageCounts(
        [
          { id: "cover", title: "Cover", html: "", wordCount: 0, kind: "cover" },
          { id: "ch1", title: "One", html: "<p>hello world again</p>", wordCount: 300, kind: "chapter" },
        ],
        { cover: 1, ch1: 5 },
        20,
      )
      assert.deepEqual(mapped, [1, 5])
    }),
  )

  results.push(
    await runTest("a book shows only its own pictures, from the link the server gave, and the place says what's left", () => {
      // Only "pic:N" survives: never an address of the book's choosing, and sizes only as numbers.
      const cleaned = sanitizeReaderHtml(`<img src="pic:3" alt="A map" width="640" height="x" onerror="steal()"><img src="https://evil.example/x.png"><img src="zip:OEBPS/a.png"><img src="javascript:alert(1)">`)
      assert.equal(cleaned, `<img src="pic:3" alt="A map" width="640" />`)
      // What the browser sends: a picture's place in the file, for the server to take out.
      assert.equal(sanitizeImportedHtml(`<img src="zip:OEBPS%2Fa.png" onload="x()"><img src="pic:1"><img src="https://evil.example/y.png">`), `<img src="zip:OEBPS%2Fa.png" />`)
      const book = { title: "Atlas", chapters: [], pictureUrl: "/api/books/book_1/pictures/{n}?t=signed" }
      const page = readerPageHtml(book, { id: "c1", title: "Map", html: `<p><img src="pic:3" alt="A map" width="640" height="480"></p>`, wordCount: 0, kind: "chapter" })
      assert.match(page, /^<div class="reader-picture-page">/, "a page that's only a picture is that picture, without a title over it")
      assert.match(page, /src="\/api\/books\/book_1\/pictures\/3\?t=signed"/)
      assert.match(page, /aspect-ratio: 640 \/ 480/, "its room is kept before it arrives")
      const words = readerPageHtml({ title: "Atlas", chapters: [] }, { id: "c2", title: "Two", html: `<p>Hello <img src="pic:0"></p>`, wordCount: 1, kind: "chapter" })
      assert.equal(words.includes("<img"), false, "without a link to show them from, pictures are left out")
      assert.equal(getChapterPageCounts([{ id: "c1", title: "Map", html: `<img src="pic:0"><img src="pic:1">`, wordCount: 0, kind: "chapter" }], {}, 20)[0], 2, "a picture is about a page")

      assert.equal(readerLocation({ counter: "chapter", page: 10, pages: 300, chapterPage: 2, chapterPages: 14 }), "11 pages left in this chapter")
      assert.equal(readerLocation({ counter: "chapter", page: 10, pages: 300, chapterPage: 12, chapterPages: 14 }), "1 page left in this chapter")
      assert.equal(readerLocation({ counter: "chapter", page: 10, pages: 300, chapterPage: 13, chapterPages: 14 }), "Last page of this chapter")
      assert.equal(readerLocation({ counter: "book", page: 10, pages: 300 }), "289 pages left in the book")
      assert.equal(readerLocation({ counter: "book", page: 299, pages: 300 }), "Last page of the book")
      assert.equal(readerLocation({ counter: "page", page: 10, pages: 300 }), "Page 11 of 300")
      assert.equal(readerLocation({ counter: "chapter", page: 4, pages: 40 }), "Page 5 of 40", "a PDF or a comic has no chapter to count")
      assert.deepEqual(["chapter", "book", "page"].map((counter) => nextReaderCounter(counter as "chapter")), ["book", "page", "chapter"])
      assert.deepEqual(["chapter", "page", "book"].map((counter) => nextReaderCounter(counter as "chapter", false)), ["book", "book", "page"])
    }),
  )

  results.push(
    await runTest("a chapter that opens with its own heading shows it once, centred; one without gets its title", () => {
      const book = { title: "Atlas", chapters: [] }
      const page = (title: string, html: string) => readerPageHtml(book, { id: "c1", title, html, wordCount: 3, kind: "chapter" })
      // An EPUB's heading, as its importer kept it: a bold, larger paragraph.
      const styled = page("Prologue", `<p><span><span style="font-weight:bold;font-size:1.17em">Prologue</span></span></p><p>It was night.</p>`)
      assert.match(styled, /^<header class="reader-chapter-heading"><p>/)
      assert.equal(styled.includes("reader-chapter-title"), false, "never the title twice")
      assert.match(page("Chapter 3: Reirin Moves to Paradise", `<p><span style="font-weight:bold;font-size:1.17em">Chapter 3:<br />Taeko</span></p><p>Words.</p>`), /^<header class="reader-chapter-heading">/, "a heading the contents name another way")
      assert.match(page("Chapter One", `<h2>Chapter One</h2><p>Words.</p>`), /^<header class="reader-chapter-heading"><h2>Chapter One<\/h2><\/header>/)
      assert.match(page("Chapter 2", `<p><strong>Monday</strong></p><p>Words.</p>`), /^<h1 class="reader-chapter-title">Chapter 2<\/h1>/, "a bold first line that isn't its heading")
      assert.match(page("One", `<p>It was night.</p>`), /^<h1 class="reader-chapter-title">One<\/h1><p>/)
    }),
  )

  results.push(
    await runTest("search finds words as the page shows them, and marks the one chosen", async () => {
      const { searchBook, markSearchHit } = await import("../lib/reader-search")
      const pages = [null, `<h1 class="reader-chapter-title">One</h1><p>The river ran <em>gold</em>. The River&#39;s mouth, and “Lady Sei’s lantern”.</p>`, `<p>Nothing.</p><p>river &amp; sea</p>`]
      const hits = searchBook(pages, "river")
      assert.deepEqual(hits.map((hit) => [hit.chapterIndex, hit.occurrence, hit.match]), [[1, 0, "river"], [1, 1, "River"], [2, 0, "river"]], "without case, the cover left out")
      assert.ok(hits[0].before.endsWith("The ") && hits[0].after.startsWith(" ran gold."), "with the words around it")
      assert.equal(hits[2].after, " & sea")
      assert.equal(searchBook(pages, "sei's").length, 1, "a straight quote finds a curly one")
      assert.deepEqual([searchBook(pages, "r").length, searchBook(pages, "river", 2).length, searchBook(pages, "ran gold").length], [0, 2, 0], "two letters at least, as many as asked, and within one run of text")
      const marked = markSearchHit(pages[1]!, "river", 1)
      assert.equal(marked.split("reader-search-mark").length - 1, 1)
      assert.match(marked, /The river ran <em>gold<\/em>\. The <mark class="reader-search-mark">River<\/mark>'s mouth/)
      assert.equal(markSearchHit(pages[2]!, "<b>", 0), pages[2], "nothing of the query is put into the page")
      assert.equal(markSearchHit(pages[2]!, "river", 0), `<p>Nothing.</p><p><mark class="reader-search-mark">river</mark> &amp; sea</p>`)
    }),
  )

  results.push(
    await runTest("workspace wires a full-screen e-reader from compile chapters", () => {
      const pageSource = readFileSync(resolve(process.cwd(), "components/writing-app.tsx"), "utf8")
      const mobileSource = readFileSync(resolve(process.cwd(), "components/mobile-workspace.tsx"), "utf8")
      const readerSource = readFileSync(resolve(process.cwd(), "components/e-reader.tsx"), "utf8")
      assert.equal(pageSource.includes("openReader"), true)
      assert.equal(pageSource.includes("<EReader"), true)
      assert.equal(pageSource.includes("Read it like a book"), true)
      assert.equal(mobileSource.includes("Read Book"), true)
      assert.equal(mobileSource.includes('aria-label="Read book"'), true)
      assert.equal(readerSource.includes('data-ereader="true"'), true)
      assert.equal(readerSource.includes("Table of contents"), true)
      assert.equal(readerSource.includes("columnWidth"), true)
    }),
  )

  return summarizeSection("E-Reader Mode", results)
}

const runSplitCopyholderTests = async (): Promise<SectionSummary> => {
  const results: TestResult[] = []
  const { listBinderDocuments, pickAlternateDocumentId } = await import("../lib/binder-utils")
  const { resolveSplitLayout, toggleSplitLayout } = await import("../lib/editor-panes")

  results.push(
    await runTest("split helpers pick an alternate document and force stacked layout on compact", () => {
      const project = createCompileFixture()
      const documents = listBinderDocuments(project.treeStructure)
      assert.equal(documents.some((entry) => entry.id === "scene-1"), true)
      assert.equal(pickAlternateDocumentId(project.treeStructure, "scene-1"), "front-1")
      assert.equal(resolveSplitLayout("side-by-side", true), "stacked")
      assert.equal(resolveSplitLayout("side-by-side", false), "side-by-side")
      assert.equal(toggleSplitLayout("side-by-side", "side-by-side"), null)
      assert.equal(toggleSplitLayout(null, "stacked"), "stacked")
    }),
  )

  results.push(
    await runTest("workspace wires split editors and copyholders", () => {
      const pageSource = readFileSync(resolve(process.cwd(), "components/writing-app.tsx"), "utf8")
      const workspaceSource = readFileSync(resolve(process.cwd(), "components/editor-workspace.tsx"), "utf8")
      const sidebarSource = readFileSync(resolve(process.cwd(), "components/file-sidebar.tsx"), "utf8")
      const mobileSource = readFileSync(resolve(process.cwd(), "components/mobile-workspace.tsx"), "utf8")
      assert.equal(pageSource.includes("openSplitEditor"), true)
      assert.equal(pageSource.includes("toggleCopyholder"), true)
      assert.equal(pageSource.includes("handleOpenInSplit"), true)
      assert.equal(pageSource.includes("handlePinCopyholder"), true)
      assert.equal(pageSource.includes("Split side by side"), true)
      assert.equal(workspaceSource.includes('data-editor-workspace="true"'), true)
      assert.equal(workspaceSource.includes('data-editor-pane="copyholder"'), true)
      assert.equal(sidebarSource.includes("Open in Split"), true)
      assert.equal(sidebarSource.includes("Pin Copyholder"), true)
      assert.equal(mobileSource.includes("Split Editor"), true)
      assert.equal(mobileSource.includes("Copyholder"), true)
    }),
  )

  return summarizeSection("Split Editors / Copyholders", results)
}

const runCollectionTests = async (): Promise<SectionSummary> => {
  const results: TestResult[] = []
  const {
    addDocumentToCollection,
    buildCollectionCorkboardTree,
    collectionCorkboardParentId,
    createManualCollection,
    createSearchCollection,
    matchesCollectionQuery,
    reorderCollectionDocuments,
    resolveCollectionItems,
  } = await import("../lib/collections")

  results.push(
    await runTest("collections persist independently of the binder and prune deleted documents", () => {
      const project = createCompileFixture()
      const manual = addDocumentToCollection(
        addDocumentToCollection(createManualCollection("POV Mara"), "scene-1"),
        "missing-doc",
      )
      const withFront = addDocumentToCollection(manual, "front-1")
      const search = createSearchCollection("Manuscript hits", "manuscript")
      search.documentIds = ["scene-1"]

      const normalized = normalizeProject({
        ...project,
        collections: [withFront, search],
      })

      assert.equal(normalized.collections.length, 2)
      assert.equal(normalized.collections[0].name, "POV Mara")
      assert.deepEqual(normalized.collections[0].documentIds, ["scene-1", "front-1"])
      assert.equal(normalized.collections[1].kind, "search")
      assert.deepEqual(normalized.collections[1].documentIds, [])
      assert.equal(normalized.collections[1].search?.query, "manuscript")

      const extracted = extractCurrentProject(
        normalized,
        normalized.metadata.name,
        normalized.treeStructure,
        normalized.documents,
        "system",
        "16",
        normalized.settings,
        normalized.entities,
        normalized.collections,
      )
      assert.equal(extracted.collections[0].kind, "manual")
      assert.equal(extracted.collections[1].search?.query, "manuscript")

      const treeWithoutScene: TreeNode[] = JSON.parse(JSON.stringify(normalized.treeStructure))
      const chapter = treeWithoutScene[0]?.children?.find((node) => node.id === "chapter-1")
      if (chapter?.children) {
        chapter.children = chapter.children.filter((node) => node.id !== "scene-1")
      }
      const pruned = normalizeProject({
        ...normalized,
        treeStructure: treeWithoutScene,
        collections: extracted.collections,
      })
      assert.deepEqual(pruned.collections[0].documentIds, ["front-1"])
    }),
  )

  results.push(
    await runTest("manual collections keep independent order and search collections resolve live", () => {
      const project = createCompileFixture()
      const manual = createManualCollection("Order", ["scene-1", "front-1", "back-1"])
      const reordered = reorderCollectionDocuments(manual, "back-1", "scene-1")
      assert.deepEqual(reordered.documentIds, ["back-1", "scene-1", "front-1"])

      const items = resolveCollectionItems(reordered, project.treeStructure, project.documents)
      assert.deepEqual(
        items.map((item) => item.id),
        ["back-1", "scene-1", "front-1"],
      )

      const search = createSearchCollection("Body", "manuscript")
      const matches = resolveCollectionItems(search, project.treeStructure, project.documents)
      assert.equal(matches.some((item) => item.id === "scene-1"), true)
      assert.equal(matches.some((item) => item.id === "front-1"), false)
      assert.equal(matchesCollectionQuery("Scene 1", project.documents["scene-1"], "manuscript"), true)

      const corkboard = buildCollectionCorkboardTree(reordered, items, project.treeStructure)
      assert.equal(corkboard[0]?.id, collectionCorkboardParentId(reordered.id))
      assert.equal(corkboard[0]?.type, "folder")
      assert.deepEqual(
        (corkboard[0]?.children ?? []).map((node) => node.id),
        ["back-1", "scene-1", "front-1"],
      )
      assert.equal(corkboard[0]?.children?.every((node) => node.type === "document"), true)
    }),
  )

  results.push(
    await runTest("workspace wires collection tabs, lists, and saved searches", () => {
      const pageSource = readFileSync(resolve(process.cwd(), "components/writing-app.tsx"), "utf8")
      const sidebarSource = readFileSync(resolve(process.cwd(), "components/file-sidebar.tsx"), "utf8")
      const tabsSource = readFileSync(resolve(process.cwd(), "components/collection-tabs.tsx"), "utf8")
      const listSource = readFileSync(resolve(process.cwd(), "components/collection-list.tsx"), "utf8")
      assert.equal(pageSource.includes("CollectionTabs"), true)
      assert.equal(pageSource.includes("CollectionList"), true)
      assert.equal(pageSource.includes("onSaveSearchAsCollection"), true)
      assert.equal(pageSource.includes("buildCollectionCorkboardTree"), true)
      assert.equal(pageSource.includes("handleCreateCollectionFromDocument"), true)
      assert.equal(sidebarSource.includes("Add to Collection"), true)
      assert.equal(sidebarSource.includes("Save search as collection"), true)
      assert.equal(sidebarSource.includes("PickCollectionDialog"), true)
      assert.equal(listSource.includes("Add documents"), true)
      assert.equal(tabsSource.includes('data-collection-tabs="true"'), true)
      assert.equal(listSource.includes("data-collection-list"), true)
    }),
  )

  return summarizeSection("Collections", results)
}

const runProjectSearchTests = async (): Promise<SectionSummary> => {
  const results: TestResult[] = []
  const { searchProject, isProjectSearchShortcut, makeSearchSnippet } = await import("../lib/project-search")
  const { createStoryEntity } = await import("../lib/story-bible")
  const { createSearchCollection } = await import("../lib/collections")

  results.push(
    await runTest("project search finds manuscript, comments, bible, and collections with scopes", () => {
      const project = createCompileFixture()
      const entity = createStoryEntity("character", "Mara Ellison", {
        aliases: ["the cartographer"],
        summary: "Keeps the harbor charts",
      })
      project.entities = { [entity.id]: entity }
      project.documents["scene-1"].comments = [
        {
          id: "comment-harbor",
          text: "Check the harbor bell timing",
          quote: "harbor",
          resolved: false,
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
        },
      ]
      project.collections = [createSearchCollection("Harbor scenes", "harbor")]

      const source = {
        tree: project.treeStructure,
        documents: project.documents,
        entities: project.entities,
        collections: project.collections,
      }

      const manuscriptHits = searchProject("manuscript", source, { scope: "manuscript" })
      assert.equal(manuscriptHits.some((hit) => hit.documentId === "scene-1" && hit.field === "content"), true)
      assert.equal(manuscriptHits.some((hit) => hit.documentId === "research-1"), false)

      const researchHits = searchProject("Research reference", source, { scope: "research" })
      assert.equal(researchHits.some((hit) => hit.documentId === "research-1"), true)
      assert.equal(researchHits.some((hit) => hit.documentId === "scene-1"), false)

      const commentHits = searchProject("harbor bell", source, { scope: "comments" })
      assert.equal(commentHits[0]?.commentId, "comment-harbor")
      assert.equal(commentHits[0]?.documentId, "scene-1")

      const bibleHits = searchProject("cartographer", source, { scope: "bible" })
      assert.equal(bibleHits[0]?.entityId, entity.id)

      const allHits = searchProject("harbor", source, { scope: "all" })
      assert.equal(allHits.some((hit) => hit.kind === "collection"), true)
      assert.equal(allHits.some((hit) => hit.field === "comment"), true)

      const snippet = makeSearchSnippet("The lighthouse keeper counted seven ships before dawn.", 4, 10)
      assert.equal(snippet.includes("lighthouse"), true)

      const fakeEvent = {
        metaKey: true,
        ctrlKey: false,
        shiftKey: true,
        altKey: false,
        key: "f",
      } as KeyboardEvent
      assert.equal(isProjectSearchShortcut(fakeEvent), true)
      assert.equal(isProjectSearchShortcut({ ...fakeEvent, shiftKey: false } as KeyboardEvent), false)
    }),
  )

  results.push(
    await runTest("workspace wires project search dialog, shortcut, and compact entry points", () => {
      const pageSource = readFileSync(resolve(process.cwd(), "components/writing-app.tsx"), "utf8")
      const mobileSource = readFileSync(resolve(process.cwd(), "components/mobile-workspace.tsx"), "utf8")
      const editorSource = readFileSync(resolve(process.cwd(), "components/tiptap-editor.tsx"), "utf8")
      const dialogSource = readFileSync(resolve(process.cwd(), "components/project-search-dialog.tsx"), "utf8")
      assert.equal(pageSource.includes("ProjectSearchDialog"), true)
      assert.equal(pageSource.includes("isProjectSearchShortcut"), true)
      // Search lives in the ⌘K command palette, which hands full-text searches to the project search dialog.
      assert.equal(pageSource.includes("<CommandPalette"), true)
      assert.equal(pageSource.includes("onSearch={() => setCommandOpen(true)}"), true)
      assert.equal(pageSource.includes("setProjectSearchOpen(true)"), true)
      assert.equal(mobileSource.includes("Search Project"), true)
      assert.equal(editorSource.includes("!event.shiftKey"), true)
      assert.equal(dialogSource.includes('data-project-search="true"'), true)
      assert.equal(dialogSource.includes("Save as collection"), true)
    }),
  )

  return summarizeSection("Project-wide Search", results)
}

const runWritingToolsTests = async (): Promise<SectionSummary> => {
  const results: TestResult[] = []

  results.push(
    await runTest("linguistic focus tags nouns, verbs, and prepositions", async () => {
      const { tagTokens, tagWord } = await import("../lib/linguistic-focus")
      const tokens = tagTokens("The lighthouse keeper counted seven ships before dawn.")
      const byWord = Object.fromEntries(tokens.map((token) => [token.word.toLowerCase(), token.pos]))
      assert.equal(tagWord("The"), "other")
      assert.equal(byWord.lighthouse, "noun")
      assert.equal(byWord.keeper, "noun")
      assert.equal(byWord.counted, "verb")
      assert.equal(byWord.seven, "adjective")
      assert.equal(byWord.ships, "noun")
      assert.equal(byWord.before, "preposition")
      assert.equal(byWord.dawn, "noun")
    }),
  )

  results.push(
    await runTest("bookmarks persist through project normalization and can be stripped from html", async () => {
      const { createDocumentBookmark, stripBookmarkFromHtml } = await import("../lib/bookmarks")
      const bookmark = createDocumentBookmark({
        name: "Harbor bell",
        snippet: "distant bell of the lighthouse",
        from: 12,
        to: 40,
      })
      const html = `<p>She heard the <span data-bookmark-id="${bookmark.id}">distant bell of the lighthouse</span>.</p>`
      const normalized = normalizeProject({
        metadata: { name: "Bookmark Project" },
        documents: {
          "doc-1": {
            content: html,
            bookmarks: [bookmark],
          },
        },
        treeStructure: [
          {
            id: "root",
            label: "Bookmark Project",
            type: "folder",
            children: [{ id: "doc-1", label: "Scene", type: "document" }],
          },
        ],
      })

      assert.equal(normalized.documents["doc-1"].bookmarks.length, 1)
      assert.equal(normalized.documents["doc-1"].bookmarks[0].name, "Harbor bell")
      const stripped = stripBookmarkFromHtml(normalized.documents["doc-1"].content, bookmark.id)
      assert.equal(stripped.includes("data-bookmark-id"), false)
      assert.equal(stripped.includes("distant bell of the lighthouse"), true)
    }),
  )

  results.push(
    await runTest("font size and type stay on the highlighted words", () => {
      const editorSource = readFileSync(resolve(process.cwd(), "components/tiptap-editor.tsx"), "utf8")
      const extensionSource = readFileSync(resolve(process.cwd(), "components/tiptap-extensions.tsx"), "utf8")
      assert.equal(editorSource.includes("Highlight the words you want to change."), true)
      assert.equal(editorSource.includes("handleFontFamilyChange"), true)
      assert.equal(editorSource.includes("handleHeadingStyle"), true)
      assert.equal(editorSource.includes("onFontSizeChange?.(normalized)"), false)
      assert.equal(extensionSource.includes("inclusive: false"), true)
      assert.equal(extensionSource.includes("fontFamily"), true)
    }),
  )

  results.push(
    await runTest("workspace wires typewriter scrolling, bookmarks, and section layouts", () => {
      const pageSource = readFileSync(resolve(process.cwd(), "components/writing-app.tsx"), "utf8")
      const editorSource = readFileSync(resolve(process.cwd(), "components/tiptap-editor.tsx"), "utf8")
      const settingsSource = ["settings-dialog.tsx", "settings/app-panes.tsx", "settings/compile-pane.tsx"]
        .map((file) => readFileSync(resolve(process.cwd(), "components", file), "utf8"))
        .join("\n")
      const inspectorSource = readFileSync(resolve(process.cwd(), "components/inspector.tsx"), "utf8")
      assert.equal(pageSource.includes("typewriterScrolling"), true)
      assert.equal(pageSource.includes("handleCreateDocumentBookmark"), true)
      assert.equal(pageSource.includes("handleJumpToBookmark"), true)
      assert.equal(editorSource.includes("data-typewriter-toggle"), true)
      assert.equal(editorSource.includes("data-linguistic-focus"), true)
      assert.equal(editorSource.includes("data-add-bookmark"), true)
      assert.equal(editorSource.includes("keepCaretCentered") || editorSource.includes("Typewriter scrolling"), true)
      assert.equal(settingsSource.includes("data-section-layouts"), true)
      assert.equal(settingsSource.includes("data-typewriter-setting"), true)
      assert.equal(inspectorSource.includes("Bookmarks"), true)
      assert.equal(inspectorSource.includes("onJumpToBookmark"), true)
    }),
  )

  return summarizeSection("Writing Tools", results)
}

const PAGINATION_WORDS = "the harbor bell rang twice before ferry slid out past breakwater into grey morning while Elara counted gulls and wondered whether anyone had noticed".split(" ")

const paginationParagraph = (seed: number, words = 70): string =>
  Array.from({ length: words }, (_, index) => PAGINATION_WORDS[(seed * 7 + index * 3 + index * index) % PAGINATION_WORDS.length]).join(" ")

const paginationSegment = (id: string, html: string, overrides: Partial<CompileSegment> = {}): CompileSegment => ({
  kind: "document",
  id,
  title: id,
  displayTitle: "",
  sectionType: "scene",
  level: 2,
  html,
  opensWithTitle: false,
  includeTitle: false,
  includeText: true,
  titleAlign: "left",
  breakBefore: "none",
  ...overrides,
})

const runPaginationTests = async (): Promise<SectionSummary> => {
  const results: TestResult[] = []
  const { layoutPdf, loadPdfLayoutFonts, pdfBlocksFromHtml } = await import("../lib/pdf-layout")
  const { buildCompileSegments } = await import("../lib/compile-pipeline")
  const fonts = await loadPdfLayoutFonts()

  results.push(
    await runTest("pdf layout reads editor html as paragraphs, headings, and page breaks", () => {
      const blocks = pdfBlocksFromHtml(
        '<h1>Chapter One</h1><p>It was <em>dark</em> &amp; cold.</p><p></p><p>un<span data-bookmark-id="b1">believ</span>able</p>' +
          '<hr class="page-break"><ul><li><p>First  item</p></li></ul><p>Line one<br>Line two</p>',
      )
      assert.deepEqual(blocks, [
        { kind: "heading", text: "Chapter One" },
        { kind: "paragraph", text: "It was dark & cold." },
        { kind: "paragraph", text: "unbelievable" },
        { kind: "page-break", text: "" },
        { kind: "paragraph", text: "First item" },
        { kind: "paragraph", text: "Line one\nLine two" },
      ])
    }),
  )

  results.push(
    await runTest("page numbers and pdf export agree on every page", async () => {
      const { resolvePdfPresetId } = await import("../lib/compile-pipeline")
      const { buildPdfBytes } = await import("../lib/compile-pdf")
      const { PDFDocument } = await import("pdf-lib")
      const project = createCompileFixture()
      project.documents["scene-1"].content = Array.from({ length: 60 }, (_, index) => `<p>${paginationParagraph(index)}</p>`).join("")

      // Page lines follow a PDF preset even while a DOCX preset is selected.
      const presetId = resolvePdfPresetId(project.settings, "preset-manuscript-docx")
      assert.equal(presetId, "preset-manuscript-pdf")
      const { preset, segments } = buildCompileSegments(project, presetId)
      const layout = layoutPdf({ title: project.metadata.name, includeSynopsis: preset.includeSynopsis, segments }, fonts)

      const pdf = await PDFDocument.load(await buildPdfBytes(buildCompileBundle(project, "preset-manuscript-pdf", "pdf")))
      assert.equal(layout.pageCount, pdf.getPageCount())
      const scene = layout.documents["scene-1"]
      assert.ok(scene.lastPage > scene.firstPage, "the long scene should span several pages")
      assert.equal(layout.documents["scene-hidden"], undefined)
    }),
  )

  results.push(
    await runTest("section titles share a page with the text they introduce", () => {
      const fresh = createEmptyProject("Fresh Novel")
      const freshSegments = buildCompileSegments(fresh, "preset-manuscript-pdf").segments
      // The Manuscript folder holds the book; its title isn't printed.
      assert.deepEqual(
        freshSegments.map((segment) => [segment.displayTitle, segment.breakBefore]),
        [
          ["Chapter 1", "none"],
          ["Scene 1", "none"],
        ],
      )
      const freshLayout = layoutPdf({ title: "Fresh Novel", includeSynopsis: false, segments: freshSegments }, fonts)
      const freshScene = freshSegments[freshSegments.length - 1]
      assert.equal(freshLayout.pageCount, 1)
      assert.equal(freshLayout.documents[freshScene.id].firstPage, 1)

      const scene = (id: string, label: string) => ({ id, label, type: "document" as const, sectionType: "scene" as const })
      const chapter = (id: string, label: string, children: TreeNode[]) => ({
        id,
        label,
        type: "folder" as const,
        sectionType: "chapter" as const,
        children,
      })
      const project = createEmptyProject("Two Chapters")
      project.treeStructure = [
        {
          id: "root",
          label: "Two Chapters",
          type: "folder",
          children: [
            chapter("manuscript", "Manuscript", [
              chapter("chapter-1", "Chapter 1", [scene("scene-1", "Scene 1"), scene("scene-2", "Scene 2")]),
              chapter("chapter-2", "Chapter 2", [scene("scene-3", "Scene 3")]),
            ]),
          ],
        },
      ]
      project.documents = {
        "scene-1": createDocument(`<p>${paginationParagraph(1)}</p>`, "Scene 1"),
        "scene-2": createDocument(`<p>${paginationParagraph(2)}</p>`, "Scene 2"),
        "scene-3": createDocument(`<p>${paginationParagraph(3)}</p>`, "Scene 3"),
      }
      const segments = buildCompileSegments(project, "preset-manuscript-pdf").segments
      assert.deepEqual(
        segments.map((segment) => [segment.id, segment.breakBefore]),
        [
          ["chapter-1", "none"],
          ["scene-1", "none"],
          ["scene-2", "page-break"],
          ["chapter-2", "page-break"],
          ["scene-3", "none"],
        ],
      )
      const layout = layoutPdf({ title: "Two Chapters", includeSynopsis: false, segments }, fonts)
      assert.deepEqual(
        ["scene-1", "scene-2", "scene-3"].map((id) => layout.documents[id].firstPage),
        [1, 2, 3],
      )
    }),
  )

  results.push(
    await runTest("a long document breaks where its lines run out", () => {
      const html = Array.from({ length: 40 }, (_, index) => `<p>${paginationParagraph(index, 90)}</p>`).join("")
      const layout = layoutPdf({ title: "Book", includeSynopsis: false, segments: [paginationSegment("doc", html)] }, fonts, {
        keepLines: true,
      })
      const doc = layout.documents.doc
      assert.equal(doc.firstPage, 1)
      assert.equal(doc.lastPage, layout.pageCount)
      doc.pageStarts.forEach((start, index) => assert.equal(start.page, doc.firstPage + 1 + index))
      for (const start of doc.pageStarts) {
        const firstLine = layout.pages[start.page - 1].lines[0]
        assert.equal(doc.blocks[start.block].text.slice(start.offset).startsWith(firstLine.text), true)
      }
      for (const page of layout.pages) assert.ok(page.lines.length <= 40)
      assert.ok(doc.pageStarts.some((start) => start.offset > 0), "some page should start partway through a paragraph")
    }),
  )

  results.push(
    await runTest("manual page breaks start a new page without leaving blank ones", () => {
      const html =
        `<p>${paginationParagraph(1, 20)}</p><hr class="page-break"><p>${paginationParagraph(2, 20)}</p>` +
        `<hr class="page-break"><hr class="page-break"><p>${paginationParagraph(3, 20)}</p><hr class="page-break">`
      const layout = layoutPdf({ title: "Breaks", includeSynopsis: false, segments: [paginationSegment("doc", html)] }, fonts)
      assert.deepEqual(
        layout.documents.doc.pageStarts.map((start) => [start.page, start.block, start.offset]),
        [
          [2, 2, 0],
          [3, 5, 0],
        ],
      )
      assert.equal(layout.pageCount, 3)

      const leading = layoutPdf(
        {
          title: "Breaks",
          includeSynopsis: false,
          segments: [paginationSegment("doc", `<hr class="page-break"><p>${paginationParagraph(4, 20)}</p>`, { breakBefore: "page-break" })],
        },
        fonts,
      )
      assert.equal(leading.pageCount, 2)
      assert.deepEqual(
        leading.documents.doc.pageStarts.map((start) => [start.page, start.block]),
        [[2, 1]],
      )
    }),
  )

  results.push(
    await runTest("editor positions land on the first word of each pdf page", async () => {
      const { Schema } = await import("@tiptap/pm/model")
      const { pageAtPosition, pageStartsForEditor, positionForPage, readEditorBlocks } = await import("../lib/page-positions")
      const schema = new Schema({
        nodes: {
          doc: { content: "block+" },
          paragraph: { group: "block", content: "text*" },
          heading: { group: "block", content: "text*", attrs: { level: { default: 1 } } },
          pageBreak: { group: "block", atom: true },
          text: {},
        },
      })
      // Irregular spacing checks that offsets survive whitespace folding.
      const texts = Array.from({ length: 30 }, (_, index) => {
        const text = paginationParagraph(index, 80)
        return index % 3 === 0 ? text.replace(" ", "  ").replace(" ", " ") : text
      })
      const toHtml = (text: string) => `<p>${text.replace(/ /g, "&nbsp;")}</p>`
      const buildDoc = (paragraphs: string[]) =>
        schema.node("doc", null, [
          schema.node("heading", { level: 1 }, [schema.text("Chapter One")]),
          ...paragraphs.slice(0, 15).map((text) => schema.node("paragraph", null, [schema.text(text)])),
          schema.node("paragraph"),
          schema.node("pageBreak"),
          ...paragraphs.slice(15).map((text) => schema.node("paragraph", null, [schema.text(text)])),
        ])
      const html = `<h1>Chapter One</h1>${texts.slice(0, 15).map(toHtml).join("")}<p></p><hr class="page-break">${texts.slice(15).map(toHtml).join("")}`

      const layout = layoutPdf({ title: "Mapping", includeSynopsis: false, segments: [paginationSegment("doc", html)] }, fonts, {
        keepLines: true,
      })
      const pages = layout.documents.doc
      const doc = buildDoc(texts)
      const starts = pageStartsForEditor(readEditorBlocks(doc), pages)
      assert.ok(starts, "the editor text should match the laid out text")
      assert.equal(starts.length, pages.pageStarts.length)
      assert.ok(starts.some((start) => !start.blockStart), "some page should start partway through a paragraph")
      assert.ok(starts.some((start) => start.afterBreak), "the manual break should start a page")
      for (const start of starts) {
        const firstWord = layout.pages[start.page - 1].lines[0].text.split(" ")[0]
        assert.equal(doc.textBetween(start.pos, start.pos + firstWord.length), firstWord)
      }

      const second = starts[1]
      assert.equal(pageAtPosition(starts, pages.firstPage, second.pos), second.page)
      assert.equal(pageAtPosition(starts, pages.firstPage, second.pos - 1), second.page - 1)
      assert.equal(pageAtPosition(starts, pages.firstPage, 1), pages.firstPage)
      assert.equal(positionForPage(starts, second.page), second.pos)

      const edited = [...texts]
      edited[4] = `${edited[4]} and then some`
      assert.equal(pageStartsForEditor(readEditorBlocks(buildDoc(edited)), pages), null)
    }),
  )

  results.push(
    await runTest("a novel-length manuscript lays out fast enough to follow typing", () => {
      const syllables = ["ka", "lo", "mi", "ren", "tha", "vos", "quil", "dra", "sen", "po", "fi", "lu", "ber", "nax"]
      const word = (seed: number) =>
        Array.from({ length: 1 + (seed % 3) }, (_, index) => syllables[(seed * (index + 5) + index * 11) % syllables.length]).join("")
      const chapterHtml = (chapter: number) =>
        Array.from({ length: 55 }, (_, paragraph) =>
          `<p>${Array.from({ length: 60 }, (_, index) => word(chapter * 4099 + paragraph * 131 + index * 17)).join(" ")}</p>`,
        ).join("")
      const segments = Array.from({ length: 30 }, (_, chapter) =>
        paginationSegment(`chapter-${chapter}`, chapterHtml(chapter), { displayTitle: `Chapter ${chapter + 1}`, breakBefore: "page-break" }),
      )

      const firstStarted = performance.now()
      const layout = layoutPdf({ title: "Novel", includeSynopsis: false, segments }, fonts)
      const first = performance.now() - firstStarted

      segments[12] = { ...segments[12], html: segments[12].html.replace("<p>", "<p>Rain. ") }
      const secondStarted = performance.now()
      layoutPdf({ title: "Novel", includeSynopsis: false, segments }, fonts)
      const second = performance.now() - secondStarted

      assert.ok(layout.pageCount > 200, `expected a long manuscript, got ${layout.pageCount} pages`)
      assert.ok(first < 6000, `first layout took ${first.toFixed(0)}ms`)
      assert.ok(second < 500, `layout after an edit took ${second.toFixed(0)}ms`)
    }),
  )

  results.push(
    await runTest("workspace wires page lines, the page preview, and the page lines setting", () => {
      const pageSource = readFileSync(resolve(process.cwd(), "components/writing-app.tsx"), "utf8")
      const editorSource = readFileSync(resolve(process.cwd(), "components/tiptap-editor.tsx"), "utf8")
      const panesSource = readFileSync(resolve(process.cwd(), "components/settings/app-panes.tsx"), "utf8")
      const preferencesSource = readFileSync(resolve(process.cwd(), "lib/user-preferences.ts"), "utf8")
      assert.equal(pageSource.includes("useManuscriptPagination"), true)
      assert.equal(pageSource.includes("<PagePreviewDialog"), true)
      assert.equal(pageSource.includes("Preview pages"), true)
      assert.equal(editorSource.includes("<PageLinesOverlay"), true)
      assert.equal(editorSource.includes("<PageStatus"), true)
      assert.equal(editorSource.includes("Pageless"), false)
      assert.equal(panesSource.includes("data-page-lines-setting"), true)
      assert.equal(preferencesSource.includes("showPageLines: value.showPageLines !== false"), true)
    }),
  )

  results.push(
    await runTest("opening or saving a project leaves the writer's light/dark mode alone", () => {
      const pageSource = readFileSync(resolve(process.cwd(), "components/writing-app.tsx"), "utf8")
      // The mode is an app setting: a project's stored value must never be applied, and the live
      // mode must never be written into a project (it would also mark the project unsaved).
      assert.equal(/setTheme\([^)]*settings\.theme/.test(pageSource), false)
      assert.equal(/extractCurrentProject\([^)]*normalizeTheme\(theme\)/.test(pageSource), false)
      assert.equal(/theme:\s*normalizeTheme\(theme\)/.test(pageSource), false)
      assert.equal(pageSource.includes("const projectMode = normalizeTheme(projectSettings.theme)"), true)
    }),
  )

  return summarizeSection("Pagination", results)
}

const runPrintLayoutTests = async (): Promise<SectionSummary> => {
  const results: TestResult[] = []
  const { layoutPdf, loadPdfLayoutFonts, embedPdfFonts, embedBookPdfFonts, wordPieces, LETTER_SPEC } = await import("../lib/pdf-layout")
  const { PAGE_VIEW, paginateFlow, gapHeights, pageViewScaleFor, pageViewFits, pointsToPixels, leadOutLines } = await import("../lib/page-view")
  const fonts = await loadPdfLayoutFonts()

  results.push(
    await runTest("print layout uses the manuscript PDF's own page, type and spacing", () => {
      assert.equal(PAGE_VIEW.width, LETTER_SPEC.width)
      assert.equal(PAGE_VIEW.height, LETTER_SPEC.height)
      assert.equal(PAGE_VIEW.column, 468)
      assert.equal(PAGE_VIEW.textHeight, 648)
      assert.equal(PAGE_VIEW.lineHeight, LETTER_SPEC.lineHeight)
      assert.equal(PAGE_VIEW.bodySize, LETTER_SPEC.bodySize)
      // 40 lines of body text fit on a page, as in the PDF.
      assert.equal(Math.floor(PAGE_VIEW.textHeight / PAGE_VIEW.lineHeight), 40)
    }),
  )

  results.push(
    await runTest("lines break inside a word only where browsers break them", () => {
      assert.deepEqual(wordPieces("well-known"), ["well-", "known"])
      assert.deepEqual(wordPieces("Solicitor—for"), ["Solicitor", "—", "for"])
      assert.deepEqual(wordPieces("wait…what"), ["wait…", "what"])
      assert.deepEqual(wordPieces("Really?No"), ["Really?", "No"])
      // Quote marks hold on to their words; two em dashes stay together; nothing breaks before a period.
      assert.deepEqual(wordPieces("“well-known”"), ["“well-", "known”"])
      assert.deepEqual(wordPieces("“Yes,”"), ["“Yes,”"])
      assert.deepEqual(wordPieces("so——"), ["so", "——"])
      assert.deepEqual(wordPieces("(—)"), ["(—)"])
      assert.deepEqual(wordPieces("e.g."), ["e.g."])
    }),
  )

  results.push(
    await runTest("a word too long for a line is cut, and what's left of it shares the next line", () => {
      const long = "x".repeat(120)
      const layout = layoutPdf(
        { title: "Long", includeSynopsis: false, segments: [paginationSegment("doc", `<p>${long} and the rest</p>`)] },
        fonts,
        { keepLines: true },
      )
      // Below the book's title.
      const lines = layout.pages[0].lines.slice(1).map((line) => line.text)
      assert.equal(lines.length, 2)
      assert.equal(lines[0] + lines[1].split(" ")[0], long)
      assert.equal(lines[1].endsWith(" and the rest"), true)
    }),
  )

  results.push(
    await runTest("pdf pages say where a document's text begins and ends, and what prints around it", () => {
      const first = `<p>${paginationParagraph(1, 30)}</p>`
      const second = `<p>${paginationParagraph(2, 30)}</p>`
      const layout = layoutPdf(
        { title: "Two", includeSynopsis: false, segments: [paginationSegment("one", first), paginationSegment("two", second)] },
        fonts,
        { keepLines: true },
      )
      const one = layout.documents.one
      const two = layout.documents.two
      const printed = layout.pages[0].lines.map((line) => line.text)
      // The book's title, then the first document's lines, then the second's.
      const oneLines = printed.length - 1 - one.leadOut.length
      assert.deepEqual(
        one.leadIn.map((line) => line.text),
        ["Two"],
      )
      assert.deepEqual(
        two.leadIn.map((line) => line.text),
        printed.slice(0, 1 + oneLines),
      )
      assert.deepEqual(
        one.leadOut.map((line) => line.text),
        printed.slice(1 + oneLines),
      )
      assert.equal([one.startPage, two.startPage].join(), "1,1")
      assert.equal(one.endOffset - one.startOffset, oneLines * LETTER_SPEC.lineHeight + LETTER_SPEC.paragraphGap)
      assert.equal(two.startOffset, one.endOffset)
      assert.equal(one.opensWithTitle, false)
    }),
  )

  results.push(
    await runTest("a document whose opening line repeats its title starts where the title prints", () => {
      const html = `<p>Scene One</p><p>${paginationParagraph(3, 30)}</p>`
      const layout = layoutPdf(
        {
          title: "Titled",
          includeSynopsis: false,
          segments: [paginationSegment("doc", html, { displayTitle: "Scene One", includeTitle: true, opensWithTitle: true, titleAlign: "center" })],
        },
        fonts,
        { keepLines: true },
      )
      const doc = layout.documents.doc
      assert.equal(doc.opensWithTitle, true)
      assert.equal(doc.titleAlign, "center")
      assert.equal(doc.startPage, 1)
      // It starts on the title's line, with only the book's title above it.
      const atStart = layout.pages[0].lines.find((line) => LETTER_SPEC.height - LETTER_SPEC.top - line.y === doc.startOffset)
      assert.equal(atStart?.text, "Scene One")
      assert.deepEqual(
        doc.leadIn.map((line) => line.text),
        ["Titled"],
      )
    }),
  )

  results.push(
    await runTest("the manuscript PDF sets its type without ligatures, as the editor does; designed books keep them", async () => {
      const manuscript = await embedPdfFonts(await PDFDocument.create())
      const book = await embedBookPdfFonts(await PDFDocument.create())
      assert.equal(manuscript.regular.encodeText("fi").toString(), "<00010002>")
      assert.equal(book.regular.encodeText("fi").toString().length < manuscript.regular.encodeText("fi").toString().length, true)
    }),
  )

  const text = (top: number, lines: number, lineHeight = 16, gapAfter = 8) => ({
    kind: "text" as const,
    top,
    bottom: top + lines * lineHeight,
    lineHeight,
    breakTop: top,
    next: top + lines * lineHeight + gapAfter,
  })
  const flow = (...specs: Array<[kind: "text" | "block" | "page-break", lines: number]>) => {
    let y = 0
    return specs.map(([kind, lines]) => {
      if (kind === "page-break") return { kind, top: y, bottom: y, lineHeight: 0, breakTop: y }
      if (kind === "block") {
        const unit = { kind, top: y, bottom: y + lines, lineHeight: 0, breakTop: y }
        y += lines
        return unit
      }
      const unit = text(y, lines)
      y = unit.next
      return { kind: unit.kind, top: unit.top, bottom: unit.bottom, lineHeight: unit.lineHeight, breakTop: unit.breakTop }
    })
  }

  results.push(
    await runTest("pages end between a paragraph's lines once 40 lines fill them", () => {
      // One paragraph of 100 lines: pages of 40, 40 and 20 lines.
      const breaks = paginateFlow(flow(["text", 100]), 648, 648)
      assert.deepEqual(
        breaks.map((entry) => [entry.unit, entry.line, entry.flowStart]),
        [
          [0, 40, 640],
          [0, 80, 1280],
        ],
      )
      // A first page that begins partway down holds fewer lines.
      assert.deepEqual(
        paginateFlow(flow(["text", 100]), 648 - 160, 648).map((entry) => entry.line),
        [30, 70],
      )
    }),
  )

  results.push(
    await runTest("the gap after a paragraph never carries over, and a manual break ends a page that has text", () => {
      // 39 lines and its gap, then a paragraph whose first line still fits: it splits after one line.
      const split = paginateFlow(flow(["text", 39], ["text", 5]), 648, 648)
      assert.deepEqual(
        split.map((entry) => [entry.unit, entry.line]),
        [[1, 1]],
      )
      // 40 full lines: the next paragraph starts the next page whole.
      const whole = paginateFlow(flow(["text", 40], ["text", 5]), 648, 648)
      assert.deepEqual(
        whole.map((entry) => [entry.unit, entry.line]),
        [[1, 0]],
      )
      // A break with nothing above it on its page leaves no blank page.
      const breaks = paginateFlow(flow(["page-break", 0], ["text", 3], ["page-break", 0], ["page-break", 0], ["text", 3]), 648, 648)
      assert.deepEqual(
        breaks.map((entry) => [entry.unit, entry.line]),
        [[4, 0]],
      )
      // Something taller than a page stays where it is.
      const tall = paginateFlow(flow(["block", 900], ["text", 2]), 648, 648)
      assert.deepEqual(
        tall.map((entry) => entry.unit),
        [1],
      )
    }),
  )

  results.push(
    await runTest("each page's text starts at the top of its sheet, with no drift over hundreds of pages", () => {
      const pt = pointsToPixels(0.73)
      const sheet = PAGE_VIEW.height * pt
      const gap = PAGE_VIEW.gap * pt
      const lead = 37.3 * pt
      const breaks = Array.from({ length: 400 }, (_, index) => ({ unit: index, line: 0, flowStart: (index + 1) * 633.37 * pt + 0.013 * index }))
      const heights = gapHeights(breaks, sheet, gap, lead)
      let drawn = 0
      breaks.forEach((entry, index) => {
        assert.ok(heights[index] >= 0)
        assert.equal(Number.isInteger(heights[index] * 64), true)
        drawn += heights[index]
        const sheetTop = (index + 1) * (sheet + gap) - lead
        assert.ok(Math.abs(entry.flowStart + drawn - sheetTop) <= 1 / 128 + 1e-9, `page ${index + 2} is off by ${entry.flowStart + drawn - sheetTop}`)
      })
    }),
  )

  results.push(
    await runTest("sheets shrink to fit a narrow pane, and a phone keeps its pages as they are", () => {
      const fullWidth = PAGE_VIEW.width * pointsToPixels(1)
      assert.equal(pageViewScaleFor(fullWidth + 200), 1)
      assert.equal(pageViewScaleFor(fullWidth * 0.75), 0.75)
      assert.equal(pageViewScaleFor(300), 0.6)
      assert.equal(pageViewFits(fullWidth * 0.6), true)
      assert.equal(pageViewFits(327), false)
    }),
  )

  results.push(
    await runTest("what follows a document on its last page moves with where its text ends on screen", () => {
      const line = (text: string, offset: number) => ({ text, x: 72, y: LETTER_SPEC.height - LETTER_SPEC.top - offset, size: 12, weight: "regular" as const })
      const after = [line("Next scene", 320), line("Last line", 640)]
      // On screen the document ends 16 points later: the next scene follows it, and a line pushed past
      // the page's text is left off.
      const placed = leadOutLines(after, 300, 316)
      assert.deepEqual(
        placed.map((entry) => entry.text),
        ["Next scene"],
      )
      assert.equal(placed[0].baseline, LETTER_SPEC.top + 320 + 16)
    }),
  )

  results.push(
    await runTest("print layout is a setting, a toolbar button and a switch by the page count", () => {
      const editorSource = readFileSync(resolve(process.cwd(), "components/tiptap-editor.tsx"), "utf8")
      const linesSource = readFileSync(resolve(process.cwd(), "components/page-lines.tsx"), "utf8")
      const panesSource = readFileSync(resolve(process.cwd(), "components/settings/app-panes.tsx"), "utf8")
      const preferencesSource = readFileSync(resolve(process.cwd(), "lib/user-preferences.ts"), "utf8")
      const viewSource = readFileSync(resolve(process.cwd(), "components/page-view.tsx"), "utf8")
      const cssSource = readFileSync(resolve(process.cwd(), "app/globals.css"), "utf8")
      assert.equal(preferencesSource.includes("pageView: value.pageView === true"), true)
      assert.equal(panesSource.includes("data-page-view-setting"), true)
      assert.equal(editorSource.includes('data-page-view-toggle="toolbar"'), true)
      assert.equal(linesSource.includes('data-page-view-toggle="popover"'), true)
      assert.equal(editorSource.includes("PageView.configure({ controller: pageViewController })"), true)
      // Gaps are never part of the document or its history, and a gap inside a paragraph floats so it
      // never decides where a line breaks.
      assert.equal(viewSource.includes('setMeta("addToHistory", false)'), true)
      assert.equal(/\.page-gap-line\s*\{[^}]*float:\s*left/.test(cssSource), true)
      // The browser sets lines as the PDF does: no kerning, spaces hanging at the line's end.
      assert.equal(/font-kerning:\s*none/.test(cssSource), true)
      assert.equal(/white-space:\s*pre-wrap/.test(cssSource), true)
    }),
  )

  return summarizeSection("Print Layout", results)
}

const runSiteAddressTests = async (): Promise<SectionSummary> => {
  const results: TestResult[] = []
  const { MEDIA_POLICY, contentSecurityPolicy, securityHeaders } = await import("../lib/server/security-headers")
  const { circleUrl, siteUrl } = await import("../lib/site-address")
  const html = "text/html; charset=utf-8"

  results.push(
    await runTest("pages carry security headers, and connect only to the circle's own address", () => {
      const live = securityHeaders({ host: "our-circle.up.railway.app", https: true, path: "/write", contentType: html })
      assert.equal(live["Strict-Transport-Security"], "max-age=31536000")
      assert.equal(live["X-Frame-Options"], "DENY")
      assert.equal(live["X-Content-Type-Options"], "nosniff")
      const policy = live["Content-Security-Policy"] ?? ""
      assert.ok(policy.includes("frame-ancestors 'none'"))
      assert.ok(policy.includes("object-src 'none'"))
      // Sign-in and the writing rooms are on the page's own address, and nothing else is reached.
      assert.ok(policy.includes("connect-src 'self' wss://our-circle.up.railway.app;"), policy)
      for (const gone of ["supabase.co", "paddle.com", "cloudflareinsights.com", "challenges.cloudflare.com", "127.0.0.1", "'unsafe-eval'"]) {
        assert.ok(!policy.includes(gone), `${gone} in ${policy}`)
      }
      // WebAssembly may compile, for Listen's voice on the device, and that's all: no eval of scripts.
      assert.ok(policy.includes("script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval';"), policy)
      assert.ok(!(live["Permissions-Policy"] ?? "").includes("paddle"), live["Permissions-Policy"])
      assert.ok((live["Permissions-Policy"] ?? "").includes("payment=()"))
    }),
  )

  results.push(
    await runTest("a circle stays out of search results, on every response", () => {
      for (const path of ["/", "/login", "/api/cloud", "/_next/static/x.js", "/api/media/img_abc"]) {
        assert.equal(securityHeaders({ host: "our-circle.up.railway.app", https: true, path })["X-Robots-Tag"], "noindex, nofollow", path)
      }
    }),
  )

  results.push(
    await runTest("only HTTPS asks browsers to remember HTTPS, and local rooms are plain ws://", () => {
      const local = securityHeaders({ host: "localhost:3000", https: false, path: "/write", contentType: html })
      assert.equal(local["Strict-Transport-Security"], undefined)
      assert.ok((local["Content-Security-Policy"] ?? "").includes("connect-src 'self' ws://localhost:3000;"))
      // Next's development server needs eval for React's error overlay; a built one never gets it.
      assert.ok(contentSecurityPolicy({ host: "localhost:3000", https: false, dev: true }).includes("'unsafe-eval'"))
    }),
  )

  results.push(
    await runTest("scripts aren't pages, and uploaded images can't run anything", () => {
      const script = securityHeaders({ host: "our-circle.up.railway.app", https: true, path: "/_next/x.js", contentType: "text/javascript" })
      assert.equal(script["Content-Security-Policy"], undefined)
      assert.equal(script["X-Content-Type-Options"], "nosniff")
      const image = securityHeaders({ host: "our-circle.up.railway.app", https: true, path: "/api/media/img_abc", contentType: "image/jpeg" })
      assert.equal(image["Content-Security-Policy"], MEDIA_POLICY)
    }),
  )

  results.push(
    await runTest("links to the circle come from its own address, never ascrivia.com", () => {
      const saved = { APP_URL: process.env.APP_URL, RAILWAY_PUBLIC_DOMAIN: process.env.RAILWAY_PUBLIC_DOMAIN }
      try {
        delete process.env.APP_URL
        delete process.env.RAILWAY_PUBLIC_DOMAIN
        const request = new Request("http://127.0.0.1:8080/api/x", { headers: { host: "127.0.0.1:8080", "x-forwarded-proto": "https", "x-forwarded-host": "circle.example.com" } })
        assert.equal(siteUrl(request), "https://circle.example.com")
        assert.equal(siteUrl(), "")
        process.env.RAILWAY_PUBLIC_DOMAIN = "our-circle.up.railway.app"
        assert.equal(siteUrl(request), "https://our-circle.up.railway.app")
        process.env.APP_URL = "https://write.example.com/"
        assert.equal(siteUrl(request), "https://write.example.com")
        assert.equal(circleUrl("/books/b_1"), "https://write.example.com/books/b_1")
      } finally {
        for (const [name, value] of Object.entries(saved)) {
          if (value === undefined) delete process.env[name]
          else process.env[name] = value
        }
      }
    }),
  )

  return summarizeSection("Site Address", results)
}

const runLicenseTests = async (): Promise<SectionSummary> => {
  const results: TestResult[] = []
  const { LICENSE_URL, SOURCE_URL, TERMS, TERMS_VERSION, termsParagraphs } = await import("../lib/terms")
  const read = (name: string) => readFileSync(resolve(process.cwd(), name), "utf8")

  results.push(
    await runTest("the app shows the Ascrivia Terms exactly as the TERMS file says them", () => {
      assert.equal(TERMS, read("TERMS").replace(/\n+$/, ""), "lib/terms.ts and TERMS differ: change them together")
      assert.equal(TERMS.split("\n")[1], `Version ${TERMS_VERSION}`, "TERMS_VERSION and the version line in TERMS differ")
      const paragraphs = termsParagraphs()
      assert.ok(paragraphs[0].startsWith("These terms are an agreement"), paragraphs[0])
      assert.ok(paragraphs.some((paragraph) => paragraph.startsWith("1. You run it.")))
      assert.ok(paragraphs.every((paragraph) => !paragraph.includes("\n") && !/\s{2,}/.test(paragraph)), "each paragraph flows on one line")
    }),
  )

  results.push(
    await runTest("Ascrivia is AGPL-3.0-only, with its notice and source address", () => {
      const pkg = JSON.parse(read("package.json")) as { license?: string }
      assert.equal(pkg.license, "AGPL-3.0-only")
      assert.ok(read("LICENSE").trimStart().startsWith("GNU AFFERO GENERAL PUBLIC LICENSE"))
      const notice = read("NOTICE")
      assert.ok(notice.includes("Copyright (C) 2026 Joshua Viars"))
      assert.ok(notice.includes(`Source code: ${SOURCE_URL}`))
      assert.ok(notice.includes("ADDITIONAL TERMS UNDER SECTION 7"))
      assert.ok(LICENSE_URL.startsWith("https://www.gnu.org/licenses/agpl-3.0"))
    }),
  )

  return summarizeSection("License and Terms", results)
}

const writeChecklist = (sections: SectionSummary[]) => {
  const generatedAt = new Date().toISOString()
  const lines: string[] = [
    "# Release Candidate Checklist",
    "",
    `Generated: ${generatedAt}`,
    "",
  ]

  for (const section of sections) {
    const sectionPass = passCount(section.results)
    const sectionFail = failCount(section.results)
    const icon = sectionFail === 0 ? "GREEN" : "RED"
    lines.push(`## ${section.title} (${icon})`)
    lines.push("")
    for (const result of section.results) {
      const marker = result.status === "pass" ? "[x]" : "[ ]"
      const time = `${result.durationMs.toFixed(2)}ms`
      const details = result.error ? ` - ${result.error}` : ""
      lines.push(`- ${marker} ${result.name} (${time})${details}`)
    }
    lines.push("")
    lines.push(`Summary: ${sectionPass} passed, ${sectionFail} failed`)
    lines.push("")
  }

  const totalTests = sections.reduce((count, section) => count + section.results.length, 0)
  const totalPassed = sections.reduce((count, section) => count + passCount(section.results), 0)
  const totalFailed = sections.reduce((count, section) => count + failCount(section.results), 0)
  lines.push(`Overall: ${totalPassed}/${totalTests} passed, ${totalFailed} failed`)

  const outputPath = resolve(process.cwd(), "RELEASE_CHECKLIST.md")
  writeFileSync(outputPath, lines.join("\n"))
}

const printResults = (sections: SectionSummary[]) => {
  console.log("Phase 7 Stabilization Results")
  console.log("================================")

  for (const section of sections) {
    console.log(`\n${section.title}`)
    console.log("-".repeat(section.title.length))
    for (const result of section.results) {
      const marker = result.status === "pass" ? "PASS" : "FAIL"
      const details = result.error ? ` | ${result.error}` : ""
      console.log(`${marker} ${result.name} (${result.durationMs.toFixed(2)}ms)${details}`)
    }
    console.log(`Section summary: ${passCount(section.results)} passed, ${failCount(section.results)} failed`)
  }
}

const main = async () => {
  const sections: SectionSummary[] = []
  sections.push(await runMigrationTests())
  sections.push(await runCompileRegressionTests())
  sections.push(await runSnapshotRecoveryTests())
  sections.push(await runSaveReliabilityChecklist())
  sections.push(await runPlanningImportCompileTests())
  sections.push(await runMobileLayoutTests())
  sections.push(await runEReaderTests())
  sections.push(await runSplitCopyholderTests())
  sections.push(await runCollectionTests())
  sections.push(await runProjectSearchTests())
  sections.push(await runWritingToolsTests())
  sections.push(await runPaginationTests())
  sections.push(await runPrintLayoutTests())
  sections.push(await runSiteAddressTests())
  sections.push(await runLicenseTests())

  printResults(sections)
  writeChecklist(sections)

  const totalFailed = sections.reduce((count, section) => count + failCount(section.results), 0)
  if (totalFailed > 0) {
    console.error(`\nRelease candidate check failed with ${totalFailed} failing tests.`)
    process.exit(1)
  }

  console.log("\nRelease candidate check passed. Checklist is GREEN.")
}

void main()
