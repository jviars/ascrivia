// How the editor and Ascrivia's server tell what changed in a project, and agree on what a save
// stored without sending the project back. Both sides run this same code over the same JSON, so a
// project fingerprints the same in the browser and on the server.

import type { DocumentData, AscriviaProject } from "./project-types"

// Object keys in sorted order, so a value fingerprints the same however it was stored: Postgres
// jsonb, where account projects live, doesn't keep the order keys were written in.
const sortKeys = (_key: string, value: unknown) =>
  value && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value as Record<string, unknown>).sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0)))
    : value

// JSON with sorted keys. Fields that are undefined drop out, as they do on the way to the server.
export const canonicalJson = (value: unknown): string => JSON.stringify(value, sortKeys) ?? "null"

// A 64-bit hash of some text as 16 hex digits: two 32-bit lanes mixed the way cyrb53 mixes them. Not
// for secrets; for telling whether a page changed, where two different pages sharing a hash would
// leave one unsaved, so 32 bits isn't enough.
export const hashText = (text: string): string => {
  let first = 0xdeadbeef
  let second = 0x41c6ce57
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index)
    first = Math.imul(first ^ code, 2654435761)
    second = Math.imul(second ^ code, 1597334677)
  }
  first = Math.imul(first ^ (first >>> 16), 2246822507) ^ Math.imul(second ^ (second >>> 13), 3266489909)
  second = Math.imul(second ^ (second >>> 16), 2246822507) ^ Math.imul(first ^ (first >>> 13), 3266489909)
  return (first >>> 0).toString(16).padStart(8, "0") + (second >>> 0).toString(16).padStart(8, "0")
}

// Everything in a project but its pages, as saving writes it to the project's own record. The time
// it was last saved is left out: it changes on every save without the project changing.
export const shellJson = (project: Pick<AscriviaProject, "metadata" | "settings" | "treeStructure" | "entities" | "collections">): string => {
  const { lastModified: _lastModified, ...metadata } = project.metadata
  return canonicalJson({
    metadata,
    settings: project.settings,
    treeStructure: project.treeStructure,
    entities: project.entities,
    collections: project.collections,
  })
}

export const documentJson = (document: DocumentData): string => canonicalJson(document)

export const documentHash = (document: DocumentData): string => hashText(documentJson(document))

// One line that stands for a whole saved project: its shell and each page's hash.
export const projectFingerprint = (shell: string, documentHashes: Record<string, string>): string =>
  hashText(
    `${shell}\n${Object.keys(documentHashes)
      .sort()
      .map((id) => `${id}:${documentHashes[id]}`)
      .join("\n")}`,
  )

// What the editor keeps to know what it last saved: the shell and each page, as JSON.
export interface ProjectState {
  shell: string
  documents: Map<string, string>
}

export const projectState = (project: AscriviaProject): ProjectState => ({
  shell: shellJson(project),
  documents: new Map(Object.entries(project.documents).map(([id, document]) => [id, documentJson(document)])),
})

export const sameProjectState = (left: ProjectState | null, right: ProjectState | null): boolean => {
  if (!left || !right) return left === right
  if (left.shell !== right.shell || left.documents.size !== right.documents.size) return false
  for (const [id, json] of left.documents) {
    if (right.documents.get(id) !== json) return false
  }
  return true
}

// The pages that are new or changed since `saved`.
export const changedDocumentIds = (current: ProjectState, saved: ProjectState | null): string[] =>
  Array.from(current.documents.keys()).filter((id) => saved?.documents.get(id) !== current.documents.get(id))

// A whole project as one string, for telling whether two copies hold the same thing.
export const fingerprintProject = (project: AscriviaProject): string => {
  const state = projectState(project)
  return `${state.shell}\n${Array.from(state.documents.keys())
    .sort()
    .map((id) => `${id}:${state.documents.get(id)}`)
    .join("\n")}`
}

// The fingerprint a save of this state should come back with.
export const stateFingerprint = (state: ProjectState): string =>
  projectFingerprint(state.shell, Object.fromEntries(Array.from(state.documents, ([id, json]) => [id, hashText(json)])))
