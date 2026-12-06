export const LINGUISTIC_FOCUS_CATEGORIES = [
  "noun",
  "verb",
  "adjective",
  "adverb",
  "conjunction",
  "preposition",
  "pronoun",
] as const

export type LinguisticFocusCategory = (typeof LINGUISTIC_FOCUS_CATEGORIES)[number]
export type LinguisticPos = LinguisticFocusCategory | "other"

export const LINGUISTIC_FOCUS_LABELS: Record<LinguisticFocusCategory, string> = {
  noun: "Nouns",
  verb: "Verbs",
  adjective: "Adjectives",
  adverb: "Adverbs",
  conjunction: "Conjunctions",
  preposition: "Prepositions",
  pronoun: "Pronouns",
}

const asSet = (values: string[]) => new Set(values.map((value) => value.toLowerCase()))

const DETERMINERS = asSet([
  "a", "an", "the", "some", "any", "no", "every", "each", "both", "few", "many", "much", "more", "most", "all", "half",
])

const PRONOUNS = asSet([
  "i", "me", "my", "mine", "myself", "we", "us", "our", "ours", "ourselves",
  "you", "your", "yours", "yourself", "yourselves",
  "he", "him", "his", "himself", "she", "her", "hers", "herself",
  "they", "them", "their", "theirs", "themselves",
  "it", "its", "itself",
  "who", "whom", "whose", "which", "what", "that", "this", "these", "those",
])

const PREPOSITIONS = asSet([
  "in", "on", "at", "to", "from", "with", "by", "of", "for", "about", "into", "through", "during", "before", "after",
  "above", "below", "between", "among", "against", "without", "within", "along", "across", "behind", "beyond",
  "under", "over", "near", "off", "up", "down", "around", "toward", "towards", "upon", "besides", "despite",
  "except", "plus", "versus", "via", "per", "unlike", "onto", "unto", "inside", "outside", "beside", "beneath",
])

const CONJUNCTIONS = asSet([
  "and", "or", "but", "nor", "so", "yet", "although", "because", "unless", "while", "whereas", "if", "though",
  "since", "until", "whether", "once", "than",
])

const ADVERBS = asSet([
  "not", "never", "always", "often", "very", "too", "also", "just", "here", "there", "now", "then", "well", "still",
  "even", "already", "soon", "quite", "rather", "almost", "really", "suddenly", "slowly", "quickly", "quietly",
  "perhaps", "maybe", "instead", "together", "again", "away", "back", "far", "enough", "only",
])

const VERBS = asSet([
  "be", "am", "is", "are", "was", "were", "been", "being",
  "have", "has", "had", "having", "do", "does", "did", "doing", "done",
  "will", "would", "can", "could", "shall", "should", "may", "might", "must",
  "go", "goes", "went", "gone", "going", "come", "came", "coming",
  "get", "got", "getting", "make", "made", "making", "take", "took", "taken", "taking",
  "see", "saw", "seen", "seeing", "know", "knew", "known", "knowing",
  "light", "lit", "lighting",
  "think", "thought", "thinking", "say", "said", "saying", "tell", "told", "telling",
  "look", "looked", "looking", "want", "wanted", "wanting", "use", "used", "using",
  "find", "found", "finding", "give", "gave", "given", "giving", "work", "worked", "working",
  "call", "called", "try", "tried", "ask", "asked", "need", "needed", "feel", "felt",
  "leave", "left", "put", "keep", "kept", "let", "begin", "began", "begun", "seem",
  "help", "talk", "turn", "start", "started", "show", "hear", "heard", "play", "run", "ran",
  "move", "live", "believe", "bring", "happen", "write", "wrote", "written", "sit", "sat",
  "stand", "stood", "lose", "pay", "meet", "include", "continue", "set", "learn", "change",
  "lead", "understand", "watch", "follow", "stop", "create", "speak", "spoke", "spoken",
  "read", "spend", "grow", "open", "walk", "walked", "walking", "win", "offer", "remember",
  "love", "consider", "appear", "buy", "wait", "serve", "die", "send", "expect", "build",
  "stay", "fall", "cut", "reach", "kill", "remain", "suggest", "raise", "pass", "sell",
  "require", "report", "decide", "pull", "count", "counted", "counting", "roll", "rolled",
  "hear", "keep", "carry", "carried",
])

const ADJECTIVES = asSet([
  "good", "new", "first", "last", "long", "great", "little", "own", "other", "old", "right", "big", "high",
  "different", "small", "large", "next", "early", "young", "important", "public", "bad", "able", "true", "full",
  "real", "major", "better", "best", "worst", "heavy", "distant", "old", "main",
  "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve",
])

const LY_EXCEPTIONS = asSet([
  "family", "lily", "monopoly", "assembly", "supply", "belly", "holly", "rally", "tally", "ally", "jelly",
  "folly", "bully", "gully", "pulley", "apply", "imply", "rely", "reply",
])

const TOKEN_PATTERN = /[A-Za-z][A-Za-z']*/g

const stem = (word: string): string => {
  if (word.endsWith("ies") && word.length > 4) return `${word.slice(0, -3)}y`
  if (word.endsWith("es") && word.length > 4) return word.slice(0, -2)
  if (word.endsWith("s") && !word.endsWith("ss") && word.length > 3) return word.slice(0, -1)
  if (word.endsWith("ed") && word.length > 4) return word.slice(0, -2)
  if (word.endsWith("ing") && word.length > 5) return word.slice(0, -3)
  return word
}

export const tagWord = (raw: string): LinguisticPos => {
  const word = raw.toLowerCase()
  if (!word) return "other"
  if (DETERMINERS.has(word)) return "other"
  if (PRONOUNS.has(word)) return "pronoun"
  if (PREPOSITIONS.has(word)) return "preposition"
  if (CONJUNCTIONS.has(word)) return "conjunction"
  if (ADVERBS.has(word)) return "adverb"
  if (word.endsWith("ly") && word.length > 4 && !LY_EXCEPTIONS.has(word)) return "adverb"
  if (VERBS.has(word) || VERBS.has(stem(word))) return "verb"
  if (/(?:ing|ed|ize|ise)$/.test(word) && word.length > 4) return "verb"
  if (ADJECTIVES.has(word)) return "adjective"
  if (/(?:ous|ful|ive|less|able|ible|ish|al|ic)$/.test(word) && word.length > 4) return "adjective"
  if (/(?:tion|sion|ness|ment|ity|hood|ship|ism|er|or)$/.test(word) && word.length > 4) return "noun"
  return "noun"
}

export interface LinguisticToken {
  word: string
  from: number
  to: number
  pos: LinguisticPos
}

export const tagTokens = (text: string): LinguisticToken[] => {
  const tokens: LinguisticToken[] = []
  TOKEN_PATTERN.lastIndex = 0
  let match = TOKEN_PATTERN.exec(text)
  while (match) {
    const word = match[0]
    tokens.push({
      word,
      from: match.index,
      to: match.index + word.length,
      pos: tagWord(word),
    })
    match = TOKEN_PATTERN.exec(text)
  }
  return tokens
}
