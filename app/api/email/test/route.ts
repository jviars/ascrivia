// "Send a test email" on the Email app's page: POST /api/email/test sends a short message to the signed-in
// owner's own address, with the key and address typed into the form (before anything is saved) or, with
// none given, the ones the circle sends with now. Resend's refusals come back in words the owner can
// act on (lib/server/mailer.ts resendProblem). A test of the saved key also marks the Email app as working or
// needing attention.

import { requireCapability, notReady, readBody, refuse, reply, BAD_REQUEST, STARTING, TOO_MANY } from "@/lib/server/access-routes"
import { markApp } from "@/lib/server/apps"
import { getServerDb } from "@/lib/server/db"
import { checkEmailInput, testMessage } from "@/lib/server/email-settings"
import { mailerConfig, sendMail } from "@/lib/server/mailer"
import { slidingWindow } from "@/lib/server/rate-limit"
import { getAuthAdmin } from "@/lib/server/stack"
import { normalizeSiteSettings, SITE_SETTINGS_ID } from "@/lib/community/site"
import type { SiteSettings } from "@/lib/community/types"

export const dynamic = "force-dynamic"

// Each one is a real email from the owner's Resend account; a handful an hour is plenty.
const perAccount = slidingWindow(10, 60 * 60 * 1000)

export async function POST(request: Request) {
  const waiting = notReady()
  if (waiting) return waiting
  try {
    const who = await requireCapability(request, "owners")
    if (who instanceof Response) return who
    const body = await readBody(request)
    if (!body) return refuse(400, BAD_REQUEST)
    if (perAccount(`email-test:${who.userId}`)) return refuse(429, TOO_MANY)
    const typed = "apiKey" in body || "from" in body
    let config
    if (typed) {
      const checked = checkEmailInput(body)
      if (!checked.ok) return refuse(400, checked.message)
      config = checked.config
    } else {
      config = await mailerConfig()
      if (!config) return refuse(409, "Email isn't connected yet. Paste your Resend API key and address first.")
    }
    const { data } = await getAuthAdmin().auth.admin.getUserById(who.userId)
    const to = data.user?.email
    if (!to) return refuse(409, "Your account has no email address to send the test to.")
    const db = getServerDb()
    const settings = normalizeSiteSettings(await db.get<SiteSettings>("siteSettings", SITE_SETTINGS_ID))
    const result = await sendMail(testMessage(settings.circleName, to), config)
    // Testing the key the circle sends with now says how email is doing, on the app's page. A key still
    // being typed in says nothing about it.
    if (!typed) await markApp(db, "email", result.sent ? "ok" : "error", result.reason ?? "The test email wasn't sent.")
    if (!result.sent) return refuse(400, result.reason ?? "The test email wasn't sent.")
    return reply({ to })
  } catch (error) {
    console.error("Sending a test email failed:", error)
    return refuse(503, STARTING)
  }
}
