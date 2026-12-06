import type { TreeNode } from "./project-types"

export interface CorkboardAncestor {
  id: string
  label: string
}

export interface CorkboardContext {
  parentId: string
  parentLabel: string
  parent: TreeNode
  cards: TreeNode[]
  ancestors: CorkboardAncestor[]
}

export const findTreeNode = (nodes: TreeNode[], id: string): TreeNode | null => {
  for (const node of nodes) {
    if (node.id === id) return node
    if (node.children?.length) {
      const nested = findTreeNode(node.children, id)
      if (nested) return nested
    }
  }
  return null
}

export const findParentId = (nodes: TreeNode[], id: string): string | null => {
  let foundParent: string | null | undefined

  const walk = (items: TreeNode[], parentId: string | null): boolean => {
    for (const node of items) {
      if (node.id === id) {
        foundParent = parentId
        return true
      }
      if (node.children?.length && walk(node.children, node.id)) {
        return true
      }
    }
    return false
  }

  walk(nodes, null)
  return foundParent === undefined ? null : foundParent
}

const collectAncestors = (nodes: TreeNode[], id: string): CorkboardAncestor[] => {
  const chain: CorkboardAncestor[] = []

  const walk = (items: TreeNode[], trail: CorkboardAncestor[]): boolean => {
    for (const node of items) {
      const nextTrail = [...trail, { id: node.id, label: node.label }]
      if (node.id === id) {
        chain.push(...trail)
        return true
      }
      if (node.children?.length && walk(node.children, nextTrail)) {
        return true
      }
    }
    return false
  }

  walk(nodes, [])
  return chain
}

const getRootFolder = (nodes: TreeNode[]): TreeNode | null => {
  return nodes.find((node) => node.type === "folder" && node.id === "root") ?? nodes.find((node) => node.type === "folder") ?? nodes[0] ?? null
}

export const getCorkboardContext = (nodes: TreeNode[], selectedId: string | null): CorkboardContext | null => {
  const root = getRootFolder(nodes)
  if (!root) return null

  if (!selectedId || selectedId === root.id) {
    return {
      parentId: root.id,
      parentLabel: root.label,
      parent: root,
      cards: root.children ?? [],
      ancestors: [],
    }
  }

  const selected = findTreeNode(nodes, selectedId)
  if (!selected) {
    return {
      parentId: root.id,
      parentLabel: root.label,
      parent: root,
      cards: root.children ?? [],
      ancestors: [],
    }
  }

  if (selected.type === "folder") {
    return {
      parentId: selected.id,
      parentLabel: selected.label,
      parent: selected,
      cards: selected.children ?? [],
      ancestors: collectAncestors(nodes, selected.id),
    }
  }

  const parentId = findParentId(nodes, selected.id) ?? root.id
  const parent = findTreeNode(nodes, parentId) ?? root
  return {
    parentId: parent.id,
    parentLabel: parent.label,
    parent,
    cards: parent.children ?? [],
    ancestors: collectAncestors(nodes, parent.id),
  }
}

export const reorderSiblingNodes = (
  nodes: TreeNode[],
  parentId: string,
  activeId: string,
  overId: string,
): TreeNode[] => {
  if (activeId === overId) return nodes

  const reorderList = (children: TreeNode[]): TreeNode[] => {
    const oldIndex = children.findIndex((child) => child.id === activeId)
    const newIndex = children.findIndex((child) => child.id === overId)
    if (oldIndex < 0 || newIndex < 0) return children
    const next = [...children]
    const [moved] = next.splice(oldIndex, 1)
    next.splice(newIndex, 0, moved)
    return next
  }

  const walk = (items: TreeNode[]): TreeNode[] => {
    return items.map((node) => {
      if (node.id === parentId && node.children) {
        return { ...node, children: reorderList(node.children) }
      }
      if (node.children?.length) {
        return { ...node, children: walk(node.children) }
      }
      return node
    })
  }

  const parentIsListed = nodes.some((node) => node.id === parentId)
  if (!parentIsListed && nodes.some((node) => node.id === activeId) && nodes.some((node) => node.id === overId)) {
    return reorderList(nodes)
  }

  return walk(nodes)
}

export const insertNodesUnderParent = (nodes: TreeNode[], parentId: string | null, newNodes: TreeNode[]): TreeNode[] => {
  if (newNodes.length === 0) return nodes

  if (parentId === null) {
    return [...nodes, ...newNodes]
  }

  return nodes.map((node) => {
    if (node.id === parentId && node.type === "folder") {
      return {
        ...node,
        children: [...(node.children ?? []), ...newNodes],
      }
    }
    if (node.children?.length) {
      return {
        ...node,
        children: insertNodesUnderParent(node.children, parentId, newNodes),
      }
    }
    return node
  })
}

export const findPreferredImportParentId = (nodes: TreeNode[], selectedId: string | null): string | null => {
  const root = getRootFolder(nodes)
  if (!root) return null

  if (selectedId) {
    const selected = findTreeNode(nodes, selectedId)
    if (selected?.type === "folder") return selected.id
    const parentId = findParentId(nodes, selectedId)
    if (parentId) return parentId
  }

  const manuscript = (root.children ?? []).find(
    (node) => node.type === "folder" && node.label.trim().toLowerCase() === "manuscript",
  )
  return manuscript?.id ?? root.id
}

export interface BinderDocumentOption {
  id: string
  title: string
}

export const listBinderDocuments = (nodes: TreeNode[]): BinderDocumentOption[] => {
  const documents: BinderDocumentOption[] = []

  const visit = (items: TreeNode[]) => {
    for (const node of items) {
      if (node.type === "document") {
        documents.push({
          id: node.id,
          title: node.label.trim() || "Untitled Document",
        })
      }
      if (node.children?.length) {
        visit(node.children)
      }
    }
  }

  visit(nodes)
  return documents
}

export const pickAlternateDocumentId = (nodes: TreeNode[], currentId: string | null): string | null => {
  const documents = listBinderDocuments(nodes)
  if (documents.length === 0) return null
  const other = documents.find((entry) => entry.id !== currentId)
  return other?.id ?? currentId ?? documents[0]?.id ?? null
}
