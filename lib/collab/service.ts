// The room service: whether a project is being written together, and a ticket into its room.
// Runs on Ascrivia's server (lib/server/cloud-dispatch.ts), which holds the secret tickets are signed
// with.

import type { CloudDb } from "../cloud/local-db"
import { ProjectStoreError } from "../cloud/projects"
import type { User } from "../community/types"
import { loadProjectListing, roomMembers, writeAccess } from "./access"
import type { RoomRole, RoomUser } from "./protocol"
import { signTicket, TICKET_LIFETIME_MS } from "./ticket"

export type RoomAccess =
  // Nobody else writes in this project: it's written alone, as always.
  | { together: false; role: RoomRole }
  | { together: true; role: RoomRole; ticket: string; me: RoomUser; owner: { id: string; name: string } }

export interface CollabService {
  // Asked before opening a project, and again for each connection to its room.
  openRoom(projectId: string): Promise<RoomAccess>
}

export const COLLAB_METHODS = ["openRoom"] as const

const HEX_COLOR = /^#[0-9a-f]{6}$/i
// A writer's caret and fresh words are drawn in their avatar's color.
const inkOf = (user: User | null) => (user && HEX_COLOR.test(user.avatarColor) ? user.avatarColor : "#8a5a44")

export function createCollabService(db: CloudDb, getActorId: () => string | null, secret: string): CollabService {
  return {
    async openRoom(projectId) {
      const actorId = getActorId()
      if (!actorId) throw new ProjectStoreError("signed-out", "Sign in to open your projects.")
      const record = await loadProjectListing(db, String(projectId))
      if (!record) throw new ProjectStoreError("not-found", "That project could not be found.")
      const role = await writeAccess(db, record, actorId)
      if (!role) throw new ProjectStoreError("forbidden", "You no longer have access to this project.")

      const members = await roomMembers(db, record.id)
      if (!secret || !members || members.coWriters.length === 0) return { together: false, role }

      const [me, owner] = await Promise.all([db.get<User>("users", actorId), db.get<User>("users", record.ownerId)])
      const user: RoomUser = {
        id: actorId,
        name: me?.displayName?.trim() || "A writer",
        color: inkOf(me),
        avatarMediaId: me?.avatarMediaId ?? null,
        role,
      }
      const ticket = await signTicket({ room: record.id, user, exp: Date.now() + TICKET_LIFETIME_MS }, secret)
      return { together: true, role, ticket, me: user, owner: { id: record.ownerId, name: owner?.displayName?.trim() || "A writer" } }
    },
  }
}
