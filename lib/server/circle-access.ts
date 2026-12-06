// Getting into a circle, with no email needed. Public sign-up is off at the sign-in service
// (GOTRUE_DISABLE_SIGNUP), so accounts are made here, by the server, in two ways:
//
//   createOwner  the first person to open a new circle sets it up: the circle's name, their own
//                account (the owner's), and eight one-time spare keys for getting back in. It takes the
//                circle's setup code too (lib/server/setup-code.ts), so a stranger who finds a new
//                circle's address before its owner does can't claim it.
//   joinCircle   anyone holding a valid invite link makes an account and is in.
//
// Both mark the account they make (MEMBER_MARK in its app_metadata, which only the server can change),
// and make the profile themselves, so there's no gap in which a signed-in account has no profile. The
// first sign-in of an account that has the mark but, after a crash, no profile still finishes it
// (lib/server/cloud-dispatch.ts); an account without the mark gets none.
//
// No "server-only" here, so the tests can reach it. Callers answer the browser from the outcome:
// { ok: false, status, message } is a refusal with words for the person to act on.

import type { CloudDb } from "../cloud/local-db"
import { MIN_PASSWORD } from "../auth/password"
import { ensureForum, inviteProblem, redeemInvite, renameCircle } from "../community/forum-setup"
import { newMemberRecords } from "../community/new-member"
import { handleProblem, normalizeHandle } from "../community/profile"
import { cleanCircleName } from "../community/site"
import { cleanUserText } from "../community/text"
import type { GroupInvite, SiteRoleRecord, User } from "../community/types"
import { TERMS_VERSION } from "../terms"
import { normalizeEmail, type AuthAdmin } from "./auth-users"
import { normalizeSetupCode, setupCodeMatches } from "./setup-code"
import { replaceSpareKeys } from "./spare-keys"

// What the server writes into an account's app_metadata when it makes it. Unlike user_metadata, a
// signed-in person can't change it for themselves.
export const MEMBER_MARK = { ascrivia: "member" } as const

export const isMemberMark = (appMetadata: unknown): boolean =>
  Boolean(appMetadata && typeof appMetadata === "object" && (appMetadata as Record<string, unknown>).ascrivia === MEMBER_MARK.ascrivia)

const MAX_PASSWORD = 200

export type Outcome<T> = ({ ok: true } & T) | { ok: false; status: number; message: string }

const refuse = (status: number, message: string): { ok: false; status: number; message: string } => ({ ok: false, status, message })

export interface AccessDeps {
  db: CloudDb
  admin: AuthAdmin
  // What spare keys are hashed with (deriveSecret("spare-keys") in lib/server/stack.ts).
  secret: string
  now?: () => Date
}

export interface SetupDeps extends AccessDeps {
  // The circle's setup code (setupCode() in lib/server/setup-code.ts). With none, nobody can set up.
  setupCode: string
}

const record = (raw: unknown): Record<string, unknown> => (raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {})

const looksLikeEmail = (value: string) => value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)

interface Details {
  displayName: string
  handle: string
  email: string
  password: string
}

// The name, handle, email and password, checked the same way for the owner and for everyone who joins.
function checkDetails(input: Record<string, unknown>): Details | { ok: false; status: number; message: string } {
  const displayName = cleanUserText(input.displayName, 50).replace(/\s+/g, " ")
  if (!displayName) return refuse(400, "Enter the name other writers will see.")
  const handle = typeof input.handle === "string" ? normalizeHandle(input.handle) : ""
  const handleIssue = handleProblem(handle)
  if (handleIssue) return refuse(400, handleIssue)
  const email = typeof input.email === "string" ? normalizeEmail(input.email) : ""
  if (!looksLikeEmail(email)) return refuse(400, "Enter your email address.")
  const password = typeof input.password === "string" ? input.password : ""
  if (password.length < MIN_PASSWORD || password.length > MAX_PASSWORD) return refuse(400, `Choose a password of at least ${MIN_PASSWORD} characters.`)
  return { displayName, handle, email, password }
}

const isDetails = (value: Details | { ok: false }): value is Details => !("ok" in value)

// The sign-in service's reasons for turning an account down, in words the person can act on.
function createFailure(error: { code?: string; message: string }) {
  if (error.code === "email_exists" || error.code === "user_already_exists" || /already (been )?registered/i.test(error.message)) {
    return refuse(409, "There's already an account with that email. Sign in instead.")
  }
  if (error.code === "weak_password") return refuse(400, `Choose a stronger password: at least ${MIN_PASSWORD} characters.`)
  if (error.code === "email_address_invalid" || error.code === "validation_failed") return refuse(400, "That email address doesn't look right. Check it and try again.")
  console.error("Couldn't make an account:", error.code ?? "", error.message)
  return refuse(502, "Couldn't make the account right now. Try again in a moment.")
}

const isTaken = async (db: CloudDb, handle: string) => (await db.find<User>("users", { handle })).length > 0

// Takes an account back out, and its records, when making the rest of it fell through.
async function undoAccount(deps: AccessDeps, userId: string) {
  try {
    await deps.admin.deleteUser(userId)
  } catch (error) {
    console.error("Couldn't take back an account that wasn't finished:", error instanceof Error ? error.message : error)
  }
  for (const collection of ["users", "siteRoles", "accountSecrets"] as const) {
    try {
      await deps.db.delete(collection, collection === "accountSecrets" ? `spare-keys:${userId}` : userId)
    } catch {
      // Nothing was written, or it will be tidied up by account deletion.
    }
  }
  try {
    for (const event of await deps.db.find<{ id: string }>("activity", { actorId: userId, kind: "joined" })) await deps.db.delete("activity", event.id)
  } catch {
    // The same.
  }
}

const isUniqueViolation = (error: unknown) => Boolean(error && typeof error === "object" && (error as { code?: string }).code === "23505")

/** Whether any account exists yet. Throws when the sign-in service can't say. */
export async function anyAccount(admin: AuthAdmin): Promise<boolean> {
  const { data, error } = await admin.listUsers({ page: 1, perPage: 1 })
  if (error) throw new Error(`Couldn't check for accounts: ${error.message}`)
  return data.users.length > 0
}

/* ---------- setting up: the owner's account ----------------------------------------------- */

export interface OwnerSetup {
  userId: string
  // Shown once, then only their hashes are kept.
  spareKeys: string[]
}

// What a visitor is told when the code is missing or wrong: the same whatever state the circle is in,
// and never the code or a hint of it.
export const SETUP_CODE_MISSING = "Enter the setup code first. The page says where to find it."
export const SETUP_CODE_WRONG = "That setup code isn’t right. Check it and try again."

/**
 * Sets up a new circle. Only works while nobody has an account, and only for a visitor who has the
 * circle's setup code: it makes the owner's account, names the circle and returns the owner's spare
 * keys. The caller has checked that the server is ready and has limited how often one visitor can try.
 */
export async function createOwner(deps: SetupDeps, raw: unknown): Promise<Outcome<OwnerSetup>> {
  const input = record(raw)
  // Before anything else is looked at, so a stranger learns nothing else about the circle.
  if (typeof input.setupCode !== "string" || !normalizeSetupCode(input.setupCode)) return refuse(403, SETUP_CODE_MISSING)
  if (!setupCodeMatches(input.setupCode, deps.setupCode)) return refuse(403, SETUP_CODE_WRONG)
  const circleName = cleanCircleName(input.circleName)
  if (!circleName) return refuse(400, "Give your circle a name of at least two letters.")
  const details = checkDetails(input)
  if (!isDetails(details)) return details
  if (input.termsVersion === undefined || input.termsVersion === null || input.termsVersion === "") {
    return refuse(400, "Read and agree to the Ascrivia Terms to set up your circle.")
  }
  if (input.termsVersion !== TERMS_VERSION) {
    return refuse(409, "The Ascrivia Terms changed while this page was open. Reload the page, read them again, and agree to set up your circle.")
  }
  if (await anyAccount(deps.admin)) return refuse(409, "This circle is already set up. Sign in instead.")
  if (await isTaken(deps.db, details.handle)) return refuse(409, "That handle is taken. Try another.")

  const at = (deps.now?.() ?? new Date()).toISOString()
  const { data, error } = await deps.admin.createUser({
    email: details.email,
    password: details.password,
    email_confirm: true,
    user_metadata: { display_name: details.displayName, handle: details.handle, terms_version: TERMS_VERSION, terms_accepted_at: at },
    app_metadata: { ...MEMBER_MARK },
  })
  if (error || !data.user) return createFailure(error ?? { message: "No account came back." })
  const userId = data.user.id

  // Two people setting up at the same moment: the first account wins. Each sees both, so only the
  // later one steps back.
  const { data: list, error: listError } = await deps.admin.listUsers({ page: 1, perPage: 50 })
  if (listError) {
    await undoAccount(deps, userId)
    return refuse(503, "Ascrivia is still starting. Try again in a moment.")
  }
  const first = [...list.users].sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id))[0]
  if (first && first.id !== userId) {
    await deps.admin.deleteUser(userId).catch(() => undefined)
    return refuse(409, "Someone else just set up this circle. Sign in instead.")
  }

  try {
    await ensureForum(deps.db)
    const { user, joined } = newMemberRecords({ id: userId, handle: details.handle, displayName: details.displayName, at })
    const role: SiteRoleRecord = { id: userId, userId, role: "owner", grantedBy: null, grantedAt: at }
    const made = await deps.db.commit({ collection: "users", id: userId, create: user }, [
      { collection: "siteRoles", put: role },
      { collection: "activity", put: joined },
    ])
    if (!made) throw new Error("The owner's profile already exists.")
    await renameCircle(deps.db, circleName, userId)
    const spareKeys = await replaceSpareKeys(deps.db, deps.secret, userId, at)
    return { ok: true, userId, spareKeys }
  } catch (caught) {
    console.error("Couldn't finish setting up the circle:", caught instanceof Error ? caught.message : caught)
    await undoAccount(deps, userId)
    if (isUniqueViolation(caught)) return refuse(409, "That handle is taken. Try another.")
    return refuse(500, "Couldn't finish setting up the circle. Nothing was kept, so you can try again.")
  }
}

/* ---------- joining from an invite link --------------------------------------------------- */

// Why a code can't be used, before an account is made for it. Null when it can.
async function codeProblem(db: CloudDb, code: unknown): Promise<{ status: number; message: string } | null> {
  const invite = typeof code === "string" && code.length > 0 && code.length <= 200 ? await db.get<GroupInvite>("groupInvites", code) : null
  if (!invite) return { status: 404, message: "That invite isn't here. Check the link, or ask for a new one." }
  const problem = inviteProblem(invite)
  return problem ? { status: 410, message: problem } : null
}

// Gives a use back to an invite when the account it was counted for couldn't be finished.
async function refundInvite(db: CloudDb, code: string) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const invite = await db.get<GroupInvite>("groupInvites", code)
    if (!invite || invite.uses < 1) return
    if (await db.putIfRevision("groupInvites", { ...invite, uses: invite.uses - 1, revision: invite.revision + 1 }, invite.revision)) return
  }
}

/**
 * Makes the account of someone holding an invite link, and counts the link's use. The caller has
 * limited how often one visitor can try; the browser signs in afterwards.
 */
export async function joinCircle(deps: AccessDeps, raw: unknown): Promise<Outcome<{ userId: string }>> {
  const input = record(raw)
  const code = typeof input.code === "string" ? input.code : ""
  const unusable = await codeProblem(deps.db, code)
  if (unusable) return refuse(unusable.status, unusable.message)
  const details = checkDetails(input)
  if (!isDetails(details)) return details
  if (await isTaken(deps.db, details.handle)) return refuse(409, "That handle is taken. Try another.")

  const at = (deps.now?.() ?? new Date()).toISOString()
  const { data, error } = await deps.admin.createUser({
    email: details.email,
    password: details.password,
    email_confirm: true,
    user_metadata: { display_name: details.displayName, handle: details.handle },
    app_metadata: { ...MEMBER_MARK },
  })
  if (error || !data.user) return createFailure(error ?? { message: "No account came back." })
  const userId = data.user.id

  // Counted only now that the account exists, so an email that's already taken doesn't use the link up,
  // and counted in one step, so a link with one use left can't let two people in.
  const redeemed = await redeemInvite(deps.db, code)
  if (redeemed.problem) {
    await undoAccount(deps, userId)
    return refuse(410, redeemed.problem)
  }
  try {
    const { user, joined } = newMemberRecords({ id: userId, handle: details.handle, displayName: details.displayName, at })
    const made = await deps.db.commit({ collection: "users", id: userId, create: user }, [{ collection: "activity", put: joined }])
    if (!made) throw new Error("The profile already exists.")
    return { ok: true, userId }
  } catch (caught) {
    console.error("Couldn't finish making an account:", caught instanceof Error ? caught.message : caught)
    await undoAccount(deps, userId)
    await refundInvite(deps.db, code)
    if (isUniqueViolation(caught)) return refuse(409, "That handle was just taken. Try another.")
    return refuse(500, "Couldn't finish making your account. Nothing was kept, so you can try again.")
  }
}
