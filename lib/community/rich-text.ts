// Formatting for threads, replies, messages and group pages: a small, writer-friendly subset of
// Markdown, read into a tree that the UI renders as React elements. Nothing a writer types ever
// becomes HTML, so there is nothing to sanitize and nothing to slip past a sanitizer.
//
//   **bold**   *italic* or _italic_   ~~struck~~   >!spoiler!<   [words](https://link)   @handle
//   > a quoted line          - a list item          1. a numbered item
//   *** (or * * *, ---, #) on a line of its own: a scene break
//
// A backslash before a marker keeps it as it is: \*not italic\*.

export type Inline =
  | { type: "text"; value: string }
  | { type: "strong" | "em" | "strike" | "spoiler"; children: Inline[] }
  | { type: "link"; href: string; children: Inline[] }
  | { type: "mention"; handle: string }
  | { type: "br" }

export type Block =
  | { type: "paragraph"; children: Inline[] }
  | { type: "quote"; children: Block[] }
  | { type: "list"; ordered: boolean; items: Inline[][] }
  | { type: "break" }

const MAX_DEPTH = 6
const MAX_QUOTE_DEPTH = 3
const HANDLE = /^[a-z0-9_]{3,20}/i
const ESCAPABLE = new Set(["\\", "*", "_", "~", ">", "!", "<", "[", "]", "(", ")", "@", "#", "-"])
const URL_START = /^https?:\/\/[^\s<>"'()[\]]+/i
const TRAILING_PUNCTUATION = /[.,!?;:]+$/
const SCENE_BREAK = /^\s*(?:\*\s*\*\s*\*[\s*]*|-{3,}|#)\s*$/
const QUOTE_LINE = /^\s{0,3}>(?!!)\s?/
const BULLET_LINE = /^\s{0,3}[-*•]\s+/
const NUMBER_LINE = /^\s{0,3}\d{1,3}[.)]\s+/

const isWordCharacter = (character: string | undefined) => Boolean(character) && /[\p{L}\p{N}_]/u.test(character as string)

export const isSafeLink = (href: string): boolean => {
  try {
    const url = new URL(href)
    return url.protocol === "http:" || url.protocol === "https:"
  } catch {
    return false
  }
}

/* ---------- inline ---------------------------------------------------- */

interface Delimiter {
  open: string
  close: string
  type: "strong" | "em" | "strike" | "spoiler"
  // Single * and _ need text right inside them, and _ needs a word break around it (so snake_case
  // stays as it is).
  tight: boolean
  wordBound: boolean
}

const DELIMITERS: Delimiter[] = [
  { open: "**", close: "**", type: "strong", tight: true, wordBound: false },
  { open: "~~", close: "~~", type: "strike", tight: true, wordBound: false },
  { open: ">!", close: "!<", type: "spoiler", tight: false, wordBound: false },
  { open: "*", close: "*", type: "em", tight: true, wordBound: false },
  { open: "_", close: "_", type: "em", tight: true, wordBound: true },
]

const isEscaped = (text: string, index: number) => {
  let slashes = 0
  for (let at = index - 1; at >= 0 && text[at] === "\\"; at -= 1) slashes += 1
  return slashes % 2 === 1
}

function parseInline(text: string, depth = 0): Inline[] {
  const out: Inline[] = []
  let buffer = ""
  const flush = () => {
    if (buffer) out.push({ type: "text", value: buffer })
    buffer = ""
  }
  // The next place each closing marker appears, remembered so long runs of markers stay fast.
  const nextAt = new Map<string, number>()
  const findClose = (marker: string, from: number): number => {
    const remembered = nextAt.get(marker)
    let at = remembered !== undefined && (remembered === -1 || remembered >= from) ? remembered : text.indexOf(marker, from)
    nextAt.set(marker, at)
    while (at !== -1 && isEscaped(text, at)) at = text.indexOf(marker, at + 1)
    return at
  }

  let index = 0
  while (index < text.length) {
    const character = text[index]

    if (character === "\\" && index + 1 < text.length && ESCAPABLE.has(text[index + 1])) {
      buffer += text[index + 1]
      index += 2
      continue
    }

    if (character === "\n") {
      flush()
      out.push({ type: "br" })
      index += 1
      continue
    }

    if (depth < MAX_DEPTH) {
      let matched = false
      for (const delimiter of DELIMITERS) {
        if (!text.startsWith(delimiter.open, index)) continue
        if (delimiter.wordBound && isWordCharacter(text[index - 1])) continue
        const innerStart = index + delimiter.open.length
        if (delimiter.tight && /\s/.test(text[innerStart] ?? " ")) continue
        let close = findClose(delimiter.close, innerStart)
        while (close !== -1) {
          const inner = text.slice(innerStart, close)
          const valid =
            inner.length > 0 &&
            (!delimiter.tight || !/\s$/.test(inner)) &&
            (!delimiter.wordBound || !isWordCharacter(text[close + delimiter.close.length])) &&
            // A single * isn't the start of a ** pair.
            !(delimiter.open === "*" && text[close + 1] === "*" && text[close - 1] !== "*")
          if (valid) break
          close = text.indexOf(delimiter.close, close + 1)
          while (close !== -1 && isEscaped(text, close)) close = text.indexOf(delimiter.close, close + 1)
        }
        if (close === -1) continue
        flush()
        out.push({ type: delimiter.type, children: parseInline(text.slice(innerStart, close), depth + 1) })
        index = close + delimiter.close.length
        matched = true
        break
      }
      if (matched) continue
    }

    if (character === "[") {
      const labelEnd = findClose("](", index + 1)
      if (labelEnd !== -1) {
        const urlEnd = text.indexOf(")", labelEnd + 2)
        const href = urlEnd === -1 ? "" : text.slice(labelEnd + 2, urlEnd).trim()
        const label = text.slice(index + 1, labelEnd)
        if (label && !label.includes("\n") && isSafeLink(href)) {
          flush()
          out.push({ type: "link", href, children: stripLinks(parseInline(label, depth + 1)) })
          index = urlEnd + 1
          continue
        }
      }
    }

    if ((character === "h" || character === "H") && !isWordCharacter(text[index - 1])) {
      const match = text.slice(index, index + 2048).match(URL_START)
      if (match) {
        const url = match[0].replace(TRAILING_PUNCTUATION, "")
        if (isSafeLink(url)) {
          flush()
          out.push({ type: "link", href: url, children: [{ type: "text", value: url.replace(/^https?:\/\//i, "") }] })
          index += url.length
          continue
        }
      }
    }

    if (character === "@" && !isWordCharacter(text[index - 1])) {
      const match = text.slice(index + 1, index + 22).match(HANDLE)
      if (match && !isWordCharacter(text[index + 1 + match[0].length])) {
        flush()
        out.push({ type: "mention", handle: match[0].toLowerCase() })
        index += 1 + match[0].length
        continue
      }
    }

    buffer += character
    index += 1
  }
  flush()
  return out
}

// Links can't hold links or mentions; they keep the words.
const stripLinks = (nodes: Inline[]): Inline[] =>
  nodes.map((node): Inline => {
    if (node.type === "link") return { type: "text", value: plainOf(node.children, true) }
    if (node.type === "mention") return { type: "text", value: `@${node.handle}` }
    if ("children" in node) return { ...node, children: stripLinks(node.children) }
    return node
  })

/* ---------- blocks ---------------------------------------------------- */

function parseBlockLines(lines: string[], quoteDepth: number): Block[] {
  const blocks: Block[] = []
  let index = 0
  while (index < lines.length) {
    const line = lines[index]
    if (!line.trim()) {
      index += 1
      continue
    }
    if (SCENE_BREAK.test(line)) {
      blocks.push({ type: "break" })
      index += 1
      continue
    }
    if (QUOTE_LINE.test(line) && quoteDepth < MAX_QUOTE_DEPTH) {
      const quoted: string[] = []
      while (index < lines.length && QUOTE_LINE.test(lines[index])) {
        quoted.push(lines[index].replace(QUOTE_LINE, ""))
        index += 1
      }
      blocks.push({ type: "quote", children: parseBlockLines(quoted, quoteDepth + 1) })
      continue
    }
    const ordered = NUMBER_LINE.test(line)
    if (ordered || BULLET_LINE.test(line)) {
      const pattern = ordered ? NUMBER_LINE : BULLET_LINE
      const items: Inline[][] = []
      while (index < lines.length && pattern.test(lines[index]) && !SCENE_BREAK.test(lines[index])) {
        items.push(parseInline(lines[index].replace(pattern, "")))
        index += 1
      }
      blocks.push({ type: "list", ordered, items })
      continue
    }
    const paragraph: string[] = []
    while (
      index < lines.length &&
      lines[index].trim() &&
      !SCENE_BREAK.test(lines[index]) &&
      !(QUOTE_LINE.test(lines[index]) && quoteDepth < MAX_QUOTE_DEPTH) &&
      !BULLET_LINE.test(lines[index]) &&
      !NUMBER_LINE.test(lines[index])
    ) {
      paragraph.push(lines[index])
      index += 1
    }
    blocks.push({ type: "paragraph", children: parseInline(paragraph.join("\n")) })
  }
  return blocks
}

export function parseRichText(text: string): Block[] {
  if (!text) return []
  return parseBlockLines(text.replace(/\r\n?/g, "\n").split("\n"), 0)
}

/* ---------- reading the tree ------------------------------------------- */

function plainOf(nodes: Inline[], spoilers: boolean): string {
  let out = ""
  for (const node of nodes) {
    if (node.type === "text") out += node.value
    else if (node.type === "br") out += "\n"
    else if (node.type === "mention") out += `@${node.handle}`
    else if (node.type === "spoiler") out += spoilers ? plainOf(node.children, spoilers) : "[spoiler]"
    else out += plainOf(node.children, spoilers)
  }
  return out
}

const plainOfBlocks = (blocks: Block[], spoilers: boolean): string =>
  blocks
    .map((block) => {
      if (block.type === "paragraph") return plainOf(block.children, spoilers)
      if (block.type === "quote") return plainOfBlocks(block.children, spoilers)
      if (block.type === "list") return block.items.map((item) => plainOf(item, spoilers)).join("\n")
      return "* * *"
    })
    .join("\n\n")

// The words without the markers, for previews, search and notifications. Spoilers stay hidden
// unless asked for.
export const toPlainText = (text: string, options: { spoilers?: boolean } = {}): string => plainOfBlocks(parseRichText(text), options.spoilers ?? false)

const walkInline = (blocks: Block[], visit: (node: Inline) => void) => {
  const inline = (nodes: Inline[]) => {
    for (const node of nodes) {
      visit(node)
      if ("children" in node) inline(node.children)
    }
  }
  for (const block of blocks) {
    if (block.type === "paragraph") inline(block.children)
    else if (block.type === "quote") walkInline(block.children, visit)
    else if (block.type === "list") block.items.forEach(inline)
  }
}

// The handles a text mentions, each once, at most `limit` of them.
export const extractMentions = (text: string, limit = 10): string[] => {
  const handles: string[] = []
  walkInline(parseRichText(text), (node) => {
    if (node.type === "mention" && !handles.includes(node.handle)) handles.push(node.handle)
  })
  return handles.slice(0, limit)
}

export const countLinks = (text: string): number => {
  let count = 0
  walkInline(parseRichText(text), (node) => {
    if (node.type === "link") count += 1
  })
  return count
}

export const countWords = (text: string): number => toPlainText(text, { spoilers: true }).split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length

// Whether `term` appears in `text` as whole words, ignoring case. Terms are cleaned filter entries.
export const containsTerm = (text: string, term: string): boolean => {
  if (!term) return false
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+")
  return new RegExp(`(?:^|[^\\p{L}\\p{N}_])${escaped}(?:$|[^\\p{L}\\p{N}_])`, "iu").test(text)
}
