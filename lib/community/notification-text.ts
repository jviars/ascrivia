// What a notification says and where it leads, in one place for everything that shows or sends one: the
// bell, Lucy, and the apps that carry it off the page (an email, a phone notification, a line in a chat).
// They all read it here so a notification means the same thing wherever it turns up.
//
// No "server-only" and nothing that needs Node, so the browser and the tests can reach it.

import { CIRCLE_HREF, threadHref } from "./groups"
import type { Notification, NotificationKind } from "./types"

// Notifications worth bringing over, rather than leaving in the bell: someone asking for the writer, or
// something given to them, a warning that the circle's hosting needs the owner (only they and the co-owners
// ever get one), an app that stopped working (the owner only), and news that Ascrivia was updated.
// Cheers, hearts and replies wait in the bell. Lucy brings these on the page, and the phone and browser
// notifications app sends the same ones.
export const LUCY_KINDS: ReadonlySet<NotificationKind> = new Set<NotificationKind>([
  "co-writer-granted",
  "share-granted",
  "critique-swap",
  "round-robin",
  "submission-follow-up",
  "new-chapter",
  "new-book",
  "hosting",
  "apps",
  "updated",
])

/** Where a notification leads, as a path on the circle's site. `actorHandle` is whoever it's from, for the kinds that lead to them. */
export function notificationHref(notification: Pick<Notification, "kind" | "link" | "targetId">, actorHandle: string): string {
  if (notification.link) return notification.link
  const { kind, targetId } = notification
  switch (kind) {
    case "share-granted":
      return targetId ? `/read/${targetId}` : "/shared"
    case "co-writer-granted":
      return targetId ? `/write/${targetId}` : "/shared"
    case "reader-comment":
      return targetId ? `/write/${targetId}` : "/projects"
    case "cheer":
      return "/home"
    case "work-note":
    case "new-chapter":
    case "new-book":
      return targetId ? `/books/${targetId}` : "/library"
    case "thread-reply":
    case "comment-reply":
    case "mention":
    case "followed-reply":
      return targetId ? threadHref(targetId) : CIRCLE_HREF
    case "content-removed":
    case "event-starting":
      return CIRCLE_HREF
    case "role-changed":
      return "/settings?tab=people"
    case "critique-swap":
      return "/community/swaps"
    case "round-robin":
      return targetId ? `/community/round-robin/${targetId}` : "/community/round-robin"
    case "submission-follow-up":
      return "/submissions"
    case "hosting":
      return "/settings?tab=usage"
    case "apps":
      return "/settings?tab=apps"
    case "updated":
      return "/settings?tab=about"
    default:
      return `/u/${actorHandle}`
  }
}

/** The whole line: who it's from, then what they did ("Ben shared “The Long Road” with you"). */
export const notificationLine = (actorName: string, notification: Pick<Notification, "label">): string => `${actorName.trim() || "Someone"} ${notification.label.trim()}`.replace(/\s+/g, " ")
