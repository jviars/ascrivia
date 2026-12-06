// The owner's spare keys: eight one-time codes saved when the circle is set up, for getting back in
// when the owner forgets their password and the circle can't email a reset link. Like the backup codes
// that go with two-step sign-in (from Crewtavo's lib/recovery.ts).
//
// A key is like 7K4M-PQ2X-9DRF: twelve random characters (60 bits) from an alphabet with no letter that
// reads two ways on paper. The database keeps only keyed hashes of them, tied to the account, so a copy
// of the database alone can't be searched for keys and a key only ever opens the account it was made
// for. Each works once.
//
// No "server-only" here, so the tests can reach it.

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto"
import type { CloudDb, CloudRecord } from "../cloud/local-db"

export const SPARE_KEY_COUNT = 8

// Crockford's base32: no I, L, O or U.
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"

/** A new set, like 7K4M-PQ2X-9DRF. */
export function newSpareKeys(count = SPARE_KEY_COUNT): string[] {
  return Array.from({ length: count }, () => {
    // 256 is a multiple of 32, so taking each byte mod 32 favours no character.
    const chars = Array.from(randomBytes(12), (byte) => ALPHABET[byte % 32]).join("")
    return `${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8)}`
  })
}

/** A key the way it's stored: capitals, no spaces or dashes, O as zero and I or L as one. */
export const normalizeSpareKey = (input: string): string =>
  input
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, "")
    .replace(/O/g, "0")
    .replace(/[IL]/g, "1")

/** Tied to the account, and keyed with a secret only this server has. */
export const spareKeyHash = (secret: string, userId: string, key: string): string =>
  createHmac("sha256", secret).update(`spare-key:${userId}:${normalizeSpareKey(key)}`).digest("hex")

export interface SpareKeysRecord extends CloudRecord {
  userId: string
  keys: { hash: string; usedAt: string | null }[]
  madeAt: string
  revision: number
}

export const spareKeysId = (userId: string) => `spare-keys:${userId}`

/** Makes a new set for an account (the old one stops working) and returns the keys, to show once. */
export async function replaceSpareKeys(db: CloudDb, secret: string, userId: string, at = new Date().toISOString()): Promise<string[]> {
  const keys = newSpareKeys()
  const before = await db.get<SpareKeysRecord>("accountSecrets", spareKeysId(userId))
  await db.put("accountSecrets", {
    id: spareKeysId(userId),
    userId,
    keys: keys.map((key) => ({ hash: spareKeyHash(secret, userId, key), usedAt: null })),
    madeAt: at,
    // A key being used at the same moment fails its revision check and finds the new set.
    revision: (before?.revision ?? 0) + 1,
  } satisfies SpareKeysRecord)
  return keys
}

/** How many of an account's spare keys haven't been used. */
export async function spareKeysLeft(db: CloudDb, userId: string): Promise<number> {
  const record = await db.get<SpareKeysRecord>("accountSecrets", spareKeysId(userId))
  return record ? record.keys.filter((entry) => !entry.usedAt).length : 0
}

/**
 * Uses one of an account's spare keys: true if `key` is one of them and hadn't been used, and it's
 * used up now. Every stored hash is compared, in the same time whichever matches, and two people
 * trying the same key at once can't both get in.
 */
export async function spendSpareKey(db: CloudDb, secret: string, userId: string, key: string, at = new Date().toISOString()): Promise<boolean> {
  const wanted = Buffer.from(spareKeyHash(secret, userId, key), "hex")
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const record = await db.get<SpareKeysRecord>("accountSecrets", spareKeysId(userId))
    if (!record) return false
    let match = -1
    record.keys.forEach((entry, index) => {
      const stored = Buffer.from(entry.hash, "hex")
      const same = stored.length === wanted.length && timingSafeEqual(stored, wanted)
      if (same && !entry.usedAt && match === -1) match = index
    })
    if (match === -1) return false
    const keys = record.keys.map((entry, index) => (index === match ? { ...entry, usedAt: at } : entry))
    if (await db.putIfRevision("accountSecrets", { ...record, keys, revision: record.revision + 1 }, record.revision)) return true
  }
  return false
}
