// The writing rooms: co-writers in the same project share a room, a WebSocket at /collab/<projectId>
// that relays their edits and presence (lib/collab/protocol.ts) and keeps what they type.
//
//   gateway.ts   the door: origin, ticket, and the heartbeat that lets go of dead connections
//   registry.ts  the rooms open in this server: loading, unloading, access changes, deletions
//   room.ts      one room: the relay, presence, and the queue that stores what's typed
//   store.ts     where it's stored: the circle's Postgres, or memory
//
// server.ts attaches them, registers them for the app's routes (lib/server/room-registry.ts) and calls
// shutdown() before it exits. Rooms live in this process's memory, so a circle runs one server.

export { attachRooms, ROOM_PREFIX, type Rooms, type RoomsOptions } from "./gateway"
export { CLOSE_RESTART } from "./room"
export { memoryRoomStore, postgresRoomStore, type RoomStore, type StoredRoom } from "./store"
