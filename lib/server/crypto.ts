// Encryption for the few secrets the circle keeps in its own database, like the email key pasted into
// Settings → Apps → Email: AES-256-GCM, so a copy of the database alone can't read them and a record that has
// been changed or moved no longer opens. Ported from Crewtavo's lib/crypto.ts onto Node's crypto.
//
// The key is never stored. It comes from JWT_SECRET under a label of its own (deriveSecret in
// lib/server/stack.ts), so there's no extra secret to set up. The consequence, said where the owner
// sees it: if the circle's JWT_SECRET is ever replaced, secrets sealed under the old one can't be read
// and have to be entered again.
//
// No "server-only" here, so the tests can reach it.

import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto"

const VERSION = "v1"
const IV_BYTES = 12
const TAG_BYTES = 16

const keyFrom = (keyHex: string): Buffer => {
  const key = Buffer.from(keyHex, "hex")
  if (key.length !== 32) throw new Error("The circle has no secret to encrypt with: JWT_SECRET is missing.")
  return key
}

/**
 * Seals a value for the database as "v1.<iv>.<ciphertext and tag>". `context` is tied into the seal
 * (it isn't stored), so a sealed value copied into a different record or purpose won't open.
 */
export function sealJson(keyHex: string, value: unknown, context: string): string {
  const iv = randomBytes(IV_BYTES)
  const cipher = createCipheriv("aes-256-gcm", keyFrom(keyHex), iv)
  cipher.setAAD(Buffer.from(context))
  const body = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()])
  return [VERSION, iv.toString("base64url"), Buffer.concat([body, cipher.getAuthTag()]).toString("base64url")].join(".")
}

/** Opens what sealJson sealed. Throws when it's been changed, is for another context, or the key is not the one it was sealed with. */
export function openJson<T>(keyHex: string, sealed: string, context: string): T {
  const [version, iv, data] = String(sealed).split(".")
  if (version !== VERSION || !iv || !data) throw new Error("Unrecognized sealed value.")
  const raw = Buffer.from(data, "base64url")
  if (raw.length <= TAG_BYTES) throw new Error("Unrecognized sealed value.")
  const decipher = createDecipheriv("aes-256-gcm", keyFrom(keyHex), Buffer.from(iv, "base64url"))
  decipher.setAAD(Buffer.from(context))
  decipher.setAuthTag(raw.subarray(raw.length - TAG_BYTES))
  const plain = Buffer.concat([decipher.update(raw.subarray(0, raw.length - TAG_BYTES)), decipher.final()])
  return JSON.parse(plain.toString("utf8")) as T
}
