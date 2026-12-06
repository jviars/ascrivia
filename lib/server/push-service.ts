// Phone and browser notifications, underneath: the circle's own keys, each writer's devices, and sending.
//
//   The keys   Web Push proves who is sending with a pair of VAPID keys. The circle makes its own the first
//              time anyone turns the app on, keeps them sealed in the database (the private half is never
//              sent to a browser), and shows browsers only the public half.
//   Devices    Each phone or browser a writer turned notifications on for is one record: the address their
//              browser maker's push service gave it, and the keys that lock a message so only that device
//              can read it, sealed as well. A writer lists and removes their own.
//   Sending    A message is locked for one device by the web-push package, which only builds the request;
//              it goes out through lib/server/outbound.ts like every address a person chose, because the
//              address is the device's, not ours, and only to the push services the browser makers run
//              (a member's browser tells the server where to send, so it can't be told to send anywhere
//              else). A device the push service says is gone (404 or 410: the app was uninstalled, or the
//              writer turned notifications off in the browser) is removed here.
//
// What a message carries is a line and a link. Never chapter text.
//
// No "server-only" here, so the tests can reach it.

import { createHash } from "node:crypto"
import webpush from "web-push"
import type { CloudRecord } from "../cloud/local-db"
import { AppProblem, savePersonalPrefs, type AppsDeps } from "./apps"
import { openJson, sealJson } from "./crypto"
import { checkOutboundAddress, outboundFetch, OutboundError, type OutboundOptions, type Resolver } from "./outbound"

export const VAPID_ID = "push-vapid"
const VAPID_CONTEXT = "ascrivia:push-vapid:v1"

/** The most devices one writer can have; enough for a phone, a laptop and a couple more. */
export const MAX_DEVICES = 10

export interface VapidKeys {
  publicKey: string
  privateKey: string
}

interface VapidRecord extends CloudRecord {
  sealed: string
  createdAt: string
}

const nowOf = (deps: Pick<AppsDeps, "now">) => new Date((deps.now ?? Date.now)())

/** The circle's keys, made now if it has none (or has ones this server can no longer open, because JWT_SECRET changed). */
export async function ensureVapid(deps: AppsDeps): Promise<VapidKeys> {
  if (!deps.keyHex) throw new AppProblem("The circle has no secret to keep its notification keys with: JWT_SECRET is missing.", 503)
  const stored = await deps.db.get<VapidRecord>("accountSecrets", VAPID_ID)
  if (stored) {
    try {
      return openJson<VapidKeys>(deps.keyHex, stored.sealed, VAPID_CONTEXT)
    } catch {
      // Sealed under a secret this server no longer has: new keys replace them, and the devices (sealed under the same
      // secret, so unreadable too) are dropped as they're met. Writers turn notifications on for their devices again.
    }
  }
  const keys = webpush.generateVAPIDKeys()
  const record: VapidRecord = { id: VAPID_ID, sealed: sealJson(deps.keyHex, keys, VAPID_CONTEXT), createdAt: nowOf(deps).toISOString() }
  if (stored) {
    await deps.db.put("accountSecrets", record)
    return keys
  }
  // Two writers turning it on at the same moment must end up with the same keys: the first record written is the one kept.
  if (await deps.db.commit({ collection: "accountSecrets", id: VAPID_ID, create: record })) return keys
  const winner = await deps.db.get<VapidRecord>("accountSecrets", VAPID_ID)
  return openJson<VapidKeys>(deps.keyHex, winner!.sealed, VAPID_CONTEXT)
}

/** The half of the keys that browsers are given. */
export async function publicKey(deps: AppsDeps): Promise<string> {
  return (await ensureVapid(deps)).publicKey
}

/* ---------- devices -------------------------------------------------------------------------------- */

export interface Subscription {
  endpoint: string
  keys: { p256dh: string; auth: string }
}

interface DeviceRecord extends CloudRecord {
  kind: "push-device"
  userId: string
  deviceId: string
  sealed: string
  label: string
  addedAt: string
  lastSentAt: string | null
}

/** A device as its writer sees it: no address, no keys. */
export interface DeviceView {
  id: string
  label: string
  addedAt: string
  lastSentAt: string | null
}

const deviceContext = (userId: string) => `ascrivia:push-device:${userId}:v1`
const recordId = (userId: string, deviceId: string) => `push-device:${userId}:${deviceId}`

/** What names a device: a short fingerprint of its address, which the browser can work out too (the same SHA-256, in hex). */
export const deviceIdOf = (endpoint: string): string => createHash("sha256").update(endpoint).digest("hex").slice(0, 32)

const BASE64URL = /^[A-Za-z0-9_-]{16,200}$/

// The push services browsers use: Google's FCM for Chrome and the browsers built on it (Edge, Opera, Brave, Samsung Internet),
// Mozilla's for Firefox (updates.push.services.mozilla.com), Apple's for Safari (web.push.apple.com) and Windows' for older
// Edge (hosts like db5p.notify.windows.com). An address is theirs only if its host is one of these names, or a name under
// one of these domains.
const PUSH_HOSTS = ["fcm.googleapis.com"]
const PUSH_DOMAINS = ["push.services.mozilla.com", "push.apple.com", "notify.windows.com"]

/**
 * Whether this is an address of one of the browser makers' push services: https, one of the hosts above (a name under
 * a domain needs a label of its own, and a name that merely ends in the same letters doesn't count), the usual port, no
 * name or password, and nothing a different reader of the address could understand differently (a backslash, an @).
 */
export function isPushServiceAddress(endpoint: string): boolean {
  if (endpoint.length > 1000 || /[^\x21-\x7e]|[\\@]/.test(endpoint)) return false
  let url: URL
  try {
    url = new URL(endpoint)
  } catch {
    return false
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return false
  const host = url.hostname.toLowerCase()
  return PUSH_HOSTS.includes(host) || PUSH_DOMAINS.some((domain) => host.endsWith(`.${domain}`))
}

// A browser's subscription with its parts in the right shape, whoever runs the service it names.
function readShape(input: unknown): Subscription | null {
  if (!input || typeof input !== "object") return null
  const { endpoint, keys } = input as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } | null }
  if (typeof endpoint !== "string" || endpoint.length > 1000 || !/^https:\/\//i.test(endpoint)) return null
  if (!keys || typeof keys.p256dh !== "string" || typeof keys.auth !== "string") return null
  if (!BASE64URL.test(keys.p256dh) || !BASE64URL.test(keys.auth)) return null
  return { endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } }
}

/** What a browser's subscription says, checked: the address of one of the browser makers' push services and the two keys that lock a message for the device. Null if it isn't one. */
export function readSubscription(input: unknown): Subscription | null {
  const subscription = readShape(input)
  return subscription && isPushServiceAddress(subscription.endpoint) ? subscription : null
}

const cleanLabel = (label: unknown): string => {
  const text = typeof label === "string" ? label.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60) : ""
  return text || "A device"
}

export interface DeviceOptions {
  // Looks a name up, for the address check. Tests give it their own.
  resolve?: Resolver
}

/**
 * Turns notifications on for one device of `userId`'s: checks the address is somewhere the internet can reach,
 * remembers the device, and turns the app on for this writer (it's their own act). Adding the same device again
 * updates it. Refused, in plain words, past MAX_DEVICES.
 */
export async function addDevice(deps: AppsDeps, userId: string, input: { subscription: unknown; label?: unknown }, options: DeviceOptions = {}): Promise<DeviceView> {
  const subscription = readSubscription(input.subscription)
  if (!subscription) {
    if (readShape(input.subscription)) throw new AppProblem("This browser’s notification service isn’t one Ascrivia can send to. Notifications work in Chrome, Edge, Firefox and Safari.")
    throw new AppProblem("That doesn’t look like a notification subscription from a browser. Try turning notifications on again.")
  }
  try {
    await checkOutboundAddress(subscription.endpoint, { resolve: options.resolve })
  } catch (error) {
    if (error instanceof OutboundError) throw new AppProblem("This browser’s notification service isn’t an address Ascrivia can send to.")
    throw error
  }
  const deviceId = deviceIdOf(subscription.endpoint)
  const id = recordId(userId, deviceId)
  const [existing, others] = await Promise.all([deps.db.get<DeviceRecord>("accountSecrets", id), deps.db.find<DeviceRecord>("accountSecrets", { kind: "push-device", userId })])
  if (!existing && others.length >= MAX_DEVICES) throw new AppProblem(`You have ${MAX_DEVICES} devices on already. Remove one before adding another.`, 409)
  const record: DeviceRecord = {
    id,
    kind: "push-device",
    userId,
    deviceId,
    sealed: sealJson(deps.keyHex, subscription, deviceContext(userId)),
    label: cleanLabel(input.label),
    addedAt: existing?.addedAt ?? nowOf(deps).toISOString(),
    lastSentAt: existing?.lastSentAt ?? null,
  }
  await deps.db.put("accountSecrets", record)
  await savePersonalPrefs(deps, "push", userId, { enabled: true })
  return viewOf(record)
}

const viewOf = (record: DeviceRecord): DeviceView => ({ id: record.deviceId, label: record.label, addedAt: record.addedAt, lastSentAt: record.lastSentAt })

/** The writer's own devices, oldest first. */
export async function listDevices(deps: AppsDeps, userId: string): Promise<DeviceView[]> {
  const records = await deps.db.find<DeviceRecord>("accountSecrets", { kind: "push-device", userId })
  return records.sort((left, right) => left.addedAt.localeCompare(right.addedAt)).map(viewOf)
}

/** Turns notifications off for one of the writer's devices. */
export async function removeDevice(deps: AppsDeps, userId: string, deviceId: string): Promise<void> {
  if (!/^[0-9a-f]{32}$/.test(deviceId)) return
  await deps.db.delete("accountSecrets", recordId(userId, deviceId))
}

/* ---------- sending -------------------------------------------------------------------------------- */

export interface PushMessage {
  title: string
  body: string
  // A whole address, or a path on the circle's site.
  url: string
  // Messages with the same tag replace each other on the device.
  tag?: string
}

export interface PushOutcome {
  delivered: number
  // Devices the push service said are gone, removed now.
  removed: number
  // Devices the push service refused for good, or that can't be opened any more.
  refused: number
  // Devices that couldn't be reached right now (the push service was down or slow): worth trying again.
  unreachable: number
}

// How long a push service keeps a message for a device that is off: a day, then it's old news.
const TTL_SECONDS = 24 * 60 * 60

export interface SendOptions extends Pick<OutboundOptions, "send" | "resolve"> {
  // Whom the push services can ask about the sender: a web address or a mailto: link.
  subject: string
}

/** Sends one message to each of the writer's devices. Never throws for a device: the outcome says what happened to each. */
export async function pushToUser(deps: AppsDeps, userId: string, message: PushMessage, options: SendOptions): Promise<PushOutcome> {
  const outcome: PushOutcome = { delivered: 0, removed: 0, refused: 0, unreachable: 0 }
  const devices = await deps.db.find<DeviceRecord>("accountSecrets", { kind: "push-device", userId })
  if (devices.length === 0) return outcome
  const keys = await ensureVapid(deps)
  // Whether the circle can sign a message at all is settled before the devices, so a fault in the circle's own keys or address
  // is told to the owner and isn't mistaken for every device refusing.
  try {
    webpush.getVapidHeaders("https://fcm.googleapis.com", options.subject, keys.publicKey, keys.privateKey, "aes128gcm")
  } catch (error) {
    console.error("The circle's notification keys can't sign a message:", error instanceof Error ? error.message : error)
    throw new AppProblem("The circle’s notification keys can’t be used to send, so no phone or browser notification can go out. The server’s log says why.")
  }
  const payload = JSON.stringify({ title: message.title.slice(0, 120), body: message.body.slice(0, 300), url: message.url, ...(message.tag ? { tag: message.tag.slice(0, 80) } : {}) })
  for (const device of devices) {
    let subscription: Subscription
    try {
      subscription = openJson<Subscription>(deps.keyHex, device.sealed, deviceContext(userId))
    } catch {
      // Sealed under a secret this server no longer has: it can never be sent to, so it goes.
      await deps.db.delete("accountSecrets", device.id)
      outcome.removed += 1
      continue
    }
    // Saved before only the browser makers' services were accepted: never sent to. Kept rather than removed,
    // in case a real push service is missing from the list; the writer can remove it from Settings.
    if (!isPushServiceAddress(subscription.endpoint)) {
      console.error(`Skipped a device of ${userId}'s: its address isn't a known push service.`)
      outcome.refused += 1
      continue
    }
    try {
      const request = webpush.generateRequestDetails(subscription, payload, {
        vapidDetails: { subject: options.subject, publicKey: keys.publicKey, privateKey: keys.privateKey },
        TTL: TTL_SECONDS,
        urgency: "normal",
      })
      const response = await outboundFetch(request.endpoint, {
        method: "POST",
        headers: Object.fromEntries(Object.entries(request.headers as Record<string, string | number>).map(([name, value]) => [name, String(value)])),
        body: request.body ?? undefined,
        maxBytes: 16 * 1024,
        send: options.send,
        resolve: options.resolve,
      })
      if (response.ok) {
        outcome.delivered += 1
        await deps.db.put("accountSecrets", { ...device, lastSentAt: nowOf(deps).toISOString() })
      } else if (response.status === 404 || response.status === 410) {
        await deps.db.delete("accountSecrets", device.id)
        outcome.removed += 1
      } else if (response.status === 429 || response.status >= 500) {
        outcome.unreachable += 1
      } else {
        outcome.refused += 1
      }
    } catch (error) {
      // The push service wasn't reachable (or the address stopped being one Ascrivia may send to).
      if (error instanceof OutboundError && (error.reason === "blocked" || error.reason === "bad-address" || error.reason === "insecure")) outcome.refused += 1
      else outcome.unreachable += 1
    }
  }
  return outcome
}
