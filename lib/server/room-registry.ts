// How the app's routes reach the writing rooms. The rooms live in the server process (server/rooms,
// started by server.ts), and Next compiles route handlers into bundles of their own, so the two meet
// on globalThis. With no rooms running (scripts, or a server without them) there is no registry, and
// sharing changes simply don't need to tell a room anything.
//
// No "server-only": server.ts registers the rooms through this file too.

export interface RoomStats {
  // Rooms in memory, and the writers connected to them.
  rooms: number
  writers: number
  // WebSocket traffic with browsers since the server started (it counts towards the host's data
  // transfer), and when that was (ISO time).
  bytesIn: number
  bytesOut: number
  since: string
}

export interface RoomRegistry {
  // Who may still be in a project's room: its owner and co-writers. The room lets anyone else go.
  setAccess(projectId: string, allowedUserIds: string[]): void
  // The project was saved from what its room holds, at this revision, by this writer.
  saved(projectId: string, revision: number, by: string): void
  // Lets everyone in each project's room go and erases what the room kept, for projects deleted for
  // good. Works whether or not the room is open.
  forget(projectIds: string[]): Promise<void>
  // How busy the rooms are right now.
  stats(): RoomStats
}

const KEY = Symbol.for("ascrivia.collabRooms")

type WithRooms = typeof globalThis & { [KEY]?: RoomRegistry | null }

export const roomRegistry = (): RoomRegistry | null => (globalThis as WithRooms)[KEY] ?? null

export const setRoomRegistry = (registry: RoomRegistry | null) => {
  ;(globalThis as WithRooms)[KEY] = registry
}
