// Grammar and spelling, the parts that need no server: reading a LanguageTool answer into plain issues, cutting a
// long scene into pieces a server will take, and finding where in the page an issue is.
//
// A LanguageTool answer is a list of "matches", each with an offset and length into the text that was sent,
// a message and some suggested replacements. The page sends one text for the whole scene, its paragraphs
// joined by blank lines (`sceneText`), so an offset can be turned back into a place in a paragraph
// (`locateIssue`) and the editor can select it. Offsets count UTF-16 units, as JavaScript strings do.
//
// No "server-only" and no imports, so the tests and the browser can reach it.

export type IssueKind = "spelling" | "grammar" | "style"

export interface GrammarIssue {
  // Where in the text that was sent, and how long.
  offset: number
  length: number
  message: string
  // The words LanguageTool suggests instead, best first.
  replacements: string[]
  ruleId: string
  kind: IssueKind
}

const isObject = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value)
const text = (value: unknown, longest: number): string => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, longest) : "")

// What LanguageTool calls the sort of problem a rule is about, in the three words a writer thinks in.
const STYLE_TYPES = new Set(["style", "register", "typographical", "whitespace", "characters", "formatting", "locale-violation", "length", "numbers"])

function kindOf(rule: Record<string, unknown>): IssueKind {
  const type = text(rule.issueType, 40).toLowerCase()
  const category = isObject(rule.category) ? text(rule.category.id, 40).toUpperCase() : ""
  if (type === "misspelling" || category === "TYPOS") return "spelling"
  if (STYLE_TYPES.has(type) || category === "STYLE" || category === "TYPOGRAPHY") return "style"
  return "grammar"
}

export const MAX_REPLACEMENTS = 5

/** The matches in LanguageTool's answer as issues, in the order they are in the text. Anything that isn't a place in the text is left out. */
export function parseMatches(json: unknown, textLength: number): GrammarIssue[] {
  const matches = isObject(json) && Array.isArray(json.matches) ? json.matches : []
  const issues: GrammarIssue[] = []
  for (const match of matches) {
    if (!isObject(match)) continue
    const { offset, length } = match
    if (typeof offset !== "number" || typeof length !== "number" || !Number.isInteger(offset) || !Number.isInteger(length)) continue
    if (offset < 0 || length < 1 || offset + length > textLength) continue
    const rule = isObject(match.rule) ? match.rule : {}
    const replacements = (Array.isArray(match.replacements) ? match.replacements : [])
      .map((entry) => (isObject(entry) ? text(entry.value, 100) : ""))
      .filter((value, index, all) => value !== "" && all.indexOf(value) === index)
      .slice(0, MAX_REPLACEMENTS)
    issues.push({
      offset,
      length,
      message: text(match.message, 300) || text(match.shortMessage, 300) || "This might need another look.",
      replacements,
      ruleId: text(rule.id, 80),
      kind: kindOf(rule),
    })
  }
  return issues.sort((left, right) => left.offset - right.offset)
}

/** Whether a body is a LanguageTool answer at all: an object with a list of matches. */
export const isLanguageToolAnswer = (json: unknown): boolean => isObject(json) && Array.isArray(json.matches)

/**
 * A text cut into pieces of at most `longest` characters, laid end to end: the pieces joined are the text, and each
 * comes with where it starts. Cuts fall at a blank line if there is one in the second half of the piece, else after
 * a sentence, else at a space, so no word or sentence is split when it can be helped.
 */
export function splitIntoChunks(source: string, longest: number): { text: string; offset: number }[] {
  const chunks: { text: string; offset: number }[] = []
  let start = 0
  while (source.length - start > longest) {
    const window = source.slice(start, start + longest)
    const half = Math.floor(longest / 2)
    const lastOf = (find: (piece: string) => number) => {
      const at = find(window)
      return at >= half ? at : -1
    }
    let cut = lastOf((piece) => piece.lastIndexOf("\n\n") + 2)
    if (cut < 0) cut = lastOf((piece) => Math.max(piece.lastIndexOf(". "), piece.lastIndexOf("? "), piece.lastIndexOf("! ")) + 2)
    if (cut < 0) cut = lastOf((piece) => piece.lastIndexOf(" ") + 1)
    if (cut < half) cut = longest
    chunks.push({ text: source.slice(start, start + cut), offset: start })
    start += cut
  }
  chunks.push({ text: source.slice(start), offset: start })
  return chunks
}

const PARAGRAPH_BREAK = "\n\n"

/** The scene's paragraphs as the one text that is sent, and where each paragraph starts in it. */
export function sceneText(paragraphs: string[]): { text: string; starts: number[] } {
  const starts: number[] = []
  let at = 0
  for (const paragraph of paragraphs) {
    starts.push(at)
    at += paragraph.length + PARAGRAPH_BREAK.length
  }
  return { text: paragraphs.join(PARAGRAPH_BREAK), starts }
}

/** Which paragraph an issue is in and where inside it, or null if it runs across a paragraph break. */
export function locateIssue(paragraphs: string[], starts: number[], issue: Pick<GrammarIssue, "offset" | "length">): { paragraph: number; from: number; to: number } | null {
  for (let index = starts.length - 1; index >= 0; index -= 1) {
    if (starts[index] > issue.offset) continue
    const from = issue.offset - starts[index]
    const to = from + issue.length
    return to <= paragraphs[index].length ? { paragraph: index, from, to } : null
  }
  return null
}
