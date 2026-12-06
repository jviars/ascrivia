// What time it is for a writer, in their own timezone: the date, the hour and the day of the week. The
// digest comes in the writer's morning and the Sunday recap on their Sunday morning, and "morning" is a
// different moment for each timezone, so the apps run every hour and send to whoever's morning it is.
//
// A timezone the browser reported but this server doesn't know, or none at all, counts as UTC.
//
// No "server-only" here, so the tests can reach it.

export interface LocalTime {
  // The writer's calendar day: "2026-10-30".
  date: string
  // 0 to 23.
  hour: number
  // 0 is Sunday.
  weekday: number
  // The timezone that was used.
  zone: string
}

/** The morning, in the writer's hours: from here (inclusive) to MORNING_UNTIL (exclusive). */
export const MORNING_FROM = 8
export const MORNING_UNTIL = 12

const formatters = new Map<string, Intl.DateTimeFormat | null>()

function formatterFor(zone: string): Intl.DateTimeFormat | null {
  if (formatters.has(zone)) return formatters.get(zone) ?? null
  let formatter: Intl.DateTimeFormat | null = null
  try {
    formatter = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", weekday: "short" })
  } catch {
    formatter = null
  }
  formatters.set(zone, formatter)
  return formatter
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]

/** The date, hour and weekday at `at` in `zone` ("Europe/London"); UTC when the zone is missing or unknown. */
export function localTime(at: Date, zone: string | null | undefined): LocalTime {
  const wanted = zone && /^[A-Za-z][A-Za-z0-9_+\-/]{0,60}$/.test(zone) ? zone : "UTC"
  const formatter = formatterFor(wanted) ?? formatterFor("UTC")!
  const used = formatterFor(wanted) ? wanted : "UTC"
  const parts: Record<string, string> = {}
  for (const part of formatter.formatToParts(at)) parts[part.type] = part.value
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    hour: Number(parts.hour) % 24,
    weekday: Math.max(0, WEEKDAYS.indexOf(parts.weekday)),
    zone: used,
  }
}

/** Whether it is morning for the writer: the hours a digest or recap may go out. Several hours, so a server that was down at eight still sends. */
export const isMorning = (time: LocalTime): boolean => time.hour >= MORNING_FROM && time.hour < MORNING_UNTIL

/** Whether it is Sunday morning for the writer. */
export const isSundayMorning = (time: LocalTime): boolean => time.weekday === 0 && isMorning(time)
