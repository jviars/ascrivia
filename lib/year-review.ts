// A writer's year in writing, across every project they write in: words, days, the longest run of
// days, the best month and day, and the whole breakdown: month by month, weekdays, projects, sittings
// and hours, keepsakes, books published, sprints and challenges. Built on Ascrivia's server from project
// listings (their writing records, never the writing).

export interface YearProjectSource {
  id: string
  title: string
  // Words added each day this writer is credited with, and the writing record's days (owned projects).
  history: Record<string, number>
  typed: Record<string, number>
  record?: Record<string, { sessions?: number; minutes?: number }>
}

export interface YearSource {
  year: number
  projects: YearProjectSource[]
  keepsakes: { badgeId: string; name: string; earnedAt: string }[]
  published: { id: string; title: string; publishedAt: string }[]
  sprints: { minutes: number; words: number; endedAt: string }[]
  challengesFinished: string[]
  draftsCompleted: { title: string; at: string }[]
}

export interface YearInReview {
  year: number
  words: number
  typedWords: number
  days: number
  longestStreak: { days: number; from: string | null; to: string | null }
  bestDay: { day: string; words: number } | null
  bestMonth: { month: number; words: number } | null
  keepsakeCount: number
  booksPublished: number
  // The years this writer has words in, newest first, for choosing another.
  years: number[]
  // Words in each month, January first. On the card for everyone.
  months: number[]
  // The breakdown.
  weekdays: number[]
  averagePerWritingDay: number
  projects: { id: string; title: string; words: number; days: number }[]
  sessions: number
  minutes: number
  keepsakes: { badgeId: string; name: string; earnedAt: string }[]
  published: { id: string; title: string; publishedAt: string }[]
  sprints: { count: number; minutes: number; words: number }
  challengesFinished: number
  draftsCompleted: { title: string; at: string }[]
  firstDay: string | null
  lastDay: string | null
}

const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/
const positive = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0)
const nextDay = (day: string) => new Date(Date.parse(`${day}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10)

export function buildYearInReview(source: YearSource): YearInReview {
  const prefix = `${source.year}-`
  const byDay = new Map<string, number>()
  let typedWords = 0
  let sessions = 0
  let minutes = 0
  const years = new Set<number>()
  const projects: YearInReview["projects"] = []

  for (const project of source.projects) {
    let projectWords = 0
    let projectDays = 0
    for (const [day, raw] of Object.entries(project.history)) {
      const words = positive(raw)
      if (!DAY_KEY.test(day) || words === 0) continue
      years.add(Number(day.slice(0, 4)))
      if (!day.startsWith(prefix)) continue
      byDay.set(day, (byDay.get(day) ?? 0) + words)
      projectWords += words
      projectDays += 1
    }
    for (const [day, raw] of Object.entries(project.typed)) if (day.startsWith(prefix)) typedWords += positive(raw)
    for (const [day, entry] of Object.entries(project.record ?? {})) {
      if (!day.startsWith(prefix)) continue
      sessions += positive(entry?.sessions)
      minutes += positive(entry?.minutes)
    }
    if (projectWords > 0) projects.push({ id: project.id, title: project.title, words: projectWords, days: projectDays })
  }

  const days = Array.from(byDay.keys()).sort()
  const words = Array.from(byDay.values()).reduce((total, value) => total + value, 0)
  const months = Array.from({ length: 12 }, () => 0)
  const weekdays = Array.from({ length: 7 }, () => 0)
  let bestDay: YearInReview["bestDay"] = null
  for (const [day, value] of byDay) {
    months[Number(day.slice(5, 7)) - 1] += value
    weekdays[new Date(`${day}T12:00:00Z`).getUTCDay()] += value
    if (!bestDay || value > bestDay.words || (value === bestDay.words && day < bestDay.day)) bestDay = { day, words: value }
  }
  const bestMonthIndex = months.reduce((best, value, index) => (value > months[best] ? index : best), 0)

  // The longest run of consecutive days with words.
  let longest = { days: 0, from: null as string | null, to: null as string | null }
  let runStart: string | null = null
  let runLength = 0
  let previous: string | null = null
  for (const day of days) {
    if (previous && nextDay(previous) === day) {
      runLength += 1
    } else {
      runStart = day
      runLength = 1
    }
    if (runLength > longest.days) longest = { days: runLength, from: runStart, to: day }
    previous = day
  }

  const inYear = (iso: string) => iso.startsWith(prefix)
  const keepsakes = source.keepsakes.filter((entry) => inYear(entry.earnedAt)).sort((left, right) => left.earnedAt.localeCompare(right.earnedAt))
  const published = source.published.filter((entry) => inYear(entry.publishedAt)).sort((left, right) => left.publishedAt.localeCompare(right.publishedAt))
  const sprints = source.sprints.filter((entry) => inYear(entry.endedAt) && entry.words > 0)

  return {
    year: source.year,
    words,
    typedWords,
    days: days.length,
    longestStreak: longest,
    bestDay,
    bestMonth: words > 0 ? { month: bestMonthIndex, words: months[bestMonthIndex] } : null,
    keepsakeCount: keepsakes.length,
    booksPublished: published.length,
    years: Array.from(years).sort((left, right) => right - left),
    months,
    weekdays,
    averagePerWritingDay: days.length ? Math.round(words / days.length) : 0,
    projects: projects.sort((left, right) => right.words - left.words).slice(0, 8),
    sessions,
    minutes,
    keepsakes,
    published,
    sprints: { count: sprints.length, minutes: sprints.reduce((total, entry) => total + entry.minutes, 0), words: sprints.reduce((total, entry) => total + entry.words, 0) },
    challengesFinished: source.challengesFinished.filter(inYear).length,
    draftsCompleted: source.draftsCompleted.filter((entry) => inYear(entry.at)),
    firstDay: days[0] ?? null,
    lastDay: days[days.length - 1] ?? null,
  }
}

export const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]
export const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
