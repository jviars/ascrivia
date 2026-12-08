// Writing rooms, end to end: the room server (server/rooms) running in this process behind a real HTTP
// server, with browsers played by RoomConnection over real WebSockets, and two writers typing into real
// editors (scripts/collab/editor-checks.ts). The rooms keep what's typed in memory, or in Postgres with
// COLLAB_TEST_DB=postgres and TEST_DATABASE_URL (the migrations are applied first). The last check starts
// the whole server (server.ts, with Next.js) and opens a room through it. Run with `npm run test:collab`
// (or `npm run test:collab:postgres`).

import assert from "node:assert/strict"
import { spawn, spawnSync, type ChildProcess } from "node:child_process"
import { randomBytes } from "node:crypto"
import { createServer, request as httpRequest, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import { performance } from "node:perf_hooks"
import * as decoding from "lib0/decoding"
import * as encoding from "lib0/encoding"
import { WebSocket as NodeSocket } from "ws"
import { Awareness } from "y-protocols/awareness"
import * as Y from "yjs"
import { RoomConnection, type RoomStatus } from "../lib/collab/connection"
import {
  awarenessMessage,
  CLOSE_ACCESS,
  CLOSE_FULL,
  CLOSE_TICKET,
  encodePresence,
  MAX_ROOM_CONNECTIONS,
  MESSAGE_ROOM,
  readRoomMessage,
  type RoomRole,
  type RoomUser,
  type ServerRoomMessage,
} from "../lib/collab/protocol"
import { signTicket, TICKET_LIFETIME_MS, verifyTicket } from "../lib/collab/ticket"
import { attachRooms, CLOSE_RESTART, memoryRoomStore, postgresRoomStore, type Rooms, type RoomStore } from "../server/rooms"
import { runCollabDocChecks } from "./collab/doc-checks"
import { runEditorChecks } from "./collab/editor-checks"
import { runSessionChecks } from "./collab/session-checks"

const SECRET = "collab-check-secret"
const ORIGIN = "http://collab-check.test"
const POSTGRES = process.env.COLLAB_TEST_DB === "postgres"
// An empty room leaves memory quickly here, so the checks below also cover rooms coming back from the store.
const IDLE_UNLOAD_MS = 400

const results: { name: string; ok: boolean; ms: number; error?: string; skipped?: string }[] = []

// A check that can't run here, and why (it isn't a failure).
class Skip extends Error {}

const check = async (name: string, run: () => Promise<void> | void) => {
  const started = performance.now()
  try {
    await run()
    results.push({ name, ok: true, ms: performance.now() - started })
  } catch (error) {
    if (error instanceof Skip) results.push({ name, ok: true, ms: 0, skipped: error.message })
    else results.push({ name, ok: false, ms: performance.now() - started, error: error instanceof Error ? error.stack ?? error.message : String(error) })
  }
}

// A real database answers more slowly than memory (much more so on a busy machine), so waits are longer.
const PATIENCE = POSTGRES ? 4 : 1

const waitFor = async (what: string, condition: () => boolean, timeoutMs = 5000) => {
  const started = Date.now()
  while (!condition()) {
    if (Date.now() - started > timeoutMs * PATIENCE) throw new Error(`Timed out waiting for ${what}`)
    await new Promise((done) => setTimeout(done, 15))
  }
}

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms))

const userFor = (id: string, name: string, role: RoomRole = "co-writer"): RoomUser => ({
  id,
  name,
  color: "#3f6e5a",
  avatarMediaId: null,
  role,
})

const ticketFor = (room: string, user: RoomUser, exp = Date.now() + TICKET_LIFETIME_MS) => signTicket({ room, user, exp }, SECRET)

// Every room the checks use, so a Postgres run starts from empty rooms and leaves none behind.
const ROOMS = [
  "prj_door",
  "prj_refresh",
  "prj_book",
  "prj_full",
  "prj_forget",
  "prj_forget_later",
  "prj_heartbeat",
  "prj_restart",
  "prj_overlap",
  "prj_flaky",
  "prj_unload",
  "prj_sessions",
  "prj_editors",
]

interface Writer {
  doc: Y.Doc
  awareness: Awareness
  connection: RoomConnection
  messages: ServerRoomMessage[]
  statuses: { status: RoomStatus; detail?: string }[]
  syncs: number
}

const openWriters: Writer[] = []

const join = (base: URL, room: string, user: RoomUser, getTicket?: () => Promise<string>): Writer => {
  const doc = new Y.Doc()
  const awareness = new Awareness(doc)
  const writer: Writer = { doc, awareness, connection: null as unknown as RoomConnection, messages: [], statuses: [], syncs: 0 }
  writer.connection = new RoomConnection({
    doc,
    awareness,
    socketUrl: (ticket) => `${base.origin.replace(/^http/, "ws")}/collab/${room}?ticket=${encodeURIComponent(ticket)}`,
    getTicket: getTicket ?? (() => ticketFor(room, user)),
    createSocket: (url) => new WebSocket(url, { headers: { Origin: ORIGIN } } as unknown as string[]),
    onStatus: (status, detail) => writer.statuses.push({ status, detail }),
    onRoomMessage: (message) => writer.messages.push(message),
    onSynced: () => {
      writer.syncs += 1
    },
  })
  openWriters.push(writer)
  return writer
}

const leave = (writer: Writer) => {
  writer.connection.destroy()
  writer.awareness.destroy()
}

const leaveAll = () => {
  for (const writer of openWriters) leave(writer)
  openWriters.length = 0
}

const lastMessage = <T extends ServerRoomMessage["t"]>(writer: Writer, type: T) =>
  [...writer.messages].reverse().find((message) => message.t === type) as Extract<ServerRoomMessage, { t: T }> | undefined

// A project's worth of Yjs: a name and one scene's text.
const projectUpdate = (name: string, text: string) => {
  const doc = new Y.Doc()
  doc.transact(() => {
    doc.getMap("project").set("name", name)
    doc.getText("scene").insert(0, text)
  })
  return Y.encodeStateAsUpdate(doc)
}

// Fills a room the way the first browser in it does, and waits until it's taken.
const fill = async (writer: Writer, name: string, text: string) => {
  await waitFor("hello and sync", () => Boolean(lastMessage(writer, "hello")) && writer.syncs > 0)
  assert.ok(writer.connection.sendRoomMessage({ t: "load", revision: 1 }, projectUpdate(name, text)))
  await waitFor("the room to take the copy", () => lastMessage(writer, "loaded")?.applied === true)
  await waitFor("the copy to come back", () => writer.doc.getText("scene").toString() === text)
}

const append = (writer: Writer, text: string) => {
  const scene = writer.doc.getText("scene")
  scene.insert(scene.length, text)
}

// What the store holds for a room, as a document.
const storedDoc = async (store: RoomStore, room: string) => {
  const stored = await store.load(room)
  const doc = new Y.Doc()
  for (const update of stored.updates) Y.applyUpdate(doc, update)
  return { stored, doc, text: doc.getText("scene").toString() }
}

const waitForStored = async (store: RoomStore, room: string, what: string, condition: (text: string) => boolean, timeoutMs = 5000) => {
  const started = Date.now()
  for (;;) {
    if (condition((await storedDoc(store, room)).text)) return
    if (Date.now() - started > timeoutMs * PATIENCE) throw new Error(`Timed out waiting for the store to hold ${what}`)
    await pause(50)
  }
}

interface RawSocket {
  socket: WebSocket
  messages: Uint8Array[]
  closed: () => { code: number; reason: string } | null
}

// A raw socket, for things a well-behaved browser never sends.
const rawSocket = async (base: URL, room: string, ticket: string): Promise<RawSocket> => {
  const socket = new WebSocket(`${base.origin.replace(/^http/, "ws")}/collab/${room}?ticket=${encodeURIComponent(ticket)}`, {
    headers: { Origin: ORIGIN },
  } as unknown as string[])
  socket.binaryType = "arraybuffer"
  const messages: Uint8Array[] = []
  let closed: { code: number; reason: string } | null = null
  socket.onmessage = (event) => messages.push(new Uint8Array(event.data as ArrayBuffer))
  socket.onclose = (event) => {
    closed = { code: event.code, reason: event.reason }
  }
  await waitFor("raw socket", () => socket.readyState === 1 || closed !== null)
  return { socket, messages, closed: () => closed as { code: number; reason: string } | null }
}

// The HTTP answer to a WebSocket upgrade, for doors that refuse before a socket opens (Node's fetch
// won't send an Upgrade header). 101 when the socket opened.
const upgradeStatus = (base: URL, path: string, origin: string) =>
  new Promise<number>((resolve, reject) => {
    const request = httpRequest({
      host: base.hostname,
      port: base.port,
      path,
      headers: {
        Connection: "Upgrade",
        Upgrade: "websocket",
        "Sec-WebSocket-Key": randomBytes(16).toString("base64"),
        "Sec-WebSocket-Version": "13",
        Origin: origin,
      },
    })
    request.on("response", (response) => {
      response.resume()
      resolve(response.statusCode ?? 0)
    })
    request.on("upgrade", (_response, socket) => {
      socket.destroy()
      resolve(101)
    })
    request.on("error", reject)
    request.end()
  })

interface Started {
  server: Server
  rooms: Rooms
  base: URL
  port: number
}

// The rooms behind a plain HTTP server, as server.ts attaches them. `port` 0 picks a free one.
const startRooms = async (store: RoomStore, port = 0, timing: { heartbeatMs?: number } = {}): Promise<Started> => {
  const server = createServer((_request, response) => response.end("Writing rooms test server"))
  const rooms = attachRooms({ secret: SECRET, appUrl: "", allowedOrigins: [ORIGIN], store, idleUnloadMs: IDLE_UNLOAD_MS, ...timing })
  server.on("upgrade", (request, socket, head) => rooms.upgrade(request, socket, head))
  await new Promise<void>((done) => server.listen(port, "127.0.0.1", done))
  const bound = (server.address() as AddressInfo).port
  return { server, rooms, base: new URL(`http://127.0.0.1:${bound}`), port: bound }
}

// As the server does on SIGTERM: the rooms store what they hold and let everyone go, then it closes.
const stopRooms = async ({ server, rooms }: Started) => {
  await rooms.shutdown()
  server.closeAllConnections()
  await new Promise<void>((done) => server.close(() => done()))
}

// The store, with its first few writes failing, as when the database is briefly out of reach.
const flaky = (store: RoomStore, failures: number): RoomStore & { failed: () => number } => {
  let failed = 0
  const maybeFail = () => {
    if (failed < failures) {
      failed += 1
      throw new Error("The database is out of reach (on purpose, for the check).")
    }
  }
  return {
    ...store,
    load: (room) => store.load(room),
    append: async (room, update) => {
      maybeFail()
      return store.append(room, update)
    },
    compact: async (room, state, seen) => {
      maybeFail()
      return store.compact(room, state, seen)
    },
    writeMeta: (room, seeded, savedRevision) => store.writeMeta(room, seeded, savedRevision),
    forget: (rooms) => store.forget(rooms),
    close: () => store.close(),
    failed: () => failed,
  }
}

const quietly = async <T>(run: () => Promise<T>): Promise<T> => {
  const error = console.error
  console.error = () => {}
  try {
    return await run()
  } finally {
    console.error = error
  }
}

// The whole server (server.ts) in development mode on a free port, with no database: rooms keep what's
// typed in memory. Resolves once it's listening, or with why it couldn't start.
const startWholeServer = async (port: number): Promise<{ child: ChildProcess; output: () => string } | { failed: string }> => {
  const child = spawn(process.execPath, ["--import", "tsx", "server.ts"], {
    env: {
      ...process.env,
      NODE_ENV: "development",
      PORT: String(port),
      // Empty rather than unset, so .env.local can't fill them in: no database, no background work.
      DATABASE_URL: "",
      APP_URL: "",
      JWT_SECRET: "",
      COLLAB_SECRET: SECRET,
      COLLAB_ALLOWED_ORIGINS: ORIGIN,
      ASCRIVIA_SCHEDULER: "off",
      NEXT_TELEMETRY_DISABLED: "1",
    },
    stdio: ["ignore", "pipe", "pipe"],
  })
  let output = ""
  child.stdout?.on("data", (chunk: Buffer) => (output += chunk.toString()))
  child.stderr?.on("data", (chunk: Buffer) => (output += chunk.toString()))
  const started = Date.now()
  while (!output.includes("Ascrivia listening")) {
    if (child.exitCode !== null) return { failed: output.trim().split("\n").slice(-6).join("\n") }
    if (Date.now() - started > 90_000) {
      child.kill("SIGKILL")
      return { failed: "It didn't start listening within 90 seconds." }
    }
    await pause(50)
  }
  return { child, output: () => output }
}

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const probe = createServer()
    probe.once("error", reject)
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as AddressInfo
      probe.close(() => resolve(port))
    })
  })

async function main() {
  console.log("Collaboration document checks (happy-dom)")
  await runCollabDocChecks(check)

  let store: RoomStore = memoryRoomStore()
  if (POSTGRES) {
    const url = process.env.TEST_DATABASE_URL?.trim()
    if (!url) throw new Error("COLLAB_TEST_DB=postgres needs TEST_DATABASE_URL: a Postgres for tests (never a circle's real one).")
    console.log("Bringing the test database up to date (scripts/migrate.mjs)")
    const migrated = spawnSync(process.execPath, ["scripts/migrate.mjs"], {
      env: { ...process.env, DATABASE_URL: url, ASCRIVIA_MIGRATE_WAIT: "30" },
      stdio: "inherit",
    })
    if (migrated.status !== 0) throw new Error("The test database couldn't be brought up to date.")
    store = postgresRoomStore(url)
    await store.forget(ROOMS)
  }

  let started = await startRooms(store)
  const port = started.port
  // Restarts listen on the same port, so writers' browsers find the room again.
  const restart = async () => {
    await stopRooms(started)
    started = await startRooms(store, port)
  }
  console.log(`Writing rooms running at ${started.base.origin}, keeping what's typed in ${POSTGRES ? "Postgres" : "memory"}`)
  const base = started.base
  const theo = userFor("u_theo", "Theo", "owner")
  const maya = userFor("u_maya", "Maya")

  try {
    await check("tickets: a signed ticket verifies; tampered, expired or wrongly signed ones don't", async () => {
      const user = userFor("u_owner", "Theo", "owner")
      const ticket = await ticketFor("prj_a", user)
      assert.deepEqual((await verifyTicket(ticket, SECRET))?.user, user)
      const [body, signature] = ticket.split(".")
      const forged = `${Buffer.from(JSON.stringify({ room: "prj_a", user: { ...user, name: "Mallory" }, exp: Date.now() + 60_000 })).toString("base64url")}.${signature}`
      assert.equal(await verifyTicket(forged, SECRET), null)
      assert.equal(await verifyTicket(`${body}.${signature}x`, SECRET), null)
      assert.equal(await verifyTicket(ticket, "another-secret"), null)
      assert.equal(await verifyTicket(await ticketFor("prj_a", user, Date.now() - 1), SECRET), null)
    })

    await check("door: no ticket, a forged ticket, or another room's ticket is closed with 4401", async () => {
      const user = userFor("u_maya", "Maya")
      for (const ticket of ["", "not.a-ticket", await ticketFor("prj_other", user)]) {
        const raw = await rawSocket(base, "prj_door", ticket)
        await waitFor("refusal", () => raw.closed() !== null)
        assert.equal(raw.closed()?.code, CLOSE_TICKET)
      }
    })

    await check("door: a page from another site can't open a room; a page on the circle's own address can", async () => {
      const ticket = encodeURIComponent(await ticketFor("prj_door", userFor("u_maya", "Maya")))
      assert.equal(await upgradeStatus(base, `/collab/prj_door?ticket=${ticket}`, "https://elsewhere.example"), 403)
      // The request's own host, as on Railway, where the page and the rooms share one address.
      assert.equal(await upgradeStatus(base, `/collab/prj_door?ticket=${ticket}`, base.origin), 101)
      assert.equal(await upgradeStatus(base, `/collab/not/a/room?ticket=${ticket}`, ORIGIN), 404)
    })

    await check("an expired ticket is replaced with a fresh one and the writer gets in", async () => {
      const user = userFor("u_owner", "Theo", "owner")
      let calls = 0
      const writer = join(base, "prj_refresh", user, async () => {
        calls += 1
        return ticketFor("prj_refresh", user, calls === 1 ? Date.now() - 1 : Date.now() + TICKET_LIFETIME_MS)
      })
      await waitFor("hello", () => Boolean(lastMessage(writer, "hello")))
      assert.equal(calls, 2)
      leave(writer)
    })

    const room = "prj_book"
    let a: Writer
    let b: Writer

    await check("the first copy fills an empty room; a second copy offered at the same time is turned away", async () => {
      a = join(base, room, theo)
      b = join(base, room, maya)
      await waitFor("both say hello", () => Boolean(lastMessage(a, "hello") && lastMessage(b, "hello")))
      assert.equal(lastMessage(a, "hello")?.seeded, false)
      await waitFor("both synced", () => a.syncs > 0 && b.syncs > 0)
      assert.ok(a.connection.sendRoomMessage({ t: "load", revision: 3 }, projectUpdate("Lighthouse", "Once there was a lamp.")))
      assert.ok(b.connection.sendRoomMessage({ t: "load", revision: 3 }, projectUpdate("Lighthouse", "Once there was a lamp.")))
      await waitFor("both answered", () => Boolean(lastMessage(a, "loaded") && lastMessage(b, "loaded")))
      assert.equal(lastMessage(a, "loaded")?.applied, true)
      assert.equal(lastMessage(b, "loaded")?.applied, false)
      await waitFor("Maya has the text", () => b.doc.getText("scene").toString() === "Once there was a lamp.")
      // The turned-away copy didn't double the text anywhere.
      assert.equal(a.doc.getText("scene").toString(), "Once there was a lamp.")
    })

    await check("typing reaches the other writer, keystroke by keystroke", async () => {
      const startedAt = performance.now()
      for (const letter of " It burned.") {
        a.doc.getText("scene").insert(a.doc.getText("scene").length, letter)
      }
      await waitFor("Maya sees Theo's sentence", () => b.doc.getText("scene").toString().endsWith("It burned."))
      const elapsed = performance.now() - startedAt
      assert.ok(elapsed < 1000, `took ${Math.round(elapsed)} ms`)
      b.doc.getText("scene").insert(0, "» ")
      await waitFor("Theo sees Maya's edit", () => a.doc.getText("scene").toString().startsWith("» "))
    })

    await check("presence carries the name and color from the ticket, whatever the browser claims", async () => {
      b.awareness.setLocalState({ user: { id: "u_theo", name: "Theo (really)", color: "#ff0000" }, cursor: { doc: "scene" } })
      await waitFor("Theo sees Maya", () => {
        const state = a.awareness.getStates().get(b.doc.clientID) as { user?: RoomUser } | undefined
        return state?.user?.name === "Maya"
      })
      const state = a.awareness.getStates().get(b.doc.clientID) as { user: RoomUser; cursor: { doc: string } }
      assert.deepEqual(state.user, maya)
      assert.equal(state.cursor.doc, "scene")
    })

    await check("a newcomer sees who is already here", async () => {
      a.awareness.setLocalState({ cursor: null })
      const c = join(base, room, userFor("u_ines", "Inês"))
      await waitFor("Inês sees Theo and Maya", () => {
        const names = Array.from(c.awareness.getStates().values()).map((state) => (state as { user?: RoomUser }).user?.name)
        return names.includes("Theo") && names.includes("Maya")
      })
      leave(c)
      await waitFor("Inês is gone for Theo", () => {
        const names = Array.from(a.awareness.getStates().values()).map((state) => (state as { user?: RoomUser }).user?.name)
        return !names.includes("Inês")
      })
    })

    await check("nobody can speak for someone else's presence", async () => {
      const raw = await rawSocket(base, room, await ticketFor(room, userFor("u_mallory", "Mallory")))
      const forged = encodePresence([{ clientId: a.doc.clientID, clock: 999, state: JSON.stringify({ cursor: { doc: "elsewhere" } }) }])
      raw.socket.send(awarenessMessage(forged))
      await pause(300)
      const theoForMaya = b.awareness.getStates().get(a.doc.clientID) as { cursor?: unknown; user?: RoomUser }
      assert.equal(theoForMaya?.user?.name, "Theo")
      assert.equal(theoForMaya?.cursor, null)

      // Nor fill the room with made-up writers: a connection speaks for a few presences at most.
      const crowd = (from: number, count: number) =>
        encodePresence(Array.from({ length: count }, (_, index) => ({ clientId: from + index, clock: 1, state: JSON.stringify({ cursor: null }) })))
      raw.socket.send(awarenessMessage(crowd(900_000, 50)))
      for (let index = 0; index < 10; index += 1) raw.socket.send(awarenessMessage(crowd(800_000 + index, 1)))
      await pause(300)
      const madeUp = [...b.awareness.getStates().keys()].filter((id) => (id >= 800_000 && id < 800_010) || (id >= 900_000 && id < 900_050))
      assert.ok(madeUp.length <= 4, `${madeUp.length} made-up writers reached Maya`)
      raw.socket.close()
    })

    await check("text frames and garbled messages are ignored, and the writer stays connected", async () => {
      const raw = await rawSocket(base, room, await ticketFor(room, userFor("u_mallory", "Mallory")))
      // The room logs what it couldn't read; that's expected here.
      await quietly(async () => {
        raw.socket.send("hello")
        raw.socket.send(new Uint8Array([0, 2, 250, 250, 250]))
        raw.socket.send(new Uint8Array([9, 3, 1, 2]))
        await pause(200)
      })
      assert.equal(raw.closed(), null)
      assert.equal(a.doc.getText("scene").toString(), b.doc.getText("scene").toString())
      raw.socket.close()
    })

    await check("a writer who leaves disappears for everyone", async () => {
      leave(b)
      await waitFor("Maya is gone for Theo", () => !a.awareness.getStates().has(b.doc.clientID))
    })

    await check("a saved revision is announced to the room and remembered, from the server and never a browser", async () => {
      // An editor's browser can't say a revision far ahead is saved, which would keep newer copies out.
      a.connection.sendRoomMessage({ t: "saved", revision: 1_000_000 } as never)
      await pause(150)
      assert.equal(lastMessage(a, "saved"), undefined)
      started.rooms.saved(room, 4, theo.id)
      await waitFor("saved", () => lastMessage(a, "saved")?.revision === 4)
      assert.equal(lastMessage(a, "saved")?.by, theo.id)
      assert.ok(!Number.isNaN(Date.parse(lastMessage(a, "saved")?.at ?? "")))
    })

    await check("a newer saved copy replaces an out-of-date room only when nobody else is in it", async () => {
      // Theo is alone in the room: a copy saved at revision 5 is taken.
      const before = a.messages.length
      const reload = new Y.Doc()
      Y.applyUpdate(reload, Y.encodeStateAsUpdate(a.doc))
      reload.getMap("project").set("name", "Lighthouse, renamed")
      a.connection.sendRoomMessage({ t: "load", revision: 5 }, Y.encodeStateAsUpdate(reload, Y.encodeStateVector(a.doc)))
      await waitFor("answer", () => a.messages.slice(before).some((message) => message.t === "loaded"))
      assert.equal(lastMessage(a, "loaded")?.applied, true)
      await waitFor("renamed", () => a.doc.getMap("project").get("name") === "Lighthouse, renamed")

      // With Maya back in the room, an even newer copy is turned away so her writing isn't replaced.
      b = join(base, room, maya)
      await waitFor("Maya synced", () => b.syncs > 0 && b.doc.getMap("project").get("name") === "Lighthouse, renamed")
      const again = a.messages.length
      a.connection.sendRoomMessage({ t: "load", revision: 9 }, projectUpdate("Something else", "x"))
      await waitFor("answer", () => a.messages.slice(again).some((message) => message.t === "loaded"))
      assert.equal(lastMessage(a, "loaded")?.applied, false)
      assert.equal(lastMessage(a, "loaded")?.savedRevision, 5)
    })

    await check("removing a co-writer closes their connection and stops their reconnecting", async () => {
      const heldBefore = await ticketFor(room, maya)
      await pause(5)
      started.rooms.setAccess(room, [theo.id])
      // A ticket Maya already held is sent back for a new one, which the server won't give her.
      const raw = await rawSocket(base, room, heldBefore)
      await waitFor("old ticket refused", () => raw.closed() !== null)
      assert.equal(raw.closed()?.code, CLOSE_TICKET)
      await waitFor("Maya denied", () => b.connection.status === "denied")
      assert.match(b.statuses.at(-1)?.detail ?? "", /no longer have access/i)
      assert.equal(a.connection.status, "connected")
      await pause(700)
      assert.equal(b.connection.status, "denied")
    })

    await check("many small edits and one large one are kept through compaction and a restart", async () => {
      const text = a.doc.getText("scene")
      for (let index = 0; index < 450; index += 1) text.insert(text.length, ".")
      text.insert(text.length, "x".repeat(300_000))
      const expected = text.toString()
      // The room stores each edit as it applies it, so once a newcomer is handed all of them they're kept.
      const newcomer = join(base, room, theo)
      await waitFor("the room to hold every edit", () => newcomer.doc.getText("scene").toString() === expected, 30_000)
      leaveAll()
      await restart()
      const c = join(base, room, theo)
      await waitFor("hello after restart", () => Boolean(lastMessage(c, "hello")))
      assert.equal(lastMessage(c, "hello")?.seeded, true)
      assert.equal(lastMessage(c, "hello")?.savedRevision, 5)
      await waitFor("text after restart", () => c.doc.getText("scene").toString() === expected, 30_000)
      assert.equal(c.doc.getMap("project").get("name"), "Lighthouse, renamed")
      // Folded into one snapshot: the 450 small edits aren't kept one by one.
      const { stored } = await storedDoc(store, room)
      assert.ok(stored.updateIds.length < 50, `${stored.updateIds.length} edits still stored one by one`)
    })

    await check("edits made while disconnected arrive when the writer reconnects", async () => {
      const c = openWriters.at(-1) as Writer
      const d = join(base, room, maya)
      await waitFor("Maya synced", () => d.syncs > 0)
      started.rooms.setAccess(room, [])
      await waitFor("Theo cut off", () => c.connection.status === "denied" && d.connection.status === "denied")
      // Theo keeps writing offline in a new connection's document, then comes back.
      c.doc.getText("scene").insert(0, "OFFLINE ")
      leave(d)
      const back = join(base, room, theo)
      Y.applyUpdate(back.doc, Y.encodeStateAsUpdate(c.doc))
      await waitFor("synced", () => back.syncs > 0)
      const e = join(base, room, maya)
      await waitFor("Maya sees the offline edit", () => e.doc.getText("scene").toString().startsWith("OFFLINE "))
      leaveAll()
    })

    await check(`a room takes ${MAX_ROOM_CONNECTIONS} connections; the next is closed with 4429`, async () => {
      const sockets: RawSocket[] = []
      for (let index = 0; index < MAX_ROOM_CONNECTIONS; index += 1) {
        sockets.push(await rawSocket(base, "prj_full", await ticketFor("prj_full", userFor(`u_full_${index}`, `Writer ${index}`))))
      }
      assert.ok(sockets.every((raw) => raw.closed() === null))
      const extra = await rawSocket(base, "prj_full", await ticketFor("prj_full", userFor("u_full_extra", "One too many")))
      await waitFor("the extra one closed", () => extra.closed() !== null)
      assert.equal(extra.closed()?.code, CLOSE_FULL)
      assert.match(extra.closed()?.reason ?? "", /full/i)
      // Someone leaving makes a place.
      sockets[0].socket.close()
      await waitFor("a place freed", () => sockets[0].closed() !== null)
      await pause(100)
      const next = await rawSocket(base, "prj_full", await ticketFor("prj_full", userFor("u_full_next", "Next in line")))
      await pause(150)
      assert.equal(next.closed(), null)
      for (const raw of [...sockets, next]) raw.socket.close()
    })

    await check("a project deleted for good: everyone in its room is let go (4403), the room stays shut (410), its copy is erased", async () => {
      const writer = join(base, "prj_forget", theo)
      await fill(writer, "Ashes", "Burn after reading.")
      await waitForStored(store, "prj_forget", "the text", (text) => text === "Burn after reading.")
      const raw = await rawSocket(base, "prj_forget", await ticketFor("prj_forget", maya))
      await started.rooms.forget(["prj_forget"])
      await waitFor("Theo let go", () => writer.connection.status === "denied")
      assert.match(writer.statuses.at(-1)?.detail ?? "", /deleted/i)
      await waitFor("Maya let go", () => raw.closed() !== null)
      assert.equal(raw.closed()?.code, CLOSE_ACCESS)
      const ticket = encodeURIComponent(await ticketFor("prj_forget", theo))
      assert.equal(await upgradeStatus(base, `/collab/prj_forget?ticket=${ticket}`, ORIGIN), 410)
      const { stored } = await storedDoc(store, "prj_forget")
      assert.deepEqual([stored.seeded, stored.updates.length], [false, 0])
      leave(writer)
    })

    await check("a deleted project's stored copy is erased even when its room isn't open", async () => {
      const writer = join(base, "prj_forget_later", theo)
      await fill(writer, "Embers", "Still warm.")
      leave(writer)
      await waitFor("the room to leave memory", () => started.rooms.stats().rooms === 0, 5000)
      assert.equal((await storedDoc(store, "prj_forget_later")).text, "Still warm.")
      await started.rooms.forget(["prj_forget_later"])
      const { stored } = await storedDoc(store, "prj_forget_later")
      assert.deepEqual([stored.seeded, stored.updates.length], [false, 0])
    })

    await check("an empty room leaves memory, and comes back from the store with everything", async () => {
      const writer = join(base, "prj_unload", theo)
      await fill(writer, "Tides", "In and out.")
      started.rooms.saved("prj_unload", 7, theo.id)
      await waitFor("saved", () => lastMessage(writer, "saved")?.revision === 7)
      assert.equal(started.rooms.stats().writers, 1)
      leave(writer)
      await waitFor("the room to leave memory", () => started.rooms.stats().rooms === 0, 5000)
      const back = join(base, "prj_unload", maya)
      await waitFor("hello", () => Boolean(lastMessage(back, "hello")))
      assert.deepEqual([lastMessage(back, "hello")?.seeded, lastMessage(back, "hello")?.savedRevision], [true, 7])
      await waitFor("the text", () => back.doc.getText("scene").toString() === "In and out.")
      const stats = started.rooms.stats()
      assert.equal(stats.rooms, 1)
      assert.ok(stats.bytesIn > 0 && stats.bytesOut > 0)
      leave(back)
    })

    await check("a connection that stops answering is let go by the heartbeat, and its presence with it", async () => {
      const quick = await startRooms(store, 0, { heartbeatMs: 200 })
      try {
        const writer = join(quick.base, "prj_heartbeat", theo)
        await waitFor("synced", () => writer.syncs > 0)
        // A browser whose connection died without saying so: it never answers a ping.
        const ticket = await ticketFor("prj_heartbeat", userFor("u_ghost", "Ghost"))
        const ghost = new NodeSocket(`${quick.base.origin.replace(/^http/, "ws")}/collab/prj_heartbeat?ticket=${encodeURIComponent(ticket)}`, {
          headers: { Origin: ORIGIN },
          autoPong: false,
        })
        let ghostClosed: number | null = null
        ghost.on("close", (code) => (ghostClosed = code))
        ghost.on("error", () => {})
        await waitFor("the ghost connected", () => ghost.readyState === NodeSocket.OPEN)
        ghost.send(awarenessMessage(encodePresence([{ clientId: 424242, clock: 1, state: JSON.stringify({ cursor: null }) }])))
        await waitFor("Theo sees the ghost", () => (writer.awareness.getStates().get(424242) as { user?: RoomUser } | undefined)?.user?.name === "Ghost")
        assert.equal(quick.rooms.stats().writers, 2)
        await waitFor("the ghost let go", () => ghostClosed !== null, 3000)
        await waitFor("the ghost gone for Theo", () => !writer.awareness.getStates().has(424242), 3000)
        // Theo's browser answers every ping, so he stays.
        await pause(500)
        assert.equal(writer.connection.status, "connected")
        assert.equal(quick.rooms.stats().writers, 1)
        leave(writer)
      } finally {
        await stopRooms(quick)
      }
    })

    await check("a restart stores what's typed, closes rooms with 1012, and writers reconnect by themselves", async () => {
      const writer = join(base, "prj_restart", theo)
      await fill(writer, "Night shift", "Before the restart.")
      const watcher = join(base, "prj_restart", maya)
      const raw = await rawSocket(base, "prj_restart", await ticketFor("prj_restart", maya))
      append(writer, " Typed just before.")
      await waitFor("the room has it", () => watcher.doc.getText("scene").toString().endsWith("Typed just before."))
      leave(watcher)
      await stopRooms(started)
      await waitFor("the raw socket closed", () => raw.closed() !== null)
      assert.equal(raw.closed()?.code, CLOSE_RESTART)
      await waitFor("Theo offline", () => writer.connection.status === "offline")
      // Everything typed was stored before the room closed.
      assert.equal((await storedDoc(store, "prj_restart")).text, "Before the restart. Typed just before.")
      append(writer, " Typed while it was down.")
      started = await startRooms(store, port)
      await waitFor("Theo reconnected", () => writer.connection.status === "connected", 10_000)
      const other = join(base, "prj_restart", maya)
      await waitFor("Maya sees all of it", () => other.doc.getText("scene").toString() === "Before the restart. Typed just before. Typed while it was down.")
      leaveAll()
    })

    await check("two servers holding the same room during a deploy lose nothing when they compact", async () => {
      // The old server (started) and the new one share the store, and each has a writer in the room.
      const second = await startRooms(store)
      try {
        const first = join(base, "prj_overlap", theo)
        await fill(first, "Overlap", "Start.")
        await waitForStored(store, "prj_overlap", "the start", (text) => text === "Start.")
        const other = join(second.base, "prj_overlap", maya)
        await waitFor("Maya has the start", () => other.doc.getText("scene").toString() === "Start.")
        append(other, " Two.")
        append(first, " One.")
        await waitForStored(store, "prj_overlap", "both edits", (text) => text.includes("One.") && text.includes("Two."))
        // Theo leaves: the old server folds the room into a snapshot, Maya's edit included.
        leave(first)
        await waitFor("the old server let the room go", () => started.rooms.stats().rooms === 0, 5000)
        append(other, " Three.")
        await waitForStored(store, "prj_overlap", "the third edit", (text) => text.includes("Three."))
        // Maya leaves: the new server compacts too, keeping the old server's snapshot.
        leave(other)
        await waitFor("the new server let the room go", () => second.rooms.stats().rooms === 0, 5000)
        const { text, stored } = await storedDoc(store, "prj_overlap")
        for (const part of ["Start.", "One.", "Two.", "Three."]) assert.ok(text.includes(part), `"${part}" is missing from "${text}"`)
        assert.equal(stored.updateIds.length, 0)
        // A writer coming back finds all of it.
        const back = join(base, "prj_overlap", theo)
        await waitFor("everything back", () => ["One.", "Two.", "Three."].every((part) => back.doc.getText("scene").toString().includes(part)))
        leave(back)
      } finally {
        await stopRooms(second)
      }
    })

    await check("a write that fails is tried again until it's stored, and the room keeps relaying meanwhile", async () => {
      const unreliable = flaky(store, 2)
      const shaky = await startRooms(unreliable)
      try {
        await quietly(async () => {
          const writer = join(shaky.base, "prj_flaky", theo)
          const other = join(shaky.base, "prj_flaky", maya)
          await waitFor("both synced", () => writer.syncs > 0 && other.syncs > 0)
          append(writer, "Kept in the end.")
          await waitFor("Maya sees it at once", () => other.doc.getText("scene").toString() === "Kept in the end.")
          await waitForStored(store, "prj_flaky", "the text", (text) => text === "Kept in the end.", 10_000)
          assert.equal(unreliable.failed(), 2)
          leave(writer)
          leave(other)
        })
      } finally {
        await stopRooms(shaky)
      }
    })

    await check("room messages carry no payload unless asked", () => {
      const encoder = encoding.createEncoder()
      encoding.writeVarUint(encoder, MESSAGE_ROOM)
      encoding.writeVarString(encoder, JSON.stringify({ t: "saved", revision: 1, at: "", by: "" }))
      const decoder = decoding.createDecoder(encoding.toUint8Array(encoder))
      decoding.readVarUint(decoder)
      const read = readRoomMessage<ServerRoomMessage>(decoder)
      assert.equal(read?.header.t, "saved")
      assert.equal(read?.payload.byteLength, 0)
    })

    await runSessionChecks(check, { base, ticketFor, origin: ORIGIN, waitFor })
    await runEditorChecks(check, { base, ticketFor, origin: ORIGIN, waitFor })
  } finally {
    leaveAll()
    await stopRooms(started)
  }

  await check("the whole server (server.ts with Next.js) opens a room at /collab/ and closes it with 1012 on SIGTERM", async () => {
    const serverPort = await freePort()
    const whole = await startWholeServer(serverPort)
    if ("failed" in whole) {
      // Next's development server runs one copy per folder; a developer's own `npm run dev` here holds it.
      if (/next dev|lock/i.test(whole.failed)) throw new Skip("another development server is running in this folder")
      throw new Error(`The server didn't start:\n${whole.failed}`)
    }
    const { child } = whole
    try {
      const serverBase = new URL(`http://127.0.0.1:${serverPort}`)
      // A request through Next first: that's when Next attaches its own WebSocket handling.
      const page = await fetch(`${serverBase.origin}/favicon.ico`)
      assert.equal(page.status, 200)
      const writer = join(serverBase, "prj_smoke", theo)
      const other = join(serverBase, "prj_smoke", maya)
      await fill(writer, "Smoke", "Through the whole server.")
      await waitFor("Maya has it", () => other.doc.getText("scene").toString() === "Through the whole server.")
      // More requests through Next don't disturb the open rooms.
      await fetch(`${serverBase.origin}/favicon.ico`)
      append(other, " Still here.")
      await waitFor("Theo sees Maya", () => writer.doc.getText("scene").toString().endsWith("Still here."))
      assert.equal(writer.connection.status, "connected")
      // A page from another site is still turned away by the room's own door.
      const ticket = encodeURIComponent(await ticketFor("prj_smoke", theo))
      assert.equal(await upgradeStatus(serverBase, `/collab/prj_smoke?ticket=${ticket}`, "https://elsewhere.example"), 403)
      const raw = await rawSocket(serverBase, "prj_smoke", await ticketFor("prj_smoke", maya))
      const exited = new Promise<number | null>((resolve) => child.once("exit", (code) => resolve(code)))
      child.kill("SIGTERM")
      await waitFor("the room closed for the restart", () => raw.closed() !== null, 10_000)
      assert.equal(raw.closed()?.code, CLOSE_RESTART)
      assert.equal(await Promise.race([exited, pause(10_000).then(() => "still running")]), 0)
      leave(writer)
      leave(other)
    } finally {
      if (child.exitCode === null) child.kill("SIGKILL")
    }
  })

  if (POSTGRES) {
    await store.forget(ROOMS)
    await store.close()
  }

  const failed = results.filter((result) => !result.ok)
  for (const result of results) {
    console.log(`${result.skipped ? "SKIP" : result.ok ? "PASS" : "FAIL"}  ${result.name} (${result.skipped ?? `${Math.round(result.ms)} ms`})`)
    if (result.error) console.log(`      ${result.error.split("\n").slice(0, 6).join("\n      ")}`)
  }
  console.log(`\n${results.length - failed.length} passed, ${failed.length} failed`)
  process.exit(failed.length ? 1 : 0)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
