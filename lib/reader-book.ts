import sanitizeHtml from "sanitize-html"
import { APP_NAME, STORAGE_KEYS, readLocalStorage } from "./brand"
import { getCompilePreset, isSectionIncludedByPreset, normalizeSectionType } from "./compile-pipeline"
import type { CompilePreset, AscriviaProject, TreeNode } from "./project-types"
import { htmlToPlainText } from "./snapshot-utils"
import { withoutPendingSuggestions } from "./suggestions"

export const READER_COVER_ID = "__cover__"
export const READER_PREFS_STORAGE_KEY = STORAGE_KEYS.readerPrefs

// "theme" takes the page and ink colors from the app theme; "page" uses the writer's page font.
export type ReaderTheme = "paper" | "sepia" | "night" | "theme"
export type ReaderFont = "serif" | "sans" | "page"
export type ReaderChapterKind = "cover" | "chapter"

export interface ReaderChapter {
  id: string
  title: string
  html: string
  wordCount: number
  kind: ReaderChapterKind
}

export interface ReaderBook {
  title: string
  // Shown on the cover. Books built from a writer's own project leave it out.
  author?: string
  chapters: ReaderChapter[]
  // A book that is all pictures, one a page (a comic, a manga): read a page or two at a time
  // (components/picture-reader.tsx) rather than as flowing text.
  layout?: "pictures"
  // Pages turned right to left, as manga are read.
  direction?: "rtl"
  // Where its pictures ("pic:N" in the chapters) are shown from, "{n}" standing for N. Given by the
  // server with the book (a signed link, app/api/books/[id]/pictures), never kept in it.
  pictureUrl?: string
}

// How a page turns: curling over as paper does, sliding across, or not at all.
export type ReaderPageTurn = "curl" | "slide" | "none"
// What the reader's place says: pages left in the chapter, pages left in the book, or the page of the book.
export type ReaderCounter = "chapter" | "book" | "page"

export interface ReaderPreferences {
  theme: ReaderTheme
  font: ReaderFont
  fontSize: number
  pageTurn: ReaderPageTurn
  counter: ReaderCounter
}

export interface ReaderProgress {
  chapterId: string
  pageIndex: number
  // When the reader last turned a page here, so a newer place from another device can win.
  at?: string
  // The sentence of this chapter Listen last read, so it picks up there.
  sentence?: number
}

export const DEFAULT_READER_PREFERENCES: ReaderPreferences = {
  theme: "paper",
  font: "serif",
  fontSize: 18,
  pageTurn: "curl",
  counter: "chapter",
}

// The page colors every reader's Appearance offers.
export const READER_THEMES: { id: ReaderTheme; label: string }[] = [
  { id: "paper", label: "Paper" },
  { id: "sepia", label: "Sepia" },
  { id: "night", label: "Night" },
  { id: "theme", label: "Theme" },
]

export const READER_PAGE_TURNS: { id: ReaderPageTurn; label: string }[] = [
  { id: "curl", label: "Curl" },
  { id: "slide", label: "Slide" },
  { id: "none", label: "None" },
]

// A book without chapters to count (a PDF, a comic) says its page or what's left of it.
const shownCounter = (counter: ReaderCounter, chapters: boolean): ReaderCounter => (chapters || counter !== "chapter" ? counter : "page")

/** The next thing the place says, tapped in turn. */
export const nextReaderCounter = (counter: ReaderCounter, chapters = true): ReaderCounter => {
  const order: ReaderCounter[] = chapters ? ["chapter", "book", "page"] : ["page", "book"]
  return order[(order.indexOf(shownCounter(counter, chapters)) + 1) % order.length]
}

const pagesLeft = (count: number, where: string) => (count <= 0 ? `Last page ${where.replace(/^in/, "of")}` : `${count} ${count === 1 ? "page" : "pages"} left ${where}`)

/**
 * What the reader's place says, in the words of `counter`: pages left in the chapter, pages left in the
 * book, or the page of the book. Pages count from 0; without `chapterPages` there's no chapter to count.
 */
export function readerLocation(input: { counter: ReaderCounter; page: number; pages: number; chapterPage?: number; chapterPages?: number }): string {
  const { page, pages } = input
  const counter = shownCounter(input.counter, input.chapterPages !== undefined)
  if (counter === "chapter" && input.chapterPages !== undefined) return pagesLeft(input.chapterPages - 1 - (input.chapterPage ?? 0), "in this chapter")
  if (pages <= 0) return ""
  if (counter === "book") return pagesLeft(pages - 1 - page, "in the book")
  return `Page ${Math.min(page, pages - 1) + 1} of ${pages}`
}

const escapeHtml = (value: string): string =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")

const READER_ALLOWED_TAGS = [
  "a",
  // Only a book's own pictures ("pic:N", kept with it on the server); any other address is dropped.
  "img",
  "blockquote",
  "br",
  "div",
  "em",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "hr",
  "i",
  "li",
  "ol",
  "p",
  "s",
  "span",
  "strong",
  "sub",
  "sup",
  // Tables come from readers' own EPUBs.
  "table",
  "tbody",
  "td",
  "th",
  "thead",
  "tr",
  "u",
  "ul",
]

const SAFE_URL = /^(?:https?:|mailto:)/i
const BOOK_PICTURE = /^pic:\d{1,5}$/

const readerSanitizeOptions: sanitizeHtml.IOptions = {
  allowedTags: READER_ALLOWED_TAGS,
  disallowedTagsMode: "discard",
  allowedAttributes: {
    a: ["href", "title"],
    span: ["class", "style", "data-comment-id", "data-bookmark-id"],
    div: ["class"],
    p: ["class", "style"],
    h1: ["class", "style"],
    h2: ["class", "style"],
    h3: ["class", "style"],
    h4: ["class", "style"],
    h5: ["class", "style"],
    h6: ["class", "style"],
    blockquote: ["class"],
    hr: ["class"],
    img: ["src", "alt", "width", "height"],
  },
  // Only the classes the editor writes. Anything else could borrow the app's own layout classes
  // ("fixed inset-0 z-50") to draw over the reader, for example a fake sign-in box.
  allowedClasses: {
    "*": [
      "page-break",
      "inline-comment-mark",
      "entity-mention",
      "inline-bookmark-mark",
      "reader-scene-title",
    ],
  },
  allowedStyles: {
    "*": {
      "text-align": [/^(?:left|right|center|justify)$/],
      "font-size": [/^\d+(?:\.\d+)?(?:px|pt|em|rem|%)$/],
      "font-family": [/^[a-zA-Z0-9,"'\-\s]+$/],
      "font-weight": [/^(?:normal|bold|[1-9]00)$/],
    },
  },
  allowedSchemes: ["http", "https", "mailto"],
  allowedSchemesByTag: {
    a: ["http", "https", "mailto"],
  },
  allowedSchemesAppliedToAttributes: ["href"],
  allowProtocolRelative: false,
  exclusiveFilter: (frame) => frame.tag === "img" && !BOOK_PICTURE.test(frame.attribs.src ?? ""),
  transformTags: {
    img: (tagName, attribs) => {
      for (const side of ["width", "height"] as const) if (attribs[side] !== undefined && !/^\d{1,5}$/.test(attribs[side])) delete attribs[side]
      return { tagName, attribs }
    },
    a: (tagName, attribs) => {
      const href = (attribs.href || "").trim()
      if (href && !SAFE_URL.test(href)) {
        delete attribs.href
      }
      return { tagName, attribs }
    },
  },
}

export const sanitizeReaderHtml = (html: string): string => {
  if (!html) return ""

  return sanitizeHtml(html, readerSanitizeOptions)
}

// Pictures in a book's file ("zip:<path>", from lib/epub-import.ts): cleaned as the reader's HTML is, those
// kept for the server to take out of the file and make "pic:N" (cleanReaderBook in lib/server/own-books.ts).
const ZIP_PICTURE = /^zip:[^\s"'<>]{1,1000}$/
const importedSanitizeOptions: sanitizeHtml.IOptions = {
  ...readerSanitizeOptions,
  exclusiveFilter: (frame) => frame.tag === "img" && !ZIP_PICTURE.test(frame.attribs.src ?? ""),
}

export const sanitizeImportedHtml = (html: string): string => (html ? sanitizeHtml(html, importedSanitizeOptions) : "")

export const getReaderPreset = (project: AscriviaProject): CompilePreset => {
  const presets = project.settings.compilePresets || []
  const ebook = presets.find((preset) => preset.id === "preset-ebook-epub")
  if (ebook) return ebook

  const epub = presets.find((preset) => preset.outputFormat === "epub")
  if (epub) return epub

  const manuscript = presets.find((preset) => !preset.includeResearch && !preset.includeNotes)
  if (manuscript) return manuscript

  return getCompilePreset(project)
}

const buildCoverHtml = (title: string, author?: string): string => {
  return `<div class="reader-cover"><p class="reader-cover-kicker">${escapeHtml(author?.trim() || APP_NAME)}</p><h1>${escapeHtml(title)}</h1><p class="reader-cover-hint">Tap the sides to turn pages. Tap the middle for contents and appearance.</p></div>`
}

// The block a chapter opens with, when it's a heading: an <h1>–<h3>, or a short line the book set in bold or
// larger type (an EPUB's own heading often comes as a styled paragraph once its stylesheet is gone).
const OPENING = /^(\s*)(<(h[1-3]|p)\b[^>]*>([\s\S]*?)<\/\3>)/i
const HEADING_STYLE = /font-weight:\s*(bold|[6-9]00)|font-size:\s*(1\.[1-9]\d*|[2-9](\.\d+)?)em/i
const headingWords = (html: string): string =>
  htmlToPlainText(html.replace(/<br\s*\/?>/gi, " ")).replace(/[‘’]/g, "'").replace(/\s+/g, " ").trim().toLowerCase()
// "Chapter 3" of "Chapter 3: Taeko": a heading and the contents can name the same chapter differently.
const headingLead = (text: string): string => text.split(/[:.—–]| - /)[0].trim()

const openingHeading = (html: string): RegExpExecArray | null => {
  const match = OPENING.exec(html)
  if (!match) return null
  const [, , block, tag, inner] = match
  const text = headingWords(inner)
  if (!text || text.length > 120) return null
  const styled = /^h/i.test(tag) || HEADING_STYLE.test(block) || /^\s*<(strong|b)\b[^>]*>[\s\S]*<\/\1>\s*$/i.test(inner)
  return styled ? match : null
}

// What the reader shows for a chapter. Covers are typeset when shown, so books published before the
// author appeared on covers get it too, and a chapter opens with its title, as in a printed book,
// unless it already opens with its own heading: then that one, once, centred.
export const readerPageHtml = (book: ReaderBook, chapter: ReaderChapter): string => {
  if (chapter.kind === "cover") return buildCoverHtml(book.title, book.author)
  // Cleaned again as it's shown, so books stored before a sanitizer fix read safely too.
  const html = showPictures(book, sanitizeReaderHtml(chapter.html))
  // A page that is only a picture (an illustration, a map) is that picture, centred, with no title over it.
  if (chapter.wordCount === 0 && html.includes("<img")) return `<div class="reader-picture-page">${html}</div>`
  const title = chapter.title.trim()
  if (!title) return html
  const opening = openingHeading(html)
  const own = opening ? headingWords(opening[4]) : ""
  const named = title.replace(/[‘’]/g, "'").replace(/\s+/g, " ").toLowerCase()
  if (opening && (own === named || (headingLead(own) !== "" && headingLead(own) === headingLead(named)))) {
    return `${opening[1]}<header class="reader-chapter-heading">${opening[2]}</header>${html.slice(opening[0].length)}`
  }
  return `<h1 class="reader-chapter-title">${escapeHtml(title)}</h1>${html}`
}

/** A book's picture N, from the link the server gave with it; null without one. */
export const bookPictureUrl = (book: ReaderBook, index: number): string | null => (book.pictureUrl ? book.pictureUrl.replace("{n}", String(index)) : null)

/** The pictures in a chapter's cleaned HTML, in order, with their size when the book knew it. */
export const chapterPictures = (html: string): { index: number; width: number; height: number; alt: string }[] =>
  Array.from(html.matchAll(/<img\b[^>]*>/g)).flatMap(([tag]) => {
    const index = /src="pic:(\d+)"/.exec(tag)?.[1]
    if (index === undefined) return []
    const size = (name: string) => Number(new RegExp(`${name}="(\\d+)"`).exec(tag)?.[1] ?? 0)
    return [{ index: Number(index), width: size("width"), height: size("height"), alt: /alt="([^"]*)"/.exec(tag)?.[1] ?? "" }]
  })

// Each picture as large as the page allows, its room kept before it arrives (so pages don't move as
// pictures load): as wide as the column, or as the page is tall times its shape, whichever is less.
const showPictures = (book: ReaderBook, html: string): string =>
  html.replace(/<img\b[^>]*>/g, (tag) => {
    const [picture] = chapterPictures(tag)
    const url = picture ? bookPictureUrl(book, picture.index) : null
    if (!picture || !url) return ""
    const shape = picture.width > 0 && picture.height > 0 ? `${picture.width} / ${picture.height}` : null
    const style = shape ? ` style="aspect-ratio: ${shape}; width: min(100%, calc((var(--reader-page-height, 100vh) - 1.5em) * ${shape}))"` : ""
    return `<img class="reader-picture" src="${escapeHtml(url)}" alt="${picture.alt}" loading="lazy" decoding="async"${style}>`
  })

export const buildReaderBook = (project: AscriviaProject): ReaderBook => {
  const preset = getReaderPreset(project)
  const drafts: { id: string; title: string; scenes: { title: string; html: string }[] }[] = []

  const visit = (nodes: TreeNode[], chapter: (typeof drafts)[number] | null) => {
    for (const node of nodes) {
      const includeInCompile = node.includeInCompile ?? true
      if (!includeInCompile) continue

      const sectionType = normalizeSectionType(node)
      if (!isSectionIncludedByPreset(sectionType, preset)) continue

      if (node.type === "folder") {
        if (node.id === "root") {
          visit(node.children ?? [], chapter)
          continue
        }

        const nested: (typeof drafts)[number] = { id: node.id, title: node.label, scenes: [] }
        drafts.push(nested)
        visit(node.children ?? [], nested)
        continue
      }

      const doc = project.documents[node.id]
      // Suggestions nobody has accepted yet aren't part of the book (lib/suggestions.ts).
      const html = sanitizeReaderHtml(withoutPendingSuggestions(doc?.content || ""))
      if (!htmlToPlainText(html)) continue

      if (chapter) {
        chapter.scenes.push({ title: node.label, html })
        continue
      }

      const standalone: (typeof drafts)[number] = { id: node.id, title: node.label, scenes: [{ title: node.label, html }] }
      drafts.push(standalone)
    }
  }

  visit(project.treeStructure, null)

  const title = project.metadata.name
  const chapters: ReaderChapter[] = [
    {
      id: READER_COVER_ID,
      title,
      html: buildCoverHtml(title),
      wordCount: 0,
      kind: "cover",
    },
  ]

  for (const draft of drafts) {
    if (draft.scenes.length === 0) continue

    const html = draft.scenes
      .map((scene) => {
        const heading =
          draft.scenes.length > 1 && scene.title && scene.title !== draft.title
            ? `<h2 class="reader-scene-title">${escapeHtml(scene.title)}</h2>`
            : ""
        return `${heading}${scene.html}`
      })
      .join("")

    const wordCount = htmlToPlainText(html)
      .split(/\s+/)
      .filter(Boolean).length

    chapters.push({
      id: draft.id,
      title: draft.title,
      html,
      wordCount,
      kind: "chapter",
    })
  }

  return {
    title,
    chapters,
  }
}

export const estimateChapterPages = (wordCount: number, fontSize: number, measured?: number): number => {
  if (typeof measured === "number" && Number.isFinite(measured) && measured > 0) {
    return Math.round(measured)
  }
  if (wordCount <= 0) return 1
  const wordsPerPage = Math.max(70, Math.round(3200 / Math.max(12, fontSize)))
  return Math.max(1, Math.ceil(wordCount / wordsPerPage))
}

export const getChapterPageCounts = (
  chapters: ReaderChapter[],
  measured: Record<string, number>,
  fontSize: number,
): number[] => {
  // A picture takes about a page of its own.
  return chapters.map((chapter) => {
    const pictures = chapter.html.split("<img").length - 1
    if (measured[chapter.id] || pictures === 0) return estimateChapterPages(chapter.wordCount, fontSize, measured[chapter.id])
    return (chapter.wordCount > 0 ? estimateChapterPages(chapter.wordCount, fontSize) : 0) + pictures
  })
}

export const toGlobalPage = (counts: number[], chapterIndex: number, pageIndex: number): number => {
  const safeChapter = Math.min(Math.max(chapterIndex, 0), Math.max(counts.length - 1, 0))
  let total = 0
  for (let index = 0; index < safeChapter; index += 1) {
    total += counts[index] ?? 1
  }
  const chapterPages = counts[safeChapter] ?? 1
  return total + Math.min(Math.max(pageIndex, 0), Math.max(chapterPages - 1, 0))
}

export const fromGlobalPage = (counts: number[], globalPage: number): { chapterIndex: number; pageIndex: number } => {
  if (counts.length === 0) return { chapterIndex: 0, pageIndex: 0 }

  let remaining = Math.max(0, Math.floor(globalPage))
  for (let index = 0; index < counts.length; index += 1) {
    const count = Math.max(1, counts[index] ?? 1)
    if (remaining < count) {
      return { chapterIndex: index, pageIndex: remaining }
    }
    remaining -= count
  }

  const last = counts.length - 1
  return { chapterIndex: last, pageIndex: Math.max(0, (counts[last] ?? 1) - 1) }
}

export const readerProgressStorageKey = (project: { metadata: { name: string; createdAt: string } }): string => {
  return `ascrivia:reader-progress:${project.metadata.createdAt}:${project.metadata.name}`
}

const isReaderTheme = (value: unknown): value is ReaderTheme => {
  return value === "paper" || value === "sepia" || value === "night" || value === "theme"
}

const isReaderFont = (value: unknown): value is ReaderFont => {
  return value === "serif" || value === "sans" || value === "page"
}

const isPageTurn = (value: unknown): value is ReaderPageTurn => value === "curl" || value === "slide" || value === "none"
const isCounter = (value: unknown): value is ReaderCounter => value === "chapter" || value === "book" || value === "page"

// Someone who asked their device for less motion starts with pages that don't move.
const firstPageTurn = (): ReaderPageTurn => (typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "none" : "curl")

export const loadReaderPreferences = (): ReaderPreferences => {
  if (typeof window === "undefined") return DEFAULT_READER_PREFERENCES

  try {
    const raw = readLocalStorage(READER_PREFS_STORAGE_KEY)
    // Someone who hasn't chosen yet reads at night when the app is dark (its .dark class).
    if (!raw) return { ...DEFAULT_READER_PREFERENCES, theme: document.documentElement.classList.contains("dark") ? "night" : DEFAULT_READER_PREFERENCES.theme, pageTurn: firstPageTurn() }
    const parsed = JSON.parse(raw) as Record<string, unknown>
    const fontSize = typeof parsed.fontSize === "number" ? parsed.fontSize : Number(parsed.fontSize)
    return {
      theme: isReaderTheme(parsed.theme) ? parsed.theme : DEFAULT_READER_PREFERENCES.theme,
      font: isReaderFont(parsed.font) ? parsed.font : DEFAULT_READER_PREFERENCES.font,
      fontSize: Number.isFinite(fontSize) ? Math.min(32, Math.max(14, Math.round(fontSize))) : DEFAULT_READER_PREFERENCES.fontSize,
      pageTurn: isPageTurn(parsed.pageTurn) ? parsed.pageTurn : firstPageTurn(),
      counter: isCounter(parsed.counter) ? parsed.counter : DEFAULT_READER_PREFERENCES.counter,
    }
  } catch {
    return DEFAULT_READER_PREFERENCES
  }
}

export const saveReaderPreferences = (preferences: ReaderPreferences): void => {
  if (typeof window === "undefined") return
  try {
    window.localStorage.setItem(READER_PREFS_STORAGE_KEY, JSON.stringify(preferences))
  } catch {
    // Private browsing can block localStorage.
  }
}

export const loadReaderProgress = (project: { metadata: { name: string; createdAt: string } }): ReaderProgress | null => {
  if (typeof window === "undefined") return null
  try {
    const raw = readLocalStorage(readerProgressStorageKey(project))
    if (!raw) return null
    const parsed = JSON.parse(raw) as Record<string, unknown>
    if (typeof parsed.chapterId !== "string" || !parsed.chapterId) return null
    const pageIndex = typeof parsed.pageIndex === "number" ? parsed.pageIndex : Number(parsed.pageIndex)
    if (!Number.isFinite(pageIndex) || pageIndex < 0) return null
    return {
      chapterId: parsed.chapterId,
      pageIndex: Math.floor(pageIndex),
      ...(typeof parsed.at === "string" ? { at: parsed.at } : {}),
      ...(typeof parsed.sentence === "number" && parsed.sentence >= 0 ? { sentence: Math.floor(parsed.sentence) } : {}),
    }
  } catch {
    return null
  }
}

export const saveReaderProgress = (
  project: { metadata: { name: string; createdAt: string } },
  progress: ReaderProgress,
): void => {
  if (typeof window === "undefined") return
  try {
    window.localStorage.setItem(readerProgressStorageKey(project), JSON.stringify(progress))
  } catch {
    // Private browsing can block localStorage.
  }
}
