// How a project lives in a writing room's Yjs document. Each page's text is a ProseMirror fragment
// ("text:<documentId>"). Everything else is one map of small JSON entries: a synopsis, a status,
// one character in the story bible, one comment. So two writers changing different things never
// overwrite each other; changing the same thing at once, the later change wins.
//
// Words added each day are kept per writer and per sitting ("words" entries), so everyone's words
// add up instead of replacing each other, and each writer is credited with their own.

import type { Schema } from "@tiptap/pm/model"
import * as Y from "yjs"
import {
  normalizeProject,
  type Collection,
  type DocumentBookmark,
  type DocumentComment,
  type DocumentData,
  type ProjectSettings,
  type AscriviaProject,
  type StoryEntity,
  type TargetsSettings,
  type TreeNode,
  type WritingDay,
} from "../project-types"
import { fragmentToHtml, writeHtmlToFragment } from "./schema"

export const PROJECT_MAP = "project"
export const TEXT_PREFIX = "text:"
export const textKey = (documentId: string) => `${TEXT_PREFIX}${documentId}`

// Separates the parts of an entry's key. Ids never contain it.
const SEP = "\u001f"
export const BASE_WRITER = "base"

// bookDesign, drafts, suggestOnly, publishPath and submissionPackage are missing until a writer first
// designs the book, freezes a draft, asks a co-writer to suggest, or chooses where the book is going.
export const SHARED_SETTINGS = [
  "snapshotSettings",
  "metadataFields",
  "metadataTemplates",
  "compilePresets",
  "defaultCompilePresetId",
  "bookDesign",
  "drafts",
  "suggestOnly",
  "publishPath",
  "submissionPackage",
  "binderTrash",
] as const
export type SharedSetting = (typeof SHARED_SETTINGS)[number]

// A page's details, each its own entry. Its text is the fragment, and its word count follows from
// the text. lastModified is sent at most once a minute while someone types (lib/collab/session.ts).
export const DOCUMENT_FIELDS = [
  "createdAt",
  "lastModified",
  "synopsis",
  "notes",
  "wordTarget",
  "research",
  "status",
  "label",
  "keywords",
  "metadata",
] as const
export type DocumentField = (typeof DOCUMENT_FIELDS)[number]

// Lists on a page whose items have ids, kept item by item. A page's snapshots aren't among them: they're
// kept apart from the project in the account (lib/cloud/project-storage.ts), and each writer adds their
// own there. Rooms from before that may still hold "snapshot" entries; nothing reads them, and the next
// saved copy written into the room clears them.
export const DOCUMENT_LISTS = { comment: "comments", bookmark: "bookmarks" } as const
export type DocumentListKind = keyof typeof DOCUMENT_LISTS
type ListItem = DocumentComment | DocumentBookmark

export interface WordTally {
  words: number
  typed: number
  broughtIn: number
  sessions: number
  minutes: number
}

export type Targets = Pick<TargetsSettings, "sessionWordTarget" | "projectWordTarget" | "defaultDocumentWordTarget" | "deadline">

/* ---------- keys ------------------------------------------------------------------------------ */

export const keys = {
  name: "name",
  createdAt: "createdAt",
  version: "version",
  tree: "tree",
  collections: "collections",
  targets: "targets",
  setting: (name: SharedSetting) => `setting${SEP}${name}`,
  entity: (id: string) => `entity${SEP}${id}`,
  field: (documentId: string, field: DocumentField) => `doc${SEP}${documentId}${SEP}${field}`,
  item: (kind: DocumentListKind, documentId: string, id: string) => `${kind}${SEP}${documentId}${SEP}${id}`,
  words: (day: string, writerId: string, sitting: string) => `words${SEP}${day}${SEP}${writerId}${SEP}${sitting}`,
}

export type ParsedKey =
  | { kind: "name" | "createdAt" | "version" | "tree" | "collections" | "targets" }
  | { kind: "setting"; name: SharedSetting }
  | { kind: "entity"; id: string }
  | { kind: "field"; documentId: string; field: DocumentField }
  | { kind: "item"; list: DocumentListKind; documentId: string; id: string }
  | { kind: "words"; day: string; writerId: string; sitting: string }

export const parseKey = (key: string): ParsedKey | null => {
  const parts = key.split(SEP)
  switch (parts[0]) {
    case "name":
    case "createdAt":
    case "version":
    case "tree":
    case "collections":
    case "targets":
      return parts.length === 1 ? { kind: parts[0] } : null
    case "setting":
      return (SHARED_SETTINGS as readonly string[]).includes(parts[1]) ? { kind: "setting", name: parts[1] as SharedSetting } : null
    case "entity":
      return parts.length === 2 ? { kind: "entity", id: parts[1] } : null
    case "doc":
      return parts.length === 3 && (DOCUMENT_FIELDS as readonly string[]).includes(parts[2])
        ? { kind: "field", documentId: parts[1], field: parts[2] as DocumentField }
        : null
    case "comment":
    case "bookmark":
      return parts.length === 3 ? { kind: "item", list: parts[0], documentId: parts[1], id: parts[2] } : null
    case "words":
      return parts.length === 4 ? { kind: "words", day: parts[1], writerId: parts[2], sitting: parts[3] } : null
    default:
      return null
  }
}

/* ---------- a project as entries -------------------------------------------------------------- */

export const targetsOf = (targets: TargetsSettings): Targets => ({
  sessionWordTarget: targets.sessionWordTarget,
  projectWordTarget: targets.projectWordTarget,
  defaultDocumentWordTarget: targets.defaultDocumentWordTarget,
  ...(targets.deadline ? { deadline: targets.deadline } : {}),
})

export const documentEntries = (documentId: string, document: DocumentData, into = new Map<string, unknown>()) => {
  for (const field of DOCUMENT_FIELDS) {
    const value = document[field]
    if (value !== undefined) into.set(keys.field(documentId, field), value)
  }
  for (const [kind, list] of Object.entries(DOCUMENT_LISTS) as [DocumentListKind, keyof DocumentData][]) {
    for (const item of (document[list] as ListItem[] | undefined) ?? []) into.set(keys.item(kind, documentId, item.id), item)
  }
  return into
}

// Everything but the pages' text and the word tallies.
export const projectEntries = (project: AscriviaProject): Map<string, unknown> => {
  const entries = new Map<string, unknown>([
    [keys.name, project.metadata.name],
    [keys.createdAt, project.metadata.createdAt],
    [keys.version, project.metadata.version],
    [keys.tree, project.treeStructure],
    [keys.collections, project.collections],
    [keys.targets, targetsOf(project.settings.targetsSettings)],
  ])
  for (const name of SHARED_SETTINGS) {
    const value = project.settings[name]
    if (value !== undefined) entries.set(keys.setting(name), value)
  }
  for (const [id, entity] of Object.entries(project.entities)) entries.set(keys.entity(id), entity)
  for (const [id, document] of Object.entries(project.documents)) documentEntries(id, document, entries)
  return entries
}

const emptyTally = (): WordTally => ({ words: 0, typed: 0, broughtIn: 0, sessions: 0, minutes: 0 })

// The tallies a saved project brings into a room: what each co-writer is already credited with, and
// the rest of each day under "base", which belongs to whoever owns the project.
export const baseWordEntries = (targets: TargetsSettings): Map<string, WordTally> => {
  const entries = new Map<string, WordTally>()
  const credited = new Map<string, number>()
  const typedCredited = new Map<string, number>()
  const writers = new Set([...Object.keys(targets.wordsByWriter ?? {}), ...Object.keys(targets.typedByWriter ?? {})])
  for (const writerId of writers) {
    const words = targets.wordsByWriter?.[writerId] ?? {}
    const typed = targets.typedByWriter?.[writerId] ?? {}
    for (const day of new Set([...Object.keys(words), ...Object.keys(typed)])) {
      entries.set(keys.words(day, writerId, BASE_WRITER), { ...emptyTally(), words: words[day] ?? 0, typed: typed[day] ?? 0 })
      credited.set(day, (credited.get(day) ?? 0) + (words[day] ?? 0))
      typedCredited.set(day, (typedCredited.get(day) ?? 0) + (typed[day] ?? 0))
    }
  }
  const days = new Set([...Object.keys(targets.dailyWordHistory), ...Object.keys(targets.writingRecord ?? {})])
  for (const day of days) {
    const record: WritingDay | undefined = targets.writingRecord?.[day]
    entries.set(keys.words(day, BASE_WRITER, BASE_WRITER), {
      words: Math.max(0, (targets.dailyWordHistory[day] ?? 0) - (credited.get(day) ?? 0)),
      typed: Math.max(0, (record?.typed ?? 0) - (typedCredited.get(day) ?? 0)),
      broughtIn: record?.broughtIn ?? 0,
      sessions: record?.sessions ?? 0,
      minutes: record?.minutes ?? 0,
    })
  }
  return entries
}

export interface WordTotals {
  dailyWordHistory: Record<string, number>
  writingRecord: Record<string, WritingDay>
  wordsByWriter: Record<string, Record<string, number>>
  typedByWriter: Record<string, Record<string, number>>
}

// Adds up every writer's tallies into the project's daily history and writing record.
export const totalWords = (tallies: Iterable<[ParsedKey & { kind: "words" }, WordTally]>): WordTotals => {
  const dailyWordHistory: Record<string, number> = {}
  const writingRecord: Record<string, WritingDay> = {}
  const wordsByWriter: Record<string, Record<string, number>> = {}
  const typedByWriter: Record<string, Record<string, number>> = {}
  for (const [key, tally] of tallies) {
    if (tally.words > 0) dailyWordHistory[key.day] = (dailyWordHistory[key.day] ?? 0) + tally.words
    if (tally.typed || tally.broughtIn || tally.sessions || tally.minutes) {
      const day = (writingRecord[key.day] ??= { typed: 0, broughtIn: 0, sessions: 0, minutes: 0 })
      day.typed += tally.typed
      day.broughtIn += tally.broughtIn
      day.sessions += tally.sessions
      day.minutes += tally.minutes
    }
    if (key.writerId !== BASE_WRITER && tally.words > 0) {
      const days = (wordsByWriter[key.writerId] ??= {})
      days[key.day] = (days[key.day] ?? 0) + tally.words
    }
    if (key.writerId !== BASE_WRITER && tally.typed > 0) {
      const days = (typedByWriter[key.writerId] ??= {})
      days[key.day] = (days[key.day] ?? 0) + tally.typed
    }
  }
  return { dailyWordHistory, writingRecord, wordsByWriter, typedByWriter }
}

export const wordTalliesIn = (map: Y.Map<unknown>) => {
  const tallies: [ParsedKey & { kind: "words" }, WordTally][] = []
  map.forEach((value, key) => {
    const parsed = parseKey(key)
    if (parsed?.kind === "words" && value && typeof value === "object") tallies.push([parsed, value as WordTally])
  })
  return tallies
}

/* ---------- writing and reading a whole project ----------------------------------------------- */

const sameJson = (left: unknown, right: unknown) => left === right || JSON.stringify(left) === JSON.stringify(right)

// Makes the room's document hold this project: its entries, its word tallies and every page.
// Fills an empty room, and brings an out-of-date one up to the saved copy, changing only what
// differs. Pass the origin the change should carry.
export const writeProject = (doc: Y.Doc, project: AscriviaProject, schema: Schema, origin?: unknown) => {
  const map = doc.getMap<unknown>(PROJECT_MAP)
  const wanted = projectEntries(project)
  for (const [key, tally] of baseWordEntries(project.settings.targetsSettings)) wanted.set(key, tally)

  doc.transact(() => {
    for (const key of Array.from(map.keys())) {
      if (!wanted.has(key)) map.delete(key)
    }
    for (const [key, value] of wanted) {
      if (!map.has(key) || !sameJson(map.get(key), value)) map.set(key, value)
    }
    for (const [id, document] of Object.entries(project.documents)) {
      writeHtmlToFragment(doc, doc.getXmlFragment(textKey(id)), document.content || "", schema)
    }
    // Pages that are gone are emptied; Yjs can't remove a top-level fragment.
    for (const name of Array.from(doc.share.keys())) {
      if (!name.startsWith(TEXT_PREFIX) || project.documents[name.slice(TEXT_PREFIX.length)]) continue
      const fragment = doc.getXmlFragment(name)
      if (fragment.length > 0) fragment.delete(0, fragment.length)
    }
  }, origin)
}

export interface LocalSettings {
  theme: string
  fontSize: string
}

const countWords = (html: string) =>
  html
    .replace(/<[^>]*>/g, " ")
    .split(/\s+/)
    .filter(Boolean).length

export const pageWords = countWords

// Gathers a page's details and lists from the entries.
export const readDocumentMeta = (map: Y.Map<unknown>, documentId: string): Partial<DocumentData> | null => {
  if (!map.has(keys.field(documentId, "createdAt"))) return null
  const meta: Record<string, unknown> = {}
  for (const field of DOCUMENT_FIELDS) {
    const value = map.get(keys.field(documentId, field))
    if (value !== undefined) meta[field] = value
  }
  const lists: Record<DocumentListKind, ListItem[]> = { comment: [], bookmark: [] }
  const prefixes = (Object.keys(DOCUMENT_LISTS) as DocumentListKind[]).map((kind) => [kind, `${kind}${SEP}${documentId}${SEP}`] as const)
  map.forEach((value, key) => {
    for (const [kind, prefix] of prefixes) {
      if (key.startsWith(prefix) && value && typeof value === "object") lists[kind].push(value as ListItem)
    }
  })
  const byTime = (left: ListItem, right: ListItem) =>
    left.createdAt === right.createdAt ? left.id.localeCompare(right.id) : left.createdAt.localeCompare(right.createdAt)
  for (const [kind, list] of Object.entries(DOCUMENT_LISTS) as [DocumentListKind, string][]) meta[list] = lists[kind].sort(byTime)
  return meta as Partial<DocumentData>
}

// The room's document as a project. `local` is the writer's own light or dark mode and type size,
// which a room doesn't share.
export const readProject = (doc: Y.Doc, schema: Schema, local: LocalSettings): AscriviaProject => {
  const map = doc.getMap<unknown>(PROJECT_MAP)
  const now = new Date().toISOString()
  const documentIds = new Set<string>()
  const entities: Record<string, StoryEntity> = {}
  map.forEach((value, key) => {
    const parsed = parseKey(key)
    if (parsed?.kind === "field" && parsed.field === "createdAt") documentIds.add(parsed.documentId)
    if (parsed?.kind === "entity") entities[parsed.id] = value as StoryEntity
  })

  const documents: Record<string, DocumentData> = {}
  for (const id of documentIds) {
    const content = fragmentToHtml(doc.getXmlFragment(textKey(id)), schema)
    const meta = readDocumentMeta(map, id) as DocumentData
    documents[id] = { ...meta, content, wordCount: countWords(content), lastModified: meta.lastModified ?? now }
  }

  const totals = totalWords(wordTalliesIn(map))
  const targets = (map.get(keys.targets) as Targets | undefined) ?? undefined
  const settings: Partial<ProjectSettings> = { theme: local.theme, fontSize: local.fontSize }
  for (const name of SHARED_SETTINGS) {
    const value = map.get(keys.setting(name))
    if (value !== undefined) (settings as Record<string, unknown>)[name] = value
  }
  settings.targetsSettings = {
    ...(targets as Targets),
    dailyWordHistory: totals.dailyWordHistory,
    writingRecord: totals.writingRecord,
    wordsByWriter: totals.wordsByWriter,
    typedByWriter: totals.typedByWriter,
  }

  return normalizeProject({
    metadata: {
      name: map.get(keys.name),
      version: map.get(keys.version),
      createdAt: map.get(keys.createdAt),
      lastModified: now,
    },
    settings,
    treeStructure: (map.get(keys.tree) as TreeNode[] | undefined) ?? [],
    documents,
    entities,
    collections: (map.get(keys.collections) as Collection[] | undefined) ?? [],
  })
}

// The update that would make the room hold this project, worked out on a copy so the room's own
// document only changes if the room takes it. Starts from `current` (what this browser has synced),
// or from nothing for an empty room.
export const loadUpdate = (project: AscriviaProject, schema: Schema, current?: Y.Doc): Uint8Array => {
  const scratch = new Y.Doc()
  if (current) Y.applyUpdate(scratch, Y.encodeStateAsUpdate(current))
  writeProject(scratch, project, schema)
  const update = Y.encodeStateAsUpdate(scratch, current ? Y.encodeStateVector(current) : undefined)
  scratch.destroy()
  return update
}
