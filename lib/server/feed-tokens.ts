// The private addresses behind the Calendar feed and the Shelf feed. A feed address has no sign-in: the
// address itself is the key, so it is made to be one.
//
//   - A token is 32 random bytes (43 characters). It can't be guessed, and it holds nothing about who it is for.
//   - The database keeps its SHA-256, which is how the feed route finds it, and a copy sealed under a key
//     from JWT_SECRET (lib/server/crypto.ts) so its writer can see their own address again from Settings:
//     a second calendar app shouldn't mean making a new address and breaking the first. A copy of the
//     database alone shows no address, and neither column can be turned into a working one without JWT_SECRET.
//   - A writer has one address for each feed. Making a new one replaces the old, which stops working at once.
//     Turning the app off for themselves, or the owner turning it off for everyone, ends it for good: the record
//     is removed (lib/server/apps/calendar.ts and rss.ts, called by lib/server/apps-service.ts), so an address that
//     leaked doesn't come back to life with the switch, and turning the app on again makes a new one. The feed
//     also asks both switches (lib/server/feed-service.ts). Removing the account removes the record too
//     (lib/community/removal.ts takes everything in accountSecrets that names the user).
//   - Asking with the wrong token reveals nothing: the same answer as any other address that doesn't exist.
//     Someone trying addresses is slowed down by `failureGuard`, which counts only the tries that fail so a
//     calendar service fetching for many people from one address is never held up.
//
// Records are kept in `accountSecrets`, which no browser call can read.
//
// No "server-only" here, so the tests can reach it.

import { createHash, randomBytes, timingSafeEqual } from "node:crypto"
import type { CloudDb, CloudRecord } from "../cloud/local-db"
import { openJson, sealJson } from "./crypto"

export type FeedApp = "calendar" | "rss"

export const FEED_APPS: readonly FeedApp[] = ["calendar", "rss"]

export interface FeedRecord extends CloudRecord {
  // feed:<app>:<userId>
  id: string
  userId: string
  appId: FeedApp
  // The token's SHA-256, in hex: how the feed route finds the record.
  feedHash: string
  // The token, sealed.
  sealed: string
  createdAt: string
}

export interface FeedDeps {
  db: CloudDb
  // The key the token is sealed with (deriveSecret("apps")); empty without JWT_SECRET.
  keyHex: string
  now?: () => number
}

const recordId = (appId: FeedApp, userId: string) => `feed:${appId}:${userId}`
const sealContext = (appId: FeedApp, userId: string) => `ascrivia:feed:${appId}:${userId}:v1`

const TOKEN = /^[A-Za-z0-9_-]{43}$/

/** Whether a piece of text is shaped like a token. Anything else is turned away before the database is asked. */
export const looksLikeToken = (text: string): boolean => TOKEN.test(text)

/** A new token: 32 random bytes. */
export const newToken = (): string => randomBytes(32).toString("base64url")

export const hashToken = (token: string): string => createHash("sha256").update(token).digest("hex")

export interface FeedAddress {
  token: string
  createdAt: string
}

async function save(deps: FeedDeps, appId: FeedApp, userId: string): Promise<FeedAddress> {
  if (!deps.keyHex) throw new Error("The circle has no secret to encrypt with: JWT_SECRET is missing.")
  const token = newToken()
  const createdAt = new Date((deps.now ?? Date.now)()).toISOString()
  await deps.db.put("accountSecrets", {
    id: recordId(appId, userId),
    userId,
    appId,
    feedHash: hashToken(token),
    sealed: sealJson(deps.keyHex, { token }, sealContext(appId, userId)),
    createdAt,
  } satisfies FeedRecord)
  return { token, createdAt }
}

/** A writer's address for a feed, or null if they have none. Also null when it was sealed under a JWT_SECRET this server no longer has. */
export async function findFeedAddress(deps: FeedDeps, appId: FeedApp, userId: string): Promise<FeedAddress | null> {
  const record = await deps.db.get<FeedRecord>("accountSecrets", recordId(appId, userId))
  if (!record?.sealed) return null
  try {
    const { token } = openJson<{ token?: unknown }>(deps.keyHex, record.sealed, sealContext(appId, userId))
    return typeof token === "string" && looksLikeToken(token) && hashToken(token) === record.feedHash ? { token, createdAt: record.createdAt } : null
  } catch {
    return null
  }
}

/** A writer's address for a feed: the one they have, or a new one if they have none yet. */
export async function ensureFeedAddress(deps: FeedDeps, appId: FeedApp, userId: string): Promise<FeedAddress> {
  return (await findFeedAddress(deps, appId, userId)) ?? save(deps, appId, userId)
}

/** A new address in place of the old one, which stops working at once. */
export const renewFeedAddress = (deps: FeedDeps, appId: FeedApp, userId: string): Promise<FeedAddress> => save(deps, appId, userId)

/** Stops a writer's address for good. */
export const revokeFeedAddress = (deps: FeedDeps, appId: FeedApp, userId: string): Promise<void> => deps.db.delete("accountSecrets", recordId(appId, userId))

/** Stops every writer's address for a feed, for good: the owner turned the app off. Safe to run again. */
export async function revokeAllFeedAddresses(deps: Pick<FeedDeps, "db">, appId: FeedApp): Promise<void> {
  const found = await deps.db.find<FeedRecord>("accountSecrets", { appId })
  // Only a writer's address record: other things kept in accountSecrets can name the app too.
  for (const record of found) if (record.id === recordId(appId, record.userId)) await deps.db.delete("accountSecrets", record.id)
}

/** Whose address this token is for a feed, or null for a token that isn't anyone's (wrong, revoked, replaced, or for the other feed). */
export async function resolveFeedToken(deps: Pick<FeedDeps, "db">, appId: FeedApp, token: string): Promise<{ userId: string; hash: string } | null> {
  if (!looksLikeToken(token)) return null
  const hash = hashToken(token)
  const found = await deps.db.find<FeedRecord>("accountSecrets", { feedHash: hash })
  for (const record of found) {
    if (record.appId !== appId || record.id !== recordId(appId, record.userId)) continue
    const stored = Buffer.from(record.feedHash, "hex")
    const given = Buffer.from(hash, "hex")
    if (stored.length === given.length && timingSafeEqual(stored, given)) return { userId: record.userId, hash }
  }
  return null
}

/**
 * Counts the tries that fail, by whoever made them, and says when there have been too many. Only failures
 * are counted, so a calendar service fetching a hundred writers' feeds from one address is never turned away.
 * Kept in this server's memory, which is the whole count because a circle runs one server.
 */
export function failureGuard(max: number, windowMs: number) {
  const recent = new Map<string, number[]>()
  const live = (key: string, now: number) => (recent.get(key) ?? []).filter((time) => now - time < windowMs)
  return {
    /** True when this visitor has failed too many times lately. */
    blocked(key: string, now = Date.now()): boolean {
      return live(key, now).length >= max
    },
    failed(key: string, now = Date.now()): void {
      if (recent.size > 5000) {
        for (const other of recent.keys()) if (live(other, now).length === 0) recent.delete(other)
      }
      recent.set(key, [...live(key, now), now])
    },
    /** Forgets everyone: for tests. */
    reset(): void {
      recent.clear()
    },
  }
}
