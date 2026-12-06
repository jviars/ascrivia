// Days in a row a writer has written, across every project. Companions grow with it.
// The log maps local calendar days ("2026-10-06") to new words written that day.

export const STREAK_WORDS_PER_DAY = 50
const LOG_DAYS = 120

export function localDayKey(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, "0")
  const day = String(date.getDate()).padStart(2, "0")
  return `${date.getFullYear()}-${month}-${day}`
}

function previousDay(date: Date): Date {
  const result = new Date(date)
  result.setDate(result.getDate() - 1)
  return result
}

export interface StreakStatus {
  // Consecutive days that met the daily count, ending today or, if today has not met it yet, yesterday.
  days: number
  todayWords: number
  todayCounts: boolean
  // New words on each of the last seven days, oldest first; the last entry is today.
  week: number[]
}

export function streakStatus(log: Record<string, number>, now: Date, wordsPerDay = STREAK_WORDS_PER_DAY): StreakStatus {
  const todayWords = log[localDayKey(now)] ?? 0
  const todayCounts = todayWords >= wordsPerDay
  const week: number[] = []
  for (let offset = 6; offset >= 0; offset -= 1) {
    const day = new Date(now)
    day.setDate(now.getDate() - offset)
    week.push(log[localDayKey(day)] ?? 0)
  }
  let days = todayCounts ? 1 : 0
  let cursor = previousDay(now)
  for (let guard = 0; guard < LOG_DAYS; guard += 1) {
    if ((log[localDayKey(cursor)] ?? 0) < wordsPerDay) break
    days += 1
    cursor = previousDay(cursor)
  }
  return { days, todayWords, todayCounts, week }
}

// Adds words to today and drops days older than the log keeps.
export function addWordsToLog(log: Record<string, number>, words: number, now: Date): Record<string, number> {
  const today = localDayKey(now)
  const next: Record<string, number> = { ...log, [today]: (log[today] ?? 0) + Math.max(0, Math.round(words)) }
  const keys = Object.keys(next).sort().reverse()
  for (const key of keys.slice(LOG_DAYS)) delete next[key]
  return next
}

// Late-night writing: 11pm to 4am. The key names the night by the evening it began.
export function lateNightKey(now: Date): string | null {
  const hour = now.getHours()
  if (hour >= 23) return localDayKey(now)
  if (hour < 4) return localDayKey(previousDay(now))
  return null
}

// Word counts reported by the workspace. Only additions count; deleting and retyping is not progress.
type Listener = (words: number) => void
const listeners = new Set<Listener>()

export function reportWordsWritten(words: number) {
  if (!(words > 0)) return
  for (const listener of listeners) listener(words)
}

export function subscribeWordsWritten(listener: Listener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
