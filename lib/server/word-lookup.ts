// Word lookup, on the server: asks dictionaryapi.dev for a word's meanings and Datamuse for words that mean
// something similar, and hands the browser one plain answer (lib/apps/word-lookup.ts). The browser never
// calls either service itself, so the page's Content Security Policy stays shut to everything but the circle's
// own address, and the only thing that leaves the circle is the word, in the address of each request: no
// name, no key, no cookie, no sentence around it.
//
// Both go through the safe way to send (lib/server/outbound.ts): public https addresses only, no redirects,
// a time limit and a size limit. If one service is down the other's answer still comes back, with a note
// of which one is missing.
//
// No "server-only" here, so the tests can reach it.

import { parseMeanings, parseSimilar, type WordLookup } from "../apps/word-lookup"
import { AppProblem } from "./apps"
import { outboundFetch, type OutboundOptions, type OutboundResponse } from "./outbound"

export type Fetcher = (address: string, options?: OutboundOptions) => Promise<OutboundResponse>

export const DICTIONARY_URL = "https://api.dictionaryapi.dev/api/v2/entries/en/"
export const DATAMUSE_URL = "https://api.datamuse.com/words?max=20&ml="

const ASK: OutboundOptions = { timeoutMs: 8_000, maxBytes: 256 * 1024, headers: { accept: "application/json" } }

// An answer, an honest "nothing under that word" (dictionaryapi.dev says so with a 404), or no answer.
type Heard<T> = { kind: "answer"; value: T } | { kind: "none" } | { kind: "down" }

async function ask<T>(fetcher: Fetcher, address: string, readIt: (json: unknown) => T, missingIs404: boolean): Promise<Heard<T>> {
  try {
    const response = await fetcher(address, ASK)
    if (response.status === 404 && missingIs404) return { kind: "none" }
    if (!response.ok) return { kind: "down" }
    return { kind: "answer", value: readIt(response.json()) }
  } catch {
    return { kind: "down" }
  }
}

/** The meanings and similar words for one word (already checked by cleanWord). Throws an AppProblem when neither service answers. */
export async function lookUpWord(word: string, fetcher: Fetcher = outboundFetch): Promise<WordLookup> {
  const encoded = encodeURIComponent(word.toLowerCase())
  const [meanings, similar] = await Promise.all([
    ask(fetcher, `${DICTIONARY_URL}${encoded}`, parseMeanings, true),
    ask(fetcher, `${DATAMUSE_URL}${encoded}`, (json) => parseSimilar(json, word), false),
  ])
  if (meanings.kind === "down" && similar.kind === "down") throw new AppProblem("The dictionary services didn’t answer just now. Try again in a minute.", 502)
  const unavailable: WordLookup["unavailable"] = []
  if (meanings.kind === "down") unavailable.push("meanings")
  if (similar.kind === "down") unavailable.push("similar")
  return {
    word,
    phonetic: meanings.kind === "answer" ? meanings.value.phonetic : null,
    meanings: meanings.kind === "answer" ? meanings.value.meanings : [],
    similar: similar.kind === "answer" ? similar.value : [],
    unavailable,
  }
}

/** The owner's Test button: looks one word up and says which of the two services answered. */
export async function testWordLookup(fetcher: Fetcher = outboundFetch): Promise<string> {
  const found = await lookUpWord("ink", fetcher)
  if (found.unavailable.includes("meanings")) throw new AppProblem("dictionaryapi.dev didn’t answer. Try again in a minute.")
  if (found.unavailable.includes("similar")) throw new AppProblem("Datamuse didn’t answer. Try again in a minute.")
  return "Both services answered: dictionaryapi.dev for meanings and Datamuse for similar words."
}
