// The classics on Discover: public-domain books everyone can read, served as static files from
// public/classics (book.json and its covers) so reading one costs the database nothing. Built by
// `npm run classics:import` from scripts/classics/titles.ts; see docs/classics.md.

import { countGenres, rankByInterests } from "@/lib/community/genres"
import catalog from "./catalog.json"

export interface ClassicSummary {
  id: string
  title: string
  author: string
  // One sentence about the book.
  blurb: string
  genres: string[]
  // The year it first came out, or a span for a collection ("1835–1849").
  published: string
  wordCount: number
  chapterCount: number
  // Versions of book.json and the covers. The files are cached for a year, so a new version means a new
  // address. An empty cover means the book has no cover picture (its art wasn't free everywhere) and
  // gets a typeset one.
  text: string
  cover: string
}

export interface ClassicContentsEntry {
  id: string
  title: string
  wordCount: number
  // 1 for a chapter inside a part (a story's numbered sections, a novel's books).
  depth: number
}

// What a classic's own page shows besides its card (lib/classics/details.ts, read on the server).
export interface ClassicDetails {
  // Empty unless the book was translated.
  translator: string
  language: string
  description: string[]
  contents: ClassicContentsEntry[]
  // The edition's page on standardebooks.org.
  source: string
  // Who painted the picture on the cover, from the edition's colophon.
  coverCredit: string
}

export const CLASSICS: ClassicSummary[] = catalog

// Every classic counts as this genre too, so readers can ask Discover for classics.
export const CLASSICS_GENRE = "Classics"

export const findClassic = (id: string): ClassicSummary | null => CLASSICS.find((classic) => classic.id === id) ?? null

export const classicPath = (classic: ClassicSummary) => `/classics/${classic.id}`

export const classicBookUrl = (classic: ClassicSummary) => `/classics/${classic.id}/book.json?v=${classic.text}`

export const classicCoverUrl = (classic: ClassicSummary, density: 1 | 2 = 1): string | null =>
  classic.cover ? `/classics/${classic.id}/${density === 2 ? "cover@2x.jpg" : "cover.jpg"}?v=${classic.cover}` : null

// Both cover sizes, for an <img srcset> with the width the cover is shown at.
export const classicCoverSrcSet = (classic: ClassicSummary): string | undefined =>
  classic.cover ? `${classicCoverUrl(classic)} 242w, ${classicCoverUrl(classic, 2)} 484w` : undefined

const withClassicsGenre = (classic: ClassicSummary) => [...classic.genres, CLASSICS_GENRE]

// The catalog runs genre by genre. Shown to someone who hasn't said what they like, it takes a book
// from each genre in turn, so the first row isn't all fantasy.
const SHELF_ORDER: ClassicSummary[] = (() => {
  const byGenre = new Map<string, ClassicSummary[]>()
  for (const classic of CLASSICS) {
    const genre = classic.genres[0] ?? ""
    byGenre.set(genre, [...(byGenre.get(genre) ?? []), classic])
  }
  const queues = [...byGenre.values()]
  const order: ClassicSummary[] = []
  while (order.length < CLASSICS.length) {
    for (const queue of queues) {
      const next = queue.shift()
      if (next) order.push(next)
    }
  }
  return order
})()

// The classics matching any of the reader's interests, best matches first with the genres they
// matched, then the rest a genre at a time.
export const rankClassics = (interests: string[]) => {
  const candidates = SHELF_ORDER.map((classic) => ({ ...classic, genres: withClassicsGenre(classic), heartCount: 0, hearted: false, updatedAt: "" }))
  const ranked = rankByInterests(candidates, interests)
  const picked = new Set(ranked.map(({ item }) => item.id))
  return {
    picks: ranked.map(({ item, matched }) => ({ classic: findClassic(item.id) as ClassicSummary, matched })),
    rest: SHELF_ORDER.filter((classic) => !picked.has(classic.id)),
  }
}

// How many classics have each genre, for choosing interests.
export const CLASSIC_GENRE_COUNTS = countGenres(CLASSICS.map((classic) => ({ genres: withClassicsGenre(classic) })))
