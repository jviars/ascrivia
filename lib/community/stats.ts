// Writing stats for badges and profiles, built from a writer's projects.
// Each project's dailyWordHistory only records words added, so deleting text never lowers a total.
// In a project written together, each co-writer's words are kept apart (wordsByWriter): the owner is
// credited with the rest, and each co-writer with their own.
//
// Keepsakes count only words typed in Ascrivia (the writing record's "typed"), never words pasted,
// dropped, restored or imported. Profiles still show every word written.

import { normalizeSectionType } from "../compile-pipeline"
import type { AscriviaProject, TreeNode } from "../project-types"

export interface ProjectWritingStats {
  wordsWritten: number
  days: string[]
  largestChapterWords: number
  // Typed here, for keepsakes.
  typedWords: number
  typedDays: string[]
  typedChapterWords: number
}

const sumHistory = (history: Record<string, number> | undefined): number => {
  if (!history) return 0
  return Object.values(history).reduce((total, words) => total + (Number.isFinite(words) && words > 0 ? words : 0), 0)
}

const isManuscriptNode = (node: TreeNode, project: AscriviaProject): boolean => {
  const sectionType = normalizeSectionType(node)
  if (sectionType === "notes" || sectionType === "research") return false
  return !(node.type === "document" && project.documents[node.id]?.research)
}

const wordsUnder = (node: TreeNode, project: AscriviaProject): number => {
  if (!isManuscriptNode(node, project)) return 0
  if (node.type === "document") return project.documents[node.id]?.wordCount || 0
  return (node.children ?? []).reduce((total, child) => total + wordsUnder(child, project), 0)
}

// The longest chapter: a folder's manuscript words, or a document that stands on its own.
const largestChapter = (nodes: TreeNode[], project: AscriviaProject): number => {
  let largest = 0
  for (const node of nodes) {
    if (!isManuscriptNode(node, project)) continue
    if (node.type === "folder" && node.id === "root") {
      largest = Math.max(largest, largestChapter(node.children ?? [], project))
      continue
    }
    largest = Math.max(largest, wordsUnder(node, project))
    if (node.type === "folder") largest = Math.max(largest, largestChapter(node.children ?? [], project))
  }
  return largest
}

// The words by day one writer is credited with in a project: for its owner, everything but what
// co-writers added; for a co-writer, only their own.
export const writerHistory = (project: AscriviaProject, writer?: { id: string; owns: boolean }): Record<string, number> => {
  const targets = project.settings?.targetsSettings
  const history = targets?.dailyWordHistory ?? {}
  const byWriter = targets?.wordsByWriter
  if (!writer || !byWriter) return writer && !writer.owns ? {} : history
  if (!writer.owns) return { ...(byWriter[writer.id] ?? {}) }
  const own: Record<string, number> = {}
  for (const [day, words] of Object.entries(history)) {
    let others = 0
    for (const [writerId, days] of Object.entries(byWriter)) {
      if (writerId !== writer.id) others += days[day] ?? 0
    }
    const left = words - others
    if (left > 0) own[day] = left
  }
  return own
}

// The words by day one writer typed in a project. Split between co-writers the same way as
// writerHistory, from typedByWriter; projects written together before that was kept credit their
// owner with all of it.
export const writerTypedHistory = (project: AscriviaProject, writer?: { id: string; owns: boolean }): Record<string, number> => {
  const targets = project.settings?.targetsSettings
  const typed: Record<string, number> = {}
  for (const [day, entry] of Object.entries(targets?.writingRecord ?? {})) {
    const words = entry?.typed
    if (Number.isFinite(words) && words > 0) typed[day] = words
  }
  const byWriter = targets?.typedByWriter
  if (!writer) return typed
  if (!writer.owns) return { ...(byWriter?.[writer.id] ?? {}) }
  if (!byWriter) return typed
  const own: Record<string, number> = {}
  for (const [day, words] of Object.entries(typed)) {
    let others = 0
    for (const [writerId, days] of Object.entries(byWriter)) {
      if (writerId !== writer.id) others += days[day] ?? 0
    }
    const left = words - others
    if (left > 0) own[day] = left
  }
  return own
}

// importedWords is what a project already held when it was brought into the account,
// so writing done before Ascrivia counted daily words still counts once.
export const projectWritingStats = (
  project: AscriviaProject,
  importedWords = 0,
  writer?: { id: string; owns: boolean },
): ProjectWritingStats => {
  const history = writerHistory(project, writer)
  const typed = writerTypedHistory(project, writer)
  const owns = !writer || writer.owns
  const largestChapterWords = owns ? largestChapter(project.treeStructure ?? [], project) : 0
  const typedWords = sumHistory(typed)
  return {
    wordsWritten: sumHistory(history) + (owns ? Math.max(0, importedWords) : 0),
    days: Object.entries(history)
      .filter(([, words]) => words > 0)
      .map(([day]) => day),
    largestChapterWords,
    typedWords,
    typedDays: Object.keys(typed),
    // A chapter only counts as far as its words could have been typed here: a pasted-in chapter
    // in a project with little typing doesn't.
    typedChapterWords: Math.min(largestChapterWords, typedWords),
  }
}

export const combineWritingStats = (entries: { project: AscriviaProject; importedWords?: number; writer?: { id: string; owns: boolean } }[]) => {
  let wordsWritten = 0
  let largestChapterWords = 0
  let typedWords = 0
  let typedChapterWords = 0
  const days = new Set<string>()
  const typedDays = new Set<string>()
  for (const entry of entries) {
    const stats = projectWritingStats(entry.project, entry.importedWords, entry.writer)
    wordsWritten += stats.wordsWritten
    largestChapterWords = Math.max(largestChapterWords, stats.largestChapterWords)
    typedWords += stats.typedWords
    typedChapterWords = Math.max(typedChapterWords, stats.typedChapterWords)
    stats.days.forEach((day) => days.add(day))
    stats.typedDays.forEach((day) => typedDays.add(day))
  }
  return { wordsWritten, daysWritten: days.size, largestChapterWords, typedWords, typedDays: typedDays.size, typedChapterWords }
}

// Words a project holds that its history doesn't explain. Recorded once, on import.
export const unexplainedWords = (project: AscriviaProject): number => {
  const current = Object.values(project.documents || {}).reduce((total, document) => total + (document?.wordCount || 0), 0)
  return Math.max(0, current - sumHistory(project.settings?.targetsSettings?.dailyWordHistory))
}
