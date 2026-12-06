// Sunday recap, on the server: one email on Sunday morning, in each writer's own timezone, with the
// circle's week (words written together, sprints, new books, new threads, who joined) and their own.
//
// `run` is called by the scheduler every hour (the registry's `schedule`), because Sunday morning is a
// different hour for each timezone, and sends to whoever's Sunday morning it is now and hasn't had this
// Sunday's yet. A writer is never emailed unless they turned this on for themselves. An email holds counts,
// names and titles, never anyone's writing, and ends with a link that stops it (lib/server/email-stop.ts).

import type { CloudRecord } from "../../cloud/local-db"
import { appDef } from "../../apps/registry"
import type { User } from "../../community/types"
import { GiveUp } from "../app-outbox"
import { AppProblem, personalPrefs, usersWithAppOn } from "../apps"
import { stopLink, unsubscribeHeaders } from "../email-stop"
import { isSundayMorning, localTime } from "../local-time"
import { absolute, circleBase, defaultSender, greetingFor, renderEmail, sendTo, sentId, type MailSender, type OutgoingMail } from "../notify-email"
import { buildRecap, recapLines } from "../week-recap"
import type { AppContext, ServerApp } from "./types"

const APP = "weekly-recap" as const

interface SentRecord extends CloudRecord {
  kind: "email-sent"
  appId: string
  userId: string
  date: string
}

/** The recap email for one writer, written from the week before `now`. */
export async function recapEmail(context: AppContext, user: User, now: Date): Promise<Omit<OutgoingMail, "to">> {
  const base = circleBase(context.env)
  if (!base) {
    throw new AppProblem("Ascrivia doesn’t know this circle’s web address, so an email can’t link back to it. Set the server’s APP_URL to the address you open the circle at (Settings → Web address says how).")
  }
  const circle = (await context.circleName?.()) ?? "Our circle"
  const recap = await buildRecap(context.db, user.id, now)
  const lines = recapLines(recap)
  const link = await stopLink(base, context.keyHex, APP, user.id)
  const withLinks = (items: { text: string; href?: string }[]) => items.map((item) => ({ text: item.text, href: item.href ? absolute(base, item.href) : undefined }))
  const { text, html } = renderEmail({
    circle,
    greeting: greetingFor(user.displayName),
    intro: lines.quiet ? `It was a quiet week in ${circle}.` : `Here is the week in ${circle}.`,
    sections: [...(lines.quiet ? [] : [{ title: `${circle}’s week`, items: withLinks(lines.circle) }]), { title: "Your week", items: withLinks(lines.mine) }],
    reason: `You get this on Sunday mornings because you turned on the Sunday recap in ${circle}.`,
    stopHref: link,
    stopLabel: "Stop the Sunday recap",
    settingsHref: absolute(base, "/settings?tab=apps&app=weekly-recap"),
  })
  return { subject: `Your week in ${circle}`, text, html, fromName: circle, headers: unsubscribeHeaders(link) }
}

/**
 * Sends the recap to each writer whose Sunday morning it is now (8 to 12 on a Sunday, in their own timezone)
 * and who hasn't had this Sunday's. A writer it can't send to is tried again at the next run while it's still
 * their morning; the first thing that went wrong is thrown at the end for the owner, after everyone else has theirs.
 */
export async function sendRecaps(context: AppContext, options: { sender?: MailSender } = {}): Promise<{ sent: number }> {
  const sender = options.sender ?? defaultSender()
  const now = new Date((context.now ?? Date.now)())
  let sent = 0
  let problem: AppProblem | null = null
  for (const userId of await usersWithAppOn(context, APP)) {
    const prefs = await personalPrefs(context, APP, userId)
    if (!prefs) continue
    const local = localTime(now, prefs.timezone)
    if (!isSundayMorning(local)) continue
    const done = await context.db.get<SentRecord>("accountSecrets", sentId(APP, userId))
    if (done?.date === local.date) continue
    const user = await context.db.get<User>("users", userId)
    if (!user || user.house || user.deletionScheduledFor) continue
    try {
      await sendTo(context, userId, await recapEmail(context, user, now), `${APP}/recap:${userId}:${local.date}`, sender)
      sent += 1
      await context.db.put("accountSecrets", { id: sentId(APP, userId), kind: "email-sent", appId: APP, userId, date: local.date } satisfies SentRecord)
    } catch (error) {
      // An address that can never be sent to: this Sunday is done for them, and the others still get theirs.
      if (error instanceof GiveUp) {
        await context.db.put("accountSecrets", { id: sentId(APP, userId), kind: "email-sent", appId: APP, userId, date: local.date } satisfies SentRecord)
        continue
      }
      problem ??= error instanceof AppProblem ? error : new AppProblem(`${appDef(APP).name} couldn’t send a recap just now. Ascrivia will try again in an hour.`)
      if (!(error instanceof AppProblem)) console.error("A recap couldn't be sent:", error instanceof Error ? error.message : error)
    }
  }
  if (problem) throw problem
  return { sent }
}

const app: ServerApp = {
  ready: true,
  run: (context) => sendRecaps(context),
}

export default app
