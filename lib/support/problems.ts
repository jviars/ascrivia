// Errors the app runs into in a writer's browser, sent on their own so the circle's owner hears about
// them without anyone pressing Report a problem. The browser sends each kind of error once per page
// load (lib/support/problem-sender.ts); app/api/problems keeps one record per kind of error in the
// feedback collection, counting how often it happens and to how many writers, for Settings → Inbox →
// Errors, and the owner's email hears the first time one appears. Shared by the browser and the server.
// Nothing here carries manuscript text: an error's message and where in the code it happened.

import type { Feedback } from "@/lib/community/types"

// Uncaught errors (including a page that broke while showing), promises that failed with nobody
// waiting on them, and saves that didn't reach the account. Not console errors or messages shown to
// the writer: most of those are expected, like a handle that's taken.
export const SENT_PROBLEM_KINDS = ["error", "unhandled-rejection", "save-failed"] as const
export type SentProblemKind = (typeof SENT_PROBLEM_KINDS)[number]

export const PROBLEM_LIMITS = { message: 500, source: 300, stack: 4000, path: 300, userAgent: 400, version: 60 }
export const PROBLEM_REQUEST_MAX_BYTES = 16 * 1024

// Signed-in writers counted on one error. Past this it's "100 or more".
export const PROBLEM_WRITERS_KEPT = 100

export interface ProblemRequest {
  kind: SentProblemKind
  message: string
  // Where in the code: a file and line, or which error boundary caught it.
  source?: string | null
  stack?: string | null
  // The page, without query values that could sign someone in.
  path?: string | null
  app?: { version?: string | null; commit?: string | null }
  userAgent?: string | null
}

const clip = (value: unknown, limit: number): string | null => (typeof value === "string" && value.trim() ? value.trim().slice(0, limit) : null)

// What the server keeps of what a browser sent, or null when it isn't an error report at all.
export function cleanProblemRequest(body: unknown): Required<ProblemRequest> | null {
  if (!body || typeof body !== "object") return null
  const value = body as Record<string, unknown>
  const kind = SENT_PROBLEM_KINDS.find((entry) => entry === value.kind)
  const message = clip(value.message, PROBLEM_LIMITS.message)
  if (!kind || !message) return null
  const app = value.app && typeof value.app === "object" ? (value.app as Record<string, unknown>) : {}
  return {
    kind,
    message,
    source: clip(value.source, PROBLEM_LIMITS.source),
    stack: clip(value.stack, PROBLEM_LIMITS.stack),
    path: clip(value.path, PROBLEM_LIMITS.path),
    app: { version: clip(app.version, PROBLEM_LIMITS.version), commit: clip(app.commit, PROBLEM_LIMITS.version) },
    userAgent: clip(value.userAgent, PROBLEM_LIMITS.userAgent),
  }
}

// Which error this is. The same error about a different project, chapter or count is still the same
// error, so ids, numbers and names in curly quotes are set aside.
export function problemKey(kind: string, message: string): string {
  const normalized = message
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "#")
    .replace(/\b[a-z]{1,8}_[a-z0-9]{6,}\b/gi, "#")
    .replace(/\d+/g, "#")
    .replace(/“[^”]*”/g, "“…”")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200)
  return `${kind}:${normalized}`
}

// The record's id: the same for every sighting of one error, from any browser.
export async function problemId(key: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key))
  const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("")
  return `err_${hex.slice(0, 20)}`
}

// One more sighting of an error. The latest sighting's details replace the last one's, the count
// and the writers add up, and an error marked done opens again when it comes back. "new" and "back"
// say when the support inbox should hear about it.
export function mergeProblem(existing: Feedback | null, sighting: Feedback): { record: Feedback; announce: "new" | "back" | null } {
  if (!existing) return { record: sighting, announce: "new" }
  const writers = [...(existing.writers ?? [])]
  for (const writer of sighting.writers ?? []) if (!writers.includes(writer) && writers.length < PROBLEM_WRITERS_KEPT) writers.push(writer)
  const back = existing.status === "done"
  return {
    record: {
      ...sighting,
      id: existing.id,
      createdAt: existing.createdAt,
      count: (existing.count ?? 1) + 1,
      writers,
      emailed: back ? false : existing.emailed,
      status: "open",
      doneBy: null,
      doneAt: null,
      ...(existing.revision !== undefined ? { revision: existing.revision } : {}),
    },
    announce: back ? "back" : null,
  }
}
