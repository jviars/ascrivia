// Two writers typing into one page in real editors, each bound to the real writing room through
// their own CollabSession: the editor's binding to the room's text (y-prosemirror inside Tiptap),
// formatting and Ascrivia's marks, each writer's own undo, others' selections, suggested changes,
// and a page closed and opened again. happy-dom stands in for the browser.

import assert from "node:assert/strict"
import { Editor } from "@tiptap/core"
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state"
import { Window } from "happy-dom"
import { changeIsFromOthers, Collaboration } from "../../components/collab/collab-extension"
import { SuggestionMode } from "../../components/collab/suggestions"
import { createManuscriptExtensions } from "../../components/tiptap-extensions"
import type { RoomUser } from "../../lib/collab/protocol"
import { CollabSession } from "../../lib/collab/session"
import { createEmptyProject, normalizeProject } from "../../lib/project-types"
import { collectSuggestions, reviewSuggestions } from "../../lib/suggestion-tracking"

type Check = (name: string, run: () => Promise<void> | void) => Promise<void>

interface Helpers {
  base: URL
  ticketFor: (room: string, user: RoomUser) => Promise<string>
  origin: string
  waitFor: (what: string, condition: () => boolean, timeoutMs?: number) => Promise<void>
}

// What an editor needs of a browser, from the window the document checks already set up.
const installEditorDom = () => {
  const globals = globalThis as unknown as Record<string, unknown>
  const window = (globals.window as Window | undefined) ?? new Window({ url: "http://collab-check.test/" })
  const from = window as unknown as Record<string, unknown>
  globals.window = window
  globals.document = window.document
  for (const name of [
    "DOMParser",
    "Node",
    "Element",
    "HTMLElement",
    "Text",
    "DocumentFragment",
    "MutationObserver",
    "ResizeObserver",
    "getComputedStyle",
    "requestAnimationFrame",
    "cancelAnimationFrame",
    "getSelection",
  ]) {
    if (globals[name] === undefined && from[name] !== undefined) {
      const value = from[name]
      globals[name] = typeof value === "function" && /^[a-z]/.test(name) ? (value as (...args: unknown[]) => unknown).bind(window) : value
    }
  }
}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms))

const user = (id: string, name: string, role: RoomUser["role"], color: string): RoomUser => ({ id, name, color, avatarMediaId: null, role })

// One writer at their desk: a session in the room, and the editor they write the page in.
class Writer {
  session: CollabSession
  editor: Editor | null = null
  // Whether each change the editor reported came from someone else.
  updates: boolean[] = []

  constructor(
    helpers: Helpers,
    room: string,
    readonly me: RoomUser,
    saved: { project: ReturnType<typeof normalizeProject>; revision: number },
  ) {
    this.session = new CollabSession({
      me,
      saved,
      local: { theme: "system", fontSize: "16" },
      socketUrl: (ticket) => `${helpers.base.origin.replace(/^http/, "ws")}/collab/${room}?ticket=${encodeURIComponent(ticket)}`,
      getTicket: () => helpers.ticketFor(room, me),
      createSocket: (url) => new WebSocket(url, { headers: { Origin: helpers.origin } } as unknown as string[]),
    })
  }

  // Opens the page in an editor, as the writing room does (components/tiptap-editor.tsx).
  open(page: string) {
    const host = document.createElement("div")
    document.body.appendChild(host)
    this.session.bindPage(page)
    this.editor = new Editor({
      element: host as unknown as HTMLElement,
      extensions: [...createManuscriptExtensions({ history: false }), SuggestionMode, Collaboration.configure({ session: this.session, page })],
      onUpdate: ({ transaction }) => {
        this.updates.push(changeIsFromOthers(transaction))
      },
    })
    // Drawing the page in React adds a plugin (Tiptap's EditorContent does), and ProseMirror rebuilds
    // every plugin's view when one is added. Undo has to survive that.
    this.editor.registerPlugin(new Plugin({ key: new PluginKey("drawnInReact") }))
    return this.editor
  }

  get page(): Editor {
    assert.ok(this.editor, `${this.me.name} has no page open`)
    return this.editor
  }

  html() {
    return this.page.getHTML()
  }

  text() {
    return this.page.state.doc.textContent
  }

  // Typing at a place on the page, the way a keystroke reaches the editor.
  type(text: string, at: number = this.page.state.doc.content.size - 1) {
    this.page.view.dispatch(this.page.state.tr.insertText(text, at))
  }

  // Where some words start on the page.
  find(words: string): number {
    let found = -1
    this.page.state.doc.descendants((node, pos) => {
      if (found >= 0) return false
      if (node.isText && node.text?.includes(words)) found = pos + node.text.indexOf(words)
      return true
    })
    assert.ok(found >= 0, `“${words}” isn't on ${this.me.name}'s page: ${this.text()}`)
    return found
  }

  close() {
    this.editor?.destroy()
    this.editor = null
  }

  leave() {
    this.close()
    this.session.destroy()
  }
}

export async function runEditorChecks(check: Check, helpers: Helpers) {
  installEditorDom()
  const { waitFor } = helpers
  const room = "prj_editors"
  const saved = normalizeProject(createEmptyProject("The Lighthouse"))
  const [page] = Object.keys(saved.documents)
  saved.documents[page].content = "<p>Once there was a lamp.</p>"
  saved.documents[page].wordCount = 5

  const theo = new Writer(helpers, room, user("u_theo", "Theo", "owner", "#4b5d8c"), { project: saved, revision: 3 })
  const maya = new Writer(helpers, room, user("u_maya", "Maya", "co-writer", "#b4532f"), { project: saved, revision: 3 })
  const inStep = (what: string) => waitFor(what, () => theo.html() === maya.html())

  try {
    await check("editors: both writers open the page from the room, as it was saved", async () => {
      await Promise.all([theo.session.ready(), maya.session.ready()])
      theo.open(page)
      maya.open(page)
      await waitFor("the page drawn from the room", () => theo.text() === "Once there was a lamp." && maya.text() === "Once there was a lamp.")
      assert.equal(theo.html(), "<p>Once there was a lamp.</p>")
      assert.equal(maya.html(), theo.html())
    })

    await check("editors: what one writer types appears in the other's editor, marked as someone else's", async () => {
      maya.updates = []
      theo.type(" It burned all night.")
      await waitFor("Theo's words on Maya's page", () => maya.text().includes("It burned all night."))
      assert.ok(maya.updates.length > 0 && maya.updates.every(Boolean), "Maya's editor reports Theo's words as someone else's")
      assert.equal(theo.updates.at(-1), false, "Theo's editor reports them as his own")
      assert.equal(maya.session.readPage(page), maya.html(), "the room's copy reads the same as the editor")
    })

    await check("editors: two writers typing at once both keep their words", async () => {
      theo.type("Long ago, ", 1)
      maya.type(" The sea was calm.")
      await inStep("both pages the same")
      assert.equal(theo.text(), "Long ago, Once there was a lamp. It burned all night. The sea was calm.")
    })

    await check("editors: formatting and Ascrivia's own marks reach the other writer", async () => {
      const at = theo.find("lamp")
      theo.page.chain().setTextSelection({ from: at, to: at + 4 }).toggleBold().run()
      theo.page
        .chain()
        .insertContentAt(
          theo.page.state.doc.content.size,
          '<h2>Night</h2><p><span class="comment-highlight" data-comment-id="cmt_9">Noted</span>, <span style="font-size: 20px">larger</span>, <em>tilted</em>, <u>underlined</u>.</p><ul><li><p>one</p></li></ul><hr class="page-break"><p>After.</p>',
        )
        .run()
      await inStep("formatting on both pages")
      for (const piece of ["<strong>lamp</strong>", "<h2>Night</h2>", 'data-comment-id="cmt_9"', "font-size: 20px", "<em>tilted</em>", "<u>underlined</u>", "<ul><li><p>one</p></li></ul>", 'class="page-break"']) {
        assert.ok(maya.html().includes(piece), `Maya's page lost ${piece}: ${maya.html()}`)
      }
      assert.equal(maya.session.readPage(page), maya.html())
    })

    await check("editors: each writer's undo takes back only their own typing, from the keyboard or the toolbar", async () => {
      // Undo groups what's typed within half a second; start a fresh group.
      await sleep(700)
      maya.type(" Gulls.")
      theo.type("Then ", theo.find("Once"))
      await inStep("both changes on both pages")
      assert.equal(maya.page.can().undo(), true, "the toolbar's Undo is on")

      // ⌘Z on a Mac, Ctrl+Z elsewhere, as the keymap hears it.
      const window = (globalThis as unknown as { window: Window }).window
      const mac = /Mac|iP(hone|[oa]d)/.test(globalThis.navigator?.platform ?? "")
      const press = new window.KeyboardEvent("keydown", { key: "z", metaKey: mac, ctrlKey: !mac, bubbles: true, cancelable: true })
      maya.page.view.dom.dispatchEvent(press as unknown as Event)
      assert.equal(press.defaultPrevented, true, "the editor handled the keystroke, so the browser's own undo stays out of it")
      await inStep("Maya's undo on both pages")
      assert.ok(!theo.text().includes("Gulls."), "Maya's words are taken back")
      assert.ok(theo.text().includes("Then Once"), "Theo's words stay")

      // The toolbar's Redo.
      assert.equal(maya.page.chain().focus().redo().run(), true)
      await inStep("Maya's redo on both pages")
      assert.ok(theo.text().includes("Gulls.") && theo.text().includes("Then Once"))
    })

    await check("editors: a writer's selection shows on the other writer's page", async () => {
      maya.page.commands.focus()
      const at = maya.find("lamp")
      maya.page.view.dispatch(maya.page.state.tr.setSelection(TextSelection.create(maya.page.state.doc, at, at + 4)))
      await waitFor("Maya's cursor shared", () => Boolean((maya.session.awareness.getLocalState() as { cursor?: unknown } | null)?.cursor))
      await waitFor("Maya's selection on Theo's page", () => theo.page.view.dom.querySelector(".collab-selection")?.textContent === "lamp")
    })

    await check("editors: suggested changes are marked in the writer's name, reach the owner, and can be accepted or rejected", async () => {
      maya.page.storage.suggestionMode.suggesting = true
      maya.page.storage.suggestionMode.author = { id: maya.me.id, name: maya.me.name, color: maya.me.color }
      maya.type("perhaps ", maya.find("It burned"))
      const cut = maya.find("all night")
      maya.page.view.dispatch(maya.page.state.tr.delete(cut, cut + 4))
      await inStep("suggestions on both pages")
      const pending = collectSuggestions(theo.page.state.doc)
      assert.deepEqual(
        pending.map(({ authorId, inserted, deleted }) => ({ authorId, inserted, deleted })),
        [
          { authorId: "u_maya", inserted: "perhaps ", deleted: "" },
          { authorId: "u_maya", inserted: "", deleted: "all " },
        ],
      )
      assert.ok(theo.text().includes("all night"), "a suggested cut stays on the page until it's decided")

      const insertion = new Set([pending[0].id])
      const accept = reviewSuggestions(theo.page.state, insertion, "accept")
      assert.ok(accept)
      theo.page.view.dispatch(accept)
      const reject = reviewSuggestions(theo.page.state, new Set([pending[1].id]), "reject")
      assert.ok(reject)
      theo.page.view.dispatch(reject)
      await inStep("decisions on both pages")
      assert.equal(collectSuggestions(maya.page.state.doc).length, 0)
      assert.ok(maya.text().includes("perhaps It burned all night."), maya.text())
      maya.page.storage.suggestionMode.suggesting = false
    })

    await check("editors: a writer who closes the page and opens it again finds everything", async () => {
      maya.close()
      theo.type(" The end.")
      await waitFor("Theo's words in Maya's copy of the room", () => maya.session.readPage(page).includes("The end."))
      maya.open(page)
      await inStep("the reopened page")
      assert.ok(maya.text().endsWith("After. Gulls. The end."), maya.text())
      assert.equal(maya.session.readPage(page), maya.html())
    })
  } finally {
    theo.leave()
    maya.leave()
  }
}
