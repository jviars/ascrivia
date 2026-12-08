// One writing room: a project held as a Yjs document while people write in it together. It relays
// edits and presence between their browsers (lib/collab/protocol.ts) and keeps every edit in the store
// (./store.ts), so nothing typed is lost. The room never reads or writes the project itself: a browser
// in the room saves it to the account, the same way a writer working alone does (lib/collab/session.ts).
//
// Relaying never waits for the database. Edits go out to everyone at once and into a queue that
// writes them in order behind the scenes; when the queue falls behind, what's waiting is merged into
// one write, and a write that fails is tried again until it goes through.

import * as decoding from "lib0/decoding"
import * as encoding from "lib0/encoding"
import type { RawData, WebSocket } from "ws"
import * as syncProtocol from "y-protocols/sync"
import * as Y from "yjs"
import {
  awarenessMessage,
  CLOSE_ACCESS,
  CLOSE_FULL,
  decodePresence,
  encodePresence,
  encodeRoomMessage,
  MAX_LOAD_BYTES,
  MAX_ROOM_CONNECTIONS,
  MESSAGE_AWARENESS,
  MESSAGE_QUERY_AWARENESS,
  MESSAGE_ROOM,
  MESSAGE_SYNC,
  readRoomMessage,
  type ClientRoomMessage,
  type PresenceEntry,
  type RoomUser,
  type ServerRoomMessage,
} from "../../lib/collab/protocol"
import type { RoomSeen, RoomStore } from "./store"

// What the room remembers about each connection.
interface SocketState {
  user: RoomUser
  // The presence ids this connection speaks for, with the last clock seen for each, so its presence
  // can be cleared for everyone when it leaves.
  presence: Record<string, number>
}

// Edits restored from storage aren't stored again or sent anywhere.
const FROM_STORAGE = Symbol("storage")
// A loaded copy goes to everyone, its sender included: browsers build it on a scratch copy, so
// their own document only changes if the room takes it.
const FROM_LOAD = Symbol("load")
// Edits another server stored for this room during a deploy, found while compacting: everyone here
// gets them, and they're already stored.
const FROM_OTHER_SERVER = Symbol("other-server")

// Stored edits are folded into one snapshot after this many, or at once when a single edit is large.
const COMPACT_AFTER_UPDATES = 400
const COMPACT_ABOVE_BYTES = 256 * 1024
// A presence state is a name, a color and a cursor. Anything much larger isn't one.
const MAX_PRESENCE_STATE = 4096
// A browser speaks for its own presence only; a few allow for a page that starts its document afresh.
const MAX_PRESENCE_IDS = 4
// Someone who stops reading (on purpose, or on a dead line) is let go before what waits for them
// fills the server's memory: twice the largest message the room sends.
const MAX_WAITING_BYTES = 2 * MAX_LOAD_BYTES
// A failed write waits this long before the next try, doubling up to the longest.
const RETRY_FIRST_MS = 500
const RETRY_LONGEST_MS = 30_000

// "Restarting": the browser reconnects on its own, to this server once it's back or to the next one.
export const CLOSE_RESTART = 1012

export interface RoomCounters {
  // Bytes received from and sent to browsers since the server started.
  bytesIn: number
  bytesOut: number
}

export interface RoomOptions {
  store: RoomStore
  counters: RoomCounters
  // How long a room stays in memory after its last writer leaves.
  idleUnloadMs: number
  // The room has been empty a while and everything it holds is stored: the registry lets it go.
  onUnload: (room: Room) => void
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

export class Room {
  readonly id: string
  private readonly doc = new Y.Doc({ gc: true })
  private readonly sockets = new Map<WebSocket, SocketState>()
  private readonly options: RoomOptions
  private seeded = false
  private savedRevision = 0
  // What this copy has seen of the store, so compaction never deletes another server's edits.
  private seen: RoomSeen = { updateIds: [], snapshotVersion: 0 }
  // Set once the project is deleted for good: nothing is stored or let in again.
  private forgotten = false
  // Set once the room has left memory; the registry opens a fresh one for the next writer.
  unloaded = false

  // The write queue: edits waiting to be stored, whether a compaction or the room's details are due,
  // and the run that's writing them (one at a time, in order).
  private pending: Uint8Array[] = []
  private compactWanted = false
  private metaDirty = false
  private writing: Promise<void> | null = null
  private failures = 0
  private wake: (() => void) | null = null
  private idleTimer: ReturnType<typeof setTimeout> | null = null

  private constructor(id: string, options: RoomOptions) {
    this.id = id
    this.options = options
  }

  // The room as the store has it, back in memory before anyone is let in.
  static async load(id: string, options: RoomOptions): Promise<Room> {
    const stored = await options.store.load(id)
    const room = new Room(id, options)
    room.doc.transact(() => {
      for (const update of stored.updates) Y.applyUpdate(room.doc, update, FROM_STORAGE)
    }, FROM_STORAGE)
    // Stored edits mean the room was filled, even if the store's note of it didn't get written: a
    // room thought empty would take a saved copy over them.
    room.seeded = stored.seeded || stored.updates.length > 0
    room.savedRevision = stored.savedRevision
    room.seen = { updateIds: [...stored.updateIds], snapshotVersion: stored.snapshotVersion }
    room.doc.on("update", (update: Uint8Array, origin: unknown) => {
      if (origin === FROM_STORAGE) return
      if (origin !== FROM_OTHER_SERVER) room.keep(update)
      const sender = room.sockets.has(origin as WebSocket) ? (origin as WebSocket) : null
      room.broadcast(room.syncUpdateMessage(update), sender)
    })
    // Whoever it was loaded for joins straight away; if they've gone by then, the room doesn't linger.
    room.scheduleIdle()
    return room
  }

  get writers(): number {
    return this.sockets.size
  }

  /* ---------- connections -------------------------------------------------------------------- */

  // A writer whose ticket checked out (./gateway.ts). Called as the WebSocket opens, so nothing it
  // sends is missed.
  join(socket: WebSocket, user: RoomUser) {
    socket.on("error", () => {
      // "close" follows, and leave() tidies up there.
    })
    if (this.forgotten) {
      socket.close(CLOSE_ACCESS, "This project was deleted.")
      return
    }
    if (this.unloaded) {
      socket.close(CLOSE_RESTART, "Restarting")
      return
    }
    if (this.sockets.size >= MAX_ROOM_CONNECTIONS) {
      socket.close(CLOSE_FULL, "This room is full.")
      return
    }
    this.cancelIdle()
    this.sockets.set(socket, { user, presence: {} })
    socket.on("message", (data: RawData, isBinary: boolean) => {
      const message = Array.isArray(data) ? Buffer.concat(data) : data instanceof ArrayBuffer ? new Uint8Array(data) : data
      this.options.counters.bytesIn += message.byteLength
      // Text frames aren't part of the room's protocol.
      if (isBinary) this.receive(socket, message)
    })
    socket.on("close", () => this.leave(socket))
    this.welcome(socket, user)
  }

  // Lets go of everyone who isn't in `allowed` (user ids), after sharing changes.
  setAccess(allowed: string[]) {
    const keep = new Set(allowed)
    for (const [socket, state] of [...this.sockets]) {
      if (!keep.has(state.user.id)) this.dismiss(socket, CLOSE_ACCESS, "You no longer have access to this project.")
    }
  }

  // The project was deleted for good: everyone is let go and nothing more is stored. A write already
  // under way finishes first, so the registry can then erase the room's rows knowing none will follow.
  async forget() {
    this.forgotten = true
    this.cancelIdle()
    for (const socket of [...this.sockets.keys()]) this.dismiss(socket, CLOSE_ACCESS, "This project was deleted.")
    this.pending = []
    this.compactWanted = false
    this.metaDirty = false
    this.wake?.()
    await this.writing?.catch(() => {})
    this.release()
  }

  // The server is stopping: what's typed is stored, then everyone is let go (1012), and their
  // browsers reconnect by themselves. Gives up on storing after `timeoutMs`.
  async shutdown(timeoutMs: number) {
    const until = Date.now() + timeoutMs
    this.cancelIdle()
    await this.settle(until - Date.now())
    for (const socket of [...this.sockets.keys()]) this.dismiss(socket, CLOSE_RESTART, "Restarting")
    // Anything that arrived meanwhile, and the compaction an empty room gets.
    await this.settle(until - Date.now())
    this.release()
  }

  private welcome(socket: WebSocket, user: RoomUser) {
    const sync = encoding.createEncoder()
    encoding.writeVarUint(sync, MESSAGE_SYNC)
    syncProtocol.writeSyncStep1(sync, this.doc)
    this.send(socket, encoding.toUint8Array(sync))

    const others = this.sockets.size - 1
    this.send(socket, this.roomMessage({ t: "hello", you: user, seeded: this.seeded, savedRevision: this.savedRevision, others }))

    // The room keeps no presence of its own, so whoever is here says where they are for the newcomer.
    if (others > 0) {
      const query = encoding.createEncoder()
      encoding.writeVarUint(query, MESSAGE_QUERY_AWARENESS)
      this.broadcast(encoding.toUint8Array(query), socket)
    }
  }

  private receive(socket: WebSocket, message: Uint8Array) {
    const state = this.sockets.get(socket)
    if (!state || socket.readyState !== socket.OPEN) return
    try {
      const decoder = decoding.createDecoder(message)
      switch (decoding.readVarUint(decoder)) {
        case MESSAGE_SYNC: {
          const reply = encoding.createEncoder()
          encoding.writeVarUint(reply, MESSAGE_SYNC)
          syncProtocol.readSyncMessage(decoder, reply, this.doc, socket)
          if (encoding.length(reply) > 1) this.send(socket, encoding.toUint8Array(reply))
          break
        }
        case MESSAGE_AWARENESS: {
          const stamped = this.stampPresence(socket, state, decoding.readVarUint8Array(decoder))
          if (stamped) this.broadcast(awarenessMessage(stamped), socket)
          break
        }
        case MESSAGE_QUERY_AWARENESS: {
          const query = encoding.createEncoder()
          encoding.writeVarUint(query, MESSAGE_QUERY_AWARENESS)
          this.broadcast(encoding.toUint8Array(query), socket)
          break
        }
        case MESSAGE_ROOM: {
          const read = readRoomMessage<ClientRoomMessage>(decoder)
          if (read) this.handleRoomMessage(socket, state, read.header, read.payload)
          break
        }
      }
    } catch (error) {
      // A message the room can't make sense of is dropped; the writer stays connected.
      console.error("Writing room message failed:", error)
    }
  }

  private handleRoomMessage(socket: WebSocket, state: SocketState, header: ClientRoomMessage, payload: Uint8Array) {
    if (header.t === "load") {
      const revision = Number(header.revision)
      const alone = [...this.sockets.keys()].every((other) => other === socket)
      // An empty room takes the first copy offered. A room that's out of date takes a newer saved
      // copy only when nobody else is in it, so nobody's unsaved writing is replaced.
      const accept =
        Number.isFinite(revision) &&
        payload.byteLength > 0 &&
        payload.byteLength <= MAX_LOAD_BYTES &&
        (!this.seeded || (revision > this.savedRevision && alone))
      if (accept) {
        // Goes out to everyone, the sender included, before the answer below.
        Y.applyUpdate(this.doc, payload, FROM_LOAD)
        this.seeded = true
        this.savedRevision = revision
        this.writeMeta()
      }
      this.send(socket, this.roomMessage({ t: "loaded", applied: accept, savedRevision: this.savedRevision }))
      return
    }

  }

  // The server saved what this room holds at this revision (app/api/cloud), for whoever saved it.
  saved(revision: number, by: string) {
    if (this.forgotten || !Number.isFinite(revision)) return
    this.savedRevision = Math.max(this.savedRevision, revision)
    this.writeMeta()
    this.broadcast(this.roomMessage({ t: "saved", revision, at: new Date().toISOString(), by }), null)
  }

  // Keeps presence honest: each connection speaks only for its own presence ids, and its name and
  // color always come from its ticket, whatever the browser sent.
  private stampPresence(socket: WebSocket, state: SocketState, update: Uint8Array): Uint8Array | null {
    const entries = decodePresence(update)
    if (!entries || entries.length > MAX_PRESENCE_IDS) return null
    const claimed = new Set<string>()
    for (const [other, otherState] of this.sockets) {
      if (other === socket) continue
      for (const id of Object.keys(otherState.presence)) claimed.add(id)
    }
    const presence = { ...state.presence }
    const stamped: PresenceEntry[] = []
    for (const entry of entries) {
      const key = String(entry.clientId)
      if (claimed.has(key)) continue
      if (entry.state === "null") {
        delete presence[key]
        stamped.push(entry)
        continue
      }
      if (entry.state.length > MAX_PRESENCE_STATE) continue
      let parsed: unknown
      try {
        parsed = JSON.parse(entry.state)
      } catch {
        continue
      }
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) continue
      if (!(key in presence) && Object.keys(presence).length >= MAX_PRESENCE_IDS) continue
      presence[key] = entry.clock
      stamped.push({ ...entry, state: JSON.stringify({ ...(parsed as Record<string, unknown>), user: state.user }) })
    }
    state.presence = presence
    return stamped.length > 0 ? encodePresence(stamped) : null
  }

  // Clears a departing connection's presence for everyone, and tidies storage when the room empties.
  // Safe to call more than once for the same connection.
  private leave(socket: WebSocket) {
    const state = this.sockets.get(socket)
    if (!state) return
    this.sockets.delete(socket)
    const removed = Object.entries(state.presence).map(([id, clock]) => ({ clientId: Number(id), clock: clock + 1, state: "null" }))
    if (removed.length > 0) this.broadcast(awarenessMessage(encodePresence(removed)), socket)
    if (this.sockets.size > 0 || this.forgotten || this.unloaded) return
    if (this.seen.updateIds.length > 0 || this.pending.length > 0) {
      this.compactWanted = true
      this.schedule()
    }
    this.scheduleIdle()
  }

  private dismiss(socket: WebSocket, code: number, reason: string) {
    this.leave(socket)
    try {
      socket.close(code, reason)
    } catch {
      // Already closed.
    }
  }

  /* ---------- storage ------------------------------------------------------------------------ */

  private keep(update: Uint8Array) {
    if (this.forgotten) return
    // A large edit (a loaded project, a long paste) is stored as part of a fresh snapshot instead.
    if (update.byteLength > COMPACT_ABOVE_BYTES) this.compactWanted = true
    else this.pending.push(update)
    this.schedule()
  }

  private writeMeta() {
    if (this.forgotten) return
    this.metaDirty = true
    this.schedule()
  }

  private hasWork() {
    return this.compactWanted || this.pending.length > 0 || this.metaDirty
  }

  // Forgotten or out of memory: nothing more is written.
  private get stopped() {
    return this.forgotten || this.unloaded
  }

  private schedule() {
    if (this.stopped || this.writing || !this.hasWork()) return
    this.writing = this.drain().finally(() => {
      this.writing = null
      if (this.hasWork()) this.schedule()
    })
  }

  private async drain() {
    while (!this.stopped && this.hasWork()) {
      try {
        await this.writeNext()
        this.failures = 0
      } catch (error) {
        this.failures += 1
        console.error(`The writing room for ${this.id} couldn't store what was typed (try ${this.failures}); it will try again.`, error)
        await this.pause(Math.min(RETRY_LONGEST_MS, RETRY_FIRST_MS * 2 ** (this.failures - 1)))
      }
    }
  }

  // One write, in order: edits (or a compaction that covers them) before the room's details, so the
  // store never says a room was filled before what filled it is kept.
  private async writeNext() {
    const { store } = this.options
    if (this.compactWanted || (this.pending.length > 0 && this.seen.updateIds.length + 1 >= COMPACT_AFTER_UPDATES)) {
      this.compactWanted = false
      const covered = this.pending.length
      try {
        const result = await store.compact(this.id, Y.encodeStateAsUpdate(this.doc), this.seen)
        this.pending.splice(0, covered)
        this.seen = { updateIds: [], snapshotVersion: result.snapshotVersion }
        if (result.foreign.length > 0 && !this.stopped) {
          this.doc.transact(() => {
            for (const update of result.foreign) Y.applyUpdate(this.doc, update, FROM_OTHER_SERVER)
          }, FROM_OTHER_SERVER)
        }
      } catch (error) {
        this.compactWanted = true
        throw error
      }
      return
    }
    if (this.pending.length > 0) {
      // Everything waiting goes in one write.
      const batch = this.pending.length
      const update = batch === 1 ? this.pending[0] : Y.mergeUpdates(this.pending.slice(0, batch))
      const id = await store.append(this.id, update)
      this.pending.splice(0, batch)
      this.seen.updateIds.push(id)
      return
    }
    if (this.metaDirty) {
      this.metaDirty = false
      try {
        await store.writeMeta(this.id, this.seeded, this.savedRevision)
      } catch (error) {
        this.metaDirty = true
        throw error
      }
    }
  }

  private pause(ms: number) {
    return new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer)
        if (this.wake === done) this.wake = null
        resolve()
      }
      const timer = setTimeout(done, ms)
      this.wake = done
    })
  }

  // Until everything the room holds is stored, or `timeoutMs` has passed (false then). A write that's
  // waiting to try again tries at once.
  async settle(timeoutMs = Infinity): Promise<boolean> {
    const until = Date.now() + Math.max(0, timeoutMs)
    while (!this.stopped && (this.writing || this.hasWork())) {
      const left = until - Date.now()
      if (left <= 0) return false
      this.wake?.()
      this.schedule()
      await Promise.race([this.writing, sleep(Math.min(left, 1000))])
    }
    return true
  }

  /* ---------- memory ------------------------------------------------------------------------- */

  private scheduleIdle() {
    if (this.idleTimer || this.sockets.size > 0 || this.unloaded || this.forgotten) return
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null
      void this.unloadIfIdle()
    }, this.options.idleUnloadMs)
    this.idleTimer.unref?.()
  }

  private cancelIdle() {
    if (this.idleTimer) clearTimeout(this.idleTimer)
    this.idleTimer = null
  }

  // Leaves memory once nobody has come back and everything is stored. If the store can't be reached,
  // the room stays (it holds the only copy) and tries again later.
  private async unloadIfIdle() {
    if (this.sockets.size > 0 || this.unloaded || this.forgotten) return
    const stored = await this.settle(this.options.idleUnloadMs)
    if (this.sockets.size > 0 || this.unloaded || this.forgotten) return
    if (!stored || this.writing || this.hasWork()) {
      this.scheduleIdle()
      return
    }
    this.release()
  }

  private release() {
    if (this.unloaded) return
    this.unloaded = true
    this.cancelIdle()
    this.wake?.()
    this.doc.destroy()
    this.options.onUnload(this)
  }

  /* ---------- sending ------------------------------------------------------------------------ */

  private syncUpdateMessage(update: Uint8Array): Uint8Array {
    const encoder = encoding.createEncoder()
    encoding.writeVarUint(encoder, MESSAGE_SYNC)
    syncProtocol.writeUpdate(encoder, update)
    return encoding.toUint8Array(encoder)
  }

  private roomMessage(message: ServerRoomMessage): Uint8Array {
    return encodeRoomMessage(message)
  }

  private send(socket: WebSocket, message: Uint8Array) {
    if (socket.readyState !== socket.OPEN) return
    if (socket.bufferedAmount > MAX_WAITING_BYTES) {
      this.leave(socket)
      socket.terminate()
      return
    }
    try {
      socket.send(message)
      this.options.counters.bytesOut += message.byteLength
    } catch {
      // The connection is closing; its close handler cleans up.
    }
  }

  private broadcast(message: Uint8Array, except: WebSocket | null) {
    for (const socket of this.sockets.keys()) {
      if (socket !== except) this.send(socket, message)
    }
  }
}
