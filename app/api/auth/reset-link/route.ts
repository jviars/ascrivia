// "Forgot your password?": POST /api/auth/reset-link emails a link to choose a new one when the circle
// can send email, and says who to ask when it can't. It answers the same way for every address, so it
// never says which have accounts (lib/server/reset-links.ts).

import { accessDeps, BAD_REQUEST, HOUR, notReady, readBody, refuse, reply, STARTING, TOO_MANY } from "@/lib/server/access-routes"
import { normalizeEmail } from "@/lib/server/auth-users"
import { emailAvailable } from "@/lib/server/mailer"
import { slidingWindow, visitorAddress } from "@/lib/server/rate-limit"
import { requestResetLink } from "@/lib/server/reset-links"
import { siteUrl } from "@/lib/site-address"

const perVisitor = slidingWindow(20, HOUR)
const perEmail = slidingWindow(4, 15 * 60 * 1000)

export async function POST(request: Request) {
  const body = await readBody(request)
  const email = typeof body?.email === "string" ? normalizeEmail(body.email) : ""
  if (!email || email.length > 254 || !email.includes("@")) return refuse(400, "Enter your email address.")
  if (perVisitor(`reset-link:ip:${visitorAddress(request)}`) || perEmail(`reset-link:email:${email}`)) return refuse(429, TOO_MANY)
  const waiting = notReady()
  if (waiting) return waiting
  try {
    const { db, admin } = accessDeps()
    return reply({ ...(await requestResetLink({ db, admin, base: siteUrl(request), emailAvailable }, email)) })
  } catch (error) {
    console.error("Asking for a password reset link failed:", error)
    return refuse(503, STARTING)
  }
}
