// A page's HTML as a designed book reads it: paragraphs of styled runs (italic and bold kept), headings,
// quotes, list items, scene breaks and page breaks. The print typesetter (lib/book-typeset.ts) lays
// these out; the plain manuscript PDF keeps reading pages through lib/pdf-layout.ts. Works without a
// DOM, on HTML as the editor writes it.

import { decodeHtmlEntities } from "./snapshot-utils"

export interface BookRun {
  text: string
  bold: boolean
  italic: boolean
}

export type BookAlign = "left" | "center" | "right" | "justify"

export type BookBlock =
  | { kind: "paragraph"; runs: BookRun[]; align: BookAlign | null }
  | { kind: "heading"; runs: BookRun[]; align: BookAlign | null; level: number }
  | { kind: "quote"; runs: BookRun[]; align: BookAlign | null; depth: number }
  | { kind: "list-item"; runs: BookRun[]; align: BookAlign | null; depth: number; marker: string }
  | { kind: "scene-break" }
  | { kind: "page-break" }

export type TextBlock = Extract<BookBlock, { runs: BookRun[] }>

const TOKEN = /<(\/?)([a-z][a-z0-9]*)\b([^>]*)>|([^<]+)/gi

// What writers type for a scene break on a line of its own: "* * *", "***", "#", "~", "—".
const TYPED_SCENE_BREAK = /^\s*(?:(?:\*\s*){1,5}|#{1,3}|~{1,3}|[-–—]{1,3}|(?:•\s*){1,3}|(?:\.\s*){3})\s*$/

const alignOf = (attributes: string): BookAlign | null => {
  const match = /text-align:\s*(left|right|center|justify)/i.exec(attributes)
  return match ? (match[1].toLowerCase() as BookAlign) : null
}

export const runsText = (runs: BookRun[]) => runs.map((run) => run.text).join("")

// Collapses whitespace the way HTML displays it, keeping hard line breaks, and drops empty runs.
const tidyRuns = (runs: BookRun[]): BookRun[] => {
  const out: BookRun[] = []
  let previous = "\n"
  for (const run of runs) {
    let text = ""
    for (const char of run.text) {
      if (char === "\n") {
        text = text.replace(/ $/, "")
        text += "\n"
        previous = "\n"
        continue
      }
      const space = /\s/.test(char)
      if (space && (previous === " " || previous === "\n")) continue
      text += space ? " " : char
      previous = space ? " " : char
    }
    if (!text) continue
    const last = out[out.length - 1]
    if (last && last.bold === run.bold && last.italic === run.italic) last.text += text
    else out.push({ ...run, text })
  }
  // Trailing spaces and breaks at the end of the block.
  while (out.length > 0) {
    const last = out[out.length - 1]
    last.text = last.text.replace(/[\s]+$/, "")
    if (last.text) break
    out.pop()
  }
  return out
}

export function bookBlocksFromHtml(html: string): BookBlock[] {
  const blocks: BookBlock[] = []
  if (!html) return blocks
  let bold = 0
  let italic = 0
  let quoteDepth = 0
  const lists: { ordered: boolean; count: number }[] = []
  let current: { kind: "paragraph" | "heading" | "quote" | "list-item"; align: BookAlign | null; level: number; marker: string; runs: BookRun[] } | null = null

  const finish = () => {
    if (!current) return
    const runs = tidyRuns(current.runs)
    const block = current
    current = null
    if (runs.length === 0) return
    const plain = runsText(runs)
    if ((block.kind === "paragraph" || block.kind === "quote") && TYPED_SCENE_BREAK.test(plain) && !plain.includes("\n")) {
      blocks.push({ kind: "scene-break" })
      return
    }
    if (block.kind === "heading") blocks.push({ kind: "heading", runs, align: block.align, level: block.level })
    else if (block.kind === "quote") blocks.push({ kind: "quote", runs, align: block.align, depth: quoteDepth || 1 })
    else if (block.kind === "list-item") blocks.push({ kind: "list-item", runs, align: block.align, depth: Math.max(1, lists.length), marker: block.marker })
    else blocks.push({ kind: "paragraph", runs, align: block.align })
  }

  const open = (kind: "paragraph" | "heading" | "list-item", align: BookAlign | null, level = 0, marker = "") => {
    finish()
    current = { kind: kind === "paragraph" && quoteDepth > 0 ? "quote" : kind, align, level, marker, runs: [] }
  }

  const ensure = () => {
    if (!current) open("paragraph", null)
    return current!
  }

  for (const [, closing, rawName, attributes = "", text] of html.matchAll(TOKEN)) {
    if (text !== undefined) {
      // Text between blocks that's only the HTML's own line breaks isn't a paragraph.
      if (!current && !text.trim()) continue
      ensure().runs.push({ text: decodeHtmlEntities(text.replace(/[\r\n\t]+/g, " ")), bold: bold > 0, italic: italic > 0 })
      continue
    }
    const name = rawName.toLowerCase()
    const isClosing = closing === "/"
    if (name === "strong" || name === "b") bold = Math.max(0, bold + (isClosing ? -1 : 1))
    else if (name === "em" || name === "i") italic = Math.max(0, italic + (isClosing ? -1 : 1))
    else if (name === "br") ensure().runs.push({ text: "\n", bold: bold > 0, italic: italic > 0 })
    else if (name === "p" || name === "div") {
      if (isClosing) finish()
      else open("paragraph", alignOf(attributes))
    } else if (/^h[1-6]$/.test(name)) {
      if (isClosing) finish()
      else open("heading", alignOf(attributes), Number(name[1]))
    } else if (name === "blockquote") {
      finish()
      quoteDepth = Math.max(0, quoteDepth + (isClosing ? -1 : 1))
    } else if (name === "ul" || name === "ol") {
      finish()
      if (isClosing) lists.pop()
      else lists.push({ ordered: name === "ol", count: 0 })
    } else if (name === "li") {
      if (isClosing) {
        finish()
      } else {
        const list = lists[lists.length - 1]
        if (list) list.count += 1
        open("list-item", alignOf(attributes), 0, list?.ordered ? `${list.count}.` : "•")
      }
    } else if (name === "hr") {
      finish()
      blocks.push(/\bpage-break\b/.test(attributes) ? { kind: "page-break" } : { kind: "scene-break" })
    }
  }
  finish()
  return blocks
}

/* ---------- smart punctuation ------------------------------------------- */

const OPENS_AFTER = /[\s([{—–\-/"“‘']/

// Curly quotes and apostrophes, em dashes for double hyphens, and an ellipsis for three dots, the way
// typeset books print them. `before` is the character just before the text (from an earlier run),
// so a quote at the start of a run still opens or closes correctly.
export function smartenText(text: string, before = ""): string {
  let out = ""
  let previous = before
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]
    const next = text[index + 1] ?? ""
    let replaced = char
    if (char === '"') {
      replaced = !previous || OPENS_AFTER.test(previous) ? "“" : "”"
    } else if (char === "'") {
      // An apostrophe inside or at the end of a word; an opening quote at a word's start.
      replaced = previous && /[\p{L}\p{N}]/u.test(previous) ? "’" : !previous || OPENS_AFTER.test(previous) ? (/\d/.test(next) ? "’" : "‘") : "’"
    } else if (char === "-" && next === "-") {
      replaced = "—"
      index += text[index + 2] === "-" ? 2 : 1
    } else if (char === "." && next === "." && text[index + 2] === ".") {
      replaced = "…"
      index += 2
    }
    out += replaced
    previous = replaced
  }
  return out
}

export const smartenRuns = (runs: BookRun[]): BookRun[] => {
  let before = ""
  return runs.map((run) => {
    const text = smartenText(run.text, before)
    before = text.slice(-1) || before
    return { ...run, text }
  })
}
