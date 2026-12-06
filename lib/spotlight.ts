// Finds the sentence around a position in a paragraph's text, for the spotlight that dims the rest.
// A sentence ends at ., !, ?, or an ellipsis, plus any closing quotes or brackets, followed by space.

const SENTENCE_END = /[.!?…]+["'”’)\]]*\s+/g

export function findSentenceRange(text: string, offset: number): [number, number] {
  let start = 0
  let end = text.length
  for (const match of text.matchAll(SENTENCE_END)) {
    const nextStart = (match.index ?? 0) + match[0].length
    if (nextStart <= offset) {
      start = nextStart
      continue
    }
    end = nextStart - (match[0].length - match[0].trimEnd().length)
    break
  }
  return [start, Math.max(start, end)]
}
