import "server-only"

// Emails the circle's owners about a problem report or an error in someone's browser, once the circle
// has email (lib/server/mailer.ts). Reports are kept in the database either way (Settings → Inbox), so
// without email nothing is lost. They stay inside the circle: they go to its owners, or to
// SUPPORT_EMAIL_TO if whoever runs it set one, and nowhere else.

import type { CloudDb } from "@/lib/cloud/local-db"
import type { SiteRoleRecord } from "@/lib/community/types"
import { parseAdminIds } from "./cloud-dispatch"
import { mailerConfigured, sendMail } from "./mailer"
import { getAuthAdmin } from "./stack"

export interface SupportEmail {
  subject: string
  text: string
  html: string
  // Where "Reply" in the inbox goes: the writer who sent it, when we know their email.
  replyTo?: string | null
}

export const supportMailConfigured = mailerConfigured

// The sign-in emails of the circle's owners: those in the database, and the accounts listed in
// ASCRIVIA_ADMIN_IDS.
async function ownerEmails(db: CloudDb): Promise<string[]> {
  const ids = new Set(parseAdminIds(process.env.ASCRIVIA_ADMIN_IDS))
  for (const role of await db.query<SiteRoleRecord>("siteRoles", { where: { role: "owner" }, limit: 20 })) ids.add(role.userId)
  const emails = await Promise.all(
    Array.from(ids, async (userId) => {
      const { data } = await getAuthAdmin()
        .auth.admin.getUserById(userId)
        .catch(() => ({ data: { user: null } }))
      return data.user?.email ?? null
    }),
  )
  return Array.from(new Set(emails.filter((email): email is string => Boolean(email))))
}

export async function sendSupportEmail(db: CloudDb, email: SupportEmail): Promise<void> {
  const override = process.env.SUPPORT_EMAIL_TO?.trim()
  const to = override ? [override] : await ownerEmails(db)
  if (to.length === 0) throw new Error("The circle has no owner with an email address to send it to.")
  const result = await sendMail({ to, subject: email.subject, text: email.text, html: email.html, replyTo: email.replyTo, fromName: "Ascrivia" })
  if (!result.sent) throw new Error(`The email wasn't sent: ${result.reason ?? "no reason given"}`)
}
