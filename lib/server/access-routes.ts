import "server-only"

// What the routes for getting into a circle share (setup, joining, getting back in, account changes):
// reading the request, answering in one shape, waiting for the server to be ready, and the services
// they use. The logic itself is in circle-access.ts, recovery.ts, reset-links.ts and account-changes.ts,
// which the tests run without a web server.

import { siteCan, type SiteCapability } from "../community/site"
import type { SiteRole, User } from "../community/types"
import { siteRoleOf, type AccountChangeDeps } from "./account-changes"
import { parseAdminIds } from "./cloud-dispatch"
import { getServerDb } from "./db"
import { readUpTo } from "./read-body"
import { startup } from "./startup"
import { getAuthAdmin, passwordIsRight, spareKeySecret } from "./stack"
import { identify } from "./supabase-admin"

const NO_STORE = { "cache-control": "no-store" }

export const HOUR = 60 * 60 * 1000

/** Every answer: { ok, ...fields } for success, { ok: false, message } with a status for a refusal. */
export const reply = (body: Record<string, unknown>, status = 200) => Response.json({ ok: true, ...body }, { status, headers: NO_STORE })

export const refuse = (status: number, message: string) => Response.json({ ok: false, message }, { status, headers: NO_STORE })

export const TOO_MANY = "Too many tries. Wait a little while, then try again."

const BODY_LIMIT = 20_000

/** The request's JSON body as an object, or null when it isn't one (or is far bigger than any form). */
export async function readBody(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const text = await readUpTo(request, BODY_LIMIT)
    if (text === null) return null
    const parsed: unknown = JSON.parse(text)
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null
  } catch {
    return null
  }
}

export const BAD_REQUEST = "Ascrivia's server didn't understand that request."

/** A 503 while the database is still being brought up to date, failed to be, or isn't set up. */
export function notReady(): Response | null {
  const run = startup()
  if (run?.state === "migrating" || run?.state === "failed" || !process.env.DATABASE_URL?.trim() || !process.env.JWT_SECRET) {
    return refuse(503, "Ascrivia is still starting. Try again in a moment.")
  }
  return null
}

export const STARTING = "Ascrivia is still starting. Try again in a moment."

/** The circle's services as the access code wants them. */
export const accessDeps = () => ({ db: getServerDb(), admin: getAuthAdmin().auth.admin, secret: spareKeySecret() })

export const accountDeps = (): AccountChangeDeps => ({
  ...accessDeps(),
  passwordIsRight,
  adminIds: parseAdminIds(process.env.ASCRIVIA_ADMIN_IDS),
})

/**
 * The signed-in account behind a request when it may do what the route does: "manage" is the owner and
 * co-owners, "owners" the owner. Otherwise the answer to send back. A route calls this before it reads
 * the body or touches anything, and answers 503 itself when the server isn't ready.
 */
export async function requireCapability(request: Request, capability: SiteCapability): Promise<{ userId: string; role: SiteRole } | Response> {
  const identity = await identify(request.headers.get("authorization"))
  if (!identity) return refuse(401, "Your sign-in has ended. Sign in again.")
  const role = await siteRoleOf(accountDeps(), identity.userId)
  if (!role || !siteCan(role, capability)) {
    return refuse(403, capability === "owners" ? "Only the circle's owner can do that." : "Only the circle's owner and co-owners can do that.")
  }
  return { userId: identity.userId, role }
}

/**
 * The signed-in account behind a request when it is in the circle (any role, or none), for what everyone in
 * it may see (what the circle costs, which apps are on). Otherwise the answer to send back.
 */
export async function requireMember(request: Request): Promise<{ userId: string; role: SiteRole | null } | Response> {
  const identity = await identify(request.headers.get("authorization"))
  if (!identity) return refuse(401, "Your sign-in has ended. Sign in again.")
  const deps = accountDeps()
  const [role, user] = await Promise.all([siteRoleOf(deps, identity.userId), deps.db.get<User>("users", identity.userId)])
  if (!role && (!user || user.house)) return refuse(403, "This account isn’t part of the circle. Ask the circle’s owner for an invite link.")
  return { userId: identity.userId, role }
}
