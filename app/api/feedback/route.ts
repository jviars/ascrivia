// "Report a problem" from the account menu. Each one is kept in the database (the feedback
// collection), where the circle's owners read it under Settings → Inbox, and emailed to them once the
// circle has email (lib/server/support-mail.ts). The server sends it nowhere else: posting it on GitHub
// is something the writer or an owner does themselves, in their own browser.
// Only writers signed in to the circle can send one. When it can be neither saved nor emailed, the
// whole thing goes to the server's log.

import { createId } from "@/lib/cloud/local-db"
import type { Feedback } from "@/lib/community/types"
import { getServerDb, serverDbConfigured } from "@/lib/server/db"
import { slidingWindow } from "@/lib/server/rate-limit"
import { readUpTo } from "@/lib/server/read-body"
import { getAuthAdmin } from "@/lib/server/stack"
import { identify } from "@/lib/server/supabase-admin"
import { sendSupportEmail, supportMailConfigured } from "@/lib/server/support-mail"
import {
  FEEDBACK_DETAILS_MAX_BYTES,
  FEEDBACK_MESSAGE_MAX,
  type FeedbackRequest,
  type FeedbackResponse,
} from "@/lib/support/feedback"
import { formatFeedbackEmail } from "@/lib/support/feedback-email"

const NO_STORE = { "cache-control": "no-store" }

const reply = (body: FeedbackResponse, status = 200) => Response.json(body, { status, headers: NO_STORE })

// A few in a row is someone having a bad day; dozens is a script.
const tooMany = slidingWindow(6, 10 * 60 * 1000)

const text = (value: unknown, limit: number) => (typeof value === "string" ? value.trim().slice(0, limit) : "")

// The browser's details, cut down if a runaway error loop made them huge.
const boundedDetails = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {}
  const details = value as Record<string, unknown>
  const size = JSON.stringify(details).length
  if (size <= FEEDBACK_DETAILS_MAX_BYTES) return details
  const { recentProblems, ...rest } = details
  const lighter = {
    ...rest,
    recentProblems: Array.isArray(recentProblems)
      ? recentProblems.slice(0, 10).map((entry) => {
          const { stack, ...problem } = (entry ?? {}) as Record<string, unknown>
          return { ...problem, stack: typeof stack === "string" ? stack.slice(0, 500) : undefined }
        })
      : recentProblems,
  }
  if (JSON.stringify(lighter).length <= FEEDBACK_DETAILS_MAX_BYTES) return { ...lighter, trimmed: `${size} bytes cut down` }
  return { trimmed: `${size} bytes were too many to keep`, where: details.where, time: details.time }
}

// What the browser said about itself. Not where it is: no address, city or country is kept.
const connectionOf = (request: Request): Record<string, unknown> => ({
  userAgent: request.headers.get("user-agent"),
  acceptLanguage: request.headers.get("accept-language"),
})

const serverReady = () => Boolean(process.env.JWT_SECRET) && serverDbConfigured()

// The writer behind it, from their checked sign-in; the email to write back to comes from the account
// itself. Null when nobody is signed in, or the sign-in can't be checked.
async function whoSent(request: Request, body: FeedbackRequest) {
  const fromBrowser = body.reporter && typeof body.reporter === "object" ? body.reporter : null
  const authorization = request.headers.get("authorization")
  if (!authorization || !serverReady()) return null
  const identity = await identify(authorization).catch(() => null)
  if (!identity) return null
  const { data } = await getAuthAdmin()
    .auth.admin.getUserById(identity.userId)
    .catch(() => ({ data: { user: null } }))
  const user = data.user
  return {
    userId: identity.userId,
    account: {
      verified: true,
      userId: identity.userId,
      handle: identity.handle ?? (text(fromBrowser?.handle, 100) || null),
      displayName: identity.displayName ?? (text(fromBrowser?.displayName, 200) || null),
      email: user?.email ?? null,
      emailConfirmed: user?.email_confirmed_at ?? null,
      accountCreated: user?.created_at ?? null,
      lastSignIn: user?.last_sign_in_at ?? null,
    },
    replyTo: user?.email ?? null,
  }
}

export async function POST(request: Request) {
  let body: FeedbackRequest
  try {
    // The browser clips what it sends well below this; the details are cut to size below.
    const sent = await readUpTo(request, 1024 * 1024)
    if (sent === null) return reply({ ok: false, message: "That was too much to send. Make it shorter and try again." }, 413)
    body = JSON.parse(sent) as FeedbackRequest
  } catch {
    return reply({ ok: false, message: "That didn't arrive whole. Try sending it again." }, 400)
  }

  const message = text(body?.message, FEEDBACK_MESSAGE_MAX)
  if (!message) return reply({ ok: false, message: "Tell us what happened first." }, 400)

  const sender = await whoSent(request, body)
  if (!sender) return reply({ ok: false, message: "Your sign-in has ended. Sign in again, then send this." }, 401)
  const { userId, account, replyTo } = sender
  const connection = connectionOf(request)
  if (tooMany(userId)) {
    return reply({ ok: false, message: "That's a lot in a few minutes. Give it a little while, then try again." }, 429)
  }

  const id = createId("fb")
  const createdAt = new Date().toISOString()
  const feedback: Feedback = {
    id,
    kind: "problem",
    message,
    userId,
    account,
    replyTo,
    connection,
    details: boundedDetails(body.details),
    emailed: false,
    status: "open",
    createdAt,
    sortKey: `${createdAt}${id}`,
  }

  // Emailing needs the database too: it looks up who the circle's owners are.
  const db = getServerDb()

  if (await supportMailConfigured()) {
    try {
      await sendSupportEmail(db, { ...formatFeedbackEmail(feedback), replyTo })
      feedback.emailed = true
    } catch (error) {
      console.error("Ascrivia couldn't email feedback:", error)
    }
  }

  let stored = false
  try {
    await db.put("feedback", feedback)
    stored = true
  } catch (error) {
    console.error("Ascrivia couldn't save feedback:", error)
  }

  const label = `Problem report ${id} from ${account.handle ? `@${account.handle}` : account.userId}`
  if (stored || feedback.emailed) {
    console.log(`${label}${feedback.emailed ? ", emailed" : ""}${stored ? ", saved" : ""}.`)
  } else {
    // Kept in the server's log so it can still be read (Railway: the ascrivia service's Logs).
    console.log(`${label} (not emailed or saved):`, JSON.stringify(feedback))
  }

  // None of it worked: let the writer try again.
  if (!stored && !feedback.emailed) {
    return reply({ ok: false, message: "We couldn't send that just now. Try again in a moment." }, 503)
  }
  return reply({ ok: true })
}
