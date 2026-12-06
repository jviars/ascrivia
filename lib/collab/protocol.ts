// The writing room's messages, shared by the browser and the room (server/rooms/room.ts).
// Text and presence travel as Yjs's own sync and awareness messages, numbered as y-websocket numbers
// them. Ascrivia's own room messages are type 9: a JSON header, plus a Yjs update for "load".

import * as decoding from "lib0/decoding"
import * as encoding from "lib0/encoding"

export const MESSAGE_SYNC = 0
export const MESSAGE_AWARENESS = 1
export const MESSAGE_QUERY_AWARENESS = 3
export const MESSAGE_ROOM = 9

export type RoomRole = "owner" | "co-writer" | "editor"

// Who someone is in the room. The room stamps this onto their presence from their ticket, so
// nobody can show up under someone else's name.
export interface RoomUser {
  id: string
  name: string
  color: string
  avatarMediaId: string | null
  role: RoomRole
}

export type ServerRoomMessage =
  // Sent on joining. `others` counts the other open connections.
  | { t: "hello"; you: RoomUser; seeded: boolean; savedRevision: number; others: number }
  // The answer to "load": whether the room took this copy of the project.
  | { t: "loaded"; applied: boolean; savedRevision: number }
  // Someone in the room saved the project to the account.
  | { t: "saved"; revision: number; at: string; by: string }

export type ClientRoomMessage =
  // Fill the room from the saved project at this revision. The payload is the Yjs update that does it.
  // The room takes it only if it is empty, or if it's out of date and nobody else is in it.
  | { t: "load"; revision: number }
  // This revision of the project is now saved to the account.
  | { t: "saved"; revision: number }

// Close codes. A ticket that didn't check out means "fetch a new ticket and try again"; the others stop.
export const CLOSE_TICKET = 4401
export const CLOSE_ACCESS = 4403
export const CLOSE_FULL = 4429

// Larger projects can't be loaded into a room in one message.
export const MAX_LOAD_BYTES = 24 * 1024 * 1024
export const MAX_ROOM_CONNECTIONS = 16

export const encodeRoomMessage = (header: ServerRoomMessage | ClientRoomMessage, payload?: Uint8Array): Uint8Array => {
  const encoder = encoding.createEncoder()
  encoding.writeVarUint(encoder, MESSAGE_ROOM)
  encoding.writeVarString(encoder, JSON.stringify(header))
  encoding.writeVarUint8Array(encoder, payload ?? new Uint8Array(0))
  return encoding.toUint8Array(encoder)
}

// Reads the rest of a type 9 message, after its type number.
export const readRoomMessage = <T extends ServerRoomMessage | ClientRoomMessage>(
  decoder: decoding.Decoder,
): { header: T; payload: Uint8Array } | null => {
  try {
    const header = JSON.parse(decoding.readVarString(decoder)) as T
    const payload = decoding.hasContent(decoder) ? decoding.readVarUint8Array(decoder) : new Uint8Array(0)
    return header && typeof header === "object" && typeof header.t === "string" ? { header, payload } : null
  } catch {
    return null
  }
}

/* ---------- presence --------------------------------------------------------------------------
   An awareness update is a count, then for each client: its id, a clock, and its state as JSON
   ("null" when it left). The room rewrites these to stamp identities, and writes removals itself
   when a connection closes. */

export interface PresenceEntry {
  clientId: number
  clock: number
  state: string
}

export const decodePresence = (update: Uint8Array): PresenceEntry[] | null => {
  try {
    const decoder = decoding.createDecoder(update)
    const count = decoding.readVarUint(decoder)
    const entries: PresenceEntry[] = []
    for (let index = 0; index < count; index += 1) {
      entries.push({
        clientId: decoding.readVarUint(decoder),
        clock: decoding.readVarUint(decoder),
        state: decoding.readVarString(decoder),
      })
    }
    return entries
  } catch {
    return null
  }
}

export const encodePresence = (entries: PresenceEntry[]): Uint8Array => {
  const encoder = encoding.createEncoder()
  encoding.writeVarUint(encoder, entries.length)
  for (const entry of entries) {
    encoding.writeVarUint(encoder, entry.clientId)
    encoding.writeVarUint(encoder, entry.clock)
    encoding.writeVarString(encoder, entry.state)
  }
  return encoding.toUint8Array(encoder)
}

export const awarenessMessage = (update: Uint8Array): Uint8Array => {
  const encoder = encoding.createEncoder()
  encoding.writeVarUint(encoder, MESSAGE_AWARENESS)
  encoding.writeVarUint8Array(encoder, update)
  return encoding.toUint8Array(encoder)
}
