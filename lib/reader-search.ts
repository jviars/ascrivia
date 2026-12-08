// Finding words in a book the e-reader shows (components/e-reader.tsx). Each chapter is searched as its page
// shows it (readerPageHtml), one run of text between tags at a time, without case and with curly quotes as
// straight ones, so the match a result names is the one markSearchHit marks on the page.

export interface ReaderSearchHit {
  chapterIndex: number
  // Which match in the chapter, counting from 0: what markSearchHit is given.
  occurrence: number
  before: string
  match: string
  after: string
}

export const SEARCH_LIMIT = 200
export const SEARCH_MIN = 2

const TAG = /(<[^>]*>)/
const BREAK = /^<\/?(p|div|h[1-6]|li|br|blockquote|section|header|tr|td|th|figure|figcaption)\b/i
const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " }

const decode = (text: string): string =>
  text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entity, name: string) => {
    if (name[0] !== "#") return ENTITIES[name.toLowerCase()] ?? entity
    const code = name[1] === "x" || name[1] === "X" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10)
    return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : entity
  })

const escape = (text: string): string => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")

// One character for one, so a place in the folded text is the same place in the text.
const fold = (text: string): string => {
  const lower = text.toLowerCase()
  return (lower.length === text.length ? lower : text).replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s/g, " ")
}

const needleOf = (query: string): string => fold(query.trim().replace(/\s+/g, " "))

/** Each match of `query` in a run of text, in order. */
const matchesIn = (text: string, needle: string): number[] => {
  const folded = fold(text)
  const found: number[] = []
  for (let at = folded.indexOf(needle); at >= 0; at = folded.indexOf(needle, at + needle.length)) found.push(at)
  return found
}

const squeeze = (text: string): string => text.replace(/\s+/g, " ")

/**
 * Where `query` is in a book: `pages` is each chapter's page as the reader shows it (null for the cover),
 * at most `limit` matches, each with the words either side of it.
 */
export function searchBook(pages: (string | null)[], query: string, limit = SEARCH_LIMIT): ReaderSearchHit[] {
  const needle = needleOf(query)
  if (needle.length < SEARCH_MIN) return []
  const hits: ReaderSearchHit[] = []
  for (let chapterIndex = 0; chapterIndex < pages.length && hits.length < limit; chapterIndex += 1) {
    const page = pages[chapterIndex]
    if (!page) continue
    // The chapter's words in a line, a block's end as a space, and where each run of text starts in them.
    let plain = ""
    const runs: { text: string; start: number }[] = []
    page.split(TAG).forEach((part, index) => {
      if (index % 2 === 1) {
        if (BREAK.test(part)) plain += " "
        return
      }
      const text = decode(part)
      runs.push({ text, start: plain.length })
      plain += text
    })
    let occurrence = 0
    for (const run of runs) {
      for (const at of matchesIn(run.text, needle)) {
        if (hits.length >= limit) break
        const from = run.start + at
        // A word cut off at either end is left out.
        const end = from + needle.length
        const before = squeeze(plain.slice(Math.max(0, from - 60), from)).replace(from > 60 ? /^\S*\s/ : /^$/, "")
        const after = squeeze(plain.slice(end, end + 90)).replace(end + 90 < plain.length ? /\s\S*$/ : /^$/, "")
        hits.push({ chapterIndex, occurrence, before: before.trimStart(), match: plain.slice(from, end), after: after.trimEnd() })
        occurrence += 1
      }
    }
  }
  return hits
}

/** A chapter's page with match number `occurrence` of `query` in it marked, for the reader to turn to and show. */
export function markSearchHit(html: string, query: string, occurrence: number): string {
  const needle = needleOf(query)
  if (needle.length < SEARCH_MIN) return html
  let seen = 0
  const parts = html.split(TAG)
  for (let index = 0; index < parts.length; index += 2) {
    const text = decode(parts[index])
    const found = matchesIn(text, needle)
    if (seen + found.length <= occurrence) {
      seen += found.length
      continue
    }
    const at = found[occurrence - seen]
    parts[index] = `${escape(text.slice(0, at))}<mark class="reader-search-mark">${escape(text.slice(at, at + needle.length))}</mark>${escape(text.slice(at + needle.length))}`
    return parts.join("")
  }
  return html
}
