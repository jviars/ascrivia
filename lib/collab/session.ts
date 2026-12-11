// One writer's place in a writing room: the room's document, the connection to it, and the bridge
// between it and the writing room's own state (components/writing-app.tsx).
//
// Pages open in an editor are bound to the room directly (components/collab/collab-extension.ts);
// the editor reports each change, saying whether it came from someone else. Everything else, from a
// synopsis to a page nobody here has open, goes through this bridge: changes made here are pushed
// as small entries (lib/collab/project-doc.ts), and changes from others come back as a RemoteChange
// for the writing room to apply.

import type { Schema } from "@tiptap/pm/model"
import { Awareness } from "y-protocols/awareness"
import * as Y from "yjs"
import type { Collection, DocumentData, ProjectSettings, AscriviaProject, StoryEntity, TreeNode, WritingDay } from "../project-types"
import { RoomConnection, type RoomStatus } from "./connection"
import {
  DOCUMENT_FIELDS,
  documentEntries,
  keys,
  loadUpdate,
  pageWords,
  parseKey,
  PROJECT_MAP,
  readDocumentMeta,
  readProject,
  SHARED_SETTINGS,
  TEXT_PREFIX,
  targetsOf,
  textKey,
  totalWords,
  wordTalliesIn,
  type LocalSettings,
  type SharedSetting,
  type Targets,
  type WordTally,
  type WordTotals,
} from "./project-doc"
import { MAX_LOAD_BYTES, type RoomUser, type ServerRoomMessage } from "./protocol"
import { fragmentToHtml, manuscriptSchema, writeHtmlToFragment } from "./schema"

export type SessionStatus = "joining" | "ready" | "offline" | "denied" | "too-large"

// What someone else in the room is doing, from their presence.
export interface Peer {
  clientId: number
  user: RoomUser
  // The page they have open, if any.
  page: string | null
  // When they last typed, in ms since 1970.
  typedAt: number | null
}

// Where this writer is, shared as presence. The editor sets the cursor (relative Yjs positions).
export interface PresenceState {
  user: RoomUser
  page: string | null
  cursor: { anchor: unknown; head: unknown } | null
  typedAt: number | null
}

// Changes from others, for the writing room to apply to its state. Only what changed is present.
export interface RemoteChange {
  name?: string
  tree?: TreeNode[]
  collections?: Collection[]
  settings?: Partial<Pick<ProjectSettings, SharedSetting>>
  targets?: Targets
  words?: WordTotals
  // null: removed.
  entities?: Map<string, StoryEntity | null>
  documents?: Map<string, Partial<DocumentData> | null>
  // A page's new text, to apply only if the writing room still has `base` for it (otherwise
  // something newer is already there).
  content?: Map<string, { html: string; base: string | undefined }>
}

// The parts of the writing room's state that the room shares.
export interface LocalProjectState {
  name: string
  tree: TreeNode[]
  documents: Record<string, DocumentData>
  entities: Record<string, StoryEntity>
  collections: Collection[]
  settings: ProjectSettings
}

export interface CollabSessionOptions {
  me: RoomUser
  // The account's saved copy, used to fill an empty room or bring an out-of-date one up to date.
  saved: { project: AscriviaProject; revision: number }
  local: LocalSettings
  socketUrl: (ticket: string) => string
  getTicket: () => Promise<string>
  createSocket?: (url: string) => WebSocket
  schema?: Schema
}

// Changes this bridge makes itself, so it doesn't hear them back as someone else's.
const LOCAL = Symbol("ascrivia-local")
// A page's last-changed time is shared at most this often while someone types in it.
const LAST_MODIFIED_EVERY_MS = 60_000
const REMOTE_FLUSH_MS = 60

type Listener<T> = (value: T) => void

const clone = <T>(value: T): T => (value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T))

const subscribe = <T>(set: Set<Listener<T>>, listener: Listener<T>) => {
  set.add(listener)
  return () => {
    set.delete(listener)
  }
}

export class CollabSession {
  readonly doc = new Y.Doc()
  readonly awareness: Awareness
  readonly connection: RoomConnection
  readonly me: RoomUser
  readonly schema: Schema
  status: SessionStatus = "joining"
  statusDetail: string | null = null
  // The newest revision of the project known to be saved to the account.
  savedRevision: number

  private readonly map: Y.Map<unknown>
  private readonly options: CollabSessionOptions
  private hello: Extract<ServerRoomMessage, { t: "hello" }> | null = null
  private phase: "joining" | "loading" | "ready" = "joining"
  private readyProject: AscriviaProject | null = null
  private readyWaiters: { resolve: (project: AscriviaProject) => void; reject: (error: Error) => void }[] = []

  // Each entry's value as JSON, as this writer last knew it, and the object last pushed for it.
  private readonly known = new Map<string, string>()
  private readonly pushedRefs = new Map<string, unknown>()
  // Entry keys belonging to each page, so a page's removed comments or the page itself can be found.
  private readonly pageKeys = new Map<string, Set<string>>()
  private readonly pushedDocuments = new Map<string, DocumentData>()
  // Each page's text as the writing room has it, and text it has been asked to take.
  private readonly reactContent = new Map<string, string>()
  private readonly pendingContent = new Map<string, string>()
  // Pages open in an editor here; the editor keeps those in step itself.
  private readonly boundPages = new Map<string, number>()
  // Words that arrived from others since the writing room last counted, so they aren't counted as this writer's.
  private remoteWords = 0
  // This writer's word tally for today in this sitting.
  private readonly sitting: string

  // Story bible entries this writer knows of, so removed ones can be found without a full scan.
  private readonly entityIds = new Set<string>()

  private pendingRemote: RemoteChange | null = null
  private flushTimer: ReturnType<typeof setTimeout> | null = null
  private readonly statusListeners = new Set<Listener<SessionStatus>>()
  private readonly peerListeners = new Set<Listener<Peer[]>>()
  private readonly remoteListeners = new Set<Listener<RemoteChange>>()
  private readonly savedListeners = new Set<Listener<Extract<ServerRoomMessage, { t: "saved" }>>>()

  constructor(options: CollabSessionOptions) {
    this.options = options
    this.me = options.me
    this.schema = options.schema ?? manuscriptSchema()
    this.savedRevision = options.saved.revision
    this.map = this.doc.getMap<unknown>(PROJECT_MAP)
    this.sitting = String(this.doc.clientID)
    this.awareness = new Awareness(this.doc)
    this.awareness.setLocalState({ user: this.me, page: null, cursor: null, typedAt: null } satisfies PresenceState)
    this.awareness.on("change", this.emitPeers)
    this.doc.on("afterTransaction", this.handleTransaction)
    this.connection = new RoomConnection({
      doc: this.doc,
      awareness: this.awareness,
      socketUrl: options.socketUrl,
      getTicket: options.getTicket,
      createSocket: options.createSocket,
      onStatus: this.handleConnectionStatus,
      onRoomMessage: this.handleRoomMessage,
      onSynced: this.decide,
    })
  }

  /* ---------- joining ------------------------------------------------------------------------ */

  // The room's project once this writer is in, filled from the saved copy if the room was empty.
  ready(): Promise<AscriviaProject> {
    if (this.readyProject) return Promise.resolve(this.readyProject)
    return new Promise((resolve, reject) => this.readyWaiters.push({ resolve, reject }))
  }

  private handleConnectionStatus = (status: RoomStatus, detail?: string) => {
    if (status !== "connected") this.hello = null
    if (status === "denied") {
      this.setStatus("denied", detail ?? null)
      for (const waiter of this.readyWaiters.splice(0)) waiter.reject(new Error(detail ?? "You can't open this room."))
      return
    }
    if (this.phase === "ready") this.setStatus(status === "connected" ? "ready" : "offline")
  }

  private handleRoomMessage = (message: ServerRoomMessage) => {
    if (message.t === "hello") {
      this.hello = message
      this.decide()
    } else if (message.t === "loaded") {
      this.savedRevision = Math.max(this.savedRevision, message.savedRevision)
      if (this.phase === "loading") this.becomeReady()
    } else if (message.t === "saved") {
      this.savedRevision = Math.max(this.savedRevision, message.revision)
      for (const listener of this.savedListeners) listener(message)
    }
  }

  // Once both the room's hello and its document have arrived: fill the room, bring it up to date,
  // or simply start writing.
  private decide = () => {
    const hello = this.hello
    if (!hello || !this.connection.synced) return
    this.hello = null
    const { saved } = this.options

    if (this.phase === "ready") {
      // The room lost its contents somehow; everything is still here, so this writer refills it.
      if (!hello.seeded) this.connection.sendRoomMessage({ t: "load", revision: this.savedRevision }, Y.encodeStateAsUpdate(this.doc))
      else this.setStatus("ready")
      return
    }
    if (this.phase !== "joining") return

    const empty = !hello.seeded
    const outOfDate = hello.seeded && saved.revision > hello.savedRevision && hello.others === 0
    if (!empty && !outOfDate) {
      this.becomeReady()
      return
    }
    const update = loadUpdate(saved.project, this.schema, empty ? undefined : this.doc)
    if (update.byteLength > MAX_LOAD_BYTES) {
      this.setStatus("too-large", "This project is too large to write in together yet.")
      for (const waiter of this.readyWaiters.splice(0)) waiter.reject(new Error(this.statusDetail ?? ""))
      return
    }
    this.phase = "loading"
    this.connection.sendRoomMessage({ t: "load", revision: saved.revision }, update)
  }

  private becomeReady() {
    this.phase = "ready"
    const project = readProject(this.doc, this.schema, this.options.local)
    this.map.forEach((value, key) => this.remember(key, value))
    for (const [id, document] of Object.entries(project.documents)) this.reactContent.set(id, document.content)
    this.readyProject = project
    this.setStatus(this.connection.status === "connected" ? "ready" : "offline")
    for (const waiter of this.readyWaiters.splice(0)) waiter.resolve(project)
    this.emitPeers()
  }

  /* ---------- events ------------------------------------------------------------------------- */

  onStatus(listener: Listener<SessionStatus>) {
    return subscribe(this.statusListeners, listener)
  }

  onPeers(listener: Listener<Peer[]>) {
    return subscribe(this.peerListeners, listener)
  }

  onRemoteChange(listener: Listener<RemoteChange>) {
    return subscribe(this.remoteListeners, listener)
  }

  onSaved(listener: Listener<Extract<ServerRoomMessage, { t: "saved" }>>) {
    return subscribe(this.savedListeners, listener)
  }

  private setStatus(status: SessionStatus, detail: string | null = null) {
    if (this.status === status && this.statusDetail === detail) return
    this.status = status
    this.statusDetail = detail
    for (const listener of this.statusListeners) listener(status)
  }

  /* ---------- presence ----------------------------------------------------------------------- */

  peers(): Peer[] {
    const byUser = new Map<string, Peer>()
    this.awareness.getStates().forEach((raw, clientId) => {
      if (clientId === this.doc.clientID) return
      const state = raw as Partial<PresenceState>
      if (!state.user?.id || state.user.id === this.me.id) return
      const peer: Peer = { clientId, user: state.user, page: state.page ?? null, typedAt: state.typedAt ?? null }
      const existing = byUser.get(peer.user.id)
      // Someone with two tabs open shows once, where they typed last.
      if (!existing || (peer.typedAt ?? 0) > (existing.typedAt ?? 0)) byUser.set(peer.user.id, peer)
    })
    return Array.from(byUser.values()).sort((left, right) => left.user.name.localeCompare(right.user.name))
  }

  private emitPeers = () => {
    if (this.phase !== "ready") return
    const peers = this.peers()
    for (const listener of this.peerListeners) listener(peers)
  }

  setPage(page: string | null) {
    const state = this.awareness.getLocalState() as PresenceState | null
    if (!state || state.page === page) return
    this.awareness.setLocalState({ ...state, page, cursor: state.page === page ? state.cursor : null })
  }

  // One writer in the room saves to the account at a time: the owner if they're here, otherwise
  // whoever has been here longest by presence id, the same choice in every browser.
  isScribe(): boolean {
    const candidates: { clientId: number; owner: boolean }[] = [{ clientId: this.doc.clientID, owner: this.me.role === "owner" }]
    this.awareness.getStates().forEach((raw, clientId) => {
      const user = (raw as Partial<PresenceState>).user
      if (clientId !== this.doc.clientID && user) candidates.push({ clientId, owner: user.role === "owner" })
    })
    candidates.sort((left, right) => Number(right.owner) - Number(left.owner) || left.clientId - right.clientId)
    return candidates[0].clientId === this.doc.clientID
  }

  // The project at this revision is saved to the account. The server tells the room, which tells
  // everyone in it (app/api/cloud).
  reportSaved(revision: number) {
    this.savedRevision = Math.max(this.savedRevision, revision)
  }

  /* ---------- pages in editors --------------------------------------------------------------- */

  fragment(page: string): Y.XmlFragment {
    return this.doc.getXmlFragment(textKey(page))
  }

  // An editor showing this page keeps it in step itself while it's open.
  bindPage(page: string): () => void {
    this.boundPages.set(page, (this.boundPages.get(page) ?? 0) + 1)
    return () => {
      const count = (this.boundPages.get(page) ?? 1) - 1
      if (count > 0) this.boundPages.set(page, count)
      else this.boundPages.delete(page)
    }
  }

  // An editor's page changed. Returns whether the writing room should take the text: two editors
  // on one page report the same change. Words someone else wrote are set aside, not counted as this
  // writer's.
  editorContent(page: string, html: string, fromOthers: boolean): boolean {
    const previous = this.reactContent.get(page)
    if (previous === html) return false
    if (fromOthers) this.remoteWords += pageWords(html) - pageWords(previous ?? "")
    this.reactContent.set(page, html)
    this.pendingContent.delete(page)
    return true
  }

  // Words others added since this was last asked (negative when they cut).
  takeRemoteWords(): number {
    const words = this.remoteWords
    this.remoteWords = 0
    return words
  }

  // This writer's own new words today, added to their tally in the room. The room's totals come
  // back as a RemoteChange, so words from everyone add up instead of overwriting each other.
  addWords(day: string, added: { words: number } & Partial<WritingDay>) {
    if (this.phase !== "ready") return
    const key = keys.words(day, this.me.id, this.sitting)
    const current = (this.map.get(key) as WordTally | undefined) ?? { words: 0, typed: 0, broughtIn: 0, sessions: 0, minutes: 0 }
    const next: WordTally = {
      words: current.words + Math.max(0, added.words),
      typed: current.typed + Math.max(0, added.typed ?? 0),
      broughtIn: current.broughtIn + Math.max(0, added.broughtIn ?? 0),
      sessions: current.sessions + Math.max(0, added.sessions ?? 0),
      minutes: current.minutes + Math.max(0, added.minutes ?? 0),
    }
    this.doc.transact(() => this.map.set(key, next), LOCAL)
    this.remember(key, next)
    this.queueRemote({ words: totalWords(wordTalliesIn(this.map)) })
  }

  /* ---------- this writer's changes ---------------------------------------------------------- */

  // Shares whatever changed in the writing room's state since last time. Cheap to call on every
  // change: unchanged parts are recognized by identity and skipped.
  pushLocal(state: LocalProjectState) {
    if (this.phase !== "ready") return
    this.doc.transact(() => {
      this.push(keys.name, state.name)
      this.push(keys.tree, state.tree)
      this.push(keys.collections, state.collections)
      this.push(keys.targets, targetsOf(state.settings.targetsSettings))
      for (const name of SHARED_SETTINGS) this.push(keys.setting(name), state.settings[name])

      for (const [id, entity] of Object.entries(state.entities)) this.push(keys.entity(id), entity)
      for (const id of Array.from(this.entityIds)) {
        if (!state.entities[id]) this.remove(keys.entity(id))
      }

      for (const [id, document] of Object.entries(state.documents)) {
        if (this.pushedDocuments.get(id) === document) continue
        this.pushDocument(id, document, this.pushedDocuments.get(id))
        this.pushedDocuments.set(id, document)
        this.pushContent(id, document.content ?? "")
      }
      // Only pages this app has had: one the room just brought, that the app hasn't been handed yet,
      // isn't missing from it, and removing it would lose someone else's new page.
      for (const id of Array.from(this.pushedDocuments.keys())) {
        if (state.documents[id]) continue
        for (const key of Array.from(this.pageKeys.get(id) ?? [])) this.remove(key)
        const fragment = this.fragment(id)
        if (fragment.length > 0) fragment.delete(0, fragment.length)
        this.pushedDocuments.delete(id)
        this.reactContent.delete(id)
        this.pendingContent.delete(id)
      }
    }, LOCAL)
  }

  private pushDocument(id: string, document: DocumentData, previous: DocumentData | undefined) {
    const wanted = documentEntries(id, document)
    for (const field of DOCUMENT_FIELDS) {
      const key = keys.field(id, field)
      if (previous && previous[field] === document[field] && this.known.has(key)) continue
      if (field === "lastModified" && !this.lastModifiedDue(key, document.lastModified)) continue
      if (wanted.has(key)) this.push(key, wanted.get(key))
    }
    for (const [key, value] of wanted) {
      if (parseKey(key)?.kind === "item") this.push(key, value)
    }
    for (const key of Array.from(this.pageKeys.get(id) ?? [])) {
      if (!wanted.has(key) && parseKey(key)?.kind !== "field") this.remove(key)
    }
  }

  private lastModifiedDue(key: string, value: string) {
    const known = this.known.get(key)
    if (!known) return true
    const then = Date.parse(JSON.parse(known) as string)
    return !Number.isFinite(then) || Math.abs(Date.parse(value) - then) >= LAST_MODIFIED_EVERY_MS
  }

  // Text changed here outside an editor (restoring a snapshot, replacing across the project,
  // importing) goes into the room, changing only the paragraphs that differ.
  private pushContent(id: string, html: string) {
    if (html === this.pendingContent.get(id)) {
      this.reactContent.set(id, html)
      this.pendingContent.delete(id)
      return
    }
    if (html === this.reactContent.get(id)) return
    writeHtmlToFragment(this.doc, this.fragment(id), html, this.schema)
    this.reactContent.set(id, html)
    this.pendingContent.delete(id)
  }

  private push(key: string, value: unknown) {
    if (value === undefined) return
    if (typeof value === "object" && value !== null && this.pushedRefs.get(key) === value) return
    this.pushedRefs.set(key, value)
    const json = JSON.stringify(value)
    if (this.known.get(key) === json) return
    this.map.set(key, JSON.parse(json))
    this.remember(key, value, json)
  }

  private remove(key: string) {
    if (this.map.has(key)) this.map.delete(key)
    this.forget(key)
  }

  private remember(key: string, value: unknown, json = JSON.stringify(value)) {
    this.known.set(key, json)
    const parsed = parseKey(key)
    if (parsed?.kind === "entity") this.entityIds.add(parsed.id)
    if (parsed && (parsed.kind === "field" || parsed.kind === "item")) {
      const set = this.pageKeys.get(parsed.documentId) ?? new Set<string>()
      set.add(key)
      this.pageKeys.set(parsed.documentId, set)
    }
  }

  private forget(key: string) {
    this.known.delete(key)
    this.pushedRefs.delete(key)
    const parsed = parseKey(key)
    if (parsed?.kind === "entity") this.entityIds.delete(parsed.id)
    if (parsed && (parsed.kind === "field" || parsed.kind === "item")) {
      const set = this.pageKeys.get(parsed.documentId)
      set?.delete(key)
      if (set && set.size === 0) this.pageKeys.delete(parsed.documentId)
    }
  }

  /* ---------- others' changes ---------------------------------------------------------------- */

  private handleTransaction = (transaction: Y.Transaction) => {
    if (this.phase !== "ready" || transaction.origin === LOCAL) return
    const change: RemoteChange = {}
    let any = false

    const changedKeys = transaction.changed.get(this.map as unknown as Y.AbstractType<Y.YEvent<any>>)
    if (changedKeys) {
      const documents = new Set<string>()
      let words = false
      for (const key of changedKeys) {
        if (key === null) continue
        const value = this.map.get(key)
        // What this app last pushed stays known by identity, so pushing it again before the app has
        // taken this change in doesn't put the old value back over it.
        if (value === undefined) this.forget(key)
        else this.remember(key, value)
        const parsed = parseKey(key)
        if (!parsed) continue
        any = true
        switch (parsed.kind) {
          case "name":
            change.name = value as string
            break
          case "tree":
            change.tree = clone(value as TreeNode[])
            break
          case "collections":
            change.collections = clone(value as Collection[])
            break
          case "targets":
            change.targets = clone(value as Targets)
            break
          case "setting":
            change.settings = { ...change.settings, [parsed.name]: clone(value) }
            break
          case "entity":
            change.entities ??= new Map()
            change.entities.set(parsed.id, value === undefined ? null : clone(value as StoryEntity))
            break
          case "field":
          case "item":
            documents.add(parsed.documentId)
            break
          case "words":
            words = true
            break
        }
      }
      if (words) change.words = totalWords(wordTalliesIn(this.map))
      if (documents.size > 0) {
        change.documents = new Map()
        for (const id of documents) {
          const meta = readDocumentMeta(this.map, id)
          change.documents.set(id, meta ? clone(meta) : null)
          if (!meta) this.pushedDocuments.delete(id)
        }
      }
    }

    // Pages whose text changed and that no editor here is showing. A page someone else just made
    // arrives as an untyped placeholder that reports no deep changes, so every changed type is
    // followed up to its page instead.
    for (const type of transaction.changed.keys()) {
      const page = this.pageOf(type as Y.AbstractType<unknown>)
      if (page === null || this.boundPages.has(page) || change.content?.has(page)) continue
      change.content ??= new Map()
      change.content.set(page, { html: "", base: undefined })
      any = true
    }

    if (any) this.queueRemote(change)
  }

  private readonly rootNames = new WeakMap<Y.AbstractType<unknown>, string>()

  // The page a changed type belongs to, or null if it isn't part of a page's text.
  private pageOf(type: Y.AbstractType<unknown>): string | null {
    let root = type
    while (root._item !== null) root = root._item.parent as Y.AbstractType<unknown>
    let name = this.rootNames.get(root)
    if (name === undefined) {
      name = Y.findRootTypeKey(root)
      this.rootNames.set(root, name)
    }
    return name.startsWith(TEXT_PREFIX) ? name.slice(TEXT_PREFIX.length) : null
  }

  private queueRemote(change: RemoteChange) {
    const pending = (this.pendingRemote ??= {})
    if (change.name !== undefined) pending.name = change.name
    if (change.tree) pending.tree = change.tree
    if (change.collections) pending.collections = change.collections
    if (change.targets) pending.targets = change.targets
    if (change.words) pending.words = change.words
    if (change.settings) pending.settings = { ...pending.settings, ...change.settings }
    for (const [field, map] of [["entities", change.entities], ["documents", change.documents], ["content", change.content]] as const) {
      if (!map) continue
      const target = (pending[field] ??= new Map()) as Map<string, unknown>
      for (const [id, value] of map) target.set(id, value)
    }
    if (!this.flushTimer) this.flushTimer = setTimeout(this.flushRemote, REMOTE_FLUSH_MS)
  }

  private flushRemote = () => {
    this.flushTimer = null
    const change = this.pendingRemote
    this.pendingRemote = null
    if (!change) return
    // Text is read when it's handed over, so a burst of typing becomes one change.
    if (change.content) {
      for (const page of Array.from(change.content.keys())) {
        if (this.boundPages.has(page) || readDocumentMeta(this.map, page) === null) {
          change.content.delete(page)
          continue
        }
        const html = this.readPage(page)
        // Against what the app was last handed, which it may already show though it hasn't said so.
        const base = this.pendingContent.get(page) ?? this.reactContent.get(page)
        if (html === base) {
          change.content.delete(page)
          continue
        }
        this.remoteWords += pageWords(html) - pageWords(base ?? "")
        this.pendingContent.set(page, html)
        change.content.set(page, { html, base })
      }
      if (change.content.size === 0) delete change.content
    }
    if (Object.keys(change).length === 0) return
    for (const listener of this.remoteListeners) listener(change)
  }

  readPage(page: string): string {
    return fragmentToHtml(this.fragment(page), this.schema)
  }

  // The whole project as the room has it right now.
  readProject(): AscriviaProject {
    return readProject(this.doc, this.schema, this.options.local)
  }

  destroy() {
    if (this.flushTimer) clearTimeout(this.flushTimer)
    this.doc.off("afterTransaction", this.handleTransaction)
    this.awareness.off("change", this.emitPeers)
    this.connection.destroy()
    this.awareness.destroy()
    this.doc.destroy()
    for (const set of [this.statusListeners, this.peerListeners, this.remoteListeners, this.savedListeners] as Set<unknown>[]) set.clear()
  }
}
