import sanitizeHtml from "sanitize-html"
import { APP_NAME, STORAGE_KEYS, readLocalStorage } from "./brand"
import { getCompilePreset, isSectionIncludedByPreset, normalizeSectionType } from "./compile-pipeline"
import type { CompilePreset, QuillProject, TreeNode } from "./project-types"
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
}

export interface ReaderPreferences {
  theme: ReaderTheme
  font: ReaderFont
  fontSize: number
}

export interface ReaderProgress {
  chapterId: string
  pageIndex: number
  // When the reader last turned a page here, so a newer place from another device can win.
  at?: string
}

export const DEFAULT_READER_PREFERENCES: ReaderPreferences = {
  theme: "paper",
  font: "serif",
  fontSize: 20,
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
  transformTags: {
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

export const getReaderPreset = (project: QuillProject): CompilePreset => {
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

const headingText = (html: string): string | null => {
  const match = /^\s*<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/i.exec(html)
  return match ? htmlToPlainText(match[1]).trim().toLowerCase() : null
}

// What the reader shows for a chapter. Covers are typeset when shown, so books published before the
// author appeared on covers get it too, and a chapter opens with its title, as in a printed book,
// unless the writer already began it with that heading.
export const readerPageHtml = (book: ReaderBook, chapter: ReaderChapter): string => {
  if (chapter.kind === "cover") return buildCoverHtml(book.title, book.author)
  // Cleaned again as it's shown, so books stored before a sanitizer fix read safely too.
  const html = sanitizeReaderHtml(chapter.html)
  const title = chapter.title.trim()
  if (!title || headingText(html) === title.toLowerCase()) return html
  return `<h1 class="reader-chapter-title">${escapeHtml(title)}</h1>${html}`
}

export const buildReaderBook = (project: QuillProject): ReaderBook => {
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
  return chapters.map((chapter) => estimateChapterPages(chapter.wordCount, fontSize, measured[chapter.id]))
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

export const loadReaderPreferences = (): ReaderPreferences => {
  if (typeof window === "undefined") return DEFAULT_READER_PREFERENCES

  try {
    const raw = readLocalStorage(READER_PREFS_STORAGE_KEY)
    // Someone who hasn't chosen yet reads at night when the app is dark (its .dark class).
    if (!raw) return { ...DEFAULT_READER_PREFERENCES, theme: document.documentElement.classList.contains("dark") ? "night" : DEFAULT_READER_PREFERENCES.theme }
    const parsed = JSON.parse(raw) as Record<string, unknown>
    const fontSize = typeof parsed.fontSize === "number" ? parsed.fontSize : Number(parsed.fontSize)
    return {
      theme: isReaderTheme(parsed.theme) ? parsed.theme : DEFAULT_READER_PREFERENCES.theme,
      font: isReaderFont(parsed.font) ? parsed.font : DEFAULT_READER_PREFERENCES.font,
      fontSize: Number.isFinite(fontSize) ? Math.min(32, Math.max(14, Math.round(fontSize))) : DEFAULT_READER_PREFERENCES.fontSize,
    }
  } catch {
    return DEFAULT_READER_PREFERENCES
  }
}

/** Night, or back to the light page they had: the readers' dark-mode button. */
export const toggledReaderTheme = (theme: ReaderTheme, lastLight: ReaderTheme): ReaderTheme => (theme === "night" ? (lastLight === "night" ? "paper" : lastLight) : "night")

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
    return { chapterId: parsed.chapterId, pageIndex: Math.floor(pageIndex), ...(typeof parsed.at === "string" ? { at: parsed.at } : {}) }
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
