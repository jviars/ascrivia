// Suggesting, as the editor does it: while a writer suggests, what they type is marked as a suggested
// insertion, and what they delete stays on the page, struck through, as a suggested deletion, until the
// owner accepts or rejects it. lib/suggestions.ts says how a page keeps suggestions as HTML;
// components/collab/suggestions.tsx puts this in the editor.
//
// Tracking runs after each change (appendTransaction), so it catches every way text changes: typing,
// pasting, dropping, autocorrect and dictation alike. Changes that arrive from the writing room or
// from undo are left alone. Splitting or joining paragraphs, and formatting, apply as they are.

import type { Mark, MarkType, Node as ProseMirrorNode, Slice } from "@tiptap/pm/model"
import { TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state"
import { Mapping, type Step } from "@tiptap/pm/transform"

export interface SuggestionAuthor {
  id: string
  name: string
  color: string
}

export interface PendingSuggestion {
  id: string
  authorId: string
  authorName: string
  color: string | null
  at: string | null
  inserted: string
  deleted: string
  // Where it starts on the page, to go to it.
  from: number
}

// Transactions tracking itself makes, and accepting or rejecting, carry this meta so they aren't tracked.
export const SUGGESTION_META = "ascrivia-suggestion"

const typesOf = (state: { schema: EditorState["schema"] }) => ({
  insert: state.schema.marks.suggestionInsert as MarkType | undefined,
  remove: state.schema.marks.suggestionDelete as MarkType | undefined,
})

export const newSuggestionId = () => `sug-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`

// A change this writer made here, as opposed to one from the room, from undo, or the page being loaded.
const isTrackable = (tr: Transaction) => {
  if (!tr.docChanged || tr.getMeta(SUGGESTION_META)) return false
  // Anything y-prosemirror applied (others' writing, undo and redo in a room, the page arriving).
  if (tr.getMeta("y-sync$")) return false
  // Undo and redo outside a room, and content set from outside the editor.
  if (tr.getMeta("history$") || tr.getMeta("preventUpdate") || tr.getMeta("addToHistory") === false) return false
  return true
}

const isReplaceStep = (step: Step) => (step.toJSON() as { stepType?: string }).stepType === "replace"

const sliceHasText = (slice: Slice) => {
  let found = false
  slice.content.descendants((node) => {
    if (found) return false
    if (node.isText && node.text) found = true
    return !found
  })
  return found
}

const markOf = (node: ProseMirrorNode | null | undefined, type: MarkType, authorId: string): Mark | null =>
  node?.marks.find((mark) => mark.type === type && mark.attrs.authorId === authorId) ?? null

// The id of this writer's suggestion of this kind touching [from, to], so going on typing (or deleting)
// grows one suggestion instead of starting another each keystroke.
const neighbouringId = (doc: ProseMirrorNode, from: number, to: number, type: MarkType, authorId: string): { id: string; at: string | null } | null => {
  const before = markOf(doc.resolve(Math.max(0, Math.min(from, doc.content.size))).nodeBefore, type, authorId)
  const after = markOf(doc.resolve(Math.max(0, Math.min(to, doc.content.size))).nodeAfter, type, authorId)
  const found = before ?? after
  return found && typeof found.attrs.id === "string" ? { id: found.attrs.id, at: found.attrs.at ?? null } : null
}

// Text ranges in [from, to] that carry (or lack) a mark, matching `test`.
const textRanges = (doc: ProseMirrorNode, from: number, to: number, test: (node: ProseMirrorNode) => boolean) => {
  const ranges: { from: number; to: number }[] = []
  doc.nodesBetween(from, to, (node, pos) => {
    if (!node.isText) return true
    const start = Math.max(from, pos)
    const end = Math.min(to, pos + node.nodeSize)
    if (end > start && test(node)) {
      const last = ranges[ranges.length - 1]
      if (last && last.to === start) last.to = end
      else ranges.push({ from: start, to: end })
    }
    return false
  })
  return ranges
}

export function trackSuggestions(transactions: readonly Transaction[], oldState: EditorState, newState: EditorState, author: SuggestionAuthor): Transaction | null {
  const types = typesOf(newState)
  if (!types.insert || !types.remove) return null
  const insertType = types.insert
  const removeType = types.remove

  const inserts: { from: number; to: number }[] = []
  const deletes: { at: number; slice: Slice; pairedWith: number; oldFrom: number; oldTo: number; first: boolean }[] = []
  transactions.forEach((tr, index) => {
    if (!isTrackable(tr)) return
    tr.steps.forEach((step, stepIndex) => {
      // Wrapping and lifting (lists, quotes) move structure, not words: they apply as they are. Asked by
      // step type rather than class, which holds even where two copies of ProseMirror are loaded.
      if (!isReplaceStep(step)) return
      const rest = new Mapping([...tr.mapping.maps.slice(stepIndex + 1), ...transactions.slice(index + 1).flatMap((later) => later.mapping.maps)])
      const before = tr.docs[stepIndex]
      step.getMap().forEach((oldStart, oldEnd, newStart, newEnd) => {
        let pairedWith = -1
        if (newEnd > newStart) {
          const from = rest.map(newStart, 1)
          const to = rest.map(newEnd, -1)
          if (to > from) {
            inserts.push({ from, to })
            pairedWith = inserts.length - 1
          }
        }
        if (oldEnd > oldStart) {
          const slice = before.slice(oldStart, oldEnd)
          // Joining two paragraphs deletes no words; it applies.
          if (sliceHasText(slice)) deletes.push({ at: rest.map(newStart, -1), slice, pairedWith, oldFrom: oldStart, oldTo: oldEnd, first: index === 0 && stepIndex === 0 })
        }
      })
    })
  })
  if (inserts.length === 0 && deletes.length === 0) return null

  const tr = newState.tr
  tr.setMeta(SUGGESTION_META, "track")
  const at = new Date().toISOString()
  const markFor = (type: MarkType, id: string, when: string | null) => type.create({ id, authorId: author.id, authorName: author.name, color: author.color, at: when ?? at })

  // What was typed or pasted: this writer's suggested insertion. Typed into struck-through words, it
  // isn't struck through itself.
  const insertIds: string[] = []
  inserts.forEach((range, index) => {
    const near = neighbouringId(tr.doc, range.from, range.to, insertType, author.id)
    const id = near?.id ?? newSuggestionId()
    insertIds[index] = id
    tr.removeMark(range.from, range.to, removeType)
    tr.addMark(range.from, range.to, markFor(insertType, id, near?.at ?? null))
  })

  // What was deleted goes back, struck through, latest position first so earlier ones stay put.
  // Words the writer suggested adding themselves go for good instead.
  let caret: number | null = null
  const ordered = deletes.map((entry, index) => ({ ...entry, index })).sort((left, right) => right.at - left.at)
  for (const entry of ordered) {
    const sizeBefore = tr.doc.content.size
    tr.replace(entry.at, entry.at, entry.slice)
    const added = tr.doc.content.size - sizeBefore
    if (added <= 0) continue
    const from = entry.at
    let to = entry.at + added
    const paired = entry.pairedWith >= 0 ? insertIds[entry.pairedWith] : undefined
    const near = paired ? null : neighbouringId(tr.doc, from, to, removeType, author.id)
    const id = paired ?? near?.id ?? newSuggestionId()
    // Words already struck through keep whoever struck them.
    for (const range of textRanges(tr.doc, from, to, (node) => !node.marks.some((mark) => mark.type === removeType))) {
      tr.addMark(range.from, range.to, markFor(removeType, id, near?.at ?? null))
    }
    // This writer's own suggested words, deleted again, simply go.
    const own = textRanges(tr.doc, from, to, (node) => node.marks.some((mark) => mark.type === insertType && mark.attrs.authorId === author.id))
    for (const range of [...own].reverse()) {
      tr.delete(range.from, range.to)
      to -= range.to - range.from
    }
    if (to < from) to = from
    // Backspace leaves the caret before what it struck through, so the next press strikes the word
    // before; Delete leaves it after.
    if (entry.first && inserts.length === 0 && deletes.length === 1 && oldState.selection.empty) {
      caret = oldState.selection.head >= entry.oldTo ? from : to
    }
  }
  if (caret !== null) tr.setSelection(TextSelection.create(tr.doc, Math.max(0, Math.min(caret, tr.doc.content.size))))
  return tr.docChanged ? tr : null
}

// Every suggestion on the page, in reading order, with what it would add and take out.
export function collectSuggestions(doc: ProseMirrorNode): PendingSuggestion[] {
  const byId = new Map<string, PendingSuggestion>()
  doc.descendants((node, pos) => {
    if (!node.isText) return true
    for (const mark of node.marks) {
      const kind = mark.type.name === "suggestionInsert" ? "inserted" : mark.type.name === "suggestionDelete" ? "deleted" : null
      if (!kind || typeof mark.attrs.id !== "string") continue
      const entry =
        byId.get(mark.attrs.id) ??
        ({ id: mark.attrs.id, authorId: mark.attrs.authorId ?? "", authorName: mark.attrs.authorName || "A writer", color: mark.attrs.color ?? null, at: mark.attrs.at ?? null, inserted: "", deleted: "", from: pos } satisfies PendingSuggestion)
      entry[kind] += node.text ?? ""
      entry.from = Math.min(entry.from, pos)
      byId.set(mark.attrs.id, entry)
    }
    return false
  })
  return Array.from(byId.values()).sort((left, right) => left.from - right.from)
}

// Accepting keeps suggested words and takes out suggested deletions; rejecting does the opposite.
// A paragraph left empty by it goes too.
export function reviewSuggestions(state: EditorState, ids: ReadonlySet<string> | "all", decision: "accept" | "reject"): Transaction | null {
  const types = typesOf(state)
  if (!types.insert || !types.remove) return null
  const unmark: { from: number; to: number; type: MarkType }[] = []
  const remove: { from: number; to: number }[] = []
  state.doc.descendants((node, pos) => {
    if (!node.isText) return true
    for (const mark of node.marks) {
      if (mark.type !== types.insert && mark.type !== types.remove) continue
      if (ids !== "all" && !ids.has(mark.attrs.id)) continue
      const range = { from: pos, to: pos + node.nodeSize }
      if ((decision === "accept") === (mark.type === types.insert)) unmark.push({ ...range, type: mark.type })
      else remove.push(range)
    }
    return false
  })
  if (unmark.length === 0 && remove.length === 0) return null

  const merged: { from: number; to: number }[] = []
  for (const range of [...remove].sort((left, right) => left.from - right.from)) {
    const last = merged[merged.length - 1]
    if (last && range.from <= last.to) last.to = Math.max(last.to, range.to)
    else merged.push({ ...range })
  }
  // Paragraphs whose every word is being taken out.
  const emptied: number[] = []
  state.doc.descendants((node, pos) => {
    if (!node.isTextblock) return true
    const start = pos + 1
    const end = start + node.content.size
    if (node.content.size > 0 && merged.some((range) => range.from <= start && range.to >= end)) emptied.push(pos)
    return false
  })

  const tr = state.tr.setMeta(SUGGESTION_META, "review")
  for (const range of unmark) tr.removeMark(range.from, range.to, range.type)
  for (const range of [...merged].reverse()) tr.delete(range.from, range.to)
  for (const pos of [...emptied].reverse()) {
    const mapped = tr.mapping.map(pos, -1)
    const node = tr.doc.nodeAt(mapped)
    if (node?.isTextblock && node.content.size === 0 && tr.doc.childCount > 1) tr.delete(mapped, mapped + node.nodeSize)
  }
  return tr.docChanged ? tr : null
}

export const countSuggestions = (doc: ProseMirrorNode) => collectSuggestions(doc).length
