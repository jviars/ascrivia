// Checks for importing Scrivener projects: the RTF reader, the binder reader, and whole projects
// in Scrivener 3 and Scrivener 2 layouts, zipped and as a folder. Run with `npm run test:scrivener`.

import assert from "node:assert/strict"
import JSZip from "jszip"
import { getDocumentNodeIds } from "../lib/project-types"
import { parseRtf, rtfToHtml, rtfToPlainText } from "../lib/rtf"
import { importScrivener, scrivenerFilesFromFolder, scrivenerFilesFromZip, statusFromScrivener } from "../lib/scrivener-import"
import { childElements, childText, parseXml } from "../lib/simple-xml"

const results: { name: string; error?: string }[] = []

async function test(name: string, run: () => void | Promise<void>) {
  try {
    await run()
    results.push({ name })
  } catch (error) {
    results.push({ name, error: error instanceof Error ? error.message : String(error) })
  }
}

// RTF the way Scrivener 3 on a Mac writes it.
const cocoaRtf = (body: string) =>
  `{\\rtf1\\ansi\\ansicpg1252\\cocoartf2761
\\cocoatextscaling0\\cocoaplatform0{\\fonttbl\\f0\\froman\\fcharset0 Palatino-Roman;\\f1\\froman\\fcharset0 Palatino-Italic;}
{\\colortbl;\\red255\\green255\\blue255;\\red0\\green0\\blue0;}
{\\*\\expandedcolortbl;;\\cssrgb\\c0\\c0\\c0;}
\\pard\\tx360\\tx720\\fi360\\sl264\\slmult1\\pardirnatural\\partightenfactor0

\\f0\\fs26 \\cf2 ${body}}`

const SCENE_ONE = cocoaRtf(
  `It was the kind of evening that asked for a first sentence, so she gave it one.\\
She didn\\'92t look back. \\'93Never,\\'94 she said, and meant it \\'97 mostly.\\
\\pard\\qc #\\
\\pard \\b Bold\\b0  and \\i italic\\i0  and \\ul underlined\\ulnone .\\
Caf\\u233 \\'e9 na\\uc0\\u239 ve, r\\'e9sum\\'e9.`,
)

const SCENE_TWO = cocoaRtf(`The lighthouse kept its own hours.\\
{\\*\\Scrv_annot this note is hidden}After the storm, the island was quiet.`)

const FOOTNOTE_RTF = cocoaRtf(`Words before{\\super \\chftn}{\\footnote \\pard\\plain \\chftn A footnote never shows.} and after.`)

async function main() {
  /* ---------- RTF ------------------------------------------------------ */

  await test("RTF paragraphs, curly quotes and dashes come through as text", () => {
    const text = rtfToPlainText(SCENE_ONE)
    assert.ok(text.startsWith("It was the kind of evening"))
    assert.ok(text.includes("She didn’t look back. “Never,” she said, and meant it — mostly."))
    // \\u233 is followed by a fallback character for old readers, which is skipped.
    assert.ok(text.includes("Café naïve, résumé."), text)
    assert.ok(!text.includes("Palatino"), "the font table leaked into the text")
  })

  await test("RTF bold, italic, underline and centered paragraphs become HTML", () => {
    const html = rtfToHtml(SCENE_ONE)
    assert.ok(html.includes("<strong>Bold</strong>"), html)
    assert.ok(html.includes("<em>italic</em>"))
    assert.ok(html.includes("<u>underlined</u>"))
    assert.ok(html.includes('<p style="text-align: center">#</p>'))
    assert.equal(html.match(/<p/g)?.length, 5)
  })

  await test("RTF footnotes, annotations and unknown destinations are left out", () => {
    assert.equal(rtfToPlainText(FOOTNOTE_RTF), "Words before and after.")
    const text = rtfToPlainText(SCENE_TWO)
    assert.ok(!text.includes("hidden"))
    assert.ok(text.includes("After the storm"))
  })

  await test("RTF escapes HTML-looking text instead of trusting it", () => {
    const html = rtfToHtml(cocoaRtf(`<script>alert(1)</script> \\{braces\\}`))
    assert.ok(!html.includes("<script>"))
    assert.ok(html.includes("&lt;script&gt;"))
    assert.ok(html.includes("{braces}"))
  })

  await test("RTF unicode escapes skip their fallback characters", () => {
    const paragraphs = parseRtf(`{\\rtf1\\uc1 smile \\u9786?ok}`)
    assert.equal(paragraphs[0].runs.map((run) => run.text).join(""), "smile ☺ok")
  })

  /* ---------- binder XML ----------------------------------------------- */

  await test("the binder reader handles attributes, entities, CDATA and self-closing tags", () => {
    const root = parseXml(`<?xml version="1.0"?><!-- c --><A x="1 &amp; 2"><B/><B>T &lt;3 &#233;</B><C><![CDATA[<raw>]]></C></A>`)
    const a = root.children[0]
    assert.equal(a.attributes.x, "1 & 2")
    assert.equal(childElements(a, "B").length, 2)
    assert.equal(childText(a, "C"), "<raw>")
    assert.equal(childElements(a, "B")[1].text, "T <3 é")
  })

  await test("Scrivener status names map to Ascrivia's four", () => {
    assert.equal(statusFromScrivener("To Do"), "to-do")
    assert.equal(statusFromScrivener("First Draft"), "draft")
    assert.equal(statusFromScrivener("Revised Draft"), "revised")
    assert.equal(statusFromScrivener("Final Draft"), "final")
    assert.equal(statusFromScrivener("Done"), "final")
    assert.equal(statusFromScrivener("No Status"), null)
  })

  /* ---------- whole projects ------------------------------------------- */

  const scrivener3Binder = `<?xml version="1.0" encoding="UTF-8"?>
<ScrivenerProject Template="No" Version="2.0">
  <Binder>
    <BinderItem UUID="DRAFT" Type="DraftFolder">
      <Title>Manuscript</Title>
      <Children>
        <BinderItem UUID="CH1" Type="Folder">
          <Title>Chapter One &amp; Only</Title>
          <Children>
            <BinderItem UUID="S1" Type="Text">
              <Title>Arrival</Title>
              <MetaData><IncludeInCompile>Yes</IncludeInCompile><StatusID>2</StatusID><LabelID>1</LabelID></MetaData>
            </BinderItem>
            <BinderItem UUID="S2" Type="Text">
              <Title>The Lighthouse</Title>
              <MetaData><IncludeInCompile>No</IncludeInCompile></MetaData>
            </BinderItem>
          </Children>
        </BinderItem>
      </Children>
    </BinderItem>
    <BinderItem UUID="RES" Type="ResearchFolder">
      <Title>Research</Title>
      <Children>
        <BinderItem UUID="R1" Type="Text"><Title>Tide tables</Title></BinderItem>
        <BinderItem UUID="R2" Type="PDF"><Title>Old map</Title></BinderItem>
      </Children>
    </BinderItem>
    <BinderItem UUID="CHARS" Type="Folder">
      <Title>Characters</Title>
      <Children><BinderItem UUID="C1" Type="Text"><Title>Mara</Title></BinderItem></Children>
    </BinderItem>
    <BinderItem UUID="TRASH" Type="TrashFolder">
      <Title>Trash</Title>
      <Children><BinderItem UUID="T1" Type="Text"><Title>Cut scene</Title></BinderItem></Children>
    </BinderItem>
  </Binder>
  <LabelSettings><Labels><Label ID="-1">No Label</Label><Label ID="1">Mara POV</Label></Labels></LabelSettings>
  <StatusSettings><StatusItems><Status ID="-1">No Status</Status><Status ID="2">Revised Draft</Status></StatusItems></StatusSettings>
</ScrivenerProject>`

  const scrivener3Files: Record<string, string> = {
    "Island.scriv/Island.scrivx": scrivener3Binder,
    "Island.scriv/Files/Data/S1/content.rtf": SCENE_ONE,
    "Island.scriv/Files/Data/S1/synopsis.txt": "Mara arrives on the island.",
    "Island.scriv/Files/Data/S1/notes.rtf": cocoaRtf("Check the ferry schedule."),
    "Island.scriv/Files/Data/S2/content.rtf": SCENE_TWO,
    "Island.scriv/Files/Data/R1/content.rtf": cocoaRtf("High tide at 6:12."),
    "Island.scriv/Files/Data/C1/content.rtf": cocoaRtf("Mara, thirty-four, a cartographer."),
    "Island.scriv/Files/Data/T1/content.rtf": cocoaRtf("Deleted words."),
    "__MACOSX/Island.scriv/._Island.scrivx": "junk",
  }

  const zipOf = async (files: Record<string, string>) => {
    const zip = new JSZip()
    for (const [path, body] of Object.entries(files)) zip.file(path, body)
    return zip.generateAsync({ type: "uint8array" })
  }

  await test("a zipped Scrivener 3 project keeps its binder, text, synopses, notes, status and labels", async () => {
    const result = await importScrivener(await scrivenerFilesFromZip(await zipOf(scrivener3Files)))
    const { project } = result
    assert.equal(project.metadata.name, "Island")
    assert.equal(result.documentCount, 4)
    assert.deepEqual(result.skipped, [{ title: "Old map", type: "PDF" }])

    const root = project.treeStructure[0]
    const [manuscript, research, characters] = root.children ?? []
    assert.equal(manuscript.label, "Manuscript")
    assert.equal(manuscript.children?.[0].label, "Chapter One & Only")
    assert.equal(research.sectionType, "research")
    assert.equal(characters.sectionType, "notes")
    assert.ok(!(root.children ?? []).some((node) => node.label === "Trash"), "the trash came along")

    const [arrival, lighthouse] = manuscript.children?.[0].children ?? []
    assert.equal(arrival.sectionType, "scene")
    assert.equal(lighthouse.includeInCompile, false)
    const scene = project.documents[arrival.id]
    assert.ok(scene.content.includes("<strong>Bold</strong>"))
    assert.equal(scene.synopsis, "Mara arrives on the island.")
    assert.equal(scene.notes, "Check the ferry schedule.")
    assert.equal(scene.metadata.status, "revised")
    assert.equal(scene.metadata.label, "Mara POV")
    assert.ok(scene.wordCount > 30)
    assert.equal(getDocumentNodeIds(project.treeStructure).length, 4)
  })

  await test("a Scrivener 2 project reads its documents from Files/Docs", async () => {
    const binder = `<?xml version="1.0"?><ScrivenerProject Version="1.0"><Binder>
      <BinderItem ID="0" Type="DraftFolder"><Title>Draft</Title><Children>
        <BinderItem ID="3" Type="Text"><Title>Opening</Title></BinderItem>
        <BinderItem ID="4" Type="Text"><Title>Parent with children</Title><Children>
          <BinderItem ID="5" Type="Text"><Title>Child</Title></BinderItem>
        </Children></BinderItem>
      </Children></BinderItem>
    </Binder></ScrivenerProject>`
    const result = await importScrivener(
      await scrivenerFilesFromZip(
        await zipOf({
          "Old.scriv/binder.scrivx": binder,
          "Old.scriv/Files/Docs/3.rtf": cocoaRtf("The first line of an old book."),
          "Old.scriv/Files/Docs/3_synopsis.txt": "Where it starts.",
          "Old.scriv/Files/Docs/4.rtf": cocoaRtf("A parent document's own words."),
          "Old.scriv/Files/Docs/5.rtf": cocoaRtf("The child's words."),
        }),
      ),
    )
    assert.equal(result.project.metadata.name, "Old")
    assert.equal(result.documentCount, 3)
    const draft = result.project.treeStructure[0].children?.[0]
    const [opening, parent] = draft?.children ?? []
    assert.equal(result.project.documents[opening.id].synopsis, "Where it starts.")
    // A document with documents under it becomes a folder that starts with its own text.
    assert.equal(parent.type, "folder")
    assert.equal(parent.children?.length, 2)
    assert.ok(result.project.documents[parent.children?.[0].id ?? ""].content.includes("own words"))
  })

  await test("a Scrivener project folder works the same as a zip", async () => {
    const files = Object.entries(scrivener3Files).map(([path, body]) => {
      const file = new File([body], path.split("/").pop() ?? "file")
      Object.defineProperty(file, "webkitRelativePath", { value: path })
      return file
    })
    const result = await importScrivener(scrivenerFilesFromFolder(files))
    assert.equal(result.documentCount, 4)
  })

  await test("things that aren't Scrivener projects get a plain explanation", async () => {
    await assert.rejects(() => scrivenerFilesFromZip(new Uint8Array([1, 2, 3])), /isn't a \.zip/)
    await assert.rejects(async () => importScrivener(await scrivenerFilesFromZip(await zipOf({ "notes.txt": "hi" }))), /no \.scrivx/)
    const emptyBinder = `<ScrivenerProject><Binder><BinderItem UUID="D" Type="DraftFolder"><Title>Draft</Title></BinderItem></Binder></ScrivenerProject>`
    await assert.rejects(async () => importScrivener(await scrivenerFilesFromZip(await zipOf({ "E.scriv/E.scrivx": emptyBinder }))), /no text documents/)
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
