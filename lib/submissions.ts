// The submission tracker (Plus): queries to agents and submissions to magazines, contests and presses,
// what went with each, what came back, and how a writer's replies add up. Plain data and arithmetic,
// shared by the server (lib/community/forum-submissions.ts) and the page (app/(site)/(app)/(community)/submissions).

import type { Submission, SubmissionKind, SubmissionMaterial, SubmissionStatus } from "./community/types"

export const SUBMISSION_KINDS: { id: SubmissionKind; label: string; recipient: string; outlet: string; followUpWeeks: number | null }[] = [
  { id: "agent", label: "Literary agent", recipient: "Agent", outlet: "Agency", followUpWeeks: 8 },
  { id: "magazine", label: "Magazine or journal", recipient: "Editor", outlet: "Magazine", followUpWeeks: 12 },
  { id: "contest", label: "Contest or prize", recipient: "Judge or reader", outlet: "Contest", followUpWeeks: null },
  { id: "publisher", label: "Publisher or press", recipient: "Editor", outlet: "Press", followUpWeeks: 12 },
  { id: "other", label: "Somewhere else", recipient: "Who", outlet: "Where", followUpWeeks: null },
]

export const SUBMISSION_STATUSES: { id: SubmissionStatus; label: string; tone: "waiting" | "hopeful" | "good" | "closed" }[] = [
  { id: "sent", label: "Sent, waiting", tone: "waiting" },
  { id: "requested", label: "More pages asked for", tone: "hopeful" },
  { id: "shortlisted", label: "Shortlisted", tone: "hopeful" },
  { id: "offer", label: "Offer", tone: "good" },
  { id: "accepted", label: "Accepted", tone: "good" },
  { id: "declined", label: "Declined", tone: "closed" },
  { id: "no-response", label: "No answer, closed", tone: "closed" },
  { id: "withdrawn", label: "Withdrawn", tone: "closed" },
]

export const SUBMISSION_MATERIALS: { id: SubmissionMaterial; label: string }[] = [
  { id: "query", label: "Query letter" },
  { id: "synopsis", label: "Synopsis" },
  { id: "sample", label: "Sample pages" },
  { id: "full", label: "Full manuscript" },
  { id: "story", label: "Story or poem" },
  { id: "other", label: "Something else" },
]

export const isSubmissionKind = (value: unknown): value is SubmissionKind => SUBMISSION_KINDS.some((kind) => kind.id === value)
export const isSubmissionStatus = (value: unknown): value is SubmissionStatus => SUBMISSION_STATUSES.some((status) => status.id === value)
export const isSubmissionMaterial = (value: unknown): value is SubmissionMaterial => SUBMISSION_MATERIALS.some((material) => material.id === value)

export const kindOf = (id: SubmissionKind) => SUBMISSION_KINDS.find((kind) => kind.id === id) ?? SUBMISSION_KINDS[SUBMISSION_KINDS.length - 1]
export const statusOf = (id: SubmissionStatus) => SUBMISSION_STATUSES.find((status) => status.id === id) ?? SUBMISSION_STATUSES[0]

// Still out there, waiting on someone: these get follow-up reminders.
export const WAITING: ReadonlySet<SubmissionStatus> = new Set(["sent", "requested", "shortlisted"])
// An answer of any kind came back.
export const RESPONDED: ReadonlySet<SubmissionStatus> = new Set(["requested", "shortlisted", "offer", "accepted", "declined"])
// They wanted to see more, at some point.
const INTERESTED: ReadonlySet<SubmissionStatus> = new Set(["requested", "shortlisted", "offer", "accepted"])

export const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/
export const isDayKey = (value: unknown): value is string => typeof value === "string" && DAY_KEY.test(value) && Number.isFinite(Date.parse(`${value}T00:00:00Z`))

const DAY_MS = 86_400_000
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS)
export const addDaysTo = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10)

// When to follow up by default, for the kind of place it went.
export const defaultFollowUp = (kind: SubmissionKind, sentOn: string): string | null => {
  const weeks = kindOf(kind).followUpWeeks
  return weeks && isDayKey(sentOn) ? addDaysTo(sentOn, weeks * 7) : null
}

export interface SubmissionStats {
  // Everything sent, leaving out what the writer withdrew before anyone answered.
  sent: number
  waiting: number
  responses: number
  // Of what was sent, how much has had an answer of any kind, and how much drew interest (pages asked for,
  // a shortlist, an offer). Whole percentages; null with nothing sent.
  responseRate: number | null
  requests: number
  requestRate: number | null
  offers: number
  // Days from sending to the first answer, on average; null with no answers yet.
  averageReplyDays: number | null
}

export function submissionStats(submissions: Submission[]): SubmissionStats {
  const counted = submissions.filter((submission) => !(submission.status === "withdrawn" && !submission.respondedOn))
  const responded = counted.filter((submission) => submission.respondedOn)
  const interested = counted.filter((submission) => INTERESTED.has(submission.status) || submission.history.some((entry) => INTERESTED.has(entry.status)))
  const offers = counted.filter((submission) => submission.status === "offer" || submission.status === "accepted" || submission.history.some((entry) => entry.status === "offer"))
  const rate = (part: number) => (counted.length > 0 ? Math.round((part / counted.length) * 100) : null)
  const replyDays = responded.map((submission) => daysBetween(submission.sentOn, submission.respondedOn as string)).filter((days) => days >= 0)
  return {
    sent: counted.length,
    waiting: counted.filter((submission) => WAITING.has(submission.status)).length,
    responses: responded.length,
    responseRate: rate(responded.length),
    requests: interested.length,
    requestRate: rate(interested.length),
    offers: offers.length,
    averageReplyDays: replyDays.length > 0 ? Math.round(replyDays.reduce((total, days) => total + days, 0) / replyDays.length) : null,
  }
}

// Lucy's reminder, after "Ascrivia".
export function followUpLabel(submission: Pick<Submission, "title" | "recipient" | "outlet" | "status" | "sentOn" | "statusOn">, today: string): string {
  const who = submission.recipient || submission.outlet || "them"
  const since = submission.status === "sent" ? submission.sentOn : submission.statusOn
  const weeks = Math.max(1, Math.round(daysBetween(since, today) / 7))
  const span = `${weeks} ${weeks === 1 ? "week" : "weeks"}`
  const what = `“${submission.title || "your manuscript"}”`
  const lead =
    submission.status === "requested"
      ? `it's been ${span} since ${who} asked for more of ${what}`
      : submission.status === "shortlisted"
        ? `it's been ${span} since ${who} shortlisted ${what}`
        : `it's been ${span} since you sent ${what} to ${who}`
  return `reminds you: ${lead}. Time to follow up, or mark it closed.`
}
