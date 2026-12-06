// Writing a calendar feed (an .ics file, RFC 5545) for the Calendar feed app. Calendar apps are fussy
// readers, so the details here are the ones they check:
//
//   - lines end in CRLF and are folded at 75 bytes (never inside a character), so Outlook and Apple
//     Calendar don't drop a long title;
//   - text is escaped (backslash, semicolon, comma, line break), so a title like "Chapter 3, final" is one title;
//   - a sprint is a moment, written in UTC ("20261101T190000Z"), which every calendar app converts to the
//     reader's own time without needing a VTIMEZONE; a challenge or a follow-up is a day, written as a
//     date (no time at all) with the end day left out, as the format wants;
//   - every event has a UID that is the same each time the feed is read (so the calendar updates the event
//     instead of adding it again) and a DTSTAMP that is when the event was made or last changed, not now
//     (so the calendar doesn't think everything changed every time it looks);
//   - a cancelled sprint is sent as STATUS:CANCELLED with a higher SEQUENCE for a while, which is how
//     calendars that already have it learn to take it away.
//
// An event with a time that can't be read is left out, so one damaged record never empties anyone's calendar.
// No "server-only" and no imports, so the tests and the browser can reach it.

export interface IcsEvent {
  // Stays the same for the same event, however many times the feed is read: "sprint-evt_ab12@ascrivia".
  uid: string
  summary: string
  description?: string
  // Where the event is in Ascrivia.
  url?: string
  // A moment (ISO instants), or whole days (day keys "2026-11-01"; the last day is included).
  when: { start: string; end: string } | { firstDay: string; lastDay: string }
  // When it was made or last changed (an ISO instant).
  stamp: string
  cancelled?: boolean
  // A timed event only: a reminder this many minutes before it starts.
  remindMinutes?: number
}

export interface IcsCalendar {
  name: string
  description?: string
  events: IcsEvent[]
}

const CRLF = "\r\n"
// Lines are folded so none is longer than this many bytes, not counting the line break.
const LINE_BYTES = 75

/** Text as an iCalendar TEXT value: backslash, semicolon and comma escaped, line breaks as \n, other control characters dropped. */
export function icsEscape(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\n/g, "\\n")
}

const encoder = new TextEncoder()
const byteLength = (text: string): number => encoder.encode(text).length

/** One line folded at 75 bytes with CRLF and a space, never inside a character. The result has no trailing line break. */
export function foldLine(line: string): string {
  if (byteLength(line) <= LINE_BYTES) return line
  const parts: string[] = []
  let current = ""
  let used = 0
  // A continuation line starts with a space, which counts toward its 75 bytes.
  let limit = LINE_BYTES
  for (const char of line) {
    const size = byteLength(char)
    if (used + size > limit) {
      parts.push(current)
      current = ""
      used = 1
      limit = LINE_BYTES
    }
    current += char
    used += size
  }
  parts.push(current)
  return parts.join(`${CRLF} `)
}

const pad = (value: number, size = 2) => String(value).padStart(size, "0")

/** An instant as "20261101T190000Z", or null when it isn't one. */
export function utcStamp(iso: string): string | null {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return null
  return `${pad(date.getUTCFullYear(), 4)}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}T${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`
}

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/

/** A day key ("2026-11-01") as a date at midnight UTC, or null when it isn't a real day ("2026-02-30"). */
function dayDate(day: string): Date | null {
  const match = DAY.exec(day)
  if (!match) return null
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])))
  return date.toISOString().slice(0, 10) === day ? date : null
}

/** A day key as "20261101", or null. */
export function dateValue(day: string): string | null {
  const date = dayDate(day)
  return date ? day.replace(/-/g, "") : null
}

/** The day after a day key, as "20261102". The end of an all-day event is the day after its last day. */
export function dayAfter(day: string): string | null {
  const date = dayDate(day)
  if (!date) return null
  date.setUTCDate(date.getUTCDate() + 1)
  return date.toISOString().slice(0, 10).replace(/-/g, "")
}

const property = (name: string, value: string): string => foldLine(`${name}:${value}`)

// The lines of one event, or null when its times can't be read.
function eventLines(event: IcsEvent): string[] | null {
  const stamp = utcStamp(event.stamp)
  if (!stamp) return null
  const lines = ["BEGIN:VEVENT", property("UID", event.uid.replace(/[\u0000-\u001f\u007f\s]/g, "")), `DTSTAMP:${stamp}`, `LAST-MODIFIED:${stamp}`]
  let timed = false
  if ("start" in event.when) {
    const start = utcStamp(event.when.start)
    const end = utcStamp(event.when.end)
    if (!start || !end) return null
    lines.push(`DTSTART:${start}`, `DTEND:${end}`)
    timed = true
  } else {
    const first = dateValue(event.when.firstDay)
    const after = dayAfter(event.when.lastDay)
    if (!first || !after || after <= first) return null
    lines.push(`DTSTART;VALUE=DATE:${first}`, `DTEND;VALUE=DATE:${after}`)
  }
  lines.push(property("SUMMARY", icsEscape(event.summary)))
  if (event.description) lines.push(property("DESCRIPTION", icsEscape(event.description)))
  if (event.url) {
    try {
      lines.push(property("URL", new URL(event.url).href))
    } catch {
      // A link that isn't one is left out.
    }
  }
  lines.push(`STATUS:${event.cancelled ? "CANCELLED" : "CONFIRMED"}`, `SEQUENCE:${event.cancelled ? 1 : 0}`)
  // A day-long challenge doesn't make the writer look busy; a sprint does.
  lines.push(`TRANSP:${timed ? "OPAQUE" : "TRANSPARENT"}`)
  if (timed && !event.cancelled && event.remindMinutes && event.remindMinutes > 0) {
    lines.push("BEGIN:VALARM", "ACTION:DISPLAY", property("DESCRIPTION", icsEscape(event.summary)), `TRIGGER:-PT${Math.round(event.remindMinutes)}M`, "END:VALARM")
  }
  lines.push("END:VEVENT")
  return lines
}

/** The whole feed as the text a calendar app reads: CRLF line endings, folded lines, UTC times. */
export function buildIcs(calendar: IcsCalendar): string {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Ascrivia//Calendar feed//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    property("X-WR-CALNAME", icsEscape(calendar.name)),
  ]
  if (calendar.description) lines.push(property("X-WR-CALDESC", icsEscape(calendar.description)))
  // How often calendar apps that listen to this are asked to look again; most pick their own pace anyway.
  lines.push("REFRESH-INTERVAL;VALUE=DURATION:PT6H", "X-PUBLISHED-TTL:PT6H")
  for (const event of calendar.events) {
    const written = eventLines(event)
    if (written) lines.push(...written)
  }
  lines.push("END:VCALENDAR")
  return lines.join(CRLF) + CRLF
}
