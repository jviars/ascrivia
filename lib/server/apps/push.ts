// Phone and browser notifications, on the server: the same notes Lucy brings to the page, sent to the devices a
// writer turned notifications on for (lib/server/push-service.ts has the keys, the devices and the sending).
//
// `deliver` plugs into the outbox (lib/server/app-outbox.ts). It is handed every notification the circle writes and
// acts only on the kinds Lucy brings (lib/community/notification-text.ts), for a writer who turned this on. A
// message is the line and a link, never chapter text. The routes under app/api/apps/push are the devices: the
// circle's public key, and a writer's own list.
//
// Push belongs to one writer at a time: a device that doesn't answer, or turns a message down, loses that one message
// (it is written to the log) and never holds back anyone else's, so nothing a single device does marks the app or stops
// the outbox. Only what is wrong for everyone does (the circle's keys, or the secret they are sealed with, are missing).

import { notificationHref, notificationLine, LUCY_KINDS } from "../../community/notification-text"
import type { User } from "../../community/types"
import { GiveUp, type DeliverContext, type OutboxEvent } from "../app-outbox"
import { personalPrefs } from "../apps"
import { circleBase } from "../notify-email"
import type { OutboundOptions } from "../outbound"
import { ensureVapid, pushToUser } from "../push-service"
import type { ServerApp } from "./types"

const APP = "push" as const

/** Whom a push service can ask about the sender: the circle's own address, or a mailto: link where it isn't https (Apple's service wants one or the other). */
export const vapidSubject = (env: Record<string, string | undefined>): string => {
  const base = circleBase(env)
  return base.startsWith("https://") ? base : "mailto:circle@example.com"
}

/** Sends one notification to the devices of the writer it is for. `options` stands in for the internet in tests. Resolves true when a device took it. */
export async function deliverPush(event: OutboxEvent, context: DeliverContext, options: Pick<OutboundOptions, "send" | "resolve"> = {}): Promise<boolean | void> {
  if (event.stream !== "notifications") return
  const note = event.notification
  if (!LUCY_KINDS.has(note.kind)) return
  const prefs = await personalPrefs(context, APP, note.userId)
  if (!prefs?.enabled) return
  const user = await context.db.get<User>("users", note.userId)
  if (!user || user.house || user.deletionScheduledFor) return
  const actor = await context.db.get<User>("users", note.actorId)
  const circle = (await context.circleName?.()) ?? "Our circle"
  const outcome = await pushToUser(
    context,
    note.userId,
    {
      title: circle,
      body: notificationLine(actor?.displayName ?? "Someone", note),
      url: notificationHref(note, actor?.handle ?? ""),
      tag: `${note.kind}:${note.targetId ?? note.id}`,
    },
    { subject: vapidSubject(context.env), ...options },
  )
  if (outcome.unreachable + outcome.refused > 0) {
    console.error(`A notification for ${note.userId} didn't reach ${outcome.unreachable + outcome.refused} of their devices (${outcome.unreachable} didn't answer, ${outcome.refused} turned it down).`)
  }
  if (outcome.delivered > 0) return true
  // Nothing got through, and it isn't tried again: it is one writer's device, and every writer behind them is waiting.
  if (outcome.unreachable + outcome.refused > 0) throw new GiveUp("No device took this notification.")
}

const app: ServerApp = {
  ready: true,
  // The circle's keys are made when the owner turns the app on, so the first writer to ask for them finds them there.
  async beforeOn(context) {
    await ensureVapid(context)
  },
  deliver: (event, context) => deliverPush(event, context),
}

export default app
