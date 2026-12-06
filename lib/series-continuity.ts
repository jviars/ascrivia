// Continuity across a series (Plus): plain rules on the writer's own device, no AI. For each fact on a
// series bible sheet ("Eyes: green"), it finds the sentences, in every book, that name the character
// (or place, or item) and the thing the fact is about ("eyes"), and sets apart the ones that don't say
// the same ("her grey eyes"), for the writer to read. It also counts where each sheet appears, and finds
// books that keep their own sheet under a series sheet's name.

import type { StoryEntity } from "./project-types"

export interface ContinuityBook {
  id: string
  name: string
  chapters: { id: string; title: string; text: string }[]
  // The book's own story bible.
  entities: Record<string, StoryEntity>
}

export interface ContinuitySentence {
  bookId: string
  bookName: string
  chapterId: string
  chapterTitle: string
  sentence: string
}

export interface FactCheck {
  entityId: string
  entityName: string
  label: string
  value: string
  // Sentences that name both and say the same, and the ones to read again.
  agreeing: number
  toCheck: ContinuitySentence[]
}

export interface ContinuityReport {
  facts: FactCheck[]
  appearances: { entityId: string; name: string; books: { bookId: string; bookName: string; mentions: number }[] }[]
  // A book's own sheet with a series sheet's name, and how they differ.
  duplicates: { entityId: string; name: string; bookId: string; bookName: string; differences: string[] }[]
}

const TO_CHECK_KEPT = 25

// Words that say nothing about a fact's value.
const QUIET = new Set(["the", "and", "with", "from", "into", "that", "this", "very", "dark", "light", "pale", "deep", "bright", "her", "his", "their", "its", "was", "were", "has", "had"])

const escapeForPattern = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

const wordPattern = (words: string[]) => {
  const alternatives = words.map((word) => word.trim()).filter((word) => word.length > 1).map(escapeForPattern)
  return alternatives.length > 0 ? new RegExp(`(?<![\\p{L}\\p{N}])(?:${alternatives.join("|")})(?![\\p{L}\\p{N}])`, "giu") : null
}

// The words a fact's label points to in prose: "Eye colour" → eye, eyes, colour, colours.
const labelWords = (label: string) => {
  const words = label
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length >= 3 && !QUIET.has(word))
  return Array.from(new Set(words.flatMap((word) => (word.endsWith("s") ? [word, word.slice(0, -1)] : [word, `${word}s`]))))
}

// The words a fact's value is made of: "green" → green; "16 March 1842" → 16, march, 1842.
const valueWords = (value: string) =>
  value
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => (/^\d+$/.test(word) ? true : word.length >= 3 && !QUIET.has(word)))

export const splitSentences = (text: string): string[] =>
  text
    .split(/(?<=[.!?…])["”’)\]]*\s+|\n+/u)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length > 0)

const namesOf = (entity: StoryEntity) => [entity.name, ...entity.aliases].filter((name) => name.trim().length > 1)

const differencesBetween = (series: StoryEntity, own: StoryEntity): string[] => {
  const differences: string[] = []
  if (series.type !== own.type) differences.push(`kind: ${series.type} in the series, ${own.type} here`)
  if (series.summary.trim() && own.summary.trim() && series.summary.trim() !== own.summary.trim()) differences.push("a different summary")
  const ownFacts = new Map((own.facts ?? []).map((fact) => [fact.label.trim().toLowerCase(), fact.value.trim()]))
  for (const fact of series.facts ?? []) {
    const theirs = ownFacts.get(fact.label.trim().toLowerCase())
    if (theirs !== undefined && theirs.toLowerCase() !== fact.value.trim().toLowerCase()) differences.push(`${fact.label}: ${fact.value} in the series, ${theirs} here`)
  }
  return differences
}

export function checkSeriesContinuity(seriesEntities: Record<string, StoryEntity>, books: ContinuityBook[]): ContinuityReport {
  const sheets = Object.values(seriesEntities).sort((left, right) => left.name.localeCompare(right.name))
  const sentences = books.flatMap((book) =>
    book.chapters.flatMap((chapter) =>
      splitSentences(chapter.text).map((sentence) => ({ bookId: book.id, bookName: book.name, chapterId: chapter.id, chapterTitle: chapter.title, sentence })),
    ),
  )

  const facts: FactCheck[] = []
  const appearances: ContinuityReport["appearances"] = []
  for (const entity of sheets) {
    const names = wordPattern(namesOf(entity))
    if (!names) continue
    const naming = sentences.filter((entry) => {
      names.lastIndex = 0
      return names.test(entry.sentence)
    })

    const counts = new Map<string, number>()
    for (const entry of naming) counts.set(entry.bookId, (counts.get(entry.bookId) ?? 0) + 1)
    appearances.push({
      entityId: entity.id,
      name: entity.name,
      books: books.map((book) => ({ bookId: book.id, bookName: book.name, mentions: counts.get(book.id) ?? 0 })),
    })

    for (const fact of entity.facts ?? []) {
      const about = wordPattern(labelWords(fact.label))
      const says = valueWords(fact.value)
      if (!about || says.length === 0) continue
      const saysPattern = wordPattern(says)
      let agreeing = 0
      const toCheck: ContinuitySentence[] = []
      for (const entry of naming) {
        about.lastIndex = 0
        if (!about.test(entry.sentence)) continue
        if (saysPattern) saysPattern.lastIndex = 0
        if (saysPattern?.test(entry.sentence)) agreeing += 1
        else if (toCheck.length < TO_CHECK_KEPT) toCheck.push(entry)
      }
      facts.push({ entityId: entity.id, entityName: entity.name, label: fact.label, value: fact.value, agreeing, toCheck })
    }
  }

  const duplicates: ContinuityReport["duplicates"] = []
  for (const book of books) {
    for (const own of Object.values(book.entities)) {
      if (seriesEntities[own.id]) continue
      const ownNames = new Set(namesOf(own).map((name) => name.toLowerCase()))
      const match = sheets.find((entity) => namesOf(entity).some((name) => ownNames.has(name.toLowerCase())))
      if (match) duplicates.push({ entityId: match.id, name: match.name, bookId: book.id, bookName: book.name, differences: differencesBetween(match, own) })
    }
  }

  return { facts, appearances, duplicates }
}
