// What the desk shows about a project: where the writer left off, in their own words.

import type { AscriviaProject, TreeNode } from "./project-types"

export interface LeftOff {
  documentId: string
  documentTitle: string
  // The folder the document sits in, such as a chapter or a part.
  parentTitle: string | null
  // The last few lines written, cut at a word so it never starts mid-word.
  closingLines: string
  wordCount: number
  wordTarget: number
  lastModified: string
}

const ENTITIES: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&nbsp;": " " }

export const plainText = (html: string): string =>
  html
    .replace(/<\/(p|h[1-6]|li|blockquote)>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (entity) => ENTITIES[entity] ?? entity)
    .replace(/\s+/g, " ")
    .trim()

// Notes, research, and front or back matter aren't the story; the desk only offers manuscript pages.
const OFF_MANUSCRIPT = new Set(["notes", "research", "front-matter", "back-matter"])

interface Placed {
  node: TreeNode
  parent: TreeNode | null
}

function manuscriptDocuments(nodes: TreeNode[], parent: TreeNode | null = null, into = new Map<string, Placed>()): Map<string, Placed> {
  for (const node of nodes) {
    if (node.sectionType && OFF_MANUSCRIPT.has(node.sectionType)) continue
    if (node.type === "document") into.set(node.id, { node, parent })
    if (node.children) manuscriptDocuments(node.children, node, into)
  }
  return into
}

const CLOSING_LENGTH = 200

export function closingLinesOf(text: string, length = CLOSING_LENGTH): string {
  if (text.length <= length) return text
  const tail = text.slice(-length)
  // Start at a sentence if one begins early enough, otherwise at the next word.
  const sentence = tail.search(/[.!?…]["”’)]?\s+[A-Z“"‘(]/)
  if (sentence >= 0 && sentence < length * 0.6) return tail.slice(tail.indexOf(" ", sentence) + 1)
  const space = tail.indexOf(" ")
  return `…${tail.slice(space + 1)}`
}

// The document written in most recently that has any text, with the words it ends on.
export function whereYouLeftOff(project: AscriviaProject): LeftOff | null {
  const placed = manuscriptDocuments(project.treeStructure)
  let best: { id: string; modified: string } | null = null
  for (const [id, document] of Object.entries(project.documents)) {
    if (!placed.has(id) || document.research || !document.content || plainText(document.content).length === 0) continue
    if (!best || document.lastModified > best.modified) best = { id, modified: document.lastModified }
  }
  if (!best) return null
  const document = project.documents[best.id]
  const located = placed.get(best.id)
  if (!located) return null
  return {
    documentId: best.id,
    documentTitle: located.node.label,
    parentTitle: located.parent?.label ?? null,
    closingLines: closingLinesOf(plainText(document.content)),
    wordCount: document.wordCount,
    wordTarget: document.wordTarget,
    lastModified: document.lastModified,
  }
}
