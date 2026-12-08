// "Report a problem" from the account menu. The writer only types what went wrong; the browser adds
// where they were, the time, their device and browser, recent errors and what the page was doing
// (lib/support/report-context.ts), and app/api/feedback keeps it for the circle's owner (Settings → Inbox)
// and emails them once the circle has email. The server never sends it anywhere else; the writer, or an
// owner from the inbox, can post it on GitHub themselves (lib/support/github-issue.ts). Shared by the
// browser and the server, so it imports nothing from either.

export const FEEDBACK_MESSAGE_MAX = 5000
// The quiet details are capped too, so a runaway error loop can't send a megabyte of stack traces.
export const FEEDBACK_DETAILS_MAX_BYTES = 128 * 1024

// Where ideas for the app itself go: the open-source project's feature request form, not the circle.
export const FEATURE_REQUEST_URL = "https://github.com/jviars/ascrivia/issues/new?template=feature_request.yml"

export interface FeedbackReporter {
  id: string
  handle: string
  displayName: string
}

export interface FeedbackRequest {
  message: string
  // The signed-in writer as the browser knows them. The server goes by the access token, and uses this
  // only for a name the sign-in doesn't have.
  reporter?: FeedbackReporter | null
  details: Record<string, unknown>
}

export interface FeedbackResponse {
  ok: boolean
  // Written for the writer when something went wrong.
  message?: string
}
