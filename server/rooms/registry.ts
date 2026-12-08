// The rooms open in this server, one per project being written in together. A room is loaded from the
// store when its first writer arrives (only once, however many arrive together), stays while anyone
// is in it, and leaves memory a little after the last one goes.

import { TICKET_LIFETIME_MS } from "../../lib/collab/ticket"
import type { RoomStats } from "../../lib/server/room-registry"
import { Room, type RoomCounters } from "./room"
import type { RoomStore } from "./store"

export interface RegistryOptions {
  store: RoomStore
  idleUnloadMs: number
}

export class OpenRooms {
  private readonly rooms = new Map<string, Promise<Room>>()
  // The rooms that finished loading, for stats().
  private readonly loaded = new Set<Room>()
  private closed = false
  // Projects deleted for good while this server runs: their rooms don't open again. Tickets last two
  // minutes and a deleted project gets no new ones, so this only has to outlast those.
  private readonly forgotten = new Set<string>()
  // When who may write in a project last changed: a ticket made before then is asked to be made again,
  // so someone just removed can't come back in on one they already held.
  private readonly accessChanged = new Map<string, number>()
  private readonly counters: RoomCounters = { bytesIn: 0, bytesOut: 0 }
  private readonly since = new Date().toISOString()
  private readonly options: RegistryOptions

  constructor(options: RegistryOptions) {
    this.options = options
  }

  isForgotten(projectId: string) {
    return this.forgotten.has(projectId)
  }

  // Whether a ticket that runs out at `exp` was made before the project's access last changed.
  madeBeforeAccessChanged(projectId: string, exp: number) {
    const changed = this.accessChanged.get(projectId)
    return changed !== undefined && exp - TICKET_LIFETIME_MS <= changed
  }

  // The project's room, loaded from the store if it isn't open yet.
  open(projectId: string): Promise<Room> {
    if (this.closed) return Promise.reject(new Error("The writing rooms are closing."))
    const open = this.rooms.get(projectId)
    if (open) return open
    const opening = Room.load(projectId, {
      store: this.options.store,
      counters: this.counters,
      idleUnloadMs: this.options.idleUnloadMs,
      onUnload: (room) => {
        this.loaded.delete(room)
        if (this.rooms.get(projectId) === opening) this.rooms.delete(projectId)
      },
    })
    this.rooms.set(projectId, opening)
    opening.then(
      (room) => {
        if (!room.unloaded) this.loaded.add(room)
      },
      // A room that couldn't load (the database is unreachable, say) is tried afresh next time.
      () => {
        if (this.rooms.get(projectId) === opening) this.rooms.delete(projectId)
      },
    )
    return opening
  }

  setAccess(projectId: string, allowedUserIds: string[]) {
    const now = Date.now()
    // Changes older than any ticket still running are forgotten.
    for (const [id, at] of this.accessChanged) if (now - at > TICKET_LIFETIME_MS) this.accessChanged.delete(id)
    this.accessChanged.set(projectId, now)
    const open = this.rooms.get(projectId)
    if (!open) return
    void open.then((room) => room.setAccess(allowedUserIds)).catch(() => {})
  }

  saved(projectId: string, revision: number, by: string) {
    void this.rooms.get(projectId)?.then((room) => room.saved(revision, by)).catch(() => {})
  }

  // Lets everyone in these projects' rooms go and erases what the rooms stored, open or not.
  async forget(projectIds: string[]) {
    const ids = Array.from(new Set(projectIds))
    if (ids.length === 0) return
    for (const id of ids) this.forgotten.add(id)
    await Promise.all(
      ids.map(async (id) => {
        const open = this.rooms.get(id)
        this.rooms.delete(id)
        const room = await open?.catch(() => null)
        await room?.forget()
      }),
    )
    await this.options.store.forget(ids)
  }

  // Stores what every room holds and lets everyone go (close 1012), giving up on storing after
  // `timeoutMs`. No room opens after this.
  async shutdown(timeoutMs: number) {
    this.closed = true
    const open = [...this.rooms.values()]
    this.rooms.clear()
    const rooms = (await Promise.all(open.map((opening) => opening.catch(() => null)))).filter((room): room is Room => room !== null)
    await Promise.all(rooms.map((room) => room.shutdown(timeoutMs)))
  }

  stats(): RoomStats {
    const rooms = [...this.loaded]
    return {
      rooms: rooms.length,
      writers: rooms.reduce((sum, room) => sum + room.writers, 0),
      bytesIn: this.counters.bytesIn,
      bytesOut: this.counters.bytesOut,
      since: this.since,
    }
  }
}
