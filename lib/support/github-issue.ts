// A problem report or an error as a new GitHub issue on Ascrivia's public project, filled in for the
// person to read, sign in to GitHub and submit themselves: the circle holds no GitHub token and never
// posts anything. Only what helps fix it goes: the words, the app's version, the browser, and the errors'
// messages and stacks, with web addresses, emails, ids, @handles and “quoted names” taken out. Never the
// circle's address, who sent it, their account or their writing. Fills the fields of
// .github/ISSUE_TEMPLATE/bug_report.yml by their ids. Shared by the browser and the tests.

import type { Feedback } from "@/lib/community/types"
import { describeBrowser, describeSightings } from "./feedback-email"
import { SENT_PROBLEM_KINDS } from "./problems"

export const NEW_ISSUE_URL = "https://github.com/jviars/ascrivia/issues/new"

// Browsers and GitHub take longer addresses, but past this GitHub may answer "URI Too Long".
export const GITHUB_URL_MAX = 6000

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {}

const asText = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value.trim() : null)

// Cut without leaving half an emoji, which encodeURIComponent refuses.
const clip = (text: string, length: number) => (text.length > length ? `${text.slice(0, Math.max(0, length - 1)).replace(/[\uD800-\uDBFF]$/, "")}…` : text)

// What could say who or where: a web address keeps only its path, so a stack still says which file.
export function scrub(text: string): string {
  return text
    .replace(/\b(?:https?|wss?):\/\/[^\s/?#)'"<>]+(\/?)/gi, (_, slash: string) => (slash ? "/" : "[address]"))
    .replace(/[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}\b/gi, "[email]")
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "[id]")
    .replace(/\b[a-z]{1,8}_(?=[a-z0-9]*\d)[a-z0-9]{8,}\b/gi, "[id]")
    .replace(/(^|[\s(])@[a-z0-9_]{2,}/gi, "$1@[someone]")
    .replace(/“[^”]*”/g, "“…”")
}

interface ErrorEntry {
  kind: string
  message: string
  source: string | null
  stack: string | null
}

// The errors a report carries: for an error, itself; for a problem, the ones the browser hit before it,
// newest first. Only real errors and failed saves, as lib/support/problem-sender.ts sends: console
// messages and toasts can quote anything.
function errorsOf(feedback: Pick<Feedback, "kind" | "message" | "details">): ErrorEntry[] {
  const entry = (kind: unknown, message: unknown, value: Record<string, unknown>): ErrorEntry | null => {
    const text = asText(message)
    if (!text || !(SENT_PROBLEM_KINDS as readonly unknown[]).includes(kind)) return null
    return { kind: String(kind), message: scrub(text), source: asText(value.source) && scrub(String(value.source)), stack: asText(value.stack) && scrub(String(value.stack)) }
  }
  if (feedback.kind === "error") {
    const problem = asRecord(feedback.details.problem)
    const found = entry(problem.kind, feedback.message, problem)
    return found ? [found] : []
  }
  const recent = Array.isArray(feedback.details.recentProblems) ? feedback.details.recentProblems : []
  return recent.map((value) => entry(asRecord(value).kind, asRecord(value).message, asRecord(value))).filter((value): value is ErrorEntry => Boolean(value))
}

const errorText = (errors: ErrorEntry[], stackMax: number) =>
  errors
    .map((error) =>
      [`[${error.kind}] ${error.message}`, error.source ? `at ${error.source}` : null, error.stack && stackMax > 0 ? clip(error.stack, stackMax) : null]
        .filter(Boolean)
        .join("\n"),
    )
    .join("\n\n")

// The new-issue address for a problem a writer sent, or an error the app hit.
export function githubIssueUrl(feedback: Pick<Feedback, "kind" | "message" | "details" | "count" | "writers">): string {
  const isError = feedback.kind === "error"
  const words = scrub(feedback.message.trim())
  const firstLine = words.split("\n")[0].replace(/\s+/g, " ").trim()
  const app = asRecord(feedback.details.app)
  const version = asText(app.version)
  const commit = asText(app.commit)
  const fixed = {
    template: "bug_report.yml",
    title: clip(isError ? `Error: ${firstLine}` : firstLine, 80),
    version: [version, commit ? `(${commit.slice(0, 12)})` : null].filter(Boolean).join(" "),
    browser: describeBrowser(feedback.details),
  }
  const build = (said: string, errors: string) => {
    const params = new URLSearchParams({ ...fixed, "what-happened": said, ...(errors ? { errors } : {}) })
    return `${NEW_ISSUE_URL}?${params.toString()}`
  }
  const said = isError ? `Ascrivia ran into this error on its own, ${describeSightings(feedback)}:\n\n${words}` : words

  // Too long: fewer errors (the oldest go first), then shorter stacks, then only the words, cut down.
  const errors = errorsOf(feedback)
  for (const stackMax of [Infinity, 1500, 600, 0]) {
    for (let count = errors.length; count > 0; count -= 1) {
      const url = build(said, errorText(errors.slice(0, count), stackMax))
      if (url.length <= GITHUB_URL_MAX) return url
    }
  }
  let text = said
  let url = build(text, "")
  while (url.length > GITHUB_URL_MAX && text.length > 1) {
    // An encoded character can take up to 9, so cutting this much can't overshoot by more than a little.
    text = clip(text, text.length - Math.ceil((url.length - GITHUB_URL_MAX) / 9) - 1)
    url = build(text, "")
  }
  return url
}
