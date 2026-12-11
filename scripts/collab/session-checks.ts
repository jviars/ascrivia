// Two writers in one room, each with a writing room's worth of state, kept in step only through
// CollabSession and the apply functions the writing room uses. Runs against the real room.

import assert from "node:assert/strict"
import { applyRemoteDocuments, applyRemoteEntities, applyRemoteSettings } from "../../lib/collab/apply-remote"
import type { RoomUser } from "../../lib/collab/protocol"
import { CollabSession, type LocalProjectState, type RemoteChange } from "../../lib/collab/session"
import { fingerprintProject } from "../../lib/project-fingerprint"
import { createEmptyProject, extractCurrentProject, normalizeProject, type AscriviaProject } from "../../lib/project-types"

type Check = (name: string, run: () => Promise<void> | void) => Promise<void>

interface Helpers {
  base: URL
  ticketFor: (room: string, user: RoomUser) => Promise<string>
  origin: string
  waitFor: (what: string, condition: () => boolean, timeoutMs?: number) => Promise<void>
}

// One writer's writing room: its state, changed locally or by others, and shared after each change.
class Desk {
  state!: LocalProjectState
  session: CollabSession
  changes: RemoteChange[] = []
  private base: AscriviaProject

  constructor(helpers: Helpers, room: string, user: RoomUser, saved: { project: AscriviaProject; revision: number }) {
    this.base = saved.project
    this.session = new CollabSession({
      me: user,
      saved,
      local: { theme: "system", fontSize: "16" },
      socketUrl: (ticket) => `${helpers.base.origin.replace(/^http/, "ws")}/collab/${room}?ticket=${encodeURIComponent(ticket)}`,
      getTicket: () => helpers.ticketFor(room, user),
      createSocket: (url) => new WebSocket(url, { headers: { Origin: helpers.origin } } as unknown as string[]),
    })
    this.session.onRemoteChange((change) => {
      this.changes.push(change)
      this.state = {
        ...this.state,
        name: change.name ?? this.state.name,
        tree: change.tree ?? this.state.tree,
        collections: change.collections ?? this.state.collections,
        documents: applyRemoteDocuments(this.state.documents, change),
        entities: applyRemoteEntities(this.state.entities, change),
        settings: applyRemoteSettings(this.state.settings, change),
      }
      this.session.pushLocal(this.state)
    })
  }

  async open() {
    const project = await this.session.ready()
    this.base = project
    this.state = {
      name: project.metadata.name,
      tree: project.treeStructure,
      documents: project.documents,
      entities: project.entities,
      collections: project.collections,
      settings: project.settings,
    }
    this.session.pushLocal(this.state)
  }

  change(update: (state: LocalProjectState) => LocalProjectState) {
    this.state = update(this.state)
    this.session.pushLocal(this.state)
  }

  project(): AscriviaProject {
    const project = extractCurrentProject(
      this.base,
      this.state.name,
      this.state.tree,
      this.state.documents,
      "system",
      "16",
      this.state.settings,
      this.state.entities,
      this.state.collections,
    )
    // Pages' last-changed times are shared once a minute, so they aren't compared here.
    for (const document of Object.values(project.documents)) document.lastModified = ""
    project.metadata.lastModified = ""
    return project
  }

  close() {
    this.session.destroy()
  }
}

const user = (id: string, name: string, role: RoomUser["role"]): RoomUser => ({ id, name, color: "#4b5d8c", avatarMediaId: null, role })

export async function runSessionChecks(check: Check, helpers: Helpers) {
  const room = "prj_sessions"
  const theo = user("u_theo", "Theo", "owner")
  const maya = user("u_maya", "Maya", "co-writer")
  const saved = normalizeProject(createEmptyProject("The Lighthouse"))
  const [pageId] = Object.keys(saved.documents)
  saved.documents[pageId].content = "<p>Once there was a lamp.</p>"
  saved.documents[pageId].wordCount = 5

  const owner = new Desk(helpers, room, theo, { project: saved, revision: 2 })
  const cowriter = new Desk(helpers, room, maya, { project: saved, revision: 2 })
  const { waitFor } = helpers
  let difference = ""
  const same = () => {
    const left = fingerprintProject(owner.project())
    const right = fingerprintProject(cowriter.project())
    let at = 0
    while (at < left.length && left[at] === right[at]) at += 1
    difference = at < Math.max(left.length, right.length) ? `Theo: …${left.slice(at - 120, at + 80)}\n      Maya: …${right.slice(at - 120, at + 80)}` : ""
    return !difference
  }
  const waitForSame = async () => {
    try {
      await waitFor("same project", same)
    } catch {
      throw new Error(`The two writers' projects differ:\n      ${difference}`)
    }
  }

  try {
    await check("both writers open the same project from an empty room", async () => {
      await Promise.all([owner.open(), cowriter.open()])
      assert.equal(owner.state.documents[pageId].content, "<p>Once there was a lamp.</p>")
      assert.equal(cowriter.state.documents[pageId].content, "<p>Once there was a lamp.</p>")
      assert.ok(same())
    })

    await check("the owner saves for the room; the co-writer doesn't", async () => {
      await waitFor("presence", () => owner.session.peers().length === 1 && cowriter.session.peers().length === 1)
      assert.equal(owner.session.isScribe(), true)
      assert.equal(cowriter.session.isScribe(), false)
      assert.equal(cowriter.session.peers()[0].user.name, "Theo")
    })

    await check("a rename, a synopsis, a new character and a new scene reach the other writer", async () => {
      owner.change((state) => {
        const page = state.documents[pageId]
        const sceneId = "doc-new-scene"
        const tree = structuredClone(state.tree)
        const parent = tree[0].children?.[0] ?? tree[0]
        parent.children = [...(parent.children ?? []), { id: sceneId, label: "The Storm", type: "document", sectionType: "scene", includeInCompile: true, metadataTemplateId: null }]
        return {
          ...state,
          name: "The Lighthouse Keeper",
          tree,
          documents: {
            ...state.documents,
            [pageId]: { ...page, synopsis: "Mira finds the lamp." },
            [sceneId]: { ...page, content: "<p>Rain.</p>", wordCount: 1, synopsis: "", comments: [], bookmarks: [], createdAt: "2026-10-08T10:00:00.000Z" },
          },
          entities: {
            ...state.entities,
            ent_theo: { id: "ent_theo", type: "character", name: "Theo", aliases: [], summary: "Keeper", notes: "", createdAt: "2026-10-08T10:00:00.000Z", updatedAt: "2026-10-08T10:00:00.000Z" },
          },
        }
      })
      await waitFor("Maya has it all", () => cowriter.state.documents["doc-new-scene"]?.content === "<p>Rain.</p>" && cowriter.state.name === "The Lighthouse Keeper")
      assert.equal(cowriter.state.documents[pageId].synopsis, "Mira finds the lamp.")
      assert.equal(cowriter.state.entities.ent_theo?.name, "Theo")
      await waitForSame()
    })

    await check("two writers changing different things on one page at once both keep their change", async () => {
      owner.change((state) => ({ ...state, documents: { ...state.documents, [pageId]: { ...state.documents[pageId], notes: "Theo's note" } } }))
      cowriter.change((state) => ({
        ...state,
        documents: {
          ...state.documents,
          [pageId]: {
            ...state.documents[pageId],
            comments: [{ id: "cmt_maya", text: "Lovely", resolved: false, createdAt: "2026-10-08T11:00:00.000Z", updatedAt: "2026-10-08T11:00:00.000Z" }],
          },
        },
      }))
      await waitFor("both changes everywhere", () => owner.state.documents[pageId].comments.length === 1 && cowriter.state.documents[pageId].notes === "Theo's note")
      await waitForSame()
    })

    await check("text changed outside an editor (restoring a snapshot) reaches the other writer", async () => {
      cowriter.change((state) => ({
        ...state,
        documents: { ...state.documents, [pageId]: { ...state.documents[pageId], content: "<p>Once there was a lamp, and a keeper.</p>", wordCount: 8 } },
      }))
      await waitFor("Theo sees the restored text", () => owner.state.documents[pageId].content === "<p>Once there was a lamp, and a keeper.</p>")
      assert.equal(owner.state.documents[pageId].wordCount, 8)
      // Three of those words were Maya's, not Theo's.
      assert.equal(owner.session.takeRemoteWords(), 3)
    })

    await check("each writer's words add up, and each is credited with their own", async () => {
      owner.session.addWords("2026-10-08", { words: 10, typed: 10, sessions: 1, minutes: 2 })
      cowriter.session.addWords("2026-10-08", { words: 4, typed: 3, broughtIn: 1, minutes: 1 })
      await waitFor("totals everywhere", () =>
        [owner, cowriter].every((desk) => desk.state.settings.targetsSettings.dailyWordHistory["2026-10-08"] === 14),
      )
      for (const desk of [owner, cowriter]) {
        assert.deepEqual(desk.state.settings.targetsSettings.wordsByWriter, { u_theo: { "2026-10-08": 10 }, u_maya: { "2026-10-08": 4 } })
        assert.deepEqual(desk.state.settings.targetsSettings.writingRecord["2026-10-08"], { typed: 13, broughtIn: 1, sessions: 1, minutes: 3 })
        // Keepsakes count only typing, so each writer's typed words are kept apart too.
        assert.deepEqual(desk.state.settings.targetsSettings.typedByWriter, { u_theo: { "2026-10-08": 10 }, u_maya: { "2026-10-08": 3 } })
      }
      await waitForSame()
    })

    await check("a removed scene and character disappear for the other writer", async () => {
      owner.change((state) => {
        const without = (nodes: LocalProjectState["tree"]): LocalProjectState["tree"] =>
          nodes.filter((node) => node.id !== "doc-new-scene").map((node) => (node.children ? { ...node, children: without(node.children) } : node))
        const documents = { ...state.documents }
        delete documents["doc-new-scene"]
        const entities = { ...state.entities }
        delete entities.ent_theo
        return { ...state, tree: without(state.tree), documents, entities }
      })
      await waitFor("gone for Maya", () => !cowriter.state.documents["doc-new-scene"] && !cowriter.state.entities.ent_theo)
      await waitForSame()
    })

    await check("a page someone just added keeps its text when the other writer types before their app has it", async () => {
      const text = "<p>A whole imported chapter that Maya brought in.</p>"
      cowriter.change((state) => ({
        ...state,
        documents: { ...state.documents, "doc-imported": { ...state.documents[pageId], content: text, wordCount: 8 } },
        tree: [...state.tree, { id: "doc-imported", label: "Imported", type: "document" }] as LocalProjectState["tree"],
      }))
      // Theo's browser has heard of the page, but the room hasn't handed it to his app yet.
      await waitFor("Theo's browser hearing of the page", () => (owner.session as unknown as { pageKeys: Map<string, unknown> }).pageKeys.has("doc-imported"))
      assert.equal(owner.state.documents["doc-imported"], undefined)
      owner.change((state) => ({ ...state, documents: { ...state.documents, [pageId]: { ...state.documents[pageId], content: "<p>Once there was a lamp. And a keeper.</p>" } } }))
      await waitFor("the page reaching Theo's app", () => owner.state.documents["doc-imported"]?.content === text)
      await waitForSame()
      assert.equal(cowriter.session.readPage("doc-imported"), text)
    })

    await check("when the owner leaves, the co-writer takes over saving", async () => {
      owner.close()
      await waitFor("Maya saves now", () => cowriter.session.isScribe() && cowriter.session.peers().length === 0)
    })
  } finally {
    owner.close()
    cowriter.close()
  }
}
