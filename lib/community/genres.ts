// Genres are free text, so matching compares a loose key ("Sci-Fi" and "science fiction" match). Used
// by the Library's genre filter and by the classics.

// The genres the classics are filed under (scripts/classics/titles.ts), and the ones a writer is offered.
export const SUGGESTED_GENRES = [
  "Fantasy",
  "Science Fiction",
  "Romance",
  "Mystery",
  "Thriller",
  "Horror",
  "Literary Fiction",
  "Historical Fiction",
  "Young Adult",
  "Short Story",
  "Poetry",
  "Memoir",
  "Essays",
  "Humor",
  "Adventure",
  "Cozy",
] as const

const ALIASES: Record<string, string> = {
  scifi: "sciencefiction",
  sf: "sciencefiction",
  ya: "youngadult",
  litfic: "literaryfiction",
  literary: "literaryfiction",
  histfic: "historicalfiction",
  historical: "historicalfiction",
  fanfic: "fanfiction",
  mg: "middlegrade",
}

const singular = (key: string) => {
  if (key.length > 4 && key.endsWith("ies")) return `${key.slice(0, -3)}y`
  if (key.length > 3 && key.endsWith("s") && !key.endsWith("ss")) return key.slice(0, -1)
  return key
}

// The key two genres match on: letters and digits only, any script, accents and plurals dropped.
// Empty for a genre with no letters or digits, which then matches nothing.
export const genreKey = (genre: string): string => {
  const key = singular(
    genre
      .normalize("NFKD")
      .replace(/\p{M}+/gu, "")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, ""),
  )
  return ALIASES[key] ?? key
}

export interface RankCandidate {
  id: string
  genres: string[]
  heartCount: number
  hearted: boolean
  updatedAt: string
}

const RECENT_DAYS = 30
const DAY_MS = 86_400_000

// Orders the books matching at least one interest: more matched genres first, then books the reader
// hasn't hearted yet (they're here to find something new), then readers' hearts, then the freshest.
// Returns each match with the book's own words for the genres it matched.
export const rankByInterests = <T extends RankCandidate>(
  candidates: T[],
  interests: string[],
  now = Date.now(),
): { item: T; matched: string[] }[] => {
  const wanted = new Set(interests.map(genreKey).filter(Boolean))
  if (wanted.size === 0) return []
  const scored = []
  for (const item of candidates) {
    const matched = item.genres.filter((genre, index, list) => {
      const key = genreKey(genre)
      return key && wanted.has(key) && list.findIndex((other) => genreKey(other) === key) === index
    })
    if (matched.length === 0) continue
    const age = Math.max(0, now - Date.parse(item.updatedAt)) / DAY_MS
    const fresh = Number.isFinite(age) && age < RECENT_DAYS ? 1 - age / RECENT_DAYS : 0
    const score = matched.length * 10 - (item.hearted ? 6 : 0) + Math.log2(1 + Math.max(0, item.heartCount)) + fresh * 2
    scored.push({ item, matched, score })
  }
  return scored
    .sort((left, right) => right.score - left.score || right.item.updatedAt.localeCompare(left.item.updatedAt))
    .map(({ item, matched }) => ({ item, matched }))
}

// The genres in use, most common first, each under the spelling used most.
export const countGenres = (books: { genres: string[] }[]): { name: string; count: number }[] => {
  const byKey = new Map<string, { count: number; spellings: Map<string, number> }>()
  for (const book of books) {
    const keys = new Set<string>()
    for (const genre of book.genres) {
      const key = genreKey(genre)
      if (!key) continue
      const entry = byKey.get(key) ?? { count: 0, spellings: new Map<string, number>() }
      entry.spellings.set(genre, (entry.spellings.get(genre) ?? 0) + 1)
      if (!keys.has(key)) entry.count += 1
      keys.add(key)
      byKey.set(key, entry)
    }
  }
  return Array.from(byKey.values())
    .map((entry) => ({
      name: Array.from(entry.spellings.entries()).sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))[0][0],
      count: entry.count,
    }))
    .sort((left, right) => right.count - left.count || left.name.localeCompare(right.name))
}

// Lists of genre counts as one, most common first, each genre under the first spelling seen.
export const mergeGenreCounts = (...lists: { name: string; count: number }[][]): { name: string; count: number }[] => {
  const byKey = new Map<string, { name: string; count: number }>()
  for (const list of lists) {
    for (const genre of list) {
      const key = genreKey(genre.name)
      if (!key) continue
      const entry = byKey.get(key)
      if (entry) entry.count += genre.count
      else byKey.set(key, { name: genre.name, count: genre.count })
    }
  }
  return Array.from(byKey.values()).sort((left, right) => right.count - left.count || left.name.localeCompare(right.name))
}
