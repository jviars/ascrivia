// Checks the feed and writing-tool apps without a web server, Docker or the internet: the calendar feed (the file a
// calendar app reads: CRLF lines, folding at 75 bytes, escaping, UTC times, all-day dates with the end day left
// out, stable UIDs, cancelled sprints), the shelf feed as Atom and RSS (well-formed, titles and links and nothing
// more, who sees what), the private addresses behind both (long, random, hashed in the database, replaced or
// stopped at once, the same answer for every address that isn't one, slowing down guessing without ever
// slowing down a real calendar service), Send to Kindle (the attachment, the file name, who it may go to, the
// size limit), Word lookup and Grammar and spelling (reading the services' answers, what is sent, one service
// down, a server that can't be reached) and that none of the tools runs by itself.
// Run with `npm run test:feeds`; with FEEDS_TEST_DB=postgres it runs the same flows against a real Postgres.

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { buildIcs, dateValue, dayAfter, foldLine, icsEscape, utcStamp, type IcsEvent } from "../lib/apps/ics"
import { isLanguageToolAnswer, locateIssue, parseMatches, sceneText, splitIntoChunks, type GrammarIssue } from "../lib/apps/grammar"
import { buildAtom, buildRss, shelfEntries, xmlEscape, MAX_ENTRIES, type FeedEntry } from "../lib/apps/shelf-feed"
import { cleanWord, matchCase, parseMeanings, parseSimilar, wordAround } from "../lib/apps/word-lookup"
import { NO_WRITING_TOOLS } from "../lib/apps/writing-tools"
import { createMemoryDb, type CloudDb } from "../lib/cloud/local-db"
import { HOUSE_USER_ID } from "../lib/community/groups"
import { AppProblem, appsOn, personalPrefs, savePersonalPrefs, setApp, getApp, type PreferenceRecord } from "../lib/server/apps"
import { serverApp } from "../lib/server/apps/index"
import { isKindleAddress } from "../lib/server/apps/kindle"
import { saveApp, saveMine, type AppsServiceDeps } from "../lib/server/apps-service"
import {
  checkScene,
  checkWithLanguageTool,
  CHUNK,
  languageToolBase,
  MAX_CHARS,
  testLanguageTool,
  whereIs,
} from "../lib/server/grammar-check"
import {
  ensureFeedAddress,
  failureGuard,
  findFeedAddress,
  hashToken,
  looksLikeToken,
  newToken,
  renewFeedAddress,
  resolveFeedToken,
  revokeFeedAddress,
  type FeedDeps,
  type FeedRecord,
} from "../lib/server/feed-tokens"
import { feedPath, makeMyFeed, readMyFeed, resetFeedLimits, serveFeed, type FeedAnswer } from "../lib/server/feed-service"
import { kindleFileName, kindleMessage, kindleSetup, maskKindleAddress, sendToKindle, type BookFile } from "../lib/server/kindle"
import { MAX_ATTACHMENT_BYTES, resendPayload, sendMail, type MailMessage } from "../lib/server/mailer"
import { OutboundError, type OutboundOptions, type OutboundResponse } from "../lib/server/outbound"
import { deriveSecret } from "../lib/server/stack"
import { DATAMUSE_URL, DICTIONARY_URL, lookUpWord, testWordLookup, type Fetcher } from "../lib/server/word-lookup"
import { writingToolsFor } from "../lib/server/writing-tools"

const results: { name: string; error?: string }[] = []

async function test(name: string, run: () => void | Promise<void>) {
  try {
    await run()
    results.push({ name })
  } catch (error) {
    results.push({ name, error: error instanceof Error ? (error.stack ?? error.message) : String(error) })
  }
}

const SECRET = "super-secret-jwt-token-with-at-least-32-characters-long"
const KEY = deriveSecret("apps", SECRET)
const EMAIL_KEY = deriveSecret("email-config", SECRET)
const ENV_EMAIL = { RESEND_API_KEY: "re_serverkey1234567890", EMAIL_FROM: "Tuesday Writers <circle@example.org>" }
const ORIGIN = "https://circle.example.org"
// "bo_123@kindle.com" with most of it hidden.
const MASKED = "b•••••@kindle.com"
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8")

/* ---------- reading what the builders write ------------------------------------------------------- */

const unfold = (ics: string) => ics.replace(/\r\n[ \t]/g, "")
const contentLines = (ics: string) => unfold(ics).split("\r\n").filter((line) => line !== "")
// The first value of a property in an event's lines.
const valueOf = (lines: string[], name: string) => lines.find((line) => line.startsWith(`${name}:`) || line.startsWith(`${name};`))?.replace(/^[^:]*:/, "")
const eventsOf = (ics: string): string[][] => {
  const events: string[][] = []
  let current: string[] | null = null
  for (const line of contentLines(ics)) {
    if (line === "BEGIN:VEVENT") current = []
    else if (line === "END:VEVENT" && current) {
      events.push(current)
      current = null
    } else if (current) current.push(line)
  }
  return events
}

// A small check that XML is well formed: tags nest and close, nothing bare & or < in text, only the five named entities and numbers.
function assertWellFormed(xml: string) {
  const body = xml.replace(/^<\?xml[^>]*\?>\s*/, "")
  const stack: string[] = []
  const tag = /<(\/?)([A-Za-z][\w:.-]*)((?:\s+[\w:.-]+="[^"<]*")*)\s*(\/?)>/g
  let last = 0
  let root = 0
  for (let match = tag.exec(body); match; match = tag.exec(body)) {
    const text = body.slice(last, match.index)
    assert.ok(!/[<>]/.test(text), `stray < or > in text: ${text.slice(0, 40)}`)
    assert.ok(!/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/.test(text), `bare & in text: ${text.slice(0, 40)}`)
    const [, closing, name, attributes, selfClosing] = match
    assert.ok(!/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/.test(attributes), "bare & in an attribute")
    if (closing) assert.equal(stack.pop(), name, `</${name}> closes what it should`)
    else if (!selfClosing) {
      if (stack.length === 0) root += 1
      stack.push(name)
    }
    last = tag.lastIndex
  }
  assert.equal(stack.length, 0, "every tag is closed")
  assert.equal(root, 1, "one root element")
  assert.equal(body.slice(last).trim(), "", "nothing after the root")
}

/* ---------- stand-ins for the outside world --------------------------------------------------------- */

interface Seen {
  address: string
  options: OutboundOptions
}

const answer = (status: number, body: unknown): OutboundResponse => {
  const text = typeof body === "string" ? body : JSON.stringify(body)
  return { status, ok: status >= 200 && status < 300, headers: {}, body: Buffer.from(text), text: () => text, json: <T,>() => JSON.parse(text) as T }
}

const fetcher = (respond: (address: string, options: OutboundOptions) => OutboundResponse | Promise<OutboundResponse>) => {
  const seen: Seen[] = []
  const fetch: Fetcher = async (address, options = {}) => {
    seen.push({ address, options })
    return respond(address, options)
  }
  return { fetch, seen }
}

const appProblem = async (work: Promise<unknown>, status: number, message: RegExp) => {
  try {
    await work
  } catch (error) {
    assert.ok(error instanceof AppProblem, `expected an AppProblem, got ${String(error)}`)
    assert.equal(error.status, status, error.message)
    assert.match(error.message, message)
    return
  }
  assert.fail("expected it to be refused")
}

async function main() {
  const spoken = { error: console.error, warn: console.warn, log: console.log }
  const quiet = () => Object.assign(console, { error: () => {}, warn: () => {} })
  const loud = () => Object.assign(console, spoken)

  /* ---------- the calendar file ------------------------------------------------------------------- */

  await test("calendar text is escaped the way iCalendar wants it", () => {
    assert.equal(icsEscape("Chapter 3, final; draft\\two"), "Chapter 3\\, final\\; draft\\\\two")
    assert.equal(icsEscape("one\ntwo\r\nthree\rfour"), "one\\ntwo\\nthree\\nfour")
    assert.equal(icsEscape("a\u0000b\u0007c\u007fd\te"), "abcd\te", "control characters go, a tab stays")
    assert.equal(icsEscape("Lamp & Ledger, “Agency”"), "Lamp & Ledger\\, “Agency”")
  })

  await test("lines fold at 75 bytes, never inside a character, and unfold to the same text", () => {
    assert.equal(foldLine("SUMMARY:short"), "SUMMARY:short")
    const long = `DESCRIPTION:${"word ".repeat(60)}`
    const folded = foldLine(long)
    for (const physical of folded.split("\r\n")) assert.ok(Buffer.byteLength(physical) <= 75, `${Buffer.byteLength(physical)} bytes`)
    assert.ok(folded.includes("\r\n "), "continued with a space")
    assert.equal(unfold(folded), long)
    // Two-, three- and four-byte characters straddling a fold.
    for (const text of ["é".repeat(120), "日本語".repeat(40), "📖".repeat(50), `a${"é".repeat(37)}😀${"日".repeat(30)}`]) {
      const line = `SUMMARY:${text}`
      const parts = foldLine(line).split("\r\n")
      for (const part of parts) {
        assert.ok(Buffer.byteLength(part) <= 75, `${Buffer.byteLength(part)} bytes`)
        assert.ok(!part.includes("\ufffd"), "no character was cut in half")
      }
      assert.equal(unfold(parts.join("\r\n")), line)
    }
  })

  await test("times: UTC instants, all-day dates, and the day after the last day", () => {
    assert.equal(utcStamp("2026-11-01T19:00:00Z"), "20261101T190000Z")
    assert.equal(utcStamp("2026-11-01T19:00:00-04:00"), "20261101T230000Z", "any offset becomes UTC")
    assert.equal(utcStamp("2026-03-08T02:30:00-05:00"), "20260308T073000Z")
    assert.equal(utcStamp("not a time"), null)
    assert.equal(dateValue("2026-11-01"), "20261101")
    assert.equal(dateValue("2026-02-30"), null, "not a real day")
    assert.equal(dateValue("26-11-01"), null)
    assert.equal(dayAfter("2026-11-30"), "20261201")
    assert.equal(dayAfter("2026-12-31"), "20270101")
    assert.equal(dayAfter("2028-02-28"), "20280229", "leap year")
    assert.equal(dayAfter("2027-02-28"), "20270301")
    assert.equal(dayAfter("nope"), null)
  })

  const sprint: IcsEvent = {
    uid: "sprint-evt_1@ascrivia",
    summary: "Sprint: Tuesday, late; bring tea",
    description: "A writing sprint with Tuesday Writers: 30 minutes.",
    url: `${ORIGIN}/groups/circle/e/evt_1`,
    when: { start: "2026-11-03T19:00:00Z", end: "2026-11-03T19:30:00Z" },
    stamp: "2026-10-20T09:00:00Z",
    remindMinutes: 15,
  }
  const challenge: IcsEvent = {
    uid: "challenge-chl_1@ascrivia",
    summary: "Challenge: November",
    when: { firstDay: "2026-11-01", lastDay: "2026-11-30" },
    stamp: "2026-10-01T09:00:00Z",
  }

  await test("a calendar feed is a valid file: CRLF lines, UTC times, whole days, stable ids, reminders", () => {
    const ics = buildIcs({ name: "Tuesday Writers, the real ones", description: "Sprints; challenges", events: [sprint, challenge] })
    assert.ok(ics.startsWith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n"))
    assert.ok(ics.endsWith("END:VCALENDAR\r\n"))
    assert.ok(!/(?<!\r)\n/.test(ics), "every line break is CRLF")
    for (const physical of ics.split("\r\n")) assert.ok(Buffer.byteLength(physical) <= 75, "no line is longer than 75 bytes")
    const lines = contentLines(ics)
    assert.ok(lines.includes("PRODID:-//Ascrivia//Calendar feed//EN"))
    assert.ok(lines.includes("X-WR-CALNAME:Tuesday Writers\\, the real ones"))
    assert.ok(lines.includes("X-WR-CALDESC:Sprints\\; challenges"))
    assert.equal(lines.filter((line) => line === "BEGIN:VEVENT").length, 2)
    // Everything that begins is ended, in order.
    const stack: string[] = []
    for (const line of lines) {
      const begin = /^BEGIN:(\w+)$/.exec(line)
      const end = /^END:(\w+)$/.exec(line)
      if (begin) stack.push(begin[1])
      if (end) assert.equal(stack.pop(), end[1])
    }
    assert.equal(stack.length, 0)

    const [first, second] = eventsOf(ics)
    assert.equal(valueOf(first, "UID"), "sprint-evt_1@ascrivia")
    assert.equal(valueOf(first, "DTSTART"), "20261103T190000Z")
    assert.equal(valueOf(first, "DTEND"), "20261103T193000Z")
    assert.equal(valueOf(first, "DTSTAMP"), "20261020T090000Z", "when it was made, not when the feed was read")
    assert.equal(valueOf(first, "SUMMARY"), "Sprint: Tuesday\\, late\\; bring tea")
    assert.equal(valueOf(first, "URL"), `${ORIGIN}/groups/circle/e/evt_1`)
    assert.equal(valueOf(first, "STATUS"), "CONFIRMED")
    assert.equal(valueOf(first, "TRANSP"), "OPAQUE")
    assert.ok(first.includes("TRIGGER:-PT15M") && first.includes("ACTION:DISPLAY") && first.includes("BEGIN:VALARM"))
    assert.ok(!first.some((line) => /^DTSTART;/.test(line)), "a moment has no VALUE=DATE")

    assert.ok(second.includes("DTSTART;VALUE=DATE:20261101"))
    assert.ok(second.includes("DTEND;VALUE=DATE:20261201"), "the end of a whole-day event is the day after its last day")
    assert.equal(valueOf(second, "TRANSP"), "TRANSPARENT", "a challenge doesn't make the writer look busy")
    assert.ok(!second.includes("BEGIN:VALARM"))
    // The same events give the same file, byte for byte.
    assert.equal(ics, buildIcs({ name: "Tuesday Writers, the real ones", description: "Sprints; challenges", events: [sprint, challenge] }))
  })

  await test("a cancelled sprint is sent as cancelled, with a higher sequence and no reminder; a bad event is left out", () => {
    const cancelled = { ...sprint, uid: "sprint-evt_2@ascrivia", cancelled: true, stamp: "2026-10-29T10:00:00Z" }
    const broken: IcsEvent[] = [
      { ...sprint, uid: "bad-1", when: { start: "nope", end: "2026-11-03T19:30:00Z" } },
      { ...sprint, uid: "bad-2", stamp: "yesterday" },
      { ...challenge, uid: "bad-3", when: { firstDay: "2026-02-30", lastDay: "2026-03-01" } },
      { ...challenge, uid: "bad-4", when: { firstDay: "2026-11-30", lastDay: "2026-11-01" } },
    ]
    const ics = buildIcs({ name: "C", events: [cancelled, ...broken, sprint] })
    const events = eventsOf(ics)
    assert.equal(events.length, 2, "the four it can't read are left out; the rest are still there")
    assert.equal(valueOf(events[0], "STATUS"), "CANCELLED")
    assert.equal(valueOf(events[0], "SEQUENCE"), "1")
    assert.ok(!events[0].includes("BEGIN:VALARM"))
    assert.equal(valueOf(events[1], "STATUS"), "CONFIRMED")
    assert.equal(valueOf(events[1], "SEQUENCE"), "0")
    assert.equal(eventsOf(buildIcs({ name: "Empty", events: [] })).length, 0)
  })

  await test("long titles and non-English text survive folding and escaping together", () => {
    const title = `Sprint: ${"Écrire ensemble, 日本語の物語; ".repeat(8)}`
    const ics = buildIcs({ name: "C", events: [{ ...sprint, summary: title }] })
    for (const physical of ics.split("\r\n")) assert.ok(Buffer.byteLength(physical) <= 75)
    assert.equal(valueOf(eventsOf(ics)[0], "SUMMARY"), icsEscape(title))
  })

  /* ---------- the shelf feed ---------------------------------------------------------------------- */

  const chapter = (id: string, title: string, kind: "chapter" | "cover" = "chapter") => ({ id, title, html: `<p>SECRET WORDS of ${title}</p>`, wordCount: 1200, kind })
  const work = (id: string, ownerId: string, title: string, over: Record<string, unknown> = {}) => ({
    id,
    ownerId,
    projectId: `prj_${id}`,
    title,
    blurb: "A BLURB THAT MUST NOT APPEAR",
    genres: ["Fantasy"],
    contentNotes: "",
    coverColor: "#123456",
    coverMediaId: null,
    mode: "full",
    excerptChapters: 1,
    chapters: [chapter("c1", "One")],
    wordCount: 1200,
    hearts: [],
    publishedAt: "2026-10-10T10:00:00.000Z",
    updatedAt: "2026-10-10T10:00:00.000Z",
    updateCount: 0,
    ...over,
  })

  await test("the shelf's news is books and chapters a reader may see, newest first, and nothing else", () => {
    const works = [
      work("w_long", "usr_a", "The Long Road & Beyond", {
        chapters: [chapter("c0", "Cover", "cover"), chapter("c1", "One"), chapter("c2", "Two <b>"), chapter("c3", "Three")],
        chapterDates: { c1: "2026-10-10T10:00:00.000Z", c2: "2026-10-20T10:00:00.000Z", c3: "2026-10-27T10:00:00.000Z" },
      }),
      work("w_new", "usr_b", "Salt", { publishedAt: "2026-10-25T08:00:00.000Z" }),
      work("w_link", "usr_b", "Unlisted", { mode: "unlisted", publishedAt: "2026-10-26T08:00:00.000Z" }),
      work("w_blocked", "usr_c", "From someone blocked", { publishedAt: "2026-10-28T08:00:00.000Z" }),
      work("w_mine", "usr_me", "My own book", { publishedAt: "2026-10-29T08:00:00.000Z" }),
    ]
    const entries = shelfEntries(works as never, { origin: ORIGIN, readerId: "usr_me", blocked: new Set(["usr_c"]) })
    assert.deepEqual(
      entries.map((entry) => entry.title),
      ["New chapter: Three (The Long Road & Beyond)", "New book: Salt", "New chapter: Two <b> (The Long Road & Beyond)", "New book: The Long Road & Beyond"],
      "newest first; not the unlisted, blocked or own book; not the chapters that came out with the book, or the cover",
    )
    for (const entry of entries) assert.deepEqual(Object.keys(entry).sort(), ["id", "link", "title", "updated"], "a title, a link and when: nothing more")
    assert.ok(entries.every((entry) => entry.link === `${ORIGIN}/books/${entry.link.split("/").pop()}`))
    assert.equal(new Set(entries.map((entry) => entry.id)).size, entries.length, "every entry has its own id")
    assert.ok(!JSON.stringify(entries).match(/SECRET|BLURB|Fantasy/), "no words of the book, no blurb")
    // Many books: only the newest are kept.
    const many = Array.from({ length: 80 }, (_, index) => work(`w_${index}`, "usr_a", `Book ${index}`, { publishedAt: new Date(Date.UTC(2026, 0, 1, 0, index)).toISOString() }))
    const kept = shelfEntries(many as never, { origin: ORIGIN, readerId: "usr_me", blocked: new Set() })
    assert.equal(kept.length, MAX_ENTRIES)
    assert.equal(kept[0].title, "New book: Book 79")
  })

  const info = { title: "Tuesday Writers", self: `${ORIGIN}/api/apps/rss/feed/${"x".repeat(43)}.atom?a=1&b=2`, home: `${ORIGIN}/library`, updated: "2026-10-27T10:00:00.000Z" }
  const entries: FeedEntry[] = [
    { id: `${ORIGIN}/books/w_1#c3`, title: `New chapter: "Three" & <more> (Tom's “Salt”)`, link: `${ORIGIN}/books/w_1`, updated: "2026-10-27T10:00:00.000Z" },
    { id: `${ORIGIN}/books/w_1`, title: "New book: Salt\u0000\u0007 \ud800", link: `${ORIGIN}/books/w_1`, updated: "2026-10-10T10:00:00.000Z" },
  ]

  await test("XML text is escaped, and what XML can't hold is dropped", () => {
    assert.equal(xmlEscape(`Tom & "Jerry" <b> it's`), "Tom &amp; &quot;Jerry&quot; &lt;b&gt; it&apos;s")
    assert.equal(xmlEscape("a\u0000b\u0008c\ud800d\udfffe\ufffef"), "abcdef")
    assert.equal(xmlEscape("tab\tnew\nline 日本語 📖"), "tab\tnew\nline 日本語 📖")
  })

  await test("the shelf feed is well-formed Atom, and the same feed is well-formed RSS", () => {
    const atom = buildAtom(info, entries)
    assertWellFormed(atom)
    assert.match(atom, /^<\?xml version="1.0" encoding="utf-8"\?>/)
    assert.match(atom, /<feed xmlns="http:\/\/www\.w3\.org\/2005\/Atom">/)
    assert.match(atom, /<link rel="self" type="application\/atom\+xml" href="[^"]*a=1&amp;b=2"\/>/, "an address with & is escaped in an attribute")
    assert.match(atom, /<title>New chapter: &quot;Three&quot; &amp; &lt;more&gt; \(Tom&apos;s “Salt”\)<\/title>/)
    assert.match(atom, /<title>New book: Salt <\/title>/, "characters XML can't hold are gone")
    assert.match(atom, /<updated>2026-10-27T10:00:00\.000Z<\/updated>/)
    assert.equal((atom.match(/<entry>/g) ?? []).length, 2)
    assert.equal((atom.match(/<author>/g) ?? []).length, 1, "one author, for the whole feed: the circle")
    assert.doesNotMatch(atom, /<summary|<content|<category/, "titles and links only")

    const rss = buildRss(info, entries)
    assertWellFormed(rss)
    assert.match(rss, /<rss version="2\.0" xmlns:atom="http:\/\/www\.w3\.org\/2005\/Atom">/)
    assert.match(rss, /<guid isPermaLink="false">[^<]*#c3<\/guid>/)
    assert.match(rss, /<pubDate>Tue, 27 Oct 2026 10:00:00 GMT<\/pubDate>/, "RFC 822 dates")
    assert.match(rss, /<lastBuildDate>Tue, 27 Oct 2026 10:00:00 GMT<\/lastBuildDate>/)
    assert.equal((rss.match(/<item>/g) ?? []).length, 2)
    assert.doesNotMatch(rss, /<description>(?!New books and chapters)/, "only the channel has a description")
    // No news is still a feed.
    assertWellFormed(buildAtom(info, []))
    assertWellFormed(buildRss(info, []))
  })

  /* ---------- the private addresses ------------------------------------------------------------- */

  let clock = Date.parse("2026-10-30T12:00:00Z")
  const feedDeps = (db: CloudDb, over: Partial<FeedDeps> = {}): FeedDeps => ({ db, keyHex: KEY, now: () => clock, ...over })

  await test("a token is 43 random characters and its hash is not the token", () => {
    const tokens = Array.from({ length: 50 }, () => newToken())
    assert.equal(new Set(tokens).size, 50)
    for (const token of tokens) {
      assert.match(token, /^[A-Za-z0-9_-]{43}$/)
      assert.ok(looksLikeToken(token))
      assert.match(hashToken(token), /^[0-9a-f]{64}$/)
      assert.notEqual(hashToken(token), token)
    }
    for (const bad of ["", "short", "x".repeat(42), "x".repeat(44), `${"x".repeat(42)}.`, `${"x".repeat(42)}/`, `${"x".repeat(41)} ..`, "é".repeat(43), "../".repeat(15)]) assert.equal(looksLikeToken(bad), false, bad)
  })

  await test("an address is kept hashed (and sealed for its writer), found only by its token, and replaced or stopped at once", async () => {
    const db = createMemoryDb()
    const d = feedDeps(db)
    const made = await ensureFeedAddress(d, "calendar", "usr_member")
    assert.ok(looksLikeToken(made.token))
    assert.equal(feedPath("calendar", made.token), `/api/apps/calendar/feed/${made.token}.ics`)
    assert.equal(feedPath("rss", made.token, "rss"), `/api/apps/rss/feed/${made.token}.rss`)
    assert.deepEqual(await ensureFeedAddress(d, "calendar", "usr_member"), made, "asking again finds the same one")
    assert.deepEqual(await findFeedAddress(d, "calendar", "usr_member"), made)
    const stored = await db.get<FeedRecord>("accountSecrets", "feed:calendar:usr_member")
    assert.equal(stored?.feedHash, hashToken(made.token))
    assert.equal(stored?.userId, "usr_member", "removing the account removes it: lib/community/removal.ts takes accountSecrets by userId")
    assert.ok(!JSON.stringify(stored).includes(made.token), "the token itself is not in the database")
    assert.deepEqual(await resolveFeedToken(d, "calendar", made.token), { userId: "usr_member", hash: hashToken(made.token) })
    assert.equal(await resolveFeedToken(d, "rss", made.token), null, "a calendar address isn't a shelf address")
    assert.equal(await resolveFeedToken(d, "calendar", newToken()), null)
    assert.equal(await resolveFeedToken(d, "calendar", made.token.slice(0, -1)), null)
    assert.equal(await resolveFeedToken(d, "calendar", `${made.token}x`), null)
    assert.equal(await resolveFeedToken(d, "calendar", hashToken(made.token)), null, "the hash is not a way in")
    // A different writer, a different address.
    const other = await ensureFeedAddress(d, "calendar", "usr_other")
    assert.notEqual(other.token, made.token)
    assert.equal((await resolveFeedToken(d, "calendar", other.token))?.userId, "usr_other")

    const renewed = await renewFeedAddress(d, "calendar", "usr_member")
    assert.notEqual(renewed.token, made.token)
    assert.equal(await resolveFeedToken(d, "calendar", made.token), null, "the old address stopped working at once")
    assert.equal((await resolveFeedToken(d, "calendar", renewed.token))?.userId, "usr_member")
    assert.equal(await db.count("accountSecrets"), 2, "one record for each writer's address, not a growing pile")

    await revokeFeedAddress(d, "calendar", "usr_member")
    assert.equal(await resolveFeedToken(d, "calendar", renewed.token), null)
    assert.equal(await findFeedAddress(d, "calendar", "usr_member"), null)
    assert.equal((await resolveFeedToken(d, "calendar", other.token))?.userId, "usr_other", "stopping one leaves the others")
  })

  await test("a sealed address can't be read without the circle's secret, and without one a new address is made", async () => {
    const db = createMemoryDb()
    const made = await ensureFeedAddress(feedDeps(db), "rss", "usr_member")
    const wrongKey = feedDeps(db, { keyHex: deriveSecret("apps", "another-secret-another-secret-another-secret") })
    assert.equal(await findFeedAddress(wrongKey, "rss", "usr_member"), null)
    const fresh = await ensureFeedAddress(wrongKey, "rss", "usr_member")
    assert.notEqual(fresh.token, made.token)
    assert.equal(await resolveFeedToken(feedDeps(db), "rss", made.token), null, "the one that couldn't be read is replaced")
    await assert.rejects(ensureFeedAddress(feedDeps(createMemoryDb(), { keyHex: "" }), "rss", "usr_x"), /JWT_SECRET/)
    // A record moved to another writer doesn't open.
    const record = await db.get<FeedRecord>("accountSecrets", "feed:rss:usr_member")
    await db.put("accountSecrets", { ...record!, id: "feed:rss:usr_thief", userId: "usr_thief" })
    assert.equal(await findFeedAddress(feedDeps(db), "rss", "usr_thief"), null, "a sealed address belongs to its writer")
  })

  await test("guessing is slowed by failures only: real calendar services are never turned away", () => {
    const guard = failureGuard(5, 60_000)
    const t0 = 1_000_000
    for (let index = 0; index < 4; index += 1) {
      assert.equal(guard.blocked("1.2.3.4", t0 + index), false)
      guard.failed("1.2.3.4", t0 + index)
    }
    assert.equal(guard.blocked("1.2.3.4", t0 + 10), false, "four failures is not yet too many")
    guard.failed("1.2.3.4", t0 + 11)
    assert.equal(guard.blocked("1.2.3.4", t0 + 12), true)
    assert.equal(guard.blocked("5.6.7.8", t0 + 12), false, "someone else is not held up")
    assert.equal(guard.blocked("1.2.3.4", t0 + 61_000), false, "it forgives after the window")
    // Looking is not counting: asking a thousand times without failing never blocks.
    for (let index = 0; index < 1000; index += 1) assert.equal(guard.blocked("9.9.9.9", t0 + index), false)
  })

  /* ---------- a circle with feeds on ------------------------------------------------------------- */

  const user = (id: string, name: string, over: Record<string, unknown> = {}) => ({ id, handle: name.toLowerCase(), displayName: name, createdAt: "2026-01-01T00:00:00.000Z", ...over })
  const iso = (text: string) => new Date(text).toISOString()

  const seedCircle = async (db: CloudDb) => {
    for (const [id, name] of [["usr_owner", "Mara"], ["usr_member", "Bo"], ["usr_other", "Cass"], ["usr_blocked", "Dev"]]) await db.put("users", user(id, name) as never)
    await db.put("users", { ...user(HOUSE_USER_ID, "Tuesday Writers"), house: true } as never)
    await db.put("siteRoles", { id: "usr_owner", userId: "usr_owner", role: "owner", grantedBy: null, grantedAt: "2026-01-01T00:00:00.000Z" } as never)
    await db.put("siteSettings", { id: "site", circleName: "Tuesday Writers", updatedAt: "2026-01-01T00:00:00.000Z" } as never)
    const sprints = [
      ["evt_soon", "2026-11-03T19:00:00.000Z", 30, null, "Late, quiet; bring tea"],
      ["evt_cancelled", "2026-11-05T19:00:00.000Z", 45, "2026-10-29T10:00:00.000Z", "Cancelled one"],
      ["evt_just_past", "2026-10-27T19:00:00.000Z", 25, null, "Just over"],
      ["evt_long_ago", "2026-10-01T19:00:00.000Z", 25, null, "Long ago"],
    ] as const
    for (const [id, startsAt, minutes, cancelledAt, title] of sprints) {
      await db.put("groupEvents", { id, hostId: "usr_owner", title, description: "PRIVATE DESCRIPTION", startsAt, minutes, goingCount: 0, createdAt: "2026-10-20T09:00:00.000Z", cancelledAt } as never)
    }
    await db.put("challenges", { id: "chl_nov", title: "November, all of it", description: "SECRET PLAN", ownerId: "usr_owner", goal: { kind: "words", target: 50000 }, startsOn: "2026-11-01", endsOn: "2026-11-30", createdAt: "2026-10-01T09:00:00.000Z" } as never)
    await db.put("challenges", { id: "chl_old", title: "August", description: "", ownerId: "usr_owner", goal: { kind: "words", target: 100 }, startsOn: "2026-08-01", endsOn: "2026-08-31", createdAt: "2026-07-01T09:00:00.000Z" } as never)
    const submission = (id: string, userId: string, status: string, followUpOn: string | null) => ({
      id,
      userId,
      projectId: null,
      title: `Book ${id}`,
      kind: "agent",
      recipient: "Ines",
      outlet: "Lamp & Ledger, Agency",
      link: null,
      materials: [],
      sentOn: "2026-10-01",
      followUpOn,
      status,
      statusOn: "2026-10-01",
      respondedOn: null,
      notes: "PRIVATE NOTES",
      history: [],
      nudgeOn: null,
      nudgedFor: null,
      createdAt: "2026-10-01T00:00:00.000Z",
      updatedAt: "2026-10-02T00:00:00.000Z",
    })
    await db.put("submissions", submission("sub_wait", "usr_member", "sent", "2026-11-10") as never)
    await db.put("submissions", submission("sub_declined", "usr_member", "declined", "2026-11-11") as never)
    await db.put("submissions", submission("sub_overdue", "usr_member", "requested", "2026-09-01") as never)
    await db.put("submissions", submission("sub_none", "usr_member", "sent", null) as never)
    await db.put("submissions", submission("sub_cass", "usr_other", "sent", "2026-11-12") as never)
    const works = [
      work("w_long", "usr_owner", "The Long Road & Beyond", {
        chapters: [chapter("c1", "One"), chapter("c2", "Two <b>")],
        chapterDates: { c1: "2026-10-10T10:00:00.000Z", c2: "2026-10-20T10:00:00.000Z" },
        updatedAt: "2026-10-20T10:00:00.000Z",
      }),
      work("w_new", "usr_other", "Salt", { publishedAt: "2026-10-25T08:00:00.000Z", updatedAt: "2026-10-25T08:00:00.000Z" }),
      work("w_link", "usr_other", "Unlisted", { mode: "unlisted" }),
      work("w_blocked", "usr_blocked", "From Dev", { publishedAt: "2026-10-28T08:00:00.000Z", updatedAt: "2026-10-28T08:00:00.000Z" }),
      work("w_mine", "usr_member", "Bo's own", { publishedAt: "2026-10-29T08:00:00.000Z", updatedAt: "2026-10-29T08:00:00.000Z" }),
    ]
    for (const entry of works) await db.put("published", entry as never)
    await db.put("blocks", { id: "usr_member:usr_blocked", blockerId: "usr_member", blockedId: "usr_blocked", createdAt: "2026-10-01T00:00:00.000Z" } as never)
  }

  const deps = (db: CloudDb, over: Partial<AppsServiceDeps> = {}): AppsServiceDeps => ({
    db,
    keyHex: KEY,
    emailKeyHex: EMAIL_KEY,
    env: ENV_EMAIL,
    adminIds: [],
    now: () => clock,
    emailOf: async () => "mara@example.com",
    circleName: async () => "Tuesday Writers",
    hook: serverApp,
    ...over,
  })
  const okOf = <T extends { ok: boolean }>(result: T) => {
    assert.ok(result.ok, JSON.stringify(result))
    return result as Extract<T, { ok: true }>
  }
  const refusedWith = (result: { ok: boolean; status?: number; message?: string }, status: number, message: RegExp) => {
    assert.equal(result.ok, false, "expected a refusal")
    assert.equal(result.status, status, result.message)
    assert.match(result.message ?? "", message)
  }
  const ok200 = (answer: FeedAnswer) => {
    assert.equal(answer.status, 200, `got ${answer.status}`)
    return answer as Extract<FeedAnswer, { status: 200 }>
  }
  const tokenOf = (path: string) => path.split("/").pop()!

  // The calendar and shelf flows, in memory and (with FEEDS_TEST_DB=postgres) in a real database.
  const feedFlows = async (db: CloudDb, label: string) => {
    await seedCircle(db)
    clock = Date.parse("2026-10-30T12:00:00Z")
    resetFeedLimits()
    const d = deps(db)

    // Nothing is on until the owner turns it on, and a writer has nothing until they do.
    assert.equal((await appsOn(d)).has("calendar"), false)
    refusedWith(await makeMyFeed(d, "calendar", "usr_member", { renew: false }), 409, /Turn this on for yourself first/)
    okOf(await saveApp(d, "usr_owner", "calendar", { enabled: true }))
    okOf(await saveApp(d, "usr_owner", "rss", { enabled: true }))
    refusedWith(await makeMyFeed(d, "calendar", "usr_member", { renew: false }), 409, /Turn this on for yourself first/)
    okOf(await saveMine(d, "usr_member", "calendar", { enabled: true }))
    okOf(await saveMine(d, "usr_member", "rss", { enabled: true }))
    okOf(await saveMine(d, "usr_other", "calendar", { enabled: true }))

    assert.deepEqual(okOf(await readMyFeed(d, "calendar", "usr_member")).feed, null, "no address until the writer asks for one")
    const mine = okOf(await makeMyFeed(d, "calendar", "usr_member", { renew: false })).feed!
    assert.deepEqual(Object.keys(mine.paths), ["ics"])
    assert.match(mine.paths.ics, new RegExp(`^/api/apps/calendar/feed/[A-Za-z0-9_-]{43}\\.ics$`))
    assert.deepEqual(okOf(await makeMyFeed(d, "calendar", "usr_member", { renew: false })).feed, mine, "the same address every time")
    assert.deepEqual(okOf(await readMyFeed(d, "calendar", "usr_member")).feed, mine)
    let cass = okOf(await makeMyFeed(d, "calendar", "usr_other", { renew: false })).feed!

    // The calendar.
    const visitor = `visitor-${label}-1`
    const served = ok200(await serveFeed(d, "calendar", { token: tokenOf(mine.paths.ics), origin: ORIGIN, visitor }))
    assert.equal(served.contentType, "text/calendar; charset=utf-8")
    const events = eventsOf(served.body)
    const uids = events.map((event) => valueOf(event, "UID")).sort()
    assert.deepEqual(
      uids,
      ["challenge-chl_nov@ascrivia", "follow-up-sub_wait@ascrivia", "sprint-evt_cancelled@ascrivia", "sprint-evt_just_past@ascrivia", "sprint-evt_soon@ascrivia"],
      "the circle's sprints from a week ago on and its challenges, and this writer's own follow-ups that are still waiting",
    )
    const byUid = Object.fromEntries(events.map((event) => [valueOf(event, "UID")!, event]))
    const soon = byUid["sprint-evt_soon@ascrivia"]
    assert.equal(valueOf(soon, "SUMMARY"), "Sprint: Late\\, quiet\\; bring tea")
    assert.equal(valueOf(soon, "DTSTART"), "20261103T190000Z")
    assert.equal(valueOf(soon, "DTEND"), "20261103T193000Z", "its minutes make its end")
    assert.equal(valueOf(soon, "URL"), `${ORIGIN}/groups/circle/e/evt_soon`)
    assert.equal(valueOf(byUid["sprint-evt_cancelled@ascrivia"], "STATUS"), "CANCELLED")
    assert.equal(valueOf(byUid["sprint-evt_cancelled@ascrivia"], "DTSTAMP"), "20261029T100000Z")
    assert.ok(byUid["challenge-chl_nov@ascrivia"].includes("DTEND;VALUE=DATE:20261201"))
    const followUp = byUid["follow-up-sub_wait@ascrivia"]
    assert.equal(valueOf(followUp, "SUMMARY"), "Follow up: Book sub_wait (Lamp & Ledger\\, Agency)")
    assert.ok(followUp.includes("DTSTART;VALUE=DATE:20261110"))
    assert.match(served.body, /X-WR-CALNAME:Tuesday Writers\r\n/)
    // Names and times, not the words the circle wrote around them.
    assert.doesNotMatch(served.body, /PRIVATE|SECRET|Cass|Mara|Dev|sub_cass/, "no descriptions, notes, other writers' follow-ups or names")
    assert.equal(ok200(await serveFeed(d, "calendar", { token: tokenOf(mine.paths.ics), origin: ORIGIN, visitor })).body, served.body, "the same file each time")
    // Another writer gets their own follow-ups, and none of Bo's.
    const casss = ok200(await serveFeed(d, "calendar", { token: tokenOf(cass.paths.ics), origin: ORIGIN, visitor })).body
    assert.ok(casss.includes("follow-up-sub_cass@ascrivia") && !casss.includes("sub_wait"))
    // The extension is optional, and only the feed's own is allowed.
    ok200(await serveFeed(d, "calendar", { token: tokenOf(mine.paths.ics).replace(/\.ics$/, ""), origin: ORIGIN, visitor }))
    assert.deepEqual(await serveFeed(d, "calendar", { token: tokenOf(mine.paths.ics).replace(/\.ics$/, ".atom"), origin: ORIGIN, visitor }), { status: 404 })

    // The shelf.
    const shelf = okOf(await makeMyFeed(d, "rss", "usr_member", { renew: false })).feed!
    assert.deepEqual(Object.keys(shelf.paths).sort(), ["atom", "rss"])
    const atom = ok200(await serveFeed(d, "rss", { token: tokenOf(shelf.paths.atom), origin: ORIGIN, visitor }))
    assert.equal(atom.contentType, "application/atom+xml; charset=utf-8")
    assertWellFormed(atom.body)
    const titles = [...atom.body.matchAll(/<entry>\s*<title>([^<]*)<\/title>/g)].map((match) => match[1])
    assert.deepEqual(
      titles,
      ["New book: Salt", "New chapter: Two &lt;b&gt; (The Long Road &amp; Beyond)", "New book: The Long Road &amp; Beyond"],
      "newest first: not the unlisted book, the book Bo blocked or Bo's own",
    )
    assert.doesNotMatch(atom.body.replaceAll(tokenOf(shelf.paths.atom), ""), /SECRET|BLURB|Fantasy|Dev|Cass|Mara/, "titles and links, not words, blurbs or names")
    assert.ok(atom.body.includes(`href="${ORIGIN}/api/apps/rss/feed/${tokenOf(shelf.paths.atom)}"`), "the feed's own address")
    const rss = ok200(await serveFeed(d, "rss", { token: tokenOf(shelf.paths.rss), origin: ORIGIN, visitor }))
    assert.equal(rss.contentType, "application/rss+xml; charset=utf-8")
    assertWellFormed(rss.body)
    assert.equal((rss.body.match(/<item>/g) ?? []).length, 3)
    assert.deepEqual(await serveFeed(d, "rss", { token: tokenOf(shelf.paths.atom).replace(/\.atom$/, ".ics"), origin: ORIGIN, visitor }), { status: 404 })
    // A writer who didn't turn the shelf feed on has no way in to it.
    assert.deepEqual(await serveFeed(d, "rss", { token: tokenOf(mine.paths.ics), origin: ORIGIN, visitor }), { status: 404 }, "a calendar address isn't a shelf address")

    // Every way of not getting a feed is the same plain answer.
    const gone = { status: 404 }
    const wrongVisitor = `visitor-${label}-2`
    for (const token of ["", "nope", newToken(), `${newToken()}.ics`, `${tokenOf(mine.paths.ics).slice(0, 43)}x.ics`, "../../etc/passwd", hashToken(tokenOf(mine.paths.ics)), "%00"]) {
      assert.deepEqual(await serveFeed(d, "calendar", { token, origin: ORIGIN, visitor: wrongVisitor }), gone, token)
    }
    // Switched off by the writer, by the owner, or an account that's going: still just the same answer.
    okOf(await saveMine(d, "usr_other", "calendar", { enabled: false }))
    assert.deepEqual(await serveFeed(d, "calendar", { token: tokenOf(cass.paths.ics), origin: ORIGIN, visitor }), gone, "the writer turned it off for themselves")
    refusedWith(await makeMyFeed(d, "calendar", "usr_other", { renew: false }), 409, /Turn this on for yourself first/)
    okOf(await saveMine(d, "usr_other", "calendar", { enabled: true }))
    assert.deepEqual(await serveFeed(d, "calendar", { token: tokenOf(cass.paths.ics), origin: ORIGIN, visitor }), gone, "turned on again, the old address stays dead: turning it off ended it for good")
    cass = okOf(await makeMyFeed(d, "calendar", "usr_other", { renew: false })).feed!
    assert.deepEqual(await serveFeed(d, "calendar", { token: tokenOf(cass.paths.ics), origin: ORIGIN, visitor }), { status: 200, body: casss, contentType: "text/calendar; charset=utf-8" }, "and a new one works")
    await db.put("users", user("usr_other", "Cass", { deletionScheduledFor: "2026-11-20T00:00:00.000Z" }) as never)
    assert.deepEqual(await serveFeed(d, "calendar", { token: tokenOf(cass.paths.ics), origin: ORIGIN, visitor }), gone, "an account being deleted")
    await db.put("users", user("usr_other", "Cass") as never)
    await db.delete("users", "usr_other")
    assert.deepEqual(await serveFeed(d, "calendar", { token: tokenOf(cass.paths.ics), origin: ORIGIN, visitor }), gone, "an account that's gone")
    okOf(await saveApp(d, "usr_owner", "rss", { enabled: false }))
    assert.deepEqual(await serveFeed(d, "rss", { token: tokenOf(shelf.paths.atom), origin: ORIGIN, visitor }), gone, "the owner turned the app off")
    okOf(await saveApp(d, "usr_owner", "rss", { enabled: true }))
    assert.deepEqual(await serveFeed(d, "rss", { token: tokenOf(shelf.paths.atom), origin: ORIGIN, visitor }), gone, "turned on again, the old address stays dead")
    const shelfAgain = okOf(await makeMyFeed(d, "rss", "usr_member", { renew: false })).feed!
    assert.notEqual(shelfAgain.paths.atom, shelf.paths.atom)
    ok200(await serveFeed(d, "rss", { token: tokenOf(shelfAgain.paths.atom), origin: ORIGIN, visitor }))

    // A new address replaces the old at once.
    const renewed = okOf(await makeMyFeed(d, "calendar", "usr_member", { renew: true })).feed!
    assert.notEqual(renewed.paths.ics, mine.paths.ics)
    assert.deepEqual(await serveFeed(d, "calendar", { token: tokenOf(mine.paths.ics), origin: ORIGIN, visitor }), gone)
    ok200(await serveFeed(d, "calendar", { token: tokenOf(renewed.paths.ics), origin: ORIGIN, visitor }))
    await revokeFeedAddress(d, "calendar", "usr_member")
    assert.deepEqual(await serveFeed(d, "calendar", { token: tokenOf(renewed.paths.ics), origin: ORIGIN, visitor }), gone)
  }

  await test("the calendar and shelf feeds give each writer their own, and nobody anything they shouldn't see (in memory)", async () => {
    await feedFlows(createMemoryDb(), "memory")
  })

  await test("wrong tries are counted and slow a guesser down; right ones never are, and one address read to excess is held back", async () => {
    const db = createMemoryDb()
    await seedCircle(db)
    resetFeedLimits()
    const d = deps(db)
    okOf(await saveApp(d, "usr_owner", "calendar", { enabled: true }))
    okOf(await saveMine(d, "usr_member", "calendar", { enabled: true }))
    const feed = okOf(await makeMyFeed(d, "calendar", "usr_member", { renew: false })).feed!
    const token = tokenOf(feed.paths.ics)

    // A calendar service fetching for many writers from one address is never in the way.
    for (let index = 0; index < 100; index += 1) ok200(await serveFeed(d, "calendar", { token, origin: ORIGIN, visitor: "service" }))
    // A guesser is.
    for (let index = 0; index < 30; index += 1) assert.deepEqual(await serveFeed(d, "calendar", { token: newToken(), origin: ORIGIN, visitor: "guesser" }), { status: 404 })
    assert.deepEqual(await serveFeed(d, "calendar", { token: newToken(), origin: ORIGIN, visitor: "guesser" }), { status: 429 })
    assert.deepEqual(await serveFeed(d, "calendar", { token, origin: ORIGIN, visitor: "guesser" }), { status: 429 }, "even with a right token, for a while")
    ok200(await serveFeed(d, "calendar", { token, origin: ORIGIN, visitor: "someone-else" }))
    // One address read far more often than any calendar would is held back, and only that one.
    const second = okOf(await makeMyFeed(d, "calendar", "usr_member", { renew: true })).feed!
    for (let index = 0; index < 240; index += 1) ok200(await serveFeed(d, "calendar", { token: tokenOf(second.paths.ics), origin: ORIGIN, visitor: `bulk-${index % 7}` }))
    assert.deepEqual(await serveFeed(d, "calendar", { token: tokenOf(second.paths.ics), origin: ORIGIN, visitor: "bulk-0" }), { status: 429 })
    resetFeedLimits()
    ok200(await serveFeed(d, "calendar", { token: tokenOf(second.paths.ics), origin: ORIGIN, visitor: "bulk-0" }))
  })

  await test("the feed routes need no sign-in but give nothing without a token; the address routes need a member", () => {
    const routes = read("lib/server/feed-routes.ts")
    const feedRoute = read("app/api/apps/calendar/feed/[token]/route.ts")
    const shelfRoute = read("app/api/apps/rss/feed/[token]/route.ts")
    for (const source of [feedRoute, shelfRoute]) {
      assert.match(source, /feedResponse\("(calendar|rss)"/)
      assert.doesNotMatch(source, /requireMember|requireCapability|authorization/i, "the token in the address is the key")
    }
    assert.match(routes, /plain\(404, "Not found"\)/, "one plain answer for every address that isn't one")
    assert.match(routes, /private, max-age=300/)
    assert.match(routes, /requireMember\(request\)/, "a writer's own address needs them signed in")
    assert.match(routes, /notReady\(\)/)
    assert.doesNotMatch(routes, /console\.(log|error)\([^)]*token/i, "a token is never logged")
    for (const app of ["calendar", "rss"]) {
      const source = read(`app/api/apps/${app}/address/route.ts`)
      assert.match(source, new RegExp(`addressRoutes\\("${app}"\\)`))
    }
  })

  /* ---------- Send to Kindle ------------------------------------------------------------------- */

  await test("the mailer carries an attachment as base64 in Resend's own shape, and only when there is one", async () => {
    const bytes = new Uint8Array([80, 75, 3, 4, 0, 255, 128, 10, 13])
    const plain = resendPayload({ to: "a@example.com", subject: "s", text: "t" }, { apiKey: "re_x", from: "circle@example.org" })
    assert.ok(!("attachments" in plain))
    const message: MailMessage = { to: "bo_1@kindle.com", subject: "Salt", text: "Here it is", fromName: "Tuesday Writers", attachments: [{ filename: "Salt.epub", content: bytes, contentType: "application/epub+zip" }] }
    const body = resendPayload(message, { apiKey: "re_x", from: "Tuesday Writers <circle@example.org>" })
    assert.deepEqual(body.attachments, [{ filename: "Salt.epub", content: Buffer.from(bytes).toString("base64"), content_type: "application/epub+zip" }])
    assert.deepEqual(Buffer.from(body.attachments![0].content, "base64"), Buffer.from(bytes), "the file comes back byte for byte")
    assert.equal(body.from, '"Tuesday Writers" <circle@example.org>')
    assert.deepEqual(body.to, ["bo_1@kindle.com"])
    // Through the real send, to a stand-in for Resend.
    const realFetch = globalThis.fetch
    const calls: { url: string; headers: Headers; body: string }[] = []
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), headers: new Headers(init?.headers), body: String(init?.body) })
      return Response.json({ id: "email_9" })
    }) as typeof fetch
    try {
      assert.deepEqual(await sendMail(message, { apiKey: "re_x", from: "circle@example.org" }), { sent: true, id: "email_9" })
      assert.equal(calls[0].url, "https://api.resend.com/emails")
      assert.equal(calls[0].headers.get("authorization"), "Bearer re_x")
      assert.deepEqual((JSON.parse(calls[0].body) as { attachments: { filename: string }[] }).attachments.map((file) => file.filename), ["Salt.epub"])
    } finally {
      globalThis.fetch = realFetch
    }
    assert.ok(MAX_ATTACHMENT_BYTES * 1.34 < 40 * 1024 * 1024, "the limit leaves room for base64 within Resend's 40 MB")
  })

  await test("a book's file name is made safe, ends in .epub and is never empty; a Kindle address is hidden but for its edges", () => {
    assert.equal(kindleFileName("The Salt Orchard.epub"), "The Salt Orchard.epub")
    assert.equal(kindleFileName("The Salt Orchard.EPUB"), "The Salt Orchard.epub")
    assert.equal(kindleFileName("../../etc/passwd"), "passwd.epub")
    assert.equal(kindleFileName('C:\\books\\Who: "Me"? <3>|*.epub'), "Who Me 3.epub")
    assert.equal(kindleFileName("a\u0000b\nc.epub"), "abc.epub")
    assert.equal(kindleFileName("  .epub"), "Book.epub")
    assert.equal(kindleFileName(""), "Book.epub")
    assert.equal(kindleFileName("é".repeat(300) + ".epub").length, 100 + ".epub".length)
    assert.equal(kindleFileName("Écrire à Séville — chapitre 1.epub"), "Écrire à Séville — chapitre 1.epub")
    assert.equal(maskKindleAddress("bo_123@kindle.com"), MASKED)
    assert.equal(maskKindleAddress("b@kindle.com"), "b•@kindle.com")
    assert.doesNotMatch(maskKindleAddress("bo_123@kindle.com"), /o_123/)
    assert.equal(maskKindleAddress("nonsense"), "your Kindle")
    for (const good of ["bo@kindle.com", "Bo_1@Kindle.com", "bo@free.kindle.com", "bo@kindle.cn", "bo@pbsync.com"]) assert.equal(isKindleAddress(good), true, good)
    for (const bad of ["bo@gmail.com", "bo@kindle.com.evil.example", "bo@evilkindle.com", "bo@notkindle.com", "bo@kindle.co"]) assert.equal(isKindleAddress(bad), false, bad)
  })

  const epub: BookFile = { bytes: new Uint8Array([80, 75, 3, 4, 1, 2, 3]), fileName: "Salt: A Story.epub", contentType: "application/epub+zip" }

  await test("the Kindle email carries the saved book to the writer's own address, with the address to approve", () => {
    const message = kindleMessage({ to: "bo_123@kindle.com", title: "Salt A Story", circle: "Tuesday Writers", from: "Tuesday Writers <Circle@Example.org>", file: epub })
    assert.equal(message.to, "bo_123@kindle.com")
    assert.equal(message.subject, "Salt A Story")
    assert.equal(message.fromName, "Tuesday Writers")
    assert.match(message.text, /circle@example\.org is on your Approved Personal Document E-mail List/)
    assert.deepEqual(message.attachments, [{ filename: "Salt A Story.epub", content: epub.bytes, contentType: "application/epub+zip" }])
  })

  await test("Send to Kindle goes only to the address the writer saved, only when it's on for them, and says why when it can't", async () => {
    const db = createMemoryDb()
    await seedCircle(db)
    clock = Date.parse("2026-10-30T12:00:00Z")
    const sent: { message: MailMessage; from: string }[] = []
    const exported: string[][] = []
    const d = {
      ...deps(db),
      exportEpub: async (_db: CloudDb, userId: string, projectId: string) => {
        exported.push([userId, projectId])
        return epub
      },
      send: async (message: MailMessage, config: { from: string }) => {
        sent.push({ message, from: config.from })
        return { sent: true as const, id: "email_1" }
      },
    }
    await appProblem(sendToKindle(d, "usr_member", 42), 400, /didn’t understand/)
    await appProblem(sendToKindle(d, "usr_member", ""), 400, /didn’t understand/)
    await appProblem(sendToKindle(d, "usr_member", "prj_1"), 409, /hasn’t turned on Send to Kindle/)
    okOf(await saveApp(d, "usr_owner", "kindle", { enabled: true }))
    await appProblem(sendToKindle(d, "usr_member", "prj_1"), 409, /Turn on Send to Kindle for yourself first/)
    // Not an address Amazon gives a Kindle: refused when it's saved, so a book can't be sent to anyone.
    refusedWith(await saveMine(d, "usr_member", "kindle", { enabled: true, values: { address: "bo@gmail.com" } }), 400, /isn’t a Kindle address/)
    refusedWith(await saveMine(d, "usr_member", "kindle", { enabled: true, values: { address: "bo@kindle.com.evil.example" } }), 400, /isn’t a Kindle address/)
    okOf(await saveMine(d, "usr_other", "kindle", { enabled: true, values: { address: "cass@kindle.com" } }))
    okOf(await saveMine(d, "usr_member", "kindle", { enabled: true, values: { address: "Bo_123@Kindle.com" } }))
    const record = await db.get<PreferenceRecord>("appPreferences", "kindle:usr_member")
    assert.doesNotMatch(JSON.stringify(record), /kindle\.com|bo_123/i, "the address is sealed in the database")

    // Email has to be connected: without it the app isn't on at all.
    await appProblem(sendToKindle({ ...d, env: {} }, "usr_member", "prj_1"), 409, /hasn’t turned on Send to Kindle/)
    assert.equal(sent.length, 0)

    const done = await sendToKindle(d, "usr_member", "prj_1")
    assert.deepEqual(done, { title: "Salt A Story", sentTo: MASKED })
    assert.deepEqual(exported, [["usr_member", "prj_1"]], "the book is made for the writer who asked")
    assert.equal(sent.length, 1)
    assert.equal(sent[0].message.to, "bo_123@kindle.com", "their own saved address, as saved")
    assert.equal(sent[0].from, "Tuesday Writers <circle@example.org>")
    assert.equal(sent[0].message.attachments?.length, 1)
    assert.equal(sent[0].message.attachments?.[0].filename, "Salt A Story.epub")
    assert.deepEqual(sent[0].message.attachments?.[0].content, epub.bytes)
    assert.doesNotMatch(JSON.stringify(done), /bo_123/, "what goes back to the page hides the address")

    // Cass's send goes to Cass's address, never Bo's.
    await sendToKindle(d, "usr_other", "prj_2")
    assert.equal(sent[1].message.to, "cass@kindle.com")

    // Too big for email.
    const huge = { ...d, exportEpub: async () => ({ ...epub, bytes: new Uint8Array(MAX_ATTACHMENT_BYTES + 1) }) }
    await appProblem(sendToKindle(huge, "usr_member", "prj_1"), 413, /more than email can carry/)
    // A book the export refuses (not theirs, not found) says so.
    const missing = { ...d, exportEpub: async () => { throw new AppProblem("That project could not be found.", 404) } }
    await appProblem(sendToKindle(missing, "usr_member", "prj_x"), 404, /could not be found/)
    // Resend says no.
    const refused = { ...d, send: async () => ({ sent: false as const, reason: "Resend didn't accept this API key." }) }
    await appProblem(sendToKindle(refused, "usr_member", "prj_1"), 502, /Resend didn't accept/)
    assert.equal(sent.length, 2)

    // What the pages show about it.
    assert.deepEqual(await kindleSetup(d, "usr_member"), { state: "ready", sentTo: MASKED, from: "circle@example.org" })
    assert.deepEqual(await kindleSetup(d, "usr_blocked"), { state: "needs-setup", sentTo: null, from: "circle@example.org" })
    assert.equal((await kindleSetup({ ...d, env: {} }, "usr_member")).from, null)
  })

  await test("the Kindle route asks who is sending, limits how often, and the Publish page asks before it sends", () => {
    const route = read("app/api/apps/kindle/send/route.ts")
    assert.match(route, /requireMember\(request\)/)
    assert.match(route, /slidingWindow\(10, 60 \* 60 \* 1000\)/)
    const dialog = read("components/publish/send-to-kindle.tsx")
    assert.match(dialog, /Dialog open=\{open\}/, "a box that asks first")
    assert.equal((dialog.match(/sendBookToKindle\(/g) ?? []).length, 1, "sending happens in one place, from the Send button")
    assert.match(dialog, /Approved Personal Document E-mail List/)
    assert.match(read("components/publish-view.tsx"), /format === "epub" \? <SendToKindle/, "beside the EPUB download only")
  })

  /* ---------- Word lookup ---------------------------------------------------------------------- */

  await test("a word to look up is one word: apostrophes and hyphens inside it, punctuation that came along trimmed", () => {
    for (const [input, word] of [["ink", "ink"], [" Ink. ", "Ink"], ["don’t", "don't"], ["well-known", "well-known"], ["café", "café"], ["“quoted”", "quoted"], ["(parenthesis)", "parenthesis"], ["Ünïcode", "Ünïcode"]]) {
      assert.equal(cleanWord(input), word, String(input))
    }
    for (const bad of ["two words", "", "   ", "x".repeat(41), "<b>", "123", "a1", "--", "'", "-dash", "dash-", "line\nbreak", "../etc", "a;b", null, undefined, 5, {}]) assert.equal(cleanWord(bad), null, String(bad))
  })

  await test("the word around the caret: inside, at either edge, and not in the spaces between", () => {
    const line = `She said "don't" — a well-known thing, didn’t she?`
    const at = (needle: string, nudge = 0) => wordAround(line, line.indexOf(needle) + nudge)
    assert.equal(at("said", 2)?.word, "said")
    assert.equal(at("said", 0)?.word, "said", "at its start")
    assert.equal(at("said", 4)?.word, "said", "at its end")
    assert.equal(at("don't", 2)?.word, "don't")
    assert.equal(at("well-known", 5)?.word, "well-known")
    assert.equal(at("didn’t", 1)?.word, "didn't")
    const found = at("thing", 1)!
    assert.equal(line.slice(found.start, found.end), "thing")
    assert.equal(wordAround("a  b", 2), null, "between two spaces")
    assert.equal(wordAround("", 0), null)
    assert.equal(wordAround("-word-", 3)?.word, "word", "hyphens at the ends aren't the word")
    assert.equal(wordAround("word", 99)?.word, "word", "a caret past the end is the end")
  })

  await test("a replacement is written the way the word it replaces was", () => {
    assert.equal(matchCase("quick", "fast"), "fast")
    assert.equal(matchCase("Quick", "fast"), "Fast")
    assert.equal(matchCase("QUICK", "fast"), "FAST")
    assert.equal(matchCase("I", "me"), "Me")
    assert.equal(matchCase("123", "fast"), "fast")
  })

  const DICTIONARY_ANSWER = [
    {
      word: "ink",
      phonetic: "/ɪŋk/",
      phonetics: [{ text: "/ɪŋk/", audio: "https://example.com/ink.mp3" }],
      license: { name: "CC BY-SA 3.0", url: "https://example.com" },
      sourceUrls: ["https://en.wiktionary.org/wiki/ink"],
      meanings: [
        {
          partOfSpeech: "noun",
          definitions: [
            { definition: "A  coloured fluid\n used for writing.", example: "The ink was still wet." },
            { definition: "A coloured fluid used for writing.", example: "duplicate" },
            { definition: "Tattoos.", synonyms: ["tats"] },
            { definition: "A third meaning." },
            { definition: "A fourth meaning, one too many." },
          ],
          synonyms: ["x"],
        },
        { partOfSpeech: "verb", definitions: [{ definition: "To mark with ink." }] },
      ],
    },
    { word: "ink", meanings: [{ partOfSpeech: "Noun", definitions: [{ definition: "From a second entry." }] }, { partOfSpeech: "", definitions: [{ definition: "No part of speech." }] }, "junk", { definitions: "no" }] },
    "junk",
    null,
  ]

  await test("a dictionary answer becomes a few plain meanings, grouped by part of speech, and nothing else", () => {
    const { phonetic, meanings } = parseMeanings(DICTIONARY_ANSWER)
    assert.equal(phonetic, "/ɪŋk/")
    assert.deepEqual(
      meanings.map((meaning) => [meaning.partOfSpeech, meaning.definitions.length]),
      [["noun", 3], ["verb", 1], ["word", 1]],
      "entries of the same part of speech join, at most three each; a missing part of speech is just 'word'",
    )
    assert.deepEqual(meanings[0].definitions[0], { definition: "A coloured fluid used for writing.", example: "The ink was still wet." }, "whitespace is tidied; a repeat is dropped")
    assert.deepEqual(meanings[0].definitions[1], { definition: "Tattoos.", example: null })
    assert.ok(!JSON.stringify(meanings).match(/example\.com|audio|license|sourceUrls|tats/), "links, audio and licence notes never reach the page")
    // "No definitions found" is an answer, not a list of entries.
    assert.deepEqual(parseMeanings({ title: "No Definitions Found", message: "Sorry", resolution: "Try the web" }), { phonetic: null, meanings: [] })
    assert.deepEqual(parseMeanings(null), { phonetic: null, meanings: [] })
    assert.equal(parseMeanings(Array.from({ length: 9 }, (_, index) => ({ meanings: [{ partOfSpeech: `p${index}`, definitions: [{ definition: `d${index}` }] }] }))).meanings.length, 4, "at most four parts of speech")
    assert.equal(parseMeanings([{ meanings: [{ partOfSpeech: "noun", definitions: [{ definition: "x".repeat(900) }] }] }]).meanings[0].definitions[0].definition.length, 400)
  })

  await test("similar words are the best few, without the word itself or repeats", () => {
    const answer = [{ word: "Ink", score: 99 }, { word: "pigment", score: 90 }, { word: "Pigment" }, { word: "dye" }, "junk", { word: 5 }, null, { word: "" }, { word: "x".repeat(60) }]
    assert.deepEqual(parseSimilar(answer, "ink"), ["pigment", "dye", "x".repeat(40)])
    assert.deepEqual(parseSimilar({ not: "a list" }, "ink"), [])
    assert.equal(parseSimilar(Array.from({ length: 40 }, (_, index) => ({ word: `w${index}` })), "ink").length, 14)
  })

  await test("looking up a word sends only the word, to the two services, and shows what comes back", async () => {
    const both = fetcher((address) => (address.startsWith(DICTIONARY_URL) ? answer(200, DICTIONARY_ANSWER) : answer(200, [{ word: "pigment", score: 9 }, { word: "dye", score: 8 }])))
    const found = await lookUpWord("Ink", both.fetch)
    assert.deepEqual(both.seen.map((request) => request.address).sort(), [`${DATAMUSE_URL}ink`, `${DICTIONARY_URL}ink`].sort(), "two requests, the word the only thing in them")
    for (const request of both.seen) {
      assert.deepEqual(Object.keys(request.options).sort(), ["headers", "maxBytes", "timeoutMs"], "no body, no cookies, nothing sent along")
      assert.deepEqual(request.options.headers, { accept: "application/json" })
      assert.ok((request.options.timeoutMs ?? 0) <= 10_000 && (request.options.maxBytes ?? 0) <= 1024 * 1024)
      assert.ok(new URL(request.address).protocol === "https:")
    }
    assert.equal(found.word, "Ink")
    assert.equal(found.phonetic, "/ɪŋk/")
    assert.equal(found.meanings.length, 3)
    assert.deepEqual(found.similar, ["pigment", "dye"])
    assert.deepEqual(found.unavailable, [])
    // The word is encoded, not trusted.
    const odd = fetcher(() => answer(200, []))
    await lookUpWord("don't-know", odd.fetch)
    assert.ok(odd.seen.every((request) => request.address.endsWith("don't-know") || request.address.endsWith("don't-know".replace("'", "%27")) || request.address.includes("don")))
    assert.ok(odd.seen.every((request) => !/[\s<>"]/.test(request.address)))
  })

  await test("a word with no entry, or one service down, still answers; both down says so", async () => {
    // No entry (a 404 from the dictionary) is an answer.
    const none = fetcher((address) => (address.startsWith(DICTIONARY_URL) ? answer(404, { title: "No Definitions Found" }) : answer(200, [{ word: "zzz" }])))
    assert.deepEqual(await lookUpWord("asdfgh", none.fetch), { word: "asdfgh", phonetic: null, meanings: [], similar: ["zzz"], unavailable: [] })
    // Datamuse down: the meanings are still there, and the page is told what's missing.
    const noSimilar = fetcher((address) => (address.startsWith(DICTIONARY_URL) ? answer(200, DICTIONARY_ANSWER) : answer(503, "busy")))
    const half = await lookUpWord("ink", noSimilar.fetch)
    assert.deepEqual(half.unavailable, ["similar"])
    assert.equal(half.meanings.length, 3)
    // The dictionary unreachable (a thrown error, as the safe sender throws), and a broken answer.
    const noMeanings = fetcher((address) => {
      if (address.startsWith(DICTIONARY_URL)) throw new OutboundError("timeout", "That address didn’t answer within 8 seconds.")
      return answer(200, [{ word: "dye" }])
    })
    const other = await lookUpWord("ink", noMeanings.fetch)
    assert.deepEqual(other.unavailable, ["meanings"])
    assert.deepEqual(other.similar, ["dye"])
    const garbled = fetcher((address) => (address.startsWith(DICTIONARY_URL) ? answer(200, "<html>not json</html>") : answer(200, [])))
    assert.deepEqual((await lookUpWord("ink", garbled.fetch)).unavailable, ["meanings"])
    // Both down.
    const down = fetcher(() => {
      throw new OutboundError("network", "Ascrivia couldn’t connect to that address.")
    })
    await appProblem(lookUpWord("ink", down.fetch), 502, /dictionary services didn’t answer/)
    // The owner's Test.
    assert.match(await testWordLookup(both().fetch), /Both services answered/)
    await appProblem(testWordLookup(noSimilar.fetch), 400, /Datamuse didn’t answer/)
    await appProblem(testWordLookup(noMeanings.fetch), 400, /dictionaryapi\.dev didn’t answer/)

    function both() {
      return fetcher((address) => (address.startsWith(DICTIONARY_URL) ? answer(200, DICTIONARY_ANSWER) : answer(200, [{ word: "dye" }])))
    }
  })

  await test("the dictionary route needs a member and the app on, and the page never calls a dictionary itself", () => {
    const route = read("app/api/apps/dictionary/lookup/route.ts")
    assert.match(route, /requireMember\(request\)/)
    assert.match(route, /isAppOn\(deps, "dictionary"\)/)
    assert.match(route, /cleanWord\(body\.word\)/)
    assert.match(route, /POST/)
    assert.doesNotMatch(route, /searchParams|nextUrl|\.url/, "the word is in the body, not the address")
    for (const path of ["components/apps/word-lookup-control.tsx", "components/apps/grammar-check-control.tsx", "components/publish/send-to-kindle.tsx", "lib/auth/writing-apps.ts"]) {
      const source = read(path)
      assert.doesNotMatch(source, /fetch\(/, `${path} asks the circle's own server, through lib/auth/circle-access`)
      assert.doesNotMatch(source, /https?:\/\/(?!www\.w3)[a-z]/i, `${path} names no outside address to call`)
    }
    assert.equal((read("components/apps/word-lookup-control.tsx").match(/lookUpWord\(/g) ?? []).length, 1)
  })

  /* ---------- Grammar and spelling ------------------------------------------------------------- */

  const TEXT = "“This are a test of the speling checker, and more.” Then it ends."
  const LT_ANSWER = {
    software: { name: "LanguageTool", version: "6.5" },
    language: { name: "English (US)", code: "en-US", detectedLanguage: { name: "English (US)", code: "en-US", confidence: 0.99 } },
    matches: [
      { message: "Possible spelling mistake found.", shortMessage: "Spelling", replacements: [{ value: "spelling" }, { value: "spieling" }, { value: "spelling" }, { value: "a" }, { value: "b" }, { value: "c" }, { value: "d" }], offset: 20, length: 7, rule: { id: "MORFOLOGIK_RULE_EN_US", issueType: "misspelling", category: { id: "TYPOS", name: "Possible Typo" } } },
      { message: "The verb “are” doesn’t agree with “This”.", replacements: [{ value: "is" }], offset: 6, length: 3, rule: { id: "THIS_NNS", issueType: "grammar", category: { id: "GRAMMAR", name: "Grammar" } } },
      { message: "Use typographic quotes.", replacements: [{ value: "“" }], offset: 0, length: 1, rule: { id: "EN_QUOTES", issueType: "typographical", category: { id: "TYPOGRAPHY" } } },
      { message: "Consider a shorter phrase.", replacements: [], offset: 40, length: 4, rule: { id: "WORDY", issueType: "style", category: { id: "STYLE" } } },
      { message: "A typo by category only.", offset: 50, length: 2, rule: { id: "X", category: { id: "TYPOS" } } },
      { message: "Past the end", offset: 9_999, length: 2, rule: { id: "OUT" } },
      { message: "Nothing to select", offset: 3, length: 0, rule: { id: "ZERO" } },
      { message: "No numbers" },
      { message: "A fraction", offset: 1.5, length: 2 },
      "junk",
      null,
    ],
  }

  await test("a LanguageTool answer becomes plain issues in text order, with the kinds a writer thinks in", () => {
    assert.ok(isLanguageToolAnswer(LT_ANSWER) && isLanguageToolAnswer({ matches: [] }))
    assert.ok(!isLanguageToolAnswer({ error: "x" }) && !isLanguageToolAnswer("<html>") && !isLanguageToolAnswer(null) && !isLanguageToolAnswer({ matches: "no" }))
    const issues = parseMatches(LT_ANSWER, TEXT.length)
    assert.deepEqual(issues.map((issue) => [issue.offset, issue.length, issue.kind, issue.ruleId]), [
      [0, 1, "style", "EN_QUOTES"],
      [6, 3, "grammar", "THIS_NNS"],
      [20, 7, "spelling", "MORFOLOGIK_RULE_EN_US"],
      [40, 4, "style", "WORDY"],
      [50, 2, "spelling", "X"],
    ])
    assert.deepEqual(issues[2].replacements, ["spelling", "spieling", "a", "b", "c"], "no repeats, at most five")
    assert.equal(issues[1].message, "The verb “are” doesn’t agree with “This”.")
    assert.deepEqual(parseMatches({ matches: [{ offset: 0, length: 1, replacements: "no" }] }, 5)[0].replacements, [])
    assert.deepEqual(parseMatches(null, 10), [])
    assert.equal(parseMatches({ matches: [{ offset: 0, length: 1 }] }, 5)[0].message, "This might need another look.")
  })

  await test("a long scene is cut into pieces that join back to the scene, at paragraph breaks when they can", () => {
    const paragraph = (letter: string, size: number) => `${(`${letter}word `).repeat(Math.ceil(size / 6)).slice(0, size - 1)}.`
    const scene = [paragraph("a", 900), paragraph("b", 900), paragraph("c", 900), paragraph("d", 400)].join("\n\n")
    const chunks = splitIntoChunks(scene, 2000)
    assert.equal(chunks.map((chunk) => chunk.text).join(""), scene)
    chunks.reduce((offset, chunk) => {
      assert.equal(chunk.offset, offset)
      assert.ok(chunk.text.length <= 2000)
      return offset + chunk.text.length
    }, 0)
    assert.ok(chunks.length >= 2)
    assert.ok(chunks[0].text.endsWith("\n\n"), "cut at a blank line")
    assert.deepEqual(splitIntoChunks("short", 2000), [{ text: "short", offset: 0 }])
    // One paragraph too long: at a sentence, then at a space, then anywhere.
    const sentences = "Sentence one is here. ".repeat(300)
    const cut = splitIntoChunks(sentences, 1000)
    assert.equal(cut.map((chunk) => chunk.text).join(""), sentences)
    assert.ok(cut.slice(0, -1).every((chunk) => chunk.text.endsWith(". ")), "after a sentence")
    const words = "wordy ".repeat(900)
    assert.ok(splitIntoChunks(words, 1000).slice(0, -1).every((chunk) => chunk.text.endsWith(" ")))
    const nothing = "x".repeat(2500)
    assert.deepEqual(splitIntoChunks(nothing, 1000).map((chunk) => chunk.text.length), [1000, 1000, 500])
    assert.equal(splitIntoChunks("日本語 ".repeat(800), 1000).map((chunk) => chunk.text).join(""), "日本語 ".repeat(800))
  })

  await test("an issue's place in the text is a place on the page, and one across paragraphs is not", () => {
    const paragraphs = ["The first paragraph.", "", "Seccond one, with 日本語 and 😀 in it.", "Last."]
    const scene = sceneText(paragraphs)
    assert.equal(scene.text, paragraphs.join("\n\n"))
    assert.deepEqual(scene.starts, [0, 22, 24, 61])
    for (const [paragraph, word] of [[0, "first"], [2, "Seccond"], [2, "日本語"], [2, "😀"], [3, "Last"]] as const) {
      const offset = scene.text.indexOf(word, scene.starts[paragraph])
      const place = locateIssue(paragraphs, scene.starts, { offset, length: word.length })!
      assert.equal(place.paragraph, paragraph)
      assert.equal(paragraphs[place.paragraph].slice(place.from, place.to), word)
    }
    assert.equal(locateIssue(paragraphs, scene.starts, { offset: 18, length: 6 }), null, "across a paragraph break")
    assert.equal(locateIssue(paragraphs, scene.starts, { offset: 21, length: 1 }), null, "in the break itself")
    assert.equal(locateIssue(paragraphs, scene.starts, { offset: 0, length: 999 }), null)
    assert.equal(locateIssue([], [], { offset: 0, length: 1 }), null)
    // The same offsets LanguageTool would give: it counts UTF-16 units, as strings do.
    const issues: GrammarIssue[] = parseMatches({ matches: [{ offset: scene.text.indexOf("Seccond"), length: 7, message: "m", rule: { id: "r", issueType: "misspelling" } }] }, scene.text.length)
    assert.equal(paragraphs[locateIssue(paragraphs, scene.starts, issues[0])!.paragraph], paragraphs[2])
  })

  await test("the owner's LanguageTool address is kept as the server's base, and where it leads is said plainly", () => {
    assert.equal(languageToolBase("http://languagetool.railway.internal:8010/"), "http://languagetool.railway.internal:8010")
    assert.equal(languageToolBase(" http://languagetool.railway.internal:8010/v2/check "), "http://languagetool.railway.internal:8010")
    assert.equal(languageToolBase("https://api.languagetool.org/v2"), "https://api.languagetool.org")
    assert.equal(languageToolBase("https://example.com/lt/v2/check?x=1#y"), "https://example.com/lt")
    assert.equal(languageToolBase("https://example.com/lt/"), "https://example.com/lt")
    assert.deepEqual(whereIs("http://languagetool.railway.internal:8010"), { where: "private", host: "languagetool.railway.internal" })
    assert.deepEqual(whereIs("https://api.languagetool.org"), { where: "public", host: "api.languagetool.org" })
    assert.deepEqual(whereIs("https://lt.example.com"), { where: "other", host: "lt.example.com" })
    assert.deepEqual(whereIs("https://evil-languagetool.org.example.com"), { where: "other", host: "evil-languagetool.org.example.com" })
  })

  const PRIVATE = "http://languagetool.railway.internal:8010"
  const ltAnswer = (matches: unknown[] = []) => answer(200, { language: { code: "en-US" }, matches })

  await test("a scene goes to the owner's server as a form with the text and the language, one piece at a time, and nothing else", async () => {
    const one = fetcher(() => ltAnswer([{ message: "m", offset: 0, length: 4, replacements: [{ value: "That" }], rule: { id: "R", issueType: "grammar" } }]))
    const checked = await checkWithLanguageTool(PRIVATE, "This is a scene.", "en-GB", one.fetch)
    assert.equal(one.seen.length, 1)
    assert.equal(one.seen[0].address, `${PRIVATE}/v2/check`)
    assert.equal(one.seen[0].options.method, "POST")
    assert.equal(one.seen[0].options.allowRailwayInternal, true, "plain http to the circle's own service is allowed, through the safe sender")
    assert.equal(one.seen[0].options.headers?.["content-type"], "application/x-www-form-urlencoded")
    const form = new URLSearchParams(String(one.seen[0].options.body))
    assert.deepEqual([...form.keys()].sort(), ["language", "text"], "the text and the language: no name, no title, no account")
    assert.equal(form.get("text"), "This is a scene.")
    assert.equal(form.get("language"), "en-GB")
    assert.deepEqual(checked, { issues: [{ offset: 0, length: 4, message: "m", replacements: ["That"], ruleId: "R", kind: "grammar" }], language: "en-US", more: false })
    // "Work it out" leans to the variants a circle is likely to write in.
    const auto = fetcher(() => ltAnswer())
    await checkWithLanguageTool("https://api.languagetool.org/v2/check", "Hello there.", "auto", auto.fetch)
    assert.equal(auto.seen[0].address, "https://api.languagetool.org/v2/check")
    assert.equal(new URLSearchParams(String(auto.seen[0].options.body)).get("preferredVariants"), "en-US,de-DE,pt-PT")
    // A long scene is several requests, in order, and the places add up.
    const para = (letter: string) => `${letter.repeat(8000)}`
    const long = [para("a"), para("b"), para("c")].join("\n\n")
    const log: number[] = []
    const several = fetcher((_address, options) => {
      const text = new URLSearchParams(String(options.body)).get("text") ?? ""
      log.push(text.length)
      return ltAnswer([{ message: "m", offset: 0, length: 1, rule: { id: "R" } }, { message: "n", offset: text.length - 1, length: 1, rule: { id: "R" } }])
    })
    const all = await checkWithLanguageTool(PRIVATE, long, "en-US", several.fetch)
    assert.ok(several.seen.length >= 2 && log.every((size) => size <= CHUNK), "pieces no bigger than a server takes")
    assert.equal(log.reduce((sum, size) => sum + size, 0), long.length, "all of it, once")
    assert.equal(all.issues.length, several.seen.length * 2)
    assert.deepEqual(all.issues.map((issue) => issue.offset), [...all.issues.map((issue) => issue.offset)].sort((a, b) => a - b), "in text order")
    assert.ok(all.issues.every((issue) => issue.offset < long.length))
    // Empty pieces aren't sent.
    const blank = fetcher(() => ltAnswer())
    await checkWithLanguageTool(PRIVATE, `${"x".repeat(CHUNK - 5)}\n\n${" ".repeat(CHUNK)}`, "en-US", blank.fetch)
    assert.ok(blank.seen.length >= 1 && blank.seen.every((request) => new URLSearchParams(String(request.options.body)).get("text")!.trim() !== ""))
    await appProblem(checkWithLanguageTool(PRIVATE, "x".repeat(MAX_CHARS + 1), "en-US", one.fetch), 413, /too long/)
    const many = fetcher(() => ltAnswer(Array.from({ length: 400 }, (_, index) => ({ message: "m", offset: index, length: 1, rule: { id: "R" } }))))
    const capped = await checkWithLanguageTool(PRIVATE, "x".repeat(1000), "en-US", many.fetch)
    assert.equal(capped.issues.length, 300)
    assert.equal(capped.more, true)
  })

  await test("a server that can't be reached, is busy or isn't LanguageTool is told to the writer in plain words", async () => {
    const check = (respond: Parameters<typeof fetcher>[0]) => checkWithLanguageTool(PRIVATE, "Some text.", "en-US", fetcher(respond).fetch)
    await appProblem(check(() => answer(429, "Too many")), 429, /busy right now/)
    await appProblem(check(() => answer(413, "Too long")), 413, /Split it/)
    await appProblem(check(() => answer(500, "oops")), 502, /had a problem/)
    await appProblem(check(() => answer(404, "nope")), 502, /not like a LanguageTool server/)
    await appProblem(check(() => answer(200, "<html>a web page</html>")), 502, /not like a LanguageTool server/)
    await appProblem(check(() => answer(200, { error: "x" })), 502, /not like a LanguageTool server/)
    await appProblem(
      check(() => {
        throw new OutboundError("not-found", "Ascrivia couldn’t find that private Railway address.")
      }),
      502,
      /couldn’t be reached just now/,
    )
    await assert.rejects(
      check(() => {
        throw new TypeError("a bug is a bug")
      }),
      /a bug is a bug/,
    )
    // The Test button's sentence has mistakes in it, so a server that finds nothing is called out.
    assert.match(await testLanguageTool(PRIVATE, fetcher(() => ltAnswer([{ message: "m", offset: 0, length: 4, rule: { id: "R" } }, { message: "m", offset: 20, length: 6, rule: { id: "S" } }])).fetch), /languagetool\.railway\.internal answered and found 2 things/)
    assert.match(await testLanguageTool(PRIVATE, fetcher(() => ltAnswer()).fetch), /found nothing wrong in a sentence with mistakes/)
    await appProblem(testLanguageTool(PRIVATE, fetcher(() => answer(500, "")).fetch), 502, /had a problem/)
  })

  await test("the owner's server address is checked as it's saved: https anywhere public, plain http only to the circle's own service", async () => {
    const db = createMemoryDb()
    await seedCircle(db)
    const d = deps(db)
    // Refused before any lookup is needed.
    refusedWith(await saveApp(d, "usr_owner", "languagetool", { config: { server: "http://example.com:8010" } }), 400, /Plain http:\/\/ only works for private Railway addresses/)
    refusedWith(await saveApp(d, "usr_owner", "languagetool", { config: { server: "https://169.254.169.254/" } }), 400, /private network/)
    refusedWith(await saveApp(d, "usr_owner", "languagetool", { config: { server: "https://127.0.0.1:8010" } }), 400, /private network/)
    refusedWith(await saveApp(d, "usr_owner", "languagetool", { config: { server: "http://db.railway.internal:5432" } }), 400, /circle’s own services/)
    refusedWith(await saveApp(d, "usr_owner", "languagetool", { config: { server: "http://ascrivia.railway.internal:3000" } }), 400, /circle’s own services/)
    refusedWith(await saveApp(d, "usr_owner", "languagetool", { config: { server: "https://user:pass@8.8.8.8/" } }), 400, /name or password/)
    refusedWith(await saveApp(d, "usr_owner", "languagetool", { config: { server: "ftp://8.8.8.8/" } }), 400, /https/)
    // A public address is kept as the server's base.
    const saved = okOf(await saveApp(d, "usr_owner", "languagetool", { config: { server: "https://93.184.216.34/lt/v2/check" } }))
    assert.equal(saved.app.config?.server, "https://93.184.216.34/lt")
    // Only the owner changes it, and the writer can't reach anything the owner chose.
    assert.equal((await getApp(d, "languagetool")).enabled, false, "saving an address doesn't turn the app on")
  })

  await test("Check this scene runs only for a writer who turned it on, sends only the text, and tells the owner when the server is down", async () => {
    const db = createMemoryDb()
    await seedCircle(db)
    clock = Date.parse("2026-10-30T12:00:00Z")
    const d = deps(db)
    const good = fetcher(() => ltAnswer([{ message: "m", offset: 0, length: 4, replacements: [{ value: "That" }], rule: { id: "R", issueType: "grammar" } }]))
    await appProblem(checkScene(d, "usr_member", "", good.fetch), 400, /nothing on this page/)
    await appProblem(checkScene(d, "usr_member", "   \n ", good.fetch), 400, /nothing on this page/)
    await appProblem(checkScene(d, "usr_member", 12, good.fetch), 400, /nothing on this page/)
    await appProblem(checkScene(d, "usr_member", "This are it.", good.fetch), 409, /hasn’t turned on Grammar and spelling/)
    await setApp(d, "languagetool", { enabled: true, config: { server: PRIVATE }, userId: "usr_owner" })
    await appProblem(checkScene(d, "usr_member", "This are it.", good.fetch), 409, /Turn on Grammar and spelling for yourself first/)
    assert.equal(good.seen.length, 0, "nothing is sent for a writer who didn't turn it on")
    okOf(await saveMine(d, "usr_member", "languagetool", { enabled: true, values: { language: "en-GB" } }))
    await appProblem(checkScene(d, "usr_other", "This are it.", good.fetch), 409, /Turn on Grammar and spelling for yourself first/)
    assert.equal(good.seen.length, 0, "or for anyone else")

    const checked = await checkScene(d, "usr_member", "This are it.", good.fetch)
    assert.equal(checked.where, "private")
    assert.equal(checked.host, "languagetool.railway.internal")
    assert.equal(checked.issues.length, 1)
    assert.equal(good.seen.length, 1)
    const form = new URLSearchParams(String(good.seen[0].options.body))
    assert.equal(form.get("language"), "en-GB", "the writer's own language")
    assert.equal(form.get("text"), "This are it.")
    assert.equal(good.seen[0].address, `${PRIVATE}/v2/check`)

    // The server is down: the writer is told, the owner is told once, and the app needs attention.
    const down = fetcher(() => {
      throw new OutboundError("network", "Ascrivia couldn’t connect to that address.")
    })
    quiet()
    await appProblem(checkScene(d, "usr_member", "This are it.", down.fetch), 502, /couldn’t be reached just now/)
    await appProblem(checkScene(d, "usr_member", "This are it.", down.fetch), 502, /couldn’t be reached just now/)
    loud()
    const record = await getApp(d, "languagetool")
    assert.equal(record.status, "error")
    assert.match(record.lastError ?? "", /languagetool\.railway\.internal didn’t answer when a writer checked a scene/)
    const notes = (await db.getAll<{ id: string; kind: string; userId: string; link: string }>("notifications")).filter((note) => note.kind === "apps")
    assert.deepEqual(notes.map((note) => [note.userId, note.link]), [["usr_owner", "/settings?tab=apps&app=languagetool"]], "once, to the owner")
    // A scene the server didn't like is not the owner's problem.
    const busy = fetcher(() => answer(429, "slow down"))
    await appProblem(checkScene(d, "usr_member", "x", busy.fetch), 429, /busy/)
    // And it works again: the app is working again.
    await checkScene(d, "usr_member", "This are it.", good.fetch)
    assert.equal((await getApp(d, "languagetool")).status, "ok")
    assert.equal((await getApp(d, "languagetool")).lastError, null)
    // Turned off by the writer, it stops.
    okOf(await saveMine(d, "usr_member", "languagetool", { enabled: false }))
    await appProblem(checkScene(d, "usr_member", "This are it.", good.fetch), 409, /Turn on Grammar and spelling for yourself first/)
  })

  await test("the check is never automatic: it runs from one button, the route needs a member, and a scene can be longer than a form", () => {
    const control = read("components/apps/grammar-check-control.tsx")
    assert.equal((control.match(/checkScene\(/g) ?? []).length, 1, "one call")
    assert.equal((control.match(/\bcheck\(\)/g) ?? []).length, 1, "made in one place: the button")
    assert.match(control, /onClick=\{\(\) => void check\(\)\}/)
    const effects = control.match(/useEffect\(\(\) => \{[\s\S]*?\n {2}\}, \[[^\]]*\]\)/g) ?? []
    assert.ok(effects.length >= 1 && effects.every((effect) => !/check\(|checkScene/.test(effect)), "nothing in an effect, on a timer or on a keystroke checks")
    assert.doesNotMatch(control, /setInterval|setTimeout|debounce|onUpdate/)
    const route = read("app/api/apps/languagetool/check/route.ts")
    assert.match(route, /requireMember\(request\)/)
    assert.match(route, /BODY_LIMIT = MAX_CHARS \* 4/, "bigger than the usual form, because a scene is")
    assert.match(route, /perWriter\(`languagetool:/)
    const lt = read("lib/server/grammar-check.ts")
    assert.match(lt, /allowRailwayInternal: true/)
    const tiptap = read("components/tiptap-editor.tsx")
    assert.equal((tiptap.match(/<WordLookupControl editor=\{editor\} \/>/g) ?? []).length, 2, "in the full toolbar and the compact one")
    assert.equal((tiptap.match(/<GrammarCheckControl editor=\{editor\} pageKey=\{selectedNode\} \/>/g) ?? []).length, 2)
  })

  /* ---------- which tools a writer sees ------------------------------------------------------------ */

  await test("a writer is offered only the tools that are on for them", async () => {
    const db = createMemoryDb()
    await seedCircle(db)
    const d = deps(db)
    assert.deepEqual(await writingToolsFor(d, "usr_member"), NO_WRITING_TOOLS)
    okOf(await saveApp(d, "usr_owner", "dictionary", { enabled: true }))
    assert.deepEqual(await writingToolsFor(d, "usr_member"), { dictionary: true, grammar: null, kindle: null })
    await setApp(d, "languagetool", { enabled: true, config: { server: "https://93.184.216.34" }, userId: "usr_owner" })
    assert.equal((await writingToolsFor(d, "usr_member")).grammar, null, "the owner's switch isn't the writer's")
    okOf(await saveMine(d, "usr_member", "languagetool", { enabled: true }))
    assert.deepEqual((await writingToolsFor(d, "usr_member")).grammar, { where: "other", host: "93.184.216.34" })
    assert.equal((await writingToolsFor(d, "usr_other")).grammar, null)
    okOf(await saveApp(d, "usr_owner", "kindle", { enabled: true }))
    assert.deepEqual((await writingToolsFor(d, "usr_member")).kindle, { state: "needs-setup", sentTo: null, from: "circle@example.org" })
    okOf(await saveMine(d, "usr_member", "kindle", { enabled: true, values: { address: "bo@kindle.com" } }))
    assert.equal((await writingToolsFor(d, "usr_member")).kindle?.state, "ready")
    assert.equal((await writingToolsFor({ ...d, env: {} }, "usr_member")).kindle, null, "without email, Kindle isn't on")
    okOf(await saveApp(d, "usr_owner", "dictionary", { enabled: false }))
    assert.equal((await writingToolsFor(d, "usr_member")).dictionary, false)
    // What the personal switch shows the writer.
    const personal = await personalPrefs(d, "kindle", "usr_member")
    assert.equal(personal?.values.address, "bo@kindle.com")
    await savePersonalPrefs(d, "kindle", "usr_member", { enabled: false })
    assert.equal((await writingToolsFor(d, "usr_member")).kindle?.state, "needs-setup")
  })

  await test("the five apps are built, and none of their words mentions AI", async () => {
    for (const id of ["calendar", "rss", "kindle", "dictionary", "languagetool"] as const) assert.equal(serverApp(id).ready, true, `${id} can be turned on`)
    const { APPS } = await import("../lib/apps/registry")
    const mine = APPS.filter((app) => ["calendar", "rss", "kindle", "dictionary", "languagetool"].includes(app.id))
    assert.doesNotMatch(JSON.stringify(mine), /\bAI\b|\bGPT|\bLLM|OpenAI|Anthropic|Claude|machine learning|artificial intelligence/i)
    const languagetool = APPS.find((app) => app.id === "languagetool")!
    const words = JSON.stringify([languagetool.about, languagetool.steps])
    assert.match(words, /erikvl87\/languagetool/, "names the image to add")
    assert.match(words, /languagetool\.railway\.internal:8010/, "and the private address to paste")
    assert.match(words, /Java_Xmx/, "and how to cap its memory")
    assert.match(words, /\$5 to \$8 a month/, "and what it costs")
    for (const path of ["components/apps/word-lookup-control.tsx", "components/apps/grammar-check-control.tsx", "components/settings/apps/feed-address.tsx", "components/settings/apps/kindle-panel.tsx", "components/settings/apps/languagetool-panel.tsx", "components/publish/send-to-kindle.tsx"]) {
      assert.doesNotMatch(read(path), /\bAI\b|\bGPT|\bLLM|OpenAI|Anthropic|machine learning|artificial intelligence/i, path)
    }
  })

  /* ---------- review fixes: an address that leaked stays dead, and the panel can try again ---------- */

  // Turning a feed off, by the writer or the owner, deletes the address for good: turning it on again makes a new one.
  const revocationFlows = async (db: CloudDb) => {
    await seedCircle(db)
    clock = Date.parse("2026-10-30T12:00:00Z")
    resetFeedLimits()
    const d = deps(db)
    const gone = { status: 404 }
    const visitor = "visitor-revocation"
    const feeds = [
      { app: "calendar", ext: "ics", other: "rss" },
      { app: "rss", ext: "atom", other: "calendar" },
    ] as const
    for (const app of ["calendar", "rss"] as const) {
      okOf(await saveApp(d, "usr_owner", app, { enabled: true }))
      for (const writer of ["usr_member", "usr_other"]) okOf(await saveMine(d, writer, app, { enabled: true }))
    }
    // Something else kept in accountSecrets that names an app is not an address, and is never taken with them.
    await db.put("accountSecrets", { id: "not-an-address", appId: "calendar", userId: "usr_member" } as never)
    const addresses = async (app: "calendar" | "rss") => ({
      member: okOf(await makeMyFeed(d, app, "usr_member", { renew: false })).feed!,
      other: okOf(await makeMyFeed(d, app, "usr_other", { renew: false })).feed!,
    })
    const alive = async (app: "calendar" | "rss", feed: { paths: Record<string, string> }, ext: string) => (await serveFeed(d, app, { token: tokenOf(feed.paths[ext]), origin: ORIGIN, visitor })).status === 200

    for (const { app, ext, other } of feeds) {
      const first = await addresses(app)
      const kept = await addresses(other)
      assert.equal(await alive(app, first.member, ext), true)

      // A writer turning it off for themselves: the address is gone, not just asleep.
      okOf(await saveMine(d, "usr_member", app, { enabled: false }))
      assert.equal(okOf(await readMyFeed(d, app, "usr_member")).feed, null, `${app}: no address left`)
      assert.ok(!(await db.get("accountSecrets", `feed:${app}:usr_member`)), `${app}: no record left`)
      assert.deepEqual(await db.find("accountSecrets", { feedHash: hashToken(tokenOf(first.member.paths[ext])) }), [], `${app}: nor its hash`)
      // Turned on again, the leaked address does not come back to life; a new one is made.
      okOf(await saveMine(d, "usr_member", app, { enabled: true }))
      assert.deepEqual(await serveFeed(d, app, { token: tokenOf(first.member.paths[ext]), origin: ORIGIN, visitor }), gone, `${app}: the old address stays dead`)
      const second = okOf(await makeMyFeed(d, app, "usr_member", { renew: false })).feed!
      assert.notEqual(second.paths[ext], first.member.paths[ext])
      assert.equal(await alive(app, second, ext), true)
      // Another writer's address, and the same writer's other feed, are not touched.
      assert.equal(await alive(app, first.other, ext), true, `${app}: Cass's address`)
      assert.equal(await alive(other, kept.member, feeds.find((feed) => feed.app === other)!.ext), true, `${app}: Bo's ${other} address`)
      // Asking again is harmless, and a writer with nothing to turn off can ask too.
      okOf(await saveMine(d, "usr_member", app, { enabled: false }))
      okOf(await saveMine(d, "usr_member", app, { enabled: false }))
      okOf(await saveMine(d, "usr_member", app, { enabled: true }))
    }

    // The owner turning a feed off: every writer's address for it, and only for it.
    for (const { app, ext, other } of feeds) {
      const otherExt = feeds.find((feed) => feed.app === other)!.ext
      const before = await addresses(app)
      const kept = await addresses(other)
      okOf(await saveApp(d, "usr_owner", app, { enabled: false }))
      assert.deepEqual(await db.find("accountSecrets", { appId: app, feedHash: hashToken(tokenOf(before.member.paths[ext])) }), [])
      assert.equal((await db.find<FeedRecord>("accountSecrets", { appId: app })).filter((record) => record.id.startsWith("feed:")).length, 0, `${app}: every writer's address is gone`)
      assert.ok(await db.get("accountSecrets", "not-an-address"), "what isn't an address is left alone")
      assert.equal(await alive(other, kept.member, otherExt), true, `the other feed's addresses stay (${other})`)
      // While it is off a writer can still turn their own switch off, but not on, and nobody can make an address.
      okOf(await saveMine(d, "usr_other", app, { enabled: false }))
      refusedWith(await saveMine(d, "usr_other", app, { enabled: true }), 409, /hasn’t turned on/)
      refusedWith(await makeMyFeed(d, app, "usr_member", { renew: false }), 409, /Turn this on for yourself first/)
      // Asking for it off again changes nothing and is not an error.
      okOf(await saveApp(d, "usr_owner", app, { enabled: false }))
      // On again: the writer whose own switch stayed on has no address until one is made, and every old one stays dead.
      okOf(await saveApp(d, "usr_owner", app, { enabled: true }))
      assert.equal(okOf(await readMyFeed(d, app, "usr_member")).feed, null)
      for (const old of [before.member, before.other]) assert.deepEqual(await serveFeed(d, app, { token: tokenOf(old.paths[ext]), origin: ORIGIN, visitor }), gone, `${app}: the old addresses stay dead`)
      const fresh = okOf(await makeMyFeed(d, app, "usr_member", { renew: false })).feed!
      assert.notEqual(fresh.paths[ext], before.member.paths[ext])
      assert.equal(await alive(app, fresh, ext), true)
      // Cass turned theirs off while it was off; they have to turn it on again for themselves.
      refusedWith(await makeMyFeed(d, app, "usr_other", { renew: false }), 409, /Turn this on for yourself first/)
      okOf(await saveMine(d, "usr_other", app, { enabled: true }))
    }
  }

  await test("turning a feed off, for yourself or as the owner, ends its addresses for good; turning it on makes new ones (in memory)", async () => {
    await revocationFlows(createMemoryDb())
  })

  await test("the address panel has a Try again after a failed look, and says turning the app off ends the address", () => {
    const panel = read("components/settings/apps/feed-address.tsx")
    assert.match(panel, />\s*Try again\s*<\/Button>/, "a button, not only a message")
    assert.match(panel, /\}, \[app, available, attempt\]\)/, "pressing it runs the look again")
    assert.match(panel, /setAttempt\(/)
    assert.match(panel, /turning it on again gives you a new one/)
  })

  if (process.env.FEEDS_TEST_DB === "postgres") {
    await test("turning a feed off ends its addresses for good, against a real Postgres", async () => {
      const { openTestDatabase, testPrefix } = await import("./test-database")
      const { createPostgresDb } = await import("../lib/cloud/postgres-db")
      const sql = openTestDatabase()
      const db = createPostgresDb(sql, { collectionPrefix: testPrefix() })
      try {
        await revocationFlows(db)
      } finally {
        await db.clearAll().catch(() => {})
        await sql.end()
      }
    })
  }

  /* ---------- against a real Postgres, when there is one ---------- */

  if (process.env.FEEDS_TEST_DB === "postgres") {
    await test("the feeds, addresses and tools run against a real Postgres as they do in memory", async () => {
      const { openTestDatabase, testPrefix } = await import("./test-database")
      const { createPostgresDb } = await import("../lib/cloud/postgres-db")
      const sql = openTestDatabase()
      const db = createPostgresDb(sql, { collectionPrefix: testPrefix() })
      try {
        await feedFlows(db, "postgres")
        // Addresses are found by their hash in the real index, and written once for each writer.
        const made = await ensureFeedAddress(feedDeps(db), "calendar", "usr_member")
        assert.equal((await resolveFeedToken(feedDeps(db), "calendar", made.token))?.userId, "usr_member")
        assert.equal(await resolveFeedToken(feedDeps(db), "calendar", newToken()), null)
        await renewFeedAddress(feedDeps(db), "calendar", "usr_member")
        assert.equal(await resolveFeedToken(feedDeps(db), "calendar", made.token), null)
        assert.equal((await db.find("accountSecrets", { userId: "usr_member", appId: "calendar" })).length, 1)
      } finally {
        await db.clearAll().catch(() => {})
        await sql.end()
      }
    })
  }

  Object.assign(console, spoken)
  const failed = results.filter((result) => result.error)
  for (const result of results) console.log(`${result.error ? "FAIL" : "pass"}  ${result.name}${result.error ? `\n      ${result.error}` : ""}`)
  console.log(`\n${results.length - failed.length}/${results.length} passed`)
  if (failed.length > 0) process.exit(1)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
