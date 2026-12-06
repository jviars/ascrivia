// Applying others' changes (a RemoteChange from lib/collab/session.ts) to the writing room's state.
// Pure functions over the previous state, so the writing room can use them in setState updaters and
// never overwrite something newer that arrived in between.

import type { DocumentData, ProjectSettings, StoryEntity } from "../project-types"
import { pageWords } from "./project-doc"
import type { RemoteChange } from "./session"

const EMPTY_PAGE: Omit<DocumentData, "createdAt" | "lastModified"> = {
  content: "",
  synopsis: "",
  notes: "",
  wordTarget: 0,
  comments: [],
  bookmarks: [],
  status: "",
  label: "",
  metadata: {},
  wordCount: 0,
}

export function applyRemoteDocuments(previous: Record<string, DocumentData>, change: RemoteChange): Record<string, DocumentData> {
  if (!change.documents && !change.content) return previous
  const next = { ...previous }
  for (const [id, meta] of change.documents ?? []) {
    if (meta === null) {
      delete next[id]
      continue
    }
    const now = new Date().toISOString()
    const current: DocumentData = id in next ? next[id] : { ...EMPTY_PAGE, createdAt: now, lastModified: now }
    // A page's text only ever arrives as content, below.
    next[id] = { ...current, ...meta, content: current.content, wordCount: current.wordCount }
  }
  for (const [id, { html, base }] of change.content ?? []) {
    const current = id in next ? next[id] : undefined
    // Something newer is already here, from an editor on this page or a change made here.
    if (!current || (base !== undefined && current.content !== base)) continue
    next[id] = { ...current, content: html, wordCount: pageWords(html) }
  }
  return next
}

export function applyRemoteEntities(previous: Record<string, StoryEntity>, change: RemoteChange): Record<string, StoryEntity> {
  if (!change.entities) return previous
  const next = { ...previous }
  for (const [id, entity] of change.entities) {
    if (entity === null) delete next[id]
    else next[id] = entity
  }
  return next
}

export function applyRemoteSettings(previous: ProjectSettings, change: RemoteChange): ProjectSettings {
  if (!change.settings && !change.targets && !change.words) return previous
  const targets = { ...previous.targetsSettings, ...change.targets }
  if (change.words) {
    targets.dailyWordHistory = change.words.dailyWordHistory
    targets.writingRecord = change.words.writingRecord
    if (Object.keys(change.words.wordsByWriter).length > 0) targets.wordsByWriter = change.words.wordsByWriter
    else delete targets.wordsByWriter
    if (Object.keys(change.words.typedByWriter).length > 0) targets.typedByWriter = change.words.typedByWriter
    else delete targets.typedByWriter
  }
  return { ...previous, ...change.settings, targetsSettings: targets }
}
