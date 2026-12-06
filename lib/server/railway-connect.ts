// The pieces of "Connect Railway" that live between the owner's browser and Railway (the routes under
// app/api/railway/): the state that goes out with the owner to Railway's consent screen and comes back,
// and the cookie that keeps the PKCE verifier.
//
//   - The state is signed with the server's secret (lib/signing.ts) and says who asked and when it lapses,
//     so the callback, which has no sign-in header, knows it is finishing a connection this circle started.
//   - The cookie holds `<nonce>.<verifier>`: the nonce ties it to that state, and the verifier is what
//     proves to Railway that whoever exchanges the code is whoever started. It is httpOnly, only sent to
//     /api/railway, and lasts ten minutes.
//
// No "server-only" here, so the tests can reach it.

import { readSigned, signValue, SIGNING_LABELS, toBase64Url } from "../signing"

export const RAILWAY_COOKIE = "ascrivia_railway"
export const RAILWAY_COOKIE_PATH = "/api/railway"
/** Ten minutes, for both the state and the cookie. */
export const CONNECT_SECONDS = 600

export interface ConnectState {
  // The owner who pressed Connect Railway.
  user: string
  nonce: string
  // Seconds since the epoch.
  exp: number
}

export const newNonce = () => toBase64Url(crypto.getRandomValues(new Uint8Array(16)))

/** The signed state for `user`, and the nonce that goes in the cookie beside the verifier. */
export async function makeState(secret: string, user: string, now = Date.now()): Promise<{ state: string; nonce: string }> {
  const nonce = newNonce()
  const body: ConnectState = { user, nonce, exp: Math.floor(now / 1000) + CONNECT_SECONDS }
  return { state: await signValue(secret, SIGNING_LABELS.railway, JSON.stringify(body)), nonce }
}

/** What a state says, or null if it wasn't signed by this server for this purpose, has lapsed, or is malformed. */
export async function readState(secret: string, state: unknown, now = Date.now()): Promise<ConnectState | null> {
  const value = await readSigned(secret, SIGNING_LABELS.railway, state)
  if (!value) return null
  try {
    const parsed = JSON.parse(value) as Partial<ConnectState>
    if (typeof parsed.user !== "string" || !parsed.user || typeof parsed.nonce !== "string" || !parsed.nonce) return null
    if (typeof parsed.exp !== "number" || parsed.exp * 1000 <= now) return null
    return { user: parsed.user, nonce: parsed.nonce, exp: parsed.exp }
  } catch {
    return null
  }
}

/** The value of one cookie in a Cookie header, or null. */
export function cookieOf(header: string | null, name: string): string | null {
  for (const part of (header ?? "").split(";")) {
    const at = part.indexOf("=")
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim()
  }
  return null
}

/** The Set-Cookie header that keeps the PKCE verifier for the trip to Railway. */
export const connectCookie = (nonce: string, verifier: string, secure: boolean) =>
  `${RAILWAY_COOKIE}=${nonce}.${verifier}; HttpOnly; SameSite=Lax; Path=${RAILWAY_COOKIE_PATH}; Max-Age=${CONNECT_SECONDS}${secure ? "; Secure" : ""}`

/** The Set-Cookie header that takes it back once it has been used. */
export const clearConnectCookie = (secure: boolean) => `${RAILWAY_COOKIE}=; HttpOnly; SameSite=Lax; Path=${RAILWAY_COOKIE_PATH}; Max-Age=0${secure ? "; Secure" : ""}`

/** The verifier in the cookie, when its nonce is the state's own; null otherwise. */
export function verifierFor(cookieHeader: string | null, state: ConnectState): string | null {
  const [nonce, verifier] = (cookieOf(cookieHeader, RAILWAY_COOKIE) ?? "").split(".")
  return nonce && verifier && nonce === state.nonce ? verifier : null
}

/** Where Railway sends the browser back to: this circle's own callback route, on the address the owner is on. */
export const callbackUrl = (origin: string) => `${origin.replace(/\/+$/, "")}${RAILWAY_COOKIE_PATH}/callback`

/** Where the browser lands after the trip, with how it went in the address (never why: the reason is kept on the server). */
export const returnUrl = (origin: string, result: "connected" | "expired" | "cancelled" | "error") =>
  `${origin.replace(/\/+$/, "")}/settings?tab=usage&railway=${result}`
