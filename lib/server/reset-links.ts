// "Forgot your password?" for a circle that can send email: emails the account's owner a one-time link
// to choose a new one. Whatever the address, the answer is the same, so asking says nothing about who
// has an account; the email goes out in the background so even how long it takes says nothing.
// A circle that can't send email says so, to everyone alike, and points to whoever runs it.
//
// No "server-only" here, so the tests can reach it.

import type { CloudDb } from "../cloud/local-db"
import { circleOwnerName } from "../community/forum-setup"
import { normalizeSiteSettings, SITE_SETTINGS_ID } from "../community/site"
import type { SiteSettings } from "../community/types"
import { recoveryLink, type AuthAdmin } from "./auth-users"
import { sendMail, type MailMessage, type SendResult } from "./mailer"

export interface ResetDeps {
  db: CloudDb
  admin: AuthAdmin
  // The circle's address, for the link (siteUrl(request)).
  base: string
  emailAvailable: () => Promise<boolean>
  send?: (message: MailMessage) => Promise<SendResult>
}

export interface ResetAnswer {
  // The circle can send email, so a link is on its way if the address has an account.
  sent: boolean
  // When it can't: who to ask for a link instead.
  ownerName: string | null
}

async function deliver(deps: ResetDeps, email: string) {
  const link = await recoveryLink(deps.admin, deps.base, email)
  if (!link) return
  const settings = normalizeSiteSettings(await deps.db.get<SiteSettings>("siteSettings", SITE_SETTINGS_ID))
  const result = await (deps.send ?? ((message) => sendMail(message)))({
    to: email,
    subject: `Choose a new password for ${settings.circleName}`,
    text: [
      `Someone asked to choose a new password for your account in ${settings.circleName}.`,
      "",
      "Open this link to choose one. It works once and lasts a day:",
      link,
      "",
      "If that wasn't you, you can ignore this email. Nothing changes until the link is opened.",
    ].join("\n"),
    fromName: settings.circleName,
  })
  if (!result.sent) console.error(`Couldn't email a password reset link: ${result.reason ?? "unknown reason"}`)
}

/**
 * Handles "Forgot your password?" for an email address. `wait` holds the answer until the email is
 * sent or has failed (the tests do; the server never does).
 */
export async function requestResetLink(deps: ResetDeps, email: string, wait = false): Promise<ResetAnswer> {
  if (!(await deps.emailAvailable())) return { sent: false, ownerName: await circleOwnerName(deps.db).catch(() => null) }
  const job = deliver(deps, email).catch((error: unknown) => {
    console.error("Couldn't make a password reset link:", error instanceof Error ? error.message : error)
  })
  if (wait) await job
  return { sent: true, ownerName: null }
}
