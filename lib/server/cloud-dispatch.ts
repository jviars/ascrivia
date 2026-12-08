// Runs one browser call against the circle's services, as the writer the server has identified.
// app/api/cloud/route.ts checks the sign-in and hands this a database; keeping the rest here lets
// scripts/community-check.ts exercise it without a web server.

import type { CloudDb } from "../cloud/local-db"
import { createLocalProjectStore, ProjectStoreError } from "../cloud/projects"
import {
  SERVICE_METHODS,
  toWireError,
  type AccountService,
  type CloudCall,
  type CloudResponse,
  type CloudService,
} from "../cloud/remote-protocol"
import { createCollabService } from "../collab/service"
import { CommunityError } from "../community/api"
import { createLocalCommunityApi } from "../community/local-api"
import { newMemberRecords } from "../community/new-member"
import { handleProblem, normalizeHandle } from "../community/profile"
import type { User } from "../community/types"

// Who is asking, from a verified Supabase access token.
export interface Identity {
  userId: string
  // What the writer typed when they joined, kept with their sign-in until the profile exists.
  displayName: string | null
  handle: string | null
  // The account was made by the circle's own setup or an invite (lib/server/circle-access.ts), which
  // marks it in app_metadata. Only such an account, or one in ASCRIVIA_ADMIN_IDS, may get a profile.
  provisioned?: boolean
}

const isHandleTaken = async (db: CloudDb, handle: string, exceptUserId?: string) =>
  (await db.find<User>("users", { handle })).some((user) => user.id !== exceptUserId)

// A free handle close to the one asked for, for the rare case it was taken between the sign-up
// check and the first sign-in.
const freeHandleNear = async (db: CloudDb, wanted: string | null, displayName: string): Promise<string> => {
  const base =
    (wanted && !handleProblem(wanted) ? normalizeHandle(wanted) : null) ??
    (normalizeHandle(displayName.replace(/[^a-z0-9_]+/gi, "_")).replace(/^_+|_+$/g, "").slice(0, 16) || "writer")
  const start = base.length >= 3 ? base : `${base}_writer`.slice(0, 16)
  if (!handleProblem(start) && !(await isHandleTaken(db, start))) return start
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const candidate = `${start.slice(0, 15)}_${Math.floor(1000 + Math.random() * 9000)}`
    if (!handleProblem(candidate) && !(await isHandleTaken(db, candidate))) return candidate
  }
  throw new CommunityError("invalid", "Couldn't find a free handle. Try signing in again.")
}

// Account ids from a comma- or space-separated list, such as the optional ASCRIVIA_ADMIN_IDS secret. Ids
// (Supabase's user UID), not handles: a handle can be changed and then claimed by someone else.
export const parseAdminIds = (value: string | undefined): ReadonlySet<string> =>
  new Set((value ?? "").split(/[\s,]+/).map((entry) => entry.trim()).filter(Boolean))

export interface AccountOptions {
  // Whether the sign-in behind a token still exists. A deleted account's access token stays valid until
  // it expires, and without this its first use would make the profile again.
  signInExists?: (userId: string) => Promise<boolean>
  // Accounts that may always have a profile (ASCRIVIA_ADMIN_IDS), marked or not.
  adminIds?: ReadonlySet<string>
}

export const NOT_IN_CIRCLE = "This account isn't part of the circle. Ask the circle's owner for an invite link."

export function createAccountService(db: CloudDb, identity: Identity | null, options: AccountOptions = {}): AccountService {
  return {
    async ensureProfile() {
      if (!identity) throw new CommunityError("signed-out", "Sign in to do that.")
      const existing = await db.get<User>("users", identity.userId)
      if (existing) return existing
      if (options.signInExists && !(await options.signInExists(identity.userId))) {
        throw new CommunityError("signed-out", "This account was deleted. Make a new one to keep writing.")
      }
      // Setup and invites make the profile along with the account, so this only finishes one that a crash
      // left without. A sign-in nobody in the circle made (an account added at the sign-in service
      // itself) gets none.
      if (!identity.provisioned && !options.adminIds?.has(identity.userId)) throw new CommunityError("forbidden", NOT_IN_CIRCLE)
      const displayName = identity.displayName?.trim() || "New writer"
      const { user, joined } = newMemberRecords({
        id: identity.userId,
        handle: await freeHandleNear(db, identity.handle, displayName),
        displayName,
        at: new Date().toISOString(),
      })
      await db.put("users", user)
      // Everyone with an account is in the circle, so there's nothing to join; the circle's news says hello.
      await db.put("activity", joined)
      return user
    },

    async handleAvailable(handle) {
      const normalized = normalizeHandle(handle)
      const problem = handleProblem(normalized)
      if (problem) return { available: false, problem }
      const taken = await isHandleTaken(db, normalized, identity?.userId)
      return { available: !taken, problem: taken ? "That handle is taken. Try another." : null }
    },
  }
}

// Everything in a circle is for the people in it, so a call without a sign-in is refused, except the
// two that someone holding an invite link needs before they have an account: seeing whose invite it
// is, and checking the handle they'd like.
const SIGNED_OUT_CALLS: ReadonlySet<string> = new Set(["community.getInvite", "account.handleAvailable"])

const signedOutError = (service: CloudService) =>
  service === "projects" ? new ProjectStoreError("signed-out", "Sign in to do that.") : new CommunityError("signed-out", "Sign in to do that.")

const isCloudCall = (value: unknown): value is CloudCall => {
  if (!value || typeof value !== "object") return false
  const call = value as Partial<CloudCall>
  return (
    typeof call.service === "string" &&
    Object.prototype.hasOwnProperty.call(SERVICE_METHODS, call.service) &&
    typeof call.method === "string" &&
    SERVICE_METHODS[call.service as CloudService].includes(call.method) &&
    Array.isArray(call.args)
  )
}

export interface DispatchContext {
  db: CloudDb & { readonly changed?: ReadonlySet<string> }
  identity: Identity | null
  // Signs tickets into writing rooms (lib/collab/ticket.ts). Without it, nobody can be made a co-writer.
  collabSecret?: string
  // Accounts that are always owners of the circle (ASCRIVIA_ADMIN_IDS), a way back in if the owners kept
  // in the database are ever removed by mistake. Everyone else's role comes from the database.
  adminIds?: ReadonlySet<string>
  // Unexpected failures, for the server log. The browser only ever hears a generic message.
  onUnexpectedError?: (error: unknown, call: CloudCall) => void
  // Closes a deleted account's sign-in (Supabase Auth).
  deleteSignIn?: (userId: string) => Promise<void>
  // A one-time link for choosing a new password for an account, to hand to its owner (the sign-in
  // service's recovery token, on the circle's own address). Without it, nobody can be given one.
  makeResetLink?: (userId: string) => Promise<string>
  // Has the writing rooms of deleted projects forget them.
  forgetRooms?: (projectIds: string[]) => void
  // Whether a sign-in still exists, checked before a first sign-in makes a profile (AccountOptions).
  signInExists?: (userId: string) => Promise<boolean>
}

export async function dispatchCloudCall(input: unknown, context: DispatchContext): Promise<CloudResponse> {
  const changed = () => Array.from(context.db.changed ?? []) as CloudResponse["changed"]
  if (!isCloudCall(input)) {
    return { ok: false, error: { kind: "Error", code: "invalid", message: "Ascrivia's server didn't understand that request." }, changed: [] }
  }
  if (!context.identity && !SIGNED_OUT_CALLS.has(`${input.service}.${input.method}`)) {
    return { ok: false, error: toWireError(signedOutError(input.service)), changed: [] }
  }
  const getActorId = () => context.identity?.userId ?? null
  const services = {
    projects: () => createLocalProjectStore(context.db, getActorId, { forgetRooms: context.forgetRooms }),
    community: () =>
      createLocalCommunityApi(context.db, getActorId, {
        coWriting: Boolean(context.collabSecret),
        isAdmin: (userId) => context.adminIds?.has(userId) ?? false,
        serverOwnerIds: () => Array.from(context.adminIds ?? []),
        deleteSignIn: context.deleteSignIn,
        makeResetLink: context.makeResetLink,
        forgetRooms: context.forgetRooms,
      }),
    account: () => createAccountService(context.db, context.identity, { signInExists: context.signInExists, adminIds: context.adminIds }),
    collab: () => createCollabService(context.db, getActorId, context.collabSecret ?? ""),
  }
  const target = services[input.service]() as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>
  try {
    // A removed account's sign-in can outlive it for up to an hour: only the account calls answer it,
    // and ensureProfile won't make the account again once the sign-in is closed.
    const { identity } = context
    const forAccount = input.service === "account" || SIGNED_OUT_CALLS.has(`${input.service}.${input.method}`)
    if (identity && !forAccount && !(await context.db.get<User>("users", identity.userId))) {
      return { ok: false, error: toWireError(signedOutError(input.service)), changed: [] }
    }
    const value = await target[input.method](...input.args)
    return { ok: true, value: value === undefined ? null : value, changed: changed() }
  } catch (error) {
    const wire = toWireError(error)
    if (wire.kind === "Error") context.onUnexpectedError?.(error, input)
    return { ok: false, error: wire, changed: changed() }
  }
}
