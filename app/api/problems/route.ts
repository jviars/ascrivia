// Errors the app ran into in writers' browsers, sent without them doing anything
// (lib/support/problem-sender.ts). Every sighting of the same error lands on one record in the
// feedback collection, counted, for the circle's owners under Settings → Inbox → Errors. Their inbox
// hears the first time a signed-in writer's error appears, and again if one marked done comes back,
// once the circle has email. Nothing here says where the writer is: no address, city or country is kept.

import type { Feedback } from "@/lib/community/types"
import { getServerDb, serverDbConfigured } from "@/lib/server/db"
import { slidingWindow, visitorAddress } from "@/lib/server/rate-limit"
import { readUpTo } from "@/lib/server/read-body"
import { identify } from "@/lib/server/supabase-admin"
import { sendSupportEmail, supportMailConfigured } from "@/lib/server/support-mail"
import { formatFeedbackEmail } from "@/lib/support/feedback-email"
import { cleanProblemRequest, mergeProblem, PROBLEM_REQUEST_MAX_BYTES, problemId, problemKey } from "@/lib/support/problems"

const NO_STORE = { "cache-control": "no-store" }

const done = (status = 204) => new Response(null, { status, headers: NO_STORE })

// The browser sends each error once per page load, so more than this from one writer or address is
// a loop of reloads or a script.
const tooMany = slidingWindow(20, 10 * 60 * 1000)

// The owners' inbox hears about a new error at most this often, so a script making errors up can't
// fill it. Every error is still kept and counted.
const EMAILS_PER_HOUR = 10
// Errors from people not signed in are kept up to this many, so a script can't fill the database
// with made-up ones from many addresses; ones already kept still count.
const MAX_UNSIGNED_ERRORS = 500
let emailedAt: number[] = []
const mayEmail = () => {
  const now = Date.now()
  emailedAt = emailedAt.filter((time) => now - time < 60 * 60 * 1000)
  if (emailedAt.length >= EMAILS_PER_HOUR) return false
  emailedAt.push(now)
  return true
}

const serverReady = () => Boolean(process.env.JWT_SECRET) && serverDbConfigured()

export async function POST(request: Request) {
  let body: unknown
  try {
    const text = await readUpTo(request, PROBLEM_REQUEST_MAX_BYTES)
    if (text === null) return done(413)
    body = JSON.parse(text)
  } catch {
    return done(400)
  }
  const problem = cleanProblemRequest(body)
  if (!problem) return done(400)

  const authorization = request.headers.get("authorization")
  const identity = authorization && serverReady() ? await identify(authorization).catch(() => null) : null
  // Anyone not signed in is counted by their address, which isn't kept.
  if (tooMany(identity?.userId ?? `address:${visitorAddress(request)}`)) return done(429)

  const now = new Date().toISOString()
  const id = await problemId(problemKey(problem.kind, problem.message))
  const sighting: Feedback = {
    id,
    kind: "error",
    message: problem.message,
    userId: identity?.userId ?? null,
    account: identity
      ? { verified: true, userId: identity.userId, handle: identity.handle ?? null, displayName: identity.displayName ?? null }
      : { verified: false, mode: authorization ? "sign-in had ended or couldn't be checked" : "not signed in" },
    replyTo: null,
    connection: {},
    details: {
      problem: { kind: problem.kind, source: problem.source, stack: problem.stack },
      where: { url: problem.path },
      app: problem.app,
      browser: { userAgent: problem.userAgent },
    },
    emailed: false,
    status: "open",
    createdAt: now,
    lastSeenAt: now,
    sortKey: `${now}${id}`,
    count: 1,
    writers: identity ? [identity.userId] : [],
  }
  const label = `Error ${id} (${problem.kind}) for ${identity?.handle ? `@${identity.handle}` : "someone not signed in"} on ${problem.path ?? "an unknown page"}: ${problem.message}`

  if (!serverReady()) {
    // Kept in the server's log (Railway: the ascrivia service's Logs).
    console.log(label)
    return done()
  }

  try {
    const db = getServerDb()
    const kept = await db.get<Feedback>("feedback", id)
    if (!kept && !identity && (await db.count("feedback", { kind: "error", userId: null })) >= MAX_UNSIGNED_ERRORS) {
      console.log(`${label} (not kept: ${MAX_UNSIGNED_ERRORS} errors from people not signed in are already kept)`)
      return done()
    }
    const { record, announce } = mergeProblem(kept, sighting)
    // Only a signed-in writer's error reaches the owners' inbox: anyone can make one up otherwise.
    if (announce && identity && (await supportMailConfigured()) && mayEmail()) {
      try {
        await sendSupportEmail(db, { ...formatFeedbackEmail(record, announce), replyTo: null })
        record.emailed = true
      } catch (error) {
        console.error("Ascrivia couldn't email an error:", error)
      }
    }
    // Two sightings at the same moment can both count from the same number; the count is a guide.
    await db.put("feedback", record)
    console.log(`${label} (${record.count} in all${announce ? `, ${announce}` : ""})`)
  } catch (error) {
    console.error("Ascrivia couldn't keep an error:", error, label)
  }
  return done()
}
