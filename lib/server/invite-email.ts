// "Email it" on an invite link: sends the link to one address from the circle's own email, for the owner
// or a co-owner who'd rather not copy and paste it. Only a link that still works is sent, and only
// when the circle has email; without it the owner copies the link and sends it by text, as always.
//
// No "server-only" here, so the tests can reach it.

import type { CloudDb } from "../cloud/local-db"
import { inviteProblem } from "../community/forum-setup"
import { inviteHref } from "../community/groups"
import { normalizeSiteSettings, SITE_SETTINGS_ID } from "../community/site"
import type { GroupInvite, SiteSettings, User } from "../community/types"
import { normalizeEmail } from "./auth-users"
import { sendMail, type MailMessage, type SendResult } from "./mailer"

export interface InviteEmailDeps {
  db: CloudDb
  // The circle's address, for the link.
  base: string
  // Whether the circle can send email (lib/server/mailer.ts emailAvailable).
  emailAvailable: () => Promise<boolean>
  send?: (message: MailMessage) => Promise<SendResult>
}

type Outcome = { ok: true } | { ok: false; status: number; message: string }

/** Emails an invite link to `to` on behalf of `senderId`. */
export async function emailInvite(deps: InviteEmailDeps, senderId: string, input: Record<string, unknown>): Promise<Outcome> {
  const code = typeof input.code === "string" ? input.code.trim() : ""
  const to = typeof input.to === "string" ? normalizeEmail(input.to) : ""
  if (!to || to.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) return { ok: false, status: 400, message: "Enter your friend's email address." }
  if (!(await deps.emailAvailable())) {
    return { ok: false, status: 409, message: "This circle can't send email yet. Copy the link and send it by text instead." }
  }
  const invite = code ? await deps.db.get<GroupInvite>("groupInvites", code) : null
  if (!invite) return { ok: false, status: 404, message: "That invite link isn't here any more. Make a new one." }
  // Taken back, run out or used up: the invite page explains it to a friend, but the owner is better told here.
  if (inviteProblem(invite)) return { ok: false, status: 409, message: "That link doesn't work any more: it was taken back, has run out, or has been used. Make a new one to send." }
  const [sender, stored] = await Promise.all([deps.db.get<User>("users", senderId), deps.db.get<SiteSettings>("siteSettings", SITE_SETTINGS_ID)])
  const circle = normalizeSiteSettings(stored).circleName
  const link = new URL(inviteHref(invite.id), `${deps.base.replace(/\/+$/, "")}/`).toString()
  const who = sender?.displayName?.trim() || "Someone"
  const result = await (deps.send ?? ((message) => sendMail(message)))({
    to,
    subject: `${who} invited you to ${circle}`,
    text: [
      `${who} invited you to ${circle}, a private circle of friends who write together.`,
      "",
      "Open this link to make your account:",
      link,
      "",
      `The link ${invite.maxUses === 1 ? "is just for you and works once" : "can be used by a few people"}. If you weren't expecting this, you can ignore it.`,
    ].join("\n"),
    fromName: circle,
  })
  if (!result.sent) return { ok: false, status: 502, message: result.reason ?? "The email couldn't be sent. Copy the link and send it by text instead." }
  return { ok: true }
}
