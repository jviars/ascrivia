import type { DocumentBookmark } from "./project-types"

export const createBookmarkId = (): string => {
  return `bookmark-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

export const createDocumentBookmark = (input: {
  name: string
  snippet: string
  from: number
  to: number
  createdAt?: string
}): DocumentBookmark => {
  const createdAt = input.createdAt || new Date().toISOString()
  const name = input.name.trim() || input.snippet.trim() || "Bookmark"
  return {
    id: createBookmarkId(),
    name: name.slice(0, 80),
    snippet: input.snippet.trim().slice(0, 180),
    from: Math.max(0, input.from),
    to: Math.max(input.from, input.to),
    createdAt,
  }
}

export const sortBookmarksByCreatedAt = (bookmarks: DocumentBookmark[]): DocumentBookmark[] => {
  return [...bookmarks].sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())
}

export const stripBookmarkFromHtml = (html: string, bookmarkId: string): string => {
  if (!html || !bookmarkId) return html
  const escaped = bookmarkId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  return html.replace(new RegExp(`<span[^>]*data-bookmark-id="${escaped}"[^>]*>([\\s\\S]*?)</span>`, "gi"), "$1")
}
