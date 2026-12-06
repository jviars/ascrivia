// Word lookup, the parts that need no server: which word a selection means, and reading the answers of the two
// free services it asks, dictionaryapi.dev for meanings and Datamuse for words that mean something similar.
// Both answers are reduced to plain text and short lists before anything goes back to a browser, so what a
// service sends that isn't definitions (links, audio, licence notes) never reaches a page.
//
// No "server-only" and no imports, so the tests and the browser can reach it.

export interface WordMeaning {
  partOfSpeech: string
  definitions: { definition: string; example: string | null }[]
}

export interface WordLookup {
  word: string
  // How it's said, as the dictionary writes it ("/ɪŋk/").
  phonetic: string | null
  meanings: WordMeaning[]
  similar: string[]
  // A service that didn't answer, so the page can say so instead of showing an empty list as if it were the answer.
  unavailable: ("meanings" | "similar")[]
}

const WORD_LONGEST = 40
// Letters of any language, with an apostrophe or hyphen inside ("don't", "well-known").
const WORD = /^\p{L}(?:[\p{L}\p{M}'’-]*[\p{L}\p{M}])?$/u

/**
 * The one word to look up in what was selected or typed, or null when it isn't a single word. Straight and
 * curly apostrophes are the same word; a trailing full stop or comma that came along with the selection is let go.
 */
export function cleanWord(input: unknown): string | null {
  if (typeof input !== "string") return null
  const word = input
    .trim()
    .replace(/[.,;:!?…"“”()[\]]+$/u, "")
    .replace(/^["“”(\[]+/u, "")
    .replace(/’/g, "'")
  if (word.length === 0 || word.length > WORD_LONGEST || !WORD.test(word)) return null
  return word
}

const WORD_CHARACTER = /[\p{L}\p{M}'’-]/u

/**
 * The word around a place in a line of text (where the caret is): its start and end, and the word, or null when the caret
 * isn't in or against one. Apostrophes and hyphens inside a word are part of it; at either end they are not.
 */
export function wordAround(line: string, at: number): { word: string; start: number; end: number } | null {
  let start = Math.min(Math.max(at, 0), line.length)
  let end = start
  while (start > 0 && WORD_CHARACTER.test(line[start - 1])) start -= 1
  while (end < line.length && WORD_CHARACTER.test(line[end])) end += 1
  while (start < end && /['’-]/.test(line[start])) start += 1
  while (end > start && /['’-]/.test(line[end - 1])) end -= 1
  const word = cleanWord(line.slice(start, end))
  return word ? { word, start, end } : null
}

const isObject = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value)
const text = (value: unknown, longest: number): string => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, longest) : "")

const MAX_PARTS = 4
const MAX_DEFINITIONS = 3

/** The meanings in dictionaryapi.dev's answer (a list of entries), grouped by part of speech, a few of each. Anything unexpected is skipped. */
export function parseMeanings(json: unknown): { phonetic: string | null; meanings: WordMeaning[] } {
  const entries = Array.isArray(json) ? json.filter(isObject) : []
  let phonetic: string | null = null
  const parts = new Map<string, WordMeaning>()
  for (const entry of entries) {
    if (!phonetic) {
      const spoken = [entry.phonetic, ...(Array.isArray(entry.phonetics) ? entry.phonetics.map((one) => (isObject(one) ? one.text : null)) : [])].map((value) => text(value, 40)).find(Boolean)
      phonetic = spoken || null
    }
    for (const meaning of Array.isArray(entry.meanings) ? entry.meanings.filter(isObject) : []) {
      const partOfSpeech = text(meaning.partOfSpeech, 30).toLowerCase() || "word"
      const part = parts.get(partOfSpeech) ?? { partOfSpeech, definitions: [] }
      for (const found of Array.isArray(meaning.definitions) ? meaning.definitions.filter(isObject) : []) {
        const definition = text(found.definition, 400)
        if (definition && part.definitions.length < MAX_DEFINITIONS && !part.definitions.some((one) => one.definition === definition)) {
          part.definitions.push({ definition, example: text(found.example, 300) || null })
        }
      }
      if (part.definitions.length > 0) parts.set(partOfSpeech, part)
    }
  }
  return { phonetic, meanings: [...parts.values()].slice(0, MAX_PARTS) }
}

const MAX_SIMILAR = 14

/** The words in Datamuse's answer (a list of { word, score }), best first, without the word itself and without repeats. */
export function parseSimilar(json: unknown, word: string): string[] {
  const seen = new Set([word.toLowerCase()])
  const found: string[] = []
  for (const entry of Array.isArray(json) ? json : []) {
    const candidate = isObject(entry) ? text(entry.word, 40) : ""
    if (!candidate || seen.has(candidate.toLowerCase())) continue
    seen.add(candidate.toLowerCase())
    found.push(candidate)
    if (found.length === MAX_SIMILAR) break
  }
  return found
}

/** A replacement written the way the word it replaces was: "Quick" becomes "Fast", "QUICK" becomes "FAST", "quick" stays "fast". */
export function matchCase(original: string, replacement: string): string {
  if (original.length > 1 && original === original.toUpperCase() && original !== original.toLowerCase()) return replacement.toUpperCase()
  const first = original.charAt(0)
  if (first && first === first.toUpperCase() && first !== first.toLowerCase()) return replacement.charAt(0).toUpperCase() + replacement.slice(1)
  return replacement
}
