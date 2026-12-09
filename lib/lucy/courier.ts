"use client"

// Lucy brings the writer what arrives for them: keepsakes as they're earned (from the keepsake check,
// CommunityApi.syncBadges) and important notifications. Deliveries wait in line and come one at
// a time; components/lucy/lucy-courier.tsx shows them, or plain notices if the writer turned her off.

import type { NotificationView } from "@/lib/community/api"
import { LUCY_KINDS } from "@/lib/community/notification-text"
import type { BadgeAward } from "@/lib/community/types"

export type LucyDelivery =
  | { kind: "keepsake"; key: string; badgeId: string }
  // `readIds` are marked read on the server when the writer takes it from her, so no other device brings it
  // again: the notification, and any older update notes it stands in for.
  | { kind: "notification"; key: string; view: NotificationView; href: string; readIds: string[] }

type Courier = (delivery: LucyDelivery, done: () => void) => void

// Older unread notifications stay in the bell; Lucy doesn't bring last week's news.
const FRESH_MS = 2 * 24 * 60 * 60 * 1000
const NOTIFICATIONS_AT_ONCE = 2
const MAX_WAITING = 6
const GAP_MS = 500
const DELIVERED_KEY = "ascrivia:lucy-delivered"
const DELIVERED_KEPT = 200

let courier: Courier | null = null
let busy = false
const waiting: LucyDelivery[] = []
const sent = new Set<string>()

function next() {
  if (busy || !courier) return
  const delivery = waiting.shift()
  if (!delivery) return
  busy = true
  let finished = false
  courier(delivery, () => {
    if (finished) return
    finished = true
    busy = false
    window.setTimeout(next, GAP_MS)
  })
}

export function sendWithLucy(delivery: LucyDelivery) {
  if (sent.has(delivery.key)) return
  sent.add(delivery.key)
  waiting.push(delivery)
  if (waiting.length > MAX_WAITING) waiting.splice(0, waiting.length - MAX_WAITING)
  next()
}

// One courier at a time: the one mounted with the app.
export function registerLucyCourier(show: Courier): () => void {
  courier = show
  busy = false
  next()
  return () => {
    if (courier !== show) return
    courier = null
    busy = false
  }
}

// Each keepsake earned just now, one delivery apiece.
export function deliverKeepsakes(awards: BadgeAward[]) {
  for (const award of awards) sendWithLucy({ kind: "keepsake", key: `keepsake:${award.badgeId}`, badgeId: award.badgeId })
}

const readDelivered = (): string[] => {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(DELIVERED_KEY) || "[]")
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : []
  } catch {
    return []
  }
}

const writeDelivered = (ids: string[]) => {
  try {
    window.localStorage.setItem(DELIVERED_KEY, JSON.stringify(ids.slice(-DELIVERED_KEPT)))
  } catch {
    // Private browsing can block storage; this visit still won't repeat itself.
  }
}

// From the bell's list, so Lucy never asks the server for anything herself. Each notification is
// brought once on this device, even across reloads, and once taken it's read on the server, so other
// devices don't bring it either. Of several "Ascrivia was updated" notes, only the newest comes: the older
// ones are taken with it.
export function deliverNotifications(views: NotificationView[], hrefFor: (view: NotificationView) => string) {
  const delivered = readDelivered()
  const already = new Set(delivered)
  const now = Date.now()
  const updates = views
    .filter(({ notification }) => notification.kind === "updated" && !notification.read)
    .sort((left, right) => right.notification.createdAt.localeCompare(left.notification.createdAt))
  const superseded = updates.slice(1).map(({ notification }) => notification.id)
  const due = views
    .filter(({ notification }) => {
      if (notification.read || already.has(notification.id) || superseded.includes(notification.id) || !LUCY_KINDS.has(notification.kind)) return false
      const age = now - Date.parse(notification.createdAt)
      return Number.isFinite(age) && age < FRESH_MS
    })
    .sort((left, right) => right.notification.createdAt.localeCompare(left.notification.createdAt))
    .slice(0, NOTIFICATIONS_AT_ONCE)
  if (due.length === 0) return
  writeDelivered([...delivered, ...due.map(({ notification }) => notification.id), ...superseded])
  for (const view of due.reverse()) {
    const readIds = [view.notification.id, ...(view.notification.kind === "updated" ? superseded : [])]
    sendWithLucy({ kind: "notification", key: `notification:${view.notification.id}`, view, href: hrefFor(view), readIds })
  }
}
