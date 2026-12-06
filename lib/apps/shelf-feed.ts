// The Shelf feed app's feed: new books and new chapters on the circle's shelf, as a title and a link and
// nothing more (no blurb, no author, no words of the book), written as Atom and as RSS 2.0 so any feed reader
// takes it. `shelfEntries` decides what is news; `buildAtom` and `buildRss` write it.
//
// What is news is what the shelf shows the reader: books published for the circle (not unlisted ones, which
// stay with people who have the link), by writers the reader hasn't blocked and who haven't blocked them, and
// not the reader's own. A book is news when it comes out; a chapter added later is news when it is added
// (chapters that came out with the book are part of the book). Newest first, at most MAX_ENTRIES.
//
// XML is written by hand with every text escaped and characters XML can't hold dropped, so a title with an
// ampersand or a stray control character never makes a feed that readers refuse.
//
// No "server-only" and no imports of the server, so the tests can reach it.

import type { PublishedWork } from "../community/types"

export const MAX_ENTRIES = 50

export interface FeedEntry {
  // Stays the same for the same news: the book's address, with the chapter's id after a # for a chapter.
  id: string
  title: string
  link: string
  // An ISO instant: when the book or chapter came out.
  updated: string
}

export interface FeedInfo {
  // The circle's name.
  title: string
  // The feed's own address, and the circle's shelf the feed is about.
  self: string
  home: string
  // An ISO instant: the newest entry, or when the feed was written if there are none.
  updated: string
}

type ShelfWork = Pick<PublishedWork, "id" | "ownerId" | "title" | "mode" | "publishedAt" | "chapters" | "chapterDates">

export interface ShelfOptions {
  // The circle's address without a trailing slash: "https://circle.example".
  origin: string
  // The reader, and everyone who is blocked from them or blocked them.
  readerId: string
  blocked: ReadonlySet<string>
}

/** The news on the shelf for one reader, newest first. */
export function shelfEntries(works: ShelfWork[], options: ShelfOptions): FeedEntry[] {
  const entries: FeedEntry[] = []
  for (const work of works) {
    if (work.mode === "unlisted" || work.ownerId === options.readerId || options.blocked.has(work.ownerId)) continue
    const link = `${options.origin}/books/${encodeURIComponent(work.id)}`
    entries.push({ id: link, title: `New book: ${work.title}`, link, updated: work.publishedAt })
    const dates = work.chapterDates ?? {}
    for (const chapter of work.chapters) {
      const added = dates[chapter.id]
      // The chapters a book came out with are the book's news, not their own.
      if (chapter.kind !== "chapter" || !added || added === work.publishedAt) continue
      entries.push({ id: `${link}#${encodeURIComponent(chapter.id)}`, title: `New chapter: ${chapter.title} (${work.title})`, link, updated: added })
    }
  }
  return entries
    .filter((entry) => !Number.isNaN(Date.parse(entry.updated)))
    .sort((left, right) => right.updated.localeCompare(left.updated) || left.id.localeCompare(right.id))
    .slice(0, MAX_ENTRIES)
}

/* ---------- writing the XML ---------------------------------------------------------------------- */

// Characters XML 1.0 can't hold at all, even escaped.
const NOT_XML = /[^\u0009\u000a\u000d -퟿-�\u{10000}-\u{10ffff}]/gu

/** Text for inside an element or an attribute: the five characters XML reserves are escaped, and characters XML can't hold are dropped. */
export function xmlEscape(text: string): string {
  return text
    .replace(NOT_XML, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;")
}

const rfc3339 = (iso: string) => new Date(iso).toISOString()
const rfc822 = (iso: string) => new Date(iso).toUTCString()

const SUBTITLE = (circle: string) => `New books and chapters on the shelf at ${circle}. Titles and links only.`

/** The feed as Atom (RFC 4287). */
export function buildAtom(info: FeedInfo, entries: FeedEntry[]): string {
  const lines = [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<feed xmlns="http://www.w3.org/2005/Atom">',
    `  <title>${xmlEscape(`${info.title}: the shelf`)}</title>`,
    `  <subtitle>${xmlEscape(SUBTITLE(info.title))}</subtitle>`,
    `  <id>${xmlEscape(info.self)}</id>`,
    `  <link rel="self" type="application/atom+xml" href="${xmlEscape(info.self)}"/>`,
    `  <link rel="alternate" type="text/html" href="${xmlEscape(info.home)}"/>`,
    `  <updated>${rfc3339(info.updated)}</updated>`,
    `  <author><name>${xmlEscape(info.title)}</name></author>`,
    "  <generator>Ascrivia</generator>",
  ]
  for (const entry of entries) {
    lines.push(
      "  <entry>",
      `    <title>${xmlEscape(entry.title)}</title>`,
      `    <id>${xmlEscape(entry.id)}</id>`,
      `    <link rel="alternate" type="text/html" href="${xmlEscape(entry.link)}"/>`,
      `    <updated>${rfc3339(entry.updated)}</updated>`,
      "  </entry>",
    )
  }
  lines.push("</feed>")
  return `${lines.join("\n")}\n`
}

/** The same feed as RSS 2.0. */
export function buildRss(info: FeedInfo, entries: FeedEntry[]): string {
  const lines = [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    "  <channel>",
    `    <title>${xmlEscape(`${info.title}: the shelf`)}</title>`,
    `    <link>${xmlEscape(info.home)}</link>`,
    `    <description>${xmlEscape(SUBTITLE(info.title))}</description>`,
    `    <atom:link rel="self" type="application/rss+xml" href="${xmlEscape(info.self)}"/>`,
    `    <lastBuildDate>${rfc822(info.updated)}</lastBuildDate>`,
    "    <ttl>360</ttl>",
    "    <generator>Ascrivia</generator>",
  ]
  for (const entry of entries) {
    lines.push(
      "    <item>",
      `      <title>${xmlEscape(entry.title)}</title>`,
      `      <link>${xmlEscape(entry.link)}</link>`,
      `      <guid isPermaLink="false">${xmlEscape(entry.id)}</guid>`,
      `      <pubDate>${rfc822(entry.updated)}</pubDate>`,
      "    </item>",
    )
  }
  lines.push("  </channel>", "</rss>")
  return `${lines.join("\n")}\n`
}
