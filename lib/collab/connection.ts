// A line into a writing room: one WebSocket that reconnects by itself and carries Yjs sync and
// presence for the room's document. Every attempt asks Ascrivia's server for a fresh ticket first,
// so access is checked again each time; once access is gone, it stops trying.

import * as decoding from "lib0/decoding"
import * as encoding from "lib0/encoding"
import * as awarenessProtocol from "y-protocols/awareness"
import * as syncProtocol from "y-protocols/sync"
import type * as Y from "yjs"
import {
  awarenessMessage,
  CLOSE_ACCESS,
  CLOSE_FULL,
  CLOSE_TICKET,
  encodeRoomMessage,
  MESSAGE_AWARENESS,
  MESSAGE_QUERY_AWARENESS,
  MESSAGE_ROOM,
  MESSAGE_SYNC,
  readRoomMessage,
  type ClientRoomMessage,
  type ServerRoomMessage,
} from "./protocol"

export type RoomStatus = "connecting" | "connected" | "offline" | "denied"

// Thrown by getTicket when this person may no longer write in the project.
export class RoomAccessError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "RoomAccessError"
  }
}

export interface RoomConnectionOptions {
  doc: Y.Doc
  awareness: awarenessProtocol.Awareness
  // The socket address for a ticket, such as wss://<the circle's address>/collab/<projectId>?ticket=...
  socketUrl: (ticket: string) => string
  getTicket: () => Promise<string>
  // Node tests pass a factory for the `ws` package; browsers use WebSocket.
  createSocket?: (url: string) => WebSocket
  onStatus?: (status: RoomStatus, detail?: string) => void
  onRoomMessage?: (message: ServerRoomMessage) => void
  // After each (re)connection, once the room's document and this one have caught up with each other.
  onSynced?: () => void
}

// Presence is sent again this often, so the room can tell who is still here after a dropped
// connection, and anyone silent for much longer is let go.
const PRESENCE_RENEW_MS = 60_000
const PRESENCE_EXPIRES_MS = 150_000
const MAX_BACKOFF_MS = 10_000

export class RoomConnection {
  readonly doc: Y.Doc
  readonly awareness: awarenessProtocol.Awareness
  status: RoomStatus = "connecting"
  synced = false

  private socket: WebSocket | null = null
  private attempts = 0
  private retryTimer: ReturnType<typeof setTimeout> | null = null
  private presenceTimer: ReturnType<typeof setInterval> | null = null
  private lastPresenceSent = 0
  private destroyed = false
  private readonly options: RoomConnectionOptions

  constructor(options: RoomConnectionOptions) {
    this.options = options
    this.doc = options.doc
    this.awareness = options.awareness
    // The room clears people who leave, so the built-in thirty-second expiry and its constant renewals
    // aren't needed; a slower renewal below stands in for them.
    clearInterval((this.awareness as unknown as { _checkInterval: ReturnType<typeof setInterval> })._checkInterval)
    this.doc.on("update", this.handleDocUpdate)
    this.awareness.on("update", this.handleAwarenessUpdate)
    this.presenceTimer = setInterval(this.tendPresence, PRESENCE_RENEW_MS / 4)
    if (typeof window !== "undefined") {
      window.addEventListener("online", this.reconnectNow)
      document.addEventListener("visibilitychange", this.handleVisibility)
    }
    void this.connect()
  }

  sendRoomMessage(message: ClientRoomMessage, payload?: Uint8Array): boolean {
    return this.send(encodeRoomMessage(message, payload))
  }

  // Connects again right away instead of waiting out the backoff.
  reconnectNow = () => {
    if (this.destroyed || this.status === "denied" || this.socket) return
    if (this.retryTimer) clearTimeout(this.retryTimer)
    this.retryTimer = null
    this.attempts = 0
    void this.connect()
  }

  destroy() {
    if (this.destroyed) return
    this.destroyed = true
    if (this.retryTimer) clearTimeout(this.retryTimer)
    if (this.presenceTimer) clearInterval(this.presenceTimer)
    if (typeof window !== "undefined") {
      window.removeEventListener("online", this.reconnectNow)
      document.removeEventListener("visibilitychange", this.handleVisibility)
    }
    // Tell the others this person left, then hang up.
    awarenessProtocol.removeAwarenessStates(this.awareness, [this.doc.clientID], "destroy")
    this.doc.off("update", this.handleDocUpdate)
    this.awareness.off("update", this.handleAwarenessUpdate)
    const socket = this.socket
    this.socket = null
    try {
      socket?.close(1000, "Left the room")
    } catch {
      // Already closed.
    }
  }

  /* ---------- connecting --------------------------------------------------------------------- */

  private setStatus(status: RoomStatus, detail?: string) {
    this.status = status
    this.options.onStatus?.(status, detail)
  }

  private async connect() {
    if (this.destroyed || this.socket) return
    this.setStatus(this.attempts === 0 && !this.synced ? "connecting" : "offline")
    let ticket: string
    try {
      ticket = await this.options.getTicket()
    } catch (error) {
      if (error instanceof RoomAccessError) {
        this.setStatus("denied", error.message)
        return
      }
      this.scheduleRetry()
      return
    }
    if (this.destroyed || this.socket) return

    const url = this.options.socketUrl(ticket)
    const socket = this.options.createSocket ? this.options.createSocket(url) : new WebSocket(url)
    socket.binaryType = "arraybuffer"
    this.socket = socket
    this.synced = false

    socket.onopen = () => {
      if (this.socket !== socket) return
      this.attempts = 0
      this.setStatus("connected")
      const sync = encoding.createEncoder()
      encoding.writeVarUint(sync, MESSAGE_SYNC)
      syncProtocol.writeSyncStep1(sync, this.doc)
      this.send(encoding.toUint8Array(sync))
      this.sendOwnPresence()
    }

    socket.onmessage = (event: MessageEvent) => {
      if (this.socket !== socket || !(event.data instanceof ArrayBuffer)) return
      this.receive(new Uint8Array(event.data))
    }

    socket.onclose = (event: CloseEvent) => {
      if (this.socket !== socket) return
      this.socket = null
      this.synced = false
      this.forgetOthers()
      if (this.destroyed) return
      if (event.code === CLOSE_ACCESS) {
        this.setStatus("denied", event.reason || "You no longer have access to this project.")
        return
      }
      if (event.code === CLOSE_FULL) {
        this.setStatus("denied", event.reason || "This room is full.")
        return
      }
      // An expired ticket just means asking for a new one; try again at once.
      if (event.code === CLOSE_TICKET && this.attempts === 0) {
        this.attempts = 1
        void this.connect()
        return
      }
      this.scheduleRetry()
    }

    socket.onerror = () => {
      // onclose follows and decides what to do.
    }
  }

  private scheduleRetry() {
    if (this.destroyed || this.retryTimer) return
    this.setStatus("offline")
    const delay = Math.min(MAX_BACKOFF_MS, 500 * 2 ** this.attempts) * (0.75 + Math.random() * 0.5)
    this.attempts += 1
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null
      void this.connect()
    }, delay)
  }

  private handleVisibility = () => {
    if (document.visibilityState === "visible") this.reconnectNow()
  }

  /* ---------- messages ----------------------------------------------------------------------- */

  private send(message: Uint8Array): boolean {
    const socket = this.socket
    if (!socket || socket.readyState !== 1) return false
    try {
      socket.send(message)
      return true
    } catch {
      return false
    }
  }

  private receive(data: Uint8Array) {
    const decoder = decoding.createDecoder(data)
    switch (decoding.readVarUint(decoder)) {
      case MESSAGE_SYNC: {
        const reply = encoding.createEncoder()
        encoding.writeVarUint(reply, MESSAGE_SYNC)
        const kind = syncProtocol.readSyncMessage(decoder, reply, this.doc, this)
        if (encoding.length(reply) > 1) this.send(encoding.toUint8Array(reply))
        if (kind === syncProtocol.messageYjsSyncStep2 && !this.synced) {
          this.synced = true
          this.options.onSynced?.()
        }
        break
      }
      case MESSAGE_AWARENESS:
        awarenessProtocol.applyAwarenessUpdate(this.awareness, decoding.readVarUint8Array(decoder), this)
        break
      case MESSAGE_QUERY_AWARENESS:
        this.sendOwnPresence()
        break
      case MESSAGE_ROOM: {
        const read = readRoomMessage<ServerRoomMessage>(decoder)
        if (read) this.options.onRoomMessage?.(read.header)
        break
      }
    }
  }

  private handleDocUpdate = (update: Uint8Array, origin: unknown) => {
    if (origin === this) return
    const encoder = encoding.createEncoder()
    encoding.writeVarUint(encoder, MESSAGE_SYNC)
    syncProtocol.writeUpdate(encoder, update)
    // Edits made while offline go out with the next connection's sync instead.
    this.send(encoding.toUint8Array(encoder))
  }

  private handleAwarenessUpdate = (
    { added, updated, removed }: { added: number[]; updated: number[]; removed: number[] },
    origin: unknown,
  ) => {
    if (origin === this) return
    const mine = this.doc.clientID
    if (added.includes(mine) || updated.includes(mine) || removed.includes(mine)) this.sendOwnPresence()
  }

  private sendOwnPresence() {
    const update = awarenessProtocol.encodeAwarenessUpdate(this.awareness, [this.doc.clientID])
    if (this.send(awarenessMessage(update))) this.lastPresenceSent = Date.now()
  }

  // Keeps this person's presence fresh in the room, and lets go of anyone who went quiet long ago.
  private tendPresence = () => {
    const now = Date.now()
    if (this.awareness.getLocalState() !== null && now - this.lastPresenceSent >= PRESENCE_RENEW_MS) {
      this.awareness.setLocalState(this.awareness.getLocalState())
    }
    const stale: number[] = []
    this.awareness.meta.forEach((meta, clientId) => {
      if (clientId !== this.doc.clientID && now - meta.lastUpdated > PRESENCE_EXPIRES_MS && this.awareness.states.has(clientId)) {
        stale.push(clientId)
      }
    })
    if (stale.length > 0) awarenessProtocol.removeAwarenessStates(this.awareness, stale, this)
  }

  // While disconnected nobody else's presence can be trusted; it comes back with the next connection.
  private forgetOthers() {
    const others = Array.from(this.awareness.getStates().keys()).filter((clientId) => clientId !== this.doc.clientID)
    if (others.length > 0) awarenessProtocol.removeAwarenessStates(this.awareness, others, this)
  }
}
