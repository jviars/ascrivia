// Pacing: when a manuscript reaches its word target at the rate the writer has been going, and what a
// deadline asks of each day. Worked out from the project's own record of words added each day
// (dailyWordHistory), so it counts only what the writer actually wrote here.

const DAY_MS = 86_400_000

export const RECENT_DAYS = 14

const parseDay = (day: string) => Date.parse(`${day}T12:00:00Z`)
export const addDays = (day: string, count: number) => new Date(parseDay(day) + count * DAY_MS).toISOString().slice(0, 10)
export const daysBetween = (from: string, to: string) => Math.round((parseDay(to) - parseDay(from)) / DAY_MS)

export interface PacingInput {
  history: Record<string, number>
  total: number
  target: number
  deadline?: string | null
  // The writer's own day, YYYY-MM-DD.
  today: string
}

export interface Pacing {
  // Words over the last RECENT_DAYS days, today included, and on how many of them.
  recentWords: number
  recentWritingDays: number
  // Words a day, over those days (days off count).
  perDay: number
  remaining: number
  reached: boolean
  // When the target falls at that rate; null when nothing's been written lately.
  projectedFinish: string | null
  deadline: { day: string; daysLeft: number; perDayNeeded: number; onTrack: boolean; passed: boolean } | null
  // The last 30 days, oldest first.
  last30: { day: string; words: number }[]
  // Average words on each weekday you wrote, Sunday first.
  weekdays: number[]
  bestDay: { day: string; words: number } | null
}

export function computePacing({ history, total, target, deadline, today }: PacingInput): Pacing {
  const words = (day: string) => {
    const value = history[day]
    return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0
  }
  let recentWords = 0
  let recentWritingDays = 0
  for (let offset = 0; offset < RECENT_DAYS; offset += 1) {
    const value = words(addDays(today, -offset))
    recentWords += value
    if (value > 0) recentWritingDays += 1
  }
  const perDay = recentWords / RECENT_DAYS
  const remaining = Math.max(0, target - total)
  const reached = target > 0 && total >= target
  const projectedFinish = reached ? today : perDay > 0 ? addDays(today, Math.ceil(remaining / perDay)) : null

  let deadlineView: Pacing["deadline"] = null
  if (deadline) {
    const daysLeft = daysBetween(today, deadline) + 1
    const passed = daysLeft <= 0
    const perDayNeeded = passed ? remaining : Math.ceil(remaining / daysLeft)
    deadlineView = { day: deadline, daysLeft: Math.max(0, daysLeft), perDayNeeded, onTrack: reached || (!passed && perDay >= perDayNeeded), passed: passed && !reached }
  }

  const last30 = Array.from({ length: 30 }, (_, index) => {
    const day = addDays(today, index - 29)
    return { day, words: words(day) }
  })

  const weekdayTotals = [0, 0, 0, 0, 0, 0, 0]
  const weekdayDays = [0, 0, 0, 0, 0, 0, 0]
  let bestDay: Pacing["bestDay"] = null
  for (const [day, value] of Object.entries(history)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !(value > 0)) continue
    const weekday = new Date(parseDay(day)).getUTCDay()
    weekdayTotals[weekday] += value
    weekdayDays[weekday] += 1
    if (!bestDay || value > bestDay.words) bestDay = { day, words: value }
  }

  return {
    recentWords,
    recentWritingDays,
    perDay,
    remaining,
    reached,
    projectedFinish,
    deadline: deadlineView,
    last30,
    weekdays: weekdayTotals.map((value, index) => (weekdayDays[index] ? Math.round(value / weekdayDays[index]) : 0)),
    bestDay,
  }
}

export const formatDay = (day: string, options: Intl.DateTimeFormatOptions = { month: "long", day: "numeric", year: "numeric" }) =>
  new Date(parseDay(day)).toLocaleDateString(undefined, { ...options, timeZone: "UTC" })
