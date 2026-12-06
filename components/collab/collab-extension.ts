"use client"

// Writing together on one page. Binds the editor to the page's text in the room (y-prosemirror),
// gives each writer their own undo, and shows who else is here:
// - each co-writer's caret glides as they type, with their name on a small flag that tucks
//   away when they pause and comes back when they move;
// - their selection is washed in their color;
// - words they've just written arrive in their ink and dry to the page's own color within a moment.

import { Extension } from "@tiptap/core"
import type { EditorState, Transaction } from "@tiptap/pm/state"
import { Plugin, PluginKey } from "@tiptap/pm/state"
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view"
import {
  absolutePositionToRelativePosition,
  redoCommand,
  relativePositionToAbsolutePosition,
  undoCommand,
  ySyncPlugin,
  ySyncPluginKey,
  yUndoPlugin,
  yUndoPluginKey,
} from "y-prosemirror"
import * as Y from "yjs"
import type { CollabSession, PresenceState } from "@/lib/collab/session"

export interface CollabOptions {
  session: CollabSession | null
  page: string
}

// Fresh words dry over this long.
const INK_MS = 1400
const INK_TICK_MS = 90
// A caret's name flag tucks away after this long without moving.
const FLAG_IDLE_MS = 2600
// "Typing" is shared at most this often.
const TYPED_EVERY_MS = 1500

interface Ink {
  from: number
  to: number
  at: number
  color: string
}

interface PresencePluginState {
  ink: Ink[]
  decorations: DecorationSet
  // When this writer last changed the page themselves (typing, pasting, undoing).
  editedAt: number
}

const presenceKey = new PluginKey<PresencePluginState>("ascrivia-presence")

// Asks every editor to bring this writer's caret into view, as when their avatar is clicked.
export const LOCATE_EVENT = "ascrivia:locate-writer"

interface SyncMeta {
  isChangeOrigin?: boolean
  isUndoRedoOperation?: boolean
  // Only on the render that first fills the editor from the room (or redraws it whole).
  binding?: unknown
}

// The page changed because of someone else (or arrived from the room), not this writer.
export const changeIsFromOthers = (tr: Transaction) => {
  const meta = tr.getMeta(ySyncPluginKey) as SyncMeta | undefined
  return Boolean(meta?.isChangeOrigin && !meta.isUndoRedoOperation)
}

// Someone else just wrote this, as opposed to the page first being drawn from the room.
const isFreshWriting = (tr: Transaction) => changeIsFromOthers(tr) && !(tr.getMeta(ySyncPluginKey) as SyncMeta).binding

// Readable label text on a writer's color.
const labelOn = (hex: string) => {
  const value = Number.parseInt(hex.slice(1), 16)
  const [r, g, b] = [(value >> 16) & 255, (value >> 8) & 255, value & 255]
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 150 ? "#1f1a15" : "#fffcf6"
}

interface RemoteCursor {
  clientId: number
  state: PresenceState
  anchor: number
  head: number
}

const binding = (state: EditorState) =>
  (ySyncPluginKey.getState(state) as { binding?: { mapping: Map<Y.AbstractType<unknown>, unknown> } } | undefined)?.binding ?? null

// Others' cursors on this page, as positions in this editor's document.
const remoteCursors = (state: EditorState, session: CollabSession, page: string): RemoteCursor[] => {
  const ybinding = binding(state)
  if (!ybinding) return []
  const fragment = session.fragment(page)
  const cursors: RemoteCursor[] = []
  session.awareness.getStates().forEach((raw, clientId) => {
    if (clientId === session.doc.clientID) return
    const presence = raw as Partial<PresenceState>
    if (!presence.user || presence.page !== page || !presence.cursor) return
    try {
      const anchor = relativePositionToAbsolutePosition(
        session.doc,
        fragment,
        Y.createRelativePositionFromJSON(presence.cursor.anchor),
        ybinding.mapping as never,
      )
      const head = relativePositionToAbsolutePosition(session.doc, fragment, Y.createRelativePositionFromJSON(presence.cursor.head), ybinding.mapping as never)
      if (anchor === null || head === null) return
      const size = state.doc.content.size
      cursors.push({ clientId, state: presence as PresenceState, anchor: Math.min(anchor, size), head: Math.min(head, size) })
    } catch {
      // A position from a part of the page that isn't here yet; it arrives with the next sync.
    }
  })
  return cursors
}

// Where a change from someone else landed: positions before it are unchanged, after it shifted.
const diffOf = (before: EditorState, after: EditorState) => {
  const start = before.doc.content.findDiffStart(after.doc.content)
  if (start === null) return null
  const end = before.doc.content.findDiffEnd(after.doc.content)
  if (!end) return null
  let { a: endBefore, b: endAfter } = end
  const overlap = start - Math.min(endBefore, endAfter)
  if (overlap > 0) {
    endBefore += overlap
    endAfter += overlap
  }
  return { start, endBefore, endAfter }
}

const buildDecorations = (state: EditorState, ink: Ink[], session: CollabSession, page: string, now: number) => {
  const decorations: Decoration[] = []
  for (const cursor of remoteCursors(state, session, page)) {
    if (cursor.anchor === cursor.head) continue
    decorations.push(
      Decoration.inline(Math.min(cursor.anchor, cursor.head), Math.max(cursor.anchor, cursor.head), {
        class: "collab-selection",
        style: `--ink: ${cursor.state.user.color}`,
      }),
    )
  }
  const size = state.doc.content.size
  for (const drop of ink) {
    const left = 1 - (now - drop.at) / INK_MS
    const from = Math.max(0, Math.min(drop.from, size))
    const to = Math.max(0, Math.min(drop.to, size))
    if (left <= 0 || to <= from) continue
    // Eases out: bright as it lands, then settles into the page.
    const strength = Math.round(left * left * 100)
    decorations.push(
      Decoration.inline(from, to, {
        class: "collab-ink",
        style: `--ink: ${drop.color}; --ink-strength: ${strength}%`,
      }),
    )
  }
  return DecorationSet.create(state.doc, decorations)
}

// The colored carets and their flags, laid over the page so they can glide between positions.
class CaretLayer {
  private readonly layer: HTMLDivElement
  private readonly carets = new Map<number, { element: HTMLDivElement; flag: HTMLSpanElement; key: string; movedAt: number }>()
  private frame = 0
  private idleTimer: ReturnType<typeof setTimeout> | null = null
  private readonly observer: ResizeObserver

  constructor(
    private readonly view: EditorView,
    private readonly session: CollabSession,
    private readonly page: string,
  ) {
    this.layer = document.createElement("div")
    this.layer.className = "collab-carets"
    this.layer.setAttribute("aria-hidden", "true")
    const host = view.dom.parentElement ?? view.dom
    if (getComputedStyle(host).position === "static") host.style.position = "relative"
    host.appendChild(this.layer)
    this.observer = new ResizeObserver(this.schedule)
    this.observer.observe(view.dom)
    window.addEventListener("resize", this.schedule)
    window.addEventListener(LOCATE_EVENT, this.locate as EventListener)
    // Frames pause in a background tab; carets catch up as soon as it's looked at again.
    document.addEventListener("visibilitychange", this.schedule)
    void document.fonts?.ready.then(this.schedule)
  }

  schedule = () => {
    if (!this.frame) this.frame = requestAnimationFrame(this.draw)
  }

  private draw = () => {
    this.frame = 0
    if (!this.view.dom.isConnected) return
    const host = this.layer.parentElement
    if (!host) return
    const origin = host.getBoundingClientRect()
    const seen = new Set<number>()
    const now = Date.now()
    for (const cursor of remoteCursors(this.view.state, this.session, this.page)) {
      let coords: { left: number; top: number; bottom: number }
      try {
        coords = this.view.coordsAtPos(cursor.head, cursor.head < cursor.anchor ? 1 : -1)
      } catch {
        continue
      }
      seen.add(cursor.clientId)
      const user = cursor.state.user
      let caret = this.carets.get(cursor.clientId)
      if (!caret) {
        const element = document.createElement("div")
        element.className = "collab-caret is-new"
        const flag = document.createElement("span")
        flag.className = "collab-caret-flag"
        element.appendChild(flag)
        this.layer.appendChild(element)
        caret = { element, flag, key: "", movedAt: now }
        this.carets.set(cursor.clientId, caret)
        // Let the first position land before transitions start, so a caret doesn't fly in from a corner.
        requestAnimationFrame(() => element.classList.remove("is-new"))
      }
      if (caret.flag.textContent !== user.name) caret.flag.textContent = user.name
      caret.element.style.setProperty("--ink", user.color)
      caret.flag.style.color = labelOn(user.color)
      const x = Math.round(coords.left - origin.left)
      const y = Math.round(coords.top - origin.top)
      const height = Math.max(12, Math.round(coords.bottom - coords.top))
      const key = `${x},${y},${height}`
      if (key !== caret.key) {
        caret.key = key
        caret.movedAt = now
        caret.element.style.transform = `translate(${x}px, ${y}px)`
        caret.element.style.height = `${height}px`
      }
      const typing = cursor.state.typedAt !== null && now - cursor.state.typedAt < FLAG_IDLE_MS
      caret.element.classList.toggle("is-idle", !typing && now - caret.movedAt > FLAG_IDLE_MS)
      caret.element.classList.toggle("is-near-top", y < 22)
    }
    for (const [clientId, caret] of this.carets) {
      if (seen.has(clientId)) continue
      caret.element.remove()
      this.carets.delete(clientId)
    }
    // Check again when the next flag is due to tuck away.
    if (this.idleTimer) clearTimeout(this.idleTimer)
    if (this.carets.size > 0) this.idleTimer = setTimeout(this.schedule, FLAG_IDLE_MS / 2)
  }

  private locate = (event: CustomEvent<{ userId: string }>) => {
    for (const [clientId, caret] of this.carets) {
      const state = this.session.awareness.getStates().get(clientId) as Partial<PresenceState> | undefined
      if (state?.user?.id !== event.detail.userId) continue
      caret.element.scrollIntoView({ block: "center", behavior: "smooth" })
      caret.movedAt = Date.now()
      caret.element.classList.remove("is-idle", "is-called")
      void caret.element.offsetWidth
      caret.element.classList.add("is-called")
    }
  }

  destroy() {
    cancelAnimationFrame(this.frame)
    if (this.idleTimer) clearTimeout(this.idleTimer)
    this.observer.disconnect()
    window.removeEventListener("resize", this.schedule)
    window.removeEventListener(LOCATE_EVENT, this.locate as EventListener)
    document.removeEventListener("visibilitychange", this.schedule)
    this.layer.remove()
  }
}

// Whose writing a Yjs change is: the writers whose clocks moved. Their presence ids are the same.
const authorsOf = (transaction: Y.Transaction): number[] => {
  const authors: number[] = []
  transaction.afterState.forEach((clock, client) => {
    if (clock > (transaction.beforeState.get(client) ?? 0)) authors.push(client)
  })
  return authors
}

type RestorableUndoManager = Y.UndoManager & { restore?: () => void; _observers: unknown }

// Each writer's undo, kept working for as long as the page is open. y-prosemirror's undo plugin
// destroys its UndoManager when its plugin view goes, but keeps it in the plugin's state, and
// ProseMirror rebuilds every plugin's view whenever a plugin is added or removed, as Tiptap's
// EditorContent does when it draws the page. Without this, undo stopped listening the moment the page
// appeared. The listeners go back on when the view comes back, as in Tiptap's own Collaboration
// extension (y-prosemirror issues #102 and #114).
const undoPlugin = () => {
  const plugin = yUndoPlugin()
  const createView = plugin.spec.view
  plugin.spec.view = (view) => {
    const { undoManager } = yUndoPluginKey.getState(view.state) as { undoManager: RestorableUndoManager }
    undoManager.restore?.()
    undoManager.restore = undefined
    const created = createView?.(view)
    return {
      destroy: () => {
        const tracksItself = undoManager.trackedOrigins.has(undoManager)
        const observers = undoManager._observers
        undoManager.restore = () => {
          if (tracksItself) undoManager.trackedOrigins.add(undoManager)
          undoManager.doc.on("afterTransaction", undoManager.afterTransactionHandler)
          undoManager._observers = observers
        }
        created?.destroy?.()
      },
    }
  }
  return plugin
}

const presencePlugin = (session: CollabSession, page: string) => {
  // The writers of the Yjs change being handed to the editor right now. Set just before the editor
  // hears of it, so fresh ink is drawn in the right writer's color even before their caret arrives.
  let landing: number[] = []
  const noteAuthors = (transaction: Y.Transaction) => {
    landing = transaction.local ? [] : authorsOf(transaction)
  }
  const inkOf = () => {
    for (const author of landing) {
      const user = (session.awareness.getStates().get(author) as Partial<PresenceState> | undefined)?.user
      if (user) return user.color
    }
    return null
  }

  return new Plugin<PresencePluginState>({
    key: presenceKey,
    state: {
      init: (_config, state) => ({ ink: [], decorations: DecorationSet.create(state.doc, []), editedAt: 0 }),
      apply: (tr, previous, before, after) => {
        const now = Date.now()
        let ink = previous.ink
        const fromOthers = tr.docChanged && changeIsFromOthers(tr)
        const editedAt = tr.docChanged && !fromOthers ? now : previous.editedAt
        if (tr.docChanged) {
          if (fromOthers && !isFreshWriting(tr)) {
            // The page drawn whole from the room: nothing new to ink, and old ink no longer applies.
            ink = []
          } else if (fromOthers) {
            // y-prosemirror hands others' changes over as a whole new page, so where they landed
            // is worked out by comparing the page before and after.
            const diff = diffOf(before, after)
            if (diff) {
              const shift = diff.endAfter - diff.endBefore
              const move = (pos: number) => (pos <= diff.start ? pos : pos >= diff.endBefore ? pos + shift : diff.start)
              ink = ink.map((drop) => ({ ...drop, from: move(drop.from), to: move(drop.to) }))
              if (diff.endAfter > diff.start) {
                const nearest = remoteCursors(after, session, page)
                  .map((cursor) => ({ cursor, distance: Math.min(Math.abs(cursor.head - diff.endAfter), Math.abs(cursor.head - diff.start)) }))
                  .sort((left, right) => left.distance - right.distance)[0]
                const color = inkOf() ?? (nearest && nearest.distance <= 2 ? nearest.cursor.state.user.color : "var(--collab-ink-default)")
                ink = [...ink, { from: diff.start, to: diff.endAfter, at: now, color }]
              }
            }
          } else {
            ink = ink.map((drop) => ({ ...drop, from: tr.mapping.map(drop.from, 1), to: tr.mapping.map(drop.to, -1) }))
          }
        }
        ink = ink.filter((drop) => now - drop.at < INK_MS && drop.to > drop.from)
        const presenceChanged = tr.getMeta(presenceKey) !== undefined
        if (!tr.docChanged && !presenceChanged && ink === previous.ink) return previous
        return { ink, editedAt, decorations: buildDecorations(after, ink, session, page, now) }
      },
    },
    props: {
      decorations: (state) => presenceKey.getState(state)?.decorations,
    },
    view: (view) => {
      const carets = new CaretLayer(view, session, page)
      let inkTimer: ReturnType<typeof setTimeout> | null = null
      let lastTyped = 0

      const refresh = () => {
        if (view.isDestroyed) return
        view.dispatch(view.state.tr.setMeta(presenceKey, true).setMeta("addToHistory", false))
      }
      // Fresh ink dries a step at a time; nothing is redrawn while nobody's ink is wet, or while
      // this writer is in the middle of composing a character.
      const tendInk = () => {
        inkTimer = null
        if (view.isDestroyed) return
        if ((presenceKey.getState(view.state)?.ink.length ?? 0) === 0) return
        if (!view.composing) refresh()
        inkTimer = setTimeout(tendInk, INK_TICK_MS)
      }
      const onAwareness = ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }) => {
        const mine = session.doc.clientID
        if ([...added, ...updated, ...removed].every((clientId) => clientId === mine)) return
        refresh()
        carets.schedule()
      }
      session.awareness.on("change", onAwareness)
      session.doc.on("beforeObserverCalls", noteAuthors)

      // This writer's own caret, shared as positions in the room's text so they survive others' edits.
      const share = (state: EditorState, typed: boolean) => {
        const ybinding = binding(state)
        const local = session.awareness.getLocalState() as PresenceState | null
        if (!ybinding || !local) return
        const fragment = session.fragment(page)
        const anchor = Y.relativePositionToJSON(absolutePositionToRelativePosition(state.selection.anchor, fragment, ybinding.mapping as never))
        const head = Y.relativePositionToJSON(absolutePositionToRelativePosition(state.selection.head, fragment, ybinding.mapping as never))
        const now = Date.now()
        const typedAt = typed && now - lastTyped > TYPED_EVERY_MS ? now : local.typedAt
        if (typed && typedAt === now) lastTyped = now
        const cursor = local.cursor
        if (
          local.page === page &&
          typedAt === local.typedAt &&
          cursor &&
          JSON.stringify(cursor.anchor) === JSON.stringify(anchor) &&
          JSON.stringify(cursor.head) === JSON.stringify(head)
        ) {
          return
        }
        session.awareness.setLocalState({ ...local, page, cursor: { anchor, head }, typedAt })
      }

      return {
        update: (updated, previousState) => {
          carets.schedule()
          if ((presenceKey.getState(updated.state)?.ink.length ?? 0) > 0 && !inkTimer) inkTimer = setTimeout(tendInk, INK_TICK_MS)
          if (!updated.hasFocus()) return
          const typed = presenceKey.getState(updated.state)?.editedAt !== presenceKey.getState(previousState)?.editedAt
          if (typed || !updated.state.selection.eq(previousState.selection) || (session.awareness.getLocalState() as PresenceState | null)?.page !== page) {
            share(updated.state, typed)
          }
        },
        destroy: () => {
          if (inkTimer) clearTimeout(inkTimer)
          session.awareness.off("change", onAwareness)
          session.doc.off("beforeObserverCalls", noteAuthors)
          carets.destroy()
          // Leaving this page takes this writer's caret with it.
          const local = session.awareness.getLocalState() as PresenceState | null
          if (local?.page === page && local.cursor) session.awareness.setLocalState({ ...local, cursor: null })
        },
      }
    },
  })
}

export const Collaboration = Extension.create<CollabOptions>({
  name: "ascriviaCollaboration",
  // Before the other extensions, so the room's text is in place when they first look.
  priority: 1000,

  addOptions() {
    return { session: null, page: "" }
  },

  addCommands() {
    // Undoing changes the room's text, and y-prosemirror redraws the page from it there and then.
    // The command's own transaction is out of date by then, so it mustn't be sent after it.
    return {
      undo:
        () =>
        ({ tr, state, dispatch }) => {
          tr.setMeta("preventDispatch", true)
          return undoCommand(state, dispatch)
        },
      redo:
        () =>
        ({ tr, state, dispatch }) => {
          tr.setMeta("preventDispatch", true)
          return redoCommand(state, dispatch)
        },
    }
  },

  addKeyboardShortcuts() {
    return {
      "Mod-z": () => this.editor.commands.undo(),
      "Mod-y": () => this.editor.commands.redo(),
      "Shift-Mod-z": () => this.editor.commands.redo(),
    }
  },

  addProseMirrorPlugins() {
    const { session, page } = this.options
    if (!session) return []
    return [ySyncPlugin(session.fragment(page)), undoPlugin(), presencePlugin(session, page)]
  },

  onFocus() {
    this.options.session?.setPage(this.options.page)
  },
})
