// The browser's side of getting into a circle: the calls to the server's own routes for setting a
// circle up, joining from an invite link, asking for a reset link, using a spare key, and changing an
// email address or spare keys while signed in. Errors come back as AuthError with the server's words.

import { AuthError } from "./types"
import { getAuth } from "../cloud/client"

const OFFLINE = "Couldn't reach Ascrivia. Check your connection and try again."

export async function send<T>(path: string, init: { method: "GET" | "POST" | "PUT" | "DELETE"; body?: unknown; signedIn?: boolean }): Promise<T> {
  const headers: Record<string, string> = {}
  if (init.body !== undefined) headers["content-type"] = "application/json"
  if (init.signedIn) {
    const token = await getAuth().getAccessToken()
    if (token) headers.authorization = `Bearer ${token}`
  }
  let response: Response
  try {
    response = await fetch(path, { method: init.method, headers, body: init.body === undefined ? undefined : JSON.stringify(init.body), cache: "no-store" })
  } catch {
    throw new AuthError(OFFLINE)
  }
  let payload: ({ ok: true } & Record<string, unknown>) | { ok: false; message?: string }
  try {
    payload = await response.json()
  } catch {
    throw new AuthError(response.status >= 500 ? "Ascrivia's server isn't available right now. Try again in a moment." : OFFLINE)
  }
  if (!payload.ok) throw new AuthError(payload.message || "Something went wrong. Try again.")
  return payload as T
}

export interface SetupInput {
  circleName: string
  displayName: string
  handle: string
  email: string
  password: string
  termsVersion: string
  // The circle's setup code, as the person typed it or the link gave it.
  setupCode: string
}

/** Sets up a new circle: the owner's account, and their spare keys (shown once). */
export const setUpCircle = (input: SetupInput) => send<{ spareKeys: string[] }>("/api/setup/owner", { method: "POST", body: input })

export interface JoinInput {
  code: string
  displayName: string
  handle: string
  email: string
  password: string
}

/** Makes an account from an invite link. The caller signs in afterwards. */
export const joinCircle = (input: JoinInput) => send<Record<string, never>>("/api/join", { method: "POST", body: input })

/** "Forgot your password?": a link is emailed when the circle can send email; otherwise who to ask. */
export const requestResetLink = (email: string) => send<{ sent: boolean; ownerName: string | null }>("/api/auth/reset-link", { method: "POST", body: { email } })

/** The owner's way back in without email: a spare key, or the server's recovery code. */
export const recoverWithKey = (email: string, key: string) => send<{ tokenHash: string; left: number | null }>("/api/recovery/spare-key", { method: "POST", body: { email, key } })

/** Moves the signed-in account to a new email address, proving the current password. */
export const changeEmail = (email: string, password: string) => send<{ email: string }>("/api/account/email", { method: "POST", body: { email, password }, signedIn: true })

/** How many spare keys the signed-in owner has left. */
export const countSpareKeys = () => send<{ left: number }>("/api/account/spare-keys", { method: "GET", signedIn: true })

/** A new set of spare keys for the signed-in owner (the old ones stop working), proving the password. */
export const makeSpareKeys = (password: string) => send<{ keys: string[] }>("/api/account/spare-keys", { method: "POST", body: { password }, signedIn: true })
