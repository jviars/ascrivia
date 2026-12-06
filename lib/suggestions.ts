// Suggested changes, as a page keeps them: words someone suggested adding or taking out, waiting for
// the owner to accept or reject them (components/collab/suggestions.ts). A suggestion is a mark on
// the page's text, so it travels with the page through saves, writing rooms and backups:
//
//   <span data-suggestion="insert" data-suggestion-id="…" data-author-id="…" data-author-name="…" data-suggested-at="…">new words</span>
//   <span data-suggestion="delete" …>words to take out</span>
//
// Until a suggestion is accepted the page still says what it said before: everything that leaves the
// writing room (export, the Library, friends reading along, page counts) reads the page without its
// suggested additions and with its suggested deletions still in. Works on HTML as the editor writes
// it, without a DOM, so it runs on the server too.

export type SuggestionKind = "insert" | "delete"

export const SUGGESTION_ATTRIBUTE = "data-suggestion"

const TAG = /<(\/?)([a-z][a-z0-9]*)\b([^>]*?)(\/?)>/gi
const VOID_TAGS = new Set(["br", "hr", "img", "input", "meta", "link", "col", "area", "base", "embed", "source", "track", "wbr"])

const kindOf = (attributes: string): SuggestionKind | null => {
  const match = /\sdata-suggestion="(insert|delete)"/i.exec(attributes)
  return match ? (match[1].toLowerCase() as SuggestionKind) : null
}

export const hasSuggestions = (html: string): boolean => /\sdata-suggestion="(?:insert|delete)"/i.test(html || "")

// What a page says before its suggestions are decided: additions left out, deletions kept as plain text.
// `accept` gives what it would say once they're all accepted instead.
export function resolveSuggestions(html: string, mode: "original" | "accepted" = "original"): string {
  if (!html || !hasSuggestions(html)) return html
  const drop: SuggestionKind = mode === "original" ? "insert" : "delete"
  let out = ""
  let last = 0
  // Open elements, each remembering whether it's a suggestion span to drop or unwrap.
  const stack: { name: string; role: "drop" | "unwrap" | null }[] = []
  // While inside a dropped span, nothing is written.
  let dropping = 0

  for (const match of html.matchAll(TAG)) {
    const [tag, closing, rawName, attributes, selfClosing] = match
    const index = match.index ?? 0
    if (dropping === 0) out += html.slice(last, index)
    last = index + tag.length
    const name = rawName.toLowerCase()

    if (closing) {
      // Close back to the matching element; editor HTML is well formed, so this is the last one opened.
      let found = -1
      for (let at = stack.length - 1; at >= 0; at -= 1) {
        if (stack[at].name === name) {
          found = at
          break
        }
      }
      if (found < 0) {
        if (dropping === 0) out += tag
        continue
      }
      const closed = stack.splice(found)
      for (const entry of closed.reverse()) {
        if (entry.role === "drop") {
          dropping -= 1
          continue
        }
        if (dropping === 0 && entry.role !== "unwrap" && entry === closed[closed.length - 1]) out += tag
      }
      continue
    }

    if (VOID_TAGS.has(name) || selfClosing) {
      if (dropping === 0) out += tag
      continue
    }

    const kind = name === "span" ? kindOf(attributes) : null
    if (kind === drop) {
      stack.push({ name, role: "drop" })
      dropping += 1
      continue
    }
    if (kind) {
      stack.push({ name, role: "unwrap" })
      continue
    }
    stack.push({ name, role: null })
    if (dropping === 0) out += tag
  }
  if (dropping === 0) out += html.slice(last)
  return out
}

export const withoutPendingSuggestions = (html: string): string => resolveSuggestions(html, "original")
