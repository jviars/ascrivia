// How a finished book looks: its chapter openings, scene breaks, first lines and paragraphs, and the
// pages before and after the story (title page, copyright, dedication, epigraph, contents, also by,
// about the author). One design serves the print-ready PDF (lib/book-typeset.ts) and the EPUB
// (lib/compile-epub.ts), and it's kept in the project's settings, so it travels with the project and
// its backups.

export type ChapterStyle = "classic" | "modern" | "ornate" | "simple"
export type ChapterNumbering = "words" | "numerals" | "none"
export type OrnamentId = "asterisks" | "fleuron" | "dinkus" | "rule" | "diamond" | "space"
export type ParagraphStyle = "indented" | "spaced"

export interface BookDesign {
  // Off: books lay out as they always have (a plain print interior, a plain EPUB).
  enabled: boolean
  // The name on the title page, the copyright line and the running heads. Empty: the writer's own name.
  author: string
  subtitle: string
  chapterStyle: ChapterStyle
  chapterNumbering: ChapterNumbering
  ornament: OrnamentId
  dropCaps: boolean
  // The first words of a chapter in small capitals.
  leadIn: boolean
  paragraphs: ParagraphStyle
  justify: boolean
  // The author's name over left-hand pages and the title over right-hand ones.
  runningHeads: boolean
  // Print only: each chapter opens on a right-hand page, leaving a blank page before it when needed.
  chaptersOnRight: boolean
  // Scene titles from the binder, printed above each scene. Novels usually leave them out.
  sceneTitles: boolean
  // Curly quotes, em dashes for "--" and an ellipsis for "...", as typeset books print them.
  smartPunctuation: boolean
  front: {
    titlePage: boolean
    publisher: string
    copyright: boolean
    // Empty: this year.
    copyrightYear: string
    // Empty: the author.
    copyrightHolder: string
    isbnPrint: string
    isbnEbook: string
    edition: string
    // Extra lines for the copyright page: credits, a disclaimer, permissions.
    copyrightNotes: string
    dedication: string
    epigraph: string
    epigraphSource: string
    contents: boolean
  }
  back: {
    acknowledgments: string
    aboutAuthor: string
    // Other books by the author, one per line.
    alsoBy: string
  }
}

export const CHAPTER_STYLE_OPTIONS: { id: ChapterStyle; label: string; hint: string }[] = [
  { id: "classic", label: "Classic", hint: "A small-capital chapter line over the title, centered" },
  { id: "modern", label: "Modern", hint: "A large number and the title, set to the left" },
  { id: "ornate", label: "Ornate", hint: "The title between two ornaments" },
  { id: "simple", label: "Simple", hint: "Just the title, centered" },
]

export const CHAPTER_NUMBERING_OPTIONS: { id: ChapterNumbering; label: string }[] = [
  { id: "words", label: "Chapter One" },
  { id: "numerals", label: "Chapter 1" },
  { id: "none", label: "No numbers" },
]

export const ORNAMENT_OPTIONS: { id: OrnamentId; label: string }[] = [
  { id: "fleuron", label: "Fleuron" },
  { id: "asterisks", label: "Three asterisks" },
  { id: "dinkus", label: "Asterism" },
  { id: "diamond", label: "Diamonds" },
  { id: "rule", label: "Short rule" },
  { id: "space", label: "A blank line" },
]

export const DEFAULT_BOOK_DESIGN: BookDesign = {
  enabled: true,
  author: "",
  subtitle: "",
  chapterStyle: "classic",
  chapterNumbering: "words",
  ornament: "fleuron",
  dropCaps: true,
  leadIn: true,
  paragraphs: "indented",
  justify: true,
  runningHeads: true,
  chaptersOnRight: true,
  sceneTitles: false,
  smartPunctuation: true,
  front: {
    titlePage: true,
    publisher: "",
    copyright: true,
    copyrightYear: "",
    copyrightHolder: "",
    isbnPrint: "",
    isbnEbook: "",
    edition: "",
    copyrightNotes: "",
    dedication: "",
    epigraph: "",
    epigraphSource: "",
    contents: true,
  },
  back: {
    acknowledgments: "",
    aboutAuthor: "",
    alsoBy: "",
  },
}

// Long enough for any real dedication or biography, short enough that a project can't be padded.
const SHORT_TEXT = 200
const LONG_TEXT = 4000

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)

const text = (value: unknown, fallback: string, max = SHORT_TEXT) => (typeof value === "string" ? value.slice(0, max) : fallback)
const flag = (value: unknown, fallback: boolean) => (typeof value === "boolean" ? value : fallback)
const oneOf = <T extends string>(value: unknown, options: readonly T[], fallback: T): T => (options.includes(value as T) ? (value as T) : fallback)

const CHAPTER_STYLES = CHAPTER_STYLE_OPTIONS.map((option) => option.id)
const NUMBERINGS = CHAPTER_NUMBERING_OPTIONS.map((option) => option.id)
const ORNAMENTS = ORNAMENT_OPTIONS.map((option) => option.id)

// A design as it arrives from a project, a backup or an older version, with anything missing or
// wrong replaced by the default. Undefined stays undefined: the project hasn't been designed yet.
export function normalizeBookDesign(value: unknown): BookDesign | undefined {
  if (!isRecord(value)) return undefined
  const d = DEFAULT_BOOK_DESIGN
  const front = isRecord(value.front) ? value.front : {}
  const back = isRecord(value.back) ? value.back : {}
  return {
    enabled: flag(value.enabled, d.enabled),
    author: text(value.author, d.author),
    subtitle: text(value.subtitle, d.subtitle),
    chapterStyle: oneOf(value.chapterStyle, CHAPTER_STYLES, d.chapterStyle),
    chapterNumbering: oneOf(value.chapterNumbering, NUMBERINGS, d.chapterNumbering),
    ornament: oneOf(value.ornament, ORNAMENTS, d.ornament),
    dropCaps: flag(value.dropCaps, d.dropCaps),
    leadIn: flag(value.leadIn, d.leadIn),
    paragraphs: oneOf(value.paragraphs, ["indented", "spaced"] as const, d.paragraphs),
    justify: flag(value.justify, d.justify),
    runningHeads: flag(value.runningHeads, d.runningHeads),
    chaptersOnRight: flag(value.chaptersOnRight, d.chaptersOnRight),
    sceneTitles: flag(value.sceneTitles, d.sceneTitles),
    smartPunctuation: flag(value.smartPunctuation, d.smartPunctuation),
    front: {
      titlePage: flag(front.titlePage, d.front.titlePage),
      publisher: text(front.publisher, d.front.publisher),
      copyright: flag(front.copyright, d.front.copyright),
      copyrightYear: text(front.copyrightYear, d.front.copyrightYear, 20),
      copyrightHolder: text(front.copyrightHolder, d.front.copyrightHolder),
      isbnPrint: text(front.isbnPrint, d.front.isbnPrint, 40),
      isbnEbook: text(front.isbnEbook, d.front.isbnEbook, 40),
      edition: text(front.edition, d.front.edition),
      copyrightNotes: text(front.copyrightNotes, d.front.copyrightNotes, LONG_TEXT),
      dedication: text(front.dedication, d.front.dedication, LONG_TEXT),
      epigraph: text(front.epigraph, d.front.epigraph, LONG_TEXT),
      epigraphSource: text(front.epigraphSource, d.front.epigraphSource),
      contents: flag(front.contents, d.front.contents),
    },
    back: {
      acknowledgments: text(back.acknowledgments, d.back.acknowledgments, LONG_TEXT),
      aboutAuthor: text(back.aboutAuthor, d.back.aboutAuthor, LONG_TEXT),
      alsoBy: text(back.alsoBy, d.back.alsoBy, LONG_TEXT),
    },
  }
}

export const cloneBookDesign = (design: BookDesign): BookDesign => ({ ...design, front: { ...design.front }, back: { ...design.back } })

/* ---------- words the layouts share ------------------------------------- */

const ONES = ["Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"]
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"]

// "Twenty-One", up to 999; numerals past that.
export const numberInWords = (value: number): string => {
  if (!Number.isInteger(value) || value < 0 || value > 999) return String(value)
  if (value < 20) return ONES[value]
  if (value < 100) return TENS[Math.floor(value / 10)] + (value % 10 ? `-${ONES[value % 10]}` : "")
  const rest = value % 100
  return `${ONES[Math.floor(value / 100)]} Hundred${rest ? ` ${numberInWords(rest)}` : ""}`
}

export const chapterLabel = (numbering: ChapterNumbering, number: number): string =>
  numbering === "none" ? "" : `Chapter ${numbering === "words" ? numberInWords(number) : number}`

// A binder title that's only a chapter number ("Chapter 3", "Chapter Twelve", "3", "XII") says nothing
// a chapter line wouldn't, so it isn't printed twice.
export const isBareChapterTitle = (title: string): boolean =>
  /^\s*(?:chapter|ch\.?)\s+(?:\d+|[ivxlcdm]+|[a-z]+(?:-[a-z]+)?)\s*[.:]?\s*$/i.test(title) || /^\s*(?:\d+|[ivxlcdm]+)\s*[.:]?\s*$/i.test(title)

export const copyrightYearOf = (design: BookDesign, now = new Date()) => design.front.copyrightYear.trim() || String(now.getFullYear())

// The copyright page, line by line. Blank lines separate its paragraphs.
export const copyrightLines = (design: BookDesign, author: string, format: "print" | "ebook", now = new Date()): string[] => {
  const holder = design.front.copyrightHolder.trim() || author
  const lines: string[] = [`Copyright © ${copyrightYearOf(design, now)}${holder ? ` by ${holder}` : ""}`, "All rights reserved."]
  lines.push(
    "",
    "No part of this book may be reproduced in any form or by any means without written permission from the author, except for brief quotations in a review.",
  )
  const notes = design.front.copyrightNotes.trim()
  if (notes) lines.push("", ...notes.split(/\r?\n/))
  const isbn = (format === "print" ? design.front.isbnPrint : design.front.isbnEbook).trim()
  const facts = [isbn ? `ISBN ${isbn}` : "", design.front.edition.trim(), design.front.publisher.trim() ? `Published by ${design.front.publisher.trim()}` : ""].filter(Boolean)
  if (facts.length > 0) lines.push("", ...facts)
  return lines
}

export const alsoByTitles = (design: BookDesign): string[] =>
  design.back.alsoBy
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
