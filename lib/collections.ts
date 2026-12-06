import { findTreeNode, listBinderDocuments, type BinderDocumentOption } from "./binder-utils"
import type { Collection, DocumentData, TreeNode } from "./project-types"

export const COLLECTION_CORKBOARD_PREFIX = "collection:"

export const collectionCorkboardParentId = (collectionId: string) =>
  `${COLLECTION_CORKBOARD_PREFIX}${collectionId}`

export const isCollectionCorkboardParentId = (id: string) =>
  id.startsWith(COLLECTION_CORKBOARD_PREFIX)

const nowIso = () => new Date().toISOString()

const nextCollectionId = () => `collection-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`

const stripHtml = (value: string): string =>
  value
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim()

export const matchesCollectionQuery = (
  title: string,
  document: DocumentData | undefined,
  query: string,
): boolean => {
  const needle = query.trim().toLowerCase()
  if (!needle) return true
  if (title.toLowerCase().includes(needle)) return true
  if (!document) return false

  const haystacks = [
    stripHtml(document.content || ""),
    document.synopsis,
    document.notes,
    document.keywords,
    document.status,
    document.label,
    document.research?.indexedText,
    document.research?.sourceName,
    document.research?.sourceUrl,
  ]

  return haystacks.some((value) => (value || "").toLowerCase().includes(needle))
}

export const resolveCollectionItems = (
  collection: Collection,
  tree: TreeNode[],
  documents: Record<string, DocumentData>,
): BinderDocumentOption[] => {
  const all = listBinderDocuments(tree)

  if (collection.kind === "search") {
    const query = collection.search?.query ?? ""
    return all.filter((entry) => matchesCollectionQuery(entry.title, documents[entry.id], query))
  }

  const byId = new Map(all.map((entry) => [entry.id, entry]))
  return collection.documentIds.map((id) => byId.get(id)).filter((entry): entry is BinderDocumentOption => Boolean(entry))
}

export const createManualCollection = (name: string, documentIds: string[] = []): Collection => {
  const timestamp = nowIso()
  return {
    id: nextCollectionId(),
    name: name.trim() || "Collection",
    kind: "manual",
    documentIds: [...new Set(documentIds)],
    createdAt: timestamp,
    updatedAt: timestamp,
  }
}

export const createSearchCollection = (name: string, query: string): Collection => {
  const timestamp = nowIso()
  const trimmedQuery = query.trim()
  return {
    id: nextCollectionId(),
    name: name.trim() || (trimmedQuery ? `Search: ${trimmedQuery}` : "Search"),
    kind: "search",
    documentIds: [],
    search: { query: trimmedQuery },
    createdAt: timestamp,
    updatedAt: timestamp,
  }
}

export const renameCollection = (collection: Collection, name: string): Collection => {
  const nextName = name.trim()
  if (!nextName || nextName === collection.name) return collection
  return { ...collection, name: nextName, updatedAt: nowIso() }
}

export const addDocumentToCollection = (collection: Collection, documentId: string): Collection => {
  if (collection.kind !== "manual" || collection.documentIds.includes(documentId)) return collection
  return {
    ...collection,
    documentIds: [...collection.documentIds, documentId],
    updatedAt: nowIso(),
  }
}

export const removeDocumentFromCollection = (collection: Collection, documentId: string): Collection => {
  if (collection.kind !== "manual" || !collection.documentIds.includes(documentId)) return collection
  return {
    ...collection,
    documentIds: collection.documentIds.filter((id) => id !== documentId),
    updatedAt: nowIso(),
  }
}

export const reorderCollectionDocuments = (collection: Collection, activeId: string, overId: string): Collection => {
  if (collection.kind !== "manual") return collection
  const from = collection.documentIds.indexOf(activeId)
  const to = collection.documentIds.indexOf(overId)
  if (from < 0 || to < 0 || from === to) return collection
  const nextIds = [...collection.documentIds]
  const [moved] = nextIds.splice(from, 1)
  nextIds.splice(to, 0, moved)
  return {
    ...collection,
    documentIds: nextIds,
    updatedAt: nowIso(),
  }
}

export const upsertCollection = (collections: Collection[], next: Collection): Collection[] => {
  const index = collections.findIndex((entry) => entry.id === next.id)
  if (index < 0) return [...collections, next]
  const copy = [...collections]
  copy[index] = next
  return copy
}

export const nextCollectionName = (collections: Collection[]): string => {
  const count = collections.filter((entry) => entry.kind === "manual").length + 1
  return `Collection ${count}`
}

export const buildCollectionCorkboardTree = (
  collection: Collection,
  items: BinderDocumentOption[],
  tree: TreeNode[],
): TreeNode[] => {
  const children: TreeNode[] = items.map((item) => {
    const existing = findTreeNode(tree, item.id)
    return {
      id: item.id,
      label: existing?.label ?? item.title,
      type: "document",
      sectionType: existing?.sectionType ?? "scene",
      includeInCompile: existing?.includeInCompile ?? true,
      metadataTemplateId: existing?.metadataTemplateId ?? null,
    }
  })

  return [
    {
      id: collectionCorkboardParentId(collection.id),
      label: collection.name,
      type: "folder",
      sectionType: "chapter",
      includeInCompile: false,
      children,
    },
  ]
}
