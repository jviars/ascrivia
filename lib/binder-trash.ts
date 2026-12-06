// The binder's Trash. Deleting a binder item moves it, with everything in it, out of the tree and into
// the project's settings (binderTrash), so nothing that reads the tree (compile, the reader, sharing,
// publishing, word counts) sees it, while its pages and their history stay in the project. It can be put
// back where it was for BINDER_TRASH_DAYS; after that the next open or save lets it go for good
// (normalizeProject in lib/project-types.ts). The phone app keeps the same rules in lib/project/project_model.dart.

import type { BinderTrashEntry, ProjectSettings, TreeNode } from "./project-types"

export interface BinderState {
  treeStructure: TreeNode[]
  settings: ProjectSettings
}

const DAY = 24 * 60 * 60 * 1000

// The item, the folder it's in (null at the top) and its place there.
const locate = (nodes: TreeNode[], id: string, parent: TreeNode | null = null): { node: TreeNode; parent: TreeNode | null; index: number } | null => {
  for (let index = 0; index < nodes.length; index += 1) {
    const node = nodes[index]
    if (node.id === id) return { node, parent, index }
    const found = node.children?.length ? locate(node.children, id, node) : null
    if (found) return found
  }
  return null
}

const without = (nodes: TreeNode[], id: string): TreeNode[] =>
  nodes.filter((node) => node.id !== id).map((node) => (node.children ? { ...node, children: without(node.children, id) } : node))

const insertAt = (nodes: TreeNode[], parentId: string | null, index: number, item: TreeNode): { nodes: TreeNode[]; placed: boolean } => {
  if (parentId === null) {
    const next = [...nodes]
    next.splice(Math.min(index, next.length), 0, item)
    return { nodes: next, placed: true }
  }
  let placed = false
  const visit = (list: TreeNode[]): TreeNode[] =>
    list.map((node) => {
      if (placed) return node
      if (node.id === parentId && node.type === "folder") {
        const children = [...(node.children ?? [])]
        children.splice(Math.min(index, children.length), 0, item)
        placed = true
        return { ...node, children }
      }
      return node.children ? { ...node, children: visit(node.children) } : node
    })
  const next = visit(nodes)
  return { nodes: next, placed }
}

export const trashOf = (settings: Pick<ProjectSettings, "binderTrash">): BinderTrashEntry[] => settings.binderTrash ?? []

// Days left before an item in the Trash is gone for good, at least 0.
export const daysLeftInTrash = (entry: Pick<BinderTrashEntry, "trashedAt">, days: number, at = Date.now()): number =>
  Math.max(0, Math.ceil((Date.parse(entry.trashedAt) + days * DAY - at) / DAY))

// Moves an item and everything in it to the Trash, newest first. Null if it isn't in the tree.
export function moveToTrash(state: BinderState, id: string, at = new Date()): BinderState | null {
  const found = locate(state.treeStructure, id)
  if (!found) return null
  const entry: BinderTrashEntry = { node: found.node, trashedAt: at.toISOString(), parentId: found.parent?.id ?? null, index: found.index }
  return {
    treeStructure: without(state.treeStructure, id),
    settings: { ...state.settings, binderTrash: [entry, ...trashOf(state.settings)] },
  }
}

// Puts an item back where it was; if its folder is gone too, at the end of the top of the binder.
export function restoreFromTrash(state: BinderState, id: string): BinderState | null {
  const trash = trashOf(state.settings)
  const entry = trash.find((item) => item.node.id === id)
  if (!entry) return null
  let { nodes, placed } = insertAt(state.treeStructure, entry.parentId, entry.index, entry.node)
  if (!placed) ({ nodes, placed } = insertAt(state.treeStructure, null, state.treeStructure.length, entry.node))
  const rest = trash.filter((item) => item !== entry)
  const settings = { ...state.settings }
  if (rest.length > 0) settings.binderTrash = rest
  else delete settings.binderTrash
  return { treeStructure: nodes, settings }
}

// Lets one item go for good; normalizeProject then drops its pages, and the next save their history.
export function deleteFromTrash(settings: ProjectSettings, id: string): ProjectSettings {
  const rest = trashOf(settings).filter((item) => item.node.id !== id)
  const next = { ...settings }
  if (rest.length > 0) next.binderTrash = rest
  else delete next.binderTrash
  return next
}

export function emptyTrash(settings: ProjectSettings): ProjectSettings {
  const next = { ...settings }
  delete next.binderTrash
  return next
}
