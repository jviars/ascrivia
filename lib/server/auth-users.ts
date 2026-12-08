// The sign-in service's accounts, as the server's routes need them for getting into a circle: finding
// someone by email and making the one-time links that let them choose a new password. All through the
// admin calls, so every caller must have checked who is asking first (getAuthAdmin in stack.ts).
//
// No "server-only" here, so the tests can reach it.

import type { SupabaseClient, User as AuthUser } from "@supabase/supabase-js"
import { signValue, SIGNING_LABELS } from "../signing"
import { serverSigningSecret } from "./stack"

export type AuthAdmin = SupabaseClient["auth"]["admin"]

export const normalizeEmail = (value: string) => value.trim().toLowerCase()

// A circle is a few friends, so this is one page; the loop is for a circle that has grown.
const PAGE = 200
const MAX_PAGES = 25

/** The account that signs in with this email, or null. */
export async function findUserByEmail(admin: AuthAdmin, email: string): Promise<AuthUser | null> {
  const wanted = normalizeEmail(email)
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const { data, error } = await admin.listUsers({ page, perPage: PAGE })
    if (error) throw new Error(`Couldn't look up accounts: ${error.message}`)
    const found = data.users.find((user) => user.email && normalizeEmail(user.email) === wanted)
    if (found) return found
    if (data.users.length < PAGE) return null
  }
  return null
}

/**
 * A one-time token that lets its holder choose a new password for this account (the sign-in service's
 * recovery token), or null when there's no account with that email. It's redeemed in the browser
 * (supabase verifyOtp), which makes it a sign-in; /reset-password then asks for the new password.
 * Signed by the circle: the sign-in service's token_hash is a hash of the email and a 6-digit code, so
 * the gateway lets through only tokens with this signature (server/sign-in-guard.ts).
 */
export async function recoveryToken(admin: AuthAdmin, email: string, secret = serverSigningSecret()): Promise<{ tokenHash: string; userId: string } | null> {
  const { data, error } = await admin.generateLink({ type: "recovery", email: normalizeEmail(email) })
  const tokenHash = data?.properties?.hashed_token
  if (error || !tokenHash || !data?.user) return null
  return { tokenHash: await signValue(secret, SIGNING_LABELS.resetLink, tokenHash), userId: data.user.id }
}

/** The page that redeems a recovery token, on the circle's own address. */
export const resetPageUrl = (base: string, tokenHash: string) => `${base.replace(/\/+$/, "")}/reset-password?token_hash=${encodeURIComponent(tokenHash)}&type=recovery`

/** A one-time link to choose a new password for this email's account, or null if there's no such account. */
export async function recoveryLink(admin: AuthAdmin, base: string, email: string): Promise<string | null> {
  const made = await recoveryToken(admin, email)
  return made ? resetPageUrl(base, made.tokenHash) : null
}
