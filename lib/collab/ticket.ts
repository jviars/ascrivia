// Room tickets. Ascrivia's server decides who may write in a project (lib/collab/service.ts) and
// hands the browser a signed ticket naming the writer and the room, good for two minutes. The
// rooms check the signature before a socket reaches the room, so rooms never read the database.
// Only Web Crypto and plain strings, so the same code runs in the app, the rooms and the tests.

import type { RoomUser } from "./protocol"

export interface RoomTicket {
  room: string
  user: RoomUser
  // Milliseconds since 1970, like Date.now().
  exp: number
}

export const TICKET_LIFETIME_MS = 2 * 60 * 1000

// The signing key is derived from the tickets' secret under this label.
const KEY_LABEL = "ascrivia-collab-ticket-v1"

// The label the tickets' secret is derived from JWT_SECRET under (lib/server/stack.ts), apart from the
// server's other signing secret.
export const COLLAB_SECRET_LABEL = "ascrivia-collab-secret-v1"

// The secret tickets are signed with: COLLAB_SECRET when it's set, otherwise one `derive` makes from
// JWT_SECRET (deriveSecret in lib/server/stack.ts, which needs Node), so there's no new secret to set
// up. Empty when neither is set, and nobody can be made a co-writer.
export const collabSecret = (
  env: { COLLAB_SECRET?: string; JWT_SECRET?: string },
  derive?: (label: string, secret: string) => string,
): string => env.COLLAB_SECRET || (env.JWT_SECRET && derive ? derive(COLLAB_SECRET_LABEL, env.JWT_SECRET) : "")

const utf8 = new TextEncoder()

const toBase64Url = (bytes: Uint8Array): string => {
  let binary = ""
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}

const fromBase64Url = (text: string): Uint8Array<ArrayBuffer> => {
  const base64 = text.replace(/-/g, "+").replace(/_/g, "/")
  const binary = atob(base64 + "=".repeat((4 - (base64.length % 4)) % 4))
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}

const keys = new Map<string, Promise<CryptoKey>>()

const ticketKey = (secret: string): Promise<CryptoKey> => {
  let key = keys.get(secret)
  if (!key) {
    key = (async () => {
      const base = await crypto.subtle.importKey("raw", utf8.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"])
      const derived = await crypto.subtle.sign("HMAC", base, utf8.encode(KEY_LABEL))
      return crypto.subtle.importKey("raw", derived, { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"])
    })()
    keys.set(secret, key)
  }
  return key
}

export async function signTicket(ticket: RoomTicket, secret: string): Promise<string> {
  if (!secret) throw new Error("Writing rooms need a server secret to sign tickets.")
  const body = toBase64Url(utf8.encode(JSON.stringify(ticket)))
  const signature = await crypto.subtle.sign("HMAC", await ticketKey(secret), utf8.encode(body))
  return `${body}.${toBase64Url(new Uint8Array(signature))}`
}

const isRoomUser = (value: unknown): value is RoomUser => {
  const user = value as Partial<RoomUser> | null
  return (
    Boolean(user) &&
    typeof user?.id === "string" &&
    typeof user.name === "string" &&
    typeof user.color === "string" &&
    (user.avatarMediaId === null || typeof user.avatarMediaId === "string") &&
    (user.role === "owner" || user.role === "co-writer" || user.role === "editor")
  )
}

// The ticket, or null if it's malformed, signed with another key, or expired.
export async function verifyTicket(token: string, secret: string, now = Date.now()): Promise<RoomTicket | null> {
  if (!secret || typeof token !== "string") return null
  const parts = token.split(".")
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null
  const [body, signature] = parts
  try {
    const valid = await crypto.subtle.verify("HMAC", await ticketKey(secret), fromBase64Url(signature), utf8.encode(body))
    if (!valid) return null
    const ticket = JSON.parse(new TextDecoder().decode(fromBase64Url(body))) as Partial<RoomTicket>
    if (typeof ticket.room !== "string" || typeof ticket.exp !== "number" || !isRoomUser(ticket.user)) return null
    if (ticket.exp < now) return null
    return ticket as RoomTicket
  } catch {
    return null
  }
}
