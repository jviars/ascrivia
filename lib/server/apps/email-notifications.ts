// Email me, on the server: each writer chooses no email, an email as things happen, or one digest a day in
// their own morning, and which kinds of news they want (lib/apps/registry.ts has the words).
//
//   as it happens   `deliver` plugs into the outbox (lib/server/app-outbox.ts). It is handed every
//                   notification the circle writes and acts only on the ones for a writer who turned this
//                   on and wants that kind. The email's idempotency key is the outbox's, so one that was
//                   sent just before a restart is not sent twice.
//   a daily digest  `deliver` puts a writer's notification in a small queue instead (one record each in
//                   accountSecrets, nothing but the notification's id), and `run`, which the scheduler calls
//                   every hour, sends the queue to each writer whose morning it is, then empties it. Anything
//                   they have read in the app by then is left out. A writer who turned this on at noon gets
//                   nothing from before noon: only what arrives while it's on is queued.
//
// Every email ends with a signed link that stops them with one click (lib/server/email-stop.ts, route
// app/api/apps/email-notifications/stop). An email is the notification's one line and a link, never
// chapter text.

import type { CloudDb, CloudRecord } from "../../cloud/local-db"
import { appDef } from "../../apps/registry"
import { notificationHref, notificationLine } from "../../community/notification-text"
import type { Notification, NotificationKind, User } from "../../community/types"
import { GiveUp, type DeliverContext, type OutboxEvent } from "../app-outbox"
import { AppProblem, personalPrefs, usersWithAppOn, type PersonalPrefs } from "../apps"
import { stopLink, unsubscribeHeaders } from "../email-stop"
import { isMorning, localTime } from "../local-time"
import { absolute, circleBase, defaultSender, greetingFor, renderEmail, sendTo, sentId, type EmailItem, type MailSender, type OutgoingMail } from "../notify-email"
import type { AppContext, ServerApp } from "./types"

const APP = "email-notifications" as const

/** Which notifications each choice on the writer's page covers. A notification of any other kind is never emailed. */
export const CHOICE_KINDS: Record<string, NotificationKind[]> = {
  shares: ["share-granted", "critique-swap"],
  cowriting: ["co-writer-granted"],
  shelf: ["new-chapter", "new-book"],
  followups: ["submission-follow-up"],
  replies: ["thread-reply", "comment-reply", "mention", "followed-reply", "reader-comment", "work-note"],
}

const ALL_CHOICES = Object.keys(CHOICE_KINDS)

/** The kinds of notification this writer wants emailed: what they ticked, or all of them until they've chosen. */
export function wantedKinds(values: Record<string, unknown>): Set<NotificationKind> {
  const chosen = Array.isArray(values.kinds) ? values.kinds.filter((choice): choice is string => typeof choice === "string") : ALL_CHOICES
  return new Set(chosen.flatMap((choice) => CHOICE_KINDS[choice] ?? []))
}

export const modeOf = (values: Record<string, unknown>): "instant" | "daily" => (values.mode === "daily" ? "daily" : "instant")

/* ---------- who it's for, and who it's from -------------------------------------------------------- */

// A real account in the circle: not the circle's own, and not one that's being deleted.
async function recipientOf(db: CloudDb, userId: string): Promise<User | null> {
  const user = await db.get<User>("users", userId)
  return user && !user.house && !user.deletionScheduledFor ? user : null
}

/** The note's line, who it's from first ("Ben shared “The Long Road” with you"), and where it leads, as a whole address. */
async function lineOf(db: CloudDb, base: string, note: Notification, names: Map<string, User | null>): Promise<EmailItem> {
  if (!names.has(note.actorId)) names.set(note.actorId, await db.get<User>("users", note.actorId))
  const actor = names.get(note.actorId)
  return { text: notificationLine(actor?.displayName ?? "Someone", note), href: absolute(base, notificationHref(note, actor?.handle ?? "")) }
}

/** The address emails link to: needed to put the links in, so without it the app says what to set. */
function baseOf(context: Pick<DeliverContext, "env">): string {
  const base = circleBase(context.env)
  if (!base) {
    throw new AppProblem("Ascrivia doesn’t know this circle’s web address, so an email can’t link back to it. Set the server’s APP_URL to the address you open the circle at (Settings → Web address says how).")
  }
  return base
}

const circleNameOf = async (context: Pick<DeliverContext, "circleName">) => (await context.circleName?.()) ?? "Our circle"

/* ---------- sending -------------------------------------------------------------------------------- */

/* ---------- as it happens -------------------------------------------------------------------------- */

/** The email for one notification. */
export async function instantEmail(context: DeliverContext, user: User, note: Notification): Promise<Omit<OutgoingMail, "to">> {
  const base = baseOf(context)
  const circle = await circleNameOf(context)
  const link = await stopLink(base, context.keyHex, APP, user.id)
  const item = await lineOf(context.db, base, note, new Map())
  const { text, html } = renderEmail({
    circle,
    greeting: greetingFor(user.displayName),
    sections: [{ items: [item] }],
    reason: `You get this because you turned on Email me in ${circle}.`,
    stopHref: link,
    stopLabel: "Stop these emails",
    settingsHref: absolute(base, "/settings?tab=apps&app=email-notifications"),
  })
  return { subject: item.text.length > 110 ? `${item.text.slice(0, 107)}…` : item.text, text, html, fromName: circle, headers: unsubscribeHeaders(link) }
}

// Queued for the writer's morning digest. One record per notification, so a repeat is a harmless overwrite.
interface DigestItem extends CloudRecord {
  kind: "digest-item"
  userId: string
  notificationId: string
  at: string
}

const itemId = (userId: string, notificationId: string) => `digest:${userId}:${notificationId}`

/** What the outbox hands the app: an email now, or a place in the writer's digest, if they want this kind. Resolves true when an email was sent. */
export async function deliverNotification(event: OutboxEvent, context: DeliverContext, sender: MailSender = defaultSender()): Promise<boolean | void> {
  if (event.stream !== "notifications") return
  const note = event.notification
  const prefs = await personalPrefs(context, APP, note.userId)
  if (!prefs?.enabled || !wantedKinds(prefs.values).has(note.kind)) return
  const user = await recipientOf(context.db, note.userId)
  if (!user) return
  if (modeOf(prefs.values) === "daily") {
    await context.db.put("accountSecrets", { id: itemId(user.id, note.id), kind: "digest-item", userId: user.id, notificationId: note.id, at: note.createdAt } satisfies DigestItem)
    return
  }
  await sendTo(context, user.id, await instantEmail(context, user, note), context.idempotencyKey, sender)
  return true
}

/* ---------- the daily digest ----------------------------------------------------------------------- */

// Where a writer's digest for the day has been sent, so a second run in the same morning sends nothing.
interface SentRecord extends CloudRecord {
  kind: "email-sent"
  appId: string
  userId: string
  // Their own calendar day.
  date: string
}

// A queued notification is dropped when it is this old: a digest that couldn't go for days isn't news any more.
const DIGEST_KEEP_MS = 3 * 24 * 60 * 60_000
const DIGEST_LINES = 25

export interface DigestOptions {
  sender?: MailSender
}

/** The digest for one writer, or null when nothing in the queue is still worth telling them. Not sent, and the queue not emptied. */
export async function digestFor(context: AppContext, user: User, prefs: PersonalPrefs, items: DigestItem[], now: Date): Promise<{ mail: Omit<OutgoingMail, "to">; count: number } | null> {
  const wanted = wantedKinds(prefs.values)
  const notes: Notification[] = []
  for (const item of items) {
    if (now.getTime() - Date.parse(item.at) > DIGEST_KEEP_MS) continue
    const note = await context.db.get<Notification>("notifications", item.notificationId)
    // Gone, or read in the app already: they don't need telling.
    if (note && !note.read && wanted.has(note.kind)) notes.push(note)
  }
  if (notes.length === 0) return null
  notes.sort((left, right) => left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id))
  const base = baseOf(context)
  const circle = await circleNameOf(context)
  const link = await stopLink(base, context.keyHex, APP, user.id)
  const names = new Map<string, User | null>()
  const shown: EmailItem[] = []
  for (const note of notes.slice(0, DIGEST_LINES)) shown.push(await lineOf(context.db, base, note, names))
  const more = notes.length - shown.length
  if (more > 0) shown.push({ text: `…and ${more} more, waiting in the bell.`, href: absolute(base, "/home") })
  const { text, html } = renderEmail({
    circle,
    greeting: greetingFor(user.displayName),
    intro: notes.length === 1 ? `One thing is waiting for you in ${circle}.` : `${notes.length} things are waiting for you in ${circle}.`,
    sections: [{ items: shown }],
    reason: `You get one email a day in the morning because you turned on Email me in ${circle}.`,
    stopHref: link,
    stopLabel: "Stop these emails",
    settingsHref: absolute(base, "/settings?tab=apps&app=email-notifications"),
  })
  const subject = notes.length === 1 ? `1 thing is waiting for you in ${circle}` : `${notes.length} things are waiting for you in ${circle}`
  return { mail: { subject, text, html, fromName: circle, headers: unsubscribeHeaders(link) }, count: notes.length }
}

/**
 * Sends the digest to each writer whose morning it is now (8 to 12, in their own timezone) and who hasn't had
 * one today. The scheduler runs it every hour. A writer it can't send to is tried again at the next run, while
 * it's still their morning; the first thing that went wrong is thrown at the end for the owner, after everyone
 * else has had theirs.
 */
export async function sendDigests(context: AppContext, options: DigestOptions = {}): Promise<{ sent: number }> {
  const sender = options.sender ?? defaultSender()
  const now = new Date((context.now ?? Date.now)())
  const everyone = await usersWithAppOn(context, APP)
  const daily = new Set<string>()
  let sent = 0
  let problem: AppProblem | null = null
  for (const userId of everyone) {
    const prefs = await personalPrefs(context, APP, userId)
    if (!prefs || modeOf(prefs.values) !== "daily") continue
    daily.add(userId)
    const local = localTime(now, prefs.timezone)
    if (!isMorning(local)) continue
    const stored = await context.db.get<SentRecord>("accountSecrets", sentId(APP, userId))
    if (stored?.date === local.date) continue
    const user = await recipientOf(context.db, userId)
    if (!user) continue
    try {
      const items = await context.db.find<DigestItem>("accountSecrets", { kind: "digest-item", userId })
      const digest = await digestFor(context, user, prefs, items, now)
      if (digest) {
        await sendTo(context, userId, digest.mail, `${APP}/digest:${userId}:${local.date}`, sender)
        sent += 1
      }
      for (const item of items) await context.db.delete("accountSecrets", item.id)
      await context.db.put("accountSecrets", { id: sentId(APP, userId), kind: "email-sent", appId: APP, userId, date: local.date } satisfies SentRecord)
    } catch (error) {
      // GiveUp: an address that can never be sent to. The day is done for them; the others still get theirs.
      if (error instanceof GiveUp) {
        await context.db.put("accountSecrets", { id: sentId(APP, userId), kind: "email-sent", appId: APP, userId, date: local.date } satisfies SentRecord)
        continue
      }
      problem ??= error instanceof AppProblem ? error : new AppProblem(`${appDef(APP).name} couldn’t send a digest just now. Ascrivia will try again in an hour.`)
      if (!(error instanceof AppProblem)) console.error("A digest couldn't be sent:", error instanceof Error ? error.message : error)
    }
  }
  // Queued for someone who has since gone back to "as it happens" or turned it off, or gone stale.
  for (const item of await context.db.find<DigestItem>("accountSecrets", { kind: "digest-item" })) {
    if (!daily.has(item.userId) || now.getTime() - Date.parse(item.at) > DIGEST_KEEP_MS) await context.db.delete("accountSecrets", item.id)
  }
  if (problem) throw problem
  return { sent }
}

const app: ServerApp = {
  ready: true,
  deliver: (event, context) => deliverNotification(event, context),
  run: (context) => sendDigests(context),
}

export default app
