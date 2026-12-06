import type { Collection, DocumentData, SectionType, StoryEntity, TreeNode } from "./project-types"
import { htmlToPlainText } from "./snapshot-utils"
import { listStoryEntities } from "./story-bible"

export type ProjectSearchScope = "all" | "manuscript" | "notes" | "research" | "bible" | "comments"

export type ProjectSearchKind = "document" | "folder" | "entity" | "collection"

export type ProjectSearchField =
  | "title"
  | "content"
  | "synopsis"
  | "notes"
  | "keywords"
  | "label"
  | "status"
  | "research"
  | "comment"
  | "entity"
  | "collection"

export interface ProjectSearchHit {
  id: string
  kind: ProjectSearchKind
  field: ProjectSearchField
  title: string
  snippet: string
  documentId?: string
  folderId?: string
  entityId?: string
  collectionId?: string
  commentId?: string
  sectionType?: SectionType
}

export const PROJECT_SEARCH_SCOPES: { id: ProjectSearchScope; label: string }[] = [
  { id: "all", label: "All" },
  { id: "manuscript", label: "Manuscript" },
  { id: "notes", label: "Notes" },
  { id: "research", label: "Research" },
  { id: "bible", label: "Story Bible" },
  { id: "comments", label: "Comments" },
]

export const PROJECT_SEARCH_FIELD_LABELS: Record<ProjectSearchField, string> = {
  title: "Title",
  content: "Manuscript",
  synopsis: "Synopsis",
  notes: "Notes",
  keywords: "Keywords",
  label: "Label",
  status: "Status",
  research: "Research",
  comment: "Comment",
  entity: "Story Bible",
  collection: "Collection",
}

const FIELD_RANK: Record<ProjectSearchField, number> = {
  title: 0,
  entity: 1,
  collection: 2,
  content: 3,
  synopsis: 4,
  notes: 5,
  comment: 6,
  keywords: 7,
  research: 8,
  label: 9,
  status: 10,
}

const MANUSCRIPT_SECTIONS = new Set<SectionType>(["front-matter", "chapter", "scene", "back-matter"])

export const isProjectSearchShortcut = (event: KeyboardEvent): boolean => {
  return (event.metaKey || event.ctrlKey) && event.shiftKey && !event.altKey && event.key.toLowerCase() === "f"
}

export const documentBucketForSection = (sectionType: SectionType | undefined): "manuscript" | "notes" | "research" => {
  if (sectionType === "notes") return "notes"
  if (sectionType === "research") return "research"
  return "manuscript"
}

const collapseWhitespace = (value: string): string => value.replace(/\s+/g, " ").trim()

export const makeSearchSnippet = (text: string, index: number, needleLength: number, radius = 46): string => {
  const start = Math.max(0, index - radius)
  const end = Math.min(text.length, index + needleLength + radius)
  let snippet = collapseWhitespace(text.slice(start, end))
  if (!snippet) return ""
  if (start > 0) snippet = `…${snippet}`
  if (end < text.length) snippet = `${snippet}…`
  return snippet
}

const firstIndex = (haystack: string, needle: string): number => haystack.toLowerCase().indexOf(needle)

const pushHit = (
  hits: ProjectSearchHit[],
  hit: Omit<ProjectSearchHit, "id" | "snippet"> & { text: string; index: number; needleLength: number },
) => {
  hits.push({
    id: [hit.kind, hit.documentId ?? hit.folderId ?? hit.entityId ?? hit.collectionId, hit.field, hit.commentId ?? ""]
      .filter(Boolean)
      .join(":"),
    kind: hit.kind,
    field: hit.field,
    title: hit.title,
    snippet: makeSearchSnippet(hit.text, hit.index, hit.needleLength) || hit.title,
    documentId: hit.documentId,
    folderId: hit.folderId,
    entityId: hit.entityId,
    collectionId: hit.collectionId,
    commentId: hit.commentId,
    sectionType: hit.sectionType,
  })
}

const consider = (
  hits: ProjectSearchHit[],
  text: string | undefined,
  needle: string,
  meta: Omit<ProjectSearchHit, "id" | "snippet">,
) => {
  const haystack = collapseWhitespace(text || "")
  if (!haystack) return
  const index = firstIndex(haystack, needle)
  if (index < 0) return
  pushHit(hits, { ...meta, text: haystack, index, needleLength: needle.length })
}

const walkTree = (nodes: TreeNode[], visit: (node: TreeNode) => void) => {
  for (const node of nodes) {
    visit(node)
    if (node.children?.length) walkTree(node.children, visit)
  }
}

const includeDocumentScope = (scope: ProjectSearchScope, sectionType: SectionType | undefined): boolean => {
  if (scope === "all") return true
  const bucket = documentBucketForSection(sectionType)
  return scope === bucket
}

export const searchProject = (
  query: string,
  source: {
    tree: TreeNode[]
    documents: Record<string, DocumentData>
    entities: Record<string, StoryEntity>
    collections?: Collection[]
  },
  options?: { scope?: ProjectSearchScope; limit?: number },
): ProjectSearchHit[] => {
  const needle = query.trim().toLowerCase()
  if (!needle) return []

  const scope = options?.scope ?? "all"
  const limit = options?.limit ?? 40
  const hits: ProjectSearchHit[] = []

  if (scope === "all" || scope === "manuscript" || scope === "notes" || scope === "research") {
    walkTree(source.tree, (node) => {
      if (node.type === "folder") {
        if (scope !== "all" && scope !== "manuscript") return
        consider(hits, node.label, needle, {
          kind: "folder",
          field: "title",
          title: node.label,
          folderId: node.id,
          sectionType: node.sectionType,
        })
        return
      }

      if (!includeDocumentScope(scope, node.sectionType)) return

      const document = source.documents[node.id]
      consider(hits, node.label, needle, {
        kind: "document",
        field: "title",
        title: node.label,
        documentId: node.id,
        sectionType: node.sectionType,
      })
      if (!document) return

      consider(hits, htmlToPlainText(document.content || ""), needle, {
        kind: "document",
        field: "content",
        title: node.label,
        documentId: node.id,
        sectionType: node.sectionType,
      })
      consider(hits, document.synopsis, needle, {
        kind: "document",
        field: "synopsis",
        title: node.label,
        documentId: node.id,
        sectionType: node.sectionType,
      })
      consider(hits, document.notes, needle, {
        kind: "document",
        field: "notes",
        title: node.label,
        documentId: node.id,
        sectionType: node.sectionType,
      })
      consider(hits, document.keywords, needle, {
        kind: "document",
        field: "keywords",
        title: node.label,
        documentId: node.id,
        sectionType: node.sectionType,
      })
      consider(hits, document.label, needle, {
        kind: "document",
        field: "label",
        title: node.label,
        documentId: node.id,
        sectionType: node.sectionType,
      })
      consider(hits, document.status, needle, {
        kind: "document",
        field: "status",
        title: node.label,
        documentId: node.id,
        sectionType: node.sectionType,
      })
      consider(
        hits,
        [document.research?.indexedText, document.research?.sourceName, document.research?.sourceUrl].filter(Boolean).join(" "),
        needle,
        {
          kind: "document",
          field: "research",
          title: node.label,
          documentId: node.id,
          sectionType: node.sectionType,
        },
      )
    })
  }

  if (scope === "all" || scope === "comments") {
    walkTree(source.tree, (node) => {
      if (node.type !== "document") return
      const comments = source.documents[node.id]?.comments ?? []
      for (const comment of comments) {
        consider(hits, [comment.text, comment.quote].filter(Boolean).join(" "), needle, {
          kind: "document",
          field: "comment",
          title: node.label,
          documentId: node.id,
          commentId: comment.id,
          sectionType: node.sectionType,
        })
      }
    })
  }

  if (scope === "all" || scope === "bible") {
    for (const entity of listStoryEntities(source.entities)) {
      const text = [entity.name, ...entity.aliases, entity.summary, entity.notes].join(" ")
      consider(hits, text, needle, {
        kind: "entity",
        field: "entity",
        title: entity.name,
        entityId: entity.id,
      })
    }
  }

  if (scope === "all") {
    for (const collection of source.collections ?? []) {
      consider(hits, [collection.name, collection.search?.query].filter(Boolean).join(" "), needle, {
        kind: "collection",
        field: "collection",
        title: collection.name,
        collectionId: collection.id,
      })
    }
  }

  hits.sort((left, right) => {
    const rank = FIELD_RANK[left.field] - FIELD_RANK[right.field]
    if (rank !== 0) return rank
    return left.title.localeCompare(right.title)
  })

  return hits.slice(0, limit)
}
