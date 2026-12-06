// The last way back into a circle: the server's own recovery code. For whoever helps an owner who lost
// their password and their spare keys: prove control of the server by setting ASCRIVIA_RECOVERY_EMAIL
// and ASCRIVIA_RECOVERY_CODE (12 or more characters) on it, then type the code where a spare key goes.
// Whoever can set those variables already controls the circle, so this opens no new way in. The code
// works once, and only within an hour of the server starting with it (from Crewtavo's lib/recovery.ts).
// The code never appears in logs.
//
// No "server-only" here, so the tests can reach it.

import { createHash, timingSafeEqual } from "node:crypto"
import type { CloudDb } from "../cloud/local-db"
import { findUserByEmail, normalizeEmail, recoveryToken, type AuthAdmin } from "./auth-users"
import type { Outcome } from "./circle-access"
import { spareKeysLeft, spendSpareKey } from "./spare-keys"

export const RECOVERY_WINDOW_MS = 60 * 60_000
export const MIN_RECOVERY_CODE = 12

export type RecoverySetting = { on: true; email: string; code: string; until: Date } | { on: false; reason: "unset" | "short" | "expired" }

// When this server process started: the recovery window counts from there. Routes are compiled apart
// from server.ts, so this asks the process rather than remembering when the module loaded.
const startedAt = () => Date.now() - process.uptime() * 1000

export function recoverySetting(env: Record<string, string | undefined> = process.env, now = Date.now(), started = startedAt()): RecoverySetting {
  const email = env.ASCRIVIA_RECOVERY_EMAIL?.trim().toLowerCase()
  const code = env.ASCRIVIA_RECOVERY_CODE?.trim()
  if (!email || !code) return { on: false, reason: "unset" }
  if (code.length < MIN_RECOVERY_CODE) return { on: false, reason: "short" }
  const until = started + RECOVERY_WINDOW_MS
  if (now > until) return { on: false, reason: "expired" }
  return { on: true, email, code, until: new Date(until) }
}

const digest = (text: string) => createHash("sha256").update(text).digest()

/** Compares two secrets in the same time however much of them matches. */
export const safeEqual = (first: string, second: string): boolean => timingSafeEqual(digest(first), digest(second))

// The record a used code leaves (a hash of the email and code, never the code).
export const recoveryUsedId = (setting: { email: string; code: string }) => `recovery-used:${createHash("sha256").update(`${setting.email}\n${setting.code}`).digest("hex")}`

/**
 * Claims the code's one use: true the first time, false ever after, across restarts. Claim it before
 * making the link, so two tries at once can't both get one.
 */
export async function claimRecoveryCode(db: CloudDb, setting: { email: string; code: string }, at = new Date().toISOString()): Promise<boolean> {
  const id = recoveryUsedId(setting)
  return db.commit({ collection: "accountSecrets", id, create: { id, usedAt: at } as { id: string } })
}

/** A line for the server's log at startup (never the code), or null when recovery isn't set. */
export async function describeRecovery(db: CloudDb, env: Record<string, string | undefined> = process.env): Promise<string | null> {
  const setting = recoverySetting(env)
  if (setting.on) {
    if (await db.get("accountSecrets", recoveryUsedId(setting))) {
      return "Account recovery: this ASCRIVIA_RECOVERY_CODE was already used. Remove it, or set a new one to recover again."
    }
    return `Account recovery is on for ${setting.email} until ${setting.until.toISOString()} (one use). Remove ASCRIVIA_RECOVERY_CODE once you're back in.`
  }
  if (setting.reason === "short") return `Account recovery is off: ASCRIVIA_RECOVERY_CODE needs at least ${MIN_RECOVERY_CODE} characters.`
  return null
}

/* ---------- getting back in with a spare key or the server's code -------------------------- */

// Whatever was wrong (the email, the key, a key already used, no keys at all), the answer is the same,
// so it says nothing about which accounts exist.
export const RECOVERY_FAILED = "That didn't work. Check the email and the key. Each spare key works once."

export interface RecoveryDeps {
  db: CloudDb
  admin: AuthAdmin
  // What spare keys are hashed with (deriveSecret("spare-keys") in lib/server/stack.ts).
  secret: string
  env?: Record<string, string | undefined>
  now?: () => Date
  // Where the recovery window counts from; the server's own start unless a test says otherwise.
  started?: number
}

/**
 * Lets the owner back in without email: the typed spare key of the account with this email (or, as the
 * last resort, the server's recovery code), answered with a one-time token that /reset-password turns
 * into a new password. A spare key is used up when it's accepted; the recovery code can be used once,
 * ever. The caller limits how often one visitor, one email and everyone together can try.
 */
export async function recoverAccount(deps: RecoveryDeps, input: { email: unknown; key: unknown }): Promise<Outcome<{ tokenHash: string; left: number | null }>> {
  const email = typeof input.email === "string" ? normalizeEmail(input.email) : ""
  const key = typeof input.key === "string" ? input.key.trim() : ""
  if (!email || !key || key.length > 500) return { ok: false, status: 400, message: RECOVERY_FAILED }
  const failed = { ok: false as const, status: 400, message: RECOVERY_FAILED }

  const now = deps.now?.().getTime() ?? Date.now()
  const setting = recoverySetting(deps.env ?? process.env, now, deps.started)
  const user = await findUserByEmail(deps.admin, email)

  // The server's code: both halves are compared whichever is wrong.
  const emailMatches = setting.on ? safeEqual(email, setting.email) : false
  const codeMatches = setting.on ? safeEqual(key, setting.code) : false
  if (setting.on && emailMatches && codeMatches) {
    if (!user) return failed
    // One use for the code, across restarts: claimed before the token is made.
    if (!(await claimRecoveryCode(deps.db, setting, new Date(now).toISOString()))) return failed
    const made = await recoveryToken(deps.admin, email)
    if (!made) return failed
    console.log(`Account recovery: ${email} used the server's recovery code.`)
    return { ok: true, tokenHash: made.tokenHash, left: null }
  }

  if (!user || !(await spendSpareKey(deps.db, deps.secret, user.id, key))) {
    console.warn("Account recovery: a spare key that doesn't match, or was used, was entered.")
    return failed
  }
  const made = await recoveryToken(deps.admin, email)
  if (!made) return failed
  const left = await spareKeysLeft(deps.db, user.id)
  console.log(`Account recovery: ${email} used a spare key (${left} left).`)
  return { ok: true, tokenHash: made.tokenHash, left }
}
