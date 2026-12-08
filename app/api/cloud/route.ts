// Every account, project and community call from the browser, for real accounts. The access token
// says who is asking; the services in lib/server/cloud-dispatch.ts decide what they may do.

import type { CloudCall, CloudResponse } from "@/lib/cloud/remote-protocol"
import { CommunityError } from "@/lib/community/api"
import { dispatchCloudCall, parseAdminIds } from "@/lib/server/cloud-dispatch"
import { forgetRooms, roomsAffectedBy, syncRoomAccess } from "@/lib/server/collab-rooms"
import { getServerDb, type ServerDb } from "@/lib/server/db"
import { recoveryLink } from "@/lib/server/auth-users"
import { readyForum } from "@/lib/server/forum-ready"
import { readUpTo } from "@/lib/server/read-body"
import { roomRegistry } from "@/lib/server/room-registry"
import { collabTicketSecret, getAuthAdmin } from "@/lib/server/stack"
import { identify } from "@/lib/server/supabase-admin"
import { siteUrl } from "@/lib/site-address"

const NO_STORE = { "cache-control": "no-store" }

const failure = (status: number, code: string, message: string, kind: "Error" | "AuthError" = "Error") =>
  Response.json({ ok: false, error: { kind, code, message }, changed: [] } satisfies CloudResponse, { status, headers: NO_STORE })

// projects.saveChanges of what a writing room holds (lib/cloud/projects.ts, fromRoom).
const isRoomSave = (call: unknown): call is CloudCall & { args: [string, unknown, { fromRoom: true }] } => {
  const { service, method, args } = call as Partial<CloudCall>
  return service === "projects" && method === "saveChanges" && Array.isArray(args) && typeof args[0] === "string" && (args[2] as { fromRoom?: unknown } | null)?.fromRoom === true
}

// Signed out, only a couple of small lookups are allowed; signed in, a whole book can arrive at once.
const SIGNED_OUT_BYTES = 64 * 1024
const SIGNED_IN_BYTES = 64 * 1024 * 1024

export async function POST(request: Request) {
  let db: ServerDb
  let identity: Awaited<ReturnType<typeof identify>>
  const authorization = request.headers.get("authorization")
  try {
    db = getServerDb()
    identity = await identify(authorization)
  } catch (error) {
    console.error("Ascrivia server setup failed:", error)
    return failure(503, "server", "Ascrivia's server isn't available right now. Try again in a moment.")
  }
  // A token that doesn't check out means the sign-in ended; the browser signs in again.
  if (authorization && !identity) return failure(401, "signed-out", "Your sign-in has ended. Sign in again.", "AuthError")

  let call: unknown
  try {
    const text = await readUpTo(request, identity ? SIGNED_IN_BYTES : SIGNED_OUT_BYTES)
    if (text === null) return failure(413, "invalid", "That was too much to send at once.")
    call = JSON.parse(text)
  } catch {
    return failure(400, "invalid", "Ascrivia's server didn't understand that request.")
  }

  try {
    await readyForum(db)
  } catch (error) {
    console.error("Ascrivia couldn't get the circle ready:", error)
    return failure(503, "server", "Ascrivia's server isn't available right now. Try again in a moment.")
  }

  // Sharing changes can close a co-writer's connection to a writing room.
  const affectedRooms = await roomsAffectedBy(db, call as CloudCall, identity?.userId ?? null).catch(() => [])
  const result = await dispatchCloudCall(call, {
    db,
    identity,
    collabSecret: collabTicketSecret(),
    adminIds: parseAdminIds(process.env.ASCRIVIA_ADMIN_IDS),
    onUnexpectedError: (error, { service, method }) => console.error(`Ascrivia ${service}.${method} failed:`, error),
    deleteSignIn: async (userId) => {
      const { error } = await getAuthAdmin().auth.admin.deleteUser(userId)
      // A 404 is a sign-in already closed, by an earlier try that stopped partway.
      if (error && error.status !== 404) throw new Error(`Couldn't close the sign-in of a deleted account: ${error.message}`)
    },
    forgetRooms,
    // The owner or a co-owner making a link for someone who can't get back in (makeResetLink).
    makeResetLink: async (userId) => {
      const admin = getAuthAdmin().auth.admin
      const { data, error } = await admin.getUserById(userId)
      if (error && error.status !== 404) throw new Error(`Couldn't look up an account: ${error.message}`)
      const email = data?.user?.email
      if (!email) throw new CommunityError("not-found", "That writer's sign-in couldn't be found.")
      const link = await recoveryLink(admin, siteUrl(request), email)
      if (!link) throw new Error("Couldn't make a reset link.")
      return link
    },
    signInExists: async (userId) => {
      const { data, error } = await getAuthAdmin().auth.admin.getUserById(userId)
      if (data?.user) return true
      // The sign-in service answers 404 for a sign-in that's gone; anything else is trouble reaching it.
      if (error && error.status !== 404) throw new Error(`Couldn't check a sign-in: ${error.message}`)
      return false
    },
  })
  if (result.ok) syncRoomAccess(db, affectedRooms)
  // A save of what a writing room holds: the room hears its revision from here, never from a browser.
  if (result.ok && identity && isRoomSave(call)) {
    const revision = (result.value as { revision?: unknown } | null)?.revision
    if (typeof revision === "number") roomRegistry()?.saved(call.args[0], revision, identity.userId)
  }
  return Response.json(result, { headers: NO_STORE })
}
