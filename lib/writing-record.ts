// How a book came to be written: on which days, in how many sittings, and how much was typed here
// versus pasted or brought in. The editor keeps the record as the writer works, one entry per day
// in the project (targetsSettings.writingRecord), and never anything of the text itself. A writer
// can show a summary on a published book; it's evidence of the work behind it, not proof.

import type { AscriviaProject, WritingDay } from "./project-types"

// A pause longer than this starts a new sitting.
export const SESSION_GAP_MS = 30 * 60 * 1000

/* ---------- words that arrive without typing --------------------------
   Pasting, dropping, restoring a snapshot, or importing a Word file adds words the writer didn't
   type just now. Whatever does that notes the words here, and the next count of words added
   takes them out of "typed". */

let pendingBroughtIn = 0

export const noteWordsBroughtIn = (words: number) => {
  if (Number.isFinite(words) && words > 0) pendingBroughtIn += Math.round(words)
}

export const takeWordsBroughtIn = (): number => {
  const words = pendingBroughtIn
  pendingBroughtIn = 0
  return words
}

export const countPlainWords = (text: string): number => text.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length

/* ---------- recording -------------------------------------------------- */

export interface WritingActivity {
  // When words were last added, and the minute that happened in.
  lastActiveAt: number | null
  lastMinute: number | null
}

export const EMPTY_ACTIVITY: WritingActivity = { lastActiveAt: null, lastMinute: null }

export const EMPTY_WRITING_DAY: WritingDay = { typed: 0, broughtIn: 0, sessions: 0, minutes: 0 }

// Adds words just written to the day's entry. Returns the new record and activity; the inputs
// are left alone so this can run inside a React state update.
export function addToWritingRecord(
  record: Record<string, WritingDay>,
  dayKey: string,
  words: { typed: number; broughtIn: number },
  activity: WritingActivity,
  now: number,
): { record: Record<string, WritingDay>; activity: WritingActivity } {
  const minute = Math.floor(now / 60_000)
  const newSession = activity.lastActiveAt === null || now - activity.lastActiveAt > SESSION_GAP_MS
  const newMinute = activity.lastMinute !== minute
  const day = record[dayKey] ?? EMPTY_WRITING_DAY
  return {
    record: {
      ...record,
      [dayKey]: {
        typed: day.typed + Math.max(0, words.typed),
        broughtIn: day.broughtIn + Math.max(0, words.broughtIn),
        sessions: day.sessions + (newSession ? 1 : 0),
        minutes: day.minutes + (newMinute ? 1 : 0),
      },
    },
    activity: { lastActiveAt: now, lastMinute: minute },
  }
}

/* ---------- summary ---------------------------------------------------- */

export interface WritingRecordSummary {
  // The first and last days words were added.
  firstDay: string | null
  lastDay: string | null
  daysWritten: number
  // Sittings and active minutes, counted since the record began.
  sessions: number
  minutes: number
  typedWords: number
  // Pasted, dropped, restored, or imported into a scene.
  broughtInWords: number
  // Written before Ascrivia kept this record, or already in the project when it arrived.
  earlierWords: number
  // The day the record began, if it has.
  recordSince: string | null
}

const positive = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0)

export function summarizeWritingRecord(project: Pick<AscriviaProject, "settings">, importedWords = 0): WritingRecordSummary {
  const targets = project.settings?.targetsSettings
  const history = targets?.dailyWordHistory ?? {}
  const record = targets?.writingRecord ?? {}
  const days = Object.keys(history)
    .filter((day) => positive(history[day]) > 0)
    .sort()
  const recordDays = Object.keys(record).sort()

  let typedWords = 0
  let broughtInWords = 0
  let sessions = 0
  let minutes = 0
  for (const day of recordDays) {
    const entry = record[day]
    typedWords += positive(entry?.typed)
    broughtInWords += positive(entry?.broughtIn)
    sessions += positive(entry?.sessions)
    minutes += positive(entry?.minutes)
  }
  const historyWords = Object.values(history).reduce<number>((total, words) => total + positive(words), 0)
  // Days from before the record existed still count as words written, just not typed or pasted.
  const unrecorded = Math.max(0, historyWords - typedWords - broughtInWords)

  return {
    firstDay: days[0] ?? null,
    lastDay: days[days.length - 1] ?? null,
    daysWritten: days.length,
    sessions,
    minutes,
    typedWords,
    broughtInWords,
    earlierWords: unrecorded + Math.max(0, Math.round(importedWords)),
    recordSince: recordDays[0] ?? null,
  }
}

// The share of recorded words that were typed, 0 to 1, or null with nothing recorded.
export const typedShare = (summary: WritingRecordSummary): number | null => {
  const recorded = summary.typedWords + summary.broughtInWords
  return recorded > 0 ? summary.typedWords / recorded : null
}

// A summary that says nothing useful isn't worth showing.
export const hasWritingRecord = (summary: WritingRecordSummary | null | undefined): summary is WritingRecordSummary =>
  Boolean(summary && summary.typedWords + summary.broughtInWords > 0)

export const formatHours = (minutes: number): string => {
  if (minutes < 60) return `${minutes} ${minutes === 1 ? "minute" : "minutes"}`
  const hours = Math.round(minutes / 6) / 10
  return `${hours.toLocaleString()} ${hours === 1 ? "hour" : "hours"}`
}
