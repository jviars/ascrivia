// Changes to your own account that don't need email: a new email address (the old one's owner is
// proved by the current password, since no confirmation mail can be relied on), and a fresh set of
// spare keys for the owner. Both ask for the current password.
//
// No "server-only" here, so the tests can reach it.

import type { CloudDb } from "../cloud/local-db"
import type { SiteRole, SiteRoleRecord } from "../community/types"
import { findUserByEmail, normalizeEmail, type AuthAdmin } from "./auth-users"
import { replaceSpareKeys } from "./spare-keys"

export interface AccountChangeDeps {
  db: CloudDb
  admin: AuthAdmin
  // Whether this is the right password for this email, asked of the sign-in service itself.
  passwordIsRight: (email: string, password: string) => Promise<boolean>
  // What spare keys are hashed with.
  secret: string
  // Accounts that are always owners (ASCRIVIA_ADMIN_IDS).
  adminIds?: ReadonlySet<string>
}

type Change<T> = ({ ok: true } & T) | { ok: false; status: number; message: string }

const refuse = (status: number, message: string) => ({ ok: false as const, status, message })

const looksLikeEmail = (value: string) => value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)

// The signed-in account's current email, when the password given is its password.
async function proveIt(deps: AccountChangeDeps, userId: string, password: unknown): Promise<{ email: string } | { ok: false; status: number; message: string }> {
  if (typeof password !== "string" || !password || password.length > 200) return refuse(400, "Enter your current password.")
  const { data, error } = await deps.admin.getUserById(userId)
  if (error || !data.user?.email) return refuse(404, "This account isn't here any more. Sign in again.")
  if (!(await deps.passwordIsRight(data.user.email, password))) return refuse(400, "That password isn't right.")
  return { email: data.user.email }
}

/** Moves an account to a new email address at once, once the current password is proved. */
export async function changeEmail(deps: AccountChangeDeps, userId: string, input: Record<string, unknown>): Promise<Change<{ email: string }>> {
  const email = typeof input.email === "string" ? normalizeEmail(input.email) : ""
  if (!looksLikeEmail(email)) return refuse(400, "Enter the new email address.")
  const proof = await proveIt(deps, userId, input.password)
  if ("ok" in proof) return proof
  if (normalizeEmail(proof.email) === email) return refuse(400, "That's the email you already sign in with.")
  // Asked first, because the sign-in service answers a taken address with a bare "Error updating user".
  const holder = await findUserByEmail(deps.admin, email)
  if (holder && holder.id !== userId) return refuse(409, "There's already an account with that email.")
  const { error } = await deps.admin.updateUserById(userId, { email, email_confirm: true })
  if (error) {
    if (error.code === "email_exists" || /already (been )?registered/i.test(error.message)) return refuse(409, "There's already an account with that email.")
    console.error("Couldn't change an email address:", error.code ?? "", error.message)
    return refuse(502, "Couldn't change the email right now. Try again in a moment.")
  }
  return { ok: true, email }
}

/** The role this account has in the circle, as the database or ASCRIVIA_ADMIN_IDS has it: null for everyone else. */
export async function siteRoleOf(deps: Pick<AccountChangeDeps, "db" | "adminIds">, userId: string): Promise<SiteRole | null> {
  if (deps.adminIds?.has(userId)) return "owner"
  return (await deps.db.get<SiteRoleRecord>("siteRoles", userId))?.role ?? null
}

/** Whether this account is an owner of the circle, as the database or ASCRIVIA_ADMIN_IDS has it. */
export async function isOwner(deps: Pick<AccountChangeDeps, "db" | "adminIds">, userId: string): Promise<boolean> {
  return (await siteRoleOf(deps, userId)) === "owner"
}

/** A new set of spare keys for the owner (the old ones stop working), once the current password is proved. */
export async function makeSpareKeys(deps: AccountChangeDeps, userId: string, input: Record<string, unknown>): Promise<Change<{ keys: string[] }>> {
  if (!(await isOwner(deps, userId))) return refuse(403, "Spare keys are for the circle's owner. Anyone else can ask the owner for a reset link.")
  const proof = await proveIt(deps, userId, input.password)
  if ("ok" in proof) return proof
  return { ok: true, keys: await replaceSpareKeys(deps.db, deps.secret, userId) }
}
