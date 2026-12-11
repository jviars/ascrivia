// What the editor keeps on this device: a copy of changes that couldn't reach the writer's account
// yet, with any snapshots taken meanwhile. (How it tells a project changed is lib/project-fingerprint.ts.)

import type { PageSnapshot, AscriviaProject } from "./project-types"
import { extractEmbeddedSnapshots, normalizeProject } from "./project-types"

export interface DraftWriteResult {
  ok: boolean
  error?: string
}

const storage = (): Storage | null => {
  if (typeof window === "undefined") return null
  try {
    return window.localStorage
  } catch {
    return null
  }
}

const isProjectShape = (value: unknown): value is AscriviaProject => {
  if (!value || typeof value !== "object") return false
  const project = value as Partial<AscriviaProject>
  return Boolean(project.metadata && Array.isArray(project.treeStructure) && project.documents)
}

// Snapshots go back inside their pages the way projects used to carry them, so a copy or a backup file
// holds them, and older copies and files read the same.
export const withEmbeddedSnapshots = (project: AscriviaProject, snapshots: PageSnapshot[]): AscriviaProject => {
  if (snapshots.length === 0) return project
  const documents: Record<string, unknown> = { ...project.documents }
  for (const { documentId, snapshot } of snapshots) {
    const document = documents[documentId] as Record<string, unknown> | undefined
    if (!document) continue
    const list = Array.isArray(document.snapshots) ? (document.snapshots as unknown[]) : []
    documents[documentId] = { ...document, snapshots: [...list, snapshot] }
  }
  return { ...project, documents } as AscriviaProject
}

export interface StoredDraft {
  project: AscriviaProject
  snapshots: PageSnapshot[]
}

// A project read from a copy or a file: the project, and the snapshots it carried inside its pages.
export const readStoredDraft = (value: unknown): StoredDraft | null => {
  if (!isProjectShape(value)) return null
  return { project: normalizeProject(value), snapshots: extractEmbeddedSnapshots(value) }
}

const parseDraft = (raw: string | null): StoredDraft | null => {
  if (!raw) return null
  try {
    return readStoredDraft(JSON.parse(raw) as unknown)
  } catch {
    return null
  }
}

/* ---------- unsynced copies ----------------------------------------------
   Projects live in the writer's account. When a save can't reach it, the
   editor keeps the unsaved version here, keyed by the account's project id,
   and offers it back the next time that project opens. */

const UNSYNCED_PREFIX = "ascrivia-unsynced:"

export const writeUnsyncedCopy = (projectId: string, project: AscriviaProject, snapshots: PageSnapshot[] = []): DraftWriteResult => {
  const store = storage()
  if (!store) return { ok: false, error: "This browser cannot keep a copy of your changes." }
  const key = `${UNSYNCED_PREFIX}${encodeURIComponent(projectId)}`
  const payload = JSON.stringify(withEmbeddedSnapshots(normalizeProject(project), snapshots))
  try {
    store.setItem(key, payload)
    if (store.getItem(key) !== payload) return { ok: false, error: "The copy kept on this device does not match this project." }
    return { ok: true }
  } catch (error) {
    const name = error instanceof DOMException ? error.name : ""
    if (name === "QuotaExceededError") {
      return { ok: false, error: "This browser is out of storage space. Download a backup before you keep writing." }
    }
    return { ok: false, error: error instanceof Error ? error.message : "Could not keep a copy of your changes." }
  }
}

export const readUnsyncedCopy = (projectId: string): StoredDraft | null => {
  const store = storage()
  if (!store) return null
  return parseDraft(store.getItem(`${UNSYNCED_PREFIX}${encodeURIComponent(projectId)}`))
}

export const clearUnsyncedCopy = (projectId: string) => {
  storage()?.removeItem(`${UNSYNCED_PREFIX}${encodeURIComponent(projectId)}`)
}
