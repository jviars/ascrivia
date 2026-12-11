// What friends and readers see of a manuscript. Notes and research are removed before the book is
// built, whatever the project's compile presets say, and a share can be narrowed to chosen chapters.

import { normalizeSectionType } from "../compile-pipeline"
import type { AscriviaProject, TreeNode } from "../project-types"
import { buildReaderBook, READER_COVER_ID, type ReaderBook, type ReaderChapter } from "../reader-book"

export interface ShareableChapter {
  id: string
  title: string
  wordCount: number
}

const isPrivateNode = (node: TreeNode, project: AscriviaProject): boolean => {
  const sectionType = normalizeSectionType(node)
  if (sectionType === "notes" || sectionType === "research") return true
  return node.type === "document" && Boolean(project.documents[node.id]?.research)
}

const prunePrivateNodes = (nodes: TreeNode[], project: AscriviaProject): TreeNode[] => {
  return nodes
    .filter((node) => !isPrivateNode(node, project))
    .map((node) => (node.children ? { ...node, children: prunePrivateNodes(node.children, project) } : node))
}

export const buildShareBook = (project: AscriviaProject, chapterIds: string[] | null): ReaderBook => {
  const pruned: AscriviaProject = { ...project, treeStructure: prunePrivateNodes(project.treeStructure, project) }
  const book = buildReaderBook(pruned)
  if (!chapterIds) return book
  const allowed = new Set(chapterIds)
  return {
    ...book,
    chapters: book.chapters.filter((chapter) => chapter.id === READER_COVER_ID || allowed.has(chapter.id)),
  }
}

export const listShareableChapters = (project: AscriviaProject): ShareableChapter[] => {
  return buildShareBook(project, null)
    .chapters.filter((chapter) => chapter.kind === "chapter")
    .map((chapter) => ({ id: chapter.id, title: chapter.title, wordCount: chapter.wordCount }))
}

// A published excerpt keeps the cover and the first `count` chapters.
export const takeExcerpt = (chapters: ReaderChapter[], count: number): ReaderChapter[] => {
  const cover = chapters.filter((chapter) => chapter.kind === "cover")
  const body = chapters.filter((chapter) => chapter.kind === "chapter").slice(0, Math.max(1, count))
  return [...cover, ...body]
}

export const countBookWords = (chapters: ReaderChapter[]): number => {
  return chapters.reduce((total, chapter) => total + (chapter.kind === "chapter" ? chapter.wordCount : 0), 0)
}
