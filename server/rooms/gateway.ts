// The door to the writing rooms: /collab/<projectId> opens a WebSocket into that project's room once
// the ticket Ascrivia's server issued checks out (lib/collab/ticket.ts). server.ts hands every
// /collab/ upgrade here, before Next.js sees it.
//
// Every connection is pinged now and then; one that stops answering (a laptop closed mid-sentence, a
// phone that lost signal) is let go, so it doesn't keep a ghost cursor in the room or a place among
// its sixteen.

import type { IncomingMessage } from "node:http"
import type { Duplex } from "node:stream"
import { WebSocketServer, type WebSocket } from "ws"
import { CLOSE_TICKET, MAX_LOAD_BYTES } from "../../lib/collab/protocol"
import { verifyTicket } from "../../lib/collab/ticket"
import type { RoomRegistry, RoomStats } from "../../lib/server/room-registry"
import { OpenRooms } from "./registry"
import type { RoomStore } from "./store"

export const ROOM_PREFIX = "/collab/"
const ROOM_PATH = /^\/collab\/([A-Za-z0-9_-]{1,80})$/

// A loaded project is the largest message a browser sends; a little room on top for its framing.
const MAX_MESSAGE_BYTES = MAX_LOAD_BYTES + 64 * 1024
const HEARTBEAT_MS = 25_000
const IDLE_UNLOAD_MS = 45_000
// How long shutdown() spends storing what's typed before letting everyone go anyway.
const SHUTDOWN_STORE_MS = 5_000

export interface RoomsOptions {
  // Signs and checks room tickets (collabTicketSecret in lib/server/stack.ts). Empty: no rooms.
  secret: string
  // The circle's public address (APP_URL), whose pages may open a room besides the request's own host.
  appUrl: string
  // Other page origins allowed to open a room, for local development (COLLAB_ALLOWED_ORIGINS).
  allowedOrigins: string[]
  // Where rooms keep what's typed in them (./store.ts). Whoever made it closes it.
  store: RoomStore
  // For the tests: how often connections are pinged, and how long an empty room stays in memory.
  heartbeatMs?: number
  idleUnloadMs?: number
}

export interface Rooms extends RoomRegistry {
  // An HTTP upgrade for /collab/...: check the origin and the ticket, then let the writer in.
  upgrade(request: IncomingMessage, socket: Duplex, head: Buffer): void
  // Keeps every room's edits, then lets everyone go (close 1012, "Restarting"): the browser reconnects.
  shutdown(storeTimeoutMs?: number): Promise<void>
}

const STATUS_TEXT: Record<number, string> = {
  403: "Forbidden",
  404: "Not Found",
  410: "Gone",
  426: "Upgrade Required",
  500: "Internal Server Error",
  503: "Service Unavailable",
}

// An HTTP answer instead of a WebSocket. The page only sees that the connection failed, and tries
// again later (asking for a new ticket each time), so this is for what retrying can't fix or what
// will pass by itself.
const reject = (socket: Duplex, status: number, message: string) => {
  if (socket.destroyed) return
  socket.once("finish", () => socket.destroy())
  socket.end(
    `HTTP/1.1 ${status} ${STATUS_TEXT[status] ?? "Error"}\r\nConnection: close\r\nContent-Type: text/plain; charset=utf-8\r\n` +
      `Content-Length: ${Buffer.byteLength(message)}\r\n\r\n${message}`,
  )
}

const originOf = (value: string | undefined): string | null => {
  if (!value) return null
  try {
    return new URL(value).origin
  } catch {
    return null
  }
}

export function attachRooms(options: RoomsOptions): Rooms {
  const registry = new OpenRooms({ store: options.store, idleUnloadMs: options.idleUnloadMs ?? IDLE_UNLOAD_MS })
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES })
  const appOrigin = originOf(options.appUrl)
  let closing = false
  let stopped: Promise<void> | null = null

  // Only the circle's own pages may open a room: a page on the address the socket was opened on, or
  // on APP_URL (in case the proxy in front names the host differently). COLLAB_ALLOWED_ORIGINS adds
  // others, for local development. The ticket is the real check; this keeps other sites' pages out.
  const originAllowed = (request: IncomingMessage): boolean => {
    const header = request.headers.origin
    if (!header) return false
    let origin: URL
    try {
      origin = new URL(header)
    } catch {
      return false
    }
    const host = request.headers.host
    if (host) {
      try {
        // Read under the page's own scheme, so a default port written out (":443") still matches.
        if (new URL(`${origin.protocol}//${host}`).host === origin.host) return true
      } catch {
        // Not a host; the other checks decide.
      }
    }
    if (appOrigin && origin.origin === appOrigin) return true
    return options.allowedOrigins.includes(header)
  }

  // Heartbeat: a connection that didn't answer the last ping is cut off.
  const answered = new WeakSet<WebSocket>()
  const heartbeat = setInterval(() => {
    for (const socket of wss.clients) {
      if (!answered.has(socket)) {
        socket.terminate()
        continue
      }
      answered.delete(socket)
      try {
        socket.ping()
      } catch {
        // Closing already.
      }
    }
  }, options.heartbeatMs ?? HEARTBEAT_MS)
  heartbeat.unref()

  const accept = (request: IncomingMessage, socket: Duplex, head: Buffer, then: (ws: WebSocket) => void) => {
    wss.handleUpgrade(request, socket, head, (ws) => {
      answered.add(ws)
      ws.on("pong", () => answered.add(ws))
      // A frame the socket can't read (or one over the size limit) closes the connection; without a
      // listener it would take the server down instead.
      ws.on("error", () => {})
      then(ws)
    })
  }

  const open = async (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    const url = new URL(request.url ?? "/", "http://rooms.invalid")
    const match = ROOM_PATH.exec(url.pathname)
    if (!match) return reject(socket, 404, "There's no writing room here.")
    if (request.headers.upgrade?.toLowerCase() !== "websocket") return reject(socket, 426, "A writing room needs a WebSocket.")
    if (!originAllowed(request)) return reject(socket, 403, "Only the circle's own pages can open a writing room.")
    if (!options.secret) return reject(socket, 503, "Writing rooms aren't set up on this server.")
    if (closing) return reject(socket, 503, "The server is restarting.")

    const ticket = await verifyTicket(url.searchParams.get("ticket") ?? "", options.secret)
    // Let in only to be closed with a code the page can read, so it asks for a new ticket at once. A
    // plain error reaches the page as an unexplained failure.
    if (!ticket || ticket.room !== match[1] || registry.madeBeforeAccessChanged(ticket.room, ticket.exp)) {
      return accept(request, socket, head, (ws) => ws.close(CLOSE_TICKET, "Sign in to the room again."))
    }
    if (registry.isForgotten(ticket.room)) return reject(socket, 410, "This project was deleted.")

    // The room is in memory before the WebSocket opens, so nothing the browser sends is missed.
    let room
    try {
      room = await registry.open(ticket.room)
      // It left memory just as this writer arrived: open it afresh.
      for (let tries = 0; room.unloaded && tries < 3; tries += 1) room = await registry.open(ticket.room)
    } catch (error) {
      if (!closing) console.error(`The writing room for ${ticket.room} couldn't open:`, error)
      return reject(socket, 503, "The writing room couldn't open. It will try again in a moment.")
    }
    if (registry.isForgotten(ticket.room)) return reject(socket, 410, "This project was deleted.")
    if (closing || room.unloaded) return reject(socket, 503, "The server is restarting.")
    const joining = room
    accept(request, socket, head, (ws) => joining.join(ws, ticket.user))
  }

  return {
    upgrade(request, socket, head) {
      socket.on("error", () => {
        // A visitor who hangs up mid-handshake.
      })
      open(request, socket, head).catch((error: unknown) => {
        console.error("A writing room connection failed:", error)
        reject(socket, 500, "Something went wrong. Try again in a moment.")
      })
    },

    setAccess(projectId, allowedUserIds) {
      registry.setAccess(projectId, allowedUserIds)
    },

    saved(projectId, revision, by) {
      registry.saved(projectId, revision, by)
    },

    forget(projectIds) {
      return registry.forget(projectIds)
    },

    stats(): RoomStats {
      return registry.stats()
    },

    shutdown(storeTimeoutMs = SHUTDOWN_STORE_MS) {
      stopped ??= (async () => {
        closing = true
        clearInterval(heartbeat)
        await registry.shutdown(storeTimeoutMs)
        // Browsers answer the goodbye at once; any that don't are cut off, so the server can stop.
        const deadline = Date.now() + 1_000
        while ([...wss.clients].some((ws) => ws.readyState !== ws.CLOSED) && Date.now() < deadline) {
          await new Promise((resolve) => setTimeout(resolve, 20))
        }
        for (const ws of wss.clients) ws.terminate()
        wss.close()
      })()
      return stopped
    },
  }
}
