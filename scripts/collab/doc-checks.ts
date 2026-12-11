// How projects go into a writing room's document and come back out, checked without a browser:
// happy-dom stands in for the DOM the page schema needs to read and write HTML.

import assert from "node:assert/strict"
import { getHTMLFromFragment } from "@tiptap/core"
import { Window } from "happy-dom"
import * as Y from "yjs"
import * as docs from "../../lib/collab/project-doc"
import { fragmentToHtml, htmlToNode, manuscriptSchema } from "../../lib/collab/schema"
import { fingerprintProject } from "../../lib/project-fingerprint"
import { createEmptyProject, normalizeProject, type AscriviaProject, type TreeNode } from "../../lib/project-types"

type Check = (name: string, run: () => Promise<void> | void) => Promise<void>

const installDom = () => {
  const window = new Window({ url: "http://collab-check.test/" })
  const globals = globalThis as unknown as Record<string, unknown>
  globals.window = window
  globals.document = window.document
  globals.DOMParser = window.DOMParser
  globals.Node = window.Node
  globals.HTMLElement = window.HTMLElement
}

// A page using every kind of node and mark the editor offers.
const RICH_PAGE = [
  "<h1>The Lamp</h1>",
  '<p style="text-align: center">Centered, with <strong>bold</strong>, <em>italic</em> and <u>underlined</u> words.</p>',
  '<p>A <span style="font-size: 20px">larger</span> word and a <span style="font-family: Georgia, serif">different face</span>.</p>',
  '<p>A <span class="comment-highlight" data-comment-id="cmt_1">marked passage</span> and a <span data-bookmark-id="bm_1" class="bookmark-anchor">bookmark</span>.</p>',
  '<p>Mira met <span class="entity-mention" data-entity-id="ent_1" data-entity-type="character">Theo</span> at dusk.</p>',
  "<ul><li><p>one</p></li><li><p>two</p></li></ul>",
  '<ol><li><p>first</p></li></ol><hr class="page-break"><p>After the break.</p>',
].join("")

export async function runCollabDocChecks(check: Check) {
  // Static imports keep one copy of Yjs and ProseMirror; the page schema only needs the DOM when
  // it's used, which is from here on.
  installDom()
  const schema = manuscriptSchema()
  // What the editor itself would save for some HTML.
  const asEditorSaves = (html: string) => getHTMLFromFragment(htmlToNode(html, schema).content, schema)

  const richProject = () => {
    const project = createEmptyProject("The Lighthouse")
    const [firstId] = Object.keys(project.documents)
    const first = project.documents[firstId]
    first.content = asEditorSaves(RICH_PAGE)
    first.wordCount = docs.pageWords(first.content)
    first.synopsis = "Mira finds the lamp."
    first.status = "draft"
    first.comments = [
      { id: "cmt_1", text: "Tighten this", quote: "marked passage", resolved: false, createdAt: "2026-10-01T10:00:00.000Z", updatedAt: "2026-10-01T10:00:00.000Z" },
    ]
    first.bookmarks = [{ id: "bm_1", name: "Return here", snippet: "bookmark", from: 1, to: 9, createdAt: "2026-10-01T10:00:00.000Z" }]
    project.entities.ent_1 = {
      id: "ent_1",
      type: "character",
      name: "Theo",
      aliases: [],
      summary: "Keeper",
      notes: "",
      createdAt: "2026-10-01T10:00:00.000Z",
      updatedAt: "2026-10-01T10:00:00.000Z",
    }
    project.settings.targetsSettings.dailyWordHistory = { "2026-10-01": 500, "2026-10-02": 300 }
    project.settings.targetsSettings.writingRecord = { "2026-10-02": { typed: 250, broughtIn: 50, sessions: 2, minutes: 40 } }
    project.settings.targetsSettings.wordsByWriter = { u_maya: { "2026-10-02": 120 } }
    project.settings.targetsSettings.typedByWriter = { u_maya: { "2026-10-02": 100 } }
    return normalizeProject(project)
  }

  await check("pages keep every mark and node through the page schema", () => {
    const html = asEditorSaves(RICH_PAGE)
    for (const piece of ["<h1>", "text-align: center", "<strong>", "<em>", "<u>", "font-size: 20px", "Georgia", 'data-comment-id="cmt_1"', 'data-bookmark-id="bm_1"', 'data-entity-id="ent_1"', "<ul>", "<ol>", 'class="page-break"']) {
      assert.ok(html.includes(piece), `lost ${piece}: ${html}`)
    }
  })

  await check("a project read back from the room fingerprints the same as the saved one", () => {
    const project = richProject()
    const doc = new Y.Doc()
    docs.writeProject(doc, project, schema)
    const back = docs.readProject(doc, schema, { theme: project.settings.theme, fontSize: project.settings.fontSize })
    const [firstId] = Object.keys(project.documents)
    assert.equal(back.documents[firstId].content, project.documents[firstId].content)
    assert.deepEqual(back.documents[firstId].comments, project.documents[firstId].comments)
    assert.deepEqual(back.entities, project.entities)
    assert.deepEqual(back.treeStructure, project.treeStructure)
    assert.deepEqual(back.settings.targetsSettings, project.settings.targetsSettings)
    assert.equal(fingerprintProject(back), fingerprintProject(project))
  })

  await check("snapshots stay out of the room, and a room's old snapshot entries are left alone and then cleared", () => {
    const project = richProject()
    const doc = new Y.Doc()
    docs.writeProject(doc, project, schema)
    const [firstId] = Object.keys(project.documents)
    // A room from before snapshots were kept apart held them as entries.
    const map = doc.getMap<unknown>(docs.PROJECT_MAP)
    const legacyKey = ["snapshot", firstId, "snp_1"].join("\u001f")
    map.set(legacyKey, { id: "snp_1", createdAt: "2026-10-01T09:00:00.000Z", contentHash: "h1", content: "<p>Before</p>", wordCount: 1, trigger: "manual" })
    assert.equal(docs.parseKey(legacyKey), null)
    const back = docs.readProject(doc, schema, { theme: project.settings.theme, fontSize: project.settings.fontSize })
    assert.equal("snapshots" in back.documents[firstId], false)
    assert.equal(fingerprintProject(back), fingerprintProject(project))
    // Writing the saved copy into the room again clears the old entry.
    docs.writeProject(doc, project, schema)
    assert.equal(map.has(legacyKey), false)
  })

  await check("word totals add up across writers and sittings, and credit each co-writer", () => {
    const project = richProject()
    const doc = new Y.Doc()
    docs.writeProject(doc, project, schema)
    const map = doc.getMap<unknown>(docs.PROJECT_MAP)
    map.set(docs.keys.words("2026-10-02", "u_maya", "41"), { words: 30, typed: 30, broughtIn: 0, sessions: 1, minutes: 5 })
    map.set(docs.keys.words("2026-10-03", "u_theo", "7"), { words: 12, typed: 12, broughtIn: 0, sessions: 1, minutes: 2 })
    const totals = docs.totalWords(docs.wordTalliesIn(map))
    assert.equal(totals.dailyWordHistory["2026-10-02"], 330)
    assert.equal(totals.dailyWordHistory["2026-10-03"], 12)
    assert.deepEqual(totals.wordsByWriter, { u_maya: { "2026-10-02": 150 }, u_theo: { "2026-10-03": 12 } })
    assert.deepEqual(totals.writingRecord["2026-10-02"], { typed: 280, broughtIn: 50, sessions: 3, minutes: 45 })
    // Typed words reopen credited to whoever typed them: Maya's saved 100 plus her 30 in the room.
    assert.deepEqual(totals.typedByWriter, { u_maya: { "2026-10-02": 130 }, u_theo: { "2026-10-03": 12 } })
  })

  await check("an empty page is one empty paragraph, as the editor makes it", () => {
    const doc = new Y.Doc()
    const project = createEmptyProject("Blank")
    docs.writeProject(doc, project, schema)
    const [firstId] = Object.keys(project.documents)
    assert.equal(fragmentToHtml(doc.getXmlFragment(docs.textKey(firstId)), schema), "<p></p>")
  })

  await check("bringing a room up to a newer copy changes only what differs", () => {
    const project = richProject()
    const room = new Y.Doc()
    Y.applyUpdate(room, docs.loadUpdate(project, schema))
    const [firstId] = Object.keys(project.documents)
    const fragment = room.getXmlFragment(docs.textKey(firstId))
    // Someone's place in the unchanged heading.
    const heading = fragment.get(0) as InstanceType<typeof Y.XmlElement>
    const place = Y.createRelativePositionFromTypeIndex(heading.get(0) as InstanceType<typeof Y.XmlText>, 3)

    const newer = structuredClone(project) as AscriviaProject
    newer.documents[firstId].content = asEditorSaves(RICH_PAGE.replace("After the break.", "After the long break."))
    // A page's status lives in its metadata; normalizing a project copies it from there.
    newer.documents[firstId].metadata = { ...newer.documents[firstId].metadata, status: "revised" }
    newer.metadata.name = "The Lighthouse, Revised"
    const update = docs.loadUpdate(newer, schema, room)
    Y.applyUpdate(room, update)

    const back = docs.readProject(room, schema, { theme: "system", fontSize: "16" })
    assert.equal(back.metadata.name, "The Lighthouse, Revised")
    assert.equal(back.documents[firstId].status, "revised")
    assert.ok(back.documents[firstId].content.includes("After the long break."))
    assert.equal(Y.createAbsolutePositionFromRelativePosition(place, room)?.index, 3)
    assert.ok(update.byteLength < Y.encodeStateAsUpdate(room).byteLength / 4, "the update rewrote far more than what changed")
  })

  await check("a page removed from the project is emptied in the room", () => {
    const project = richProject()
    const room = new Y.Doc()
    Y.applyUpdate(room, docs.loadUpdate(project, schema))
    const [firstId] = Object.keys(project.documents)
    const smaller = structuredClone(project) as AscriviaProject
    const without = (nodes: TreeNode[]): TreeNode[] =>
      nodes.filter((node) => node.id !== firstId).map((node) => (node.children ? { ...node, children: without(node.children) } : node))
    smaller.treeStructure = without(smaller.treeStructure)
    delete smaller.documents[firstId]
    Y.applyUpdate(room, docs.loadUpdate(normalizeProject(smaller), schema, room))
    assert.equal(room.getXmlFragment(docs.textKey(firstId)).length, 0)
    assert.equal(docs.readDocumentMeta(room.getMap(docs.PROJECT_MAP), firstId), null)
  })
}
