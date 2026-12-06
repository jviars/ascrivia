// Sends the errors the app runs into to the circle's owner as they happen (app/api/problems), so they
// hear about a broken page or a failed save without waiting for someone to press Report a problem. Each
// kind of error goes once per page load, and only a few in all, so an error in a loop sends one.
// Only the error itself and the page go: never manuscript text (lib/support/problems.ts).
// Browser only, and not while developing.

import { getAuth } from "@/lib/cloud/client"
import { PROBLEM_LIMITS, problemKey, SENT_PROBLEM_KINDS, type ProblemRequest, type SentProblemKind } from "./problems"
import { currentPath, onProblem, type Problem } from "./report-context"

const PER_PAGE_LOAD = 10

// Errors that say nothing about Ascrivia: from browser extensions, the browser's own layout warning,
// and errors from other sites' scripts, which the browser hides the details of.
const NOISE = [/^Script error\.?$/i, /ResizeObserver loop/i, /(chrome|moz|safari(-web)?)-extension:\/\//i]

const sent = new Set<string>()

const isSent = (kind: Problem["kind"]): kind is SentProblemKind => (SENT_PROBLEM_KINDS as readonly string[]).includes(kind)

async function send(body: ProblemRequest) {
  try {
    const token = await getAuth()
      .getAccessToken()
      .catch(() => null)
    await fetch("/api/problems", {
      method: "POST",
      // Still goes if the writer is leaving the page.
      keepalive: true,
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    })
  } catch {
    // Telling us about a problem must never become one.
  }
}

export function installProblemSender(): () => void {
  if (typeof window === "undefined" || process.env.NODE_ENV !== "production") return () => {}
  return onProblem((problem) => {
    if (!isSent(problem.kind)) return
    // Offline, a save failing is expected: the writing is kept on this device until it can go.
    if (problem.kind === "save-failed" && !navigator.onLine) return
    if (NOISE.some((pattern) => pattern.test(problem.message) || pattern.test(problem.source ?? "") || pattern.test(problem.stack ?? ""))) return
    const key = problemKey(problem.kind, problem.message)
    if (sent.has(key) || sent.size >= PER_PAGE_LOAD) return
    sent.add(key)
    void send({
      kind: problem.kind,
      message: problem.message.slice(0, PROBLEM_LIMITS.message),
      source: problem.source?.slice(0, PROBLEM_LIMITS.source) ?? null,
      stack: problem.stack?.slice(0, PROBLEM_LIMITS.stack) ?? null,
      path: currentPath().slice(0, PROBLEM_LIMITS.path),
      app: { version: process.env.ASCRIVIA_VERSION || null, commit: process.env.ASCRIVIA_COMMIT || null },
      userAgent: navigator.userAgent.slice(0, PROBLEM_LIMITS.userAgent),
    })
  })
}
