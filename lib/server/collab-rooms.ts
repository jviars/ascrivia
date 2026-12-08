import "server-only"

// Keeps writing rooms in step with sharing. When a co-writer is removed, blocked, or the project is
// trashed, their open connection to the room closes at once instead of when their ticket runs out.

import type { CloudDb } from "@/lib/cloud/local-db"
import type { CloudCall } from "@/lib/cloud/remote-protocol"
import { roomMembers, sharesGrantedTo, writesIn } from "@/lib/collab/access"
import type { Share } from "@/lib/community/types"
import { roomRegistry } from "./room-registry"

// The rooms a call may change who can be in. Asked before the call runs: blocking someone can
// delete the share that said who they were.
export async function roomsAffectedBy(db: CloudDb, call: CloudCall, actorId: string | null): Promise<string[]> {
  if (!actorId) return []
  const [first] = call.args
  if (call.service === "community" && call.method === "saveShare" && typeof first === "string") return [first]
  if (call.service === "projects" && call.method === "trash" && typeof first === "string") return [first]
  // Someone removed from the circle leaves every room they could write in.
  if (call.service === "community" && call.method === "adminDeleteAccount" && typeof first === "string") {
    return (await sharesGrantedTo(db, first)).map((share) => share.projectId)
  }
  if (call.service === "community" && call.method === "block" && typeof first === "string") {
    const [mine, theirs] = await Promise.all([db.find<Share>("shares", { ownerId: actorId }), sharesGrantedTo(db, actorId)])
    return [...mine, ...theirs]
      .filter(
        (share) =>
          (share.ownerId === actorId && share.grants.some((grant) => grant.userId === first && writesIn(grant.role))) ||
          (share.ownerId === first && share.grants.some((grant) => grant.userId === actorId && writesIn(grant.role))),
      )
      .map((share) => share.projectId)
  }
  return []
}

// Tells each room who may still be in it; the room closes anyone else's connection. Runs after the
// response, so a sharing change never waits on the rooms.
export function syncRoomAccess(db: CloudDb, projectIds: string[]) {
  const rooms = roomRegistry()
  if (!rooms || projectIds.length === 0) return
  void (async () => {
    for (const projectId of new Set(projectIds)) {
      try {
        const members = await roomMembers(db, projectId)
        rooms.setAccess(projectId, members ? [members.ownerId, ...members.coWriters] : [])
      } catch (error) {
        console.error(`Couldn't update who may be in the writing room for ${projectId}:`, error)
      }
    }
  })()
}

// Has each room forget its project for good: everyone in it is let go and its stored copy is erased.
// For projects deleted forever, and accounts deleted with their projects.
export function forgetRooms(projectIds: string[]) {
  const rooms = roomRegistry()
  if (!rooms || projectIds.length === 0) return
  void rooms.forget(Array.from(new Set(projectIds))).catch((error: unknown) => {
    console.error(`Couldn't clear the writing rooms for ${projectIds.join(", ")}:`, error)
  })
}
