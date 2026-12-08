// Short signed values for calls only Ascrivia's server should make: the scheduler's calls to
// app/api/maintenance/tick, app/api/usage/tick and app/api/apps/tick, and the state that travels to Railway and back while
// the owner connects it. Each purpose has its own key, derived from the server's secret under a label, so
// there's no new secret to set up (the same way lib/collab/ticket.ts signs room tickets). Only Web Crypto,
// so it runs anywhere.

const utf8 = new TextEncoder()

export const toBase64Url = (bytes: Uint8Array): string => {
  let binary = ""
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}

export const fromBase64Url = (text: string): Uint8Array<ArrayBuffer> => {
  const base64 = text.replace(/-/g, "+").replace(/_/g, "/")
  const binary = atob(base64 + "=".repeat((4 - (base64.length % 4)) % 4))
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}

// The label the server's signing secret is derived from JWT_SECRET under (lib/server/stack.ts).
export const SERVER_SECRET_LABEL = "ascrivia-server-signing-v1"

// The server's signing secret: COLLAB_SECRET when it's set, otherwise one `derive` makes from
// JWT_SECRET under its own label (deriveSecret in lib/server/stack.ts, which needs Node). Empty when
// neither is set, and nothing can be signed.
export const serverSecret = (
  env: { COLLAB_SECRET?: string; JWT_SECRET?: string },
  derive?: (label: string, secret: string) => string,
): string => env.COLLAB_SECRET || (env.JWT_SECRET && derive ? derive(SERVER_SECRET_LABEL, env.JWT_SECRET) : "")

// The header the server's scheduler signs its calls with (server/scheduler.ts).
export const CRON_HEADER = "x-ascrivia-cron"
// What the scheduler signs for its five-minute housekeeping (app/api/maintenance/tick), so a
// signature made for anything else can't start it.
export const MAINTENANCE_TASK = "maintenance"
// The same for the twice-a-day check of what Railway charges (app/api/usage/tick), and the daily
// refresh that keeps the Railway sign-in from running out.
export const HOSTING_TASK = "hosting"
export const RAILWAY_TASK = "railway"
// The apps' background work (app/api/apps/tick): the outbox every minute, and an app with a schedule under
// "app:<id>" (the nightly backup).
export const OUTBOX_TASK = "apps-outbox"
export const APP_TASK_PREFIX = "app:"

export const SIGNING_LABELS = {
  // The server's scheduler calling app/api/maintenance/tick, app/api/usage/tick and app/api/apps/tick.
  cron: "ascrivia-cron-v1",
  // The state sent to Railway when the owner connects it, and checked when Railway sends them back
  // (lib/server/railway-connect.ts).
  railway: "ascrivia-railway-state-v1",
  // The "Stop these emails" link at the bottom of an email from the Email me and Sunday recap apps
  // (lib/server/email-stop.ts).
  stopEmails: "ascrivia-stop-emails-v1",
  // A link to choose a new password (lib/server/auth-users.ts), checked by the sign-in gateway
  // (server/sign-in-guard.ts) before the sign-in service sees its token.
  resetLink: "ascrivia-reset-link-v1",
  // The link a reader's browser shows a book's pictures from (lib/server/own-books.ts).
  bookPictures: "ascrivia-book-pictures-v1",
} as const

type SigningLabel = (typeof SIGNING_LABELS)[keyof typeof SIGNING_LABELS]

const keys = new Map<string, Promise<CryptoKey>>()

const keyFor = (secret: string, label: SigningLabel): Promise<CryptoKey> => {
  const id = `${label}\n${secret}`
  let key = keys.get(id)
  if (!key) {
    key = (async () => {
      const base = await crypto.subtle.importKey("raw", utf8.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"])
      const derived = await crypto.subtle.sign("HMAC", base, utf8.encode(label))
      return crypto.subtle.importKey("raw", derived, { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"])
    })()
    keys.set(id, key)
  }
  return key
}

// "<value>.<signature>", both base64url.
export async function signValue(secret: string, label: SigningLabel, value: string): Promise<string> {
  if (!secret) throw new Error("Signing needs the server's secret.")
  const body = toBase64Url(utf8.encode(value))
  const signature = await crypto.subtle.sign("HMAC", await keyFor(secret, label), utf8.encode(body))
  return `${body}.${toBase64Url(new Uint8Array(signature))}`
}

// The value inside a signed token, or null if it wasn't signed with this secret and label.
export async function readSigned(secret: string, label: SigningLabel, token: unknown): Promise<string | null> {
  if (!secret || typeof token !== "string" || token.length > 1000) return null
  const parts = token.split(".")
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null
  try {
    const valid = await crypto.subtle.verify("HMAC", await keyFor(secret, label), fromBase64Url(parts[1]), utf8.encode(parts[0]))
    return valid ? new TextDecoder().decode(fromBase64Url(parts[0])) : null
  } catch {
    return null
  }
}
