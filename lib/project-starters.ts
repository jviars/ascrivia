// Starting shapes for a new project. Each lays out a binder that fits the kind of writing, so the desk
// is ready on the first visit; writers can move or rename anything afterwards.

import { createEmptyProject, type DocumentData, type AscriviaProject, type SectionType, type TreeNode } from "./project-types"

export type StarterKind = "novel" | "stories" | "essays" | "screenplay" | "poems" | "blank"

export interface StarterInfo {
  id: StarterKind
  label: string
  note: string
  tip: string
}

export const STARTERS: StarterInfo[] = [
  { id: "novel", label: "A novel", note: "Parts, chapters and scenes", tip: "Scenes get index cards in Plan, so you can shuffle the story before you commit." },
  { id: "stories", label: "Short stories", note: "One folder per story", tip: "Each story keeps its own pages and word count. Publish them one by one or as a collection." },
  { id: "essays", label: "Essays or memoir", note: "Pieces, plus research", tip: "Keep links and quotes in Research; they sit in the margin while you write." },
  { id: "screenplay", label: "A screenplay", note: "Acts and scenes", tip: "Acts become columns of index cards in Plan." },
  { id: "poems", label: "Poems", note: "A loose collection", tip: "Fragments is a safe place for lines that don’t have a home yet." },
  { id: "blank", label: "Just exploring", note: "A blank page, nothing more", tip: "No structure, no pressure. You can turn it into anything later." },
]

interface Shape {
  label: string
  sectionType: SectionType
  // Folders have children (possibly none); documents don't.
  children?: Shape[]
}

const doc = (label: string, sectionType: SectionType = "scene"): Shape => ({ label, sectionType })
const folder = (label: string, children: Shape[], sectionType: SectionType = "chapter"): Shape => ({ label, sectionType, children })

const SHAPES: Record<StarterKind, (name: string) => Shape[]> = {
  novel: () => [
    folder("Manuscript", [folder("Part One", [folder("Chapter 1", [doc("Scene 1")])])]),
    folder("Notes", [doc("Ideas", "notes")], "notes"),
    folder("Research", [], "research"),
  ],
  stories: () => [
    folder("Manuscript", [folder("Story one", [doc("Opening")]), folder("Story two", [doc("Opening")])]),
    folder("Ideas drawer", [doc("Ideas", "notes")], "notes"),
  ],
  essays: () => [
    folder("Manuscript", [doc("First essay")]),
    folder("Research", [doc("Sources", "research"), doc("Quotes", "research")], "research"),
  ],
  screenplay: () => [
    folder("Manuscript", [folder("Act One", [doc("Opening image")]), folder("Act Two", []), folder("Act Three", [])]),
    folder("Characters and places", [doc("Notes", "notes")], "notes"),
  ],
  poems: () => [folder("Manuscript", [doc("Untitled poem")]), folder("Fragments", [doc("Lines", "notes")], "notes")],
  blank: () => [doc("A blank page")],
}

const firstDocument = (nodes: TreeNode[]): TreeNode | null => {
  for (const node of nodes) {
    if (node.type === "document") return node
    const found = node.children ? firstDocument(node.children) : null
    if (found) return found
  }
  return null
}

// A project laid out for the kind of writing. Documents copy the defaults a new project gets, so
// status, metadata and targets all behave as usual.
export function buildStarterProject(kind: StarterKind, name: string): AscriviaProject {
  const base = createEmptyProject(name)
  const template = Object.values(base.documents)[0] as DocumentData | undefined
  const root = base.treeStructure[0]
  const sceneTemplateId = firstDocument(base.treeStructure)?.metadataTemplateId ?? null
  const now = new Date().toISOString()
  const documents: Record<string, DocumentData> = {}
  let counter = 0
  const nextId = (prefix: string) => `${prefix}-${Date.now()}-${(counter += 1)}-${Math.random().toString(36).slice(2, 6)}`

  const build = (shape: Shape): TreeNode => {
    if (shape.children) {
      return {
        id: nextId("folder"),
        label: shape.label,
        type: "folder",
        sectionType: shape.sectionType,
        includeInCompile: shape.sectionType === "chapter",
        children: shape.children.map(build),
      }
    }
    const id = nextId("doc")
    if (template) {
      documents[id] = {
        ...template,
        metadata: { ...template.metadata },
        comments: [],
        bookmarks: [],
        createdAt: now,
        lastModified: now,
      }
    }
    return {
      id,
      label: shape.label,
      type: "document",
      sectionType: shape.sectionType,
      includeInCompile: shape.sectionType === "scene",
      metadataTemplateId: shape.sectionType === "scene" ? sceneTemplateId : null,
    }
  }

  const children = SHAPES[kind](name).map(build)
  return {
    ...base,
    treeStructure: root ? [{ ...root, label: name || root.label, children }] : children,
    documents,
  }
}
