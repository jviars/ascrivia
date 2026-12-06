// The revision pass: what an editor's pencil would circle on a page, found by plain rules, never by AI,
// on the writer's own device. Nothing here leaves the browser.
//
//   echoes     the same word again within a few lines ("door ... door")
//   filter     words that put a character between the reader and the scene (saw, felt, noticed)
//   adverbs    -ly adverbs, which often prop up a weaker verb
//   phrases    the same three or four words turning up again and again on the page
//   rhythm     sentences that run long, or several in a row of the same length
//   dialogue   showy dialogue tags (hissed, retorted) and adverbs after said or asked
//
// The editor reads the page as paragraphs of plain text and gets back where each mark goes
// (components/revision-pass.tsx). Each is a nudge to look again, not a rule to obey.

export type RevisionCategory = "echoes" | "filter" | "adverbs" | "phrases" | "rhythm" | "dialogue"

export const REVISION_CATEGORIES: RevisionCategory[] = ["echoes", "filter", "adverbs", "phrases", "rhythm", "dialogue"]

export const REVISION_LABELS: Record<RevisionCategory, { name: string; hint: string }> = {
  echoes: { name: "Echoes", hint: "The same word again within a few lines" },
  filter: { name: "Filter words", hint: "Saw, felt, noticed: the scene through a character instead of directly" },
  adverbs: { name: "Adverbs", hint: "-ly words that may be propping up a verb" },
  phrases: { name: "Repeated phrases", hint: "The same three or four words, three times or more on the page" },
  rhythm: { name: "Sentence rhythm", hint: "Sentences that run long, or four in a row of one length" },
  dialogue: { name: "Dialogue tags", hint: "Showy tags, and adverbs after said or asked" },
}

export interface RevisionHit {
  // Which paragraph, and where in its text.
  block: number
  from: number
  to: number
  category: RevisionCategory
  note: string
}

export interface RevisionTally {
  label: string
  count: number
}

export interface RevisionReport {
  hits: RevisionHit[]
  counts: Record<RevisionCategory, number>
  // The words and phrases behind each category's marks, most frequent first.
  top: Record<RevisionCategory, RevisionTally[]>
  rhythm: { sentences: number; averageWords: number; longest: number; lengths: number[] }
  words: number
}

/* ---------- word lists ------------------------------------------------- */

const set = (words: string) => new Set(words.split(/\s+/).filter(Boolean))

const STOPWORDS = set(`
  a an the and or but nor so yet for of to in on at by with from into onto upon about above below over under
  after before during since until while than then there here this that these those what which who whom whose
  when where why how all any both each few more most other some such no not only own same too very just also
  i me my mine myself we us our ours ourselves you your yours yourself yourselves he him his himself she her
  hers herself it its itself they them their theirs themselves
  is am are was were be been being have has had having do does did doing done will would shall should can could
  may might must ought said says say asked ask asks told tell tells like even still back down up out off again
  once ever never always much many well now said into through just one two three get got gets make made
  something nothing anything everything someone anyone everyone nobody somebody anybody thing things
  because though although however whether either neither around away toward towards across along behind beyond
`)

// Words a scene is told through: the character perceiving instead of the reader.
const FILTER_WORDS = set(`
  saw see sees seeing seen heard hear hears hearing felt feel feels feeling noticed notice notices noticing
  realized realised realize realise realizes realises realizing realising wondered wonder wonders wondering
  knew seemed seem seems seeming watched watches watching decided decides spotted observed sensed
`)

// Two-word filters, checked as phrases.
const FILTER_PHRASES = ["could see", "could hear", "could feel", "could smell", "could tell", "began to", "started to", "seemed to", "managed to"]

// -ly words that aren't adverbs, or are too plain to circle.
const NOT_ADVERBS = set(`
  only early likely unlikely lovely lonely ugly holy silly friendly unfriendly daily weekly monthly yearly hourly
  nightly curly chilly elderly costly deadly lively orderly family italy july reply apply supply imply rely belly
  bully jelly rally tally ally fly sly ply wily jolly folly holly lily gully woolly smelly hilly burly surly
  homely comely ghastly ghostly heavenly worldly kindly assembly monopoly anomaly butterfly dragonfly firefly
  rarely really nearly mostly merely simply finally actually exactly usually
`)

// Tags that draw attention to themselves instead of the line.
const SHOWY_TAGS = set(`
  exclaimed hissed growled snapped retorted barked chuckled laughed smiled sighed grinned snarled breathed purred
  spat quipped intoned opined interjected declared admonished chortled gushed hooted cooed gasped groaned moaned
  roared scoffed sneered wailed yelped bellowed shrieked squealed giggled smirked expostulated ejaculated
`)

const PLAIN_TAGS = set(`said says asked asks replied`)

/* ---------- reading the text ------------------------------------------ */

const WORD = /[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu

interface Token {
  block: number
  from: number
  to: number
  word: string
  // Lowercased, without a possessive, roughly stemmed, for matching repeats.
  key: string
}

const stem = (word: string) => {
  let value = word.replace(/['’]s$/, "").replace(/['’]$/, "")
  if (value.length > 5 && value.endsWith("ing")) value = value.slice(0, -3)
  else if (value.length > 4 && value.endsWith("ed")) value = value.slice(0, -2)
  else if (value.length > 4 && value.endsWith("es")) value = value.slice(0, -2)
  else if (value.length > 3 && value.endsWith("s") && !value.endsWith("ss")) value = value.slice(0, -1)
  return value
}

const tokenize = (blocks: string[]): Token[] => {
  const tokens: Token[] = []
  blocks.forEach((text, block) => {
    for (const match of text.matchAll(WORD)) {
      const word = match[0]
      const from = match.index ?? 0
      tokens.push({ block, from, to: from + word.length, word, key: stem(word.toLowerCase()) })
    }
  })
  return tokens
}

interface Sentence {
  block: number
  from: number
  to: number
  words: number
}

// Where a paragraph's sentences start and end. A sentence ends at . ! ? or … followed by a space and a
// capital or an opening quote, and at the end of the paragraph. Read aloud reads by these too.
export const sentenceSpans = (text: string): { from: number; to: number; words: number }[] => {
  const spans: { from: number; to: number; words: number }[] = []
  let start = 0
  const ends = /[.!?…]+["”’')\]]*(?=\s+["“‘'(]?[\p{Lu}\p{N}])/gu
  const push = (end: number) => {
    const slice = text.slice(start, end)
    const lead = slice.length - slice.trimStart().length
    const from = start + lead
    const to = start + slice.trimEnd().length
    const words = (text.slice(from, to).match(WORD) ?? []).length
    if (words > 0) spans.push({ from, to, words })
  }
  for (const match of text.matchAll(ends)) {
    const end = (match.index ?? 0) + match[0].length
    push(end)
    start = end
  }
  push(text.length)
  return spans
}

const sentencesOf = (blocks: string[]): Sentence[] => blocks.flatMap((text, block) => sentenceSpans(text).map((span) => ({ block, ...span })))

const tally = (items: string[]): RevisionTally[] => {
  const counts = new Map<string, number>()
  for (const item of items) counts.set(item, (counts.get(item) ?? 0) + 1)
  return Array.from(counts, ([label, count]) => ({ label, count })).sort((left, right) => right.count - left.count || left.label.localeCompare(right.label))
}

const ECHO_WINDOW = 30
const MIN_ECHO_LENGTH = 4
const LONG_SENTENCE = 38
const SAME_LENGTH_RUN = 4

export function analyzeRevision(blocks: string[], options: { ignore?: string[] } = {}): RevisionReport {
  const tokens = tokenize(blocks)
  const ignore = new Set((options.ignore ?? []).flatMap((name) => name.toLowerCase().split(/\s+/)).map((word) => stem(word)).filter(Boolean))
  const hits: RevisionHit[] = []
  const words: Record<RevisionCategory, string[]> = { echoes: [], filter: [], adverbs: [], phrases: [], rhythm: [], dialogue: [] }
  const add = (token: Pick<Token, "block" | "from" | "to">, category: RevisionCategory, note: string, label: string) => {
    hits.push({ block: token.block, from: token.from, to: token.to, category, note })
    words[category].push(label)
  }

  // Echoes: a word of four letters or more, not a common one or a name from the story bible, again
  // within ECHO_WINDOW words. Every word in the cluster is marked once.
  const lastSeen = new Map<string, number>()
  const echoed = new Set<number>()
  tokens.forEach((token, index) => {
    const key = token.key
    if (key.length < MIN_ECHO_LENGTH || STOPWORDS.has(token.word.toLowerCase()) || STOPWORDS.has(key) || ignore.has(key) || /^\d/.test(key)) return
    const previous = lastSeen.get(key)
    if (previous !== undefined && index - previous <= ECHO_WINDOW) {
      echoed.add(previous)
      echoed.add(index)
    }
    lastSeen.set(key, index)
  })
  for (const index of Array.from(echoed).sort((left, right) => left - right)) {
    const token = tokens[index]
    add(token, "echoes", `“${token.word.toLowerCase()}” again within ${ECHO_WINDOW} words`, token.word.toLowerCase())
  }

  // Filter words, and two-word filters.
  const lowerBlocks = blocks.map((text) => text.toLowerCase())
  const filtered: { block: number; from: number; to: number }[] = []
  lowerBlocks.forEach((text, block) => {
    for (const phrase of FILTER_PHRASES) {
      let at = text.indexOf(phrase)
      while (at >= 0) {
        const before = at === 0 ? " " : text[at - 1]
        const after = text[at + phrase.length] ?? " "
        if (!/[\p{L}]/u.test(before) && !/[\p{L}]/u.test(after)) {
          add({ block, from: at, to: at + phrase.length }, "filter", `“${phrase}” filters the scene through a character`, phrase)
          filtered.push({ block, from: at, to: at + phrase.length })
        }
        at = text.indexOf(phrase, at + phrase.length)
      }
    }
  })
  for (const token of tokens) {
    const lower = token.word.toLowerCase()
    if (!FILTER_WORDS.has(lower)) continue
    // Already inside a phrase like "could see".
    if (filtered.some((range) => range.block === token.block && token.from >= range.from && token.to <= range.to)) continue
    add(token, "filter", `“${lower}” filters the scene through a character`, lower)
  }

  // -ly adverbs.
  for (const token of tokens) {
    const lower = token.word.toLowerCase()
    if (lower.length > 4 && lower.endsWith("ly") && !NOT_ADVERBS.has(lower)) {
      add(token, "adverbs", `“${lower}”: is there a stronger verb?`, lower)
    }
  }

  // Repeated phrases: three or four words, not all common ones, three times or more on the page.
  const phraseHits = new Map<string, { block: number; from: number; to: number }[]>()
  for (const size of [4, 3]) {
    for (let index = 0; index + size <= tokens.length; index += 1) {
      const slice = tokens.slice(index, index + size)
      if (slice.some((token) => token.block !== slice[0].block)) continue
      if (slice.every((token) => STOPWORDS.has(token.word.toLowerCase()))) continue
      const key = slice.map((token) => token.word.toLowerCase()).join(" ")
      const list = phraseHits.get(key) ?? []
      list.push({ block: slice[0].block, from: slice[0].from, to: slice[size - 1].to })
      phraseHits.set(key, list)
    }
  }
  const coveredByLonger: { block: number; from: number; to: number }[] = []
  for (const [phrase, places] of Array.from(phraseHits).sort((left, right) => right[0].split(" ").length - left[0].split(" ").length)) {
    if (places.length < 3) continue
    const fresh = places.filter((place) => !coveredByLonger.some((longer) => longer.block === place.block && place.from >= longer.from && place.to <= longer.to))
    if (fresh.length < 3) continue
    for (const place of fresh) {
      add(place, "phrases", `“${phrase}” ${places.length} times on this page`, phrase)
      coveredByLonger.push(place)
    }
  }

  // Rhythm: long sentences, and runs of sentences of about the same length.
  const sentences = sentencesOf(blocks)
  for (const sentence of sentences) {
    if (sentence.words > LONG_SENTENCE) add(sentence, "rhythm", `A ${sentence.words}-word sentence`, "long sentences")
  }
  for (let start = 0; start < sentences.length; ) {
    let end = start + 1
    while (end < sentences.length && Math.abs(sentences[end].words - sentences[start].words) <= 2 && sentences[end].words < LONG_SENTENCE) end += 1
    if (end - start >= SAME_LENGTH_RUN && sentences[start].words >= 4) {
      for (let at = start; at < end; at += 1) {
        add(sentences[at], "rhythm", `${end - start} sentences in a row of about ${sentences[start].words} words`, "same-length runs")
      }
      start = end
    } else {
      start += 1
    }
  }

  // Dialogue tags near a quotation mark: showy ones, and "said softly".
  blocks.forEach((text, block) => {
    if (!/["“”]/.test(text)) return
    const blockTokens = tokens.filter((token) => token.block === block)
    blockTokens.forEach((token, index) => {
      const lower = token.word.toLowerCase()
      const near = text.slice(Math.max(0, token.from - 40), token.from) + text.slice(token.to, token.to + 40)
      if (!/["“”]/.test(near)) return
      if (SHOWY_TAGS.has(lower)) {
        add(token, "dialogue", `“${lower}”: said is invisible; this isn’t`, lower)
        return
      }
      if (PLAIN_TAGS.has(lower)) {
        const next = blockTokens[index + 1]
        const after = blockTokens[index + 2]
        const adverb = [next, after].find((candidate) => candidate && candidate.word.toLowerCase().endsWith("ly") && !NOT_ADVERBS.has(candidate.word.toLowerCase()))
        if (adverb && adverb.from - token.to < 20) {
          add({ block, from: token.from, to: adverb.to }, "dialogue", `“${text.slice(token.from, adverb.to).toLowerCase()}”: let the line carry the tone`, `${lower} ${adverb.word.toLowerCase()}`)
        }
      }
    })
  })

  hits.sort((left, right) => left.block - right.block || left.from - right.from || left.to - right.to)
  const counts = Object.fromEntries(REVISION_CATEGORIES.map((category) => [category, hits.filter((hit) => hit.category === category).length])) as Record<RevisionCategory, number>
  const top = Object.fromEntries(REVISION_CATEGORIES.map((category) => [category, tally(words[category]).slice(0, 8)])) as Record<RevisionCategory, RevisionTally[]>
  const lengths = sentences.map((sentence) => sentence.words)
  return {
    hits,
    counts,
    top,
    rhythm: {
      sentences: sentences.length,
      averageWords: lengths.length ? Math.round((lengths.reduce((total, value) => total + value, 0) / lengths.length) * 10) / 10 : 0,
      longest: lengths.length ? Math.max(...lengths) : 0,
      lengths: lengths.slice(0, 240),
    },
    words: tokens.length,
  }
}
