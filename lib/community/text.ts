// Everything people write in posts, replies, bios, and comments is shown as plain text.
// Links are found here and rendered as anchors by the UI; nothing a user writes becomes HTML.

export type TextSegment = { kind: "text"; value: string } | { kind: "link"; href: string; label: string }

const URL_PATTERN = /\bhttps?:\/\/[^\s<>"']+/gi
const TRAILING_PUNCTUATION = /[.,!?;:)\]]+$/

export const isSafeHttpUrl = (value: string): boolean => {
  try {
    const parsed = new URL(value)
    return parsed.protocol === "http:" || parsed.protocol === "https:"
  } catch {
    return false
  }
}

export const splitLinks = (text: string): TextSegment[] => {
  const segments: TextSegment[] = []
  let cursor = 0
  for (const match of text.matchAll(URL_PATTERN)) {
    const start = match.index ?? 0
    let url = match[0]
    const trailing = url.match(TRAILING_PUNCTUATION)?.[0] ?? ""
    if (trailing) url = url.slice(0, -trailing.length)
    if (!isSafeHttpUrl(url)) continue
    if (start > cursor) segments.push({ kind: "text", value: text.slice(cursor, start) })
    segments.push({ kind: "link", href: url, label: url.replace(/^https?:\/\//i, "") })
    cursor = start + url.length
  }
  if (cursor < text.length) segments.push({ kind: "text", value: text.slice(cursor) })
  return segments
}

export const escapeHtml = (value: string): string => {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

// Trims, collapses runs of blank lines, and enforces a length limit.
export const cleanUserText = (value: unknown, maxLength: number): string => {
  if (typeof value !== "string") return ""
  return value
    .replace(/\r\n/g, "\n")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, maxLength)
}

export const POST_MAX_LENGTH = 2000
export const REPLY_MAX_LENGTH = 1000
export const COMMENT_MAX_LENGTH = 1000
export const BIO_MAX_LENGTH = 400

export const formatRelativeTime = (iso: string, now = Date.now()): string => {
  const then = new Date(iso).getTime()
  if (!Number.isFinite(then)) return ""
  const seconds = Math.max(0, Math.round((now - then) / 1000))
  if (seconds < 60) return "just now"
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.round(hours / 24)
  if (days < 7) return `${days}d ago`
  return new Date(then).toLocaleDateString(undefined, { month: "short", day: "numeric", year: days > 300 ? "numeric" : undefined })
}

export const formatCount = (value: number): string => {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`
  if (value >= 10_000) return `${Math.round(value / 1000)}k`
  if (value >= 1000) return `${(value / 1000).toFixed(1).replace(/\.0$/, "")}k`
  return String(value)
}
